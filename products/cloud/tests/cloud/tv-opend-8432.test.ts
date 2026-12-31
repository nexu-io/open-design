import assert from 'node:assert/strict';
import test from 'node:test';
import type { TvInternalBindNodeAssetRequest } from '../../packages/opentv-contracts/index.ts';
import { dispatchPilotTvTool, type PilotTvPort } from '../../gateway/pilot/pilot-tv-kernel.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';

const WRITE_AUTH: AuthContext = {
  workspaceId: 'ws_1',
  userId: 'usr_1',
  role: 'editor',
  authMode: 'oidc',
  authMethod: 'pilot_turn',
  effectiveWriteAccess: 'writable',
  scopes: ['projects:read', 'projects:write', 'mcp:tools'],
  pilotTurn: { chatId: 'chat_1', turnId: 'turn_1' },
};

function makeStubPort(overrides: Partial<PilotTvPort> = {}): PilotTvPort {
  return {
    listProjects: async () => ({ projects: [] }),
    getCanvas: async (_actor, input) => ({
      projectId: input.projectId,
      canvasId: input.canvasId ?? 'canvas_main',
      name: 'Short Drama',
      revision: '7',
      graph: { nodes: [], edges: [] },
      embedPath: `/opentv-app/projects/${input.projectId}/canvas/canvas_main?cloud=1&embed=studio`,
    }),
    createProject: async () => { throw new Error('unused'); },
    authorCanvas: async () => { throw new Error('unused'); },
    previewQuote: async () => { throw new Error('unused'); },
    getQuoteStatus: async () => null,
    executeStageProduce: async () => { throw new Error('unused'); },
    bindNodeAsset: async (_actor, input) => ({
      projectId: input.projectId,
      canvasId: input.canvasId,
      nodeId: input.nodeId,
      revision: '8',
      assetId: input.assetId ?? 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      kind: input.kind ?? 'image',
      activeTakeIndex: 0,
      embedPath: `/opentv-app/projects/${input.projectId}/canvas/${input.canvasId}?cloud=1&embed=studio`,
    }),
    ...overrides,
  };
}

test('OPEND-8432: pilot-tv-kernel bind_node_asset auto-resolves canvasId, rejects external URLs at 0ms, and keeps canvas_author output guard intact', async () => {
  const captured: TvInternalBindNodeAssetRequest[] = [];
  const port = makeStubPort({
    bindNodeAsset: async (_actor, input) => {
      captured.push(input);
      return {
        projectId: input.projectId,
        canvasId: input.canvasId,
        nodeId: input.nodeId,
        revision: '8',
        assetId: '22222222-2222-4222-8222-222222222222',
        kind: 'image',
        activeTakeIndex: 0,
        embedPath: `/opentv-app/projects/${input.projectId}/canvas/${input.canvasId}?cloud=1&embed=studio`,
      };
    },
  });

  // 1. Valid bind_node_asset succeeds and auto-resolves canvasId
  const ok = await dispatchPilotTvTool(
    'opendesign_studio_action',
    {
      studio: 'tv',
      projectId: 'proj_1',
      action: 'bind_node_asset',
      requestId: 'req-bind-1',
      params: {
        nodeId: 'char_luli',
        assetId: '22222222-2222-4222-8222-222222222222',
        expectedRevision: '7',
        kind: 'image',
      },
    },
    WRITE_AUTH,
    port,
  );
  assert.ok(ok);
  assert.equal(ok.workId, 'proj_1');
  assert.equal(captured.length, 1);
  assert.equal(captured[0].canvasId, 'canvas_main');
  assert.equal(captured[0].nodeId, 'char_luli');
  assert.equal((ok.result as Record<string, unknown>).action, 'bind_node_asset');
  assert.equal((ok.result as Record<string, unknown>).revision, '8');

  // 2. External URL rejected at 0ms before touching port
  let portCalled = false;
  await assert.rejects(
    () =>
      dispatchPilotTvTool(
        'opendesign_studio_action',
        {
          studio: 'tv',
          projectId: 'proj_1',
          action: 'bind_node_asset',
          params: { nodeId: 'char_luli', assetId: 'https://evil.example/fake.png' },
        },
        WRITE_AUTH,
        makeStubPort({
          bindNodeAsset: async () => {
            portCalled = true;
            throw new Error('should not call port');
          },
        }),
      ),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /TV_UNVERIFIED_EXTERNAL_ASSET_FORBIDDEN/);
      return true;
    },
  );
  assert.equal(portCalled, false);

  // 3. canvas_author still strictly forbids direct outputAssets write
  await assert.rejects(
    () =>
      dispatchPilotTvTool(
        'opendesign_studio_action',
        {
          studio: 'tv',
          projectId: 'proj_1',
          action: 'canvas_author',
          requestId: 'req-author-1',
          params: {
            expectedRevision: '7',
            operations: [
              {
                op: 'update_node',
                nodeId: 'char_luli',
                data: { outputAssets: [{ id: 'fake', relativePath: 'fake.png' }] },
              },
            ],
          },
        },
        WRITE_AUTH,
        port,
      ),
    /TV_OUTPUT_SLOT_WRITE_FORBIDDEN/,
  );
});
