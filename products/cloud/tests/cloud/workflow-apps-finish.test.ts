import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { fitBeatLinesToDuration, normalizeBeatLines } from '../../src/services/workflow-app-drama-director.ts';
import { prepareDramaFinish, resolveDramaCanvas } from '../../src/services/workflow-app-drama-finish.ts';
import { WorkflowAppRunner } from '../../src/services/workflow-app-runner.ts';
import { createMemoryWorkflowAppsStore } from '../../src/services/workflow-apps-store.ts';
import {
  createFfmpegWorkflowAppStitcher,
  DramaClipAspectError,
  DramaClipDurationError,
  validateDramaClips,
  dramaDeliverySeconds,
  validateDramaDelivery,
} from '../../src/services/workflow-app-stitcher.ts';

function hasMediaRuntime() {
  const filters = spawnSync('ffmpeg', ['-hide_banner', '-filters'], { encoding: 'utf8' });
  return filters.stdout?.includes(' ass ') && spawnSync('ffprobe', ['-version']).status === 0 &&
    spawnSync('python3', ['-I', '-B', '-c', 'import numpy']).status === 0;
}

describe('drama ad post-production', () => {
  it('uses speech windows, while preserving quiet tracks, isolated effects and protected phrases', t => {
    if (spawnSync('python3', ['-I', '-B', '-c', 'import numpy']).status !== 0) {
      t.skip('requires the worker NumPy runtime');
      return;
    }
    const tests = fileURLToPath(new URL('./test_drama_caption_sync.py', import.meta.url));
    execFileSync('python3', ['-I', '-B', tests], { timeout: 15_000, stdio: 'pipe' });
  });

  it('uses the pre-mix voice for exported subtitle timing on both finishing paths', async t => {
    if (!hasMediaRuntime()) {
      t.skip('requires the worker-media runtime with FFmpeg, libass, ffprobe and NumPy');
      return;
    }
    const buffer = execFileSync('ffmpeg', [
      '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=s=180x320:r=25',
      '-f', 'lavfi', '-i', 'sine=frequency=520:duration=4',
      '-af', "volume=0:enable='not(between(t,0.4,1.4)+between(t,2.6,3.6))'",
      '-t', '4', '-c:a', 'aac', '-c:v', 'libx264', '-threads', '1', '-movflags', 'frag_keyframe+empty_moov',
      '-f', 'mp4', 'pipe:1',
    ], { timeout: 15_000 });
    const shots = [{ index: 1, durationSec: 4, dialogue: '', lines: [
      { speaker: 'Host', text: 'Welcome', startSec: 0.08 }, { speaker: 'Guest', text: 'Thanks', startSec: 2 },
    ] }];
    for (const templateId of ['commerce-dialogue', undefined] as const) {
      const result = await createFfmpegWorkflowAppStitcher().stitchDramaAd({
        workspaceId: 'w', runId: 'pauses', srt: '', finish: { templateId, shots },
        clips: [{ index: 1, buffer }],
      });
      assert.equal(result.durationSec, 4);
      assert.match(result.alignedSrt!, /00:00:00,3\d\d --> 00:00:01,[45]\d\d\nWelcome/);
      assert.match(result.alignedSrt!, /00:00:02,5\d\d --> 00:00:03,[67]\d\d\nThanks/);
    }
  });

  const silent = { index: 1, durationSec: 2, dialogue: '', lines: [] };
  const spoken = {
    index: 2, durationSec: 3, dialogue: 'Speaker: fallback',
    lines: [{ startSec: 0.1, speaker: '主持人', text: '现在下单这款经典礼盒只要￥99.90元。' }],
  };
  it('follows the actual clip order and duration while preserving dialogue and prices', () => {
    const timeline = prepareDramaFinish({ shots: [spoken, silent], keywords: ['经典礼盒'] }, [1, 2]);
    assert.equal(timeline.duration, 5);
    assert.deepEqual(timeline.scenes[0].lines, []);
    assert.equal(timeline.cues[0].start, 2.1);
    assert.equal(timeline.cues.at(-1)?.end, 5);
    const text = timeline.cues.map(c => c.text).join('\n');
    assert.ok(text.includes('￥99.90元'));
    assert.ok(text.includes('经典礼盒'));
    assert.equal(text.replaceAll('\n', ''), spoken.lines[0].text);
  });

  it('rejects missing or duplicate clips and impossible shot timing', () => {
    assert.throws(() => prepareDramaFinish({ shots: [] }, []));
    assert.throws(() => prepareDramaFinish({ shots: [silent, spoken] }, [1, 1]));
    assert.throws(() => prepareDramaFinish({ shots: [spoken] }, [1]));
    assert.throws(() => prepareDramaFinish({
      shots: [{ ...spoken, lines: [{ ...spoken.lines[0], startSec: 3 }] }],
    }, [2]));
  });

  it('renders rough, balanced and captioned cuts with one silent source and one spoken source', async t => {
    if (!hasMediaRuntime()) {
      t.skip('requires the worker-media runtime with FFmpeg, libass, ffprobe and NumPy');
      return;
    }
    const clip = (sound: boolean) => execFileSync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=s=360x640:r=24',
      ...(sound ? ['-f', 'lavfi', '-i', 'sine=frequency=440', '-c:a', 'aac'] : []),
      '-t', '2', '-c:v', 'libx264', '-threads', '1', '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1',
    ], { timeout: 15000 });
    const objects = new Map<string, Buffer>();
    const stitcher = createFfmpegWorkflowAppStitcher({
      async putObject(key, body) {
        assert.ok(Buffer.isBuffer(body));
        objects.set(key, body);
      },
    });
    const result = await stitcher.stitchDramaAd({
      workspaceId: 'w', runId: 'test', srt: 'old timing',
      clips: [{ index: 2, buffer: clip(true) }, { index: 1, buffer: clip(false) }],
      finish: { shots: [silent, { index: 2, durationSec: 2, dialogue: 'Try this.' }] },
    });
    assert.equal(result.durationSec, 4);
    assert.match(result.alignedSrt!, /00:00:02,000 --> 00:00:04,000\nTry this\./);
    assert.equal(objects.size, 3);
    const clean = objects.get(result.cleanStorageKey)!;
    const final = objects.get(result.finalStorageKey)!;
    assert.ok(clean.length && final.length);
    assert.notDeepEqual(objects.get(result.roughCut!.storageKey), clean);
    assert.notDeepEqual(clean, final);
    const frame = (input: Buffer) => execFileSync('ffmpeg', [
      '-loglevel', 'error', '-i', 'pipe:0', '-ss', '3', '-frames:v', '1', '-pix_fmt', 'gray', '-f', 'rawvideo', 'pipe:1',
    ], { input, timeout: 15000 });
    assert.ok(!frame(clean).some(px => px > 128));
    assert.ok(frame(final).some(px => px > 128));
  });

  it('runs packaged assembly for authored and new template plans, keeping its cue boundaries and text rules', async t => {
    if (!hasMediaRuntime()) {
      t.skip('requires the worker-media runtime with FFmpeg, libass, ffprobe and NumPy');
      return;
    }
    const buffer = execFileSync('ffmpeg', [
      '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=s=180x320:r=25', '-t', '2',
      '-c:v', 'libx264', '-threads', '1', '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1',
    ], { timeout: 15000 });
    const shots = [{
      index: 4, durationSec: 2, dialogue: '', lines: [
        { speaker: 'A', text: 'Try this.', startSec: 0.08 },
        { speaker: 'B', text: 'Sure!', startSec: 1.02 },
      ],
    }];
    for (const templateId of ['commerce-dialogue', 'commerce-dialogue/yam-v1'] as const) {
      const finish = { templateId, shots };
      assert.equal(prepareDramaFinish(finish, [4]).aspectRatio, '9:16');
      if (templateId === 'commerce-dialogue/yam-v1') {
        assert.throws(() => prepareDramaFinish({ ...finish, aspectRatio: '16:9' }, [4]), /9:16/);
      } else {
        assert.equal(prepareDramaFinish({ ...finish, aspectRatio: '16:9' }, [4]).aspectRatio, '16:9');
      }
      assert.throws(() => prepareDramaFinish({ ...finish, aspectRatio: '1:1' }, [4]), /9:16/);
      const result = await createFfmpegWorkflowAppStitcher().stitchDramaAd({
        workspaceId: 'w', runId: 'packaged', srt: 'discard', clips: [{ index: 4, buffer }], finish,
      });
      assert.equal(result.durationSec, 2);
      assert.ok(result.cleanBytes && result.finalBytes && result.roughCut?.bytes);
      assert.equal(result.alignedSrt, [
        '1', '00:00:00,080 --> 00:00:01,020', 'Try this', '',
        '2', '00:00:01,020 --> 00:00:02,000', 'Sure!', '',
      ].join('\n'));
    }
  });

  it('matches per-scene rounding, even half frames and template frame-rate fallback', () => {
    const shots = [9, 9, 8, 9, 10, 10].map((durationSec, i) => ({ ...silent, index: i + 1, durationSec }));
    const ids = shots.map(shot => shot.index);
    const timing = prepareDramaFinish({ templateId: 'commerce-dialogue', shots }, ids);
    const rate = { frameRate: 13020 / 541, frameRateDenominator: 541 };
    assert.ok(Math.abs(dramaDeliverySeconds(timing, rate) - 55.097235) < 0.000001);
    assert.equal(dramaDeliverySeconds(prepareDramaFinish({ shots }, ids), rate), 55);
    assert.equal(dramaDeliverySeconds(timing, { ...rate, frameRateDenominator: 1002 }), 55);
    assert.equal(dramaDeliverySeconds(timing, { frameRate: 75 }), 55);
    assert.equal(dramaDeliverySeconds(timing, { frameRate: 25 }), 55);
    assert.equal(dramaDeliverySeconds(timing, { frameRate: 24.5 }), (3 * 220 + 196 + 2 * 245) / 24.5);
    assert.equal(dramaDeliverySeconds(timing, { frameRate: 25.5 }), (3 * 230 + 204 + 2 * 255) / 25.5);
  });

  it('keeps the 90ms tolerance and distinguishes audio, dimensions and truncated video from container drift', () => {
    const meta = { width: 1080, height: 1920, durationSec: 55.098, videoDurationSec: 55.097, hasAudio: true };
    const seconds = 1326 * 541 / 13020;
    validateDramaDelivery('clean', meta, meta, seconds);
    assert.throws(() => validateDramaDelivery('clean', meta, meta, 55), /video duration/);
    assert.throws(() => validateDramaDelivery('final', null, meta, seconds), /Cannot read/);
    assert.throws(() => validateDramaDelivery('final', { ...meta, hasAudio: false }, meta, seconds), /audio track/);
    assert.throws(() => validateDramaDelivery('final', { ...meta, width: 1920 }, meta, seconds), /dimensions/);
    for (const direction of [-1, 1]) {
      validateDramaDelivery('final', { ...meta, durationSec: seconds + direction * 0.09 }, meta, seconds);
      assert.throws(() => validateDramaDelivery('final', {
        ...meta, durationSec: seconds + direction * 0.091,
      }, meta, seconds), /final container duration/);
      assert.throws(() => validateDramaDelivery('clean', {
        ...meta, videoDurationSec: seconds + direction * 0.091,
      }, meta, seconds), /clean video duration/);
    }
  });

  it('keeps freeform unsorted/clamped lines and snapped durations valid for ad finishing', () => {
    const normalized = normalizeBeatLines(
      [
        { speaker: 'B', text: 'Second line', startSec: 4.95 },
        { speaker: 'A', text: 'First line', startSec: 0.2 },
        { speaker: 'C', text: 'Third line', startSec: 9.5 },
      ],
      5,
      '',
    );
    const finishFromNormalized = prepareDramaFinish({
      shots: [{ index: 1, durationSec: 5, dialogue: 'fallback', lines: normalized }],
    }, [1]);
    assert.equal(finishFromNormalized.scenes[0].lines.length, 3);
    assert.deepEqual(finishFromNormalized.scenes[0].lines.map((l) => l.text), ['First line', 'Second line', 'Third line']);

    const snapped = fitBeatLinesToDuration(
      [
        { speaker: 'A', text: 'Opening', startSec: 0.2 },
        { speaker: 'B', text: 'Late reveal', startSec: 6.4 },
      ],
      8,
      5,
    );
    assert.ok(snapped[0].startSec < snapped[1].startSec && snapped[1].startSec < 5);
    const finishFromSnapped = prepareDramaFinish({
      shots: [{ index: 1, durationSec: 5, dialogue: 'fallback', lines: snapped }],
    }, [1]);
    assert.equal(finishFromSnapped.duration, 5);
  });

  it('uses legacy SRT-only stitch compatibility path when re-stitching pre-v2 saved plans', async () => {
    const store = createMemoryWorkflowAppsStore();
    const owner = { workspaceId: 'ws-legacy', userId: 'u-legacy' };
    const [created] = await store.createRuns(owner, [{
      batchId: 'b_legacy',
      appSlug: 'drama-ad',
      title: 'Legacy Run',
      mode: 'auto',
      input: { title: 'Legacy Run', script: 'Host: Hi' },
      state: {
        steps: [
          { id: 'plan', label: 'Plan', kind: 'llm', status: 'succeeded' },
          { id: 'turnaround', label: 'Turnaround', kind: 'image', status: 'succeeded' },
          { id: 'shots', label: 'Shots', kind: 'video', status: 'succeeded' },
          { id: 'stitch', label: 'Stitch', kind: 'stitch', status: 'pending' },
        ],
        outputs: {},
        traces: [],
        plan: {
          title: 'Legacy Run',
          visualStyle: '9:16',
          characters: [{ name: 'Host', appearance: 'host', wardrobe: 'shirt' }],
          beats: [{ index: 1, durationSec: 5, camera: 'wide', action: 'talk', dialogue: 'Hi', visualPrompt: 'talk' }],
          srt: '1\n00:00:00,000 --> 00:00:05,000\nHi\n',
        },
        turnaround: { version: 1, prompt: 'cast', status: 'succeeded', assetId: 'a0', versionId: 'v0' },
        shots: [{
          index: 1, slot: 'shot_01', label: 'Clip 01', version: 1, durationSec: 5,
          dialogue: 'Hi', lines: [{ speaker: 'Host', text: 'Hi', startSec: 6.5 }],
          visualPrompt: 'talk', status: 'succeeded', assetId: 'a1', versionId: 'v1',
        }],
      },
      actorSnapshot: { userId: 'u-legacy', workspaceId: 'ws-legacy', workspaceType: 'personal', role: 'owner', authMode: 'oidc', scopes: ['assets:read', 'media:generate'] },
    }]);
    await store.updateRunProgress(owner.workspaceId, created.runId, { status: 'running', currentStep: 'stitch', releaseLease: true });
    let receivedFinish: unknown = 'unset';
    const runner = new WorkflowAppRunner({
      store,
      mediaJobs: {
        async submitGeneration() { throw new Error('unexpected'); },
        async getJob() { throw new Error('unexpected'); },
        async cancelJob() { return {}; },
      },
      readAssetBytes: async () => Buffer.from('0000ftypmp42' + 'x'.repeat(64)),
      stitcher: {
        async stitchDramaAd({ workspaceId, runId, finish }) {
          receivedFinish = finish;
          return {
            cleanStorageKey: `workspaces/${workspaceId}/workflow-apps/${runId}/clean.mp4`,
            cleanBytes: 100,
            finalStorageKey: `workspaces/${workspaceId}/workflow-apps/${runId}/final.mp4`,
            finalBytes: 100,
            usedFfmpeg: true,
          };
        },
      },
    });
    assert.equal(await runner.tickOnce(), true);
    assert.equal(receivedFinish, undefined);
    const done = await store.getRun(owner, 'drama-ad', created.runId);
    assert.equal(done?.status, 'succeeded');
  });

  it('accepts the original director’s frame clock for fractional-rate video from Seedance', async t => {
    if (!hasMediaRuntime()) {
      t.skip('requires the worker-media runtime with FFmpeg, libass, ffprobe and NumPy');
      return;
    }
    // The first returned 9s shot contained 217 frames at an average of 13020/541 fps.
    const durations = [9, 9, 8, 9, 10, 10];
    const samples = new Map<number, Buffer>();
    for (const seconds of new Set(durations)) {
      samples.set(seconds, execFileSync('ffmpeg', [
        '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=s=90x160:r=13020/541',
        '-frames:v', String(Math.round(seconds * 13020 / 541)), '-c:v', 'libx264', '-threads', '1',
        '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1',
      ], { timeout: 15000 }));
    }
    const shots = durations.map((durationSec, i) => ({
      index: i + 1, durationSec, dialogue: 'test', lines: [{ speaker: 'A', text: 'test', startSec: 0.08 }],
    }));
    const result = await createFfmpegWorkflowAppStitcher().stitchDramaAd({
      workspaceId: 'w', runId: 'fractional', srt: '', finish: { templateId: 'commerce-dialogue', shots },
      clips: shots.map(({ index, durationSec }) => ({ index, buffer: samples.get(durationSec)! })),
    });
    assert.ok(Math.abs(result.durationSec! - 1326 * 541 / 13020) < 0.00001);
    assert.ok(result.cleanBytes && result.finalBytes);
  });

  it('reports every out-of-format clip with its persisted index, including incorrect durations', () => {
    const indices = [1, 3, 4, 6, 7];
    const shots = indices.map(index => ({ index, durationSec: 5, dialogue: '' }));
    const timeline = prepareDramaFinish({ shots, aspectRatio: '9:16' }, indices);
    const portrait = { width: 1080, height: 1920, durationSec: 5, hasAudio: true };
    const wide = { ...portrait, width: 1280, height: 720 };
    const clips = [portrait, wide, { ...portrait, durationSec: 4.34 },
      { ...portrait, width: 1120, durationSec: 5.66 }, portrait];
    assert.throws(() => validateDramaClips(clips, timeline), (error) => {
      assert.ok(error instanceof DramaClipAspectError);
      assert.equal(error.expectedAspectRatio, '9:16');
      assert.deepEqual(error.clipIndices, [3, 6]);
      assert.deepEqual(error.durationClipIndices, [4, 6]);
      return true;
    });
    assert.throws(() => validateDramaClips(clips.map(c => ({ ...portrait, durationSec: c.durationSec })), timeline),
      { name: DramaClipDurationError.name, clipIndices: [4, 6] });
    assert.throws(() => validateDramaClips(indices.map(() => ({ ...portrait, videoDurationSec: 3.5 })), timeline),
      DramaClipDurationError);
    validateDramaClips(indices.map(() => ({ ...portrait, width: 1088, durationSec: 5.65 })), timeline);
  });

  it('checks the requested format, retaining the legacy canvas when none is declared', () => {
    const wide = { width: 1280, height: 720, durationSec: 2, hasAudio: false };
    const square = { ...wide, width: 720 };
    for (const [aspectRatio, clip] of [['16:9', wide], ['1:1', square]] as const) {
      const timeline = prepareDramaFinish({ shots: [silent], aspectRatio }, [1]);
      validateDramaClips([clip], timeline);
      assert.throws(() => validateDramaClips([{ ...clip, height: 1280 }], timeline), DramaClipAspectError);
    }
    validateDramaClips([wide], prepareDramaFinish({ shots: [silent] }, [1]));
    assert.deepEqual(resolveDramaCanvas([wide, square]), { width: 1280, height: 720, targetRatio: undefined });
    assert.throws(() => resolveDramaCanvas([wide], '0:0'), /Invalid drama ad aspect ratio/);
  });

  it('rejects landscape inserts before publishing any cut and retains all edges of near-portrait footage', async t => {
    if (!hasMediaRuntime()) {
      t.skip('requires the worker-media runtime with FFmpeg, libass, ffprobe and NumPy');
      return;
    }
    const clip = (size: string) => execFileSync('ffmpeg', [
      '-loglevel', 'error', '-f', 'lavfi', '-i', `color=c=gray:s=${size}:r=24,drawbox=0:0:iw:ih:white:4`,
      '-t', '1', '-c:v', 'libx264', '-threads', '1', '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1',
    ], { timeout: 15000 });
    const wide = clip('320x180');
    const near = clip('276x480');
    const portrait = clip('180x320');
    const objects = new Map<string, Buffer>();
    const stitcher = createFfmpegWorkflowAppStitcher({
      async putObject(key, body) {
        assert.ok(Buffer.isBuffer(body));
        objects.set(key, body);
      },
    });
    const stitch = (sources: Buffer[]) => {
      const clips = sources.map((buffer, i) => ({ index: i + 1, buffer }));
      const shots = clips.map(({ index }) => ({ index, durationSec: 1, dialogue: 'Full frame' }));
      return stitcher.stitchDramaAd({
        workspaceId: 'w', runId: 'portrait', srt: '', clips, finish: { shots, aspectRatio: '9:16' },
      });
    };
    for (const sources of [[wide], [wide, wide], [portrait, wide, portrait]]) {
      await assert.rejects(stitch(sources), DramaClipAspectError);
      assert.equal(objects.size, 0);
    }
    const result = await stitch([near, portrait]);
    const [w, h] = [270, 480];
    for (const key of [result.roughCut!.storageKey, result.cleanStorageKey, result.finalStorageKey]) {
      const input = objects.get(key)!;
      const size = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries',
        'stream=width,height', '-of', 'csv=p=0', 'pipe:0'], { input, timeout: 15000 });
      assert.equal(size.toString().trim(), `${w},${h}`);
      for (const second of ['0.5', '1.5']) {
        const frame = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', 'pipe:0', '-ss', second,
          '-frames:v', '1', '-pix_fmt', 'gray', '-f', 'rawvideo', 'pipe:1'], { input, timeout: 15000 });
        const center = w * h / 2;
        assert.ok(frame[center + 1] > 220 && frame[center + w - 2] > 220, 'left and right edges remain visible');
        assert.ok(frame[w + w / 2] > 220 && frame[w * h - 2 * w + w / 2] > 220, 'top and bottom edges remain visible');
        assert.ok(frame[center + w / 2] > 110);
      }
    }
  });
});
