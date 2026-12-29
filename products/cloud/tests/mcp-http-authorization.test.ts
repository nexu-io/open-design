import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { CLIENT_CAPABILITIES_META_KEY, CLIENT_INFO_META_KEY, PROTOCOL_VERSION_META_KEY } from '@modelcontextprotocol/server';
import { DesignError, designProjectsFor } from '../design-projects.ts';
import { GameError, gameProjectsFor } from '../game-projects.ts';
import { McpHttpGateway, McpTokenStore, mcpHttpFor } from '../gateway/mcp-http.ts';
import { handler, startServer } from '../server.ts';
import { designTools } from '../shared/design-tools.ts';
import { gameToolAnnotations, gameTools } from '../shared/game-tools.ts';
import { getKernelTool, kernelToolAnnotations } from '../shared/opendesign-kernel-tools.ts';
import { phase1Tools } from '../shared/phase1-tools.ts';
import { fixture } from './fixtures.ts';

test('MCP authorization accepts direct loopback and requires Bearer for remote and proxied peers', () => fixture(async store => {
  const gateway = new McpHttpGateway(store);
  const editorToken = 'local-editor-fixture';
  let peer = '127.0.0.1';
  let env: NodeJS.ProcessEnv = {};
  let canManageTokens = false;
  const server = createServer((req, res) => {
    Object.defineProperty(req.socket, 'remoteAddress', { value: peer, configurable: true });
    canManageTokens = gateway.canManageTokens(req, { editorToken, env });
    void gateway.handle(req, res, { env, editorToken, invokePhase1: async () => assert.fail('No tool should be dispatched') });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  function list(headers: Record<string, string> = {}) {
    return new Promise<{ status: number; canManageTokens: boolean }>((resolve, reject) => {
      const req = request({ hostname: '127.0.0.1', port, path: '/mcp', method: 'POST', headers }, res => {
        res.resume().once('end', () => resolve({ status: res.statusCode!, canManageTokens }));
      });
      req.once('error', reject);
      req.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }));
    });
  }
  try {
    assert.deepEqual(await list({ Host: 'gateway.example.test' }), { status: 200, canManageTokens: true });
    peer = '::ffff:127.0.0.1';
    assert.deepEqual(await list(), { status: 200, canManageTokens: true });
    const forwardingHeaders: Record<string, string>[] = [
      { Forwarded: 'for=192.0.2.10' },
      { 'X-Forwarded-For': '127.0.0.1' },
      { 'X-Real-IP': '127.0.0.1' },
    ];
    for (const headers of forwardingHeaders) {
      assert.deepEqual(await list(headers), { status: 401, canManageTokens: false });
    }
    peer = '192.0.2.10';
    assert.deepEqual(await list({ Host: 'localhost' }), { status: 401, canManageTokens: false });
    peer = '127.0.0.1';
    for (const configuration of [
      { APP_DEPLOYMENT_MODE: 'cloud' },
      { APP_DEPLOYMENT_MODE: 'hybrid' },
      { APP_BIND_HOST: '0.0.0.0' },
      { APP_PUBLIC_ORIGIN: 'https://gateway.example.test' },
    ]) {
      env = configuration;
      assert.deepEqual(await list(), { status: 401, canManageTokens: false });
    }
    env = { APP_MCP_REQUIRE_AUTH: '1' };
    assert.deepEqual(await list(), { status: 401, canManageTokens: false });
    const { token } = await gateway.tokenStore.create('Proxy fixture', 'read', 'http://localhost/mcp');
    assert.deepEqual(await list({ Authorization: `Bearer ${token}`, Forwarded: 'for=192.0.2.10' }),
      { status: 200, canManageTokens: false });
    assert.deepEqual(await list({ Authorization: `Bearer ${editorToken}` }), { status: 200, canManageTokens: true });
  } finally {
    await gateway.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}, false));

test('MCP token issuance rejects invalid scopes and verifies previously issued valid scopes', () => fixture(async store => {
  const tokenStore = new McpTokenStore(store.directory);
  const endpoint = 'http://localhost/mcp';
  for (const scope of ['custom', '', 'READ', null, [], 42]) {
    await assert.rejects(tokenStore.create('Invalid scope', scope, endpoint), /scope must be read, write, or admin/);
  }
  assert.deepEqual(await tokenStore.list(), []);
  const omitted = await tokenStore.create('Omitted scope', undefined, endpoint);
  assert.equal(omitted.summary.scope, 'read');
  const existing = await Promise.all(['read', 'write', 'admin'].map(scope => tokenStore.create(scope, scope, endpoint)));
  const corrupt = await tokenStore.create('Corrupt record', 'read', endpoint);
  const stored = JSON.parse(await readFile(tokenStore.file, 'utf8'));
  stored.tokens.find((entry: { id: string }) => entry.id === corrupt.summary.id).scope = 'unrecognized-legacy-scope';
  await writeFile(tokenStore.file, JSON.stringify(stored));
  const reopened = new McpTokenStore(store.directory);
  assert.ok(!(await reopened.list()).some(entry => entry.id === corrupt.summary.id));
  await assert.rejects(reopened.verify(`Bearer ${corrupt.token}`), /Invalid MCP Bearer token/);
  assert.equal((await reopened.verify(`Bearer ${omitted.token}`)).scope, 'read');
  for (const { token, summary } of existing) {
    assert.equal((await reopened.verify(`Bearer ${token}`)).scope, summary.scope);
  }
}, false));

test('MCP token management in auth-required mode accepts only the editor credential', () => fixture(async store => {
  const previous = process.env.APP_MCP_REQUIRE_AUTH;
  process.env.APP_MCP_REQUIRE_AUTH = '1';
  const editorToken = 'local-editor-fixture';
  const gateway = mcpHttpFor(store);
  const server = createServer((req, res) => { void handler(req, res, store, { editorToken }); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    const { token } = await gateway.tokenStore.create('Client admin', 'admin', origin + '/mcp');
    const url = origin + '/motion-api/mcp/tokens';
    assert.equal((await fetch(url)).status, 403);
    assert.equal((await fetch(url, { headers: { Authorization: `Bearer ${token}` } })).status, 403);
    const response = await fetch(url, { headers: { Authorization: `Bearer ${editorToken}` } });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).tokens[0].scope, 'admin');
  } finally {
    if (previous === undefined) delete process.env.APP_MCP_REQUIRE_AUTH;
    else process.env.APP_MCP_REQUIRE_AUTH = previous;
    await gateway.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}, false));

test('MCP management credential file bootstraps tokens without granting tool access', t => fixture(async store => {
  const tokenFile = path.join(store.directory, 'management-token');
  const secret = randomBytes(32).toString('hex');
  await writeFile(tokenFile, secret + '\n', { mode: 0o600 });
  const previousFile = process.env.APP_MCP_MANAGEMENT_TOKEN_FILE;
  const previousAuth = process.env.APP_MCP_REQUIRE_AUTH;
  process.env.APP_MCP_MANAGEMENT_TOKEN_FILE = tokenFile;
  process.env.APP_MCP_REQUIRE_AUTH = '1';
  t.after(() => {
    if (previousFile === undefined) delete process.env.APP_MCP_MANAGEMENT_TOKEN_FILE;
    else process.env.APP_MCP_MANAGEMENT_TOKEN_FILE = previousFile;
    if (previousAuth === undefined) delete process.env.APP_MCP_REQUIRE_AUTH;
    else process.env.APP_MCP_REQUIRE_AUTH = previousAuth;
  });
  const running = await startServer(store, 0, { editor: false });
  const origin = `http://127.0.0.1:${(running.server.address() as { port: number }).port}`;
  try {
    const rejected = await fetch(origin + '/motion-api/mcp/tokens', {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
      body: JSON.stringify({ label: 'Invalid scope', scope: 'invalid' }),
    });
    assert.equal(rejected.status, 400);
    const issued = await fetch(origin + '/motion-api/mcp/tokens', {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
      body: JSON.stringify({ label: 'Bootstrap test', scope: 'read' }),
    });
    assert.equal(issued.status, 201);
    const { token } = await issued.json();
    const list = (credential: string) => fetch(origin + '/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${credential}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    assert.equal((await list(secret)).status, 401);
    assert.equal((await list(token)).status, 200);
  } finally {
    await running.close();
  }
}, false));

for (const { kernel, modern } of [
  { kernel: 'v2', modern: false },
  { kernel: 'v2', modern: true },
  { kernel: 'legacy', modern: false },
  { kernel: 'legacy', modern: true },
]) {
  test(`MCP ${kernel} ${modern ? 'stateless' : 'legacy HTTP'} filters discovery and enforces scope before dispatch`, () => fixture(async store => {
    const gateway = new McpHttpGateway(store);
    const env = { OPENDESIGN_MCP_KERNEL: kernel };
    const server = createServer((req, res) => {
      // A test double verifies authorization at the dispatch boundary without changing workspace state.
      void gateway.handle(req, res, { env, invokePhase1: async ({ name }) => ({ dispatched: name }) });
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const endpoint = `http://127.0.0.1:${(server.address() as { port: number }).port}/mcp`;
    const version = '2026-07-28';
    const rpc = async (token: string | undefined, method: string, params: { name?: string; arguments?: object } = {}) => {
      const headers: Record<string, string> = { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
      if (modern) {
        headers.Accept = 'application/json, text/event-stream';
        headers['Mcp-Protocol-Version'] = version;
        headers['Mcp-Method'] = method;
        if (params.name) headers['Mcp-Name'] = params.name;
      }
      const res = await fetch(endpoint, {
        method: 'POST', headers, body: JSON.stringify({
          jsonrpc: '2.0', method, id: 1, params: modern ? { ...params, _meta: {
            [PROTOCOL_VERSION_META_KEY]: version,
            [CLIENT_INFO_META_KEY]: { name: 'MCP authorization test', version: '1.0.0' },
            [CLIENT_CAPABILITIES_META_KEY]: {},
          } } : params,
        }),
      });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('cache-control'), 'no-store');
      return res.json();
    };
    const isV2 = kernel === 'v2';
    const read = isV2 ? 'opendesign_project_read' : 'openmotion_get_project';
    const write = isV2 ? 'opendesign_project_write' : 'openmotion_design_comments';
    const admin = isV2 ? 'opendesign_publish' : 'openmotion_game_publish';
    const projectId = '00000000-0000-0000-0000-000000000000';
    const readArgs = isV2 ? { action: 'list', studio: 'design' } : {};
    const writeArgs = isV2 ? { action: 'update_meta', studio: 'design', projectId } : { action: 'list', projectId };
    const adminArgs = isV2 ? { target: 'cloud_web', action: 'unpublish', studio: 'design', projectId } : { id: projectId };
    try {
      for (const scope of ['read', 'write', 'admin'] as const) {
        const { token } = await gateway.tokenStore.create(scope, scope, endpoint);
        const tools = (await rpc(token, 'tools/list')).result.tools as { name: string }[];
        const names = tools.map(tool => tool.name);
        assert.ok(names.includes(read));
        assert.equal(names.includes(write), scope !== 'read');
        assert.equal(names.includes(admin), isV2 || scope === 'admin');
        if (scope === 'read') {
          assert.deepEqual((await rpc(undefined, 'tools/list')).result.tools, tools);
          assert.equal((await rpc(undefined, 'tools/call', { name: write, arguments: writeArgs })).error?.code, -32003);
          assert.ok(names.includes(isV2 ? 'opendesign_studio_action' : 'openmotion_game_wechat'));
          assert.ok(!names.includes(isV2 ? 'opendesign_capability_run' : 'openmotion_game_write_files'));
          if (!isV2) {
            for (const catalogTool of ['openmotion_list_templates', 'openmotion_get_template', 'openmotion_list_skills', 'openmotion_get_skill']) {
              assert.ok(names.includes(catalogTool));
            }
            assert.ok(!names.includes('openmotion_media_use'));
          }
        }
        for (const [name, args, permitted] of [
          [read, readArgs, true],
          [write, writeArgs, scope !== 'read'],
          [admin, adminArgs, scope === 'admin'],
        ] as const) {
          const reply = await rpc(token, 'tools/call', { name, arguments: args });
          if (permitted) assert.ok(reply.result?.structuredContent, JSON.stringify(reply));
          else assert.equal(reply.error?.code, -32003, JSON.stringify(reply));
        }
        if (isV2) {
          const name = 'opendesign_verify';
          for (const [args, permitted] of [
            [{ verifier: 'validate' }, true],
            [{ verifier: 'playtest' }, true],
            [{ verifier: 'playtest', requireSelfTests: true }, scope !== 'read'],
            [{ verifier: 'playtest', params: { requireSelfTests: true } }, scope !== 'read'],
            [{ verifier: 'playtest', requireSelfTests: false, params: { requireSelfTests: true } }, true],
          ] as const) {
            const reply = await rpc(token, 'tools/call', { name, arguments: { studio: 'game', projectId, ...args } });
            if (permitted) assert.equal(reply.result?.structuredContent?.dispatched, name);
            else assert.equal(reply.error?.code, -32003);
          }
        }
        const removal = {
          name: isV2 ? 'opendesign_studio_action' : 'openmotion_design_comments',
          arguments: isV2
            ? { studio: ' design ', action: ' comments ', projectId, params: { action: 'delete' } }
            : { action: ' delete ', projectId },
        };
        const reply = await rpc(token, 'tools/call', removal);
        if (scope === 'admin') assert.equal(reply.result?.structuredContent?.dispatched, removal.name);
        else assert.equal(reply.error?.code, -32003);

        const restore = {
          name: isV2 ? 'opendesign_project_write' : 'openmotion_design_edit',
          arguments: { action: 'restore_version', ...(isV2 ? { studio: 'design' } : {}), projectId, versionId: projectId },
        };
        const restored = await rpc(token, 'tools/call', restore);
        if (scope === 'admin') assert.equal(restored.result?.structuredContent?.dispatched, restore.name);
        else assert.equal(restored.error?.code, -32003);

        const destructiveWrites = isV2 ? [
          { name: 'opendesign_file_write', arguments: { action: 'write', studio: 'design', projectId, deletes: ['old.html'] } },
          { name: 'opendesign_file_write', arguments: { action: 'write', studio: 'game', projectId, files: [{ path: 'index.html', content: '' }], params: { replaceAll: true } } },
          { name: 'opendesign_asset_write', arguments: { action: 'brand_kit_write', operation: 'remove', kitId: projectId } },
        ] : [
          { name: 'openmotion_design_edit', arguments: { action: 'write', projectId, deletes: ['old.html'] } },
          { name: 'openmotion_game_write_files', arguments: { id: projectId, files: [], deletePaths: ['old.html'] } },
        ];
        for (const operation of destructiveWrites) {
          const result = await rpc(token, 'tools/call', operation);
          if (scope === 'admin') assert.equal(result.result?.structuredContent?.dispatched, operation.name);
          else assert.equal(result.error?.code, -32003);
        }

        if (!isV2) {
          const name = 'openmotion_assets_use';
          const batch = await rpc(token, 'tools/call', {
            name, arguments: { action: 'batch', batch: { command: 'start', batchId: projectId } },
          });
          if (scope === 'admin') assert.equal(batch.result?.structuredContent?.dispatched, name);
          else assert.equal(batch.error?.code, -32003);
          const published = await rpc(token, 'tools/call', {
            name, arguments: { action: 'web_publish', webPublish: { command: 'list' } },
          });
          if (scope === 'read') assert.equal(published.error?.code, -32003);
          else assert.equal(published.result?.structuredContent?.dispatched, name);
        }
      }
    } finally {
      await gateway.close();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  }, false));
}

test('MCP static annotations snapshot covers destructive operations and cloud publishing', () => {
  function annotations(name: string) {
    return (getKernelTool(name) ?? designTools.find(tool => tool.name === name) ?? gameTools.find(tool => tool.name === name) ?? phase1Tools.find(tool => tool.name === name))?.annotations;
  }
  const cases = [
    'opendesign_publish', 'openmotion_design_comments', 'openmotion_design_project',
    'opendesign_file_write', 'openmotion_design_edit', 'opendesign_asset_write', 'opendesign_studio_action',
    'openmotion_game_write_files', 'opendesign_project_write', 'openmotion_game_wechat',
    'openmotion_game_tune', 'opendesign_automation', 'openmotion_game_publish',
    'openmotion_game_capture_cover', 'openmotion_asset_manage', 'openmotion_assets_use',
  ];
  const local = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };
  const external = { ...local, openWorldHint: true };
  const nonIdempotent = { ...local, idempotentHint: false };
  assert.deepEqual(Object.fromEntries(cases.map(name => [name, annotations(name)])), {
    opendesign_publish: { ...external, idempotentHint: false },
    openmotion_design_comments: nonIdempotent,
    openmotion_design_project: { ...nonIdempotent, openWorldHint: true },
    opendesign_file_write: nonIdempotent,
    openmotion_design_edit: nonIdempotent,
    opendesign_asset_write: { ...external, idempotentHint: false },
    opendesign_studio_action: nonIdempotent,
    openmotion_game_write_files: nonIdempotent,
    opendesign_project_write: nonIdempotent,
    openmotion_game_wechat: { ...external, idempotentHint: false },
    openmotion_game_tune: nonIdempotent,
    opendesign_automation: { ...external, idempotentHint: false },
    openmotion_game_publish: nonIdempotent,
    openmotion_game_capture_cover: nonIdempotent,
    openmotion_asset_manage: { ...external, idempotentHint: false },
    openmotion_assets_use: { ...external, idempotentHint: false },
  });
  for (const action of ['status', 'set_appid', 'confirm', 'confirm_upload', 'ip_check', 'preview', 'upload']) {
    assert.deepEqual(
      kernelToolAnnotations('opendesign_publish', { target: 'wechat_minigame', action }),
      gameToolAnnotations('openmotion_game_wechat', { action }),
    );
  }
  assert.deepEqual(
    kernelToolAnnotations('opendesign_publish', { target: 'local_market' }),
    annotations('openmotion_game_publish'),
  );
  assert.deepEqual(
    kernelToolAnnotations('opendesign_studio_action', { studio: 'design', action: 'comments', params: { action: 'delete' } }),
    annotations('openmotion_design_comments'),
  );
  for (const name of [
    'openmotion_edit_project', 'openmotion_restore_version', 'openmotion_export_cancel',
    'opendesign_job_write', 'openmotion_job_manage', 'openmotion_assets', 'openmotion_media_use',
  ]) {
    assert.equal(annotations(name)?.destructiveHint, true, name);
  }
});

test('read-scoped HTTP MCP verification never mutates game.json or design last-verify.json while write scope persists', t => fixture(async store => {
  const running = await startServer(store, 0, { editor: false });
  const origin = `http://127.0.0.1:${(running.server.address() as { port: number }).port}`;
  const gateway = mcpHttpFor(store);
  const games = gameProjectsFor(store.directory);
  const design = designProjectsFor(store.directory);
  try {
    const { token: readToken } = await gateway.tokenStore.create('Read verifier', 'read', origin + '/mcp');
    const { token: writeToken } = await gateway.tokenStore.create('Write verifier', 'write', origin + '/mcp');

    const callMcp = async (token: string, params: { name: string; arguments: Record<string, unknown> }, modern = false) => {
      const version = '2026-07-28';
      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      };
      if (modern) {
        headers.Accept = 'application/json, text/event-stream';
        headers['Mcp-Protocol-Version'] = version;
        headers['Mcp-Method'] = 'tools/call';
        headers['Mcp-Name'] = params.name;
      }
      const res = await fetch(origin + '/mcp', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: modern
            ? {
                ...params,
                _meta: {
                  [PROTOCOL_VERSION_META_KEY]: version,
                  [CLIENT_INFO_META_KEY]: { name: 'Read-only verify regression', version: '1.0.0' },
                  [CLIENT_CAPABILITIES_META_KEY]: {},
                },
              }
            : params,
        }),
      });
      assert.equal(res.status, 200);
      return res.json() as Promise<any>;
    };

    // 1. Seed a game with a persisted degraded visualVerification record.
    const { game } = await games.create({ prompt: 'Read-only playtest authorization guard', multiplayer: false });
    const runBrowserMock = t.mock.method(games as any, 'runBrowser', async () => {
      throw new GameError('Headless game browser failed to launch: No usable sandbox!', 500, 'GAME_BROWSER_LAUNCH_FAILED', false);
    });
    await assert.rejects(games.playtest(game.id), { code: 'GAME_BROWSER_LAUNCH_FAILED' });
    assert.equal((await games.getVisualVerification(game.id))?.status, 'degraded');

    const gameJsonPath = path.join(store.directory, 'games', game.id, 'game.json');
    const beforeGameJson = await readFile(gameJsonPath, 'utf8');

    // Read-scoped token can still run plain playtest (both standard & modern HTTP), even if caller tries to smuggle persistVerification=true,
    // and MUST leave game.json byte-for-byte unchanged (preserving prior degraded state & omitting externalMcpOrigin).
    runBrowserMock.mock.mockImplementation(async () => ({
      visualVerification: 'verified',
      clients: [{ consoleErrors: [], failedRequests: [], assertions: [] }],
    }));
    for (const modern of [false, true]) {
      const readReply = await callMcp(
        readToken,
        {
          name: 'opendesign_verify',
          arguments: {
            studio: 'game',
            projectId: game.id,
            verifier: 'playtest',
            params: { persistVerification: true },
          },
        },
        modern,
      );
      assert.equal(readReply.error, undefined, JSON.stringify(readReply));
      assert.equal(Boolean(readReply.result?.isError), false, JSON.stringify(readReply));
      assert.equal(readReply.result?.structuredContent?.visualVerification, 'verified');
      assert.equal(await readFile(gameJsonPath, 'utf8'), beforeGameJson, `read-scoped playtest (modern=${modern}) must not mutate game.json`);
      assert.equal((await games.getVisualVerification(game.id))?.status, 'degraded');
    }

    // Write-scoped token DOES persist verified status into game.json.
    const writeReply = await callMcp(writeToken, {
      name: 'opendesign_verify',
      arguments: { studio: 'game', projectId: game.id, verifier: 'playtest' },
    });
    assert.equal(writeReply.error, undefined, JSON.stringify(writeReply));
    assert.equal(Boolean(writeReply.result?.isError), false, JSON.stringify(writeReply));
    assert.equal((await games.getVisualVerification(game.id))?.status, 'verified');

    // Read-scoped degraded failure MUST NOT overwrite an existing verified record in game.json.
    const verifiedGameJson = await readFile(gameJsonPath, 'utf8');
    runBrowserMock.mock.mockImplementationOnce(async () => {
      throw new GameError('Headless game browser failed to launch: read-only probe', 500, 'GAME_BROWSER_LAUNCH_FAILED', false);
    });
    const readDegradedReply = await callMcp(readToken, {
      name: 'opendesign_verify',
      arguments: { studio: 'game', projectId: game.id, verifier: 'playtest' },
    });
    assert.equal(readDegradedReply.result?.isError, true);
    assert.equal(readDegradedReply.result?.structuredContent?.visualVerification, 'degraded');
    assert.equal(await readFile(gameJsonPath, 'utf8'), verifiedGameJson, 'read-scoped degraded playtest must not mutate game.json');
    assert.equal((await games.getVisualVerification(game.id))?.status, 'verified');

    // 2. Design Studio verify obeys the exact same read-scope isolation for last-verify.json.
    const createdDesign = await design.create({
      requestId: 'read-scope-design-verify',
      scenario: 'prototype',
      title: 'Read-only Design Verify Guard',
    });
    await (design as any).recordVisualVerification(createdDesign.id, {
      revision: createdDesign.revision,
      verifiedAt: 123456,
      status: 'degraded',
      ok: false,
      reason: 'original degraded reason',
    });
    const lastVerifyPath = path.join(store.directory, 'design', 'diagnostics', createdDesign.id, 'last-verify.json');
    const beforeDesignVerifyJson = await readFile(lastVerifyPath, 'utf8');

    const launchMock = t.mock.method(design as any, 'launchHeadless', async () => {
      throw new DesignError('UNSUPPORTED', 'Headless browser failed to launch for visual export: read-only design probe', 503);
    });
    const readDesignReply = await callMcp(readToken, {
      name: 'opendesign_verify',
      arguments: { studio: 'design', projectId: createdDesign.id, verifier: 'verify' },
    });
    assert.equal(readDesignReply.result?.isError, true);
    assert.equal(readDesignReply.result?.structuredContent?.visualVerification, 'degraded');
    assert.equal(await readFile(lastVerifyPath, 'utf8'), beforeDesignVerifyJson, 'read-scoped design verify must not mutate last-verify.json');
    assert.equal((await design.getVisualVerificationStatus(createdDesign.id)).reason, 'original degraded reason');

    // Write-scoped Design verify updates last-verify.json cleanly.
    const writeDesignReply = await callMcp(writeToken, {
      name: 'opendesign_verify',
      arguments: { studio: 'design', projectId: createdDesign.id, verifier: 'verify' },
    });
    assert.equal(writeDesignReply.result?.isError, true);
    assert.equal(writeDesignReply.result?.structuredContent?.visualVerification, 'degraded');
    assert.match(
      (await design.getVisualVerificationStatus(createdDesign.id)).reason ?? '',
      /read-only design probe/,
    );
    launchMock.mock.restore();
  } finally {
    await running.close();
  }
}, false));
