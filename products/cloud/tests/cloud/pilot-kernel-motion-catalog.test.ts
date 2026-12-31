import assert from 'node:assert/strict';
import { getEventListeners, once } from 'node:events';
import { serve } from '@hono/node-server';
import { setImmediate } from 'node:timers/promises';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { readFileSync } from 'node:fs';
import { describe, it, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { AuthContext } from '../../src/contracts/auth.ts';
import type { EventBus } from '../../src/contracts/events.ts';
import { EventBusChannel } from '../../src/infra/event-bus-channel.ts';
import { createMemorySuperAgentClusterHub } from '../../src/services/super-agent-cluster.ts';
import { PAT_SCOPES } from '../../src/contracts/auth.ts';
import { parseConfig, type AppConfig } from '../../src/infra/config.ts';
import { createMcpDomainPorts } from '../../src/entrypoints/api.ts';
import { ExportService, type ExportServiceDeps, type ExportJobRecord } from '../../src/services/export-service.ts';
import { InMemoryVirtualProject } from '../../src/studio/virtual-project-store.ts';
import { InMemoryMcpSessionStore, McpStreamableHttpHandler } from '../../src/mcp/http-transport.ts';
import { createPerRequestMcpServer } from '../../src/mcp/server.ts';
import { normalizeMotionInspection } from '../../src/mcp/tool-arguments.ts';
import { ToolInputError } from '../../shared/tool-input-error.ts';
import { McpToolDispatcher } from '../../src/mcp/tool-dispatcher.ts';
import { PILOT_RESERVED_MEDIA_TOOL_NAMES, PILOT_TURN_TOOL_NAMES, pilotTurnTools } from '../../src/mcp/pilot-turn-tools.ts';
import { designCatalog } from '../../shared/design-catalog.ts';
import { evaluateKernelGates } from '../../shared/opendesign-kernel-tools.ts';
import { KERNEL_GATE_LIMITS } from '../../shared/registries/types.ts';

function makeStatelessCloudConfig(product: 'opengame' | 'openmotion' = 'opengame'): AppConfig {
  return parseConfig({
    APP_PRODUCT: product,
    NODE_ENV: 'test',
    WORKER_ROLE: 'api',
    APP_PUBLIC_ORIGIN: 'https://cloud.opendesign.test',
    AUTH_MODE: 'oidc',
    PAT_AUTH_ENABLED: 'true',
    OIDC_ISSUER: 'https://idp.example.test',
    OIDC_CLIENT_ID: 'opendesign-cloud',
    SESSION_SECRET: '0'.repeat(32),
    MODEL_GATEWAY_MODE: 'mock',
    DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion',
    REDIS_URL: 'redis://127.0.0.1:6379',
    // Explicitly omit APP_DATA_DIR to verify stateless cloud execution (OPEND-6399).
  });
}

function makePilotAuth(overrides: Partial<AuthContext> = {}): AuthContext {
  return {
    workspaceId: 'ws-cloud-1',
    userId: 'user-cloud-1',
    role: 'editor',
    authMode: 'oidc',
    authMethod: 'pilot_turn',
    scopes: [
      'projects:read',
      'projects:write',
      'assets:read',
      'assets:write',
      'media:generate',
      'exports:write',
      'mcp:tools',
    ],
    pilotTurn: { chatId: 'chat-stateless-1', turnId: 'turn-stateless-1' },
    ...overrides,
  };
}

function makePatAuth(overrides: Partial<AuthContext> = {}): AuthContext {
  return {
    workspaceId: 'ws-cloud-1',
    userId: 'user-cloud-1',
    role: 'editor',
    authMode: 'oidc',
    authMethod: 'pat',
    scopes: [...PAT_SCOPES],
    ...overrides,
  };
}

describe('Cloud Kernel v2 Motion Consolidation & Stateless Design Catalog', () => {
  it('exposes strictly opendesign_* Kernel v2 tools on Pilot turns and passes all byte/description budgets', () => {
    const tools = pilotTurnTools();
    assert.equal(tools.length, 11);
    for (const tool of tools) {
      assert.match(tool.name, /^opendesign_/);
      assert.equal(PILOT_TURN_TOOL_NAMES.has(tool.name), true);
      assert.equal(PILOT_RESERVED_MEDIA_TOOL_NAMES.has(tool.name), false, `${tool.name} collides with Pilot built-in media tools`);
      const bytes = Buffer.byteLength(JSON.stringify(tool), 'utf8');
      assert.ok(
        bytes <= KERNEL_GATE_LIMITS.maxSingleToolBytes,
        `${tool.name} exceeded maxSingleToolBytes (${bytes} > ${KERNEL_GATE_LIMITS.maxSingleToolBytes})`,
      );
    }

    // Zero overlapping Pilot built-in media/job/image-search tools or local-only automation leak into Pilot turns.
    for (const forbidden of [
      'opendesign_discover',
      'opendesign_capability_run',
      'opendesign_job_read',
      'opendesign_job_write',
      'opendesign_image_search',
      'opendesign_image_import',
      'opendesign_web_search',
      'opendesign_automation',
    ]) {
      assert.equal(PILOT_TURN_TOOL_NAMES.has(forbidden), false, `${forbidden} must not be exposed on Pilot turns`);
    }

    // Newly completed cloud-safe workspace Kernel v2 tools are exposed cleanly.
    for (const required of ['opendesign_present', 'opendesign_asset_read', 'opendesign_asset_write']) {
      assert.equal(PILOT_TURN_TOOL_NAMES.has(required), true, `${required} must be exposed on Pilot turns`);
    }

    // opendesign_file_read and opendesign_file_write are cropped strictly to server-DB Motion projects.
    for (const fileToolName of ['opendesign_file_read', 'opendesign_file_write']) {
      const def = tools.find(tool => tool.name === fileToolName)!;
      const studioProp = (def.inputSchema.properties as Record<string, { enum?: string[] }>).studio;
      assert.deepEqual(studioProp.enum, ['motion'], `${fileToolName} must only advertise studio=["motion"]`);
    }

    const report = evaluateKernelGates(tools);
    assert.equal(report.ok, true, JSON.stringify(report.violations));
  });

  it('validates Motion waits and preserves the project response and presigned download', async () => {
    const auth = makePilotAuth();
    const projectId = 'p1';
    const exportJobId = 'job1';
    const job = { id: exportJobId, state: 'completed', archive: { state: 'queued' } };
    const downloadUrl = 'https://example.test/video.mp4';
    const calls: unknown[] = [];
    let revision = 'a'.repeat(64);
    const ports = createMcpDomainPorts({
      workspace: { getProject: async () => ({ id: projectId, revision, currentVersionId: 'v1' }) },
      files: { listFiles: async () => [] },
      assetNames: { readAssetNames: async () => ({ assetNames: {} }) },
      exports: {
        getExport: async (...args: unknown[]) => { calls.push(['get', ...args]); return job; },
        waitForExport: async (...args: unknown[]) => {
          calls.push(['wait', ...args]);
          revision = 'b'.repeat(64);
          return job;
        },
        presignExportFile: async (...args: unknown[]) => { calls.push(['sign', ...args]); return { url: downloadUrl }; },
      },
    } as unknown as Parameters<typeof createMcpDomainPorts>[0]);
    const dispatcher = new McpToolDispatcher(makeStatelessCloudConfig(), ports);
    const read = (args: Record<string, unknown>) => dispatcher.dispatch('opendesign_project_read',
      { studio: 'motion', action: 'get', projectId, ...args }, { auth, supportsMcpAppsUi: false });

    for (const args of [
      { waitMs: 1 }, { waitMs: 1, exportJobId: ' ' }, { waitMs: 1, action: 'versions', exportJobId },
      { waitMs: -1, exportJobId }, { waitMs: 0.5, exportJobId }, { waitMs: 'slow', exportJobId },
    ]) {
      const response = await read(args);
      assert.equal(response.isError, true, JSON.stringify(args));
      assert.match(JSON.stringify(response.structuredContent), /INVALID_ARGUMENT/);
    }
    assert.equal(calls.length, 0);
    for (const waitMs of [undefined, 0, 250, 90_000]) {
      const result = await read({ exportJobId, ...(waitMs === undefined ? {} : { waitMs }) });
      assert.notEqual(result.isError, true, JSON.stringify(result.structuredContent));
      assert.deepEqual(result.structuredContent?.exportJob, { ...job, downloadUrl });
      assert.equal(result.structuredContent?.revision, revision);
      assert.deepEqual(calls.splice(0), [
        [waitMs ? 'wait' : 'get', auth, exportJobId, waitMs ? { projectId, waitMs } : { projectId }],
        ['sign', auth, exportJobId, { disposition: 'inline' }],
      ]);
    }
    revision = 'a'.repeat(64);
    const conflict = await read({ exportJobId, waitMs: 1, expectedRevision: revision });
    assert.match(JSON.stringify(conflict.structuredContent), /VERSION_CONFLICT/);
  });

  it('normalizes both lint path spellings and rejects an explicit blank path before reading the project', async () => {
    const projectId = 'p1';
    const revision = 'a'.repeat(64);
    const virtual = new InMemoryVirtualProject({
      projectId, projectName: 'Test', revision, files: [],
      textContents: { 'index.html': '<!doctype html><html><body><div id="root" data-composition-id="root" data-width="1920" data-height="1080" data-duration="5" data-no-timeline></div></body></html>' },
    });
    let reads = 0;
    const ports = createMcpDomainPorts({
      workspace: { getProject: async () => ({ revision, currentVersionId: 'v1' }) },
      files: { loadVirtualProject: async () => { reads++; return virtual; } },
    } as unknown as Parameters<typeof createMcpDomainPorts>[0]);
    const dispatcher = new McpToolDispatcher(makeStatelessCloudConfig(), ports);
    const verify = (params: Record<string, string>) => dispatcher.dispatch('opendesign_verify',
      { studio: 'motion', projectId, verifier: 'lint', params }, { auth: makePilotAuth(), supportsMcpAppsUi: false });
    assert.equal((await verify({})).structuredContent?.ok, true);
    for (const key of ['compositionPath', 'composition_path']) {
      const result = await verify({ [key]: ' missing.html ' });
      assert.equal(result.structuredContent?.ok, false);
      assert.equal(result.structuredContent?.compositionPath, 'missing.html');
      assert.match(JSON.stringify(result.structuredContent?.diagnostics), /missing_entry_html/);
      const blank = { [key]: '   ' };
      assert.throws(() => normalizeMotionInspection(blank), ToolInputError);
      const rejected = await verify(blank);
      assert.equal(rejected.isError, true);
      assert.match(JSON.stringify(rejected.structuredContent), /INVALID_ARGUMENT/);
    }
    assert.equal(reads, 3);
  });

  for (const reason of ['abort', 'timeout', 'MCP cancellation', 'HTTP disconnect']) {
    it(`releases export subscriptions on ${reason} while the post-subscribe DB read is stalled`, async t => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const auth = makePilotAuth();
      const projectId = 'p1';
      const exportJobId = '44444444-4444-4444-8444-444444444444';
      const released = t.mock.fn(async () => {});
      const removeReconnect = t.mock.fn();
      const eventBus: ExportServiceDeps['eventBus'] = {
        publish: async () => 0, subscribe: async () => released, onReconnect: () => removeReconnect,
      };
      const service = new ExportService({ eventBus } as ExportServiceDeps);
      const running = { id: exportJobId, projectId, state: 'running' } as ExportJobRecord;
      const stalled = Promise.withResolvers<ExportJobRecord>();
      const read = t.mock.method(service, 'getExport', () => stalled.promise);
      read.mock.mockImplementationOnce(async () => running);
      const ports = createMcpDomainPorts({
        workspace: { getProject: async () => ({ id: projectId, revision: 'a'.repeat(64), currentVersionId: 'v1' }) },
        files: { listFiles: async () => [] },
        assetNames: { readAssetNames: async () => ({ assetNames: {} }) },
        exports: service,
      } as unknown as Parameters<typeof createMcpDomainPorts>[0]);
      const config = makeStatelessCloudConfig();
      const dispatcher = new McpToolDispatcher(config, ports);
      const args = { studio: 'motion', action: 'get', projectId, exportJobId, waitMs: 25 };
      const controller = new AbortController();
      let response: ReturnType<McpToolDispatcher['dispatch']> | undefined;
      const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'opendesign_project_read', arguments: args } } as const;
      if (reason === 'HTTP disconnect') {
        const handler = new McpStreamableHttpHandler({ config, dispatcher, sessionStore: new InMemoryMcpSessionStore() });
        const pending = handler.handle(new Request('https://cloud.opendesign.test/mcp', {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(call), signal: controller.signal,
        }), auth);
        await setImmediate();
        controller.abort();
        await pending;
      } else if (reason === 'MCP cancellation') {
        const server = createPerRequestMcpServer({ publicOrigin: config.APP_PUBLIC_ORIGIN, auth, dispatcher, sessionState: null });
        const [client, transport] = InMemoryTransport.createLinkedPair();
        await server.connect(transport);
        t.after(() => server.close());
        await client.start();
        await client.send(call);
        await setImmediate();
        await client.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 1 } });
      } else {
        response = dispatcher.dispatch('opendesign_project_read', args, { auth, supportsMcpAppsUi: false, signal: controller.signal });
        await setImmediate();
        if (reason === 'abort') controller.abort();
        else t.mock.timers.tick(25);
      }
      await setImmediate();
      assert.equal(read.mock.callCount(), 2);
      assert.equal(released.mock.callCount(), 1);
      assert.equal(removeReconnect.mock.callCount(), 1);
      assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
      if (response) assert.deepEqual((await response).structuredContent?.exportJob, running);
      stalled.reject(new Error('late database failure'));
    });
  }

  async function startHttpExportWaits(t: TestContext, eventBus?: EventBus, waitMs = 45_000) {
    const auth = makePilotAuth();
    const projectId = 'p1';
    const exportJobId = '44444444-4444-4444-8444-444444444444';
    const subscribed = Promise.withResolvers<void>();
    const released = t.mock.fn(async () => {});
    let subscriptions = 0;
    const subscribe = async () => {
      if (++subscriptions === 2) subscribed.resolve();
      return released;
    };
    const service = new ExportService({ eventBus: { subscribe } } as unknown as ExportServiceDeps);
    const wait = t.mock.method(service, 'waitForExport');
    t.mock.method(service, 'getExport', async () => ({ id: exportJobId, projectId, state: 'running' } as ExportJobRecord));
    const ports = createMcpDomainPorts({
      workspace: { getProject: async (_auth: AuthContext, id: string) => ({
        id, sessionId: 'session-' + id, revision: 'a'.repeat(64), currentVersionId: 'v1',
      }) },
      files: { listFiles: async () => [] },
      assetNames: { readAssetNames: async () => ({ assetNames: {} }) },
      exports: service,
    } as unknown as Parameters<typeof createMcpDomainPorts>[0]);
    const config = makeStatelessCloudConfig();
    const dispatcher = new McpToolDispatcher(config, ports);
    const sessionStore = new InMemoryMcpSessionStore();
    const startReplica = async () => {
      const handler = new McpStreamableHttpHandler({
        config, dispatcher, sessionStore, eventBus, extraAllowedHosts: ['127.0.0.1'],
      });
      const server = serve({ hostname: '127.0.0.1', port: 0, fetch: req => handler.handle(req, auth) });
      t.after(() => { server.close(); });
      await once(server, 'listening');
      const address = server.address();
      assert.ok(address && typeof address !== 'string');
      const post = (body: unknown, sessionId?: string) => fetch(`http://127.0.0.1:${address.port}/mcp`, {
        method: 'POST', signal: t.signal, body: JSON.stringify(body),
        headers: { 'content-type': 'application/json', ...(sessionId && { 'mcp-session-id': sessionId }) },
      });
      const remove = (sessionId: string) => fetch(`http://127.0.0.1:${address.port}/mcp`, {
        method: 'DELETE', signal: t.signal, headers: { 'mcp-session-id': sessionId },
      });
      return { handler, post, remove };
    };
    const { handler, post, remove } = await startReplica();
    const initialize = async () => {
      const res = await post({ jsonrpc: '2.0', id: 0, method: 'initialize', params: {
        protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' },
      } });
      const id = res.headers.get('mcp-session-id');
      assert.ok(id, await res.text());
      return id;
    };
    const session = await initialize();
    const other = await initialize();
    const call = (id: string | number) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: {
      name: 'opendesign_project_read', arguments: { studio: 'motion', action: 'get', projectId, exportJobId, waitMs },
    } });
    const cancel = (requestId: string | number) => ({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId } });
    const pending = post([call(1), call('1')], session);
    const earlyResponse = await Promise.race([subscribed.promise, pending]);
    if (earlyResponse) assert.fail(await earlyResponse.text());
    const signals = wait.mock.calls.map(call => call.arguments[2]?.signal);
    return { handler, post, remove, startReplica, signals, session, sessionStore, other, cancel, pending, released };
  }

  it('orders overlapping selections by request start and never writes back a deleted session', async () => {
    const store = new InMemoryMcpSessionStore();
    const auth = makePilotAuth();
    const sessionId = 'mcp';
    await store.set({
      sessionId, workspaceId: auth.workspaceId, userId: auth.userId, protocolVersion: '2025-11-25',
      supportsMcpAppsUi: false, createdAt: Date.now(), lastSeenAt: Date.now(),
    });
    const older = await store.beginRequest(sessionId, auth);
    const newer = await store.beginRequest(sessionId, auth);
    assert.ok(older && newer);
    await store.beginRequest(sessionId, auth); // A ping must not supersede either selection.
    await store.bindSelection(newer, { projectId: 'p2', sessionId: 'second' });
    await store.bindSelection(older, { projectId: 'p1', sessionId: 'first' });
    assert.equal((await store.get(sessionId))?.boundProjectId, 'p2');
    assert.equal((await store.get(sessionId))?.boundSessionId, 'second');
    const late = await store.beginRequest(sessionId, auth);
    assert.ok(late);
    await store.delete(sessionId);
    await store.bindSelection(late, { projectId: 'p3', sessionId: 'third' });
    assert.equal(await store.beginRequest(sessionId, auth), null);
  });

  for (const remote of [false, true]) {
    it(`deleting a session ${remote ? 'on another replica' : 'locally'} ends export waits and keeps ping at 404`,
      { timeout: 5000 }, async t => {
        const f = await startHttpExportWaits(t, remote ? createMemorySuperAgentClusterHub().eventBus : undefined, 1000);
        const replica = remote ? await f.startReplica() : f;
        assert.equal((await replica.remove(f.session)).status, 204);
        assert.equal(await f.sessionStore.get(f.session), null);
        await f.pending;
        assert.equal((await f.post({ jsonrpc: '2.0', id: 3, method: 'ping' }, f.session)).status, 404);
        assert.deepEqual(f.signals.map(signal => signal?.aborted), [true, true]);
        assert.equal(f.released.mock.callCount(), 2);
      });
  }

  it('catches deletion on another replica before the cancellation subscription is ready', { timeout: 5000 }, async t => {
    const ack = Promise.withResolvers<void>();
    const f = await startHttpExportWaits(t, {
      subscribe: async () => { await ack.promise; return async () => {}; },
      publish: async () => 0,
    }, 1000);
    const replica = await f.startReplica();
    assert.equal((await replica.remove(f.session)).status, 204);
    ack.resolve();
    await f.pending;
    assert.deepEqual(f.signals.map(signal => signal?.aborted), [true, true]);
  });

  it('preserves a newer selection across cross-replica cancellation and export status polls', { timeout: 5000 }, async t => {
    const f = await startHttpExportWaits(t, createMemorySuperAgentClusterHub().eventBus);
    const replica = await f.startReplica();
    const read = (projectId: string, exportJobId?: string) => f.post({
      jsonrpc: '2.0', id: 2, method: 'tools/call', params: {
        name: 'opendesign_project_read', arguments: { studio: 'motion', action: 'get', projectId, exportJobId },
      },
    }, f.session);
    const binding = async () => (await f.sessionStore.get(f.session))?.boundProjectId;
    assert.equal((await read('p2')).status, 200);
    assert.equal(await binding(), 'p2');
    assert.equal((await replica.post([f.cancel(1), f.cancel('1')], f.session)).status, 202);
    await f.pending;
    assert.equal(await binding(), 'p2');
    assert.equal((await read('p1', '44444444-4444-4444-8444-444444444444')).status, 200);
    assert.equal(await binding(), 'p2');
  });

  it('cancels individual export waits across HTTP POSTs in the owning MCP session', { timeout: 5000 }, async t => {
    const { handler, post, signals, session, other, cancel, pending, released } = await startHttpExportWaits(t);
    assert.equal((await post(cancel(1), other)).status, 202);
    assert.deepEqual(signals.map(signal => signal?.aborted), [false, false]);
    assert.equal((await post(cancel(1), session)).status, 202);
    assert.deepEqual(signals.map(signal => signal?.aborted), [true, false]);
    assert.equal(released.mock.callCount(), 1);
    assert.equal((await post([cancel(1), cancel('1')], session)).status, 202);
    assert.equal(signals[1]?.aborted, true);
    assert.equal(released.mock.callCount(), 2);
    const response = await pending;
    assert.equal(response.status, 200);
    assert.equal((await response.json() as unknown[]).length, 2);
    assert.equal(handler['inFlight'].size, 0);
  });

  it('routes cancellation across HTTP replicas only for the owned session and exact request ID', { timeout: 5000 }, async t => {
    const { eventBus } = createMemorySuperAgentClusterHub();
    const subscribe = t.mock.method(eventBus, 'subscribe');
    const publish = t.mock.method(eventBus, 'publish');
    const { startReplica, signals, session, other, cancel, pending, released } = await startHttpExportWaits(t, eventBus);
    const replicaB = await startReplica();
    const forbidden = await replicaB.handler.handle(new Request('https://cloud.opendesign.test/mcp', {
      method: 'POST', headers: { 'content-type': 'application/json', 'mcp-session-id': session },
      body: JSON.stringify(cancel(1)),
    }), makePilotAuth({ userId: 'other-user' }));
    assert.equal(forbidden.status, 404);
    assert.equal(publish.mock.callCount(), 0);
    assert.equal((await replicaB.post(cancel(1), other)).status, 202);
    assert.deepEqual(signals.map(signal => signal?.aborted), [false, false]);
    assert.equal((await replicaB.post(cancel(1), session)).status, 202);
    assert.deepEqual(signals.map(signal => signal?.aborted), [true, false]);
    assert.equal(released.mock.callCount(), 1);
    assert.equal(subscribe.mock.callCount(), 1);
    const [channel] = subscribe.mock.calls[0].arguments;
    assert.equal(await eventBus.publish(channel, { requestId: 'unrelated' }), 1);
    assert.equal((await replicaB.post(cancel('1'), session)).status, 202);
    assert.equal(signals[1]?.aborted, true);
    assert.equal(released.mock.callCount(), 2);
    assert.equal((await pending).status, 200);
    assert.equal(await eventBus.publish(channel, { requestId: '1' }), 0);
  });

  it('detaches pending session subscriptions when local cancellation races Redis ACK and publish fails', { timeout: 5000 }, async t => {
    const ack = Promise.withResolvers<void>();
    const close = t.mock.fn(async () => {});
    const channel = new EventBusChannel(close, ack.promise);
    const publish = t.mock.fn(async () => { throw new Error('offline'); });
    const eventBus: EventBus = {
      subscribe: (_channel, listener, options) => channel.subscribe(listener, options?.signal),
      publish,
    };
    const { post, session, cancel, pending, released } = await startHttpExportWaits(t, eventBus);
    assert.equal(channel.listeners.size, 1);
    assert.equal((await post([cancel(1), cancel('1')], session)).status, 202);
    assert.equal((await pending).status, 200);
    assert.equal(released.mock.callCount(), 2);
    assert.equal(publish.mock.callCount(), 2);
    assert.equal(channel.listeners.size, 0);
    assert.equal(channel['pending']?.size, 0);
    ack.resolve();
    await setImmediate();
    assert.deepEqual(close.mock.calls.map(call => call.arguments), [['pending'], ['acknowledged']]);
  });

  it('serves stateless read-only Design Catalog entries via opendesign_catalog without APP_DATA_DIR', async () => {
    const config = makeStatelessCloudConfig('opengame');
    assert.equal(config.APP_DATA_DIR, undefined);
    const dispatcher = new McpToolDispatcher(config, {});
    const auth = makePilotAuth();
    const localCatalog = designCatalog();

    const callCatalog = async (args: Record<string, unknown>) => {
      const res = await dispatcher.dispatch('opendesign_catalog', args, { auth, supportsMcpAppsUi: false });
      assert.notEqual(res.isError, true, JSON.stringify(res.structuredContent));
      return res.structuredContent as Record<string, any>;
    };

    // 1. Scenarios discovery + single scenario guide read
    const scenarios = await callCatalog({ studio: 'design', kind: 'scenarios', action: 'list' });
    assert.equal(scenarios.scenarios.length, localCatalog.scenarios().length);
    assert.ok(scenarios.scenarios.every((s: any) => typeof s.guide === 'string' && s.guide.length > 20));
    const singleScenario = await callCatalog({ studio: 'design', kind: 'scenarios', action: 'get', id: 'deck' });
    assert.equal(singleScenario.scenario.id, 'deck');
    assert.ok(singleScenario.scenario.guide.length > 50);

    const posterScenario = await callCatalog({ studio: 'design', kind: 'scenarios', action: 'get', id: 'poster' });
    assert.equal(posterScenario.scenario.id, 'poster');
    assert.ok(posterScenario.scenario.guide.length > 200);

    const documentScenario = await callCatalog({ studio: 'design', kind: 'scenarios', action: 'get', id: 'document' });
    assert.equal(documentScenario.scenario.id, 'document');
    assert.ok(documentScenario.scenario.guide.length > 200);

    const slidesAliasScenario = await callCatalog({ studio: 'design', kind: 'scenarios', action: 'get', id: 'slides' });
    assert.equal(slidesAliasScenario.scenario.id, 'deck');

    // 2. Design starter templates discovery + get (without leaking server filesystem dir)
    const posterTemplates = await callCatalog({ studio: 'design', kind: 'templates', action: 'list', scenario: 'poster', limit: 10 });
    assert.ok(posterTemplates.items.length >= 1, 'expected poster starter templates in design catalog');
    const slidesAliasTemplates = await callCatalog({ studio: 'design', kind: 'templates', action: 'list', scenario: 'slides', limit: 3 });
    assert.ok(slidesAliasTemplates.items.length > 0 && slidesAliasTemplates.items.every((t: any) => t.scenario === 'deck'));
    const templates = await callCatalog({ studio: 'design', kind: 'templates', action: 'list', scenario: 'prototype', limit: 3 });
    assert.ok(templates.items.length > 0 && templates.items.length <= 3);
    assert.ok(templates.total >= templates.items.length);
    const templateId = templates.items[0].id as string;
    const templateDetail = await callCatalog({ studio: 'design', kind: 'templates', action: 'get', id: templateId });
    assert.equal(templateDetail.template.id, templateId);
    assert.equal('dir' in templateDetail.template, false, 'server OS path dir must never leak in cloud catalog responses');
    assert.equal('entryContent' in templateDetail, false, 'templates get must omit raw entryContent by default');
    assert.equal(templateDetail.entry, templateDetail.template.entry);
    assert.ok(Array.isArray(templateDetail.files) && templateDetail.files.length > 0);
    assert.ok(templateDetail.files.some((f: any) => f.path === templateDetail.entry && typeof f.size === 'number' && f.size > 0));
    assert.match(String(templateDetail.hint), /templateId=/);

    const templateEntryRef = await callCatalog({
      studio: 'design',
      kind: 'templates',
      action: 'get',
      id: templateId,
      referencePath: templateDetail.entry,
    });
    assert.equal('entryContent' in templateEntryRef, false);
    assert.equal(templateEntryRef.referencePath, templateDetail.entry);
    assert.ok(typeof templateEntryRef.referenceContent === 'string' && templateEntryRef.referenceContent.length > 20);
    const badTemplateRef = await dispatcher.dispatch(
      'opendesign_catalog',
      { studio: 'design', kind: 'templates', action: 'get', id: templateId, referencePath: '../catalog.json' },
      { auth, supportsMcpAppsUi: false },
    );
    assert.equal(badTemplateRef.isError, true);
    assert.equal((badTemplateRef.structuredContent as any).error.status, 404);

    // 3. Curated vertical design skills/styles discovery, pagination, Chinese title search, and referencePath read
    const allSkills = localCatalog.skills();
    const skillsPage1 = await callCatalog({ studio: 'design', kind: 'skills', action: 'list', limit: 4 });
    assert.equal(skillsPage1.total, allSkills.length);
    assert.equal(skillsPage1.skills.length, 4);
    assert.equal(skillsPage1.nextCursor, '4');

    const zhMentions = JSON.parse(
      readFileSync(fileURLToPath(new URL('../../shared/design-mention-titles.zh-CN.json', import.meta.url)), 'utf8'),
    ) as { skills: Record<string, string> };
    const sampleZhEntry = Object.entries(zhMentions.skills).find(([id, zh]) => Boolean(zh) && localCatalog.skill(id));
    assert.ok(sampleZhEntry, 'expected at least one design skill with a Chinese title');
    const [expectedZhSkillId, zhTitle] = sampleZhEntry;
    const zhQuery = zhTitle.slice(0, Math.min(4, zhTitle.length));
    const zhSearch = await callCatalog({ studio: 'design', kind: 'skills', action: 'search', query: zhQuery, limit: 10 });
    assert.ok(
      zhSearch.skills.some((item: any) => item.id === expectedZhSkillId),
      `Expected Chinese query "${zhQuery}" to find ${expectedZhSkillId}`,
    );

    const skillDetail = await callCatalog({ studio: 'design', kind: 'skills', action: 'get', id: expectedZhSkillId });
    assert.equal(skillDetail.skill.id, expectedZhSkillId);
    assert.ok(skillDetail.skill.content.length > 50);

    const skillWithRef = allSkills.map(s => localCatalog.skill(s.id)).find(d => d && d.references.length > 0);
    if (skillWithRef) {
      const refPath = skillWithRef.references[0];
      const refRead = await callCatalog({
        kind: 'skills',
        action: 'get',
        id: skillWithRef.id,
        referencePath: refPath,
      });
      assert.equal(refRead.studio, 'design');
      assert.equal(refRead.referencePath, refPath);
      assert.ok(typeof refRead.content === 'string' && refRead.content.length > 10);
    }

    // 4. Design systems & craft references
    const systems = await callCatalog({ kind: 'design_systems', action: 'list', limit: 5 });
    assert.ok(systems.systems.length > 0);
    const firstSystemId = systems.systems[0].id as string;
    const sysDetail = await callCatalog({ kind: 'design_systems', action: 'get', id: firstSystemId });
    assert.equal(sysDetail.system.id, firstSystemId);
    assert.equal('tokensCss' in sysDetail.system, false, 'design_systems get must omit raw tokensCss by default');
    assert.equal('designMd' in sysDetail.system, false, 'design_systems get must omit full designMd by default');
    assert.deepEqual(sysDetail.system.files, ['DESIGN.md', 'tokens.css']);
    assert.ok(typeof sysDetail.system.guideExcerpt === 'string' && sysDetail.system.guideExcerpt.length > 40 && sysDetail.system.guideExcerpt.length <= 1400);
    assert.ok(sysDetail.system.tokenSummary && sysDetail.system.tokenSummary.totalTokens > 0);
    assert.match(String(sysDetail.system.installHint), new RegExp(`design-system:${firstSystemId}`));

    const sysTokensRef = await callCatalog({
      kind: 'design_systems',
      action: 'get',
      id: firstSystemId,
      referencePath: 'tokens.css',
    });
    assert.equal(sysTokensRef.referencePath, 'tokens.css');
    assert.equal(sysTokensRef.content, localCatalog.system(firstSystemId)!.tokensCss);
    assert.equal('tokensCss' in sysTokensRef.system, false);

    const sysGuideRef = await callCatalog({
      kind: 'design_systems',
      action: 'get',
      id: firstSystemId,
      referencePath: 'DESIGN.md',
    });
    assert.equal(sysGuideRef.referencePath, 'DESIGN.md');
    assert.equal(sysGuideRef.content, localCatalog.system(firstSystemId)!.designMd);

    const badSysRef = await dispatcher.dispatch(
      'opendesign_catalog',
      { kind: 'design_systems', action: 'get', id: firstSystemId, referencePath: '../catalog.json' },
      { auth, supportsMcpAppsUi: false },
    );
    assert.equal(badSysRef.isError, true);
    assert.equal((badSysRef.structuredContent as any).error.status, 404);

    const craftList = await callCatalog({ kind: 'craft', action: 'list' });
    assert.ok(craftList.craft.length > 0);
    const craftDoc = await callCatalog({ kind: 'craft', action: 'get', id: craftList.craft[0].id });
    assert.ok(typeof craftDoc.content === 'string' && craftDoc.content.length > 20);

    // 5. Built-in 3D prop catalog search via opendesign_catalog(kind="models_3d") works statelessly offline
    const props3d = await callCatalog({ studio: 'game', kind: 'models_3d', action: 'search', query: 'drift', limit: 10 });
    assert.equal(props3d.studio, 'game');
    assert.equal(props3d.kind, 'models_3d');
    assert.ok(
      Array.isArray(props3d.models) && props3d.models.some((item: any) => item.id === 'opengame-kits:vehicles/drift_coupe'),
      `Expected built-in opengame-kits drift_coupe in models_3d search: ${JSON.stringify(props3d)}`,
    );
  });

  it('serves the game skill and its references only on request when no Prism package is bound', async () => {
    const dispatcher = new McpToolDispatcher(makeStatelessCloudConfig(), {});
    const ctx = { auth: makePilotAuth(), supportsMcpAppsUi: false };
    const catalog = (args: Record<string, unknown>) =>
      dispatcher.dispatch('opendesign_catalog', { studio: 'game', kind: 'skills', ...args }, ctx);
    const list = await catalog({ action: 'list' });
    assert.notEqual(list.isError, true);
    assert.doesNotMatch(JSON.stringify(list.structuredContent), /runSelfTests/);
    for (const file of ['SKILL.md', 'references/game-remix-customize.md']) {
      const reference = file === 'SKILL.md' ? {} : { referencePath: file };
      const result = await catalog({ action: 'get', id: 'game', ...reference });
      assert.notEqual(result.isError, true);
      assert.equal(result.structuredContent?.content,
        readFileSync(new URL(`../../skills-v2/game/${file}`, import.meta.url), 'utf8'));
    }
    for (const name of ['OneHandInput', 'SafeAudioKit', 'PlayableShell']) {
      const referencePath = `kits/${name}.js`;
      const result = await catalog({ action: 'get', id: 'game', referencePath });
      assert.notEqual(result.isError, true);
      const body = result.structuredContent as Record<string, any>;
      assert.equal(body.content, undefined, `Catalog must not dump raw JS source for ${referencePath}`);
      assert.equal(body.runtimeKit?.files?.[0], referencePath);
      assert.match(String(body.installHint ?? ''), /acquire_catalog/);
      assert.ok(JSON.stringify(body).length < 1500, `Expected compact kit metadata for ${referencePath}`);
    }
    const kitList = await catalog({ action: 'get', id: 'game', referencePath: 'kits' });
    assert.notEqual(kitList.isError, true);
    assert.deepEqual(
      ((kitList.structuredContent as any)?.runtimeKits ?? []).map((k: any) => k.id),
      ['one-hand-input', 'safe-audio', 'playable-shell', 'three-3d', 'characters-cc0'],
    );
    for (const referencePath of ['../media/SKILL.md', 'references/missing.md', 'kits/unknown.js']) {
      const result = await catalog({ action: 'get', id: 'game', referencePath });
      assert.equal(result.isError, true);
    }
  });

  it('serves real read-only Design Catalog entries to external MCP callers via legacy openmotion_design_catalog', async () => {
    const config = makeStatelessCloudConfig('openmotion');
    const dispatcher = new McpToolDispatcher(config, {});
    const auth = makePatAuth();

    const callLegacy = async (args: Record<string, unknown>) =>
      dispatcher.dispatch('openmotion_design_catalog', args, { auth, supportsMcpAppsUi: false });

    const scenarios = await callLegacy({ action: 'list_scenarios' });
    assert.equal(scenarios.isError, undefined);
    const scenarioList = (scenarios.structuredContent as any).scenarios as Array<{ id: string; guide: string }>;
    assert.equal(scenarioList.length, 8);
    for (const s of scenarioList) {
      assert.doesNotMatch(s.guide, /\.od-frames\//, `scenario guide "${s.id}" must not reference unstaged .od-frames/ files`);
    }

    const templates = await callLegacy({ action: 'list_templates', scenario: 'deck', limit: 5 });
    assert.equal(templates.isError, undefined);
    const templateItems = (templates.structuredContent as any).items as Array<{ id: string }>;
    assert.ok(templateItems.length > 0, 'list_templates must return real items instead of empty P2 stub');

    const tplDetail = await callLegacy({ action: 'get_template', id: templateItems[0].id });
    assert.equal(tplDetail.isError, undefined);
    const tplPayload = tplDetail.structuredContent as any;
    assert.equal('dir' in tplPayload.template, false);
    assert.equal('entryContent' in tplPayload, false, 'legacy get_template must omit raw entryContent by default');
    assert.ok(Array.isArray(tplPayload.files) && tplPayload.files.length > 0);
    assert.match(tplPayload.hint, /openmotion_design_project/);
    assert.doesNotMatch(tplPayload.hint, /opendesign_/);

    const tplRef = await callLegacy({ action: 'get_template', id: templateItems[0].id, referencePath: tplPayload.entry });
    assert.equal(tplRef.isError, undefined);
    assert.ok(typeof (tplRef.structuredContent as any).referenceContent === 'string' && (tplRef.structuredContent as any).referenceContent.length > 20);

    const skills = await callLegacy({ action: 'list_skills', limit: 5 });
    assert.equal(skills.isError, undefined);
    const skillItems = (skills.structuredContent as any).skills as Array<{ id: string }>;
    assert.equal(skillItems.length, 5);
    assert.ok((skills.structuredContent as any).total > 5);

    const skillDetail = await callLegacy({ action: 'get_skill', id: skillItems[0].id });
    assert.equal(skillDetail.isError, undefined);
    assert.equal((skillDetail.structuredContent as any).skill.id, skillItems[0].id);

    const systems = await callLegacy({ action: 'list_design_systems', limit: 3 });
    assert.equal(systems.isError, undefined);
    const systemItems = (systems.structuredContent as any).systems as Array<{ id: string }>;
    assert.ok(systemItems.length > 0);

    const systemDetail = await callLegacy({ action: 'get_design_system', id: systemItems[0].id });
    assert.equal(systemDetail.isError, undefined);
    const legacySysPayload = systemDetail.structuredContent as any;
    assert.equal('tokensCss' in legacySysPayload.system, false, 'legacy get_design_system must omit raw tokensCss by default');
    assert.equal('designMd' in legacySysPayload.system, false, 'legacy get_design_system must omit full designMd by default');
    assert.ok(typeof legacySysPayload.system.guideExcerpt === 'string' && legacySysPayload.system.guideExcerpt.length > 20);
    assert.match(legacySysPayload.system.installHint, /openmotion_design_project\(action="apply_design_system"/);
    assert.doesNotMatch(legacySysPayload.system.installHint, /opendesign_/);

    const legacySysTokens = await callLegacy({ action: 'get_design_system', id: systemItems[0].id, referencePath: 'tokens.css' });
    assert.equal(legacySysTokens.isError, undefined);
    assert.equal((legacySysTokens.structuredContent as any).referencePath, 'tokens.css');
    assert.ok(typeof (legacySysTokens.structuredContent as any).content === 'string' && (legacySysTokens.structuredContent as any).content.includes('--'));

    const missing = await callLegacy({ action: 'get_skill', id: 'nonexistent-design-style-999' });
    assert.equal(missing.isError, true);
    assert.equal((missing.structuredContent as any).error.status, 404);
  });

  it('enforces viewer/read-only workspace blocks and scopes on all Motion Pilot writes while allowing reads', async () => {
    const config = makeStatelessCloudConfig('opengame');
    const calls: string[] = [];
    const dispatcher = new McpToolDispatcher(config, {
      projects: {
        async getProject() { calls.push('getProject'); return { projectId: 'p1', revision: 'a'.repeat(64), currentVersionId: 'v1', files: [] }; },
        async createProject() { calls.push('createProject'); return { projectId: 'p1', sessionId: 's1' }; },
        async editProject() { calls.push('editProject'); return { projectId: 'p1', revision: 'b'.repeat(64) }; },
        async openPreview(_auth, args) { calls.push(`openPreview:${String(args.action)}`); return { projectId: 'p1' }; },
        async manageProject(_auth, args) { calls.push(`manageProject:${String(args.action)}`); return { projectId: 'p1' }; },
      },
      versions: {
        async listVersions() { calls.push('listVersions'); return { versions: [] }; },
        async restoreVersion() { calls.push('restoreVersion'); return { projectId: 'p1', versionId: 'v2' }; },
      },
      exports: {
        async exportRequest() { calls.push('exportRequest'); return { jobId: 'job-1' }; },
        async exportCancel() { calls.push('exportCancel'); return { jobId: 'job-1', state: 'cancelled' }; },
      },
    });

    const rev = 'a'.repeat(64);
    const writeCalls: Array<[string, Record<string, unknown>]> = [
      ['opendesign_project_write', { studio: 'motion', action: 'create', requestId: 'r1', title: 'T', requirements: 'R' }],
      ['opendesign_project_write', { studio: 'motion', action: 'update_meta', projectId: 'p1', title: 'T2' }],
      ['opendesign_project_write', { studio: 'motion', action: 'archive', projectId: 'p1', requestId: 'r2' }],
      ['opendesign_project_write', { studio: 'motion', action: 'restore_version', projectId: 'p1', requestId: 'r3', versionId: 'v1', expectedRevision: rev, expectedVersionId: 'v1' }],
      ['opendesign_file_write', { studio: 'motion', action: 'write', projectId: 'p1', requestId: 'r4', expectedRevision: rev, expectedVersionId: 'v1', files: [{ path: 'index.html', content: 'hi' }] }],
      ['opendesign_studio_action', { studio: 'motion', action: 'export', projectId: 'p1', requestId: 'r5', params: { subAction: 'request' } }],
      ['opendesign_studio_action', { studio: 'motion', action: 'canvas', projectId: 'p1', requestId: 'r6', params: { expectedRevision: rev, expectedVersionId: 'v1', compositionPath: 'index.html', ratio: '9:16', fit: 'contain' } }],
      ['opendesign_studio_action', { studio: 'motion', action: 'work_round', projectId: 'p1', requestId: 'r7', params: { subAction: 'begin', mode: 'create' } }],
    ];

    for (const actor of [makePilotAuth({ role: 'viewer' }), makePilotAuth({ effectiveWriteAccess: 'read_only' })]) {
      for (const [tool, args] of writeCalls) {
        const res = await dispatcher.dispatch(tool, args, { auth: actor, supportsMcpAppsUi: false });
        assert.equal(res.isError, true, `${tool} should fail for read-only actor`);
        assert.equal((res.structuredContent as any).error.status, 403);
      }
    }
    assert.deepEqual(calls, [], 'zero backend mutations may run for viewer or read_only workspace');

    // Read-only Motion & Catalog operations succeed for viewer
    const viewer = makePilotAuth({ role: 'viewer' });
    for (const [tool, args] of [
      ['opendesign_project_read', { studio: 'motion', action: 'get', projectId: 'p1' }],
      ['opendesign_project_read', { studio: 'motion', action: 'versions', projectId: 'p1' }],
      ['opendesign_file_read', { studio: 'motion', projectId: 'p1' }],
      ['opendesign_verify', { studio: 'motion', projectId: 'p1', verifier: 'info' }],
      ['opendesign_studio_action', { studio: 'motion', action: 'work_round', projectId: 'p1', params: { subAction: 'open' } }],
    ] as const) {
      const res = await dispatcher.dispatch(tool, args, { auth: viewer, supportsMcpAppsUi: false });
      assert.equal(res.isError, undefined, `${tool} should succeed for viewer: ${JSON.stringify(res.structuredContent)}`);
    }
    assert.deepEqual(calls, ['getProject', 'listVersions', 'getProject', 'getProject', 'openPreview:open']);

    // OPEND-8646: opendesign_file_write defaults studio="motion" and synthesizes a deterministic requestId when omitted.
    const editReqs: Array<Record<string, unknown>> = [];
    const autoFwDispatcher = new McpToolDispatcher(config, {
      projects: {
        async getProject() { return {}; },
        async createProject() { return {}; },
        async editProject(_auth, args) { editReqs.push(args); return { id: 'p1', revision: 'b'.repeat(64) }; },
        async openPreview() { return {}; },
        async manageProject() { return {}; },
      },
    });
    const editor = makePilotAuth({ role: 'editor' });
    const fwArgs = {
      action: 'write',
      projectId: 'p1',
      expectedRevision: rev,
      expectedVersionId: 'v1',
      files: [{ path: 'index.html', content: '<h1>Motion</h1>' }],
    };
    const rA = await autoFwDispatcher.dispatch('opendesign_file_write', fwArgs, { auth: editor, supportsMcpAppsUi: false });
    const rB = await autoFwDispatcher.dispatch('opendesign_file_write', fwArgs, { auth: editor, supportsMcpAppsUi: false });
    assert.equal(rA.isError, undefined, JSON.stringify(rA.structuredContent));
    assert.equal(rB.isError, undefined, JSON.stringify(rB.structuredContent));
    assert.equal(editReqs.length, 2);
    assert.match(String(editReqs[0].requestId), /^auto-fw-[0-9a-f]{24}$/);
    assert.equal(editReqs[0].requestId, editReqs[1].requestId, 'identical retry must synthesize the exact same requestId');
  });

  it('T1-07: serves opendesign_catalog(studio="tv") templates & skills and merges TV templates in cross-studio lookup', async () => {
    const config = makeStatelessCloudConfig('opengame');
    const auth = makePilotAuth();
    const tvTemplates = [
      {
        id: 'tpl-short-drama-9x16',
        kind: 'workflow' as const,
        name: 'Urban Suspense Short Drama',
        description: '9:16 vertical short drama starter graph',
        category: 'short-drama',
        aspectRatio: '9:16',
        tags: ['short-drama', 'vertical'],
        nodeCount: 12,
      },
      {
        id: 'tpl-comic-changan-16x9',
        kind: 'workflow' as const,
        name: 'Changan Motion Comic',
        description: '16:9 stylized guofeng motion comic',
        category: 'comic-drama',
        aspectRatio: '16:9',
        tags: ['comic', 'guofeng'],
        nodeCount: 10,
      },
    ];
    const dispatcher = new McpToolDispatcher(config, {
      pilotTv: {
        listProjects: async () => ({ projects: [], nextCursor: null }),
        getCanvas: async () => { throw new Error('unused'); },
        createProject: async () => { throw new Error('unused'); },
        authorCanvas: async () => { throw new Error('unused'); },
        previewQuote: async () => { throw new Error('unused'); },
        getQuoteStatus: async () => null,
        executeStageProduce: async () => { throw new Error('unused'); },
        adaptDrama: async () => ({}),
        sculta3d: async () => ({}),
        interactiveStory: async () => ({}),
        getInteractiveStory: async () => { throw new Error('unused'); },
        listInteractiveStories: async () => ({ stories: [] }),
        listJobs: async () => ({ jobs: [] }),
        getJob: async () => null,
        cancelJob: async () => { throw new Error('unused'); },
        listTemplates: async (_actor, query) => {
          const q = query?.query?.trim().toLowerCase();
          return {
            templates: q
              ? tvTemplates.filter(item => `${item.id} ${item.name} ${item.description} ${item.category}`.toLowerCase().includes(q))
              : tvTemplates,
          };
        },
      },
    });

    // Pilot turn catalog schema advertises studio="tv"
    const catalogTool = pilotTurnTools().find(t => t.name === 'opendesign_catalog')!;
    const studioEnum = ((catalogTool.inputSchema.properties as Record<string, { enum?: string[] }>).studio)?.enum ?? [];
    assert.ok(studioEnum.includes('tv'), 'pilotTurnTools opendesign_catalog must include studio="tv"');

    // studio="tv" list / search / get
    const listed = await dispatcher.dispatch(
      'opendesign_catalog',
      { studio: 'tv', kind: 'templates', action: 'list' },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(listed.isError, true, JSON.stringify(listed.structuredContent));
    assert.equal((listed.structuredContent as { studio: string; total: number }).studio, 'tv');
    assert.equal((listed.structuredContent as { total: number }).total, 2);

    const searched = await dispatcher.dispatch(
      'opendesign_catalog',
      { studio: 'tv', kind: 'templates', action: 'search', query: 'changan' },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(searched.isError, true, JSON.stringify(searched.structuredContent));
    assert.equal((searched.structuredContent as { templates: Array<{ id: string }> }).templates[0]?.id, 'tpl-comic-changan-16x9');

    const got = await dispatcher.dispatch(
      'opendesign_catalog',
      { studio: 'tv', kind: 'templates', action: 'get', id: 'tpl-short-drama-9x16' },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(got.isError, true, JSON.stringify(got.structuredContent));
    assert.equal((got.structuredContent as { template: { id: string } }).template.id, 'tpl-short-drama-9x16');
    assert.match(String((got.structuredContent as { hint: string }).hint), /templateId="tpl-short-drama-9x16"/);

    // Cross-studio lookup (studio omitted) includes TV templates on list and auto-resolves on get
    const crossList = await dispatcher.dispatch(
      'opendesign_catalog',
      { kind: 'templates', action: 'list', limit: 10 },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(crossList.isError, true, JSON.stringify(crossList.structuredContent));
    assert.equal((crossList.structuredContent as { tv?: { total: number } }).tv?.total, 2);

    const crossGet = await dispatcher.dispatch(
      'opendesign_catalog',
      { kind: 'templates', action: 'get', id: 'tpl-short-drama-9x16' },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(crossGet.isError, true, JSON.stringify(crossGet.structuredContent));
    assert.equal((crossGet.structuredContent as { studio: string }).studio, 'tv');

    // studio="tv" skills catalog + cross-studio skills aggregation includes tv
    const tvSkills = await dispatcher.dispatch(
      'opendesign_catalog',
      { studio: 'tv', kind: 'skills', action: 'list' },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(tvSkills.isError, true, JSON.stringify(tvSkills.structuredContent));
    assert.equal((tvSkills.structuredContent as { studio: string }).studio, 'tv');

    const crossSkills = await dispatcher.dispatch(
      'opendesign_catalog',
      { kind: 'skills', action: 'list', limit: 10 },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(crossSkills.isError, true, JSON.stringify(crossSkills.structuredContent));
    assert.ok(
      ((crossSkills.structuredContent as { tv?: { total: number; skills: unknown[] } }).tv?.total ?? 0) >= 1,
      'cross-studio skills list must include TV skills',
    );
  });

  it('normalizes opendesign_catalog aliases and nested params while rejecting conflicts and dual aliases (OPEND-7937)', async () => {
    const config = makeStatelessCloudConfig('opengame');
    const dispatcher = new McpToolDispatcher(config, {});
    const auth = makePilotAuth();
    const localCatalog = designCatalog();
    const firstSystemId = localCatalog.systems()[0].id;
    const firstCraftId = localCatalog.craft()[0].id;

    // 1. Extended ID aliases (designSystemId, scenarioId, craftId) & query aliases (search, keyword) & params unwrap
    const dsByAlias = await dispatcher.dispatch(
      'opendesign_catalog',
      { studio: 'design', kind: 'design_systems', action: 'get', designSystemId: firstSystemId },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(dsByAlias.isError, true, JSON.stringify(dsByAlias.structuredContent));
    assert.equal((dsByAlias.structuredContent as any).system.id, firstSystemId);

    const scenarioByAlias = await dispatcher.dispatch(
      'opendesign_catalog',
      { studio: 'design', kind: 'scenarios', action: 'get', scenarioId: 'deck' },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(scenarioByAlias.isError, true, JSON.stringify(scenarioByAlias.structuredContent));
    assert.equal((scenarioByAlias.structuredContent as any).scenario.id, 'deck');

    const craftByAlias = await dispatcher.dispatch(
      'opendesign_catalog',
      { studio: 'design', kind: 'craft', action: 'get', craftId: firstCraftId },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(craftByAlias.isError, true, JSON.stringify(craftByAlias.structuredContent));
    assert.equal((craftByAlias.structuredContent as any).id, firstCraftId);

    const searchByParams = await dispatcher.dispatch(
      'opendesign_catalog',
      { studio: 'design', kind: 'templates', action: 'list', params: { scenario: 'poster', limit: 2 } },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(searchByParams.isError, true, JSON.stringify(searchByParams.structuredContent));
    assert.ok((searchByParams.structuredContent as any).items.length >= 1);

    const searchByKeyword = await dispatcher.dispatch(
      'opendesign_catalog',
      { studio: 'design', kind: 'scenarios', action: 'search', keyword: 'deck' },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(searchByKeyword.isError, true, JSON.stringify(searchByKeyword.structuredContent));
    assert.ok((searchByKeyword.structuredContent as any).scenarios.some((s: any) => s.id === 'deck'));

    const templatesByScenarioId = await dispatcher.dispatch(
      'opendesign_catalog',
      { studio: 'design', kind: 'templates', action: 'list', scenarioId: 'deck', limit: 5 },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(templatesByScenarioId.isError, true, JSON.stringify(templatesByScenarioId.structuredContent));
    const deckItems = (templatesByScenarioId.structuredContent as any).items as Array<{ scenario?: string }>;
    assert.ok(deckItems.length > 0 && deckItems.every(item => item.scenario === 'deck'));

    const searchByScenarioIdAlias = await dispatcher.dispatch(
      'opendesign_catalog',
      { studio: 'design', kind: 'templates', action: 'search', scenarioId: 'slides', limit: 5 },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(searchByScenarioIdAlias.isError, true, JSON.stringify(searchByScenarioIdAlias.structuredContent));
    const slidesItems = (searchByScenarioIdAlias.structuredContent as any).items as Array<{ scenario?: string }>;
    assert.ok(slidesItems.length > 0 && slidesItems.every(item => item.scenario === 'deck'));

    // 2. Reject top-level vs params conflict, unknown params keys, dual aliases, and unused action-specific aliases
    for (const badCatalogArgs of [
      { studio: 'design', kind: 'scenarios', action: 'get', id: 'deck', params: { id: 'poster' } },
      { studio: 'design', kind: 'scenarios', action: 'get', id: 'deck', scenarioId: 'poster' },
      { studio: 'design', kind: 'skills', action: 'get', skillId: 'a', templateId: 'b' },
      { studio: 'design', kind: 'scenarios', action: 'search', q: 'deck', search: 'poster' },
      { studio: 'design', kind: 'scenarios', action: 'list', params: { unknownKey: 'bad' } },
      { studio: 'design', kind: 'templates', action: 'list', templateId: 'some-template' },
      { studio: 'design', kind: 'templates', action: 'list', scenario: 'poster', scenarioId: 'deck' },
      { studio: 'design', kind: 'design_systems', action: 'list', scenarioId: 'deck' },
      { studio: 'design', kind: 'scenarios', action: 'get', id: 'deck', q: 'deck' },
    ]) {
      const res = await dispatcher.dispatch('opendesign_catalog', badCatalogArgs, { auth, supportsMcpAppsUi: false });
      assert.equal(res.isError, true, `Expected error for ${JSON.stringify(badCatalogArgs)}`);
      assert.equal((res.structuredContent as any).error.status, 400);
    }
  });
});
