import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import dns from 'node:dns/promises';
import { once } from 'node:events';
import http, { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { promisify } from 'node:util';
import { startAgentBridge } from '../gateway/agent-bridge.ts';
import { consumeSseFrames, executeRemoteServiceRun, probeRemoteAgentService, validateServiceEndpoint } from '../gateway/agent-service-adapter.ts';
import { superAgentError } from '../tracking/tool-fields.ts';
import {
  renderBridgeInstallPowerShellScript,
  renderBridgeInstallShellScript,
  renderStandaloneBridgeScript,
} from '../gateway/agent-bridge-script.ts';
import { LocalAgentDirectory } from '../gateway/local-agents.ts';
import {
  agentRuntimesFor,
  allowedHosts,
  deploymentMode,
  isHostAllowed,
  isLocalDirectEnabled,
  resolvePublicOrigin,
} from '../gateway/agent-runtimes.ts';
import type { AssetAgentRpc } from '../gateway/asset-chat.ts';
import { startServer } from '../server.ts';
import { AGENT_RUNTIMES_API, AGENT_SERVICE_PROTOCOL } from '../shared/agent-runtimes.ts';
import { localAgents } from '../shared/local-agents.ts';
import { runtimeEnv } from '../shared/runtime-env.ts';
import { SUPER_AGENT_API } from '../shared/super-agent.ts';
import { fixture, pollUntil } from './fixtures.ts';

const execFileAsync = promisify(execFile);

test('deployment policy & host helpers control local-direct availability and public hosts', () => {
  assert.equal(deploymentMode({}), 'local');
  assert.equal(isLocalDirectEnabled({}), true);
  assert.equal(deploymentMode({ APP_DEPLOYMENT_MODE: 'cloud' }), 'cloud');
  assert.equal(isLocalDirectEnabled({ APP_DEPLOYMENT_MODE: 'cloud' }), false);
  assert.equal(isLocalDirectEnabled({ APP_DEPLOYMENT_MODE: 'hybrid', APP_DISABLE_LOCAL_DIRECT: '1' }), false);

  assert.equal(resolvePublicOrigin('http://127.0.0.1:4173', {}), 'http://127.0.0.1:4173');
  assert.equal(
    resolvePublicOrigin('http://127.0.0.1:4173', { APP_PUBLIC_ORIGIN: 'https://studio.example.com/path' }),
    'https://studio.example.com',
  );

  const hosts = allowedHosts({
    APP_ALLOWED_HOSTS: 'cloud.example.com, internal.example.com:8443',
    APP_PUBLIC_ORIGIN: 'https://app.example.com',
  });
  assert.ok(hosts.has('localhost'));
  assert.ok(hosts.has('127.0.0.1'));
  assert.ok(hosts.has('cloud.example.com'));
  assert.ok(hosts.has('internal.example.com'));
  assert.ok(hosts.has('app.example.com'));

  assert.equal(isHostAllowed('127.0.0.1:4173', {}), true);
  assert.equal(isHostAllowed('evil.example.com', {}), false);
  assert.equal(isHostAllowed('cloud.example.com:443', { APP_ALLOWED_HOSTS: 'cloud.example.com' }), true);
});

test('standalone bridge script passes node --check, embeds all 29 Agents, and install.sh validates inputs', async () => {
  const script = renderStandaloneBridgeScript({ defaultServerUrl: 'https://app.example.com', version: '1.0.0' });
  for (const agent of localAgents) {
    assert.ok(script.includes(JSON.stringify(agent.id)), `Missing agent ID in bridge script: ${agent.id}`);
  }

  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'openmotion-bridge-syntax-'));
  try {
    const file = path.join(tmpDir, 'openmotion-agent-bridge.mjs');
    await writeFile(file, script, 'utf8');
    await execFileAsync(process.execPath, ['--check', file], { timeout: 10_000 });
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }

  const sampleBridgeValue = `om_brg_${'a'.repeat(32)}`;
  const installScript = renderBridgeInstallShellScript({
    serverUrl: 'https://app.example.com',
    token: sampleBridgeValue,
  });
  assert.match(installScript, /^#!\/usr\/bin\/env bash/);
  assert.match(installScript, /https:\/\/app\.example\.com\/cloud-api\/agent-runtimes\/bridge\/script/);

  assert.throws(() => renderBridgeInstallShellScript({
    serverUrl: 'https://app.example.com',
    token: 'bad;rm -rf /',
  }));
  assert.throws(() => renderBridgeInstallShellScript({
    serverUrl: 'javascript:alert(1)',
    token: `om_brg_${'b'.repeat(16)}`,
  }));
});

test('local bridge tokens hash securely on disk, execute Super Agent turns over SSE + tool-call, and revoke cleanly', () => fixture(async store => {
  const running = await startServer(store, 0, { editor: false });
  const port = (running.server.address() as { port: number }).port;
  const origin = `http://127.0.0.1:${port}`;
  let bridgeHandle: Awaited<ReturnType<typeof startAgentBridge>> | null = null;

  try {
    const tokenRes = await fetch(`${origin}${AGENT_RUNTIMES_API}/bridge/tokens`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: 'Workstation Mac' }),
    });
    assert.equal(tokenRes.status, 200);
    const bundle = await tokenRes.json() as any;
    assert.match(bundle.token, /^om_brg_/);
    assert.match(bundle.curlCommand, /install\.sh\?token=/);

    // Raw token must never appear in runtimes.json or directory responses
    const storedRaw = await readFile(path.join(store.directory, 'agents/runtimes.json'), 'utf8');
    assert.equal(storedRaw.includes(bundle.token), false);

    // install.sh rejects unauthenticated/invalid tokens
    const badInstall = await fetch(`${origin}${AGENT_RUNTIMES_API}/bridge/install.sh?token=om_brg_0000000000000000`);
    assert.equal(badInstall.status, 401);
    const goodInstall = await fetch(`${origin}${AGENT_RUNTIMES_API}/bridge/install.sh?token=${bundle.token}`);
    assert.equal(goodInstall.status, 200);

    class FakeBridgeCodexRpc {
      onMessage: (msg: any) => Promise<void> | void;
      onClose: (err: Error) => void;
      closed = false;

      constructor(_bin: string, _cwd: string, onMessage: (msg: any) => void, onClose: (err: Error) => void) {
        this.onMessage = onMessage;
        this.onClose = onClose;
      }

      async request(method: string) {
        if (method === 'initialize') return {};
        if (method === 'thread/start') return { thread: { id: 'bridge-thread-1' } };
        if (method === 'turn/start') {
          queueMicrotask(() => {
            void this.onMessage({
              id: 501,
              method: 'item/tool/call',
              params: {
                callId: 'bridge-call-1',
                tool: 'openmotion_present_artifact',
                arguments: { kind: 'web', title: 'Bridge Demo Site', url: 'https://example.com' },
              },
            });
          });
          return { turn: { id: 'bridge-turn-1' } };
        }
        return {};
      }

      send(payload: any) {
        if (payload.id === 501) {
          assert.equal(payload.result?.success, true);
          queueMicrotask(() => {
            void this.onMessage({
              method: 'item/started',
              params: { item: { id: 'b-msg-note', type: 'agentMessage', text: '', phase: 'commentary' } },
            });
            void this.onMessage({
              method: 'item/agentMessage/delta',
              params: { itemId: 'b-msg-note', delta: 'Opening bridge preview...' },
            });
            void this.onMessage({
              method: 'item/completed',
              params: { item: { id: 'b-msg-note', type: 'agentMessage', text: 'Opening bridge preview...', phase: 'commentary' } },
            });
            void this.onMessage({
              method: 'item/started',
              params: { item: { id: 'b-msg-1', type: 'agentMessage', text: '', phase: 'final_answer' } },
            });
            void this.onMessage({
              method: 'item/agentMessage/delta',
              params: { itemId: 'b-msg-1', delta: 'Executed via local bridge.' },
            });
            void this.onMessage({
              method: 'item/completed',
              params: { item: { id: 'b-msg-1', type: 'agentMessage', text: 'Executed via local bridge.', phase: 'final_answer' } },
            });
            void this.onMessage({
              method: 'thread/tokenUsage/updated',
              params: { tokenUsage: { total: { inputTokens: 32, cachedInputTokens: 0 } } },
            });
            void this.onMessage({
              method: 'turn/completed',
              params: { turn: { id: 'bridge-turn-1', status: 'completed', usage: { cacheWriteInputTokens: 8 } } },
            });
          });
        }
      }

      close() {
        this.closed = true;
      }
    }

    bridgeHandle = await startAgentBridge({
      serverUrl: origin,
      token: bundle.token,
      name: 'Workstation Mac',
      configDir: path.join(store.directory, 'bridge-config'),
      hostCodexHome: path.join(store.directory, 'empty-codex-home'),
      heartbeatMs: 10_000,
      resolveBin: async bin => (['codex', 'claude'].includes(bin) ? `/usr/local/bin/${bin}` : null),
      claudeRunner: async ({ onEvent }) => {
        await onEvent({ type: 'result', duration_api_ms: 0, usage: { input_tokens: 4, cache_read_input_tokens: 10, cache_creation_input_tokens: 3, output_tokens: 2 } });
      },
      inspectAgent: async id => ({
        id,
        label: id === 'codex' ? 'Codex' : id,
        bin: id,
        icon: id,
        website: '',
        installed: ['codex', 'claude'].includes(id),
        auth: ['codex', 'claude'].includes(id) ? 'signed-in' : 'unknown',
        checkedAt: new Date().toISOString(),
        models: id === 'codex' ? [{ id: 'gpt-5-bridge', label: 'GPT-5 Bridge', source: 'cli', reasoning: ['medium', 'high'] }] : [],
      }),
      rpcFactory: FakeBridgeCodexRpc as unknown as typeof AssetAgentRpc,
    });

    const dirRes = await fetch(`${origin}${AGENT_RUNTIMES_API}`);
    assert.equal(dirRes.status, 200);
    const dir = await dirRes.json() as any;
    const bridgeEntry = dir.runtimes.find((rt: any) => rt.id === bridgeHandle!.runtimeId);
    assert.ok(bridgeEntry);
    assert.equal(bridgeEntry.kind, 'local-bridge');
    assert.equal(bridgeEntry.status, 'online');
    assert.ok(bridgeEntry.runnableAgentIds.includes('codex'));

    // Inspect over SSE refreshes bridge agent info
    const shortId = bridgeHandle.runtimeId.slice('bridge:'.length);
    const inspectRes = await fetch(`${origin}${AGENT_RUNTIMES_API}/bridge/${encodeURIComponent(shortId)}/inspect/codex`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(inspectRes.status, 200);
    const inspectedAgent = await inspectRes.json() as any;
    assert.equal(inspectedAgent.models[0].id, 'gpt-5-bridge');

    // Run Super Agent conversation on the bridge runtime
    const createChat = await fetch(`${origin}${SUPER_AGENT_API}/chats`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ runtimeId: bridgeHandle.runtimeId, engine: 'codex' }),
    });
    assert.equal(createChat.status, 200);
    const { conversation: createdChat } = await createChat.json() as any;

    const startTurn = await fetch(`${origin}${SUPER_AGENT_API}/chats/${createdChat.id}/turn`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestId: 'bridge-turn-req-1',
        runtimeId: bridgeHandle.runtimeId,
        engine: 'codex',
        model: 'gpt-5-bridge',
        text: 'Open example.com in the Viewer',
      }),
    });
    assert.equal(startTurn.status, 200);

    const finalChat = await pollUntil(
      async () => ((await (await fetch(`${origin}${SUPER_AGENT_API}/chats/${createdChat.id}`)).json()) as any).conversation,
      chat => chat.state === 'idle' || chat.state === 'failed',
    );

    assert.equal(finalChat.state, 'idle');
    assert.equal(finalChat.runtimeId, bridgeHandle.runtimeId);
    // No turn/started event or provider measurement in this Codex fixture.
    const cloud = await fetch(`${origin}/cloud-api/super-agent/chats/${createdChat.id}`);
    assert.equal(cloud.status, 200);
    const snapshot = (await cloud.json() as any).conversation;
    assert.ok(!Object.hasOwn(snapshot, 'modelDurationMs'));
    assert.deepEqual(snapshot.turnUsageDeltas['1'], finalChat.lastTurnUsage);
    assert.deepEqual(finalChat.threadUsage, finalChat.lastTurnUsage);
    assert.deepEqual(finalChat.lastTurnUsage, { inputTokens: 32, cachedInputTokens: 0, cacheWriteInputTokens: 8 });
    assert.ok(finalChat.messages.some((m: any) => m.role === 'assistant' && m.phase === 'commentary' && m.text.includes('Opening bridge preview...')));
    assert.ok(finalChat.messages.some((m: any) => m.role === 'assistant' && m.phase === 'final_answer' && m.text.includes('Executed via local bridge.')));
    assert.ok(finalChat.artifacts.some((a: any) => a.kind === 'web' && a.url === 'https://example.com/'));

    const claude = { runtimeId: bridgeHandle.runtimeId, engine: 'claude' };
    const headers = { Origin: origin, 'Content-Type': 'application/json' };
    const created = await fetch(`${origin}${SUPER_AGENT_API}/chats`, {
      method: 'POST', headers, body: JSON.stringify(claude),
    });
    const { conversation } = await created.json() as any;
    const url = `${origin}${SUPER_AGENT_API}/chats/${conversation.id}`;
    const turn = await fetch(`${url}/turn`, {
      method: 'POST', headers, body: JSON.stringify({ ...claude, requestId: 'claude-usage', text: 'Test usage' }),
    });
    assert.equal(turn.status, 200);
    const completed = await pollUntil(
      async () => (await (await fetch(url)).json() as any).conversation,
      chat => chat.state === 'idle' || chat.state === 'failed',
    );
    assert.equal(completed.state, 'idle');
    const measured = await fetch(`${origin}/cloud-api/super-agent/chats/${conversation.id}`);
    assert.equal((await measured.json() as any).conversation.modelDurationMs, 0);
    assert.deepEqual(completed.lastTurnUsage, { inputTokens: 17, cachedInputTokens: 10, cacheWriteInputTokens: 3, outputTokens: 2, totalTokens: 19 });

    // Revoking token disconnects and rejects subsequent bridge auth
    const revokeRes = await fetch(`${origin}${AGENT_RUNTIMES_API}/bridge/tokens/${bundle.tokenId}`, {
      method: 'DELETE',
      headers: { Origin: origin },
    });
    assert.equal(revokeRes.status, 200);

    const rejectedHb = await fetch(`${origin}${AGENT_RUNTIMES_API}/bridge/heartbeat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${bundle.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ runtimeId: bridgeHandle.runtimeId }),
    });
    assert.equal(rejectedHb.status, 401);
  } finally {
    await bridgeHandle?.stop();
    await running.close();
  }
}));

test('remote custom agent service (openmotion-agent-v1) probes, keeps secrets private, and executes tool callbacks', () => fixture(async store => {
  const pendingToolResults = new Map<string, (value: any) => void>();
  const seenAuthHeaders: string[] = [];

  const mockAgentServer = createServer((req, res) => {
    seenAuthHeaders.push(String(req.headers.authorization || ''));
    if (req.headers.authorization !== 'Bearer top-secret-service-key') {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized' }));
      return;
    }

    if (req.url === '/health' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, protocol: AGENT_SERVICE_PROTOCOL, version: '2.0.0' }));
      return;
    }

    if (req.url === '/v1/agents' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        agents: [
          {
            id: 'custom-orchestrator',
            label: 'Custom Orchestrator',
            auth: 'signed-in',
            models: [{ id: 'custom-v2', label: 'Custom V2', reasoning: ['high'] }],
          },
        ],
      }));
      return;
    }

    const toolResultMatch = req.url?.match(/^\/v1\/runs\/([^/]+)\/tool-results$/);
    if (toolResultMatch && req.method === 'POST') {
      const chunks: Buffer[] = [];
      req.on('data', c => chunks.push(c));
      req.on('end', () => {
        const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        const resolve = pendingToolResults.get(`${toolResultMatch[1]}:${payload.callId}`);
        resolve?.(payload);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ accepted: true }));
      });
      return;
    }

    if (req.url === '/v1/runs' && req.method === 'POST') {
      const chunks: Buffer[] = [];
      req.on('data', c => chunks.push(c));
      req.on('end', async () => {
        const dispatch = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.write(`event: thread.started\ndata: ${JSON.stringify({ type: 'thread.started', threadId: 'remote-thread-9' })}\n\n`);

        const toolWait = new Promise<any>(resolve => {
          pendingToolResults.set(`${dispatch.runId}:svc-call-1`, resolve);
        });
        res.write(`event: tool.call\ndata: ${JSON.stringify({
          type: 'tool.call',
          callId: 'svc-call-1',
          tool: 'openmotion_workspace_resources',
          arguments: { kind: 'all' },
        })}\n\n`);

        const toolOutcome = await toolWait;
        assert.equal(toolOutcome.ok, true);
        assert.ok(toolOutcome.structuredContent?.counts);

        res.write(`event: message.delta\ndata: ${JSON.stringify({
          type: 'message.delta',
          messageId: 'svc-msg-1',
          delta: 'Remote service inspected resources cleanly.',
        })}\n\n`);
        for (const usage of [
          { prompt_tokens: 90, completion_tokens: 6, prompt_cache_hit_tokens: 50, cache_write_input_tokens: 0 },
          { totalTokens: 96 },
        ]) {
          res.write(`event: usage.update\ndata: ${JSON.stringify({ type: 'usage.update', usage })}\n\n`);
        }
        res.write(`event: turn.completed\ndata: ${JSON.stringify({ type: 'turn.completed', modelDurationMs: 27 })}\n\n`);
        res.end();
      });
      return;
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise<void>(resolve => mockAgentServer.listen(0, '127.0.0.1', resolve));
  const svcPort = (mockAgentServer.address() as { port: number }).port;
  const serviceEndpoint = `http://127.0.0.1:${svcPort}`;

  const running = await startServer(store, 0, { editor: false });
  const appPort = (running.server.address() as { port: number }).port;
  const origin = `http://127.0.0.1:${appPort}`;

  try {
    const createSvc = await fetch(`${origin}${AGENT_RUNTIMES_API}/services`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Team Cloud Agent',
        endpoint: serviceEndpoint,
        authType: 'bearer',
        apiKey: 'top-secret-service-key',
      }),
    });
    assert.equal(createSvc.status, 200);
    const service = await createSvc.json() as any;
    assert.equal(service.kind, 'remote-service');
    assert.equal(service.status, 'online');
    assert.equal(service.hasCredentials, true);
    assert.equal(service.agents[0].id, 'custom-orchestrator');

    // Secret must never appear in GET directory responses
    const dirRes = await fetch(`${origin}${AGENT_RUNTIMES_API}`);
    const dirText = await dirRes.text();
    assert.equal(dirText.includes('top-secret-service-key'), false);

    // Verify re-test works
    const shortSvcId = service.id.slice('service:'.length);
    const testRes = await fetch(`${origin}${AGENT_RUNTIMES_API}/services/${encodeURIComponent(shortSvcId)}/test`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(testRes.status, 200);
    const probe = await testRes.json() as any;
    assert.equal(probe.ok, true);

    const createChat = await fetch(`${origin}${SUPER_AGENT_API}/chats`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ runtimeId: service.id, engine: 'custom-orchestrator' }),
    });
    const { conversation: chat } = await createChat.json() as any;

    const startTurn = await fetch(`${origin}${SUPER_AGENT_API}/chats/${chat.id}/turn`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestId: 'svc-turn-1',
        runtimeId: service.id,
        engine: 'custom-orchestrator',
        model: 'custom-v2',
        text: 'Inspect workspace resources via self-hosted agent',
      }),
    });
    assert.equal(startTurn.status, 200);

    const finalChat = await pollUntil(
      async () => ((await (await fetch(`${origin}${SUPER_AGENT_API}/chats/${chat.id}`)).json()) as any).conversation,
      snap => snap.state === 'idle' || snap.state === 'failed',
    );

    assert.equal(finalChat.state, 'idle');
    assert.equal(finalChat.threadId, 'remote-thread-9');
    const expected = { inputTokens: 90, cachedInputTokens: 50, cacheWriteInputTokens: 0, outputTokens: 6, totalTokens: 96 };
    assert.deepEqual(finalChat.lastTurnUsage, expected);
    assert.deepEqual(finalChat.turnUsageDeltas['1'], expected);
    const cloud = await fetch(`${origin}/cloud-api/super-agent/chats/${chat.id}`);
    assert.equal(cloud.status, 200);
    const conversation = (await cloud.json() as any).conversation;
    assert.equal(conversation.modelDurationMs, 27);
    assert.ok(conversation.prepareDurationMs >= 0);
    assert.ok(!Object.hasOwn(conversation, 'queueDurationMs'));
    assert.deepEqual(conversation.lastTurnUsage, expected);
    assert.deepEqual(conversation.turnUsageDeltas['1'], expected);
    const events = await fetch(`${origin}${SUPER_AGENT_API}/chats/${chat.id}/events`);
    const reader = events.body!.pipeThrough(new TextDecoderStream()).getReader();
    try {
      let frame = '';
      while (!frame.includes('\n\n')) {
        const { done, value } = await reader.read();
        assert.ok(!done);
        frame += value;
      }
      const snapshot = JSON.parse(frame.split('\n')[1].slice('data: '.length));
      assert.equal(snapshot.modelDurationMs, 27);
      assert.deepEqual(snapshot.lastTurnUsage, expected);
      assert.deepEqual(snapshot.turnUsageDeltas['1'], expected);
    } finally {
      await reader.cancel();
    }
    assert.ok(finalChat.messages.some((m: any) => m.role === 'tool' && m.toolEvent?.tool === 'openmotion_workspace_resources'));
    assert.ok(finalChat.messages.some((m: any) => m.role === 'assistant' && m.text.includes('Remote service inspected resources cleanly.')));
    assert.ok(seenAuthHeaders.every(h => h === 'Bearer top-secret-service-key'));
  } finally {
    await agentRuntimesFor(store.directory).close();
    await running.close();
    await new Promise<void>(resolve => mockAgentServer.close(() => resolve()));
  }
}));

test('remote Agent turns fail if the service disconnects or returns a structured HTTP failure', async () => {
  let upstreamUnavailable = false;
  const server = createServer((_req, res) => {
    if (upstreamUnavailable) {
      res.writeHead(502, { 'Content-Type': 'text/plain' });
      res.end('Upstream unavailable');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end('event: thread.started\ndata: {"threadId":"existing-thread"}\n\n');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address() as { port: number };
    const run = () => executeRemoteServiceRun({
      endpoint: `http://127.0.0.1:${port}`,
      authType: 'none',
    }, {
      runId: 'run-1', chatId: 'chat-1', engine: 'test-agent', prompt: 'Hello',
      instructions: '', dynamicTools: [], permissionMode: 'on-request',
    }, {
      onEvent: event => assert.equal(event.type, 'thread.started'),
      onToolCall: () => assert.fail('No tool should execute'),
      signal: new AbortController().signal,
    });
    await assert.rejects(run, /stream disconnected before completion/);
    upstreamUnavailable = true;
    await assert.rejects(run, error => {
      assert.doesNotMatch(String(error), /Upstream unavailable/);
      assert.equal(superAgentError(error), 'NETWORK_ERROR');
      return true;
    });
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test('separate AgentRuntimeRegistry instances isolate fallback empty state across workspaces', async () => {
  const dirA = await mkdtemp(path.join(os.tmpdir(), 'openmotion-rt-a-'));
  const dirB = await mkdtemp(path.join(os.tmpdir(), 'openmotion-rt-b-'));
  try {
    const regA = agentRuntimesFor(dirA);
    const regB = agentRuntimesFor(dirB);
    const created = await regA.createBridgeToken('Workspace A', 'http://127.0.0.1:4173');
    const dirResultB = await regB.directory('http://127.0.0.1:4173');
    assert.equal(dirResultB.tokens.length, 0);
    await assert.rejects(() => regB.authenticateBridgeToken(created.token, true), /Unauthorized bridge token/);
    assert.ok(await regA.authenticateBridgeToken(created.token, true));
    await regA.close();
    await regB.close();
  } finally {
    await rm(dirA, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    await rm(dirB, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('successful generic CLI Super Agent turns transition to idle instead of cancelled', () => fixture(async store => {
  const { SuperAgentConversations } = await import('../gateway/super-agent.ts');
  const scriptDir = await mkdtemp(path.join(os.tmpdir(), 'openmotion-generic-cli-'));
  const fakeBin = path.join(scriptDir, 'fake-cli.mjs');
  await writeFile(
    fakeBin,
    `#!/usr/bin/env node\nprocess.stdin.resume();\nprocess.stdin.on('end', () => { process.stdout.write('Generic CLI reply ok'); });\n`,
    { mode: 0o755 },
  );
  const service = new SuperAgentConversations(store, {
    resolveAgent: async () => fakeBin,
  });
  try {
    const chat = await service.create({ engine: 'aider', permissionMode: 'auto' });
    await service.start(chat.id, { requestId: 'req-generic-1', text: 'Say hello' }, {
      origin: 'http://127.0.0.1:4173',
      phase1: () => ({ call: async () => ({}) }) as any,
    });
    const snap = await service.waitForChat(chat.id, AbortSignal.timeout(15_000));
    assert.equal(snap.state, 'idle');
    assert.ok(snap.messages.some(m => m.role === 'assistant' && m.text.includes('Generic CLI reply ok')));
  } finally {
    await service.close();
    await rm(scriptDir, { recursive: true, force: true });
  }
}));

test('Windows PowerShell bridge installer and LocalAgentDirectory warmup work across platforms', () => fixture(async store => {
  const sampleToken = `om_brg_${'c'.repeat(32)}`;
  const psScript = renderBridgeInstallPowerShellScript({
    serverUrl: 'https://cloud.example.com',
    token: sampleToken,
  });
  assert.match(psScript, /\$ErrorActionPreference = 'Stop'/);
  assert.match(psScript, /https:\/\/cloud\.example\.com\/cloud-api\/agent-runtimes\/bridge\/script/);
  assert.throws(() => renderBridgeInstallPowerShellScript({ serverUrl: 'https://cloud.example.com', token: 'bad;echo' }));

  const inspected: string[] = [];
  const directory = new LocalAgentDirectory(
    store.directory,
    async bin => (bin === 'codex' || bin === 'claude' ? `/usr/local/bin/${bin}` : null),
    async (_bin, args) => {
      if (args.includes('--version')) return { ok: true, text: '1.0.0' };
      return { ok: true, text: '' };
    },
    async () => {},
    {
      codex: async () => {
        inspected.push('codex');
        return { models: [{ id: 'gpt-5', label: 'GPT-5', source: 'cli' }], auth: 'signed-in' };
      },
      claude: async () => {
        inspected.push('claude');
        return { models: [{ id: 'sonnet', label: 'Sonnet', source: 'cli' }], version: '2.0.0' };
      },
    },
  );
  const warmed = await directory.warmup();
  assert.deepEqual(inspected.sort(), ['claude', 'codex']);
  assert.ok(warmed.agents.find(a => a.id === 'codex')?.models.length);

  const running = await startServer(store, 0, { editor: false });
  const port = (running.server.address() as { port: number }).port;
  const origin = `http://127.0.0.1:${port}`;
  try {
    const createRes = await fetch(`${origin}${AGENT_RUNTIMES_API}/bridge/tokens`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: 'Windows Rig' }),
    });
    assert.equal(createRes.status, 200);
    const bundle = (await createRes.json()) as any;
    assert.match(bundle.powershellCommand, /install\.ps1\?token=/);

    const psRes = await fetch(`${origin}${AGENT_RUNTIMES_API}/bridge/install.ps1?token=${bundle.token}`);
    assert.equal(psRes.status, 200);
    assert.match(await psRes.text(), /openmotion-agent-bridge\.mjs/);
  } finally {
    await running.close();
  }
}));

test('standalone bridge script stays in Codex event and workingDir parity with gateway/agent-bridge.ts', async () => {
  const bridgeSource = await readFile(path.resolve('gateway/agent-bridge.ts'), 'utf8');
  const standaloneScript = renderStandaloneBridgeScript({ defaultServerUrl: 'https://cloud.example.com' });

  const extractCodexMethods = (src: string) =>
    [...new Set([...src.matchAll(/method\s*===\s*'([^']+)'/g)].map(m => m[1]))]
      .filter(m => m.startsWith('item/') || m.startsWith('turn/') || m.startsWith('thread/') || m === 'error')
      .sort();

  const bridgeMethods = extractCodexMethods(bridgeSource);
  const standaloneMethods = extractCodexMethods(standaloneScript);
  assert.ok(bridgeMethods.includes('turn/plan/updated'));
  assert.ok(bridgeMethods.includes('thread/tokenUsage/updated'));
  assert.deepEqual(standaloneMethods, bridgeMethods);

  for (const itemType of ['agentMessage', 'reasoning', 'commandExecution', 'fileChange']) {
    assert.ok(standaloneScript.includes(`p.item?.type === '${itemType}'`), `standalone bridge must handle item/completed for ${itemType}`);
  }
  assert.ok(standaloneScript.includes('dispatch.workingDir'), 'standalone bridge must support dispatch.workingDir');
  assert.ok(standaloneScript.includes("'workspace-write'"), 'standalone bridge must enable workspace-write sandbox for validated workingDir');
  assert.ok(standaloneScript.includes('prepareManagedCodexHome'), 'standalone bridge must isolate CODEX_HOME');
  assert.ok(standaloneScript.includes('evaluateCodexAutoApproval'), 'standalone bridge must gate auto-mode approvals');
});

test('local bridge forwards Coding workingDir and validates it on the bridge machine', () => fixture(async store => {
  const workDir = await mkdtemp(path.join(os.tmpdir(), 'openmotion-bridge-coding-'));
  const running = await startServer(store, 0, { editor: false });
  const port = (running.server.address() as { port: number }).port;
  const origin = `http://127.0.0.1:${port}`;
  let capturedCwd = '';
  let capturedThreadOpts: Record<string, unknown> = {};

  class WorkingDirCodexRpc {
    onNotification: (msg: any) => void;
    constructor(_bin: string, cwd: string, onNotification: (msg: any) => void) {
      capturedCwd = cwd;
      this.onNotification = onNotification;
    }
    async request(method: string, params: Record<string, unknown> = {}) {
      if (method === 'initialize') return {};
      if (method === 'thread/start') {
        capturedThreadOpts = params;
        return { thread: { id: 'codex-wd-thread-1' } };
      }
      if (method === 'turn/start') {
        queueMicrotask(() => {
          this.onNotification({ method: 'item/completed', params: { item: { id: 'a1', type: 'agentMessage', text: 'Edited inside workingDir.' } } });
          this.onNotification({ method: 'turn/completed', params: { turn: { id: 't1', status: 'completed' } } });
        });
        return { turn: { id: 't1' } };
      }
      return {};
    }
    send() {}
    close() {}
  }

  let bridgeHandle: Awaited<ReturnType<typeof startAgentBridge>> | undefined;
  try {
    const createRes = await fetch(`${origin}${AGENT_RUNTIMES_API}/bridge/tokens`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: 'Coding Laptop' }),
    });
    const bundle = (await createRes.json()) as any;
    bridgeHandle = await startAgentBridge({
      serverUrl: origin,
      token: bundle.token,
      name: 'Coding Laptop',
      configDir: path.join(store.directory, 'bridge-coding-config'),
      hostCodexHome: path.join(store.directory, 'empty-codex-home'),
      discoverAgents: async () => [{
        id: 'codex',
        label: 'Codex',
        bin: 'codex',
        icon: 'openai',
        website: 'https://openai.com',
        installed: true,
        auth: 'signed-in',
        models: [{ id: 'gpt-5', label: 'GPT-5', source: 'cli' }],
      }],
      resolveBin: async () => '/usr/local/bin/codex',
      rpcFactory: WorkingDirCodexRpc as any,
    });

    const createChat = await fetch(`${origin}${SUPER_AGENT_API}/chats`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ runtimeId: bridgeHandle.runtimeId, engine: 'codex', intent: 'coding', workingDir: workDir }),
    });
    assert.equal(createChat.status, 200);
    const { conversation: createdChat } = await createChat.json() as any;

    const startTurn = await fetch(`${origin}${SUPER_AGENT_API}/chats/${createdChat.id}/turn`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestId: 'bridge-wd-req-1',
        runtimeId: bridgeHandle.runtimeId,
        engine: 'codex',
        mode: 'coding',
        workingDir: workDir,
        text: 'Inspect this project folder',
      }),
    });
    assert.equal(startTurn.status, 200);

    const finalChat = await pollUntil(
      async () => ((await (await fetch(`${origin}${SUPER_AGENT_API}/chats/${createdChat.id}`)).json()) as any).conversation,
      snap => snap.state === 'idle' || snap.state === 'failed',
    );

    assert.equal(finalChat.state, 'idle');
    assert.equal(capturedCwd, await (await import('node:fs/promises')).realpath(workDir));
    assert.equal(capturedThreadOpts.cwd, capturedCwd);
    assert.equal(capturedThreadOpts.sandbox, 'workspace-write');
  } finally {
    await bridgeHandle?.stop();
    await agentRuntimesFor(store.directory).close();
    await running.close();
    await rm(workDir, { recursive: true, force: true });
  }
}));

function cloudMode(t: TestContext) {
  const previous = runtimeEnv.raw('deploymentMode');
  runtimeEnv.set('deploymentMode', 'cloud');
  t.after(() => runtimeEnv.set('deploymentMode', previous));
}

test('cloud service endpoints reject non-public literals before connecting', t => {
  cloudMode(t);
  for (const host of [
    '127.0.0.1', '10.1.1.1', '172.16.0.1', '192.168.0.1', '169.254.169.254',
    '100.100.100.200', '0.0.0.0', '198.51.100.1', '203.0.113.1', '224.0.0.1',
    '[::1]', '[::ffff:127.0.0.1]', '[fe80::1]', '[fd00:ec2::254]', '[2001:db8::1]',
  ]) assert.throws(() => validateServiceEndpoint(`http://${host}`), /non-public/, host);
  assert.equal(validateServiceEndpoint('https://example.org/'), 'https://example.org');
});

test('cloud service DNS resolution rejects local addresses before fetch', async t => {
  cloudMode(t);
  const transport = t.mock.method(globalThis, 'fetch', async () => new Response('{}'));
  const probe = await probeRemoteAgentService({ endpoint: 'http://localhost', authType: 'none' });
  assert.equal(transport.mock.callCount(), 0);
  assert.match(probe.error ?? '', /non-public/);
});

test('cloud transport pins the validated address and stops on redirects', async t => {
  cloudMode(t);
  const lookup = t.mock.method(dns, 'lookup', async () => [{ address: '93.184.216.34', family: 4 }]);
  const request = t.mock.method(http, 'request', (url, options, onResponse) => {
    assert.equal(url.hostname, 'service.example');
    assert.equal(options.agent, false);
    options.lookup(url.hostname, {}, (error, address, family) => {
      assert.equal(error, null);
      assert.equal(address, '93.184.216.34');
      assert.equal(family, 4);
    });
    return {
      on() {}, setTimeout() {},
      end() { onResponse({ statusCode: 302, headers: { location: 'http://127.0.0.1/' }, destroy() {} }); },
    };
  });
  const probe = await probeRemoteAgentService({ endpoint: 'http://service.example', authType: 'none' });
  assert.match(probe.error ?? '', /redirect/);
  assert.equal(lookup.mock.callCount(), 1);
  assert.equal(request.mock.callCount(), 1);
});

for (const mode of ['redirect', 'size', 'json-error', 'text-error']) {
  test(`desktop service probes reject ${mode} without returning response content`, async () => {
    let requests = 0;
    const server = createServer((req, res) => {
      requests++;
      if (req.url !== '/health') return res.end('{}');
      if (mode === 'redirect') {
        res.writeHead(302, { Location: '/private' });
        return res.end();
      }
      if (mode === 'size') {
        res.write('{"value":"');
        return res.end('a'.repeat(2 * 1024 * 1024) + '"}');
      }
      res.writeHead(500);
      res.end(mode === 'json-error' ? '{"error":"private detail"}' : 'private detail');
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const { port } = server.address() as { port: number };
      const probe = await probeRemoteAgentService({ endpoint: `http://127.0.0.1:${port}`, authType: 'none' });
      assert.equal(probe.ok, false);
      assert.equal(requests, 1);
      assert.doesNotMatch(probe.error ?? '', /private detail/);
    } finally {
      server.close();
      server.closeAllConnections();
    }
  });
}

test('runtime mutations require management access through a proxy', () => fixture(async store => {
  const running = await startServer(store, 0, { editor: false, editorToken: 'test-editor' });
  try {
    const origin = 'http://127.0.0.1:' + (running.server.address() as { port: number }).port;
    const headers = { Origin: origin, Via: 'test', 'Content-Type': 'application/json' };
    const base = origin + AGENT_RUNTIMES_API;
    assert.equal((await fetch(base, { headers })).status, 200);
    for (const [method, path] of [['POST', '/services'], ['POST', '/services/test'], ['PATCH', '/services/abc'],
      ['DELETE', '/services/abc'], ['POST', '/services/abc/test'], ['PUT', '/default'], ['POST', '/bridge/tokens']]) {
      assert.equal((await fetch(base + path, { method, headers, body: '{}' })).status, 403, path);
    }
    assert.equal((await fetch(base + '/default', {
      method: 'PUT', headers: { ...headers, Authorization: 'Bearer test-editor' }, body: '{}',
    })).status, 200);
  } finally {
    await running.close();
  }
}));

test('service stream limits apply across complete frames and cancel the reader', async () => {
  const frame = new TextEncoder().encode('data: {}\n\n');
  let cancelled = false;
  const stream = new ReadableStream({
    pull(controller) { controller.enqueue(frame); },
    cancel() { cancelled = true; },
  });
  await assert.rejects(consumeSseFrames(stream, () => {}, frame.byteLength), /response limit/);
  assert.equal(cancelled, true);
});
