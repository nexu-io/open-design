import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AuthContext, WorkspaceRole } from '../../src/contracts/auth.ts';
import { InMemoryAuthStore } from '../../src/auth/index.ts';
import { signPilotTurnToken, type PilotShelfRevisions, type PilotTurnClaims } from '../../src/auth/pilot-turn-token.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { InMemoryMcpSessionStore, McpToolDispatcher, createMcpHttpRoutes } from '../../src/mcp/index.ts';
import { normalizePilotAssetReadArgs } from '../../src/mcp/pilot-kernel-arg-normalization.ts';
import type { CloudAssetIndexCall } from '../../src/mcp/tool-dispatcher.ts';
import {
  extractParamsToTopLevel,
  inferGameCustomizeSubAction,
} from '../../shared/kernel-arg-normalization.ts';
import { kernelToolAnnotations } from '../../shared/opendesign-kernel-tools.ts';
import { classifySuperAgentTool } from '../../shared/super-agent.ts';
import { ToolInputError } from '../../shared/tool-input-error.ts';

const SECRET = '0'.repeat(32);
const GAME_ID = 'game-1';
const SAMPLE_ASSET_ID = '00000000-0000-4000-8000-000000000a01';
const SAMPLE_VERSION_ID = '00000000-0000-4000-8000-000000000b01';
const GAME_PROJECT = { studio: 'game', projectId: GAME_ID };

type RpcToolResponse = {
  result: {
    isError?: boolean;
    structuredContent: Record<string, unknown> & {
      error?: { code: string; status: number; applied?: unknown; details?: Record<string, unknown> };
    };
  };
};

function createHarness(role: WorkspaceRole = 'owner') {
  const config = parseConfig({
    APP_PRODUCT: 'opengame',
    NODE_ENV: 'test',
    WORKER_ROLE: 'api',
    APP_PUBLIC_ORIGIN: 'https://motion.example.test',
    AUTH_MODE: 'oidc',
    PAT_AUTH_ENABLED: 'true',
    OIDC_ISSUER: 'https://idp.example.test',
    OIDC_CLIENT_ID: 'openmotion-cloud',
    SESSION_SECRET: SECRET,
    MODEL_GATEWAY_MODE: 'mock',
    DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion',
    REDIS_URL: 'redis://127.0.0.1:6379',
  });
  const store = new InMemoryAuthStore();
  const tenant = store.seedWorkspace({ displayName: 'Tolerance Tester', role });
  const claims: PilotTurnClaims = {
    workspaceId: tenant.workspace.id,
    userId: tenant.user.id,
    chatId: 'chat-tol-1',
    turnId: 'turn-tol-1',
  };
  store.pilotTurnGrants.set(claims.turnId, {
    ...claims,
    refreshNonceHash: '0'.repeat(64),
    generation: 0,
    rotatedAt: null,
    expiresAt: new Date(Date.now() + 3_600_000),
    revokedAt: null,
    createdAt: new Date(),
  });

  const bridgeCalls: Array<{ name: string; args: Record<string, unknown>; write: boolean }> = [];
  const motionCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const assetCalls: Array<{ action: string; args: Record<string, unknown> }> = [];
  const indexCalls: CloudAssetIndexCall[] = [];

  const recordMotion = (name: string) => async (_auth: AuthContext, args: Record<string, unknown>) => {
    motionCalls.push({ name, args });
    return { ok: true, name };
  };

  const dispatcher = new McpToolDispatcher(config, {
    projects: {
      getProject: recordMotion('getProject'),
      createProject: recordMotion('createProject'),
      editProject: recordMotion('editProject'),
      openPreview: recordMotion('openPreview'),
      manageProject: recordMotion('manageProject'),
    },
    versions: {
      listVersions: recordMotion('listVersions'),
      restoreVersion: recordMotion('restoreVersion'),
    },
    exports: {
      exportRequest: recordMotion('exportRequest'),
      exportCancel: recordMotion('exportCancel'),
    },
    assets: {
      async handleAssetsUse(_auth, args) {
        assetCalls.push({ action: String(args.action ?? ''), args });
        if (args.action === 'list') {
          return { assets: [{ id: SAMPLE_ASSET_ID, name: 'Hero Sprite', modality: 'image', currentVersionId: SAMPLE_VERSION_ID, versions: [] }], total: 1, nextOffset: null };
        }
        if (args.action === 'get') {
          return {
            asset: { id: String(args.assetId ?? SAMPLE_ASSET_ID), name: 'Hero Sprite', modality: 'image', currentVersionId: SAMPLE_VERSION_ID, versions: [{ id: SAMPLE_VERSION_ID, mimeType: 'image/png' }] },
            version: { id: SAMPLE_VERSION_ID, mimeType: 'image/png' },
          };
        }
        if (args.action === 'update') {
          return { asset: { id: args.assetId, ...(args.changes as Record<string, unknown>) } };
        }
        throw new CloudError('INVALID_ARGUMENT', `Unexpected asset action ${String(args.action)}`, { status: 400 });
      },
      async importFromPublicUrl(_auth, input) {
        assetCalls.push({ action: 'importFromPublicUrl', args: input as unknown as Record<string, unknown> });
        return { jobId: 'ingest-1', state: 'queued', url: input.url, name: input.name };
      },
    },
    pilotGames: {
      async callGameTool(_claims, call: { gameId: string; name: string; args: Record<string, unknown>; write: boolean; revisions: PilotShelfRevisions }) {
        bridgeCalls.push({ name: call.name, args: call.args, write: call.write });
        return { id: call.args.id, revision: call.revisions.single ?? null, ok: true };
      },
      async createGame() {
        return { studio: 'game', projectId: 'game-new', mount: { path: '/workspace/projects/game-new/', writable: true } };
      },
      async createDesign() {
        return { studio: 'design', projectId: 'design-new', mount: { path: '/workspace/projects/design-new/', writable: true } };
      },
      async listGames() {
        return { studio: 'game', total: 0, games: [], nextCursor: null };
      },
      async getGameVersions(_claims, call) {
        return { studio: 'game', projectId: call.gameId, versioningSupported: false, currentRevision: null, versions: [] };
      },
      async indexGameAssets(_claims, call) {
        indexCalls.push(call);
        if (call.outputPath !== undefined) {
          return { source: 'conversation_outputs', queued: 1, receipts: [{ path: call.outputPath, status: 'pending', jobId: 'shelfidx__' + 'a'.repeat(64) }] };
        }
        return { studio: 'game', projectId: call.gameId, revision: call.revisions.single ?? 'rev-42', indexedPaths: call.paths ? [...call.paths] : [], queued: call.paths?.length ?? 0 };
      },
    },
  });

  const app = createMcpHttpRoutes({
    config,
    dispatcher,
    sessionStore: new InMemoryMcpSessionStore(),
    auth: {
      config,
      store,
      isPilotTurnActive: async () => true,
      stopPilotTurn: async () => {},
    },
  });
  const token = signPilotTurnToken(claims, SECRET, { ttlSec: 3600 });

  async function invoke(name: string, args: Record<string, unknown>, revision: string | null = 'rev-42'): Promise<RpcToolResponse> {
    const res = await app.request('https://motion.example.test/mcp', {
      method: 'POST',
      headers: {
        Host: 'motion.example.test',
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${token}`,
        ...(revision === null ? {} : { 'X-Shelf-Revision': revision }),
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    assert.equal(res.status, 200);
    return (await res.json()) as RpcToolResponse;
  }

  return { invoke, bridgeCalls, motionCalls, assetCalls, indexCalls };
}

describe('Cloud Pilot Kernel argument tolerance and conflict guards (OPEND-7937)', () => {
  it('tolerates flat/nested Game composite actions while enforcing read/write scopes and rejecting conflicts', async () => {
    const { invoke, bridgeCalls } = createHarness();

    const flatCustomizeGet = await invoke('opendesign_studio_action', { ...GAME_PROJECT, action: 'customize', subAction: 'get' }, null);
    assert.notEqual(flatCustomizeGet.result.isError, true, JSON.stringify(flatCustomizeGet));
    assert.deepEqual(bridgeCalls.at(-1)?.args, { id: GAME_ID, subAction: 'get' });
    assert.equal(bridgeCalls.at(-1)?.write, false);

    const inferredCustomizeGet = await invoke('opendesign_studio_action', { ...GAME_PROJECT, action: 'customize' }, null);
    assert.notEqual(inferredCustomizeGet.result.isError, true, JSON.stringify(inferredCustomizeGet));
    assert.deepEqual(bridgeCalls.at(-1)?.args, { id: GAME_ID, subAction: 'get' });
    assert.equal(bridgeCalls.at(-1)?.write, false);

    const aliasCustomizeGet = await invoke('opendesign_studio_action', { ...GAME_PROJECT, action: 'customize', params: { action: 'get' } }, null);
    assert.notEqual(aliasCustomizeGet.result.isError, true, JSON.stringify(aliasCustomizeGet));
    assert.deepEqual(bridgeCalls.at(-1)?.args, { id: GAME_ID, subAction: 'get' });
    assert.equal(bridgeCalls.at(-1)?.write, false);

    const inferredCustomizeSave = await invoke('opendesign_studio_action', {
      ...GAME_PROJECT, action: 'customize', customization: { themeId: 'neon' }, shelfRevision: 'rev-7',
    }, null);
    assert.notEqual(inferredCustomizeSave.result.isError, true, JSON.stringify(inferredCustomizeSave));
    assert.deepEqual(bridgeCalls.at(-1)?.args, { id: GAME_ID, subAction: 'save', customization: { themeId: 'neon' }, shelfRevision: 'rev-7' });
    assert.equal(bridgeCalls.at(-1)?.write, true);

    const flatSearchProps = await invoke('opendesign_studio_action', { ...GAME_PROJECT, action: 'search_game_props', query: 'car' }, null);
    assert.notEqual(flatSearchProps.result.isError, true, JSON.stringify(flatSearchProps));
    assert.deepEqual(bridgeCalls.at(-1)?.args, { id: GAME_ID, query: 'car' });
    assert.equal(bridgeCalls.at(-1)?.write, false);

    const flatImportProp = await invoke('opendesign_studio_action', {
      ...GAME_PROJECT, action: 'import_game_prop', catalogId: 'opengame-kits:vehicles/drift_coupe', palette: 'ember',
    }, null);
    assert.notEqual(flatImportProp.result.isError, true, JSON.stringify(flatImportProp));
    assert.deepEqual(bridgeCalls.at(-1)?.args, { id: GAME_ID, catalogId: 'opengame-kits:vehicles/drift_coupe', palette: 'ember' });
    assert.equal(bridgeCalls.at(-1)?.write, true);

    const countBeforeBad = bridgeCalls.length;
    for (const badArgs of [
      { ...GAME_PROJECT, action: 'customize', shelfRevision: 'rev-7' },
      { ...GAME_PROJECT, action: 'customize', params: { subAction: 'save', action: 'get' } },
      { ...GAME_PROJECT, action: 'customize', subAction: 'get', params: { subAction: 'save' } },
      { ...GAME_PROJECT, action: 'customize', subAction: 'get', params: 'not-an-object' },
      { ...GAME_PROJECT, action: 'search_game_props', query: 'car', params: { query: 'tree' } },
    ]) {
      const res = await invoke('opendesign_studio_action', badArgs, null);
      assert.equal(res.result.isError, true, `Expected error for ${JSON.stringify(badArgs)}`);
      assert.equal(res.result.structuredContent.error?.status, 400);
    }
    assert.equal(bridgeCalls.length, countBeforeBad);

    const viewer = createHarness('viewer');
    const viewerSave = await viewer.invoke('opendesign_studio_action', { ...GAME_PROJECT, action: 'customize', customization: { themeId: 'neon' } }, null);
    assert.equal(viewerSave.result.isError, true);
    assert.equal(viewerSave.result.structuredContent.error?.status, 403);
    assert.equal(viewerSave.result.structuredContent.error?.code, 'FORBIDDEN');
    assert.equal(viewer.bridgeCalls.length, 0);

    const viewerGet = await viewer.invoke('opendesign_studio_action', { ...GAME_PROJECT, action: 'customize' }, null);
    assert.notEqual(viewerGet.result.isError, true, JSON.stringify(viewerGet));
    assert.equal(viewer.bridgeCalls.length, 1);
  });

  it('tolerates flat/nested Motion composite actions and creates while rejecting conflicts and surface leaks', async () => {
    const { invoke, motionCalls } = createHarness();
    const rev = 'a'.repeat(64);

    const flatCanvas = await invoke('opendesign_studio_action', {
      studio: 'motion',
      id: 'proj-m1',
      action: 'canvas',
      params: { requestId: 'req-canvas-flat' },
      expectedRevision: rev,
      expectedVersionId: 'ver-1',
      compositionPath: 'index.html',
      ratio: '9:16',
      fit: 'contain',
      summary: 'Reframe vertical',
    }, null);
    assert.notEqual(flatCanvas.result.isError, true, JSON.stringify(flatCanvas));
    assert.equal(motionCalls.at(-1)?.name, 'editProject');
    assert.deepEqual(motionCalls.at(-1)?.args, {
      projectId: 'proj-m1',
      requestId: 'req-canvas-flat',
      expectedRevision: rev,
      expectedVersionId: 'ver-1',
      summary: 'Reframe vertical',
      canvas: { compositionPath: 'index.html', ratio: '9:16', fit: 'contain' },
    });

    const flatExport = await invoke('opendesign_studio_action', {
      studio: 'motion',
      projectId: 'proj-m1',
      action: 'export',
      requestId: 'req-export-flat',
      subAction: 'request',
      expectedRevision: rev,
      versionId: 'ver-1',
      audio: 'required',
    }, null);
    assert.notEqual(flatExport.result.isError, true, JSON.stringify(flatExport));
    assert.equal(motionCalls.at(-1)?.name, 'exportRequest');
    assert.equal(motionCalls.at(-1)?.args.audio, 'required');
    assert.equal(motionCalls.at(-1)?.args.action, 'request');

    const flatWorkRound = await invoke('opendesign_studio_action', {
      studio: 'motion',
      projectId: 'proj-m1',
      action: 'work_round',
      requestId: 'req-wr-flat',
      subAction: 'begin',
      mode: 'create',
      generation: true,
    }, null);
    assert.notEqual(flatWorkRound.result.isError, true, JSON.stringify(flatWorkRound));
    assert.equal(motionCalls.at(-1)?.name, 'openPreview');
    assert.equal(motionCalls.at(-1)?.args.action, 'begin');
    assert.equal(motionCalls.at(-1)?.args.mode, 'create');

    const templateCreate = await invoke('opendesign_project_write', {
      studio: 'motion',
      action: 'create',
      requestId: 'req-tpl-1',
      templateId: 'kinetic-type-intro',
    }, null);
    assert.notEqual(templateCreate.result.isError, true, JSON.stringify(templateCreate));
    assert.equal(motionCalls.at(-1)?.name, 'createProject');
    assert.equal('title' in (motionCalls.at(-1)?.args ?? {}), false);
    assert.equal('requirements' in (motionCalls.at(-1)?.args ?? {}), false);
    assert.equal(motionCalls.at(-1)?.args.projectType, 'template');
    assert.equal(motionCalls.at(-1)?.args.templateId, 'kinetic-type-intro');

    const longPrompt = 'Launch teaser\n\tfor   our new AI studio featuring neon typography and rapid product shots across multiple scenes today';
    const blankCreate = await invoke('opendesign_project_write', {
      studio: 'motion',
      action: 'create',
      requestId: 'req-blank-1',
      prompt: longPrompt,
    }, null);
    assert.notEqual(blankCreate.result.isError, true, JSON.stringify(blankCreate));
    const derivedTitle = String(motionCalls.at(-1)?.args.title ?? '');
    assert.ok(derivedTitle.length > 0 && derivedTitle.length <= 80);
    assert.doesNotMatch(derivedTitle, /[\x00-\x1f]/);
    assert.equal(motionCalls.at(-1)?.args.requirements, longPrompt);

    const nestedCreate = await invoke('opendesign_project_write', {
      studio: 'motion',
      action: 'create',
      params: { requestId: 'req-blank-2', prompt: 'Clean 10s product intro' },
    }, null);
    assert.notEqual(nestedCreate.result.isError, true, JSON.stringify(nestedCreate));
    assert.equal(motionCalls.at(-1)?.args.title, 'Clean 10s product intro');

    const flatUpdateMeta = await invoke('opendesign_project_write', {
      studio: 'motion',
      id: 'proj-m1',
      action: 'update_meta',
      title: 'Renamed Promo',
      expectedTitle: 'Old Promo',
    }, null);
    assert.notEqual(flatUpdateMeta.result.isError, true, JSON.stringify(flatUpdateMeta));
    assert.equal(motionCalls.at(-1)?.name, 'manageProject');
    assert.equal(motionCalls.at(-1)?.args.expectedTitle, 'Old Promo');

    const flatRestore = await invoke('opendesign_project_write', {
      studio: 'motion',
      id: 'proj-m1',
      action: 'restore_version',
      requestId: 'req-restore-1',
      versionId: 'ver-1',
      expectedRevision: rev,
      expectedVersionId: 'ver-2',
      presentation: 'background',
    }, null);
    assert.notEqual(flatRestore.result.isError, true, JSON.stringify(flatRestore));
    assert.equal(motionCalls.at(-1)?.name, 'restoreVersion');
    assert.equal(motionCalls.at(-1)?.args.presentation, 'background');

    const motionPresentAlias = await invoke('opendesign_present', {
      target: 'artifact',
      studio: 'motion',
      id: 'proj-m1',
    }, null);
    assert.notEqual(motionPresentAlias.result.isError, true, JSON.stringify(motionPresentAlias));
    assert.equal(motionCalls.at(-1)?.name, 'openPreview');
    assert.equal(motionCalls.at(-1)?.args.action, 'open');
    assert.equal(motionCalls.at(-1)?.args.projectId, 'proj-m1');

    const countBeforeBad = motionCalls.length;
    for (const [toolName, badArgs] of [
      ['opendesign_present', { target: 'artifact', studio: 'motion', projectId: 'proj-m1', id: 'proj-m2' }],
      ['opendesign_present', { target: 'workspace_surface', studio: 'motion', surface: 'templates', id: 'proj-m1' }],
      ['opendesign_studio_action', { studio: 'motion', projectId: 'proj-m1', action: 'export', requestId: 'req-a', params: { requestId: 'req-b', subAction: 'request' } }],
      ['opendesign_studio_action', { studio: 'motion', projectId: 'proj-m1', action: 'canvas', requestId: 'req-c', expectedRevision: rev, params: { expectedRevision: 'b'.repeat(64), expectedVersionId: 'v1', compositionPath: 'index.html', ratio: '9:16', fit: 'contain' } }],
      ['opendesign_studio_action', { studio: 'motion', projectId: 'proj-m1', action: 'work_round', projectId2: 'x' }],
      ['opendesign_studio_action', { studio: 'motion', projectId: 'proj-m1', action: 'work_round', target: 'providers', entry: 'agent_providers' }],
      ['opendesign_studio_action', { studio: 'motion', projectId: 'proj-m1', action: 'work_round', subAction: 'begin', params: { subAction: 'open' } }],
      ['opendesign_studio_action', { studio: 'motion', projectId: 'proj-m1', action: 'canvas', requestId: 'req-badp', params: 'not-an-object', ratio: '9:16' }],
      ['opendesign_project_write', { studio: 'motion', action: 'create', requestId: 'req-empty' }],
      ['opendesign_project_write', { studio: 'motion', action: 'create', requestId: 'req-a', params: { requestId: 'req-b', prompt: 'Conflict' } }],
      ['opendesign_project_write', { studio: 'motion', action: 'create', requestId: 'req-t', templateId: 't1', params: { templateId: 't2' } }],
      ['opendesign_project_write', { studio: 'motion', action: 'create', requestId: 'req-gd', prompt: 'X', guideDraft: { title: 'Dead' } }],
      ['opendesign_project_write', { studio: 'motion', projectId: 'proj-m1', action: 'update_meta', title: 'X', presentation: 'background' }],
      ['opendesign_file_write', { studio: 'motion', projectId: 'proj-m1', action: 'write', requestId: 'req-fw1', expectedRevision: rev, expectedVersionId: 'v1', files: [{ path: 'index.html', content: 'a' }], params: { expectedRevision: 'b'.repeat(64) } }],
    ] as const) {
      const res = await invoke(toolName, badArgs as Record<string, unknown>, null);
      assert.equal(res.result.isError, true, `Expected error for ${toolName} ${JSON.stringify(badArgs)}`);
      assert.equal(res.result.structuredContent.error?.status, 400);
    }
    assert.equal(motionCalls.length, countBeforeBad);
  });

  it('tolerates benign studio and flat/nested workspace asset args while rejecting projectId filter and conflicts', async () => {
    const { invoke, bridgeCalls, assetCalls, indexCalls } = createHarness();

    const assetReadStudio = await invoke('opendesign_asset_read', { studio: 'motion', action: 'list', params: { source: 'render', query: 'Launch' } }, null);
    assert.notEqual(assetReadStudio.result.isError, true, JSON.stringify(assetReadStudio));
    assert.deepEqual(assetCalls.at(-1)?.args, { action: 'list', source: 'render', query: 'Launch' });

    const assetReadAlias = await invoke('opendesign_asset_read', { studio: 'game', action: 'get', id: SAMPLE_ASSET_ID }, null);
    assert.notEqual(assetReadAlias.result.isError, true, JSON.stringify(assetReadAlias));
    assert.equal(assetCalls.at(-1)?.args.assetId, SAMPLE_ASSET_ID);

    const flatAssetImport = await invoke('opendesign_asset_write', { studio: 'game', action: 'import', projectId: GAME_ID, path: './assets/hero.png' });
    assert.notEqual(flatAssetImport.result.isError, true, JSON.stringify(flatAssetImport));
    assert.deepEqual(indexCalls.at(-1)?.paths, ['assets/hero.png']);

    const flatOutputsImport = await invoke('opendesign_asset_write', { studio: 'motion', action: 'import', source: 'conversation_outputs', path: 'assets/clip.mp4' });
    assert.notEqual(flatOutputsImport.result.isError, true, JSON.stringify(flatOutputsImport));
    assert.equal(indexCalls.at(-1)?.outputPath, 'assets/clip.mp4');
    const namedOutput = await invoke('opendesign_asset_write', {
      action: 'import', name: '金毛幼犬动起来', params: { source: 'conversation_outputs', path: 'assets/clip.mp4' },
    });
    assert.notEqual(namedOutput.result.isError, true, JSON.stringify(namedOutput));
    assert.equal(indexCalls.at(-1)?.displayName, '金毛幼犬动起来');
    assert.equal(indexCalls.at(-1)?.outputPath, 'assets/clip.mp4');

    const flatAssetUpdate = await invoke('opendesign_asset_write', { studio: 'motion', action: 'update', params: { assetId: SAMPLE_ASSET_ID }, trashed: true }, null);
    assert.notEqual(flatAssetUpdate.result.isError, true, JSON.stringify(flatAssetUpdate));
    assert.deepEqual(assetCalls.at(-1)?.args, { action: 'update', assetId: SAMPLE_ASSET_ID, changes: { trashed: true } });

    const flatAcquireProp = await invoke('opendesign_asset_write', {
      studio: 'game', action: 'acquire_catalog', catalogId: 'opengame-kits:vehicles/drift_coupe', projectId: GAME_ID, palette: 'ember',
    });
    assert.notEqual(flatAcquireProp.result.isError, true, JSON.stringify(flatAcquireProp));
    assert.equal(bridgeCalls.at(-1)?.name, 'openmotion_game_import_game_prop');

    const assetCountBeforeBad = assetCalls.length;
    const indexCountBeforeBad = indexCalls.length;
    assert.throws(
      () => normalizePilotAssetReadArgs({ action: 'list', projectId: GAME_ID }),
      (err: unknown) => err instanceof ToolInputError && err.invalid_field === 'projectId' && err.validation_rule === 'invalid_combination',
    );
    for (const [toolName, badArgs] of [
      ['opendesign_asset_read', { action: 'list', projectId: GAME_ID }],
      ['opendesign_asset_read', { action: 'list', params: { projectId: GAME_ID } }],
      ['opendesign_asset_read', { studio: 'invalid', action: 'list' }],
      ['opendesign_asset_read', { action: 'list', source: 'render', params: { source: 'game' } }],
      ['opendesign_asset_read', { action: 'list', params: { unknownFilter: 'x' } }],
      ['opendesign_asset_write', { studio: 'invalid', action: 'update', assetId: SAMPLE_ASSET_ID, name: 'X' }],
      ['opendesign_asset_write', { action: 'import', requestId: 'r1', params: { requestId: 'r2', url: 'https://assets.example.test/a.png' } }],
      ['opendesign_asset_write', { action: 'import', projectId: GAME_ID, params: { projectId: 'other-game', path: 'assets/a.png' } }],
      ['opendesign_asset_write', { action: 'import', sourcePath: '/tmp/local.png', projectId: GAME_ID }],
    ] as const) {
      const res = await invoke(toolName, badArgs as Record<string, unknown>, null);
      assert.equal(res.result.isError, true, `Expected error for ${toolName} ${JSON.stringify(badArgs)}`);
      assert.equal(res.result.structuredContent.error?.status, 400);
    }
    assert.equal(assetCalls.length, assetCountBeforeBad);
    assert.equal(indexCalls.length, indexCountBeforeBad);

    const viewer = createHarness('viewer');
    const viewerWrite = await viewer.invoke('opendesign_asset_write', { studio: 'motion', action: 'update', assetId: SAMPLE_ASSET_ID, trashed: true }, null);
    assert.equal(viewerWrite.result.isError, true);
    assert.equal(viewerWrite.result.structuredContent.error?.status, 403);
    assert.equal(viewer.assetCalls.length, 0);
  });

  it('keeps inferGameCustomizeSubAction, extractParamsToTopLevel, and readOnly classification synchronized', () => {
    assert.equal(inferGameCustomizeSubAction({}), 'get');
    assert.equal(inferGameCustomizeSubAction({ customization: { themeId: 'neon' } }), 'save');
    assert.equal(inferGameCustomizeSubAction({ shelfRevision: 'rev-1' }), undefined);
    assert.equal(inferGameCustomizeSubAction({ subAction: 'get' }), undefined);
    assert.equal(inferGameCustomizeSubAction({ action: 'save' }), undefined);

    assert.equal(kernelToolAnnotations('opendesign_studio_action', { studio: 'game', projectId: 'g1', action: 'customize' })?.readOnlyHint, true);
    assert.equal(kernelToolAnnotations('opendesign_studio_action', { studio: 'game', projectId: 'g1', action: 'customize', customization: { themeId: 'neon' } })?.readOnlyHint, false);
    assert.equal(kernelToolAnnotations('opendesign_studio_action', { studio: 'game', projectId: 'g1', action: 'customize', shelfRevision: 'rev-1' })?.readOnlyHint, false);

    assert.equal(classifySuperAgentTool('opendesign_studio_action', { studio: 'game', projectId: 'g1', action: 'customize' }).readOnly, true);
    assert.equal(classifySuperAgentTool('opendesign_studio_action', { studio: 'game', projectId: 'g1', action: 'customize', customization: { themeId: 'neon' } }).readOnly, false);
    assert.equal(classifySuperAgentTool('opendesign_studio_action', { studio: 'game', projectId: 'g1', action: 'customize', shelfRevision: 'rev-1' }).readOnly, false);

    const extracted: Record<string, unknown> = { params: { requestId: 'req-1', extra: 'keep' } };
    extractParamsToTopLevel(extracted, ['requestId'], { dropEmptyParams: true });
    assert.equal(extracted.requestId, 'req-1');
    assert.deepEqual(extracted.params, { extra: 'keep' });

    const emptied: Record<string, unknown> = { params: { id: 'item-1' } };
    extractParamsToTopLevel(emptied, ['id'], { dropEmptyParams: true });
    assert.equal(emptied.id, 'item-1');
    assert.equal('params' in emptied, false);

    const deduped: Record<string, unknown> = { files: [{ path: 'a.html', content: 'hi' }], params: { files: [{ path: 'a.html', content: 'hi' }] } };
    extractParamsToTopLevel(deduped, ['files']);
    assert.deepEqual(deduped.params, {});

    assert.throws(
      () => extractParamsToTopLevel({ requestId: 'req-1', params: { requestId: 'req-2' } }, ['requestId']),
      (err: unknown) => err instanceof ToolInputError && err.validation_rule === 'invalid_combination' && err.invalid_field === 'requestId',
    );
  });
});
