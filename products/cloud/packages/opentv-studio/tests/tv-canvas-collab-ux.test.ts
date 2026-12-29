import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AssetItem, CanvasEdge, CanvasNode } from '../../opentv-shared/types.ts';
import {
  buildInPlaceMediaFillPatch,
  buildInPlaceUploadFailurePatch,
  getDraggedInternalAssetKind,
  isCompatibleInPlaceDropNode,
  mergeCopiedAssetMetadata,
  setDraggedInternalAssetKind,
} from '../web/src/utils/inPlaceNodeAssetFill.ts';
import {
  consumeHostFocusRequest,
  diffRemoteFocusNodeIds,
  queueHostFocusRequest,
  selectFocusTargetNodeIds,
  subscribeHostFocusRequests,
} from '../web/src/utils/remoteCanvasFocus.ts';

function makeNode(id: string, type: CanvasNode['type'], overrides: Partial<CanvasNode> = {}): CanvasNode {
  return {
    id,
    type,
    position: { x: 0, y: 0 },
    data: {
      label: id,
      nodeType: type,
      status: 'idle',
      prompt: `prompt for ${id}`,
      model: 'nano-banana-3',
      aspectRatio: '9:16',
    },
    ...overrides,
  };
}

function makeAsset(overrides: Partial<AssetItem> = {}): AssetItem {
  return {
    id: 'asset-luli-1',
    projectId: 'proj-1',
    kind: 'image',
    name: 'cast_luli_turnaround.jpg',
    relativePath: 'assets/cast_luli_turnaround.jpg',
    url: '/api/opentv/assets/asset-luli-1',
    sizeBytes: 589000,
    width: 1152,
    height: 864,
    createdAt: '2026-12-22T05:20:00.000Z',
    ...overrides,
  };
}

describe('remoteCanvasFocus (OPEND-8433)', () => {
  it('returns empty on initial canvas hydration and detects new/completed/output node diffs', () => {
    const n1 = makeNode('char_luli', 'image');
    const n2 = makeNode('char_suyao', 'image');
    assert.deepEqual(diffRemoteFocusNodeIds(undefined, [n1, n2]), []);

    const n1Completed: CanvasNode = {
      ...n1,
      data: { ...n1.data, status: 'completed', outputAssets: [makeAsset()] },
    };
    const n3 = makeNode('char_xuanming', 'image');
    assert.deepEqual(diffRemoteFocusNodeIds([n1, n2], [n1Completed, n2, n3]), ['char_luli', 'char_xuanming']);
  });

  it('selects all nodes for <=16-node stage batches and topological roots for 102-node canvases', () => {
    const nodes: CanvasNode[] = [];
    const edges: CanvasEdge[] = [];
    // 4 casting roots at x=100, 3 scene roots at x=100, 95 downstream shots at x=500..2000
    for (let i = 0; i < 7; i++) {
      nodes.push(makeNode(`root_${i}`, 'image', { position: { x: 100, y: i * 160 } }));
    }
    for (let i = 0; i < 95; i++) {
      const id = `shot_${i}`;
      nodes.push(makeNode(id, 'image', { position: { x: 500 + (i % 10) * 200, y: Math.floor(i / 10) * 180 } }));
      edges.push({ id: `e_${i}`, source: `root_${i % 7}`, target: id });
    }

    // Small 7-node casting batch: focus all 7 directly.
    const smallBatch = nodes.slice(0, 7).map((n) => n.id);
    assert.deepEqual(selectFocusTargetNodeIds(smallBatch, nodes, edges), smallBatch);

    // Full 102-node canvas: pick the 7 topological roots instead of zooming to 8%.
    const allIds = nodes.map((n) => n.id);
    const chosen = selectFocusTargetNodeIds(allIds, nodes, edges);
    assert.deepEqual(chosen, smallBatch);
  });

  it('buffers host opentv:focus-nodes requests until matching project/canvas consumes them', () => {
    const received: string[][] = [];
    const unsub = subscribeHostFocusRequests((req) => received.push(req.nodeIds));
    queueHostFocusRequest({ projectId: 'p1', canvasId: 'c1', nodeIds: ['char_luli', 'char_suyao'] });
    unsub();

    assert.deepEqual(received, [['char_luli', 'char_suyao']]);
    assert.equal(consumeHostFocusRequest('p-other', 'c1'), null);
    const consumed = consumeHostFocusRequest('p1', 'c1');
    assert.deepEqual(consumed?.nodeIds, ['char_luli', 'char_suyao']);
    assert.equal(consumeHostFocusRequest('p1', 'c1'), null);
  });

  it('retains pending host focus requests when project/canvas context is missing or nodes are not yet hydrated', () => {
    queueHostFocusRequest({ projectId: 'p1', canvasId: 'c1', nodeIds: ['char_luli', 'char_suyao'] });

    // Missing or partial context must never consume a scoped focus request.
    assert.equal(consumeHostFocusRequest(null, null), null);
    assert.equal(consumeHostFocusRequest(undefined, 'c1'), null);
    assert.equal(consumeHostFocusRequest('p1', null), null);

    // Unhydrated (empty) canvas or canvas without any requested node must retain the request.
    assert.equal(consumeHostFocusRequest('p1', 'c1', null), null);
    assert.equal(consumeHostFocusRequest('p1', 'c1', []), null);
    assert.equal(consumeHostFocusRequest('p1', 'c1', [makeNode('other_node', 'image')]), null);

    // Once at least one target node is hydrated, the request is consumed exactly once.
    const consumed = consumeHostFocusRequest('p1', 'c1', [makeNode('other_node', 'image'), makeNode('char_luli', 'image')]);
    assert.deepEqual(consumed?.nodeIds, ['char_luli', 'char_suyao']);
    assert.equal(consumeHostFocusRequest('p1', 'c1', [makeNode('char_luli', 'image')]), null);
  });
});

describe('inPlaceNodeAssetFill (OPEND-8432 FE slice)', () => {
  it('matches only compatible non-running nodes and tracks dragged kind safely', () => {
    const imgNode = makeNode('char_luli', 'image');
    const vidNode = makeNode('ep1_v1', 'video');
    const runningImg = makeNode('char_busy', 'image', {
      data: { label: 'busy', nodeType: 'image', status: 'running' },
    });

    assert.equal(isCompatibleInPlaceDropNode(imgNode, 'image'), true);
    assert.equal(isCompatibleInPlaceDropNode(imgNode, 'video'), false);
    assert.equal(isCompatibleInPlaceDropNode(vidNode, 'video'), true);
    assert.equal(isCompatibleInPlaceDropNode(runningImg, 'image'), false);

    setDraggedInternalAssetKind('image');
    assert.equal(getDraggedInternalAssetKind(), 'image');
    setDraggedInternalAssetKind(null);
    assert.equal(getDraggedInternalAssetKind(), null);
  });

  it('builds atomic in-place fill patch preserving prompt/model/aspectRatio and syncing takeHistory + takes', () => {
    const prevAsset = makeAsset({ id: 'asset-old', name: 'old.png', relativePath: 'old.png' });
    const nextAsset = makeAsset({ id: 'asset-new', name: 'cast_luli_turnaround.jpg' });
    const existing = makeNode('char_luli', 'image', {
      data: {
        label: 'Lu Li Turnaround',
        nodeType: 'image',
        status: 'completed',
        prompt: 'cyberpunk cultivator turnaround',
        model: 'nano-banana-3',
        aspectRatio: '9:16',
        stale: true,
        staleReason: 'outdated',
        outputAssets: [prevAsset],
      },
    });

    const patch = buildInPlaceMediaFillPatch(existing, nextAsset, '2026-12-22T06:00:00.000Z');
    assert.equal(patch.status, 'completed');
    assert.equal(patch.stale, false);
    assert.deepEqual(patch.outputAssets, [nextAsset]);
    assert.equal(patch.takeHistory?.length, 2);
    assert.deepEqual(patch.takeHistory?.[0]?.outputAssets, [prevAsset]);
    assert.deepEqual(patch.takeHistory?.[1]?.outputAssets, [nextAsset]);
    // Legacy `takes` mirror stays in sync with `takeHistory` for server `writeTake` COALESCE compatibility.
    assert.deepEqual(patch.takes, patch.takeHistory);
    assert.equal(patch.activeTakeIndex, 1);
    // Does not clobber existing node authoring metadata.
    assert.equal('label' in patch, false);
    assert.equal('prompt' in patch, false);
    assert.equal('model' in patch, false);
    assert.equal('aspectRatio' in patch, false);
  });

  it('preserves source asset kind and dimensions when cloud copyAsset returns minimal extensionless metadata', () => {
    const source = makeAsset({ projectId: 'proj-other', kind: 'image', width: 1152, height: 864 });
    const minimalCopied: AssetItem = {
      id: 'new-uuid-no-ext',
      projectId: 'proj-target',
      kind: 'other',
      name: 'new-uuid-no-ext',
      relativePath: 'new-uuid-no-ext',
      url: '/api/opentv/assets/new-uuid-no-ext',
      sizeBytes: 0,
      createdAt: '2026-12-22T06:01:00.000Z',
    };
    const merged = mergeCopiedAssetMetadata(source, minimalCopied);
    assert.equal(merged.id, 'new-uuid-no-ext');
    assert.equal(merged.projectId, 'proj-target');
    assert.equal(merged.kind, 'image');
    assert.equal(merged.name, 'cast_luli_turnaround.jpg');
    assert.equal(merged.width, 1152);
    assert.equal(merged.height, 864);
  });

  it('preserves concurrent running/queued/completed status when an in-place upload fails', () => {
    const stillIdle = makeNode('char_luli', 'image', {
      data: { label: 'Lu Li', nodeType: 'image', status: 'idle', uploadState: 'uploading' },
    });
    assert.deepEqual(buildInPlaceUploadFailurePatch(stillIdle, 'image', 'idle'), {
      uploadState: undefined,
      status: 'idle',
    });

    for (const liveStatus of ['running', 'queued', 'completed'] as const) {
      const concurrentlyUpdated = makeNode('char_luli', 'image', {
        data: { label: 'Lu Li', nodeType: 'image', status: liveStatus, uploadState: 'uploading' },
      });
      const patch = buildInPlaceUploadFailurePatch(concurrentlyUpdated, 'image', 'idle');
      assert.equal(patch.uploadState, undefined);
      assert.equal('status' in patch, false, `must not overwrite concurrent ${liveStatus} status`);
    }
  });
});
