import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WorkspaceStore } from '../workspace.ts';
import { Phase1Service } from '../phase1.ts';
import { rpc, releaseRegistry } from '../mcp.ts';
import { mcpHttpFor } from '../gateway/mcp-http.ts';
import { dispatchKernelTool } from '../kernel-dispatcher.ts';
import { MCP_HTTP_PATH } from '../shared/mcp-http.ts';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));

async function createHttpHarness(
  t: test.TestContext,
  invokeOverride?: (payload: { name: string; arguments: any }) => Promise<any>,
) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'opendesign-sec-'));
  const store = new WorkspaceStore(dir);
  const gateway = mcpHttpFor(store);
  const phase1 = new Phase1Service(store, repoRoot, {
    origin: () => origin,
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: task => task(),
    cancel: async (_pid, jobId) => ({ id: jobId, state: 'cancelled' }),
  });

  let origin = '';
  const server = http.createServer((req, res) => {
    void gateway.handle(req, res, {
      previewOrigin: origin,
      env: { ...process.env, OPENDESIGN_MCP_KERNEL: 'v2' },
      invokePhase1: async payload => {
        if (invokeOverride) return invokeOverride(payload);
        if (payload.name.startsWith('opendesign_')) {
          return phase1.callKernel(payload.name, payload.arguments ?? {}, payload.trackingHost, {
            mcpChannel: payload.channel,
          });
        }
        return phase1.call(payload.name, payload.arguments ?? {}, payload.trackingHost, {
          mcpChannel: payload.channel,
        });
      },
    });
  });

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as { port: number };
  origin = `http://127.0.0.1:${address.port}`;

  t.after(async () => {
    await gateway.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  });

  const { token: writeToken } = await gateway.tokenStore.create('Kernel test client', 'write', `${origin}${MCP_HTTP_PATH}`);
  const postMcp = async (body: unknown, token = writeToken, sessionId?: string) => {
    const res = await fetch(`${origin}${MCP_HTTP_PATH}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {}),
      },
      body: JSON.stringify(body),
    });
    return { status: res.status, json: await res.json(), sessionId: res.headers.get('mcp-session-id') };
  };

  return { dir, store, gateway, phase1, origin, postMcp };
}

test('Billing redline: dryRun=true and invalid inputs assert 0 underlying paid submissions across direct, RPC, and HTTP paths', async t => {
  let paidExecutionCount = 0;
  let dryRunReceivedCount = 0;
  const mockCapabilityExecutor: any = async (_store: any, args: any) => {
    if (args.dryRun === true) {
      dryRunReceivedCount += 1;
      return { dryRun: true, capabilityId: args.capabilityId, estimatedCredits: 5, submitted: false };
    }
    paidExecutionCount += 1;
    return { job: { id: 'paid-job-1', status: 'queued' } };
  };

  const { store, phase1, postMcp } = await createHttpHarness(t, async payload => {
    return dispatchKernelTool(phase1, payload.name, payload.arguments, {
      capabilityRunExecutor: mockCapabilityExecutor,
    });
  });

  // 1. Direct dispatcher dryRun=true
  const directQuote: any = await dispatchKernelTool(
    phase1,
    'opendesign_capability_run',
    { requestId: 'bill-dry-1', capabilityId: 'text-to-image', prompt: 'hero knight', dryRun: true },
    { capabilityRunExecutor: mockCapabilityExecutor },
  );
  assert.equal(directQuote.dryRun, true);
  assert.equal(paidExecutionCount, 0);
  assert.equal(dryRunReceivedCount, 1);

  // 2. JSON-RPC stdio path dryRun=true
  const rpcQuote: any = await rpc(
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'opendesign_capability_run',
        arguments: { requestId: 'bill-dry-2', capabilityId: 'text-to-image', prompt: 'forest', dryRun: true },
      },
    },
    store,
    releaseRegistry,
    undefined,
    undefined,
    {
      kernelMode: 'v2',
      callPhase1: async payload =>
        dispatchKernelTool(phase1, payload.name, payload.arguments, { capabilityRunExecutor: mockCapabilityExecutor }),
    },
  );
  assert.equal(rpcQuote.result.isError, undefined);
  assert.equal(rpcQuote.result.structuredContent.dryRun, true);
  assert.equal(paidExecutionCount, 0);
  assert.equal(dryRunReceivedCount, 2);

  // 3. Streamable HTTP path dryRun=true
  const httpQuote = await postMcp({
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: {
      name: 'opendesign_capability_run',
      arguments: { requestId: 'bill-dry-3', capabilityId: 'text-to-image', prompt: 'desert', dryRun: true },
    },
  });
  assert.equal(httpQuote.status, 200);
  assert.equal(httpQuote.json.result.structuredContent.dryRun, true);
  assert.equal(paidExecutionCount, 0);
  assert.equal(dryRunReceivedCount, 3);

  // 3b. dryRun=true WITHOUT requestId succeeds across direct, RPC, and HTTP paths with 0 paid submissions
  const directNoReq: any = await dispatchKernelTool(
    phase1,
    'opendesign_capability_run',
    { capabilityId: 'text-to-image', prompt: 'hero knight', dryRun: true },
    { capabilityRunExecutor: mockCapabilityExecutor },
  );
  assert.equal(directNoReq.dryRun, true);
  assert.equal(paidExecutionCount, 0);
  assert.equal(dryRunReceivedCount, 4);

  const rpcNoReq: any = await rpc(
    {
      jsonrpc: '2.0',
      id: 201,
      method: 'tools/call',
      params: {
        name: 'opendesign_capability_run',
        arguments: { capabilityId: 'text-to-image', prompt: 'forest', dryRun: true },
      },
    },
    store,
    releaseRegistry,
    undefined,
    undefined,
    {
      kernelMode: 'v2',
      callPhase1: async payload =>
        dispatchKernelTool(phase1, payload.name, payload.arguments, { capabilityRunExecutor: mockCapabilityExecutor }),
    },
  );
  assert.equal(rpcNoReq.result.isError, undefined);
  assert.equal(rpcNoReq.result.structuredContent.dryRun, true);
  assert.equal(paidExecutionCount, 0);
  assert.equal(dryRunReceivedCount, 5);

  const httpNoReq = await postMcp({
    jsonrpc: '2.0',
    id: 202,
    method: 'tools/call',
    params: {
      name: 'opendesign_capability_run',
      arguments: { capabilityId: 'text-to-image', prompt: 'desert', dryRun: true },
    },
  });
  assert.equal(httpNoReq.status, 200);
  assert.equal(httpNoReq.json.result.isError, undefined);
  assert.equal(httpNoReq.json.result.structuredContent.dryRun, true);
  assert.equal(paidExecutionCount, 0);
  assert.equal(dryRunReceivedCount, 6);

  // 4. Invalid argument types (missing requestId on paid run, non-boolean dryRun including null, invalid capabilityId) -> 0 executions
  for (const badArgs of [
    { capabilityId: 'text-to-image', prompt: 'no requestId' },
    { capabilityId: 'text-to-image', prompt: 'no requestId explicit false', dryRun: false },
    { capabilityId: 'text-to-image', prompt: 'string dryRun without requestId', dryRun: 'true' },
    { requestId: 12345, capabilityId: 'text-to-image', prompt: 'bad requestId type' },
    { requestId: 'bad-dry-str', capabilityId: 'text-to-image', prompt: 'hero', dryRun: 'true' },
    { requestId: 'bad-dry-false-str', capabilityId: 'text-to-image', prompt: 'hero', dryRun: 'false' },
    { requestId: 'bad-dry-num', capabilityId: 'text-to-image', prompt: 'hero', dryRun: 1 },
    { requestId: 'bad-dry-zero', capabilityId: 'text-to-image', prompt: 'hero', dryRun: 0 },
    { requestId: 'bad-dry-null', capabilityId: 'text-to-image', prompt: 'hero', dryRun: null },
    { requestId: 'bad-dry-obj', capabilityId: 'text-to-image', prompt: 'hero', dryRun: {} },
    { requestId: 'bad-cap', capabilityId: 'INVALID CAP ID!' },
  ]) {
    const res = await postMcp({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'opendesign_capability_run', arguments: badArgs },
    });
    assert.equal(res.json.result.isError, true, `Expected HTTP MCP error for ${JSON.stringify(badArgs)}`);
    assert.equal(res.json.result.structuredContent.error.code, 'INVALID_ARGUMENT');
  }

  // 4b. Non-boolean dryRun values (including explicit null) with valid requestId are rejected across direct, v2 RPC, and v1 RPC paths
  for (const [index, invalidDryRun] of (['true', 'false', 1, 0, null, {}] as unknown[]).entries()) {
    const badArgs = { requestId: `bad-dry-direct-${index}`, capabilityId: 'text-to-image', prompt: 'hero', dryRun: invalidDryRun };
    await assert.rejects(
      dispatchKernelTool(phase1, 'opendesign_capability_run', badArgs, { capabilityRunExecutor: mockCapabilityExecutor }),
      (err: any) => err?.code === 'INVALID_ARGUMENT' && err?.invalid_field === 'dryRun' && err?.validation_rule === 'invalid_type',
    );
    const v2RpcErr: any = await rpc(
      {
        jsonrpc: '2.0',
        id: 301,
        method: 'tools/call',
        params: { name: 'opendesign_capability_run', arguments: badArgs },
      },
      store,
      releaseRegistry,
      undefined,
      undefined,
      {
        kernelMode: 'v2',
        callPhase1: async payload =>
          dispatchKernelTool(phase1, payload.name, payload.arguments, { capabilityRunExecutor: mockCapabilityExecutor }),
      },
    );
    assert.equal(v2RpcErr.result.isError, true);
    assert.equal(v2RpcErr.result.structuredContent.error.code, 'INVALID_ARGUMENT');
    assert.equal(v2RpcErr.result.structuredContent.error.invalid_field, 'dryRun');

    const v1RpcErr: any = await rpc(
      {
        jsonrpc: '2.0',
        id: 302,
        method: 'tools/call',
        params: { name: 'openmotion_capability_run', arguments: badArgs },
      },
      store,
      releaseRegistry,
      undefined,
      undefined,
      {
        kernelMode: 'legacy',
        callPhase1: async () => {
          paidExecutionCount += 1;
          return { job: { id: 'should-not-run' } };
        },
      },
    );
    assert.equal(v1RpcErr.result.isError, true);
    assert.equal(v1RpcErr.result.structuredContent.error.code, 'INVALID_ARGUMENT');
    assert.equal(v1RpcErr.result.structuredContent.error.invalid_field, 'dryRun');
  }
  assert.equal(paidExecutionCount, 0, 'Invalid inputs must never trigger paid execution');
  assert.equal(dryRunReceivedCount, 6, 'Invalid inputs must fail before reaching executor');
});

test('Billing error marks retrySafe=false while zero-cost dryRun and pre-submit validation errors mark retrySafe=true', async t => {
  const { store, phase1 } = await createHttpHarness(t);
  const failingExecutor: any = async () => {
    throw Object.assign(new Error('UPSTREAM_TIMEOUT: remote task state unknown'), { code: 'UPSTREAM_TIMEOUT' });
  };
  const optionsInvalidExecutor: any = async () => {
    throw Object.assign(new Error('Invalid option value for aspect_ratio'), { code: 'OPTIONS_INVALID' });
  };

  // 1. Uncertain paid upstream failure -> retrySafe=false
  const reply: any = await rpc(
    {
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: {
        name: 'opendesign_capability_run',
        arguments: { requestId: 'bill-err-1', capabilityId: '3d-asset', prompt: 'dragon' },
      },
    },
    store,
    releaseRegistry,
    undefined,
    undefined,
    {
      kernelMode: 'v2',
      callPhase1: async payload =>
        dispatchKernelTool(phase1, payload.name, payload.arguments, { capabilityRunExecutor: failingExecutor }),
    },
  );
  assert.equal(reply.result.isError, true);
  assert.equal(reply.result.structuredContent.error.retrySafe, false);

  // 2. Zero-cost dryRun failure (even without requestId) -> retrySafe=true
  const dryErrReply: any = await rpc(
    {
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: {
        name: 'opendesign_capability_run',
        arguments: { capabilityId: '3d-asset', prompt: 'dragon', dryRun: true },
      },
    },
    store,
    releaseRegistry,
    undefined,
    undefined,
    {
      kernelMode: 'v2',
      callPhase1: async payload =>
        dispatchKernelTool(phase1, payload.name, payload.arguments, { capabilityRunExecutor: failingExecutor }),
    },
  );
  assert.equal(dryErrReply.result.isError, true);
  assert.equal(dryErrReply.result.structuredContent.error.retrySafe, true);

  // 3. Pre-submit OPTIONS_INVALID on non-dryRun -> retrySafe=true
  const optionsErrReply: any = await rpc(
    {
      jsonrpc: '2.0',
      id: 12,
      method: 'tools/call',
      params: {
        name: 'opendesign_capability_run',
        arguments: { requestId: 'bill-opt-err-1', capabilityId: 'text-to-image', prompt: 'castle' },
      },
    },
    store,
    releaseRegistry,
    undefined,
    undefined,
    {
      kernelMode: 'v2',
      callPhase1: async payload =>
        dispatchKernelTool(phase1, payload.name, payload.arguments, { capabilityRunExecutor: optionsInvalidExecutor }),
    },
  );
  assert.equal(optionsErrReply.result.isError, true);
  assert.equal(optionsErrReply.result.structuredContent.error.code, 'OPTIONS_INVALID');
  assert.equal(optionsErrReply.result.structuredContent.error.retrySafe, true);

  // 4. Paid run missing requestId -> rejected before executor with retrySafe=true
  const missingReqReply: any = await rpc(
    {
      jsonrpc: '2.0',
      id: 13,
      method: 'tools/call',
      params: {
        name: 'opendesign_capability_run',
        arguments: { capabilityId: 'text-to-image', prompt: 'castle' },
      },
    },
    store,
    releaseRegistry,
    undefined,
    undefined,
    {
      kernelMode: 'v2',
      callPhase1: async payload =>
        dispatchKernelTool(phase1, payload.name, payload.arguments, { capabilityRunExecutor: failingExecutor }),
    },
  );
  assert.equal(missingReqReply.result.isError, true);
  assert.equal(missingReqReply.result.structuredContent.error.code, 'INVALID_ARGUMENT');
  assert.equal(missingReqReply.result.structuredContent.error.retrySafe, true);
});

test('Non-destructive write redline: opendesign_project_write rejects hard delete across RPC and HTTP', async t => {
  let backendCalled = 0;
  const { postMcp } = await createHttpHarness(t, async () => {
    backendCalled += 1;
    return { deleted: true };
  });

  const res = await postMcp({
    jsonrpc: '2.0',
    id: 11,
    method: 'tools/call',
    params: {
      name: 'opendesign_project_write',
      arguments: { action: 'delete', studio: 'design', projectId: '00000000-0000-0000-0000-000000000001' },
    },
  });
  assert.equal(res.json.result.isError, true);
  assert.equal(backendCalled, 0, 'Hard delete must be rejected at schema/gate boundary before invoking backend');
});

test('Full HTTP scope="read" per-action authorization matrix blocks every write/paid/publish tool with 0 backend calls', async t => {
  let backendCalls = 0;
  const { gateway, origin, postMcp } = await createHttpHarness(t, async payload => {
    backendCalls += 1;
    return { mocked: true, tool: payload.name };
  });

  const readToken = await gateway.tokenStore.create('Read Only Token', 'read', `${origin}${MCP_HTTP_PATH}`);

  // All allowed read-only tools & read-only publish/comment sub-actions
  const allowedCalls: Array<[string, Record<string, unknown>]> = [
    ['opendesign_discover', { target: 'workspace' }],
    ['opendesign_catalog', { kind: 'workflows', action: 'list' }],
    ['opendesign_project_read', { action: 'list' }],
    ['opendesign_file_read', { studio: 'game', projectId: 'demo-1' }],
    ['opendesign_asset_read', { action: 'list' }],
    ['opendesign_verify', { studio: 'game', projectId: 'demo-1', verifier: 'validate' }],
    ['opendesign_present', { target: 'workspace_surface', surface: 'explore' }],
    ['opendesign_job_read', { action: 'list' }],
    ['opendesign_job_read', { action: 'status', jobId: 'job-1' }],
    ['opendesign_studio_action', { projectId: 'demo-1', studio: 'design', action: 'comments', params: { subAction: 'list' } }],
    ['opendesign_studio_action', { projectId: 'demo-1', studio: 'game', action: 'customize' }],
    ['opendesign_studio_action', { projectId: 'demo-1', studio: 'game', action: 'customize', subAction: 'get' }],
    ['opendesign_publish', { target: 'wechat_minigame', action: 'status', studio: 'game', projectId: 'demo-1' }],
    ['opendesign_publish', { target: 'cloud_web', action: 'deploy_status', studio: 'design', projectId: 'demo-1' }],
  ];

  for (const [toolName, toolArgs] of allowedCalls) {
    const before = backendCalls;
    const res = await postMcp(
      { jsonrpc: '2.0', id: 20, method: 'tools/call', params: { name: toolName, arguments: toolArgs } },
      readToken.token,
    );
    assert.equal(res.status, 200, `Expected 200 for allowed read call ${toolName}`);
    assert.equal(res.json.error, undefined, `Read token should allow ${toolName}(${JSON.stringify(toolArgs)})`);
    assert.equal(backendCalls, before + 1, `Expected backend invocation for allowed call ${toolName}`);
  }

  // All blocked mutations, paid runs, cancels, uploads, and publishes -> MUST return -32003 with 0 backend invocations
  const blockedCalls: Array<[string, Record<string, unknown>]> = [
    ['opendesign_project_write', { action: 'create', studio: 'game', prompt: 'x' }],
    ['opendesign_file_write', { action: 'write', studio: 'game', projectId: 'demo-1', files: [{ path: 'a.txt', content: 'hi' }] }],
    ['opendesign_asset_write', { action: 'import', requestId: 'r1', sourcePath: '/tmp/a.png' }],
    ['opendesign_capability_run', { requestId: 'r2', capabilityId: 'text-to-image', prompt: 'cat' }],
    ['opendesign_job_write', { action: 'cancel', jobId: 'job-1' }],
    ['opendesign_job_write', { action: 'retry_save', jobId: 'job-1', requestId: 'r3' }],
    ['opendesign_job_write', { action: 'resume', jobId: 'job-1', requestId: 'r4' }],
    ['opendesign_studio_action', { projectId: 'demo-1', studio: 'game', action: 'capture_cover' }],
    ['opendesign_studio_action', { projectId: 'demo-1', studio: 'game', action: 'customize', customization: { themeId: 'neon' } }],
    ['opendesign_studio_action', { projectId: 'demo-1', studio: 'game', action: 'customize', subAction: 'save', customization: { themeId: 'neon' } }],
    ['opendesign_studio_action', { projectId: 'demo-1', studio: 'game', action: 'customize', shelfRevision: 'rev-1' }],
    ['opendesign_studio_action', { projectId: 'demo-1', studio: 'game', action: 'customize', subAction: 'get', params: { action: 'save' } }],
    ['opendesign_studio_action', { projectId: 'demo-1', studio: 'game', action: 'import_game_prop', catalogId: 'opengame-kits:vehicles/drift_coupe' }],
    ['opendesign_studio_action', { projectId: 'demo-1', studio: 'design', action: 'comments', params: { subAction: 'create', text: 'hi' } }],
    ['opendesign_studio_action', { projectId: 'demo-1', studio: 'design', action: 'open_in', params: { action: 'trash' } }],
    ['opendesign_studio_action', { projectId: 'demo-1', studio: 'design', action: 'comments', params: { subAction: 'list', action: 'delete' } }],
    ['opendesign_studio_action', { projectId: 'demo-1', studio: 'motion', action: 'captions', params: { subAction: 'get', command: 'caption_update' } }],
    ['opendesign_studio_action', { projectId: 'demo-1', studio: 'motion', action: 'captions', params: { command: 'get', subAction: 'caption_update' } }],
    ['opendesign_publish', { target: 'local_market', studio: 'game', projectId: 'demo-1' }],
    ['opendesign_publish', { target: 'local_market', action: 'list', studio: 'game', projectId: 'demo-1' }],
    ['opendesign_publish', { target: 'local_market', action: 'deploy_status', studio: 'game', projectId: 'demo-1' }],
    ['opendesign_publish', { target: 'wechat_minigame', action: 'upload', studio: 'game', projectId: 'demo-1' }],
    ['opendesign_publish', { target: 'wechat_minigame', action: 'status', studio: 'game', projectId: 'demo-1', params: { action: 'upload' } }],
    ['opendesign_publish', { target: 'cloud_web', action: 'deploy', studio: 'design', projectId: 'demo-1' }],
    ['opendesign_publish', { target: 'cloud_web', action: 'list', params: { command: 'publish' } }],
    ['opendesign_publish', { target: 'cloud_web', action: 'deploy_status', studio: 'design', projectId: 'demo-1', params: { action: 'trash' } }],
  ];

  const callsBeforeBlocked = backendCalls;
  for (const [toolName, toolArgs] of blockedCalls) {
    const res = await postMcp(
      { jsonrpc: '2.0', id: 21, method: 'tools/call', params: { name: toolName, arguments: toolArgs } },
      readToken.token,
    );
    assert.equal(res.json.error?.code, -32003, `Read token must block ${toolName}(${JSON.stringify(toolArgs)}) with -32003`);
    assert.match(res.json.error?.message ?? '', /MCP_SCOPE_FORBIDDEN/);
  }
  assert.equal(backendCalls, callsBeforeBlocked, 'Blocked calls must execute 0 underlying backend calls');
});

test('Internal _upgradeLinkResult is stripped across both stdio RPC and Streamable HTTP MCP in Kernel v2', async t => {
  const leakyPayload = {
    capabilities: [{ id: 'text-to-image' }],
    _upgradeLinkResult: { url: 'https://internal.example/u', channel: 'mcp_http', internalSecret: 'do-not-leak' },
  };
  const { store, postMcp } = await createHttpHarness(t, async () => ({ ...leakyPayload }));

  // 1. Live Streamable HTTP check
  const httpRes = await postMcp({
    jsonrpc: '2.0',
    id: 30,
    method: 'tools/call',
    params: { name: 'opendesign_discover', arguments: { target: 'capabilities' } },
  });
  assert.equal('_upgradeLinkResult' in httpRes.json.result.structuredContent, false);
  assert.equal(JSON.stringify(httpRes.json.result).includes('do-not-leak'), false);

  // 2. Direct stdio RPC check
  const rpcRes: any = await rpc(
    {
      jsonrpc: '2.0',
      id: 31,
      method: 'tools/call',
      params: { name: 'opendesign_discover', arguments: { target: 'capabilities' } },
    },
    store,
    releaseRegistry,
    undefined,
    undefined,
    { kernelMode: 'v2', callPhase1: async () => ({ ...leakyPayload }) },
  );
  assert.equal('_upgradeLinkResult' in rpcRes.result.structuredContent, false);
  assert.equal(JSON.stringify(rpcRes.result).includes('do-not-leak'), false);
});

test('Dispatcher rejects contradictory or forbidden params control overrides before studio execution', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'od-param-override-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = new WorkspaceStore(dir);
  const phase1 = new Phase1Service(store, process.cwd(), {
    origin: () => 'http://127.0.0.1:4310',
    nativeUrl: id => `http://127.0.0.1:4310/projects/${id}`,
    openProject: async () => {},
    mutation: async fn => fn(),
    cancel: async () => false,
  });

  const invalidCalls: Array<[string, Record<string, unknown>]> = [
    ['opendesign_studio_action', { studio: 'design', projectId: 'p1', action: 'open_in', params: { action: 'trash' } }],
    ['opendesign_studio_action', { studio: 'design', projectId: 'p1', action: 'comments', params: { subAction: 'list', action: 'delete' } }],
    ['opendesign_studio_action', { studio: 'motion', projectId: 'p1', action: 'captions', params: { subAction: 'get', command: 'caption_update' } }],
    ['opendesign_studio_action', { studio: 'motion', projectId: 'p1', action: 'export', params: { subAction: 'request', action: 'record_review' } }],
    ['opendesign_publish', { target: 'local_market', action: 'list', studio: 'game', projectId: 'p1' }],
    ['opendesign_publish', { target: 'local_market', studio: 'game', projectId: 'p1', params: { action: 'publish' } }],
    ['opendesign_publish', { target: 'wechat_minigame', action: 'status', studio: 'game', projectId: 'p1', params: { action: 'upload' } }],
    ['opendesign_publish', { target: 'cloud_web', action: 'deploy_status', studio: 'design', projectId: 'p1', params: { action: 'trash' } }],
    ['opendesign_publish', { target: 'cloud_web', action: 'list', params: { command: 'publish' } }],
  ];

  for (const [toolName, toolArgs] of invalidCalls) {
    await assert.rejects(
      dispatchKernelTool(phase1, toolName, toolArgs),
      (err: any) => err?.code === 'INVALID_ARGUMENT',
      `Expected INVALID_ARGUMENT for ${toolName}(${JSON.stringify(toolArgs)})`,
    );
  }
});
