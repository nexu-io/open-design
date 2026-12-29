import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { createServer } from 'node:http';
import { handler, startServer } from '../server.ts';
import { pluginRoot } from '../hyperframes.ts';
import { AssetLibrary } from '../gateway/asset-library.ts';
import { mcpHttpFor } from '../gateway/mcp-http.ts';
import { gameProjectsFor } from '../game-projects.ts';
import { normalizeToolInput, validateInput } from '../shared/phase1-tools.ts';
import { MCP_HTTP_PATH, MCP_STATUS_API, MCP_TOKENS_API } from '../shared/mcp-http.ts';
import { fixture } from './fixtures.ts';
import { superAgentConversations } from '../gateway/super-agent.ts';
import { CLIENT_CAPABILITIES_META_KEY, CLIENT_INFO_META_KEY, PROTOCOL_VERSION_META_KEY } from '@modelcontextprotocol/server';

test('HTTP game reads and MCP project, asset, and job reads stay within their local workspace', () => fixture(async storeA => fixture(async storeB => {
  const workspaces = await Promise.all([storeA, storeB].map(async (store, index) => {
    const service = gameProjectsFor(store.directory);
    const label = index === 0 ? 'Workspace A' : 'Workspace B';
    const { game } = await service.create({
      prompt: label, multiplayer: false, genre: 'casual', style: 'minimal', setting: 'modern',
    });
    await writeFile(path.join(store.directory, 'games', game.id, 'ownership.txt'), label);
    const source = path.join(pluginRoot, 'templates/game-kits/props/glb/pickups', index === 0 ? 'field_medkit.glb' : 'relic_gem.glb');
    const asset = await new AssetLibrary(store).importFile(source, { name: `Ownership fixture ${label}`, requestId: crypto.randomUUID() });
    const jobId = crypto.randomUUID();
    const now = Date.now();
    await store.saveJob({
      id: jobId, projectId: store.projectId, revision: (await store.get()).revision,
      state: 'cancelled', createdAt: now, expiresAt: now + 60_000,
    });
    return { store, game, label, asset, jobId };
  }));
  const [a, b] = workspaces;
  const running = await startServer(a.store, 0, { editor: false });
  const origin = `http://127.0.0.1:${(running.server.address() as { port: number }).port}`;
  const version = '2026-07-28';
  let peer: Awaited<ReturnType<typeof startServer>> | undefined;
  try {
    peer = await startServer(b.store, 0, { editor: false });
    const peerOrigin = `http://127.0.0.1:${(peer.server.address() as { port: number }).port}`;
    async function connect(owner: typeof a, ownerOrigin: string) {
      const url = ownerOrigin + MCP_HTTP_PATH;
      const { token } = await mcpHttpFor(owner.store).tokenStore.create('Ownership test', 'read', url);
      let id = 0;
      return async (name: string, args: Record<string, unknown>) => {
        const response = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
            Authorization: `Bearer ${token}`,
            'Mcp-Protocol-Version': version,
            'Mcp-Method': 'tools/call',
            'Mcp-Name': name,
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: {
            name, arguments: args, _meta: {
              [PROTOCOL_VERSION_META_KEY]: version,
              [CLIENT_INFO_META_KEY]: { name: 'Read ownership test', version: '1.0.0' },
              [CLIENT_CAPABILITIES_META_KEY]: {},
            },
          } }),
        });
        assert.equal(response.status, 200);
        const payload = await response.json();
        assert.ok(payload.result, name);
        return payload.result;
      };
    }
    const call = await connect(a, origin);
    const callPeer = await connect(b, peerOrigin);

    const visible = await call('opendesign_project_read', { studio: 'game', action: 'list' });
    assert.equal(visible.isError, undefined);
    assert.deepEqual(visible.structuredContent.games.filter((game: { source: string }) => game.source === 'mine')
      .map((game: { id: string }) => game.id), [a.game.id]);
    const catalog = await fetch(`${origin}/api/games`);
    assert.equal(catalog.status, 200);
    assert.deepEqual((await catalog.json()).games.filter((game: { source: string }) => game.source === 'mine')
      .map((game: { id: string }) => game.id), [a.game.id]);
    for (const [tool, args] of [
      ['opendesign_project_read', { action: 'get' }],
      ['opendesign_file_read', {}],
      ['opendesign_file_read', { path: 'ownership.txt' }],
      ['opendesign_verify', { verifier: 'validate' }],
      ['opendesign_present', { target: 'artifact' }],
    ] as const) {
      const own = await call(tool, { studio: 'game', ...args, projectId: a.game.id });
      assert.equal(Boolean(own.isError), false, tool);
      if ('path' in args) assert.equal(own.structuredContent.content, a.label);
      const ownedByPeer = await callPeer(tool, { studio: 'game', ...args, projectId: b.game.id });
      assert.equal(Boolean(ownedByPeer.isError), false, tool);
      if ('path' in args) assert.equal(ownedByPeer.structuredContent.content, b.label);
      const foreign = await call(tool, { studio: 'game', ...args, projectId: b.game.id });
      assert.equal(foreign.isError, true, tool);
      assert.ok(!JSON.stringify(foreign).includes(b.label), tool);
    }

    for (const suffix of ['', '/files', '/play/ownership.txt', '/load-status', '/preview-url']) {
      const own = await fetch(`${origin}/api/games/${a.game.id}${suffix}`);
      assert.equal(own.status, 200, suffix);
      await own.body?.cancel();
      const ownedByPeer = await fetch(`${peerOrigin}/api/games/${b.game.id}${suffix}`);
      assert.equal(ownedByPeer.status, 200, suffix);
      await ownedByPeer.body?.cancel();
      const foreign = await fetch(`${origin}/api/games/${b.game.id}${suffix}`);
      assert.equal(foreign.status, 404, suffix);
    }

    const assetList = await call('opendesign_asset_read', { action: 'list', query: 'Ownership fixture' });
    assert.equal(assetList.isError, undefined);
    assert.deepEqual(assetList.structuredContent.assets.map((asset: { id: string }) => asset.id), [a.asset.id]);
    for (const action of ['get', 'read']) {
      const params = { action, assetId: b.asset.id, versionId: b.asset.currentVersionId };
      const positive = await callPeer('opendesign_asset_read', params);
      assert.equal(positive.isError, undefined, action);
      for (const assetId of [b.asset.id, a.asset.id]) {
        const foreign = await call('opendesign_asset_read', { ...params, assetId });
        assert.equal(foreign.isError, true, action);
      }
    }

    const jobs = await call('opendesign_job_read', { studio: 'motion', action: 'list', projectId: a.store.projectId });
    assert.equal(jobs.isError, undefined);
    assert.deepEqual(jobs.structuredContent.jobs.map((job: { id: string }) => job.id), [a.jobId]);
    const status = { studio: 'motion', action: 'status', projectId: b.store.projectId, jobId: b.jobId };
    const ownedJob = await callPeer('opendesign_job_read', status);
    assert.equal(ownedJob.isError, undefined);
    assert.equal(ownedJob.structuredContent.job.id, b.jobId);
    const foreignJob = await call('opendesign_job_read', status);
    assert.equal(foreignJob.isError, true);
  } finally {
    await Promise.all([running.close(), peer?.close()]);
  }
})));

test('present_asset enforces MCP write scope and reuses the HTTP deliverable with Studio offline', () => fixture(async store => {
  const context = { runtimeRoot: pluginRoot };
  const server = createServer((req, res) => { void handler(req, res, store, context); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const gateway = mcpHttpFor(store);
  try {
    const chats = superAgentConversations(store);
    const chat = await chats.create();
    const workspace = path.join(store.directory, 'super-agent', 'work', chat.id);
    await mkdir(workspace, { recursive: true });
    await writeFile(path.join(workspace, 'hero.obj'), 'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n');
    const presentation = { name: 'openmotion_asset_manage', arguments: { action: 'present_asset', conversationId: chat.id, path: 'hero.obj' } };
    const presentWithScope = async (scope: 'read' | 'write', extra: Record<string, unknown> = {}) => {
      const { token } = await gateway.tokenStore.create(scope, scope, `${origin}/mcp`);
      return (await fetch(`${origin}/mcp`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 41, method: 'tools/call', params: { ...presentation, arguments: { ...presentation.arguments, ...extra } } }),
      })).json();
    };
    assert.equal((await presentWithScope('read')).error.code, -32003);
    assert.equal((await chats.get(chat.id)).messages.length, 0);
    const invalid = (await presentWithScope('write', { animation: 'Idle' })).result;
    assert.equal(invalid.isError, true);
    assert.deepEqual(invalid.structuredContent.error.availableAnimations, []);
    const presented = (await presentWithScope('write')).result.structuredContent;
    assert.equal(presented.conversationId, chat.id);
    const replay = await fetch(`${origin}/motion-api/phase1/call`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(presentation),
    });
    assert.equal(replay.status, 200);
    assert.equal((await replay.json()).artifact.id, presented.artifact.id);
    assert.equal((await chats.get(chat.id)).messages.length, 1);
  } finally {
    await gateway.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}, false));

test('Streamable HTTP /mcp supports initialize, tools/list, tools/call, scoped tokens, SSE GET, and DELETE termination', () =>
  fixture(async store => {
    const previousKernel = process.env.OPENDESIGN_MCP_KERNEL;
    delete process.env.OPENDESIGN_MCP_KERNEL;
    const editorToken = 'local-editor-fixture';
    const running = await startServer(store, 0, { editor: false, editorToken });
    const port = (running.server.address() as { port: number }).port;
    const origin = `http://127.0.0.1:${port}`;
    const mcpUrl = `${origin}${MCP_HTTP_PATH}`;

    try {
      // Issue read-only and read-write scoped tokens
      const readRes = await fetch(`${origin}${MCP_TOKENS_API}`, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: 'ReadOnly CI', scope: 'read' }),
      });
      assert.equal(readRes.status, 201);
      const readTokenBundle = (await readRes.json()) as any;
      assert.match(readTokenBundle.token, /^om_mcp_/);
      assert.equal(readTokenBundle.summary.scope, 'read');

      const writeRes = await fetch(`${origin}${MCP_TOKENS_API}`, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: 'Cloud Agent', scope: 'write' }),
      });
      assert.equal(writeRes.status, 201);
      const writeTokenBundle = (await writeRes.json()) as any;
      assert.ok(writeTokenBundle.configs.streamableHttpJson.includes('/mcp'));

      // Raw tokens are never stored plaintext on disk
      const storedRaw = await readFile(path.join(store.directory, 'agents/mcp-tokens.json'), 'utf8');
      assert.equal(storedRaw.includes(readTokenBundle.token), false);
      assert.equal(storedRaw.includes(writeTokenBundle.token), false);

      // Initialize Streamable HTTP MCP session (defaults to OpenDesign Kernel v2)
      const initRes = await fetch(mcpUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          Authorization: `Bearer ${readTokenBundle.token}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-11-25',
            capabilities: {},
            clientInfo: { name: 'http-test', version: '1.0.0' },
          },
        }),
      });
      assert.equal(initRes.status, 200);
      const sessionId = initRes.headers.get('mcp-session-id');
      assert.ok(sessionId);
      const initPayload = (await initRes.json()) as any;
      assert.equal(initPayload.result.serverInfo.name, 'opendesign');

      // List tools on session
      const listRes = await fetch(mcpUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Mcp-Session-Id': sessionId,
          Authorization: `Bearer ${readTokenBundle.token}`,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
      });
      assert.equal(listRes.status, 200);
      const listPayload = (await listRes.json()) as any;
      assert.ok(listPayload.result.tools.some((tool: any) => tool.name === 'opendesign_discover'));
      assert.ok(listPayload.result.tools.every((tool: any) => tool.name.startsWith('opendesign_')));

      // Read-only token allows read tool and rejects write tool with -32003
      const readCallRes = await fetch(mcpUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Mcp-Session-Id': sessionId,
          Authorization: `Bearer ${readTokenBundle.token}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: { name: 'opendesign_discover', arguments: { target: 'workspace' } },
        }),
      });
      assert.equal(readCallRes.status, 200);
      const readCallPayload = (await readCallRes.json()) as any;
      assert.ok(readCallPayload.result.structuredContent);

      const forbiddenWriteRes = await fetch(mcpUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Mcp-Session-Id': sessionId,
          Authorization: `Bearer ${readTokenBundle.token}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: {
            name: 'opendesign_project_write',
            arguments: {
              action: 'create',
              studio: 'motion',
              requestId: 'req-mcp-http-forbidden-1',
              projectType: 'natural_language',
              title: 'Blocked Write',
              requirements: 'Blocked write test.',
              namingLanguage: 'en',
            },
          },
        }),
      });
      assert.equal(forbiddenWriteRes.status, 200);
      const forbiddenPayload = (await forbiddenWriteRes.json()) as any;
      assert.equal(forbiddenPayload.error.code, -32003);

      // Write token succeeds for project creation
      const allowedWriteRes = await fetch(mcpUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Mcp-Session-Id': sessionId,
          Authorization: `Bearer ${writeTokenBundle.token}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 5,
          method: 'tools/call',
          params: {
            name: 'opendesign_project_write',
            arguments: {
              action: 'create',
              studio: 'motion',
              requestId: 'req-mcp-http-create-1',
              projectType: 'natural_language',
              title: 'MCP HTTP Project',
              requirements: 'Short kinetic logo reveal.',
              namingLanguage: 'en',
            },
          },
        }),
      });
      assert.equal(allowedWriteRes.status, 200);
      const allowedPayload = (await allowedWriteRes.json()) as any;
      assert.equal(allowedPayload.result.isError ?? false, false);

      // SSE GET stream emits ready event with session ID
      const abort = new AbortController();
      const sseRes = await fetch(mcpUrl, {
        method: 'GET',
        headers: {
          Accept: 'text/event-stream',
          'Mcp-Session-Id': sessionId,
          Authorization: `Bearer ${writeTokenBundle.token}`,
        },
        signal: abort.signal,
      });
      assert.equal(sseRes.status, 200);
      assert.match(String(sseRes.headers.get('content-type')), /text\/event-stream/);
      const reader = sseRes.body!.getReader();
      const firstChunk = new TextDecoder().decode((await reader.read()).value);
      assert.match(firstChunk, /event: ready/);
      abort.abort();

      // Status endpoint reports active session & tokens
      const statusRes = await fetch(`${origin}${MCP_STATUS_API}`);
      assert.equal(statusRes.status, 200);
      const status = (await statusRes.json()) as any;
      assert.equal(status.activeSessions, 1);

      // Untrusted Origin is rejected with 403
      const badOriginRes = await fetch(mcpUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://evil.example.invalid',
          Authorization: `Bearer ${writeTokenBundle.token}`,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 6, method: 'ping' }),
      });
      assert.equal(badOriginRes.status, 403);

      // DELETE terminates session cleanly
      const delRes = await fetch(mcpUrl, {
        method: 'DELETE',
        headers: { 'Mcp-Session-Id': sessionId, Authorization: `Bearer ${writeTokenBundle.token}` },
      });
      assert.equal(delRes.status, 204);

      const postDeleteRes = await fetch(mcpUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Mcp-Session-Id': sessionId,
          Authorization: `Bearer ${writeTokenBundle.token}`,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/list' }),
      });
      assert.equal(postDeleteRes.status, 404);

      // Auth-required cloud enforcement blocks anonymous requests and revoked tokens
      process.env.APP_MCP_REQUIRE_AUTH = '1';
      try {
        const unauthRes = await fetch(mcpUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 8, method: 'tools/list' }),
        });
        assert.equal(unauthRes.status, 401);

        const revokeRes = await fetch(`${origin}${MCP_TOKENS_API}/${readTokenBundle.summary.id}`, {
          method: 'DELETE',
          headers: { Origin: origin, Authorization: `Bearer ${editorToken}` },
        });
        assert.equal(revokeRes.status, 200);

        const revokedCall = await fetch(mcpUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${readTokenBundle.token}`,
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/list' }),
        });
        assert.equal(revokedCall.status, 401);
      } finally {
        delete process.env.APP_MCP_REQUIRE_AUTH;
      }
    } finally {
      if (previousKernel === undefined) delete process.env.OPENDESIGN_MCP_KERNEL;
      else process.env.OPENDESIGN_MCP_KERNEL = previousKernel;
      await running.close();
    }
  }));


for (const legacy of [false, true]) test(`strict MCP 2026-07-28 HTTP clients discover, read and call without a session (${legacy ? 'legacy' : 'v2'})`, () => fixture(async store => {
  const previousKernel = process.env.OPENDESIGN_MCP_KERNEL;
  if (legacy) process.env.OPENDESIGN_MCP_KERNEL = 'legacy';
  else delete process.env.OPENDESIGN_MCP_KERNEL;
  const running = await startServer(store, 0, { editor: false });
  const origin = `http://127.0.0.1:${(running.server.address() as { port: number }).port}`;
  const url = origin + MCP_HTTP_PATH;
  const version = '2026-07-28';
  const capabilities = { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } };
  const tokenResponse = await fetch(origin + MCP_TOKENS_API, {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ label: 'Modern read scope', scope: 'read' }),
  });
  assert.equal(tokenResponse.status, 201);
  const { token } = await tokenResponse.json();

  let id = 0;
  function request(method: string, params: Record<string, unknown> = {}, clientCapabilities = {}, bearerToken = token) {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${bearerToken}`,
      'Mcp-Protocol-Version': version,
      'Mcp-Method': method,
    };
    if (typeof params.name === 'string') headers['Mcp-Name'] = params.name;
    if (typeof params.uri === 'string') headers['Mcp-Name'] = params.uri;
    return fetch(url, {
      method: 'POST', headers,
      body: JSON.stringify({
        jsonrpc: '2.0', id: ++id, method,
        params: { ...params, _meta: {
          [PROTOCOL_VERSION_META_KEY]: version,
          [CLIENT_INFO_META_KEY]: { name: 'OpenGame integration test', version: '1.0.0' },
          [CLIENT_CAPABILITIES_META_KEY]: clientCapabilities,
        } },
      }),
    });
  }

  try {
    const discovery = await request('server/discover');
    assert.equal(discovery.status, 200);
    assert.equal(discovery.headers.get('mcp-session-id'), null);
    assert.ok((await discovery.json()).result.supportedVersions.includes(version));
    const listed = (await (await request('tools/list', {}, capabilities)).json()).result.tools;
    assert.ok(listed.some((tool: { name: string }) => tool.name === (legacy ? 'openmotion_show_template_recommendations' : 'opendesign_show_templates')));
    const plain = (await (await request('tools/list')).json()).result.tools;
    let gameId: string;
    if (legacy) {
      assert.ok(plain.some((tool: { name: string }) => tool.name === 'openmotion_game_get'));
      assert.ok(!plain.some((tool: { name: string }) => tool.name === 'openmotion_game_create'));
      const { token: writeToken } = await mcpHttpFor(store).tokenStore.create('Game author', 'write', url);
      const writeTools = (await (await request('tools/list', {}, {}, writeToken)).json()).result.tools;
      const create = writeTools.find((tool: { name: string }) => tool.name === 'openmotion_game_create');
      assert.ok(create);
      assert.equal(create.inputSchema.type, 'object');
      assert.equal(create.annotations.readOnlyHint, false);
      const remix = { action: 'remix', templateId: 'demo', templatePublicationId: '00000000-0000-4000-8000-000000000001', requestId: 'retry-1' };
      const validate = (value: unknown) => validateInput(create.inputSchema, normalizeToolInput(create.inputSchema, value));
      validate({ prompt: 'New game', multiplayer: false, genre: null });
      validate(remix);
      for (const invalid of [{ ...remix, prompt: 'New game' }, { ...remix, multiplayer: true }, { ...remix, requestId: '' },
        { ...remix, templateId: '../demo' }, { ...remix, templatePublicationId: 'latest' }, { action: 'remix', templateId: 'demo' },
        { ...remix, workspaceId: 'other' }, { ...remix, action: 'copy' }]) assert.throws(() => validate(invalid));
      const remixDenied = await request('tools/call', { name: create.name, arguments: remix });
      assert.equal((await remixDenied.json()).error.code, -32003);
      assert.ok(!plain.some((tool: { name: string }) => tool.name === 'openmotion_show_template_recommendations'));
      const workflow = await request('resources/read', { uri: 'openmotion://workflow/game/start' });
      assert.ok((await workflow.json()).result.contents[0].text.includes('openmotion_game'));
      const createGame = async (args: Record<string, unknown>) => {
        const response = await request('tools/call', { name: create.name, arguments: args }, {}, writeToken);
        assert.equal(response.status, 200);
        return (await response.json()).result;
      };
      const brief = { prompt: 'Preview link integration game', requestId: 'og-first:game.1', genre: null };
      for (const malformed of [{ ...brief, requestId: '' }, { ...brief, requestId: null }, { ...brief, action: '' },
        { ...brief, templateId: null }, { ...brief, templatePublicationId: remix.templatePublicationId }, { requestId: brief.requestId }]) {
        assert.equal((await createGame(malformed)).structuredContent.error.code, 'INVALID_ARGUMENT');
      }
      const created = await createGame(brief);
      assert.notEqual(created.isError, true, JSON.stringify(created.structuredContent));
      const { game } = created.structuredContent;
      assert.equal(game.source, 'mine');
      assert.equal(game.remixOf, null);
      assert.equal((await createGame(brief)).structuredContent.game.id, game.id);
      const conflict = await createGame({ ...brief, prompt: 'A different game' });
      assert.equal(conflict.isError, true);
      assert.match(conflict.structuredContent.error.message, /already used for a different game/);
      assert.equal((await gameProjectsFor(store.directory).gallery(new URLSearchParams({ category: 'mine' }))).total, 1);
      gameId = game.id;
    } else {
      assert.ok(plain.some((tool: { name: string }) => tool.name === 'opendesign_project_read'));
      assert.ok(!plain.some((tool: { name: string }) => tool.name === 'opendesign_show_templates'));
      const workflow = await request('resources/read', { uri: 'opendesign://workflow/game/start' });
      assert.ok((await workflow.json()).result.contents[0].text.includes('opendesign_'));
      const { game } = await gameProjectsFor(store.directory).create({
        prompt: 'Preview link integration game', multiplayer: false, genre: 'casual', style: 'minimal', setting: 'modern',
      });
      gameId = game.id;
    }
    const response = await request('tools/call', legacy
      ? { name: 'openmotion_game_get', arguments: { id: gameId } }
      : { name: 'opendesign_project_read', arguments: { studio: 'game', action: 'get', projectId: gameId } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('mcp-session-id'), null);
    const { result } = await response.json();
    assert.equal(result.resultType, 'complete');
    assert.notEqual(result.isError, true, JSON.stringify(result.structuredContent));
    assert.equal(result.structuredContent.playUrl, `${origin}/api/games/${gameId}/play/index.html`);
    assert.equal((await fetch(result.structuredContent.playUrl)).status, 200);
    const denied = await request('tools/call', legacy
      ? { name: 'openmotion_game_create', arguments: { prompt: 'Read scope must deny this' } }
      : { name: 'opendesign_project_write', arguments: { studio: 'game', action: 'create', prompt: 'Read scope must deny this' } });
    assert.equal((await denied.json()).error.code, -32003);
  } finally {
    if (previousKernel === undefined) delete process.env.OPENDESIGN_MCP_KERNEL;
    else process.env.OPENDESIGN_MCP_KERNEL = previousKernel;
    await running.close();
  }
}));
