import { validateInput } from '../../shared/phase1-tools.ts';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Hono } from 'hono';
import { createAuthMiddleware, createPat, type AuthEnv } from '../../src/auth/index.ts';
import { signPilotTurnToken } from '../../src/auth/pilot-turn-token.ts';
import { PAT_SCOPES, type AuthContext } from '../../src/contracts/auth.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import { PILOT_TURN_ACCESS_LOST_MESSAGE } from '../../src/auth/middleware.ts';
import { McpToolDispatcher } from '../../src/mcp/index.ts';
import { pilotTurnTools } from '../../src/mcp/pilot-turn-tools.ts';
import { evaluateKernelGates } from '../../shared/opendesign-kernel-tools.ts';
import { KERNEL_GATE_LIMITS } from '../../shared/registries/types.ts';
import { amrWorkspace, callTool, GAME_ID, makeConfig, project, rpc, SECRET, seedGrant, setup } from './mcp-pilot-turn.fixture.ts';

const KERNEL_NAMES = [
  'opendesign_catalog',
  'opendesign_project_read',
  'opendesign_file_read',
  'opendesign_asset_read',
  'opendesign_verify',
  'opendesign_project_write',
  'opendesign_file_write',
  'opendesign_asset_write',
  'opendesign_studio_action',
  'opendesign_publish',
  'opendesign_present',
];
const RETIRED_MOTION_NAMES = [
  'openmotion_get_skill', 'openmotion_get_template', 'openmotion_create_project', 'openmotion_edit_project',
  'openmotion_get_project', 'openmotion_open_preview', 'openmotion_export_request',
];

async function listToolNames(app: Hono<AuthEnv>, token: string): Promise<string[]> {
  const res = await rpc(
    app,
    { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
    { Authorization: `Bearer ${token}` },
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as { result: { tools: Array<{ name: string }> } };
  return body.result.tools.map(tool => tool.name);
}

it('exposes built-in prop search and checks workspace role and scopes before a public MCP import', async () => {
  const imports: string[] = [];
  const dispatcher = new McpToolDispatcher(makeConfig(), { importGameProp: async (auth, gameId, catalogId, palette) => {
    imports.push(auth.userId);
    return { gameId, catalogId, palette, revision: 'r2' };
  } });
  const auth: AuthContext = { workspaceId: 'test', userId: 'owner', role: 'editor', authMode: 'oidc', authMethod: 'pat',
    scopes: ['mcp:tools', 'assets:read', 'assets:write', 'projects:write'] };
  const call = (args: Record<string, unknown>, patch: Partial<AuthContext> = {}) =>
    dispatcher.dispatch('openmotion_assets_use', args, { auth: { ...auth, ...patch }, supportsMcpAppsUi: false });
  const search = await call({ action: 'search_game_props', query: 'drift' }, { scopes: ['assets:read', 'mcp:tools'] });
  assert.equal(search.isError, undefined);
  const catalogId = 'opengame-kits:vehicles/drift_coupe';
  assert.match(JSON.stringify(search.structuredContent), /opengame-kits:vehicles\/drift_coupe/);
  const args = { action: 'import_game_prop', gameId: GAME_ID, catalogId, palette: 'ember' };
  for (const patch of [{ role: 'viewer' }, { effectiveWriteAccess: 'read_only' },
    { scopes: ['mcp:tools', 'assets:write'] }, { scopes: ['mcp:tools', 'projects:write'] }] as Partial<AuthContext>[]) {
    assert.equal((await call(args, patch)).isError, true);
  }
  assert.deepEqual(imports, []);
  const imported = await call(args);
  assert.deepEqual(imported.structuredContent, { gameId: GAME_ID, catalogId, palette: 'ember', revision: 'r2' });
  assert.deepEqual(imports, ['owner']);
});

describe('Pilot turn tokens on cloud /mcp (OPEND-6188)', () => {
  it('rejects a bad or expired token with 401', async () => {
    const { app, claims } = setup();
    const forged = signPilotTurnToken(claims, '1'.repeat(32), { ttlSec: 3600 });
    const expired = signPilotTurnToken(claims, SECRET, { ttlSec: 60, nowMs: Date.now() - 3_600_000 });
    for (const token of [forged, expired, 'og_ptt_garbage']) {
      const res = await rpc(app, { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }, { Authorization: `Bearer ${token}` });
      assert.equal(res.status, 401);
      assert.match(res.headers.get('www-authenticate') ?? '', /invalid_token/);
    }
  });

  it('rejects a valid token with 401 when the cloud bridge is not configured', async () => {
    const { app, token } = setup({ withBridge: false });
    const res = await rpc(app, { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }, { Authorization: `Bearer ${token}` });
    assert.equal(res.status, 401);
  });

  it('rejects a valid token with 401 when its turn grant was revoked', async () => {
    const { app, claims, store, token } = setup();
    await store.revokePilotTurnGrant(claims.turnId);
    const res = await rpc(app, { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }, { Authorization: `Bearer ${token}` });
    assert.equal(res.status, 401);
    assert.match(res.headers.get('www-authenticate') ?? '', /invalid_token/);
  });

  it('rejects a valid token with 401 when the user is no longer a workspace member', async () => {
    const { app, claims, store } = setup();
    const stranger = { ...claims, userId: 'someone-else', turnId: 'turn-2' };
    seedGrant(store, stranger);
    const token = signPilotTurnToken(stranger, SECRET, { ttlSec: 3600 });
    const res = await rpc(app, { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }, { Authorization: `Bearer ${token}` });
    assert.equal(res.status, 401);
  });

  it('rejects a valid token with 403 pilot_turn_ended once the turn is no longer running', async () => {
    const { app, token, activeChecks, claims } = setup({ active: false });
    const res = await rpc(app, { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }, { Authorization: `Bearer ${token}` });
    assert.equal(res.status, 403);
    const body = (await res.json()) as { errorCode: string };
    assert.equal(body.errorCode, 'pilot_turn_ended');
    assert.deepEqual(activeChecks, [claims]);
  });

  it('answers 503 while the bridge shuts down, without ending the turn or touching its grant (OPEND-6432)', async () => {
    const { app, token, store, claims } = setup({ activeError: new CloudError('SERVICE_UNAVAILABLE', 'The server is shutting down') });
    const res = await rpc(app, { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }, { Authorization: `Bearer ${token}` });
    assert.equal(res.status, 503);
    const body = (await res.json()) as { code: string };
    assert.equal(body.code, 'SERVICE_UNAVAILABLE');
    assert.equal(store.pilotTurnGrants.get(claims.turnId)?.revokedAt, null);
  });

  it('rejects a valid token on API routes other than /mcp', async () => {
    const { auth, token } = setup();
    const api = new Hono<AuthEnv>();
    api.get('/motion-api/projects', createAuthMiddleware(auth), c => c.json({ ok: true }));
    const res = await api.request('https://motion.example.test/motion-api/projects', {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(res.status, 401);
  });

  it('keeps the Pilot turn contract pure Kernel v2 (opendesign_*) and within byte budgets, separate from PAT tools', async () => {
    const { app, token, store, tenant, bridgeCalls } = setup();
    const pilotNames = await listToolNames(app, token);
    assert.deepEqual([...pilotNames].sort(), [...KERNEL_NAMES].sort());
    assert.equal(pilotNames.some(name => name.startsWith('openmotion_')), false);

    const gates = evaluateKernelGates(pilotTurnTools());
    assert.equal(gates.ok, true, JSON.stringify(gates.violations));
    assert.ok(gates.maxSingleToolBytes <= KERNEL_GATE_LIMITS.maxSingleToolBytes);
    assert.ok(gates.totalPayloadBytes <= KERNEL_GATE_LIMITS.maxTotalPayloadBytes);

    const pat = await createPat(
      store,
      {
        workspaceId: tenant.workspace.id,
        userId: tenant.user.id,
        role: 'owner',
        scopes: [...PAT_SCOPES],
        authMode: 'oidc',
        authMethod: 'session_cookie',
      },
      { name: 'PAT' },
    );
    const patNames = await listToolNames(app, pat.token);
    assert.deepEqual(patNames.toSorted(), [
      'opendesign_project_read', 'opendesign_project_write', 'opendesign_file_read', 'opendesign_file_write',
      'opendesign_present', 'opendesign_studio_action', 'opendesign_verify',
      'openmotion_media_use', 'openmotion_assets_use', 'opendesign_catalog', 'get_balance_and_plans', 'create_topup_checkout',
    ].sort());

    const patCall = await callTool(app, pat.token, 'opendesign_catalog', { kind: 'templates', action: 'list' });
    assert.equal(patCall.result.isError, true);
    // PATs can discover the social catalog, but cannot use the unrestricted Pilot query.
    assert.equal(patCall.result.structuredContent.error?.status, 400);
    const pilotOnly = await callTool(app, pat.token, 'opendesign_asset_read', {});
    assert.equal(pilotOnly.result.structuredContent.error?.status, 404);
    assert.equal(bridgeCalls.length, 0);
  });

  it('rejects all 7 retired legacy Motion tools and Pilot-owned media/job/automation tools with 404', async () => {
    const { app, token, bridgeCalls } = setup();
    for (const name of [
      ...RETIRED_MOTION_NAMES,
      'openmotion_media_use',
      'openmotion_assets_use',
      'openmotion_assets',
      'openmotion_list_skills',
      'openmotion_list_templates',
      'openmotion_import_assets',
      'openmotion_game_write_files',
      'openmotion_game_get',
      'opendesign_discover',
      'opendesign_capability_run',
      'opendesign_job_read',
      'opendesign_job_write',
      'opendesign_image_search',
      'opendesign_image_import',
      'opendesign_web_search',
      'opendesign_automation',
    ]) {
      const body = await callTool(app, token, name, {});
      assert.equal(body.result.isError, true, name);
      assert.equal(body.result.structuredContent.error?.status, 404, name);
    }
    assert.equal(bridgeCalls.length, 0);
  });

  it('finds community game templates by localized title and reads their briefs on Pilot turns', async () => {
    const { app, token } = setup();
    for (const scope of [{ studio: 'game' }, {}]) {
      const search = await callTool(app, token, 'opendesign_catalog', {
        ...scope, kind: 'templates', action: 'search', query: '小王子', limit: 1,
      }, null);
      assert.equal(search.result.isError, undefined);
      const result = search.result.structuredContent;
      const page = (scope.studio ? result : result.game) as { templates: Array<{ id: string }> };
      assert.equal(page.templates[0]?.id, 'community-little-prince');

      const detail = await callTool(app, token, 'opendesign_catalog', {
        ...scope, kind: 'templates', action: 'get', id: page.templates[0].id,
      }, null);
      assert.equal(detail.result.isError, undefined);
      assert.equal(detail.result.structuredContent.studio, 'game');
      const card = detail.result.structuredContent.template as { source: string; remixBrief?: unknown };
      assert.equal(card.source, 'community');
      assert.ok(card.remixBrief);

      const original = await callTool(app, token, 'opendesign_catalog', {
        ...scope, kind: 'templates', action: 'get', id: page.templates[0].id, referencePath: ' Original ',
      }, null);
      assert.equal(original.result.isError, undefined);
      const evidence = original.result.structuredContent.template as Record<string, unknown>;
      assert.equal(evidence.id, page.templates[0].id);
      assert.doesNotMatch(JSON.stringify(evidence), /remixBrief|M open the star map|one small kindness/);
      assert.match(JSON.stringify(evidence.historicalSourceNotes), /gameplay not reached/i);

      for (const invalidPath of ['orignal', ' ']) {
        const invalid = await callTool(app, token, 'opendesign_catalog', {
          ...scope, kind: 'templates', action: 'get', id: page.templates[0].id, referencePath: invalidPath,
        }, null);
        assert.equal(invalid.result.isError, true);
        assert.doesNotMatch(JSON.stringify(invalid.result), /M open the star map/);
      }
    }
  });

  it('routes Motion catalog, project, file, work_round, verify and export calls through opendesign_* Kernel v2', async () => {
    const { app, token, bridgeCalls, motionCalls } = setup();
    const motionProjectId = '00000000-0000-4000-8000-000000000001';
    const revision = 'a'.repeat(64);

    const skill = await callTool(app, token, 'opendesign_catalog', {
      studio: 'motion', kind: 'skills', action: 'get', id: 'brand-promo',
    }, null);
    assert.equal(skill.result.isError, undefined, JSON.stringify(skill.result.structuredContent));
    assert.match(String(skill.result.structuredContent.nextStep), /opendesign_project_write/);
    assert.doesNotMatch(String(skill.result.structuredContent.nextStep), /openmotion_create_project/);

    const template = await callTool(app, token, 'opendesign_catalog', {
      studio: 'motion', kind: 'templates', action: 'get', id: 'product-launch',
    }, null);
    assert.equal(template.result.isError, undefined, JSON.stringify(template.result.structuredContent));
    assert.match(String(template.result.structuredContent.instructions), /opendesign_project_write/);

    const created = await callTool(app, token, 'opendesign_project_write', {
      studio: 'motion',
      action: 'create',
      requestId: 'req-create-1',
      projectType: 'natural_language',
      title: 'Launch Film',
      requirements: '12s kinetic product reveal',
    }, null);
    assert.equal(created.result.isError, undefined, JSON.stringify(created.result.structuredContent));

    const fileRead = await callTool(app, token, 'opendesign_file_read', {
      studio: 'motion', projectId: motionProjectId, path: 'index.html', offset: 0, length: 4000,
    }, null);
    assert.equal(fileRead.result.isError, undefined, JSON.stringify(fileRead.result.structuredContent));

    const fileWrite = await callTool(app, token, 'opendesign_file_write', {
      studio: 'motion',
      action: 'write',
      projectId: motionProjectId,
      requestId: 'req-write-1',
      expectedRevision: revision,
      expectedVersionId: 'v1',
      files: [{ path: 'index.html', content: '<!doctype html><html><body>Hi</body></html>' }],
      summary: 'Initial scene',
    }, null);
    assert.equal(fileWrite.result.isError, undefined, JSON.stringify(fileWrite.result.structuredContent));

    const workRound = await callTool(app, token, 'opendesign_studio_action', {
      studio: 'motion',
      action: 'work_round',
      projectId: motionProjectId,
      requestId: 'req-round-1',
      params: { subAction: 'begin', mode: 'create' },
    }, null);
    assert.equal(workRound.result.isError, undefined, JSON.stringify(workRound.result.structuredContent));

    const exported = await callTool(app, token, 'opendesign_studio_action', {
      studio: 'motion',
      action: 'export',
      projectId: motionProjectId,
      requestId: 'req-export-1',
      params: { subAction: 'request', expectedRevision: revision, versionId: 'v2' },
    }, null);
    assert.equal(exported.result.isError, undefined, JSON.stringify(exported.result.structuredContent));

    const polled = await callTool(app, token, 'opendesign_project_read', {
      studio: 'motion',
      action: 'get',
      projectId: motionProjectId,
      exportJobId: 'job-1',
    }, null);
    assert.equal(polled.result.isError, undefined, JSON.stringify(polled.result.structuredContent));

    assert.deepEqual(
      motionCalls.map(call => [call.name, call.auth.authMethod]),
      [
        ['getSkill', 'pilot_turn'],
        ['getTemplate', 'pilot_turn'],
        ['createProject', 'pilot_turn'],
        ['getProject', 'pilot_turn'],
        ['editProject', 'pilot_turn'],
        ['openPreview', 'pilot_turn'],
        ['exportRequest', 'pilot_turn'],
        ['getProject', 'pilot_turn'],
      ],
    );
    assert.equal(bridgeCalls.length, 0);
  });

  it('sends a call without revision headers to the bridge, which decides whether the game needs one (OPEND-6489)', async () => {
    const { app, token, bridgeCalls } = setup();
    const body = await callTool(app, token, 'opendesign_project_write', { ...project, action: 'set_status', status: 'ready' }, null);
    assert.notEqual(body.result.isError, true, JSON.stringify(body));
    assert.deepEqual(bridgeCalls.map(entry => entry.call.revisions), [{}]);
  });

  it('passes the X-Shelf-Revisions map to the bridge (OPEND-6489)', async () => {
    const { app, token, bridgeCalls } = setup();
    const res = await rpc(
      app,
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'opendesign_verify', arguments: { ...project, verifier: 'validate' } } },
      { Authorization: `Bearer ${token}`, 'X-Shelf-Revisions': JSON.stringify({ 'shelf-a': 'rev-a', 'shelf-b': 'rev-b' }) },
    );
    assert.equal(res.status, 200);
    assert.deepEqual(bridgeCalls.map(entry => entry.call.revisions), [{ byProject: { 'shelf-a': 'rev-a', 'shelf-b': 'rev-b' } }]);
  });

  it('rejects a malformed X-Shelf-Revision or X-Shelf-Revisions header', async () => {
    const { app, token, bridgeCalls } = setup();
    const malformed: Array<Record<string, string>> = [
      { 'X-Shelf-Revision': 'a'.repeat(201) },
      { 'X-Shelf-Revisions': 'not json' },
      { 'X-Shelf-Revisions': '["rev-1"]' },
      { 'X-Shelf-Revisions': JSON.stringify({ 'shelf-a': 7 }) },
      { 'X-Shelf-Revisions': JSON.stringify({ '../shelf': 'rev-1' }) },
    ];
    for (const headers of malformed) {
      const res = await rpc(
        app,
        { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'opendesign_project_read', arguments: { ...project, action: 'get' } } },
        { Authorization: `Bearer ${token}`, ...headers },
      );
      assert.equal(res.status, 400, JSON.stringify(headers));
    }
    assert.equal(bridgeCalls.length, 0);
  });

  it('passes the requested game to the bridge, which checks it against the conversation projects (OPEND-6489)', async () => {
    const { app, token, bridgeCalls } = setup();
    await callTool(app, token, 'opendesign_project_read', { ...project, projectId: 'other-game', action: 'get' });
    assert.deepEqual(bridgeCalls.map(entry => [entry.call.gameId, entry.call.args.id]), [['other-game', 'other-game']]);
  });

  it('passes the claims, revision and arguments to the bridge and returns its result', async () => {
    const { app, token, bridgeCalls, claims } = setup();
    const body = await callTool(app, token, 'opendesign_project_read', { ...project, action: 'get' });
    assert.notEqual(body.result.isError, true);
    assert.deepEqual(body.result.structuredContent, {
      id: GAME_ID,
      title: 'Mounted Game',
      status: 'ready',
      genre: 'casual',
      orientation: 'landscape',
      cover: 'assets/cover.png',
      studio: 'game',
      revision: 'rev-42',
      files: ['index.html'],
    });
    assert.deepEqual(bridgeCalls, [{
      claims,
      call: { gameId: GAME_ID, name: 'openmotion_game_get', args: { id: GAME_ID }, write: false, revisions: { single: 'rev-42' } },
    }]);
  });

  it('tells the Agent where sandbox-mounted file operations, playtests and simulations moved without calling the bridge', async () => {
    const { app, token, bridgeCalls } = setup();
    for (const studio of ['game', 'design'] as const) {
      const fileRead = await callTool(app, token, 'opendesign_file_read', { studio, projectId: GAME_ID, path: 'index.html' });
      assert.equal(fileRead.result.isError, true);
      assert.equal(fileRead.result.structuredContent.error?.status, 400);
      assert.equal((fileRead.result.structuredContent.error as Record<string, unknown>)?.invalid_field, 'studio');
      assert.match(JSON.stringify(fileRead.result.structuredContent), /mounted directory under \/workspace\/projects\//);

      const fileWrite = await callTool(app, token, 'opendesign_file_write', {
        studio,
        action: 'write',
        projectId: GAME_ID,
        requestId: 'req-1',
        expectedRevision: 'a'.repeat(64),
        expectedVersionId: 'v1',
        files: [{ path: 'index.html', content: '' }],
      });
      assert.equal(fileWrite.result.isError, true);
      assert.equal(fileWrite.result.structuredContent.error?.status, 400);
      assert.equal((fileWrite.result.structuredContent.error as Record<string, unknown>)?.invalid_field, 'studio');
      assert.match(JSON.stringify(fileWrite.result.structuredContent), /mounted directory under \/workspace\/projects\//);
    }
    for (const [verifier, hint] of [['playtest', /sandbox browser/], ['simulate', /Node/]] as const) {
      const body = await callTool(app, token, 'opendesign_verify', { ...project, verifier });
      assert.equal(body.result.isError, true, verifier);
      assert.equal(body.result.structuredContent.error?.status, 400, verifier);
      assert.equal((body.result.structuredContent.error as Record<string, unknown>)?.invalid_field, 'verifier', verifier);
      assert.match(JSON.stringify(body.result.structuredContent), hint, verifier);
    }
    assert.equal(bridgeCalls.length, 0);
  });

  it('routes each enabled operation to its game, revisions and actual write access', async () => {
    const { app, token, bridgeCalls, claims } = setup();
    const cases: Array<[string, Record<string, unknown>, string, Record<string, unknown>, boolean]> = [
      ['project_read', { action: 'get' }, 'get', {}, false],
      ['verify', { verifier: 'validate' }, 'validate', {}, false],
      ['verify', { verifier: 'compliance', params: { triage: true } }, 'compliance_audit', { triage: true }, false],
      ['project_write', { action: 'update_meta', title: 'Updated' }, 'update_meta', { title: 'Updated' }, true],
      ['project_write', { action: 'set_status', status: 'ready' }, 'set_status', { status: 'ready' }, true],
      ['studio_action', { action: 'search_game_props', params: { query: 'hover' } }, 'search_game_props', { query: 'hover' }, false],
      ['studio_action', { action: 'import_game_prop', params: { catalogId: 'opengame-kits:vehicles/drift_coupe', palette: 'ember' } }, 'import_game_prop', { catalogId: 'opengame-kits:vehicles/drift_coupe', palette: 'ember' }, true],
      ['studio_action', { action: 'customize', params: { subAction: 'get' } }, 'customize', { subAction: 'get' }, false],
      ['studio_action', { action: 'customize', params: { subAction: 'save', customization: { skinId: 'blue' }, shelfRevision: 'rev-42' } }, 'customize', { subAction: 'save', customization: { skinId: 'blue' }, shelfRevision: 'rev-42' }, true],
      ['studio_action', { action: 'capture_cover', params: { delayMs: 20 } }, 'capture_cover', { delayMs: 20 }, true],
      ['studio_action', { action: 'tune', params: { subAction: 'get' } }, 'tune', { action: 'get' }, false],
      ['studio_action', { action: 'tune', params: { subAction: 'commit', patch: { speed: 2 } } }, 'tune', { action: 'commit', patch: { speed: 2 } }, true],
      // OPEND-6533: reading a trailer's progress needs read access only; starting one writes.
      ['studio_action', { action: 'trailer', params: { subAction: 'status' } }, 'trailer', { action: 'status' }, false],
      ['studio_action', { action: 'trailer', params: { subAction: 'start', mode: 'playable_fail_close' } }, 'trailer', { action: 'start', mode: 'playable_fail_close' }, true],
      ['publish', { target: 'local_market', action: 'publish' }, 'publish', {}, true],
    ];
    for (const [tool, args, op, expected, write] of cases) {
      const body = await callTool(app, token, 'opendesign_' + tool, { ...project, ...args });
      assert.notEqual(body.result.isError, true, JSON.stringify(body));
      assert.deepEqual(bridgeCalls.at(-1), {
        claims,
        call: { gameId: GAME_ID, name: 'openmotion_game_' + op, args: { id: GAME_ID, ...expected }, write, revisions: { single: 'rev-42' } },
      }, op);
    }
  });

  it('lets the Agent create a game or copy a mounted one, with a request ID (OPEND-6489)', async () => {
    const { app, token, bridgeCalls, creations, claims } = setup();
    const created = await callTool(app, token, 'opendesign_project_write', {
      studio: 'game', action: 'create', requestId: 'req-1', prompt: 'Pop balloons for points', genre: 'casual', orientation: 'portrait',
    }, null);
    assert.notEqual(created.result.isError, true, JSON.stringify(created));
    assert.deepEqual(created.result.structuredContent, {
      studio: 'game', projectId: 'game-new', mount: { path: '/workspace/projects/game-new/', writable: true },
    });
    const copied = await callTool(app, token, 'opendesign_project_write', { ...project, action: 'duplicate', requestId: 'req-2' }, null);
    assert.notEqual(copied.result.isError, true, JSON.stringify(copied));
    assert.deepEqual(creations, [
      { claims, call: { action: 'create', requestId: 'req-1', fields: { prompt: 'Pop balloons for points', genre: 'casual', orientation: 'portrait' } } },
      { claims, call: { action: 'duplicate', requestId: 'req-2', sourceGameId: GAME_ID } },
    ]);
    assert.equal(bridgeCalls.length, 0);
  });

  it('lets the Agent create a design project from a template, and refuses other design writes (OPEND-6489)', async () => {
    const { app, token, bridgeCalls, creations, claims } = setup();
    const created = await callTool(app, token, 'opendesign_project_write', {
      studio: 'design', action: 'create', requestId: 'req-d', title: 'Launch deck', scenario: 'deck', templateId: 'dashboard',
    }, null);
    assert.notEqual(created.result.isError, true, JSON.stringify(created));
    assert.deepEqual(created.result.structuredContent, {
      studio: 'design', projectId: 'design-new', mount: { path: '/workspace/projects/design-new/', writable: true },
    });
    assert.deepEqual(creations, [{ claims, call: { requestId: 'req-d', title: 'Launch deck', scenario: 'deck', templateId: 'dashboard' } }]);
    for (const args of [
      { studio: 'design', action: 'update_meta', projectId: 'design-new', title: 'Renamed' },
      { studio: 'design', action: 'create', title: 'No request ID' },
      { studio: 'design', action: 'create', requestId: 'req-e', genre: 'casual' },
    ]) {
      const body = await callTool(app, token, 'opendesign_project_write', args, null);
      assert.equal(body.result.isError, true, JSON.stringify(body));
    }
    assert.equal(creations.length, 1);
    assert.equal(bridgeCalls.length, 0);

    const fromPrompt = await callTool(app, token, 'opendesign_project_write', {
      studio: 'design', action: 'create', requestId: 'req-prompt', prompt: '  Launch   deck  ',
    }, null);
    assert.notEqual(fromPrompt.result.isError, true, JSON.stringify(fromPrompt));
    assert.deepEqual(creations[1], { claims, call: { requestId: 'req-prompt', title: 'Launch deck' } });
    assert.equal(bridgeCalls.length, 0);

    const viewer = setup({ role: 'viewer' });
    const refused = await callTool(viewer.app, viewer.token, 'opendesign_project_write', { studio: 'design', action: 'create', requestId: 'req-d' }, null);
    assert.match(JSON.stringify(refused.result), /read-only/);
    assert.equal(viewer.creations.length, 0);
  });

  it('supports poster, document, deck, and normalized scenario aliases on cloud Design creation (OPEND-6587)', async () => {
    const { app, token, creations, claims } = setup();
    const cases: Array<{ requestId: string; title: string; inputScenario: string; expectedScenario: string }> = [
      { requestId: 'req-poster', title: 'Launch Poster', inputScenario: 'poster', expectedScenario: 'poster' },
      { requestId: 'req-doc', title: 'Q3 Review', inputScenario: 'document', expectedScenario: 'document' },
      { requestId: 'req-deck', title: 'Board Deck', inputScenario: 'deck', expectedScenario: 'deck' },
      { requestId: 'req-slides', title: 'Slides Alias', inputScenario: 'slides', expectedScenario: 'deck' },
      { requestId: 'req-ppt', title: 'PPT Alias', inputScenario: 'ppt', expectedScenario: 'deck' },
      { requestId: 'req-pres', title: 'Presentation Alias', inputScenario: 'Presentation', expectedScenario: 'deck' },
      { requestId: 'req-doc-alias', title: 'Doc Alias', inputScenario: 'doc', expectedScenario: 'document' },
      { requestId: 'req-web-alias', title: 'Website Alias', inputScenario: 'website', expectedScenario: 'prototype' },
      { requestId: 'req-poster-ws', title: 'Trimmed Poster', inputScenario: '  POSTER  ', expectedScenario: 'poster' },
    ];

    for (const item of cases) {
      const res = await callTool(app, token, 'opendesign_project_write', {
        studio: 'design',
        action: 'create',
        requestId: item.requestId,
        title: item.title,
        scenario: item.inputScenario,
      }, null);
      assert.notEqual(res.result.isError, true, `scenario="${item.inputScenario}" failed: ${JSON.stringify(res)}`);
    }

    assert.deepEqual(
      creations,
      cases.map(item => ({
        claims,
        call: { requestId: item.requestId, title: item.title, scenario: item.expectedScenario },
      })),
    );

    const invalid = await callTool(app, token, 'opendesign_project_write', {
      studio: 'design',
      action: 'create',
      requestId: 'req-bad-scenario',
      title: 'Invalid Scenario',
      scenario: 'spaceship',
    }, null);
    assert.equal(invalid.result.isError, true, JSON.stringify(invalid));
    assert.equal(invalid.result.structuredContent.error?.code, 'INVALID_ARGUMENT');
    assert.equal(creations.length, cases.length);
  });

  it('keeps a viewer\'s turn read-only: game writes and creation return 403 without reaching storage (OPEND-6489)', async () => {
    const { app, token, bridgeCalls, creations } = setup({ role: 'viewer' });
    for (const args of [
      { studio: 'game', action: 'create', requestId: 'req-1', prompt: 'Pop balloons for points' },
      { ...project, action: 'duplicate', requestId: 'req-2' },
      { ...project, action: 'set_status', status: 'ready' },
    ]) {
      const body = await callTool(app, token, 'opendesign_project_write', args, null);
      assert.equal(body.result.isError, true, JSON.stringify(body));
      assert.match(JSON.stringify(body.result), /read-only/);
    }
    assert.equal(creations.length, 0);
    assert.equal(bridgeCalls.length, 0);
    const read = await callTool(app, token, 'opendesign_project_read', { ...project, action: 'get' });
    assert.notEqual(read.result.isError, true, JSON.stringify(read));
    assert.equal(bridgeCalls.length, 1);
  });

  it('stops the running turn of a viewer, since sandbox edits reach Shelf without a tool call (OPEND-6489)', async () => {
    const { app, token, claims, stops } = setup({ role: 'viewer' });
    const read = await callTool(app, token, 'opendesign_project_read', { ...project, action: 'get' });
    assert.notEqual(read.result.isError, true, JSON.stringify(read));
    assert.deepEqual(stops, [{ claims, reason: PILOT_TURN_ACCESS_LOST_MESSAGE }]);

    const editor = setup();
    await callTool(editor.app, editor.token, 'opendesign_project_read', { ...project, action: 'get' });
    assert.deepEqual(editor.stops, []);
  });

  it('checks AMR on each call: a read-only workspace refuses writes and stops the turn (OPEND-6489)', async () => {
    const readOnly = setup({ amr: async () => amrWorkspace('read_only') });
    const write = await callTool(readOnly.app, readOnly.token, 'opendesign_project_write', { ...project, action: 'set_status', status: 'ready' }, null);
    assert.equal(write.result.isError, true, JSON.stringify(write));
    assert.match(JSON.stringify(write.result), /read-only/);
    assert.equal(readOnly.bridgeCalls.length, 0);
    assert.deepEqual(readOnly.stops.map(stop => stop.reason), [PILOT_TURN_ACCESS_LOST_MESSAGE]);

    // AMR has no viewer role: a local viewer stays a viewer when AMR lists a member.
    const viewer = setup({ role: 'viewer', amr: async () => amrWorkspace('writable') });
    const refused = await callTool(viewer.app, viewer.token, 'opendesign_project_write', { ...project, action: 'set_status', status: 'ready' }, null);
    assert.equal(refused.result.isError, true, JSON.stringify(refused));
    assert.equal(viewer.stops.length, 1);

    const writable = setup({ amr: async () => amrWorkspace('writable') });
    const allowed = await callTool(writable.app, writable.token, 'opendesign_project_write', { ...project, action: 'set_status', status: 'ready' }, null);
    assert.notEqual(allowed.result.isError, true, JSON.stringify(allowed));
    assert.deepEqual(writable.stops, []);
  });

  it('holds writes without stopping the turn while AMR cannot be asked, and rejects a person AMR no longer lists', async () => {
    const down = setup({ amr: async () => { throw new CloudError('AUTH_UNAVAILABLE', 'AMR is down', { status: 503 }); } });
    const write = await callTool(down.app, down.token, 'opendesign_project_write', { ...project, action: 'set_status', status: 'ready' }, null);
    assert.equal(write.result.isError, true, JSON.stringify(write));
    const read = await callTool(down.app, down.token, 'opendesign_project_read', { ...project, action: 'get' });
    assert.notEqual(read.result.isError, true, JSON.stringify(read));
    assert.deepEqual(down.stops, []);

    const gone = setup({ amr: async () => ({ kind: 'workspace_not_found' }) });
    const res = await rpc(gone.app, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, { Authorization: `Bearer ${gone.token}` });
    assert.equal(res.status, 401);
  });

  it('rejects a create or duplicate call without a request ID, or with fields it does not use', async () => {
    const { app, token, creations } = setup();
    const invalid: Array<Record<string, unknown>> = [
      { action: 'create', prompt: 'A game' },
      { action: 'create', requestId: 'req-1' },
      { action: 'create', requestId: 'req-1', prompt: 'A game', projectId: GAME_ID },
      { action: 'create', requestId: 'req-1', prompt: 'A game', status: 'ready' },
      { action: 'duplicate', requestId: 'req-1' },
      { action: 'duplicate', requestId: 'req-1', projectId: GAME_ID, title: 'Copy' },
      { action: 'update_meta', title: 'No game' },
    ];
    for (const args of invalid) {
      const body = await callTool(app, token, 'opendesign_project_write', { studio: 'game', ...args }, null);
      assert.equal(body.result.isError, true, JSON.stringify(args));
      assert.equal(body.result.structuredContent.error?.status, 400, JSON.stringify(args));
    }
    assert.equal(creations.length, 0);
  });

  it('requires write scope to create a game', async () => {
    const { dispatcher, claims, creations } = setup();
    const result = await dispatcher.dispatch('opendesign_project_write', {
      studio: 'game', action: 'create', requestId: 'req-1', prompt: 'A game',
    }, { supportsMcpAppsUi: false, auth: {
      workspaceId: claims.workspaceId, userId: claims.userId, role: 'editor', authMode: 'oidc', authMethod: 'pilot_turn',
      scopes: ['mcp:tools', 'projects:read'], pilotTurn: claims,
    } });
    assert.equal(result.isError, true);
    assert.match(JSON.stringify(result.structuredContent), /projects:write/);
    assert.equal(creations.length, 0);
  });

  it('rejects unsupported studios, actions and nested identity overrides before dispatch', async () => {
    const { app, token, bridgeCalls } = setup();
    const invalid: Array<[string, Record<string, unknown>]> = [
      ['project_read', { action: 'list', studio: 'design' }],
      ['project_read', { action: 'versions', studio: 'design' }],
      ['project_read', { action: 'get', studio: 'design', cursor: 'unused' }],
      ['project_read', { action: 'list' }],
      ['project_write', { action: 'update_meta', params: { id: 'another-game' } }],
      ['verify', { verifier: 'validate', params: { projectId: 'another-game' } }],
      ['verify', { verifier: 'compliance', params: { action: 'export' } }],
      ['studio_action', { action: 'export' }],
      ['studio_action', { action: 'tune', params: { subAction: 'get', action: 'commit' } }],
      ['studio_action', { action: 'trailer' }],
      ['studio_action', { action: 'trailer', params: { subAction: 'render' } }],
      ['publish', { target: 'cloud_web', action: 'publish' }],
    ];
    for (const [name, args] of invalid) {
      const body = await callTool(app, token, 'opendesign_' + name, { ...project, ...args });
      assert.equal(body.result.isError, true);
    }
    assert.equal(bridgeCalls.length, 0);
  });

  it('requires write scope for a tuning commit before entering the bridge', async () => {
    const { dispatcher, claims, bridgeCalls } = setup();
    const result = await dispatcher.dispatch('opendesign_studio_action', {
      ...project, action: 'tune', params: { subAction: 'commit', patch: { speed: 2 } },
    }, { supportsMcpAppsUi: false, shelfRevisions: { single: 'rev-42' }, auth: {
      workspaceId: claims.workspaceId, userId: claims.userId, role: 'editor', authMode: 'oidc', authMethod: 'pilot_turn',
      scopes: ['mcp:tools', 'projects:read'], pilotTurn: claims,
    } });
    assert.equal(result.isError, true);
    assert.match(JSON.stringify(result.structuredContent), /projects:write/);
    assert.equal(bridgeCalls.length, 0);
  });

  it('surfaces a bridge 503 as a retryable tool error', async () => {
    const error = Object.assign(new Error('Shelf revision rev-42 is not visible yet.'), { status: 503, code: 'SHELF_REVISION_PENDING' });
    const { app, token } = setup({ bridgeError: error });
    const body = await callTool(app, token, 'opendesign_verify', { ...project, verifier: 'validate' });
    assert.equal(body.result.isError, true);
    const payload = body.result.structuredContent.error!;
    assert.equal(payload.status, 503);
    assert.equal(payload.code, 'SHELF_REVISION_PENDING');
    assert.equal(payload.applied, false);
    assert.equal(payload.details?.retryable, true);
  });

  it('preserves rejected storage IDs as unapplied import errors without a receipt', async () => {
    const bridgeError = Object.assign(new Error('Not mounted'), { status: 403, code: 'project_not_mounted' });
    const { app, token } = setup({ bridgeError });
    const { result } = await callTool(app, token, 'opendesign_asset_write', {
      action: 'import', params: { projectId: 'conversation-storage', path: 'assets/test.png' },
    });
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.error?.status, 403);
    assert.equal(result.structuredContent.error?.applied, false);
    assert.equal(result.structuredContent.receipts, undefined);
  });

  it('maps a bridge game error status and code to the tool error', async () => {
    const error = Object.assign(new Error('Game is locked.'), { status: 423, code: 'GAME_LOCKED' });
    const { app, token } = setup({ bridgeError: error });
    const body = await callTool(app, token, 'opendesign_project_write', { ...project, action: 'set_status', status: 'ready' });
    assert.equal(body.result.isError, true);
    assert.equal(body.result.structuredContent.error?.status, 423);
    assert.equal(body.result.structuredContent.error?.code, 'GAME_LOCKED');
  });

  it('supports opendesign_present for game, design, motion, assets, and workspace_surface', async () => {
    const { app, token, SAMPLE_ASSET_ID, SAMPLE_VERSION_ID, motionCalls } = setup();

    // 1. Game artifact presentation
    const gamePres = await callTool(app, token, 'opendesign_present', {
      target: 'artifact', studio: 'game', projectId: GAME_ID,
    });
    assert.notEqual(gamePres.result.isError, true, JSON.stringify(gamePres));
    const gameBody = gamePres.result.structuredContent as Record<string, any>;
    assert.equal(gameBody.presented, true);
    assert.equal(gameBody.studio, 'game');
    assert.equal(gameBody.previewUrl, `https://motion.example.test/studios/game?game=${GAME_ID}`);
    assert.equal(gameBody.artifact.id, `game:${GAME_ID}@rev-42`);
    assert.equal(gameBody.artifact.kind, 'game-project');
    assert.equal(gameBody.artifact.buildPhase, 'ready');
    assert.equal(gameBody.artifact.url, `/motion-api/games/${GAME_ID}/play/index.html?revision=rev-42`);
    assert.equal(gameBody.artifact.previewUrl, `/motion-api/games/${GAME_ID}/play/assets/cover.png`);

    // 2. Design artifact presentation
    const designPres = await callTool(app, token, 'opendesign_present', {
      target: 'artifact', studio: 'design', projectId: 'design-1',
    }, null);
    assert.notEqual(designPres.result.isError, true, JSON.stringify(designPres));
    const designBody = designPres.result.structuredContent as Record<string, any>;
    assert.equal(designBody.presented, true);
    assert.equal(designBody.studio, 'design');
    assert.equal(designBody.artifact.id, 'design:design-1');
    assert.equal(designBody.artifact.kind, 'design-project');
    assert.match(String(designBody.artifact.url), /\/design\/raw\/design-1\/index\.html\?rev=rev-d1$/);

    // 3. Motion artifact presentation
    const motionPres = await callTool(app, token, 'opendesign_present', {
      target: 'artifact', studio: 'motion', projectId: 'motion-1',
    }, null);
    assert.notEqual(motionPres.result.isError, true, JSON.stringify(motionPres));
    assert.equal((motionPres.result.structuredContent as Record<string, any>).artifact.id, 'motion:motion-1');
    assert.equal(motionCalls.at(-1)?.name, 'openPreview');

    // 4. Workspace asset artifact presentation (omitting versionId resolves currentVersionId)
    const assetPres = await callTool(app, token, 'opendesign_present', {
      target: 'artifact', assetId: SAMPLE_ASSET_ID,
    }, null);
    assert.notEqual(assetPres.result.isError, true, JSON.stringify(assetPres));
    const assetBody = assetPres.result.structuredContent as Record<string, any>;
    assert.equal(assetBody.presented, true);
    assert.equal(assetBody.versionId, SAMPLE_VERSION_ID);
    assert.equal(assetBody.artifact.id, `asset:${SAMPLE_ASSET_ID}:${SAMPLE_VERSION_ID}`);
    assert.equal(assetBody.artifact.kind, 'asset-image');

    // 5. Workspace surface presentation (providers/templates/explore)
    const providers = await callTool(app, token, 'opendesign_present', {
      target: 'workspace_surface', surface: 'providers', entry: 'agent_media_balance_low',
    }, null);
    assert.notEqual(providers.result.isError, true, JSON.stringify(providers));
    const provBody = providers.result.structuredContent as Record<string, any>;
    assert.equal(provBody.surface, 'providers');
    assert.equal(provBody.entry, 'agent_media_balance_low');
    assert.match(String(provBody.previewUrl), /\/settings\/models\?/);
    assert.match(String(provBody.previewUrl), /entry_from=agent_media_balance_low/);

    const templates = await callTool(app, token, 'opendesign_present', {
      target: 'workspace_surface', surface: 'templates',
    }, null);
    assert.notEqual(templates.result.isError, true, JSON.stringify(templates));
    assert.equal((templates.result.structuredContent as Record<string, any>).surface, 'templates');

    const badSurface = await callTool(app, token, 'opendesign_present', {
      target: 'workspace_surface', surface: 'templates', entry: 'agent_media_balance_low',
    }, null);
    assert.equal(badSurface.result.isError, true);
    assert.equal(badSurface.result.structuredContent.error?.status, 400);
  });

  it('supports opendesign_asset_read (list, get, multimodal read, brand_kit) and opendesign_asset_write with cloud boundaries', async () => {
    const { app, token, assetCalls, indexCalls, bridgeCalls, applyDesignSystemCalls, SAMPLE_ASSET_ID, SAMPLE_VERSION_ID } = setup();

    // Asset read: list, list 3d (clean empty), get, multimodal read, brand_kit
    const listed = await callTool(app, token, 'opendesign_asset_read', { action: 'list', modality: 'image' }, null);
    assert.notEqual(listed.result.isError, true, JSON.stringify(listed));
    assert.equal((listed.result.structuredContent as Record<string, any>).total, 1);

    const rendered = await callTool(app, token, 'opendesign_asset_read', { action: 'list', modality: 'video', source: 'render', query: 'Launch' }, null);
    assert.notEqual(rendered.result.isError, true, JSON.stringify(rendered));
    assert.deepEqual(assetCalls.at(-1)?.args, { action: 'list', modality: 'video', source: 'render', query: 'Launch' });
    const fromGames = await callTool(app, token, 'opendesign_asset_read', { action: 'list', source: 'game' }, null);
    assert.notEqual(fromGames.result.isError, true, JSON.stringify(fromGames));
    assert.deepEqual(assetCalls.at(-1)?.args, { action: 'list', source: 'game' });
    const badSource = await callTool(app, token, 'opendesign_asset_read', { action: 'list', source: 'unknown' }, null);
    assert.equal(badSource.result.isError, true);

    const listed3d = await callTool(app, token, 'opendesign_asset_read', { action: 'list', modality: '3d' }, null);
    assert.notEqual(listed3d.result.isError, true);
    assert.deepEqual(listed3d.result.structuredContent, { assets: [], total: 0, nextOffset: null });

    const got = await callTool(app, token, 'opendesign_asset_read', { action: 'get', assetId: SAMPLE_ASSET_ID }, null);
    assert.notEqual(got.result.isError, true);
    assert.equal((got.result.structuredContent as Record<string, any>).asset.id, SAMPLE_ASSET_ID);

    const readRes = await rpc(
      app,
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'opendesign_asset_read', arguments: { action: 'read', assetId: SAMPLE_ASSET_ID } } },
      { Authorization: `Bearer ${token}` },
    );
    assert.equal(readRes.status, 200);
    const readJson = (await readRes.json()) as { result: { isError?: boolean; content: Array<{ type: string }> } };
    assert.notEqual(readJson.result.isError, true);
    assert.equal(readJson.result.content.some(block => block.type === 'image'), true);

    const kits = await callTool(app, token, 'opendesign_asset_read', { action: 'brand_kit_list' }, null);
    assert.notEqual(kits.result.isError, true);
    assert.deepEqual(kits.result.structuredContent, { items: [], total: 0, cloudMode: 'p1_readonly' });

    const kitMissing = await callTool(app, token, 'opendesign_asset_read', { action: 'brand_kit_get', kitId: 'bk-1' }, null);
    assert.equal(kitMissing.result.isError, true);
    assert.equal(kitMissing.result.structuredContent.error?.status, 404);

    // Asset write: update, import mounted game asset, import public URL, acquire_catalog built-in prop
    const updated = await callTool(app, token, 'opendesign_asset_write', {
      action: 'update', assetId: SAMPLE_ASSET_ID, name: 'Renamed Hero',
    }, null);
    assert.notEqual(updated.result.isError, true, JSON.stringify(updated));
    assert.equal((updated.result.structuredContent as Record<string, any>).asset.name, 'Renamed Hero');

    const indexed = await callTool(app, token, 'opendesign_asset_write', {
      action: 'import', params: { projectId: GAME_ID, path: './assets/hero.png' },
    });
    assert.notEqual(indexed.result.isError, true, JSON.stringify(indexed));
    assert.deepEqual(indexCalls.at(-1)?.call.paths, ['assets/hero.png']);

    const output = { source: 'conversation_outputs', path: 'assets/standalone.png' };
    const standalone = await callTool(app, token, 'opendesign_asset_write', { action: 'import', params: output });
    assert.notEqual(standalone.result.isError, true, JSON.stringify(standalone));
    assert.equal(indexCalls.at(-1)?.call.outputPath, output.path);
    const checkJobId = 'shelfidx__' + 'a'.repeat(64);
    assert.deepEqual(standalone.result.structuredContent.receipts, [{ path: output.path, status: 'pending', jobId: checkJobId }]);
    const checked = await callTool(app, token, 'opendesign_asset_write', {
      action: 'import', params: { ...output, checkJobId },
    });
    assert.equal(checked.result.structuredContent.queued, 0);
    assert.equal(indexCalls.at(-1)?.call.checkJobId, checkJobId);
    const calls = indexCalls.length;
    for (const params of [
      { projectId: GAME_ID, gameId: 'other-game', path: output.path },
      { ...output, checkJobId: 'invalid' }, { ...output, checkJobId, paths: [output.path] },
      { ...output, projectId: GAME_ID }, { ...output, path: 'assets/.private/img.png' },
      { ...output, path: '../assets/other.png' }, { projectId: '_outputs', path: output.path },
    ]) {
      const blocked = await callTool(app, token, 'opendesign_asset_write', { action: 'import', params });
      assert.equal(blocked.result.isError, true);
    }
    assert.equal(indexCalls.length, calls);

    const missingReqId = await callTool(app, token, 'opendesign_asset_write', {
      action: 'import', assetId: SAMPLE_ASSET_ID, params: { projectId: GAME_ID },
    }, null);
    assert.equal(missingReqId.result.isError, true);

    const removedSaveAction = await callTool(app, token, 'opendesign_studio_action', {
      studio: 'motion', action: 'export', projectId: GAME_ID, requestId: 'req-save-removed',
      params: { subAction: 'save_to_library', jobId: '11111111-1111-4111-8111-111111111111' },
    }, null);
    assert.equal(removedSaveAction.result.isError, true);

    const urlImported = await callTool(app, token, 'opendesign_asset_write', {
      action: 'import', requestId: 'req-url-1', name: 'Cloud Sprite', params: { url: 'https://assets.example.test/sprite.png' },
    }, null);
    assert.notEqual(urlImported.result.isError, true, JSON.stringify(urlImported));
    assert.equal(assetCalls.at(-1)?.action, 'importFromPublicUrl');

    const acquired = await callTool(app, token, 'opendesign_asset_write', {
      action: 'acquire_catalog',
      catalogId: 'opengame-kits:vehicles/drift_coupe',
      params: { projectId: GAME_ID, palette: 'ember' },
    });
    assert.notEqual(acquired.result.isError, true, JSON.stringify(acquired));
    assert.equal(bridgeCalls.at(-1)?.call.name, 'openmotion_game_import_game_prop');
    assert.equal(bridgeCalls.at(-1)?.call.write, true);

    // Built-in game runtime kit install (single + batch) routes directly to server-side install_runtime_kit
    const kitSingle = await callTool(app, token, 'opendesign_asset_write', {
      action: 'acquire_catalog',
      catalogId: 'game-kit:one-hand-input',
      params: { projectId: GAME_ID },
    });
    assert.notEqual(kitSingle.result.isError, true, JSON.stringify(kitSingle));
    assert.equal(bridgeCalls.at(-1)?.call.name, 'openmotion_game_install_runtime_kit');
    assert.deepEqual(bridgeCalls.at(-1)?.call.args, { id: GAME_ID, kitIds: ['one-hand-input'] });
    assert.equal(bridgeCalls.at(-1)?.call.write, true);
    assert.equal((kitSingle.result.structuredContent as Record<string, any>).catalogId, 'game-kit:one-hand-input');
    assert.equal((kitSingle.result.structuredContent as Record<string, any>).projectId, GAME_ID);

    const kitBatch = await callTool(app, token, 'opendesign_asset_write', {
      action: 'acquire_catalog',
      params: { projectId: GAME_ID, catalogIds: ['game-kit:one-hand-input', 'game-kit:safe-audio'], expectedRevision: 'rev-2' },
    });
    assert.notEqual(kitBatch.result.isError, true, JSON.stringify(kitBatch));
    assert.equal(bridgeCalls.at(-1)?.call.name, 'openmotion_game_install_runtime_kit');
    assert.deepEqual(bridgeCalls.at(-1)?.call.args, {
      id: GAME_ID,
      kitIds: ['one-hand-input', 'safe-audio'],
      expectedRevision: 'rev-2',
    });

    // Unknown game-kit ID and missing params.projectId reject cleanly with 400
    const badKit = await callTool(app, token, 'opendesign_asset_write', {
      action: 'acquire_catalog',
      catalogId: 'game-kit:nonexistent',
      params: { projectId: GAME_ID },
    });
    assert.equal(badKit.result.isError, true);
    assert.equal(badKit.result.structuredContent.error?.status, 400);

    const missingProject = await callTool(app, token, 'opendesign_asset_write', {
      action: 'acquire_catalog',
      catalogId: 'game-kit:three-3d',
    });
    assert.equal(missingProject.result.isError, true);
    assert.equal(missingProject.result.structuredContent.error?.status, 400);

    const appliedDesignSystem = await callTool(app, token, 'opendesign_asset_write', {
      action: 'acquire_catalog',
      catalogId: 'design-system:stripe',
      requestId: 'req-ds-1',
      params: { projectId: 'design-1' },
    });
    assert.notEqual(appliedDesignSystem.result.isError, true, JSON.stringify(appliedDesignSystem));
    const appliedBody = appliedDesignSystem.result.structuredContent as Record<string, unknown>;
    assert.deepEqual(appliedBody, {
      catalogId: 'design-system:stripe',
      projectId: 'design-1',
      designSystemId: 'stripe',
      files: ['DESIGN.md', 'tokens.css', 'index.html'],
      linkedEntry: 'index.html',
      revision: 'rev-d2',
    });
    assert.equal('tokensCss' in appliedBody, false);
    assert.equal('designMd' in appliedBody, false);
    assert.equal('content' in appliedBody, false);
    assert.ok(JSON.stringify(appliedBody).length < 1_000);
    assert.equal(applyDesignSystemCalls.length, 1);
    assert.deepEqual(applyDesignSystemCalls[0].call, {
      projectId: 'design-1',
      designSystemId: 'stripe',
      requestId: 'req-ds-1',
      revisions: { single: 'rev-42' },
    });

    const appliedDesignSystemWithRevision = await callTool(app, token, 'opendesign_asset_write', {
      action: 'acquire_catalog',
      catalogId: 'design-system:stripe',
      requestId: 'req-ds-2',
      params: { projectId: 'design-1', expectedRevision: 'rev-d1' },
    });
    assert.notEqual(appliedDesignSystemWithRevision.result.isError, true, JSON.stringify(appliedDesignSystemWithRevision));
    assert.equal(applyDesignSystemCalls.length, 2);
    assert.deepEqual(applyDesignSystemCalls[1].call, {
      projectId: 'design-1',
      designSystemId: 'stripe',
      requestId: 'req-ds-2',
      expectedRevision: 'rev-d1',
      revisions: { single: 'rev-42' },
    });

    const badExpectedRevision = await callTool(app, token, 'opendesign_asset_write', {
      action: 'acquire_catalog',
      catalogId: 'design-system:stripe',
      params: { projectId: 'design-1', expectedRevision: '   ' },
    });
    assert.equal(badExpectedRevision.result.isError, true);
    assert.equal(badExpectedRevision.result.structuredContent.error?.status, 400);
    assert.equal(applyDesignSystemCalls.length, 2);

    const badDesignSystemId = await callTool(app, token, 'opendesign_asset_write', {
      action: 'acquire_catalog',
      catalogId: 'design-system:../evil',
      params: { projectId: 'design-1' },
    });
    assert.equal(badDesignSystemId.result.isError, true);
    assert.equal(badDesignSystemId.result.structuredContent.error?.status, 400);

    const missingDesignProjectId = await callTool(app, token, 'opendesign_asset_write', {
      action: 'acquire_catalog',
      catalogId: 'design-system:stripe',
      params: {},
    });
    assert.equal(missingDesignProjectId.result.isError, true);
    assert.equal(missingDesignProjectId.result.structuredContent.error?.status, 400);

    // Reject local host filesystem paths with LOCAL_PATH_UNSUPPORTED_IN_CLOUD and reject traversal paths
    for (const bad of [
      { action: 'import', sourcePath: '/etc/passwd' },
      { action: 'import', params: { sourcePath: '/tmp/local.png' } },
    ]) {
      const rejected = await callTool(app, token, 'opendesign_asset_write', bad, null);
      assert.equal(rejected.result.isError, true);
      assert.equal(rejected.result.structuredContent.error?.code, 'LOCAL_PATH_UNSUPPORTED_IN_CLOUD');
    }
    const traversal = await callTool(app, token, 'opendesign_asset_write', {
      action: 'import', params: { projectId: GAME_ID, path: 'assets/../secret.png' },
    });
    assert.equal(traversal.result.isError, true);
    assert.equal(traversal.result.structuredContent.error?.status, 400);

    // brand_kit_write returns honest 501 P2 deferred
    const bkWrite = await callTool(app, token, 'opendesign_asset_write', {
      action: 'brand_kit_write', operation: 'create', requestId: 'req-bk-1',
    }, null);
    assert.equal(bkWrite.result.isError, true);
    assert.equal(bkWrite.result.structuredContent.error?.status, 501);

    // Viewer cannot mutate workspace assets or apply design systems (zero mutations executed)
    const viewer = setup({ role: 'viewer' });
    const viewerWrite = await callTool(viewer.app, viewer.token, 'opendesign_asset_write', {
      action: 'update', assetId: SAMPLE_ASSET_ID, name: 'Blocked',
    }, null);
    assert.equal(viewerWrite.result.isError, true);
    assert.equal(viewerWrite.result.structuredContent.error?.status, 403);
    assert.equal(viewer.assetCalls.length, 0);
    const viewerDesignSystem = await callTool(viewer.app, viewer.token, 'opendesign_asset_write', {
      action: 'acquire_catalog', catalogId: 'design-system:stripe', params: { projectId: 'design-1' },
    }, null);
    assert.equal(viewerDesignSystem.result.isError, true);
    assert.equal(viewerDesignSystem.result.structuredContent.error?.status, 403);
    assert.equal(viewer.applyDesignSystemCalls.length, 0);
    assert.equal(SAMPLE_VERSION_ID.length, 36);
  });

  it('advertises design list/get and returns only the mounted project identity and access', async () => {
    const { app, token, dispatcher, claims, bridgeCalls } = setup();
    const name = 'opendesign_project_read';
    const listed = await rpc(app, { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }, { Authorization: `Bearer ${token}` });
    const { result } = await listed.json() as { result: { tools: Array<Record<string, any>> } };
    const tool = result.tools.find(item => item.name === name)!;
    assert.ok(tool.inputSchema.properties.studio.enum.includes('design'));
    assert.match(tool.description, /Design: action=list.*action=get/);
    assert.equal(tool.annotations.readOnlyHint, true);
    const args = { studio: 'design', action: 'get', projectId: 'design-new' };
    const read = await callTool(app, token, name, args, null);
    assert.deepEqual(read.result.structuredContent, {
      studio: 'design', projectId: 'design-new', access: 'rw',
      mount: { path: '/workspace/projects/design-new/', writable: true },
    });
    const missing = await callTool(app, token, name, { studio: 'design', action: 'get' }, null);
    assert.equal(missing.result.structuredContent.error?.status, 400);
    const unmounted = await callTool(app, token, name, { ...args, projectId: 'unmounted-design' }, null);
    assert.equal(unmounted.result.structuredContent.error?.status, 403);
    assert.equal(unmounted.result.structuredContent.error?.details?.legacyCode, 'project_not_mounted');
    const denied = await dispatcher.dispatch(name, args, { supportsMcpAppsUi: false, auth: {
      workspaceId: claims.workspaceId, userId: claims.userId, role: 'editor', authMode: 'oidc', authMethod: 'pilot_turn',
      scopes: ['mcp:tools'], pilotTurn: claims,
    } });
    assert.equal(denied.isError, true);
    assert.match(JSON.stringify(denied.structuredContent), /projects:read/);
    assert.equal(bridgeCalls.length, 0);
  });

  it('supports game project_read list/versions and cloud_web read-only publish status while blocking direct public link writes', async () => {
    const { app, token, publicationStatusCalls } = setup();

    // Game list (no projectId) and versions (requires projectId)
    const gameList = await callTool(app, token, 'opendesign_project_read', { studio: 'game', action: 'list', limit: 10 }, null);
    assert.notEqual(gameList.result.isError, true, JSON.stringify(gameList));
    const listBody = gameList.result.structuredContent as Record<string, any>;
    assert.equal(listBody.studio, 'game');
    assert.equal(listBody.games.length, 1);
    assert.equal(listBody.games[0].projectId, GAME_ID);

    const gameVersions = await callTool(app, token, 'opendesign_project_read', { ...project, action: 'versions' });
    assert.notEqual(gameVersions.result.isError, true, JSON.stringify(gameVersions));
    assert.deepEqual(gameVersions.result.structuredContent, {
      studio: 'game',
      projectId: GAME_ID,
      versioningSupported: false,
      currentRevision: 'rev-42',
      versions: [{ versionId: 'rev-42', revision: 'rev-42', current: true }],
    });

    // cloud_web status & deploy_status succeed for mounted games; unmounted game returns 403
    for (const action of ['status', 'deploy_status'] as const) {
      const pubStatus = await callTool(app, token, 'opendesign_publish', { ...project, target: 'cloud_web', action }, null);
      assert.notEqual(pubStatus.result.isError, true, JSON.stringify(pubStatus));
      assert.equal((pubStatus.result.structuredContent as Record<string, any>).target, 'cloud_web');
    }
    assert.equal(publicationStatusCalls.length, 2);

    const unmountedStatus = await callTool(app, token, 'opendesign_publish', {
      studio: 'game', projectId: 'other-game', target: 'cloud_web', action: 'status',
    }, null);
    assert.equal(unmountedStatus.result.isError, true);
    assert.equal(unmountedStatus.result.structuredContent.error?.status, 403);

    // Mounted Design projects also support read-only cloud_web status while blocking unmounted reads and direct writes (OPEND-6932)
    const designStatus = await callTool(app, token, 'opendesign_publish', {
      studio: 'design', projectId: 'design-1', target: 'cloud_web', action: 'status',
    }, null);
    assert.notEqual(designStatus.result.isError, true, JSON.stringify(designStatus));
    assert.equal((designStatus.result.structuredContent as Record<string, any>).studio, 'design');
    assert.equal((designStatus.result.structuredContent as Record<string, any>).targetKind, 'design');
    assert.equal(publicationStatusCalls.some(entry => entry.gameId === 'design:design-1'), true);

    const unmountedDesignStatus = await callTool(app, token, 'opendesign_publish', {
      studio: 'design', projectId: 'unmounted-design', target: 'cloud_web', action: 'status',
    }, null);
    assert.equal(unmountedDesignStatus.result.isError, true);
    assert.equal(unmountedDesignStatus.result.structuredContent.error?.status, 403);

    const blockedDesignPublish = await callTool(app, token, 'opendesign_publish', {
      studio: 'design', projectId: 'design-1', target: 'cloud_web', action: 'publish',
    }, null);
    assert.equal(blockedDesignPublish.result.isError, true);
    assert.equal(blockedDesignPublish.result.structuredContent.error?.status, 403);
    assert.equal(blockedDesignPublish.result.structuredContent.error?.code, 'CLOUD_PUBLISH_REQUIRES_STUDIO_APPROVAL');

    // local_market is game-only (400), and missing getDesign fails closed with 503 instead of bypassing mount check
    const designLocalMarket = await callTool(app, token, 'opendesign_publish', {
      studio: 'design', projectId: 'design-1', target: 'local_market', action: 'publish',
    }, null);
    assert.equal(designLocalMarket.result.isError, true);
    assert.equal(designLocalMarket.result.structuredContent.error?.status, 400);

    const withoutDesignMountPort = setup({ omitGetDesign: true });
    const failClosedDesignStatus = await callTool(withoutDesignMountPort.app, withoutDesignMountPort.token, 'opendesign_publish', {
      studio: 'design', projectId: 'design-1', target: 'cloud_web', action: 'status',
    }, null);
    assert.equal(failClosedDesignStatus.result.isError, true);
    assert.equal(failClosedDesignStatus.result.structuredContent.error?.status, 503);
    assert.equal(withoutDesignMountPort.publicationStatusCalls.length, 0);

    // Mutating cloud_web publish/deploy/unpublish is strictly blocked (Studio Publish approval required)
    for (const action of ['publish', 'deploy', 'unpublish'] as const) {
      const blocked = await callTool(app, token, 'opendesign_publish', { ...project, target: 'cloud_web', action }, null);
      assert.equal(blocked.result.isError, true, action);
      assert.equal(blocked.result.structuredContent.error?.status, 403, action);
      assert.equal(blocked.result.structuredContent.error?.code, 'CLOUD_PUBLISH_REQUIRES_STUDIO_APPROVAL', action);
    }

    // wechat_minigame stays excluded in cloud
    const wechat = await callTool(app, token, 'opendesign_publish', { ...project, target: 'wechat_minigame', action: 'status' }, null);
    assert.equal(wechat.result.isError, true);
    assert.equal(wechat.result.structuredContent.error?.status, 400);
  });

  it('forwards explicit runtimeKits (normalizing optional game-kit: prefixes) on game create', async () => {
    const { app, token, creations } = setup();
    const created = await callTool(app, token, 'opendesign_project_write', {
      studio: 'game',
      action: 'create',
      requestId: 'req-kits-1',
      prompt: 'Build a 3D boss arena',
      style: '3d',
      runtimeKits: ['three-3d', 'game-kit:safe-audio'],
    }, null);
    assert.notEqual(created.result.isError, true, JSON.stringify(created));
    assert.deepEqual((creations.at(-1)?.call as any)?.fields?.runtimeKits, ['three-3d', 'safe-audio']);
  });

  it('exposes update_meta description/controls in Pilot schema, normalizes i18n.default hints, and gives actionable errors (OPEND-6887)', async () => {
    const { app, token, bridgeCalls, creations, motionCalls } = setup();

    // tools/list schema advertises top-level description/controls and documents i18n locale-map shape.
    const listedRes = await rpc(app, { jsonrpc: '2.0', id: 10, method: 'tools/list', params: {} }, { Authorization: `Bearer ${token}` });
    assert.equal(listedRes.status, 200);
    const listedBody = (await listedRes.json()) as { result: { tools: Array<Record<string, any>> } };
    const projectWrite = listedBody.result.tools.find(t => t.name === 'opendesign_project_write')!;
    assert.ok(projectWrite);
    assert.ok(projectWrite.inputSchema.properties.description);
    assert.ok(projectWrite.inputSchema.properties.controls);
    assert.match(projectWrite.description, /i18n: \{"zh-CN"/);

    // Flat description/controls + gameplayScreenshots + i18n with stray string `default` succeeds in one hop.
    const metaWithDefault = await callTool(app, token, 'opendesign_project_write', {
      ...project,
      action: 'update_meta',
      title: 'Neon Tap',
      description: 'Minimal neon circle tapper.',
      controls: 'Click or tap glowing circles.',
      gameplayScreenshots: ['assets/play.jpg'],
      i18n: {
        default: 'en',
        'zh-CN': { title: '霓虹点点', description: '极简霓虹点圆小游戏。', controls: '点击发光圆圈。' },
      },
    }, null);
    assert.notEqual(metaWithDefault.result.isError, true, JSON.stringify(metaWithDefault));
    assert.equal(bridgeCalls.length, 1);
    assert.equal(bridgeCalls[0].call.name, 'openmotion_game_update_meta');
    assert.deepEqual(bridgeCalls[0].call.args, {
      id: GAME_ID,
      title: 'Neon Tap',
      description: 'Minimal neon circle tapper.',
      controls: 'Click or tap glowing circles.',
      gameplayScreenshots: ['assets/play.jpg'],
      i18n: {
        'zh-CN': { title: '霓虹点点', description: '极简霓虹点圆小游戏。', controls: '点击发光圆圈。' },
      },
    });

    // i18n containing only a string `default` hint (including mixed-case `Default`) is stripped cleanly without failing.
    const metaDefaultOnly = await callTool(app, token, 'opendesign_project_write', {
      ...project,
      action: 'update_meta',
      title: 'Neon Tap',
      params: { description: 'Tap circles fast.', i18n: { Default: 'en' } },
    }, null);
    assert.notEqual(metaDefaultOnly.result.isError, true, JSON.stringify(metaDefaultOnly));
    assert.equal(bridgeCalls.length, 2);
    assert.deepEqual(bridgeCalls[1].call.args, {
      id: GAME_ID,
      title: 'Neon Tap',
      description: 'Tap circles fast.',
    });

    // Explicit `params: null` alongside top-level description/controls hoists cleanly instead of failing.
    const metaNullParams = await callTool(app, token, 'opendesign_project_write', {
      ...project,
      action: 'update_meta',
      title: 'Neon Tap',
      description: 'Tap circles with null params.',
      controls: 'Click or tap.',
      params: null,
    }, null);
    assert.notEqual(metaNullParams.result.isError, true, JSON.stringify(metaNullParams));
    assert.equal(bridgeCalls.length, 3);
    assert.deepEqual(bridgeCalls[2].call.args, {
      id: GAME_ID,
      title: 'Neon Tap',
      description: 'Tap circles with null params.',
      controls: 'Click or tap.',
    });

    // Malformed i18n value still fails with an explicit BCP-47 locale-map example.
    const badI18n = await callTool(app, token, 'opendesign_project_write', {
      ...project,
      action: 'update_meta',
      params: { i18n: { 'zh-CN': '霓虹点点' } },
    }, null);
    assert.equal(badI18n.result.isError, true);
    assert.equal(badI18n.result.structuredContent.error?.status, 400);
    assert.match(JSON.stringify(badI18n.result.structuredContent), /BCP-47 locale map/);

    // Conflicting top-level and params description fails with an explicit conflict message (not unknown field).
    const conflict = await callTool(app, token, 'opendesign_project_write', {
      ...project,
      action: 'update_meta',
      description: 'Top description',
      params: { description: 'Nested description' },
    }, null);
    assert.equal(conflict.result.isError, true);
    assert.equal(conflict.result.structuredContent.error?.status, 400);
    assert.match(String((conflict.result.structuredContent.error as { message?: string } | undefined)?.message ?? ''), /Conflicting top-level and params values/i);

    // Non-object params alongside top-level description reports `arguments.params must be an object` (not unknown description).
    const badParamsWithDesc = await callTool(app, token, 'opendesign_project_write', {
      ...project,
      action: 'update_meta',
      description: 'Top description',
      params: 'not-an-object',
    }, null);
    assert.equal(badParamsWithDesc.result.isError, true);
    assert.equal(badParamsWithDesc.result.structuredContent.error?.status, 400);
    assert.match(String((badParamsWithDesc.result.structuredContent.error as { message?: string } | undefined)?.message ?? ''), /arguments\.params must be an object/);

    // Passing description/controls to set_status or duplicate rejects with accurate scope guidance.
    const setStatusWithDesc = await callTool(app, token, 'opendesign_project_write', {
      ...project,
      action: 'set_status',
      status: 'ready',
      description: 'Invalid on set_status',
    }, null);
    assert.equal(setStatusWithDesc.result.isError, true);
    assert.equal(setStatusWithDesc.result.structuredContent.error?.status, 400);
    assert.match(String((setStatusWithDesc.result.structuredContent.error as { message?: string } | undefined)?.message ?? ''), /only supported on studio="game" action="update_meta"/);

    const dupWithControls = await callTool(app, token, 'opendesign_project_write', {
      ...project,
      action: 'duplicate',
      requestId: 'req-dup-controls',
      controls: 'Invalid on duplicate',
    }, null);
    assert.equal(dupWithControls.result.isError, true);
    assert.equal(dupWithControls.result.structuredContent.error?.status, 400);
    const dupMsg = String((dupWithControls.result.structuredContent.error as { message?: string } | undefined)?.message ?? '');
    assert.match(dupMsg, /action="duplicate"/);
    assert.match(dupMsg, /duplicate the game/i);
    assert.doesNotMatch(dupMsg, /create the game/i);

    // Passing description/controls to create rejects with actionable guidance pointing to update_meta.
    const createWithDesc = await callTool(app, token, 'opendesign_project_write', {
      studio: 'game',
      action: 'create',
      requestId: 'req-create-desc',
      prompt: 'Neon circle tapper',
      description: 'Should be rejected on create',
    }, null);
    assert.equal(createWithDesc.result.isError, true);
    assert.equal(createWithDesc.result.structuredContent.error?.status, 400);
    assert.match(String((createWithDesc.result.structuredContent.error as { message?: string } | undefined)?.message ?? ''), /action="update_meta"/);
    assert.equal(creations.length, 0);

    // Motion studio rejects game-only description/controls fields instead of silently dropping them.
    const motionWithDesc = await callTool(app, token, 'opendesign_project_write', {
      studio: 'motion',
      action: 'create',
      requestId: 'req-motion-desc',
      projectType: 'natural_language',
      title: 'Promo',
      requirements: '10s teaser',
      description: 'Not valid on motion',
    }, null);
    assert.equal(motionWithDesc.result.isError, true);
    assert.equal(motionWithDesc.result.structuredContent.error?.status, 400);
    assert.equal(motionCalls.length, 0);
  });

  it('propagates verified AMR workspaceMemberId, role, lifecycleState, and appUserId onto Pilot turn AuthContext', async () => {
    const { app, token, motionCalls } = setup({
      amr: async () => amrWorkspace('writable'),
    });
    const res = await callTool(app, token, 'opendesign_project_read', {
      studio: 'motion',
      action: 'get',
      projectId: 'proj-1',
    }, null);
    assert.notEqual(res.result.isError, true, JSON.stringify(res.result.structuredContent));
    assert.equal(motionCalls.length, 1);
    const turnAuth = motionCalls[0].auth;
    assert.equal(turnAuth.amrWorkspaceMemberId, 'member-1');
    assert.equal(turnAuth.amrWorkspaceRole, 'member');
    assert.equal(turnAuth.amrWorkspaceLifecycleState, 'active');
    assert.equal(turnAuth.appUserId, 'app-1');
    assert.equal(turnAuth.externalWorkspaceId, 'amr-ws-1');
  });
});

for (const action of ['publish', 'deploy', 'submit', 'withdraw']) {
  it(`requires Studio approval for HTML ${action} before service writes`, async () => {
    let writes = 0;
    const write = async () => { writes++; return {}; };
    const htmlCommunity = {
      uploadAndDeploy: write, createSubmission: write, withdrawSubmission: write,
    } as unknown as import('../../src/services/html-community/service.ts').HtmlCommunityService;
    const { app, token } = setup({ htmlCommunity });
    const { result } = await callTool(app, token, 'opendesign_publish', {
      target: ['publish', 'deploy'].includes(action) ? 'cloud_web' : 'html_community',
      action, params: { targetKind: 'html', submissionId: 'example' },
    }, null);
    assert.equal(writes, 0);
    assert.equal(result.structuredContent.error?.status, 403);
    assert.equal(result.structuredContent.error?.code, 'CLOUD_PUBLISH_REQUIRES_STUDIO_APPROVAL');
  });
}

it('advertises and dispatches Explore catalog and account reads without a mounted project', async () => {
  const calls: string[] = [];
  const htmlCommunity = {
    async getFeed() { calls.push('search'); return { items: [] }; },
    async getItem() { calls.push('get'); return { item: { id: 'example' } }; },
    async getProfile() { calls.push('list'); return { publications: [] }; },
  } as unknown as import('../../src/services/html-community/service.ts').HtmlCommunityService;
  const { app, token } = setup({ htmlCommunity });
  const discovery = await rpc(app, { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }, { Authorization: `Bearer ${token}` });
  const { result: { tools } } = await discovery.json() as { result: { tools: ReturnType<typeof pilotTurnTools> } };
  const reads = [
    ['opendesign_catalog', { kind: 'html_community', action: 'search', query: 'orbit' }],
    ['opendesign_catalog', { kind: 'html_community', action: 'get', id: 'example' }],
    ['opendesign_publish', { target: 'html_community', action: 'list' }],
    ['opendesign_publish', { target: 'html_community', action: 'status' }],
  ] as const;
  const results = [];
  for (const [name, args] of reads) {
    const { result } = await callTool(app, token, name, args, null);
    results.push(result.structuredContent.error?.code ?? 'ok');
  }
  assert.deepEqual(results, ['ok', 'ok', 'ok', 'ok']);
  assert.deepEqual(calls, ['search', 'get', 'list', 'list']);
  for (const [name, args] of reads) {
    validateInput(tools.find(tool => tool.name === name)!.inputSchema, args);
  }
  const publish = tools.find(tool => tool.name === 'opendesign_publish')!;
  assert.throws(() => validateInput(publish.inputSchema, { target: 'local_market', action: 'publish' }));
});

it('keeps the standard Pilot catalog and publication schema when community is disabled', async () => {
  const { app, token } = setup({ htmlCommunityEnabled: false });
  const response = await rpc(app, { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }, { Authorization: `Bearer ${token}` });
  const { result: { tools } } = await response.json() as { result: { tools: ReturnType<typeof pilotTurnTools> } };
  const catalog = tools.find(tool => tool.name === 'opendesign_catalog')!;
  const publish = tools.find(tool => tool.name === 'opendesign_publish')!;
  assert.doesNotMatch(JSON.stringify([catalog, publish]), /html_community|Explore HTML/);
  assert.throws(() => validateInput(catalog.inputSchema, { kind: 'html_community', action: 'list' }));
  assert.throws(() => validateInput(publish.inputSchema, { target: 'html_community', action: 'list' }));
  validateInput(publish.inputSchema, { target: 'cloud_web', action: 'status', studio: 'game', projectId: GAME_ID });
});

it('uses the same account plan for Pilot discovery and publication reads', async () => {
  const plans: string[] = [];
  const htmlCommunity = {
    async getFeed(viewer: { plan: string }) { plans.push(viewer.plan); return { items: [] }; },
    async getProfile(viewer: { plan: string }) { plans.push(viewer.plan); return { publications: [] }; },
  } as unknown as import('../../src/services/html-community/service.ts').HtmlCommunityService;
  const { app, token } = setup({ htmlCommunity, billingPlan: 'plus' });
  await callTool(app, token, 'opendesign_catalog', { kind: 'html_community', action: 'list' }, null);
  await callTool(app, token, 'opendesign_publish', { target: 'html_community', action: 'list' }, null);
  assert.deepEqual(plans, ['plus', 'plus']);
});
