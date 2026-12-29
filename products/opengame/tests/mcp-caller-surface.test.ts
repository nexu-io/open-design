import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fixture } from './fixtures.ts';
import { pluginRoot } from '../hyperframes.ts';
import { handler } from '../server.ts';
import { mcpHttpFor } from '../gateway/mcp-http.ts';
import { withCallerSurfaceEnv } from '../gateway/agent-discovery.ts';
import { AssetAgentRpc } from '../gateway/asset-chat.ts';
import { SuperAgentConversations } from '../gateway/super-agent.ts';
import { createTracker, validProperties, type PendingEvent } from '../tracking/core.ts';
import { omEvents as eventRegistry, studioEvents } from '../tracking/events.ts';
import { mcpCallerSurfaces, normalizeMcpCallerSurface, toolFinishedFields } from '../tracking/tool-fields.ts';

test('caller_surface schema allows closed enum values and rejects arbitrary strings', () => {
  assert.deepEqual([...mcpCallerSurfaces], ['external_mcp', 'studio_super_agent', 'studio_asset_chat']);
  assert.equal(normalizeMcpCallerSurface('external_mcp'), 'external_mcp');
  assert.equal(normalizeMcpCallerSurface('  STUDIO_SUPER_AGENT '), 'studio_super_agent');
  assert.equal(normalizeMcpCallerSurface('studio_asset_chat'), 'studio_asset_chat');
  assert.equal(normalizeMcpCallerSurface('arbitrary_surface'), undefined);
  assert.equal(normalizeMcpCallerSurface(''), undefined);
  assert.equal(normalizeMcpCallerSurface(123), undefined);

  const base = {
    tool_name: 'motion_list_templates',
    call_id: crypto.randomUUID(),
    accepted: true,
    outcome: 'success',
    duration_ms: 12,
  };
  for (const surface of mcpCallerSurfaces) {
    assert.equal(validProperties(eventRegistry, 'mcp_tool_started', { tool_name: base.tool_name, call_id: base.call_id, accepted: true, caller_surface: surface }), true);
    assert.equal(validProperties(eventRegistry, 'mcp_tool_finished', { ...base, caller_surface: surface }), true);
  }
  assert.equal(validProperties(eventRegistry, 'mcp_tool_finished', { ...base, caller_surface: 'untrusted_free_text' }), false);
});

test('real stdio mcp.ts emits caller_surface across default, env, _meta, invalid fallback, and internalProbe suppression', () => fixture(async store => {
  const events: any[] = [];
  const context = { runtimeRoot: pluginRoot };
  const server = createServer(async (req, res) => {
    if (req.url?.startsWith('/batch')) {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      events.push(...JSON.parse(Buffer.concat(chunks).toString()).batch);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"status":1}');
    } else {
      await handler(req, res, store, context);
    }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert(address && typeof address !== 'string');
  await writeFile(path.join(store.directory, 'preview.json'), JSON.stringify({ port: address.port }));

  async function runStdio(messages: unknown[], extraEnv: Record<string, string | undefined> = {}) {
    const testRunId = crypto.randomUUID();
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      APP_DATA_DIR: store.directory,
      APP_TELEMETRY: '1',
      DO_NOT_TRACK: '0',
      APP_TRACKING_ENV: 'test',
      APP_TRACKING_TEST_RUN_ID: testRunId,
      APP_POSTHOG_HOST: `http://127.0.0.1:${address.port}`,
      APP_POSTHOG_KEY: 'phc_test',
    };
    delete env.OPENGAME_CALLER_SURFACE;
    delete env.OPENMOTION_CALLER_SURFACE;
    for (const [k, v] of Object.entries(extraEnv)) {
      if (v === undefined) delete env[k];
      else env[k] = v;
    }

    const beforeCount = events.length;
    const child = spawn(process.execPath, ['--experimental-strip-types', 'mcp.ts'], {
      cwd: pluginRoot,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let output = '', error = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { error += chunk; });
    const done = new Promise<void>((resolve, reject) => {
      child.once('error', reject);
      child.once('close', code => code === 0 ? resolve() : reject(new Error(`mcp.ts exited ${code}: ${error}`)));
    });
    const timer = setTimeout(() => child.kill('SIGKILL'), 20_000);
    try {
      child.stdin.end(messages.map(m => JSON.stringify(m) + '\n').join(''));
      await done;
    } finally {
      clearTimeout(timer);
    }
    const batch = events.slice(beforeCount).filter(ev => ev.properties?.test_run_id === testRunId);
    const replies = output.trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
    return { batch, replies, testRunId };
  }

  try {
    const listCall = (id: number, meta?: Record<string, unknown>) => ({
      jsonrpc: '2.0',
      id,
      method: 'tools/call',
      params: {
        name: 'openmotion_list_templates',
        arguments: {},
        ...(meta ? { _meta: meta } : {}),
      },
    });

    // Case 1: Default external MCP
    const c1 = await runStdio([listCall(1)]);
    const s1 = c1.batch.filter(e => e.event === 'mcp_tool_started');
    const f1 = c1.batch.filter(e => e.event === 'mcp_tool_finished');
    assert.equal(s1.length, 1);
    assert.equal(f1.length, 1);
    assert.equal(s1[0].properties.caller_surface, 'external_mcp');
    assert.equal(f1[0].properties.caller_surface, 'external_mcp');
    assert.equal(s1[0].properties.call_id, f1[0].properties.call_id);
    assert.equal(f1[0].properties.env, 'test');

    // Case 2: Studio Super Agent via OPENGAME_CALLER_SURFACE env
    const c2 = await runStdio([listCall(2)], { OPENGAME_CALLER_SURFACE: 'studio_super_agent' });
    const s2 = c2.batch.filter(e => e.event === 'mcp_tool_started');
    const f2 = c2.batch.filter(e => e.event === 'mcp_tool_finished');
    assert.equal(s2.length, 1);
    assert.equal(f2.length, 1);
    assert.equal(s2[0].properties.caller_surface, 'studio_super_agent');
    assert.equal(f2[0].properties.caller_surface, 'studio_super_agent');

    // Case 3: Studio Asset Chat via OPENMOTION_CALLER_SURFACE fallback env
    const c3 = await runStdio([listCall(3)], { OPENMOTION_CALLER_SURFACE: 'studio_asset_chat' });
    assert.equal(c3.batch.find(e => e.event === 'mcp_tool_finished')?.properties.caller_surface, 'studio_asset_chat');

    // Case 4: Explicit _meta overrides env
    const c4 = await runStdio(
      [listCall(4, { 'opengame/callerSurface': 'studio_super_agent' })],
      { OPENGAME_CALLER_SURFACE: 'external_mcp' },
    );
    assert.equal(c4.batch.find(e => e.event === 'mcp_tool_started')?.properties.caller_surface, 'studio_super_agent');
    assert.equal(c4.batch.find(e => e.event === 'mcp_tool_finished')?.properties.caller_surface, 'studio_super_agent');

    // Case 5: Invalid env safely degrades to external_mcp without breaking tool execution
    const c5 = await runStdio([listCall(5)], { OPENGAME_CALLER_SURFACE: 'spoofed_value' });
    assert.equal(Boolean(c5.replies[0]?.result?.isError), false);
    assert.equal(c5.batch.find(e => e.event === 'mcp_tool_finished')?.properties.caller_surface, 'external_mcp');

    // Case 6: Negative control — internalProbe emits 0 MCP lifecycle events
    const c6 = await runStdio([listCall(6, { 'openmotion/internalProbe': true })], { OPENGAME_CALLER_SURFACE: 'studio_super_agent' });
    assert.equal(c6.batch.filter(e => e.event === 'mcp_tool_started' || e.event === 'mcp_tool_finished').length, 0);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}, false));

test('Streamable HTTP /mcp reads X-OpenGame-Caller-Surface header, emits exact caller_surface events, and mcp-http-relay forwards OPENGAME_CALLER_SURFACE', () => fixture(async store => {
  const receivedHeaders: Record<string, string | undefined>[] = [];
  const events: any[] = [];
  const testRunId = crypto.randomUUID();
  const prevEnv = {
    APP_TELEMETRY: process.env.APP_TELEMETRY,
    DO_NOT_TRACK: process.env.DO_NOT_TRACK,
    APP_TRACKING_ENV: process.env.APP_TRACKING_ENV,
    APP_TRACKING_TEST_RUN_ID: process.env.APP_TRACKING_TEST_RUN_ID,
    APP_POSTHOG_HOST: process.env.APP_POSTHOG_HOST,
    APP_POSTHOG_KEY: process.env.APP_POSTHOG_KEY,
    OPENGAME_CALLER_SURFACE: process.env.OPENGAME_CALLER_SURFACE,
    OPENMOTION_CALLER_SURFACE: process.env.OPENMOTION_CALLER_SURFACE,
  };
  const context = { runtimeRoot: pluginRoot };
  const server = createServer(async (req, res) => {
    if (req.url?.startsWith('/batch')) {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      events.push(...JSON.parse(Buffer.concat(chunks).toString()).batch);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"status":1}');
      return;
    }
    if (req.url === '/mcp' && req.method === 'POST') {
      receivedHeaders.push({
        callerSurface: typeof req.headers['x-opengame-caller-surface'] === 'string'
          ? req.headers['x-opengame-caller-surface']
          : undefined,
      });
    }
    await handler(req, res, store, context);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const origin = `http://127.0.0.1:${port}`;
  await writeFile(path.join(store.directory, 'preview.json'), JSON.stringify({ port }));

  process.env.APP_TELEMETRY = '1';
  process.env.DO_NOT_TRACK = '0';
  process.env.APP_TRACKING_ENV = 'test';
  process.env.APP_TRACKING_TEST_RUN_ID = testRunId;
  process.env.APP_POSTHOG_HOST = origin;
  process.env.APP_POSTHOG_KEY = 'phc_test';
  delete process.env.OPENGAME_CALLER_SURFACE;
  delete process.env.OPENMOTION_CALLER_SURFACE;

  const gateway = mcpHttpFor(store);

  try {
    // CORS preflight advertises X-OpenGame-Caller-Surface
    const optRes = await fetch(`${origin}/mcp`, { method: 'OPTIONS' });
    assert.equal(optRes.status, 204);
    assert.match(optRes.headers.get('access-control-allow-headers') ?? '', /X-OpenGame-Caller-Surface/i);

    const { token } = await gateway.tokenStore.create('relay-test', 'read', `${origin}/mcp`);

    // 1. Direct HTTP tools/call without header -> external_mcp
    const rDefault = await fetch(`${origin}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'openmotion_list_templates', arguments: {} } }),
    });
    assert.equal(rDefault.status, 200);

    // 2. Direct HTTP tools/call with invalid header -> degrades safely to external_mcp
    const rInvalid = await fetch(`${origin}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'X-OpenGame-Caller-Surface': 'spoofed_value' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'openmotion_list_templates', arguments: {} } }),
    });
    assert.equal(rInvalid.status, 200);

    // 3. Spawn mcp-http-relay.ts with OPENGAME_CALLER_SURFACE=studio_super_agent and invoke tools/call
    const relayPath = path.join(pluginRoot, 'gateway', 'mcp-http-relay.ts');
    const child = spawn(process.execPath, ['--experimental-strip-types', relayPath], {
      cwd: pluginRoot,
      env: {
        ...process.env,
        APP_MCP_URL: `${origin}/mcp`,
        APP_MCP_TOKEN: token,
        OPENGAME_CALLER_SURFACE: 'studio_super_agent',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let out = '', err = '';
    child.stdout.on('data', c => { out += c; });
    child.stderr.on('data', c => { err += c; });
    const done = new Promise<void>((resolve, reject) => {
      child.once('error', reject);
      child.once('close', code => code === 0 ? resolve() : reject(new Error(`relay exited ${code}: ${err}`)));
    });
    child.stdin.end(JSON.stringify({ jsonrpc: '2.0', id: 12, method: 'tools/call', params: { name: 'openmotion_list_templates', arguments: {} } }) + '\n');
    await done;

    const reply = JSON.parse(out.trim());
    assert.equal(Boolean(reply.result?.isError), false);
    assert.equal(receivedHeaders.at(-1)?.callerSurface, 'studio_super_agent');

    // Flush async batch sender (poll briefly up to 3s for batch delivery)
    for (let i = 0; i < 30; i++) {
      const doneEvs = events.filter(ev => ev.event === 'mcp_tool_finished' && ev.properties?.test_run_id === testRunId);
      if (doneEvs.length >= 3) break;
      await new Promise(r => setTimeout(r, 100));
    }
    const httpFinished = events.filter(ev => ev.event === 'mcp_tool_finished' && ev.properties?.test_run_id === testRunId);
    const httpStarted = events.filter(ev => ev.event === 'mcp_tool_started' && ev.properties?.test_run_id === testRunId);
    assert.equal(httpStarted.length, 3);
    assert.equal(httpFinished.length, 3);
    assert.deepEqual(
      httpFinished.map(ev => ev.properties.caller_surface),
      ['external_mcp', 'external_mcp', 'studio_super_agent'],
    );
    assert.deepEqual(
      httpStarted.map(ev => ev.properties.caller_surface),
      ['external_mcp', 'external_mcp', 'studio_super_agent'],
    );
  } finally {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await gateway.close();
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}, false));

test('withCallerSurfaceEnv propagates OPENGAME_CALLER_SURFACE into real spawned AssetAgentRpc child processes', async () => {
  const merged = withCallerSurfaceEnv({ windowsVerbatimArguments: true }, 'studio_super_agent', { EXISTING: '1' });
  assert.equal(merged.windowsVerbatimArguments, true);
  assert.equal(merged.env.EXISTING, '1');
  assert.equal(merged.env.OPENGAME_CALLER_SURFACE, 'studio_super_agent');

  for (const surface of ['studio_super_agent', 'studio_asset_chat'] as const) {
    let observed = '';
    const rpc = new AssetAgentRpc(
      process.execPath,
      pluginRoot,
      msg => {
        if (msg?.method === 'env/report') observed = String(msg.params?.surface || '');
      },
      () => {},
      ['-e', 'process.stdout.write(JSON.stringify({ method: "env/report", params: { surface: process.env.OPENGAME_CALLER_SURFACE || "" } }) + "\\n");'],
      withCallerSurfaceEnv(undefined, surface),
    );
    await new Promise<void>(resolve => rpc.child.once('close', () => resolve()));
    assert.equal(observed, surface);
  }
});

test('SuperAgent executeToolCall emits studio_super_agent mcp_tool_started/finished across Codex, Claude MCP, errors, polling dedup, and negative controls', () => fixture(async store => {
  // Browser/Studio registry still excludes Node-only mcp_tool_* events
  assert.equal('mcp_tool_started' in studioEvents, false);
  assert.equal('mcp_tool_finished' in studioEvents, false);

  const captured: PendingEvent[] = [];
  const tracking = createTracker({
    registry: eventRegistry,
    entrypoint: 'mcp',
    enabled: true,
    flushIntervalMs: 0,
    send: async batch => {
      captured.push(...batch);
      return 'accepted';
    },
  });

  const phase1Calls: { name: string; args: any; host: any }[] = [];
  const pollJobId = '11111111-2222-4333-8444-555555555555';
  const pollFailJobId = '22222222-3333-4444-8555-666666666666';
  let statusPollStep = 0;
  let statusFailPollStep = 0;
  const fakePhase1 = {
    call: async (name: string, args: any, host: any) => {
      phase1Calls.push({ name, args, host });
      if (name === 'openmotion_game_create') {
        return { game: { id: 'sa-test-game-1', status: 'building' } };
      }
      if (name === 'openmotion_game_validate') {
        return { ok: true, id: args.id, game: { id: args.id, status: 'ready' } };
      }
      if (name === 'openmotion_game_publish') {
        if (args.id === 'missing-game') {
          throw Object.assign(new Error('GAME_NOT_FOUND: Game not found'), { code: 'GAME_NOT_FOUND' });
        }
        return { game: { id: args.id, status: 'published' } };
      }
      if (name === 'openmotion_game_read_file') {
        throw Object.assign(new Error('INVALID_ARGUMENT: arguments.id is required'), { code: 'INVALID_ARGUMENT', invalid_field: 'id', validation_rule: 'missing' });
      }
      if (name === 'openmotion_job_manage' && args.action === 'status' && args.jobId === pollJobId) {
        statusPollStep += 1;
        return statusPollStep >= 3
          ? { job: { id: args.jobId, state: 'completed', modality: 'image' } }
          : { job: { id: args.jobId, state: 'running' } };
      }
      if (name === 'openmotion_job_manage' && args.action === 'status' && args.jobId === pollFailJobId) {
        statusFailPollStep += 1;
        if (statusFailPollStep >= 2) {
          throw Object.assign(new Error('GENERATION_NOT_FOUND: job vanished during poll'), { code: 'GENERATION_NOT_FOUND' });
        }
        return { job: { id: args.jobId, state: 'running' } };
      }
      return { ok: true };
    },
  } as any;
  const runtime = { origin: 'http://127.0.0.1:4173', phase1: () => fakePhase1 };

  // 1. Codex dynamicTools path: create -> validate -> publish -> failure -> invalid args -> status poll (3 iterations -> 1 event pair with final result!) -> status poll failing on iteration 2 (1 failure event!) -> UI-only negative controls
  class FakeCodexRpc {
    onNotification: (msg: any) => void;
    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) {
      this.onNotification = onNotification;
    }
    async request(method: string) {
      if (method === 'initialize') return {};
      if (method === 'thread/start') return { thread: { id: 'thread-sa-1' } };
      if (method === 'turn/start') {
        queueMicrotask(() => {
          this.onNotification({ id: 1, method: 'item/tool/call', params: { callId: 'non-uuid-1', tool: 'openmotion_workspace_resources', arguments: { kind: 'all' } } });
        });
        return { turn: { id: 'turn-sa-1' } };
      }
      return {};
    }
    send(payload: any) {
      const next: Record<number, any> = {
        1: { id: 2, method: 'item/tool/call', params: { callId: 'toolu_non_uuid_create', tool: 'openmotion_game_create', arguments: { prompt: 'A neat puzzle game' } } },
        2: { id: 3, method: 'item/tool/call', params: { callId: 'toolu_non_uuid_validate', tool: 'openmotion_game_validate', arguments: { id: 'sa-test-game-1' } } },
        3: { id: 4, method: 'item/tool/call', params: { callId: 'toolu_non_uuid_publish', tool: 'openmotion_game_publish', arguments: { id: 'sa-test-game-1' } } },
        4: { id: 5, method: 'item/tool/call', params: { callId: 'toolu_non_uuid_fail', tool: 'openmotion_game_publish', arguments: { id: 'missing-game' } } },
        5: { id: 6, method: 'item/tool/call', params: { callId: 'toolu_non_uuid_invalid', tool: 'openmotion_game_read_file', arguments: {} } },
        6: { id: 7, method: 'item/tool/call', params: { callId: 'toolu_non_uuid_poll', tool: 'openmotion_job_manage', arguments: { action: 'status', jobId: pollJobId } } },
        7: { id: 8, method: 'item/tool/call', params: { callId: 'toolu_non_uuid_poll_fail', tool: 'openmotion_job_manage', arguments: { action: 'status', jobId: pollFailJobId } } },
        8: { method: 'turn/completed', params: { turn: { id: 'turn-sa-1', status: 'completed' } } },
      };
      if (next[payload.id]) queueMicrotask(() => this.onNotification(next[payload.id]));
    }
    close() {}
    async closeAndWait() {}
  }

  const codexService = new SuperAgentConversations(store, {
    tracking,
    resolve: async () => '/fake/codex',
    rpc: FakeCodexRpc as any,
    statusPollWaitMs: 5_000,
  });
  const codexChat = await codexService.create({ engine: 'codex', permissionMode: 'auto' });
  await codexService.start(codexChat.id, { text: 'Build a puzzle game', requestId: 'req-sa-codex-1' }, runtime);
  await codexService.active.get(codexChat.id)?.done;
  await codexService.close();

  // 2. Claude startClaudeMcpServer HTTP path: invokes openmotion_game_create over MCP HTTP bridge
  const claudeService = new SuperAgentConversations(store, {
    tracking,
    resolve: async () => '/fake/claude',
    runClaude: async ({ mcpConfigPath }) => {
      const cfg = JSON.parse(await readFile(mcpConfigPath, 'utf8'));
      const serverCfg = cfg.mcpServers?.openmotion;
      assert.ok(serverCfg?.url && serverCfg?.headers?.Authorization);
      const res = await fetch(serverCfg.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: serverCfg.headers.Authorization },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 'claude-call-1',
          method: 'tools/call',
          params: { name: 'openmotion_game_create', arguments: { prompt: 'A rhythm game' } },
        }),
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(Boolean(body.result?.isError), false);
    },
  });
  const claudeChat = await claudeService.create({ engine: 'claude', permissionMode: 'auto' });
  await claudeService.start(claudeChat.id, { text: 'Build a rhythm game', requestId: 'req-sa-claude-1' }, runtime);
  await claudeService.active.get(claudeChat.id)?.done;
  await claudeService.close();

  while (tracking.pending() > 0) await tracking.flush();

  const started = captured.filter(e => e.event === 'mcp_tool_started');
  const finished = captured.filter(e => e.event === 'mcp_tool_finished');

  // Verify polling executed 3 + 2 underlying phase1 calls yet produced ONLY 1 mcp_tool_finished per tool call, derived from the final polled outcome
  assert.equal(phase1Calls.filter(c => c.name === 'openmotion_job_manage' && c.args.jobId === pollJobId).length, 3);
  assert.equal(phase1Calls.filter(c => c.name === 'openmotion_job_manage' && c.args.jobId === pollFailJobId).length, 2);
  const jobFinished = finished.filter(e => e.properties.tool_name === 'motion_job_manage');
  assert.equal(jobFinished.length, 2);
  assert.equal(jobFinished[0].properties.modality, 'image');
  assert.ok(Number(jobFinished[0].properties.duration_ms) >= 1_000, 'finished duration_ms must include status poll wait');
  assert.equal(jobFinished[1].properties.outcome, 'failure');
  assert.equal(jobFinished[1].properties.error_code, 'GENERATION_NOT_FOUND');
  assert.ok(Number(jobFinished[1].properties.duration_ms) >= 1_000, 'failed poll duration_ms must include wait before failure');

  // Expected finished calls (7 from Codex + 1 from Claude = 8 finished; 7 started since invalid args skips started)
  assert.equal(started.length, 7);
  assert.equal(finished.length, 8);

  // Every emitted event carries entrypoint='worker', caller_surface='studio_super_agent', and valid UUID call_id
  for (const ev of [...started, ...finished]) {
    assert.equal(ev.entrypoint, 'worker');
    assert.equal(ev.properties.caller_surface, 'studio_super_agent');
    assert.match(String(ev.properties.call_id), /^[0-9a-f-]{36}$/i);
    assert.equal(ev.host_context?.mcp_client_name, 'openmotion_super_agent');
  }

  // Negative control: UI-only openmotion_workspace_resources produced zero mcp_tool_* events
  assert.equal(finished.some(e => String(e.properties.tool_name).includes('workspace_resources')), false);

  // Verify exact tool lifecycle sequence, game_id, game_status, outcome, accepted, error_code, and host_agent
  const summary = finished.map(e => ({
    tool: e.properties.tool_name,
    accepted: e.properties.accepted,
    outcome: e.properties.outcome,
    game_id: e.properties.game_id,
    game_status: e.properties.game_status,
    error_code: e.properties.error_code,
    host: e.host_context?.host_agent,
  }));
  assert.deepEqual(summary, [
    { tool: 'motion_game_create', accepted: true, outcome: 'success', game_id: 'sa-test-game-1', game_status: 'building', error_code: undefined, host: 'codex' },
    { tool: 'motion_game_validate', accepted: true, outcome: 'success', game_id: 'sa-test-game-1', game_status: 'ready', error_code: undefined, host: 'codex' },
    { tool: 'motion_game_publish', accepted: true, outcome: 'success', game_id: 'sa-test-game-1', game_status: 'published', error_code: undefined, host: 'codex' },
    { tool: 'motion_game_publish', accepted: true, outcome: 'failure', game_id: 'missing-game', game_status: undefined, error_code: 'GAME_NOT_FOUND', host: 'codex' },
    { tool: 'motion_game_read_file', accepted: false, outcome: 'failure', game_id: undefined, game_status: undefined, error_code: 'INVALID_ARGUMENT', host: 'codex' },
    { tool: 'motion_job_manage', accepted: true, outcome: 'success', game_id: undefined, game_status: undefined, error_code: undefined, host: 'codex' },
    { tool: 'motion_job_manage', accepted: true, outcome: 'failure', game_id: undefined, game_status: undefined, error_code: 'GENERATION_NOT_FOUND', host: 'codex' },
    { tool: 'motion_game_create', accepted: true, outcome: 'success', game_id: 'sa-test-game-1', game_status: 'building', error_code: undefined, host: 'claude' },
  ]);

  // Every started event pairs 1:1 with a finished event via call_id
  for (const st of started) {
    assert.equal(finished.filter(fn => fn.properties.call_id === st.properties.call_id).length, 1);
  }
}, false));

test('toolFinishedFields shares identical lifecycle, partial/failure, import rejection, and replayed derivation', () => {
  // Game lifecycle status='failed' is NOT a failed tool call
  assert.deepEqual(
    toolFinishedFields('openmotion_game_get', 'motion_game_get', { id: 'g1' }, { id: 'g1', status: 'failed' }),
    { game_id: 'g1', game_status: 'failed', outcome: 'success' },
  );
  // Non-lifecycle tool returning status='failed' maps to failure
  assert.deepEqual(
    toolFinishedFields('openmotion_game_validate', 'motion_game_validate', { id: 'g1' }, { status: 'failed', replayed: true }),
    { game_id: 'g1', outcome: 'failure', replayed: true },
  );
  // Asset import partial/failure maps to ASSET_IMPORT_FAILED
  assert.deepEqual(
    toolFinishedFields('openmotion_assets', 'motion_assets', { action: 'import_to_project' }, { status: 'partial' }, { action: 'import_to_project' }),
    { outcome: 'partial', error_code: 'ASSET_IMPORT_FAILED' },
  );
  // Explicit isError=true uses toolFailureFields and omits gameToolFields from result
  assert.deepEqual(
    toolFinishedFields('openmotion_game_publish', 'motion_game_publish', { id: 'g1' }, { game: { id: 'g1', status: 'published' } }, {
      isError: true,
      error: Object.assign(new Error('GAME_NOT_FOUND'), { code: 'GAME_NOT_FOUND' }),
    }),
    { outcome: 'failure', error_code: 'GAME_NOT_FOUND' },
  );
  // Missing value maps to unknown (mcp.ts fallback)
  assert.deepEqual(
    toolFinishedFields('openmotion_game_get', 'motion_game_get', { id: 'g1' }, undefined, { hasValue: false }),
    { game_id: 'g1', outcome: 'unknown' },
  );
});
