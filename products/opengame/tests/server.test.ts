import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './fixtures.ts';
import { transport } from './http.ts';
import { handler, superAgentRuntimeFor } from '../server.ts';
import { mcpHttpFor } from '../gateway/mcp-http.ts';
import { pluginRoot } from '../hyperframes.ts';
import { superAgentConversations, type SuperAgentConversations } from '../gateway/super-agent.ts';
import type { Phase1Service } from '../phase1.ts';
import { Readable, Writable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { starterTemplates, templatePoster, templates } from '../template-library.ts';

test('the local Short Drama Studio serves only its three preview assets', () => fixture(async store => {
  const request = transport(store);
  for (const [file, mime] of [['index.html', 'text/html'], ['opentv.css', 'text/css'], ['features.js', 'text/javascript']]) {
    const response = await request('/short-drama-preview/' + file);
    assert.equal(response.status, 200, file);
    assert.equal(response.headers.get('content-type'), mime + '; charset=utf-8');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    if (file === 'index.html') {
      const html = await response.text();
      assert.match(html, /data-tv-feature-panel="2"/);
      assert.doesNotMatch(html, /<a\s+[^>]*href=/);
    }
  }
  assert.equal((await request('/short-drama-preview/unknown.js')).status, 404);
}));

test('wrapper serves the locally built Motion editor and hides local source/runtime files', () => fixture(async store => {
  const request = transport(store);
  const html = await (await request('/')).text(); assert.match(html, /data-motion-studio/);
  assert.doesNotMatch(html, /<iframe/);
  const script = html.match(/src="(\/editor-assets\/[^\"]+\.js)"/)![1];
  const module = await request(script); assert.equal(module.status, 200);
  assert.match(module.headers.get('content-type')!, /javascript/);
  for (const url of ['/workspace.ts', '/.motion-data/project/index.html', '/node_modules/hyperframes/package.json', '/web/render.ts', '/studio/src/main.tsx', '/web/app.ts']) assert.equal((await request(url)).status, 404);
  assert.equal((await request('/web/design-system/fonts.css')).status, 200);
  assert.equal((await request('/design-system')).status, 200);
  const png = (await readdir(new URL('../studio/build/editor-assets/', import.meta.url))).find(file => file.endsWith('.png'))!;
  assert(png, 'The bundle contains the Kimi brand fallback');
  const image = await request('/editor-assets/' + png);
  assert.equal(image.status, 200); assert.equal(image.headers.get('content-type'), 'image/png');
  const decoder = (await readdir(new URL('../studio/build/editor-assets/', import.meta.url))).find(file => /^draco_decoder-.*\.wasm$/.test(file));
  assert.ok(decoder, 'The model preview includes its Draco decoder');
  const wasm = await request('/editor-assets/' + decoder);
  assert.equal(wasm.status, 200); assert.equal(wasm.headers.get('content-type'), 'application/wasm');
  assert.equal((await request('/api/studio')).status, 503);
}));
test('local Studio serves built Motion starter media and preview clips', () => fixture(async store => {
  const request = transport(store);
  const types = new Map([['jpg', 'image/jpeg'], ['webp', 'image/webp'], ['mp4', 'video/mp4']]);
  const files = await readdir(new URL('../studio/public/motion-starters/', import.meta.url));
  assert.ok(files.length);
  const [hover] = await readdir(new URL('../studio/public/motion-hover/', import.meta.url));
  assert.ok(hover);
  for (const url of [...files.map(name => '/motion-starters/' + name), '/motion-hover/' + hover]) {
    const response = await request(url);
    assert.equal(response.status, 200, url);
    assert.equal(response.headers.get('content-type'), types.get(url.split('.').pop()!), url);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), await readFile(new URL('../studio/public' + url, import.meta.url)), url);
  }
  for (const url of ['/motion-starters/missing.jpg', '/motion-starters/app.js', '/motion-hover/missing.mp4']) {
    assert.equal((await request(url)).status, 404, url);
  }
}));

test('local template posters resolve both the original and Motion starter catalogs', () => fixture(async store => {
  const request = transport(store);
  assert.ok(starterTemplates.length);
  for (const { id, poster } of [...templates, ...starterTemplates]) {
    const response = await request(poster);
    assert.equal(response.status, 200, poster);
    assert.equal(response.headers.get('content-type'), 'image/jpeg');
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), await readFile(new URL('../template-library/' + id + '/poster.jpg', import.meta.url)), poster);
  }
  assert.equal((await request(templatePoster('starter-missing'))).status, 404);
}));

test('HTTP source writes use the same revision contract and reject stale saves', () => fixture(async store => {
  const request = transport(store), initial = await store.get();
  const payload = JSON.stringify({ expectedRevision: initial.revision, files: [{ path: 'notes.md', content: 'HTTP edit' }] });
  const init = { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: payload };
  assert.equal((await request('/api/project', init)).status, 200);
  assert.equal((await request('/api/project', init)).status, 409);
  assert.equal((await store.readFile('notes.md')).content, 'HTTP edit');
  const health = await (await request('/api/health')).json();
  assert.equal(health.protocol, 2); assert.equal(health.engine, 'hyperframes'); assert.equal(health.dataDirectory, store.directory); assert.equal(health.ready, false);
}));
test('settings and MCP bookmarks load independently of an unavailable native project', () => fixture(async store => {
  let attempts = 0;
  const request = transport(store, { ensureStudio: async () => { attempts++; throw new Error('Native project unavailable'); } });
  for (const route of ['/?page=mcp&host=claude&project=project', '/?page=settings&section=appearance&session=project']) {
    const response = await request(route);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /data-motion-studio/);
  }
  assert.equal(attempts, 0);
  assert.equal((await request('/?project=project')).status, 400);
  assert.equal(attempts, 1);
}));
test('cross-origin pages cannot trigger read routes that start server-side work', () => fixture(async store => {
  const request = transport(store);
  for (const site of ['cross-site', 'same-site', 'unrecognized']) {
    for (const method of ['GET', 'HEAD']) {
      for (const route of ['/motion-api/settings/account?refresh=true', '/motion-api/models?refresh=true', '/motion-api/models/capabilities?refresh=true',
        '/motion-api/project/status', '/motion-api/brand-kits/catalog/example/cover', '/api/project/status', '/design-api/project/status']) {
        assert.equal((await request(route, { method, headers: { 'sec-fetch-site': site } })).status, 403, `${site} ${method} ${route}`);
      }
    }
  }
  // Same-origin readers, direct navigation and non-browser clients keep working.
  assert.notEqual((await request('/motion-api/project/status')).status, 403);
  for (const site of ['same-origin', 'none']) {
    assert.notEqual((await request('/motion-api/settings/account', { headers: { 'sec-fetch-site': site } })).status, 403);
  }
}));
test('wrapper rejects cross-origin mutations and DNS rebinding hosts', () => fixture(async store => {
  for (const headers of [ { host: 'localhost:4173', origin: 'https://remote.example' }, { host: 'evil.example', origin: 'http://evil.example' } ]) {
    let status = 200;
    const res = Object.assign(new Writable({ write(_chunk, _encoding, done) { done(); } }), { setHeader() {}, writeHead(value: number) { status = value; } });
    const req = Object.assign(Readable.from([]), { url: '/api/project', method: 'PUT', headers });
    await handler(req as unknown as IncomingMessage, res as unknown as ServerResponse, store); assert.equal(status, 403);
  }
}));

test('the listening address is loopback or a wildcard, never a specific interface', async () => {
  const { bindHost } = await import('../server.ts');
  assert.equal(bindHost({}), '127.0.0.1');
  assert.equal(bindHost({ APP_BIND_HOST: '  ' }), '127.0.0.1');
  assert.equal(bindHost({ APP_BIND_HOST: '127.0.0.1' }), '127.0.0.1');
  assert.equal(bindHost({ APP_BIND_HOST: '0.0.0.0' }), '0.0.0.0');
  assert.equal(bindHost({ APP_BIND_HOST: '::' }), '::');
  // The readiness probe and returned URLs use 127.0.0.1, so these would start a server nothing can reach.
  for (const value of ['192.168.1.20', '::1', 'example.com']) {
    assert.throws(() => bindHost({ APP_BIND_HOST: value }), /APP_BIND_HOST/);
  }
});

test('container connection instructions launch Docker on the host, preserving the workspace inside', () => fixture(async store => {
  const previous = process.env.APP_CONTAINER_NAME;
  process.env.APP_CONTAINER_NAME = 'openmotion';
  try {
    const request = transport(store);
    const info = await (await request('/api/integration')).json();
    assert.equal(info.transport.command, 'docker');
    assert.equal(info.transport.cwd, undefined);
    assert.deepEqual(info.transport.env, {});
    assert.deepEqual(info.transport.args.slice(0, 3), ['exec', '-i', '--workdir']);
    assert.ok(info.transport.args.includes('APP_DATA_DIR=' + store.directory));
    assert.ok(info.transport.args.includes('openmotion'));
    for (const host of ['codex', 'claude', 'deepseek', 'mcp']) {
      const config = await (await request('/connect/config?host=' + host)).text();
      assert.match(config, /docker/);
      const guide = await (await request('/connect/guide?host=' + host)).text();
      assert.match(guide, /container paths/);
    }
  } finally {
    if (previous === undefined) delete process.env.APP_CONTAINER_NAME;
    else process.env.APP_CONTAINER_NAME = previous;
  }
}));

test('/api/integration, /connect/guide, and /mcp consistently serve Kernel v2 by default and legacy when OPENDESIGN_MCP_KERNEL=legacy', () => fixture(async store => {
  const previousKernel = process.env.OPENDESIGN_MCP_KERNEL;
  const previousAutomation = process.env.OPENDESIGN_ENABLE_AUTOMATION;
  const request = transport(store);
  const { token } = await mcpHttpFor(store).tokenStore.create('Integration administrator', 'admin', 'http://localhost:4173/mcp');
  const mcpRpc = async (body: Record<string, unknown>, sessionId?: string, authenticated = true) => {
    const response = await request('/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {}),
        ...(authenticated ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, 200);
    return {
      payload: await response.json(),
      sessionId: response.headers.get('mcp-session-id') ?? sessionId,
    };
  };
  try {
    delete process.env.OPENDESIGN_MCP_KERNEL;
    delete process.env.OPENDESIGN_ENABLE_AUTOMATION;
    const v2 = await (await request('/api/integration')).json();
    assert.equal(v2.name, 'OpenDesign');
    assert.equal(v2.kernelMode, 'v2');
    assert.equal(v2.mcpProfile, 'opendesign');
    assert.equal(v2.transport.env.OPENDESIGN_MCP_KERNEL, 'v2');
    assert.equal(v2.transport.env.OPENDESIGN_ENABLE_AUTOMATION, undefined);
    assert.equal(v2.tools.length, 15);
    assert.ok(v2.tools.every((tool: any) => tool.name.startsWith('opendesign_')));

    const v2Init = await mcpRpc({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'server-test', version: '1.0.0' } },
    });
    assert.equal(v2Init.payload.result.serverInfo.name, 'opendesign');
    const v2List = await mcpRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, v2Init.sessionId);
    assert.deepEqual(
      v2List.payload.result.tools.map((tool: any) => tool.name),
      v2.tools.map((tool: any) => tool.name),
    );

    const v2CodexGuide = await (await request('/connect/guide?host=codex')).text();
    assert.match(v2CodexGuide, /再调用 opendesign_discover\(target="workspace"\)/);
    assert.doesNotMatch(v2CodexGuide, /再调用 openmotion_get_project/);
    const v2DeepseekGuide = await (await request('/connect/guide?host=deepseek')).text();
    assert.match(v2DeepseekGuide, /mcp__openmotion__opendesign_discover/);
    assert.doesNotMatch(v2DeepseekGuide, /mcp__openmotion__openmotion_get_project/);

    // Enabling OPENDESIGN_ENABLE_AUTOMATION exposes opendesign_automation consistently across
    // /api/integration tools, stdio transport.env, and HTTP /mcp tools/list.
    process.env.OPENDESIGN_ENABLE_AUTOMATION = '1';
    const v2Auto = await (await request('/api/integration')).json();
    assert.equal(v2Auto.transport.env.OPENDESIGN_ENABLE_AUTOMATION, '1');
    assert.ok(v2Auto.tools.some((tool: any) => tool.name === 'opendesign_automation'));
    const v2AutoList = await mcpRpc({ jsonrpc: '2.0', id: 3, method: 'tools/list' }, v2Init.sessionId);
    assert.deepEqual(
      v2AutoList.payload.result.tools.map((tool: any) => tool.name),
      v2Auto.tools.map((tool: any) => tool.name),
    );
    const localList = await mcpRpc({ jsonrpc: '2.0', id: 6, method: 'tools/list' }, undefined, false);
    assert.deepEqual(localList.payload.result.tools.map((tool: any) => tool.name), [
      'opendesign_discover',
      'opendesign_catalog',
      'opendesign_project_read',
      'opendesign_file_read',
      'opendesign_asset_read',
      'opendesign_verify',
      'opendesign_studio_action',
      'opendesign_job_read',
      'opendesign_publish',
      'opendesign_present',
    ]);
    delete process.env.OPENDESIGN_ENABLE_AUTOMATION;

    process.env.OPENDESIGN_MCP_KERNEL = 'legacy';
    const legacy = await (await request('/api/integration')).json();
    assert.equal(legacy.name, 'OpenMotion');
    assert.equal(legacy.kernelMode, 'legacy');
    assert.equal(legacy.mcpProfile, 'phase1');
    assert.equal(legacy.transport.env.OPENDESIGN_MCP_KERNEL, 'legacy');
    assert.ok(legacy.tools.some((tool: any) => tool.name === 'openmotion_get_project'));
    assert.ok(!legacy.tools.some((tool: any) => tool.name === 'opendesign_discover'));

    const legacyInit = await mcpRpc({
      jsonrpc: '2.0',
      id: 4,
      method: 'initialize',
      params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'server-test', version: '1.0.0' } },
    });
    assert.equal(legacyInit.payload.result.serverInfo.name, 'openmotion');
    const legacyList = await mcpRpc({ jsonrpc: '2.0', id: 5, method: 'tools/list' }, legacyInit.sessionId);
    assert.deepEqual(
      legacyList.payload.result.tools.map((tool: any) => tool.name),
      legacy.tools.map((tool: any) => tool.name),
    );

    const legacyCodexGuide = await (await request('/connect/guide?host=codex')).text();
    assert.match(legacyCodexGuide, /再调用 openmotion_get_project/);
    assert.doesNotMatch(legacyCodexGuide, /再调用 opendesign_discover/);
    const legacyDeepseekGuide = await (await request('/connect/guide?host=deepseek')).text();
    assert.match(legacyDeepseekGuide, /mcp__openmotion__openmotion_get_project/);
    assert.doesNotMatch(legacyDeepseekGuide, /mcp__openmotion__opendesign_discover/);
  } finally {
    if (previousKernel === undefined) delete process.env.OPENDESIGN_MCP_KERNEL;
    else process.env.OPENDESIGN_MCP_KERNEL = previousKernel;
    if (previousAutomation === undefined) delete process.env.OPENDESIGN_ENABLE_AUTOMATION;
    else process.env.OPENDESIGN_ENABLE_AUTOMATION = previousAutomation;
  }
}));

test('SPA route allowlist serves Studio HTML while reserved backend and unknown paths never fall back', () => fixture(async store => {
  let ensureCalls = 0;
  const request = transport(store, {
    ensureStudio: async () => { ensureCalls++; throw new Error('Native project unavailable'); },
  });
  for (const route of ['/explore', '/cinema', '/cinema/text-to-video', '/design/prototype', '/design/projects/d-1', '/sound', '/audio/sfx', '/create/text-to-image', '/studios/3d', '/studios/game?game=done', '/settings/providers?project=project', '/mcp-setup?project=project', '/brand-kit/mine', '/model-hub/gemini-4', '/models/veo-3', '/skills/manim', '/scenarios', '/scenarios/black-friday', '/assets', '/assets/a-1']) {
    const response = await request(route);
    assert.equal(response.status, 200, `expected 200 for SPA route ${route}`);
    assert.match(await response.text(), /data-motion-studio/);
  }
  // Standalone SPA routes must not trigger native Studio startup even when ?project is attached.
  assert.equal(ensureCalls, 0);

  // A GET without a session opens the long-lived MCP event stream. An unknown session returns a finite protocol response.
  const unknownSession = await request('/mcp', { headers: { 'Mcp-Session-Id': 'missing-session' } });
  assert.equal(unknownSession.status, 404);
  assert.match(unknownSession.headers.get('content-type')!, /application\/json/);
  assert.deepEqual(await unknownSession.json(), { error: 'MCP session not found' });
  for (const route of ['/mcp/stream', '/unknown-page', '/workspace.ts']) {
    const response = await request(route);
    assert.equal(response.status, 404, `expected 404 for ${route}`);
  }
  const missingAsset = await request('/editor-assets/missing.js');
  assert.equal(missingAsset.status, 503);
  assert.doesNotMatch(await missingAsset.text(), /data-motion-studio/);
  assert.equal((await request('/api/unknown')).status, 503);

  // Explicit editor path triggers native Studio pre-launch.
  assert.equal((await request('/editor/project')).status, 400);
  assert.equal(ensureCalls, 1);
}));
test('download headers sanitise the plain name and keep the exact name encoded', async () => {
  const { attachmentDisposition, encodedFilename, plainFilename } = await import('../shared/http-header.ts');
  assert.equal(attachmentDisposition('clip.mp4'), 'attachment; filename="clip.mp4"; filename*=UTF-8\'\'clip.mp4');
  // A quote or backslash must not survive into the header value; CRLF never reaches Node.
  const hostile = attachmentDisposition('a"b\\c.mp4');
  assert.ok(!hostile.includes('"a"b'), hostile);
  assert.match(hostile, /filename="a_b_c\.mp4"/);
  // Non-ASCII collapses in the plain parameter but survives percent-encoded.
  const unicode = attachmentDisposition('\u89c6\u9891.mp4');
  assert.match(unicode, /filename="_+\.mp4"/);
  assert.match(unicode, /filename\*=UTF-8''%E8%A7%86%E9%A2%91\.mp4/);
  // RFC 5987 attr-char excludes these delimiters, so they must be percent-encoded.
  for (const character of ["'", '(', ')', '*']) {
    assert.equal(encodedFilename(character), '%' + character.charCodeAt(0).toString(16).toUpperCase());
  }
  // `!` is an allowed attr-char, but the shared encoder escapes the whole delimiter set
  // so one rule covers every caller; percent-encoding an allowed character stays valid.
  assert.equal(encodedFilename('!'), '%21');
  // An explicit plain-name override is sanitised too, so a caller cannot bypass the rule.
  const overridden = attachmentDisposition('real"name.mp4', 'generic"name.mp4');
  assert.match(overridden, /filename="generic_name\.mp4"/);
  assert.match(overridden, /filename\*=UTF-8''real%22name\.mp4/);
  assert.equal(plainFilename('a"b\\c'), 'a_b_c');
});

/** Records the phase-1 dispatches a test observes; guarded writes must never appear here. */
function stubPhase1(dispatched: Array<{ name: string; args: Record<string, unknown> }>) {
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    dispatched.push({ name, args });
    return { ok: true, tool: name, projectId: args.projectId };
  };
  return { call, callKernel: call } as unknown as Phase1Service;
}

/**
 * Holds a local Super Agent turn open on one Motion project so the soft lock has something to observe.
 * The held turn never touches phase-1 itself; it only keeps `findActiveMotionProjectTurn` live.
 */
async function holdMotionTurn(service: SuperAgentConversations, projectId: string, projectTitle: string) {
  let started!: () => void;
  const turnStarted = new Promise<void>(resolve => { started = resolve; });
  service.options.resolveAgent = async () => '/fake/claude';
  service.options.runClaude = async ({ signal }) => {
    started();
    await new Promise<void>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('Agent conversation stopped')), { once: true });
    });
  };
  const chat = await service.create({
    engine: 'claude',
    initialArtifact: { kind: 'motion-project', projectId, title: projectTitle },
  });
  await service.start(
    chat.id,
    { requestId: 'req-local-soft-lock-hold', text: 'Keep editing this Motion project' },
    { origin: 'http://127.0.0.1:4173', phase1: () => ({} as Phase1Service) },
  );
  await turnStarted;
  return chat;
}

test('OPEND-6424: local /motion-api/phase1/call obeys the Super Agent soft lock', async () => {
  await fixture(async store => {
    const projectId = store.projectId;
    const before = await store.get();
    const dispatched: Array<{ name: string; args: Record<string, unknown> }> = [];
    const context = { runtimeRoot: pluginRoot, phase1: stubPhase1(dispatched) };
    const request = transport(store, context);
    const phase1Call = (name: string, args: Record<string, unknown> = {}) => request('/motion-api/phase1/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, arguments: args }),
    });
    const service = superAgentConversations(store);
    try {
      const chat = await holdMotionTurn(service, projectId, 'Soft Lock Motion');
      assert.deepEqual(service.findActiveMotionProjectTurn(projectId), { chatId: chat.id, state: 'running' });

      // Project-writing tools are rejected with the shared 409 envelope before any dispatch, including
      // the legacy `motion_*` aliases an older Studio bundle can still send.
      const blockedWrites: Array<[string, Record<string, unknown>, string]> = [
        ['openmotion_assets_use', { action: 'import_to_project', assetId: 'asset-1', versionId: 'ver-1' }, 'assets import'],
        ['openmotion_assets_use', { action: 'install_component', name: 'hero-title' }, 'assets install'],
        ['motion_assets_use', { action: 'import_to_project', assetId: 'asset-1', versionId: 'ver-1' }, 'legacy assets import'],
        ['openmotion_assets', { action: 'install_component', name: 'hero-title' }, 'compat assets install'],
        ['openmotion_manage_project', { action: 'trash' }, 'manage trash'],
        ['motion_manage_project', { action: 'delete' }, 'legacy manage delete'],
        ['openmotion_manage_project', { action: 'rename', title: 'Window B' }, 'manage rename'],
        ['motion_edit_project', { instruction: 'stale window' }, 'legacy edit'],
        ['openmotion_restore_version', { versionId: 'ver-1' }, 'restore version'],
        ['openmotion_import_assets', { items: [] }, 'import assets'],
      ];
      for (const [name, args, label] of blockedWrites) {
        const blocked = await phase1Call(name, { ...args, projectId, requestId: 'req-window-b' });
        assert.equal(blocked.status, 409, label);
        const body = await blocked.json();
        assert.equal(body.code, 'PROJECT_AGENT_ACTIVE', label);
        assert.equal(body.applied, false, label);
        assert.equal(
          body.error,
          name.endsWith('manage_project') && args.action === 'rename'
            ? 'Super Agent is updating this project. Wait for the run to finish before renaming.'
            : 'Super Agent is updating this project. Wait for the run to finish before editing.',
          label,
        );
        // The local Studio bundle reads the top level; the cloud bridge nests the same turn under `details`.
        assert.deepEqual(body.activeAgentTurn, { chatId: chat.id, state: 'running' }, label);
        assert.deepEqual(body.details.activeAgentTurn, { chatId: chat.id, state: 'running' }, label);
      }
      // Native caption commands also commit project files, using the nested transcript project ID.
      for (const command of ['captions', 'caption_add', 'caption_update', 'caption_toggle']) {
        const response = await phase1Call('motion_assets_use', {
          action: 'transcript', transcript: { command, projectId, compositionPath: 'index.html' },
        });
        assert.equal(response.status, 409, command);
        assert.equal((await response.json()).code, 'PROJECT_AGENT_ACTIVE', command);
      }
      assert.equal(dispatched.length, 0, 'blocked writes must never reach the phase-1 dispatcher');
      assert.deepEqual(await store.get(), before, 'blocked writes must not mutate the project');

      // A write naming another project stays allowed while this turn holds a different one.
      const unrelated = await phase1Call('openmotion_manage_project', {
        action: 'trash',
        projectId: crypto.randomUUID(),
        requestId: 'req-other-project',
      });
      assert.equal(unrelated.status, 200);
      dispatched.length = 0;

      // Read-only tools on the locked project keep working while the Agent holds the turn.
      for (const [name, args, label] of [
        ['openmotion_assets_use', { action: 'list' }, 'assets list'],
        ['openmotion_manage_project', { action: 'info', projectId }, 'manage info'],
        ['openmotion_get_project', { projectId }, 'get project'],
      ] as Array<[string, Record<string, unknown>, string]>) {
        const allowed = await phase1Call(name, args);
        assert.equal(allowed.status, 200, label);
      }
      assert.deepEqual(dispatched.map(entry => entry.name), [
        'openmotion_assets_use',
        'openmotion_manage_project',
        'openmotion_get_project',
      ]);
      dispatched.length = 0;

      // The local server's own project routes expose the same envelope while the turn is live.
      const blockedRename = await request(`/motion-api/projects/${projectId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Window B' }),
      });
      assert.equal(blockedRename.status, 409);
      const renameBody = await blockedRename.json();
      assert.equal(renameBody.code, 'PROJECT_AGENT_ACTIVE');
      assert.deepEqual(renameBody.details.activeAgentTurn, { chatId: chat.id, state: 'running' });
      const blockedSave = await request('/motion-api/project', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expectedRevision: before.revision, files: [{ path: 'notes.md', content: 'stale' }] }),
      });
      assert.equal(blockedSave.status, 409);
      assert.deepEqual((await blockedSave.json()).details.activeAgentTurn, { chatId: chat.id, state: 'running' });

      // The Agent's own runtime path is in-process (`superAgentRuntimeFor(...).phase1()`), so it never
      // crosses this bridge and keeps writing while it holds the turn.
      const agentPhase1 = superAgentRuntimeFor(store, context, 'http://127.0.0.1:4173').phase1();
      const agentWrite = await agentPhase1.call('openmotion_edit_project', { projectId, requestId: 'req-agent' }) as { ok?: boolean };
      assert.equal(agentWrite.ok, true);
      assert.equal(dispatched.at(-1)?.name, 'openmotion_edit_project');
      dispatched.length = 0;

      // Once the turn ends the same browser write reaches the dispatcher again.
      await service.stop(chat.id, 'Test finished', 'cancelled');
      assert.equal(service.findActiveMotionProjectTurn(projectId), null);
      const unlocked = await phase1Call('openmotion_manage_project', { action: 'trash', projectId, requestId: 'req-window-b' });
      assert.equal(unlocked.status, 200);
      assert.deepEqual(dispatched.map(entry => entry.name), ['openmotion_manage_project']);
    } finally {
      await service.close();
    }
  });
});
