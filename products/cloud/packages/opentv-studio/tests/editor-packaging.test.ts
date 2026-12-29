import assert from 'node:assert/strict';
import test from 'node:test';
import { buildExportTimeline, buildInitialTimelineFromCanvas, reconcileSavedEditorTimeline } from '../web/src/components/workbenches/videoeditor/timelineUtils.ts';
import { cloudStitchBody } from '../web/src/api/stitch-options.ts';
import { cardOpacity, cardWindows, speakerAppearance } from '../web/src/components/workbenches/videoeditor/packagingPreview.ts';

const node = {
  id: 'edit', type: 'editor', position: { x: 0, y: 0 },
  data: {
    label: 'Tide', nodeType: 'editor', status: 'idle',
    packaging: { titleCard: { title: 'Tide', episode: 'I' }, speakerStyles: { lead: { tag: 'A' } } },
    subtitles: [{ startSec: 0, endSec: 2, text: 'Hello', speaker: 'lead', color: '#123456' }],
  },
};

test('opening an authored editor keeps card and speaker metadata through export', () => {
  const state = buildInitialTimelineFromCanvas(node.id, { nodes: [node], edges: [] });
  const exported = buildExportTimeline(state);
  assert.deepEqual(exported.packaging, node.data.packaging);
  assert.equal(exported.subtitles[0].speaker, 'lead');
  assert.equal(exported.subtitles[0].color, '#123456');
});

test('disabling an inherited title survives serialization and does not drop speaker settings', () => {
  const saved = { clips: [], subtitles: [], fps: 24, resolution: '720p', aspectRatio: '16:9',
    packaging: { titleCard: null, endingCard: { text: 'Fin' } } };
  const reopened = reconcileSavedEditorTimeline(JSON.parse(JSON.stringify(saved)), node);
  assert.deepEqual(reopened.packaging, { ...node.data.packaging, ...saved.packaging });
});

test('card timing uses video, honors authored offsets, overlaps transitions and fades out', () => {
  const windows = cardWindows({
    packaging: { titleCard: { title: 'Intro', startSec: 1 }, endingCard: { text: 'End', durationSec: 2 } },
    clips: [{ track: 'video', startSec: 0, durationSec: 4 },
      { track: 'video', startSec: 4, durationSec: 6, transitionIn: 'fade' },
      { track: 'audio-bgm', durationSec: 30 }],
  });
  assert.deepEqual(windows, { title: { start: 1, end: 3.6 }, ending: { start: 7.5, end: 9.5 } });
  assert.equal(cardOpacity(0, windows.title), 0);
  assert.equal(cardOpacity(2, windows.title), 1);
  assert.equal(cardOpacity(9.5, windows.ending, true), 0);
  assert.equal(cardWindows({ clips: [] }).ending.end, 0);
});

test('cloud export maps editor styles without mutating saved cues or losing speaker overrides', () => {
  const state = buildInitialTimelineFromCanvas(node.id, { nodes: [node], edges: [] });
  state.defaultSubtitleStyle = 'cinema';
  state.subtitles[0].style = 'vivid';
  const { timeline } = cloudStitchBody({ timeline: buildExportTimeline(state) });
  assert.equal(timeline.defaultSubtitleStyle, 'cinematic');
  assert.equal(timeline.subtitles[0].style, 'bold');
  assert.equal(state.subtitles[0].style, 'vivid');
  assert.deepEqual(speakerAppearance(timeline.subtitles[0], timeline.packaging), { tag: 'A', color: '#123456' });
  assert.deepEqual(cloudStitchBody({ nodeId: 'edit' }), { nodeId: 'edit' });
  const noSubs = buildExportTimeline({ ...state, burnSubtitles: false });
  assert.deepEqual(noSubs.subtitles, []);
  assert.equal(noSubs.packaging.titleCard.title, 'Tide');
});

test('authored cues without ids can be edited independently without switching captions on', () => {
  const saved = { clips: [], burnSubtitles: false, subtitles: [
    { text: 'One', startSec: 0, endSec: 1 }, { text: 'Two', startSec: 1, endSec: 2 },
  ] };
  const result = reconcileSavedEditorTimeline(saved);
  assert.notEqual(result.subtitles[0].id, result.subtitles[1].id);
  assert.equal(result.burnSubtitles, false);
});
