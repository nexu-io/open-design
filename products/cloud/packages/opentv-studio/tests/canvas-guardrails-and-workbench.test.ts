import assert from 'node:assert/strict';
import test from 'node:test';
import type { AspectRatio, CanvasDocument, CanvasNode, EditorTimelineState } from '../../opentv-shared/types.ts';
import {
  auditCanvasGraph,
  classifyImageNodeRole,
  detectAspectRatioMismatch,
  getScriptToAnchorViolation,
  resolveCanvasTargetAspectRatio,
  resolveEffectiveNodeAspectRatio,
} from '../web/src/components/canvas/canvasGuardrails.ts';
import {
  applyEditorQuickTemplate,
  buildInitialTimelineFromCanvas,
  resolveAudioTrackKind,
  resolveEffectiveClipKeepAudio,
  resolveMediaTrack,
  setTimelineKeepClipAudio,
  syncTimelineFromCanvas,
} from '../web/src/components/workbenches/videoeditor/timelineUtils.ts';

function makeNode(partial: Partial<CanvasNode> & Pick<CanvasNode, 'id' | 'type'>): CanvasNode {
  return {
    id: partial.id,
    type: partial.type,
    position: partial.position ?? { x: 0, y: 0 },
    data: {
      label: partial.id,
      status: 'completed',
      ...(partial.data ?? {}),
    },
  };
}

function makeCanvas(
  nodes: CanvasNode[],
  edges: CanvasDocument['edges'] = [],
  extra?: Partial<CanvasDocument> & { aspectRatio?: AspectRatio },
): CanvasDocument & { aspectRatio?: AspectRatio } {
  return {
    id: 'canvas-1',
    projectId: 'proj-1',
    name: 'Episode 1',
    nodes,
    edges,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...extra,
  };
}

test('OPEND-8751: aspect ratio inheritance prioritizes canvas > project > default and preserves explicit auto', () => {
  const canvasWithRatio = makeCanvas([], [], { aspectRatio: '16:9' });
  assert.equal(resolveCanvasTargetAspectRatio(canvasWithRatio, '9:16'), '16:9');
  assert.equal(resolveCanvasTargetAspectRatio(makeCanvas([]), '16:9'), '16:9');
  assert.equal(resolveCanvasTargetAspectRatio(makeCanvas([]), 'auto'), undefined);

  // Explicit 'auto' stays node-owned and never gets hijacked by canvas inheritance
  assert.deepEqual(resolveEffectiveNodeAspectRatio({ aspectRatio: 'auto' }, '16:9', '9:16'), {
    targetRatio: 'auto',
    source: 'node',
  });

  // Unset node aspectRatio inherits canvas/project ratio
  assert.deepEqual(resolveEffectiveNodeAspectRatio({}, '16:9', '9:16'), {
    targetRatio: '16:9',
    source: 'canvas',
  });
  assert.deepEqual(resolveEffectiveNodeAspectRatio({}, undefined, '16:9'), {
    targetRatio: '16:9',
    source: 'canvas',
  });
  assert.deepEqual(resolveEffectiveNodeAspectRatio({}, undefined, undefined), {
    targetRatio: '9:16',
    source: 'default',
  });
  // Explicit '2.39:1' (e.g. Director 3D recording) stays node-owned and is recognized as concrete
  assert.equal(resolveCanvasTargetAspectRatio(makeCanvas([], [], { aspectRatio: '2.39:1' }), '9:16'), '2.39:1');
  assert.deepEqual(resolveEffectiveNodeAspectRatio({ aspectRatio: '2.39:1' }, '9:16', '9:16'), {
    targetRatio: '2.39:1',
    source: 'node',
  });
});

test('OPEND-8751: detectAspectRatioMismatch flags real drift, tolerates benign rounding, and skips auto', () => {
  // Benign 9:16 rounding (800x1424) passes on 9:16 target
  assert.equal(detectAspectRatioMismatch({ targetRatio: '9:16', width: 800, height: 1424 }), null);

  // Director 3D 2.39:1 output matches its explicit 2.39:1 target without spurious warning
  assert.equal(detectAspectRatioMismatch({ targetRatio: '2.39:1', width: 2390, height: 1000 }), null);

  // Same portrait output mismatches a 16:9 canvas target
  const mismatch = detectAspectRatioMismatch({ targetRatio: '16:9', width: 800, height: 1424 });
  assert.ok(mismatch);
  assert.equal(mismatch.expected, '16:9');
  assert.equal(mismatch.actual, '9:16');
  assert.equal(mismatch.width, 800);
  assert.equal(mismatch.height, 1424);

  // Ultrawide 21:9 (2520x1080) and anamorphic 2.39:1 (2390x1000) outputs on 16:9 target must emit mismatch warnings
  const ultrawideMismatch = detectAspectRatioMismatch({ targetRatio: '16:9', width: 2520, height: 1080 });
  assert.ok(ultrawideMismatch);
  assert.equal(ultrawideMismatch.expected, '16:9');
  assert.equal(ultrawideMismatch.actual, '21:9');

  const scopeMismatch = detectAspectRatioMismatch({ targetRatio: '16:9', width: 2390, height: 1000 });
  assert.ok(scopeMismatch);
  assert.equal(scopeMismatch.expected, '16:9');
  assert.equal(scopeMismatch.actual, '2.39:1');

  // Drift exceeding 12% log tolerance must not be suppressed even when the closest named ratio snaps back to target
  const borderWideMismatch = detectAspectRatioMismatch({ targetRatio: '16:9', width: 2020, height: 1000 });
  assert.ok(borderWideMismatch);
  assert.equal(borderWideMismatch.expected, '16:9');
  assert.equal(borderWideMismatch.actual, '2.02:1');

  const extremeWideMismatch = detectAspectRatioMismatch({ targetRatio: '2.39:1', width: 3000, height: 500 });
  assert.ok(extremeWideMismatch);
  assert.equal(extremeWideMismatch.expected, '2.39:1');
  assert.equal(extremeWideMismatch.actual, '6:1');

  // Explicit 'auto' never flags a mismatch
  assert.equal(detectAspectRatioMismatch({ targetRatio: 'auto', width: 800, height: 1424 }), null);
});

test('OPEND-8751: script -> anchor wiring blocks character and scene anchors but allows keyframes and general images', () => {
  const scriptNode = makeNode({ id: 'script_ep1', type: 'script', data: { label: 'Episode 1 Script' } });
  const charAnchor = makeNode({ id: 'char_hero', type: 'image', data: { label: 'Hero Turnaround' } });
  const sceneAnchor = makeNode({
    id: 'img_bg',
    type: 'image',
    data: { label: 'Main Location', role: 'scene' } as CanvasNode['data'],
  });
  const keyframe = makeNode({
    id: 'ep1_k1',
    type: 'image',
    data: { label: 'Shot 1 Keyframe' },
  });
  const generalImage = makeNode({ id: 'img_mood', type: 'image', data: { label: 'Mood Board' } });
  const video = makeNode({ id: 'ep1_v1', type: 'video', data: { label: 'Shot 1 Video' } });

  const canvas = makeCanvas(
    [scriptNode, charAnchor, sceneAnchor, keyframe, generalImage, video],
    [{ id: 'e-kf-v', source: 'ep1_k1', target: 'ep1_v1', targetHandle: 'first_frame' }],
  );

  assert.equal(classifyImageNodeRole(charAnchor, canvas), 'character');
  assert.equal(classifyImageNodeRole(sceneAnchor, canvas), 'scene');
  assert.equal(classifyImageNodeRole(keyframe, canvas), 'keyframe');
  assert.equal(classifyImageNodeRole(generalImage, canvas), 'general');

  assert.deepEqual(getScriptToAnchorViolation(scriptNode, charAnchor, canvas), {
    targetRole: 'character',
  });
  assert.deepEqual(getScriptToAnchorViolation(scriptNode, sceneAnchor, canvas), {
    targetRole: 'scene',
  });
  assert.equal(getScriptToAnchorViolation(scriptNode, keyframe, canvas), null);
  assert.equal(getScriptToAnchorViolation(scriptNode, generalImage, canvas), null);
});

test('OPEND-8751: auditCanvasGraph detects polluted edges, aspect drift, and unlinked keyframes without false positives on stage3d or clean graphs', () => {
  const scriptNode = makeNode({ id: 'script_ep1', type: 'script', data: { label: 'EP1 Script' } });
  const charAnchor = makeNode({
    id: 'char_jingwei',
    type: 'image',
    data: {
      label: 'Jingwei Character Sheet',
      aspectRatio: '16:9',
      outputAssets: [{ id: 'a1', kind: 'image', relativePath: 'char.png', name: 'char.png', width: 1280, height: 720 }],
    },
  });
  const stage3dNode = makeNode({ id: 'stage_palace', type: 'stage3d', data: { label: 'Palace 3D Stage' } });
  const badKeyframe = makeNode({
    id: 'ep1_k1',
    type: 'image',
    data: {
      label: 'Shot 1 Keyframe',
      // No node aspectRatio set: inherits 16:9 from canvas; output is 9:16 portrait -> mismatch
      outputAssets: [{ id: 'a2', kind: 'image', relativePath: 'k1.png', name: 'k1.png', width: 720, height: 1280 }],
    },
  });
  const goodKeyframe3d = makeNode({
    id: 'ep1_k2',
    type: 'image',
    data: {
      label: 'Shot 2 Keyframe',
      aspectRatio: 'auto',
      outputAssets: [{ id: 'a3', kind: 'image', relativePath: 'k2.png', name: 'k2.png', width: 720, height: 1280 }],
    },
  });

  const canvas = makeCanvas(
    [scriptNode, charAnchor, stage3dNode, badKeyframe, goodKeyframe3d],
    [
      { id: 'e-polluted', source: 'script_ep1', target: 'char_jingwei' },
      { id: 'e-3d-k2', source: 'stage_palace', target: 'ep1_k2' },
    ],
    { aspectRatio: '16:9' },
  );

  const summary = auditCanvasGraph(canvas, { projectAspectRatio: '9:16' });
  assert.equal(summary.errorCount, 1);
  assert.equal(summary.warningCount, 2);

  assert.ok(summary.issues.some((i) => i.kind === 'script_to_anchor_edge' && i.edgeId === 'e-polluted'));
  assert.ok(
    summary.issues.some(
      (i) => i.kind === 'aspect_ratio_mismatch' && i.nodeId === 'ep1_k1' && i.expectedAspect === '16:9' && i.actualAspect === '9:16',
    ),
  );
  assert.ok(summary.issues.some((i) => i.kind === 'keyframe_missing_anchor_ref' && i.nodeId === 'ep1_k1'));
  // ep1_k2 has explicit 'auto' and upstream stage3d -> 0 issues
  assert.equal(summary.issues.some((i) => i.nodeId === 'ep1_k2'), false);

  // Director 3D video node with explicit 2.39:1 on a 9:16 canvas must NOT emit a spurious mismatch warning
  const directorVideo = makeNode({
    id: 'vid_director_scope',
    type: 'video',
    data: {
      label: 'Director 3D Scope Take',
      aspectRatio: '2.39:1',
      outputAssets: [{ id: 'a-dir', kind: 'video', relativePath: 'dir.mp4', name: 'dir.mp4', width: 2390, height: 1000 }],
    },
  });
  const scopeSummary = auditCanvasGraph(makeCanvas([directorVideo], [], { aspectRatio: '9:16' }), {
    projectAspectRatio: '9:16',
  });
  assert.equal(scopeSummary.issues.length, 0);
});

test('OPEND-8751: multi-episode syncTimelineFromCanvas isolates wired editors and excludes anchors/other editors on standalone fallback', () => {
  const charAnchor = makeNode({
    id: 'char_hero',
    type: 'image',
    position: { x: 0, y: 0 },
    data: {
      label: 'Hero Turnaround',
      outputAssets: [{ id: 'a-char', kind: 'image', relativePath: 'char.png', name: 'char.png' }],
    },
  });
  const ep1Editor = makeNode({
    id: 'ed_ep1',
    type: 'editor',
    position: { x: 200, y: 0 },
    data: {
      label: 'EP1 Final',
      outputAssets: [{ id: 'a-ep1', kind: 'video', relativePath: 'ep1.mp4', name: 'ep1.mp4', durationSec: 12 }],
    },
  });
  const ep2ShotPending = makeNode({
    id: 'ep2_v1',
    type: 'video',
    position: { x: 100, y: 300 },
    data: { label: 'EP2 Shot 1', status: 'idle', outputAssets: [] },
  });
  const ep2Editor = makeNode({
    id: 'ed_ep2',
    type: 'editor',
    position: { x: 400, y: 300 },
    data: { label: 'EP2 Final' },
  });

  const multiEpCanvas = makeCanvas(
    [charAnchor, ep1Editor, ep2ShotPending, ep2Editor],
    [{ id: 'e-ep2', source: 'ep2_v1', target: 'ed_ep2' }],
    { aspectRatio: '16:9' },
  );

  // Wired-but-unfinished EP2 editor MUST NOT pull ed_ep1 or char_hero
  const initialEp2 = buildInitialTimelineFromCanvas('ed_ep2', multiEpCanvas, 'proj-1', '16:9');
  assert.equal(initialEp2.clips.length, 0);
  assert.equal(initialEp2.aspectRatio, '16:9');

  const syncPending = syncTimelineFromCanvas(initialEp2, 'ed_ep2', multiEpCanvas, 'proj-1', '16:9');
  assert.equal(syncPending.status, 'upstream-unfinished');
  if (syncPending.status === 'upstream-unfinished') {
    assert.equal(syncPending.missingCount, 1);
  }

  // Partially ready wired upstream (1 ready shot + 1 still generating/empty) MUST return upstream-unfinished
  // instead of syncing a partial timeline that would silently omit the pending shot on export
  const ep2ShotReady = makeNode({
    id: 'ep2_v0',
    type: 'video',
    position: { x: 40, y: 300 },
    data: {
      label: 'EP2 Shot 0',
      outputAssets: [{ id: 'a-v0', kind: 'video', relativePath: 'ep2_v0.mp4', name: 'ep2_v0.mp4', durationSec: 4 }],
    },
  });
  const ep2ShotGenerating = makeNode({
    id: 'ep2_v1_gen',
    type: 'video',
    position: { x: 100, y: 300 },
    data: { label: 'EP2 Shot 1', status: 'running', outputAssets: [] },
  });
  const partialWiredCanvas = makeCanvas(
    [charAnchor, ep1Editor, ep2ShotReady, ep2ShotGenerating, ep2Editor],
    [
      { id: 'e-ep2-ready', source: 'ep2_v0', target: 'ed_ep2' },
      { id: 'e-ep2-gen', source: 'ep2_v1_gen', target: 'ed_ep2' },
    ],
    { aspectRatio: '16:9' },
  );
  const syncPartial = syncTimelineFromCanvas(initialEp2, 'ed_ep2', partialWiredCanvas, 'proj-1', '16:9');
  assert.equal(syncPartial.status, 'upstream-unfinished');
  if (syncPartial.status === 'upstream-unfinished') {
    assert.equal(syncPartial.missingCount, 1);
  }

  // Wired non-media script node alongside ready media node must not block sync
  const ep2Script = makeNode({ id: 'script_ep2', type: 'script', data: { label: 'EP2 Script' } });
  const readyWithScriptCanvas = makeCanvas(
    [ep2Script, ep2ShotReady, ep2Editor],
    [
      { id: 'e-ep2-script', source: 'script_ep2', target: 'ed_ep2' },
      { id: 'e-ep2-ready-2', source: 'ep2_v0', target: 'ed_ep2' },
    ],
    { aspectRatio: '16:9' },
  );
  const syncWithScript = syncTimelineFromCanvas(initialEp2, 'ed_ep2', readyWithScriptCanvas, 'proj-1', '16:9');
  assert.equal(syncWithScript.status, 'synced');

  // Standalone unwired editor excludes other editors and character/scene anchors
  const shotReady = makeNode({
    id: 'ep2_v2',
    type: 'video',
    position: { x: 120, y: 300 },
    data: {
      label: 'EP2 Shot 2',
      outputAssets: [{ id: 'a-v2', kind: 'video', relativePath: 'ep2_v2.mp4', name: 'ep2_v2.mp4', durationSec: 4 }],
    },
  });
  const standaloneEditor = makeNode({ id: 'ed_standalone', type: 'editor', position: { x: 500, y: 300 } });
  const standaloneCanvas = makeCanvas([charAnchor, ep1Editor, shotReady, standaloneEditor], [], { aspectRatio: '16:9' });
  const standaloneInit = buildInitialTimelineFromCanvas('ed_standalone', standaloneCanvas, 'proj-1', '16:9');
  assert.deepEqual(
    standaloneInit.clips.map((c) => c.sourceNodeId),
    ['ep2_v2'],
  );

  // Once wired upstream finishes, sync preserves user settings and populates clips
  const completedCanvas = makeCanvas(
    [
      charAnchor,
      ep1Editor,
      makeNode({
        id: 'ep2_v1',
        type: 'video',
        position: { x: 100, y: 300 },
        data: {
          label: 'EP2 Shot 1',
          outputAssets: [{ id: 'a-v1', kind: 'video', relativePath: 'ep2_v1.mp4', name: 'ep2_v1.mp4', durationSec: 5 }],
        },
      }),
      makeNode({
        id: 'ep2_vo1',
        type: 'audio',
        position: { x: 150, y: 400 },
        data: {
          label: 'EP2 VO 1',
          outputAssets: [{ id: 'a-vo1', kind: 'audio', relativePath: 'ep2_vo1.mp3', name: 'ep2_vo1.mp3', durationSec: 3.5 }],
        },
      }),
      ep2Editor,
    ],
    [
      { id: 'e-ep2-v', source: 'ep2_v1', target: 'ed_ep2' },
      { id: 'e-ep2-a', source: 'ep2_vo1', target: 'ed_ep2' },
    ],
    { aspectRatio: '16:9' },
  );

  const customSettingsBase: EditorTimelineState = {
    ...initialEp2,
    resolution: '1080p',
    fps: 30,
    defaultSubtitleStyle: 'cinema',
    keepClipAudio: false,
  };
  const synced = syncTimelineFromCanvas(customSettingsBase, 'ed_ep2', completedCanvas, 'proj-1', '16:9');
  assert.equal(synced.status, 'synced');
  if (synced.status === 'synced') {
    assert.equal(synced.visualCount, 1);
    assert.equal(synced.audioCount, 1);
    assert.equal(synced.timeline.aspectRatio, '16:9');
    assert.equal(synced.timeline.resolution, '1080p');
    assert.equal(synced.timeline.fps, 30);
    assert.equal(synced.timeline.defaultSubtitleStyle, 'cinema');
    assert.equal(synced.timeline.keepClipAudio, false);
  }
});

test('OPEND-8751: applyEditorQuickTemplate preserves aspect ratio and applies visible export-backed edits', () => {
  const base16x9: EditorTimelineState = {
    aspectRatio: '16:9',
    fps: 24,
    resolution: '1080p',
    burnSubtitles: false,
    keepClipAudio: true,
    clips: [
      {
        id: 'v1',
        label: 'Shot 1',
        track: 'video',
        assetPath: 'v1.mp4',
        kind: 'video',
        startSec: 0,
        durationSec: 4,
        filterPreset: 'none',
        transitionIn: 'none',
      },
      {
        id: 'v2',
        label: 'Shot 2',
        track: 'video',
        assetPath: 'v2.mp4',
        kind: 'video',
        startSec: 6, // intentional 2s gap to test montage compaction
        durationSec: 4,
        filterPreset: 'none',
        transitionIn: 'none',
      },
      {
        id: 'vo1',
        label: 'Voice 1',
        track: 'audio-vo',
        assetPath: 'vo1.mp3',
        kind: 'audio',
        startSec: 0,
        durationSec: 3,
      },
      {
        id: 'bgm1',
        label: 'BGM',
        track: 'audio-bgm',
        assetPath: 'bgm.mp3',
        kind: 'audio',
        startSec: 0,
        durationSec: 10,
        volume: 0.6,
      },
    ],
    subtitles: [{ id: 's1', startSec: 0, endSec: 2, text: 'Existing line', style: 'classic' }],
  };

  // Montage preserves 16:9, compacts gap, sets vivid filter & dissolve on v2
  const montage = applyEditorQuickTemplate(base16x9, 'montage', { defaultSubtitleText: 'Sample' });
  assert.equal(montage.aspectRatio, '16:9');
  assert.equal(montage.clips.find((c) => c.id === 'v2')?.startSec, 4);
  assert.equal(montage.clips.find((c) => c.id === 'v1')?.filterPreset, 'vivid');
  assert.equal(montage.clips.find((c) => c.id === 'v2')?.transitionIn, 'dissolve');

  // Talking-head preserves 16:9, visibly upgrades existing subtitle to vivid, softens BGM
  const talkingHead = applyEditorQuickTemplate(base16x9, 'talking-head', { defaultSubtitleText: 'Sample' });
  assert.equal(talkingHead.aspectRatio, '16:9');
  assert.equal(talkingHead.burnSubtitles, true);
  assert.equal(talkingHead.defaultSubtitleStyle, 'vivid');
  assert.equal(talkingHead.subtitles[0]?.style, 'vivid');
  assert.equal(talkingHead.clips.find((c) => c.id === 'bgm1')?.volume, 0.2);

  // Drama-batch preserves 16:9, sets cinema filter + fade + cinema subtitles + mutes clip audio when VO exists
  const drama = applyEditorQuickTemplate(base16x9, 'drama-batch', { defaultSubtitleText: 'Sample' });
  assert.equal(drama.aspectRatio, '16:9');
  assert.equal(drama.defaultSubtitleStyle, 'cinema');
  assert.equal(drama.subtitles[0]?.style, 'cinema');
  assert.equal(drama.clips.find((c) => c.id === 'v1')?.filterPreset, 'cinema');
  assert.equal(drama.clips.find((c) => c.id === 'v2')?.transitionIn, 'fade');
  assert.equal(drama.keepClipAudio, false);

  // OPEND-9236: hybrid canvas preserves native generateAudio=true clips, explicit audio startSec, and hybrid drama-batch mix
  const hybridCanvas: CanvasDocument = {
    id: 'c-hybrid',
    name: 'Hybrid Native Audio',
    createdAt: '2026-12-25T00:00:00Z',
    updatedAt: '2026-12-25T00:00:00Z',
    nodes: [
      {
        id: 'v-intro',
        type: 'video',
        position: { x: 0, y: 0 },
        data: {
          label: 'Intro Silent',
          nodeType: 'video',
          status: 'completed',
          generateAudio: false,
          durationSec: 4,
          outputAssets: [{ id: 'a-v1', kind: 'video', relativePath: 'v1.mp4', name: 'v1.mp4', durationSec: 4 }],
        },
      },
      {
        id: 'v-talk',
        type: 'video',
        position: { x: 200, y: 0 },
        data: {
          label: 'Dialogue Native',
          nodeType: 'video',
          status: 'completed',
          generateAudio: true,
          durationSec: 6,
          outputAssets: [{ id: 'a-v2', kind: 'video', relativePath: 'v2.mp4', name: 'v2.mp4', durationSec: 6 }],
        },
      },
      {
        id: 'vo-bridge',
        type: 'audio',
        position: { x: 400, y: 0 },
        data: {
          label: 'Intro Bridge VO',
          nodeType: 'audio',
          status: 'completed',
          audioTrackKind: 'vo',
          startSec: 0.5,
          durationSec: 3,
          outputAssets: [{ id: 'a-vo', kind: 'audio', relativePath: 'vo.mp3', name: 'vo.mp3', durationSec: 3 }],
        },
      },
      {
        id: 'bgm-1',
        type: 'audio',
        position: { x: 400, y: 120 },
        data: {
          label: 'Theme',
          nodeType: 'audio',
          status: 'completed',
          audioTrackKind: 'bgm',
          durationSec: 12,
          outputAssets: [{ id: 'a-bgm', kind: 'audio', relativePath: 'bgm.mp3', name: 'bgm.mp3', durationSec: 12 }],
        },
      },
      {
        id: 'ed-h',
        type: 'editor',
        position: { x: 700, y: 0 },
        data: { label: 'Cut', nodeType: 'editor', status: 'idle', aspectRatio: '9:16' },
      },
    ],
    edges: [
      { id: 'e1', source: 'v-intro', target: 'ed-h' },
      { id: 'e2', source: 'v-talk', target: 'ed-h' },
      { id: 'e3', source: 'vo-bridge', target: 'ed-h' },
      { id: 'e4', source: 'bgm-1', target: 'ed-h' },
    ],
  };
  const hybridTimeline = buildInitialTimelineFromCanvas('ed-h', hybridCanvas, 'proj-h', '9:16');
  assert.equal(hybridTimeline.keepClipAudio, true);
  assert.equal(hybridTimeline.clips.find((c) => c.sourceNodeId === 'v-intro')?.keepAudio, false);
  assert.equal(hybridTimeline.clips.find((c) => c.sourceNodeId === 'v-talk')?.keepAudio, true);
  assert.equal(hybridTimeline.clips.find((c) => c.sourceNodeId === 'v-talk')?.speechAudio, true);
  assert.equal(hybridTimeline.clips.find((c) => c.sourceNodeId === 'vo-bridge')?.startSec, 0.5);
  const hybridDrama = applyEditorQuickTemplate(hybridTimeline, 'drama-batch', { defaultSubtitleText: 'Sample' });
  assert.equal(hybridDrama.keepClipAudio, true, 'drama-batch must preserve native audio clips on hybrid canvases');

  // Toggle Keep Clip Audio off -> on must mute preview when off without destroying per-clip keepAudio,
  // and must restore native clip audio (while keeping silent clips muted) when re-enabled.
  const vIntroBefore = hybridTimeline.clips.find((c) => c.sourceNodeId === 'v-intro')!;
  const vTalkBefore = hybridTimeline.clips.find((c) => c.sourceNodeId === 'v-talk')!;
  assert.equal(resolveEffectiveClipKeepAudio(vIntroBefore, hybridTimeline), false);
  assert.equal(resolveEffectiveClipKeepAudio(vTalkBefore, hybridTimeline), true);

  const mutedTimeline = setTimelineKeepClipAudio(
    { ...hybridTimeline, packaging: { ...hybridTimeline.packaging, keepClipAudio: true } },
    false,
  );
  assert.equal(mutedTimeline.keepClipAudio, false);
  assert.equal(mutedTimeline.packaging?.keepClipAudio, false);
  const vTalkMuted = mutedTimeline.clips.find((c) => c.sourceNodeId === 'v-talk')!;
  assert.equal(vTalkMuted.keepAudio, true, 'disabling Keep Clip Audio must not overwrite per-clip keepAudio intent');
  assert.equal(vTalkMuted.speechAudio, true);
  assert.equal(resolveEffectiveClipKeepAudio(vTalkMuted, mutedTimeline), false, 'preview must mute native clip while global toggle is off');

  const restoredTimeline = setTimelineKeepClipAudio(mutedTimeline, true);
  assert.equal(restoredTimeline.keepClipAudio, true);
  assert.equal(restoredTimeline.packaging?.keepClipAudio, true);
  const vIntroRestored = restoredTimeline.clips.find((c) => c.sourceNodeId === 'v-intro')!;
  const vTalkRestored = restoredTimeline.clips.find((c) => c.sourceNodeId === 'v-talk')!;
  assert.equal(resolveEffectiveClipKeepAudio(vIntroRestored, restoredTimeline), false, 'silent non-native clip stays muted after re-enable');
  assert.equal(resolveEffectiveClipKeepAudio(vTalkRestored, restoredTimeline), true, 'native speech clip restores audio after re-enable');

  // Editor audio-role aliases must match server stitch-plan/plan.ts (score, data.kind, sound-effect(s)).
  assert.equal(resolveAudioTrackKind({ data: { audioTrackKind: 'score' } as never }), 'audio-bgm');
  assert.equal(resolveAudioTrackKind({ data: { kind: 'score' } as never }), 'audio-bgm');
  assert.equal(resolveAudioTrackKind({ data: { kind: 'bgm' } as never }), 'audio-bgm');
  assert.equal(resolveAudioTrackKind({ data: { audioTrackKind: 'sound-effects' } as never }), 'audio-sfx');
  assert.equal(resolveAudioTrackKind({ data: { kind: 'sound_effects' } as never }), 'audio-sfx');
  assert.equal(resolveAudioTrackKind({ data: { role: 'sound-effect' } as never }), 'audio-sfx');
  assert.equal(resolveMediaTrack({ kind: 'audio', role: 'score' }, null), 'audio-bgm');
  assert.equal(resolveMediaTrack({ kind: 'audio', role: 'sound-effects' }, null), 'audio-sfx');
});
