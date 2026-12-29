import assert from 'node:assert/strict';
import test from 'node:test';
import type { CanvasNode, WorkflowJob } from '../../opentv-shared/types.ts';
import { isEditorNodeStitching } from '../web/src/components/canvas/nodes/editorStitchState.ts';
import { resolveCloudSelectionBatch } from '../web/src/store/cloudBatchSelection.ts';

function node(id: string, type: CanvasNode['type'], model?: string): CanvasNode {
  return {
    id,
    type,
    position: { x: 0, y: 0 },
    data: { label: id, status: 'idle', ...(model ? { model } : {}) },
  };
}

function job(partial: Partial<WorkflowJob> & Pick<WorkflowJob, 'id' | 'projectId' | 'canvasId' | 'status'>): WorkflowJob {
  return {
    kind: 'stitch',
    progress: 10,
    startedAt: '2026-12-23T00:00:00Z',
    ...partial,
  };
}

test('OPEND-8703: isEditorNodeStitching detects node status and active/external stitch jobs', () => {
  assert.equal(isEditorNodeStitching('running', [], 'p1', 'c1', 'ed-1'), true);
  assert.equal(isEditorNodeStitching('queued', [], 'p1', 'c1', 'ed-1'), true);
  assert.equal(isEditorNodeStitching('idle', [], 'p1', 'c1', 'ed-1'), false);

  // Active stitch job matching nodeId -> busy even if nodeData.status is still idle/completed.
  assert.equal(
    isEditorNodeStitching(
      'completed',
      [job({ id: 'j1', projectId: 'p1', canvasId: 'c1', nodeId: 'ed-1', status: 'running' })],
      'p1',
      'c1',
      'ed-1',
    ),
    true,
  );

  // Active canvas-level stitch job without nodeId -> busy.
  assert.equal(
    isEditorNodeStitching(
      'idle',
      [job({ id: 'j2', projectId: 'p1', canvasId: 'c1', status: 'queued' })],
      'p1',
      'c1',
      'ed-1',
    ),
    true,
  );

  // Finished or different canvas/node jobs -> not busy.
  assert.equal(
    isEditorNodeStitching(
      'completed',
      [
        job({ id: 'j3', projectId: 'p1', canvasId: 'c1', nodeId: 'ed-1', status: 'completed', finishedAt: '2026-12-23T00:01:00Z' }),
        job({ id: 'j4', projectId: 'p1', canvasId: 'c2', nodeId: 'ed-1', status: 'running' }),
        job({ id: 'j5', projectId: 'p1', canvasId: 'c1', nodeId: 'v-1', kind: 'node', status: 'running' }),
      ],
      'p1',
      'c1',
      'ed-1',
    ),
    false,
  );
});

test('OPEND-8717: resolveCloudSelectionBatch allows mixed billable + editor multi-selection and routes single editor directly', () => {
  const nodes: CanvasNode[] = [
    node('img-1', 'image', 'nano-banana-2-lite'),
    node('vid-1', 'video', 'happywan'),
    node('ed-1', 'editor'),
    node('dir-1', 'director'),
  ];

  // Mixed 1 billable image + 1 editor -> forwards both to subset quote-confirmations (backend filters editor into extraEditorNodeIds).
  assert.deepEqual(resolveCloudSelectionBatch(nodes, ['img-1', 'ed-1']), {
    kind: 'quote',
    quoteNodeIds: ['img-1', 'ed-1'],
    billableNodeIds: ['img-1'],
    editorNodeIds: ['ed-1'],
  });

  // Mixed billable + editor + director -> drops director, keeps billable + editor.
  assert.deepEqual(resolveCloudSelectionBatch(nodes, ['img-1', 'vid-1', 'ed-1', 'dir-1']), {
    kind: 'quote',
    quoteNodeIds: ['img-1', 'vid-1', 'ed-1'],
    billableNodeIds: ['img-1', 'vid-1'],
    editorNodeIds: ['ed-1'],
  });

  // Single editor (or editor + director) -> single-editor fast path.
  assert.deepEqual(resolveCloudSelectionBatch(nodes, ['ed-1']), {
    kind: 'single-editor',
    editorId: 'ed-1',
  });
  assert.deepEqual(resolveCloudSelectionBatch(nodes, ['ed-1', 'dir-1']), {
    kind: 'single-editor',
    editorId: 'ed-1',
  });

  // Only non-billable non-editor nodes -> no-billable.
  assert.deepEqual(resolveCloudSelectionBatch(nodes, ['dir-1', 'missing']), {
    kind: 'quote',
    quoteNodeIds: ['dir-1'],
    billableNodeIds: ['dir-1'],
    editorNodeIds: [],
  });
  assert.deepEqual(resolveCloudSelectionBatch([...nodes, node('dir-2', 'director')], ['dir-1', 'dir-2']), {
    kind: 'no-billable',
    skippedIds: ['dir-1', 'dir-2'],
  });
});
