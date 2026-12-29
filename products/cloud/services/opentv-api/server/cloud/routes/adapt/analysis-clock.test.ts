import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { it } from 'node:test';
import { checkedBeats, selection } from './analysis-clock.ts';
import { contactPlan, extractFrames, probe } from '../../workers/media/ffmpeg.ts';
import { mediaConfig, withSandbox, type Sandbox } from '../../workers/media/runtime.ts';

it('anchors the sheet at both ends while bounding long clips and honoring the selected range', () => {
  for (const seconds of [0.5, 1, 12, 90, 196.933333, 300, 1800]) {
    const { frameTimes, columns } = contactPlan(seconds);
    assert.equal(frameTimes[0], 0);
    assert.ok(frameTimes.length <= 32 && frameTimes.length % columns === 0);
    assert.ok(seconds - frameTimes.at(-1)! <= 0.401);
    assert.ok(frameTimes.every((t, i) => !i || t > frameTimes[i - 1]));
  }
  const sub = selection({ width: 540, height: 960, duration: 197 }, { startSec: 102, endSec: 210 }, 24);
  assert.equal(sub.aspectRatio, '9:16');
  assert.equal(sub.durationSec, 95);
  assert.equal(sub.frameTimes?.at(-1), 94.6);
  const legacy = selection({ width: 720, height: 720, duration: 120 }, {}, 12);
  assert.equal(legacy.aspectRatio, '1:1');
  assert.equal(legacy.frameTimes?.at(-1), 110);
  const long = selection({ duration: 600 }, {}, 32);
  assert.deepEqual(long.windows, [{ start: 0, end: 300 }, { start: 298, end: 600 }]);
});

it('reports the displayed orientation of rotated phone footage', async () => {
  const sandbox = { config: mediaConfig({}), run: async (_: string, args: string[]) => {
    assert.ok(args.some(arg => arg.includes('stream_side_data=rotation')));
    return JSON.stringify({ format: { format_name: 'mov' },
      streams: [{ codec_type: 'video', duration: '10.5', width: 1920, height: 1080, side_data_list: [{ rotation: -90 }] }] });
  } } as Sandbox;
  const info = await probe(sandbox, 'clip.mp4');
  assert.equal(selection(info, {}, 16).aspectRatio, '9:16');
});

it('uses a matching sheet clock and tile count in the FFmpeg selection, including the final partial interval', async () => {
  await withSandbox(mediaConfig({}), async sandbox => {
    const sample = { width: 960, height: 540, duration: 205, hasAudio: true, isImage: false, format: 'mov' };
    sandbox.run = async (_binary, args) => {
      const filter = args[args.indexOf('-filter_complex') + 1];
      const seek = args.indexOf('-ss');
      assert.ok(seek > 0 && seek < args.indexOf('-i'));
      assert.deepEqual(args.slice(seek, seek + 4), ['-ss', '5', '-t', '197']);
      assert.match(filter, /setpts=PTS-STARTPTS/);
      assert.match(filter, /fps=23\/196\.6:start_time=0:round=up/);
      assert.match(filter, /tile=4x6/);
      const count = Number(args[args.indexOf('-frames:v') + 1]);
      assert.equal(count, 24);
      await Promise.all(Array.from({ length: count }, (_, i) =>
        writeFile(join(sandbox.dir, 'frame-' + String(i + 1).padStart(2, '0') + '.jpg'), '')));
      return '';
    };
    const result = await extractFrames(sandbox, 'reference.mp4', sample, 5, 202);
    assert.equal(result.frames.at(-1), 'frame-24.jpg');
  });
});

it('normalizes numeric or legacy clocks without stretching genuine pauses or rounded endings', () => {
  const beats = checkedBeats([
    { startSec: 0, endSec: 12.75, timeRange: 'invented' },
    { timeRange: '00:13 – 00:01:01' },
    { timeRange: '61秒～120秒' },
  ], 119.92);
  assert.deepEqual(beats.map(b => b.timeRange), ['00:00–00:12.75', '00:13–01:01', '01:01–01:59.92']);
  assert.equal(beats.at(-1)?.durationSec, 58.92);
});

it('fails closed on empty, disordered, gapped, fabricated or incomplete clocks', () => {
  for (const value of [undefined, [], [{}], [{ durationSec: 197 }], [{ timeRange: '0–200' }],
    [{ timeRange: '0–140' }, { timeRange: '100–197' }],
    [{ timeRange: '0–12' }, { timeRange: '178–197' }],
    [{ timeRange: '0–194' }], [{ timeRange: '00:00–00:197' }]]) {
    assert.throws(() => checkedBeats(value, 197), { message: 'INCOMPLETE_TIMELINE' });
  }
});

it('checks the selected interval on long sources, and never silently analyzes with zero reader windows', async () => {
  await withSandbox(mediaConfig({}), async sandbox => {
    const source = { width: 960, height: 540, duration: 2734.57, hasAudio: true, isImage: false, format: 'mov' };
    let calls = 0;
    sandbox.run = async (_binary, args) => {
      calls++;
      const count = Number(args[args.indexOf('-frames:v') + 1]);
      await Promise.all(Array.from({ length: count }, (_, i) =>
        writeFile(join(sandbox.dir, 'frame-' + String(i + 1).padStart(2, '0') + '.jpg'), '')));
      return '';
    };
    await assert.rejects(extractFrames(sandbox, 'video.mp4', source), { message: 'VIDEO_RANGE_TOO_LONG' });
    await assert.rejects(extractFrames(sandbox, 'video.mp4', source, 10, 1810.01), { message: 'VIDEO_RANGE_TOO_LONG' });
    await assert.rejects(extractFrames(sandbox, 'video.mp4', source, -1, 30), { message: 'Invalid source range' });
    sandbox.config.maxDuration = 3600;
    await assert.rejects(extractFrames(sandbox, 'video.mp4', source, 0, source.duration, true), { message: 'VIDEO_RANGE_TOO_LONG' });
    assert.equal(calls, 0);
    sandbox.config.maxDuration = 1800;
    assert.equal((await extractFrames(sandbox, 'video.mp4', source, 2400, 2460, true)).frames.length, 16);
    assert.equal((await extractFrames(sandbox, 'video.mp4', source, 60, 1860, true)).frames.length, 32);
  });
});
