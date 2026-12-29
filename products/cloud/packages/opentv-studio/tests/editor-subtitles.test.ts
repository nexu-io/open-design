import assert from 'node:assert/strict';
import test from 'node:test';
import { countEditorSubtitles, extractNodeSubtitleCues } from '../web/src/utils/editorSubtitles.ts';
import {
  computeTimelineDuration,
  countReconciledEditorSubtitles,
  reconcileSavedEditorTimeline,
} from '../web/src/components/workbenches/videoeditor/timelineUtils.ts';
import { sanitizeTemplateNodeLabel } from '../web/src/components/home/templateHelpers.ts';

test('countEditorSubtitles reads data.subtitles, data.editorTimeline.subtitles, data.cues, and data.subtitlesSrt (OPEND-8699)', () => {
  assert.equal(countEditorSubtitles(undefined), 0);
  assert.equal(countEditorSubtitles({}), 0);

  // SuperAgent canvas_author writes top-level data.subtitles without editorTimeline.
  const authored = {
    subtitles: [
      { startSec: 0, endSec: 2.5, text: '第一句台词' },
      { startSec: 2.5, endSec: 5.0, text: '第二句台词' },
      { start: 5000, end: 7500, text: '毫秒格式字幕' },
    ],
  };
  assert.equal(countEditorSubtitles(authored), 3);
  const parsed = extractNodeSubtitleCues(authored);
  assert.equal(parsed[2]?.startSec, 5);
  assert.equal(parsed[2]?.endSec, 7.5);
  assert.equal(parsed[2]?.text, '毫秒格式字幕');

  // editorTimeline.subtitles takes precedence when populated.
  const withTimeline = {
    subtitles: [{ startSec: 0, endSec: 1, text: 'old' }],
    editorTimeline: {
      subtitles: [
        { id: 's1', startSec: 0, endSec: 1.5, text: 'timeline 1' },
        { id: 's2', startSec: 1.5, endSec: 3.0, text: 'timeline 2' },
      ],
    },
  };
  assert.equal(countEditorSubtitles(withTimeline), 2);
  assert.equal(extractNodeSubtitleCues(withTimeline)[0]?.id, 's1');

  // Raw SRT fallback.
  const srtNode = {
    subtitlesSrt: '1\n00:00:00,000 --> 00:00:02,000\n你好世界\n\n2\n00:00:02,500 --> 00:00:04,000\n第二句\n',
  };
  assert.equal(countEditorSubtitles(srtNode), 2);
  assert.equal(extractNodeSubtitleCues(srtNode)[1]?.text, '第二句');

  // Seconds-valued start/end & alias fields (startTime/endTime/line/from/to)
  const secondsStyle = {
    subtitles: [
      { start: 0.2, end: 2.8, text: '秒级字幕一' },
      { startTime: 3.0, endTime: 5.5, line: '秒级字幕二' },
    ],
  };
  const parsedSec = extractNodeSubtitleCues(secondsStyle);
  assert.equal(parsedSec.length, 2);
  assert.equal(parsedSec[0]?.startSec, 0.2);
  assert.equal(parsedSec[0]?.endSec, 2.8);
  assert.equal(parsedSec[1]?.text, '秒级字幕二');
});

test('OPEND-8708 & OPEND-8699: reconcileSavedEditorTimeline moves legacy A1 BGM clip to A2 (0s) and hydrates missing subtitles from VO nodes', () => {
  const canvas = {
    nodes: [
      {
        id: 'vo-1a',
        type: 'audio',
        position: { x: 100, y: 100 },
        data: { label: 'VO 1', mode: 'text-to-speech', model: 'byteplus-tts-2', dialogueText: '你真要跟我回村？', durationSec: 3.2 },
      },
      {
        id: 'vo-1b',
        type: 'audio',
        position: { x: 200, y: 100 },
        data: { label: 'VO 2', mode: 'text-to-speech', model: 'byteplus-tts-2', dialogueText: '走，现在就出发！', durationSec: 2.8 },
      },
      {
        id: 'bgm-1',
        type: 'audio',
        position: { x: 300, y: 100 },
        data: { label: 'BGM 46s 都市轻喜剧', role: 'bgm', model: 'elevenlabs-music-v2', durationSec: 46 },
      },
      {
        id: 'editor-1',
        type: 'editor',
        position: { x: 600, y: 100 },
        data: {
          label: '成片',
          editorTimeline: {
            aspectRatio: '16:9',
            fps: 24,
            resolution: '1080p',
            burnSubtitles: false,
            keepClipAudio: true,
            subtitles: [],
            clips: [
              { id: 'v1', label: 'Shot 1', track: 'video', kind: 'video', assetPath: 'v1.mp4', startSec: 0, durationSec: 46, trimStartSec: 0, trimEndSec: 46, speed: 1, volume: 1, muted: false },
              { id: 'a1', label: 'VO 1', track: 'audio-vo', kind: 'audio', sourceNodeId: 'vo-1a', assetPath: 'vo1.mp3', startSec: 0, durationSec: 3.2, trimStartSec: 0, trimEndSec: 3.2, speed: 1, volume: 1, muted: false },
              { id: 'a2', label: 'VO 2', track: 'audio-vo', kind: 'audio', sourceNodeId: 'vo-1b', assetPath: 'vo2.mp3', startSec: 3.2, durationSec: 2.8, trimStartSec: 0, trimEndSec: 2.8, speed: 1, volume: 1, muted: false },
              { id: 'bgm', label: 'BGM 46s 都市轻喜剧', track: 'audio-vo', kind: 'audio', sourceNodeId: 'bgm-1', assetPath: 'bgm.mp3', startSec: 38.256, durationSec: 46, trimStartSec: 0, trimEndSec: 46, speed: 1, volume: 1, muted: false },
            ],
          },
        },
      },
    ],
    edges: [],
  } as never;

  const editorNode = (canvas as { nodes: Array<{ id: string; data: { editorTimeline: never } }> }).nodes[3]!;
  // Before reconciliation: BGM at 38.256 + 46 = 84.256s
  assert.ok(computeTimelineDuration(editorNode.data.editorTimeline) > 84);

  const reconciled = reconcileSavedEditorTimeline(editorNode.data.editorTimeline, editorNode as never, canvas);
  const bgmClip = reconciled.clips.find((c) => c.id === 'bgm')!;
  assert.equal(bgmClip.track, 'audio-bgm');
  assert.equal(bgmClip.startSec, 0);
  assert.equal(bgmClip.volume, 0.25);
  assert.equal(computeTimelineDuration(reconciled), 46);
  assert.equal(reconciled.subtitles.length, 2);
  assert.equal(reconciled.subtitles[0]?.text, '你真要跟我回村？');
  assert.equal(reconciled.subtitles[1]?.startSec, 3.2);
  assert.equal(reconciled.burnSubtitles, true);
  assert.equal(countReconciledEditorSubtitles(editorNode as never, canvas), 2);
});

test('OPEND-8765: sanitizeTemplateNodeLabel localizes Chinese sample node labels in English locale', () => {
  assert.equal(sanitizeTemplateNodeLabel('图片生成', 'IMAGE', 0, false), 'Image Generation');
  assert.equal(sanitizeTemplateNodeLabel('角色对白配音', 'AUDIO', 1, false), 'Voiceover TTS');
  assert.equal(sanitizeTemplateNodeLabel('未知中文节点', 'VIDEO', 2, false), 'VIDEO 3');
  assert.equal(sanitizeTemplateNodeLabel('图片生成', 'IMAGE', 0, true), '图片生成');
});
