import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  canvasSources,
  connectedSources,
  stitchSources,
  timelineSources,
} from '../../opentv-shared/stitch-sources.ts';
import type { CanvasDocument, CanvasNode, EditorTimelineState, VideoOrder } from '../../opentv-shared/types.ts';
import { videoOrderOwner } from '../../opentv-shared/video-order-inputs.ts';
import { exportPlan, resolveDefaultExportAspectRatio } from '../web/src/components/modals/exportPlan.ts';
import { failureGuide, localizeWorkflowSummary, warningCount } from '../web/src/i18n/workflow-failure.ts';
import { formatUserError } from '../web/src/utils/errorDisplay.ts';

function makeCanvas(nodes: CanvasNode[], edges: CanvasDocument['edges'] = []): CanvasDocument {
  return {
    id: 'c-1',
    projectId: 'p-1',
    name: 'Main',
    nodes,
    edges,
    viewport: { x: 0, y: 0, zoom: 1 },
    updatedAt: '2026-12-23T00:00:00.000Z',
  };
}

describe('OpenTV main sync batch 2: stitch-sources & exportPlan (#738)', () => {
  it('blocks audio-only or incomplete connected upstream video shots and reports missingNodes', () => {
    const readyVideo: CanvasNode = {
      id: 'v-1',
      type: 'video',
      position: { x: 0, y: 0 },
      data: {
        label: 'Shot 1',
        status: 'completed',
        aspectRatio: '16:9',
        outputAssets: [{ id: 'a-v1', kind: 'video', name: 'shot1.mp4', relativePath: 'assets/shot1.mp4', durationSec: 5 }],
      },
    };
    const unfinishedVideo: CanvasNode = {
      id: 'v-2',
      type: 'video',
      position: { x: 300, y: 0 },
      data: { label: 'Shot 2', status: 'idle' },
    };
    const audioOnly: CanvasNode = {
      id: 'a-1',
      type: 'audio',
      position: { x: 0, y: 200 },
      data: {
        label: 'BGM',
        outputAssets: [{ id: 'a-bgm', kind: 'audio', name: 'bgm.mp3', relativePath: 'assets/bgm.mp3' }],
      },
    };
    const editor: CanvasNode = {
      id: 'ed-1',
      type: 'editor',
      position: { x: 600, y: 0 },
      data: { label: 'Final Cut' },
    };

    const canvas = makeCanvas(
      [readyVideo, unfinishedVideo, audioOnly, editor],
      [
        { id: 'e1', source: 'v-1', target: 'ed-1' },
        { id: 'e2', source: 'v-2', target: 'ed-1' },
        { id: 'e3', source: 'a-1', target: 'ed-1' },
      ],
    );

    const connected = connectedSources(canvas, 'ed-1');
    assert.equal(connected.blocked, true);
    assert.equal(connected.sources.length, 1);
    assert.equal(connected.audioAssets.length, 1);
    assert.deepEqual(connected.missingNodes.map(n => n.id), ['v-2']);

    const localPlan = exportPlan(canvas.nodes, canvas);
    assert.equal(localPlan.blocked, false);
    assert.equal(localPlan.missingNodes.length, 1);
    assert.equal(resolveDefaultExportAspectRatio(canvas.nodes, '9:16', localPlan.sources), '16:9');

    const editorDestPlan = exportPlan(canvas.nodes, canvas, 'ed-1');
    assert.equal(editorDestPlan.blocked, true);

    assert.equal(stitchSources(canvas, { clipPaths: ['assets/bgm.mp3'] }).blocked, true);
    assert.equal(stitchSources(canvas, { clipPaths: ['assets/shot1.mp4'] }).blocked, false);
    assert.equal(canvasSources([audioOnly]).blocked, true);
  });

  it('rejects audio-only or invalid-duration clips in timelineSources', () => {
    const audioOnlyTimeline: EditorTimelineState = {
      aspectRatio: '9:16',
      resolution: '720p',
      fps: 24,
      keepClipAudio: true,
      burnSubtitles: false,
      subtitles: [],
      clips: [
        { id: 'c1', track: 'audio-bgm', kind: 'audio', assetPath: 'assets/bgm.mp3', label: 'BGM', startSec: 0, durationSec: 5 },
      ],
    };
    assert.equal(timelineSources(audioOnlyTimeline).blocked, true);

    const validTimeline: EditorTimelineState = {
      ...audioOnlyTimeline,
      clips: [
        ...audioOnlyTimeline.clips,
        { id: 'c2', track: 'video', kind: 'video', assetPath: 'assets/shot1.mp4', label: 'Shot 1', startSec: 0, durationSec: 5 },
      ],
    };
    assert.equal(timelineSources(validTimeline).blocked, false);
    assert.equal(timelineSources(validTimeline).clips.length, 1);
  });
});

describe('OpenTV main sync batch 2: workflow failure guidance & batch warnings (#789, #799, #800)', () => {
  it('localizes persisted workflow summaries and upstream skip messages', () => {
    assert.equal(
      localizeWorkflowSummary(failureGuide['zh-CN'].upstream, 'en-US'),
      failureGuide['en-US'].upstream,
    );
    assert.equal(
      localizeWorkflowSummary('2 个节点失败，跳过 3 个依赖节点。请重试 Shot 1', 'en-US'),
      '2 node(s) failed, skipped 3 dependent node(s). Retry Shot 1',
    );
  });

  it('clamps warningCount and suppresses no-charge timeout wording when batchWarning is active', () => {
    assert.equal(warningCount(undefined), 1);
    assert.equal(warningCount(0), 1);
    assert.equal(warningCount(3), 3);
    assert.equal(warningCount(10), 4);

    assert.equal(
      formatUserError('Request timed out', 'zh-CN', { batchWarning: true, context: 'node' }),
      failureGuide['zh-CN'].timeout,
    );
    assert.equal(
      formatUserError('Request timed out', 'en-US', { batchWarning: true, context: 'node' }),
      failureGuide['en-US'].timeout,
    );
  });

  it('resolves videoOrderOwner from videoOrderCheck before falling back to order.jobId', () => {
    const order = { id: 'ord-1', jobId: 'job-old' } as VideoOrder;
    assert.equal(videoOrderOwner(order, { label: 'Shot', videoOrderCheck: { orderId: 'ord-1', jobId: 'job-new' } }), 'job-new');
    assert.equal(videoOrderOwner(order, { label: 'Shot', videoOrderCheck: { orderId: 'ord-other', jobId: 'job-new' } }), 'job-old');
  });
});
