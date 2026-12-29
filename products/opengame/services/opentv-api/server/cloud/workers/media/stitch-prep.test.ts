import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { promisify } from 'node:util';
import type { Pool } from 'pg';
import { projectAssets } from './assets.ts';
import { probe, stitch } from './ffmpeg.ts';
import { buildResolvedStitchPlan } from '../../routes/projects/stitch-plan.ts';
import { planSteps } from '../gen/plan.ts';
import { mapWithConcurrency, processMedia, stitchProgressKey, type StitchProgressUpdate } from './jobs.ts';
import type { MediaObjects } from './objects.ts';
import { mediaConfig, withSandbox, type Sandbox } from './runtime.ts';

const execFileAsync = promisify(execFile);

function findFfmpegBins(): { ffmpeg: string; ffprobe: string } | null {
  try {
    const ffmpeg = execFileSync('which', ['ffmpeg'], { encoding: 'utf8', timeout: 3000 }).trim();
    const ffprobe = execFileSync('which', ['ffprobe'], { encoding: 'utf8', timeout: 3000 }).trim();
    if (!ffmpeg || !ffprobe) return null;
    return { ffmpeg, ffprobe };
  } catch {
    // fail-open: skip real-ffmpeg integration test in environments without ffmpeg/ffprobe installed.
    return null;
  }
}

describe('cloud media stitch preparation and encoding defaults', () => {
  it('defaults stitchPreset to fast, validates OPENTV_FFMPEG_PRESET, and defaults prep concurrency to 4', () => {
    const defaults = mediaConfig({});
    assert.equal(defaults.stitchPreset, 'fast');
    assert.equal(defaults.stitchPrepConcurrency, 4);

    const custom = mediaConfig({ OPENTV_FFMPEG_PRESET: 'veryfast', OPENTV_STITCH_PREP_CONCURRENCY: '6' });
    assert.equal(custom.stitchPreset, 'veryfast');
    assert.equal(custom.stitchPrepConcurrency, 6);

    assert.throws(() => mediaConfig({ OPENTV_FFMPEG_PRESET: 'invalid-preset' }), /Invalid FFMPEG_PRESET/);
  });

  it('allocates distinct scratch filenames and deduplicates concurrent projectAssets fetches', async () => {
    const requestedNames: string[] = [];
    const fetchedBlobs: string[] = [];
    let failOnce = true;

    const db = {
      async query(_sql: string, params?: unknown[]) {
        const candidates = params?.[2] as string[];
        const id = candidates[0];
        if (id === 'flaky' && failOnce) {
          failOnce = false;
          throw new Error('transient db error');
        }
        return {
          rows: [{ asset_id: id, blob_sha256: `sha-${id}`, remote_cdn_url: null }],
          rowCount: 1,
        };
      },
    } as unknown as Pool;

    const store = {
      async get(_s: Sandbox, _ws: string, sha: string, name: string) {
        requestedNames.push(name);
        fetchedBlobs.push(sha);
        await new Promise(resolve => setTimeout(resolve, 15));
        return `/tmp/sandbox/${name}`;
      },
    } as unknown as MediaObjects;

    const sandbox = { dir: '/tmp/sandbox', config: mediaConfig({}), signal: new AbortController().signal } as unknown as Sandbox;
    const resolveAsset = projectAssets(sandbox, db, store, {
      workspaceId: 'ws_1',
      projectId: 'proj_1',
      jobId: 'job_1',
    });

    const [a1, a2, b1, c1] = await Promise.all([
      resolveAsset('clip-a'),
      resolveAsset('clip-a'),
      resolveAsset('clip-b'),
      resolveAsset('clip-c'),
    ]);

    assert.equal(a1, a2);
    assert.equal(new Set([a1, b1, c1]).size, 3);
    assert.equal(new Set(requestedNames).size, 3);
    assert.deepEqual(fetchedBlobs.sort(), ['sha-clip-a', 'sha-clip-b', 'sha-clip-c']);

    // Failed fetches must not poison the inflight cache for subsequent retries
    await assert.rejects(() => resolveAsset('flaky'), /transient db error/);
    const recovered = await resolveAsset('flaky');
    assert.match(recovered, /^\/tmp\/sandbox\/input-\d+$/);
  });

  it('runs mapWithConcurrency up to the bounded limit and stops on error or abort', async () => {
    let active = 0;
    let peak = 0;
    const order: number[] = [];

    await mapWithConcurrency([0, 1, 2, 3, 4, 5], 3, new AbortController().signal, async item => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise(resolve => setTimeout(resolve, 15));
      order.push(item);
      active -= 1;
    });

    assert.equal(peak, 3);
    assert.equal(order.length, 6);

    const aborted = new AbortController();
    aborted.abort(new Error('cancelled'));
    await assert.rejects(
      () => mapWithConcurrency([1, 2], 2, aborted.signal, async () => {}),
      /cancelled/,
    );
  });

  it('aborts sibling workers and restores sandbox disk budget cleanly when one concurrent download fails', async () => {
    const config = mediaConfig({ OPENTV_WORKER_TMP_MAX_BYTES: '1048576' });
    const initialBudget = config.disk.available;
    let siblingSettled = false;

    await assert.rejects(
      () =>
        withSandbox(config, async s => {
          await mapWithConcurrency(
            ['slow', 'boom'],
            2,
            s.signal,
            async item => {
              if (item === 'boom') {
                await new Promise(resolve => setTimeout(resolve, 10));
                throw new Error('download boom');
              }
              try {
                await s.save('input-0', (async function* () {
                  yield new Uint8Array(4096);
                  await new Promise(resolve => setTimeout(resolve, 500));
                  yield new Uint8Array(4096);
                })());
              } finally {
                siblingSettled = true;
              }
            },
            err => s.cancel?.(err),
          );
        }),
      /download boom/,
    );

    assert.equal(siblingSettled, true, 'sibling worker must settle before withSandbox tears down');
    assert.equal(config.disk.available, initialBudget, 'disk budget must be restored without leaks');
  });

  it('does not shrink accounted bytes when trackFiles measure overlaps active save streams', async () => {
    const config = mediaConfig({ OPENTV_WORKER_TMP_MAX_BYTES: '65536' });
    const initialBudget = config.disk.available;
    let releaseStream!: () => void;
    const streamGate = new Promise<void>(resolve => {
      releaseStream = resolve;
    });

    await withSandbox(config, async s => {
      const saving = s.save('streamed.bin', (async function* () {
        yield new Uint8Array(16384);
        await streamGate;
        yield new Uint8Array(16384);
      })());

      // Wait briefly so the first chunk is accounted while stream is still open
      await new Promise(resolve => setTimeout(resolve, 15));
      const budgetBeforeTrack = config.disk.available;
      assert.ok(budgetBeforeTrack <= initialBudget - 16384);

      await s.trackFiles(async () => {
        releaseStream();
        await saving;
        return 'ok';
      });
      assert.equal(config.disk.available, initialBudget - 32768);
    });

    assert.equal(config.disk.available, initialBudget);
  });

  it('passes -c:v libx264 -preset <stitchPreset> when running cloud ffmpeg stitch', async () => {
    const calls: Array<{ binary: string; args: string[] }> = [];
    const config = mediaConfig({ OPENTV_FFMPEG_PRESET: 'fast', OPENTV_FFMPEG_THREADS: '2' });
    const sandbox = {
      dir: '/tmp/sandbox',
      config,
      signal: new AbortController().signal,
      async run(binary: string, args: string[]) {
        calls.push({ binary, args });
        if (binary === config.ffprobe) {
          return JSON.stringify({
            format: { duration: '6.0', format_name: 'mov,mp4,m4a,3gp,3g2,mj2' },
            streams: [
              { codec_type: 'video', width: 720, height: 1280, duration: '6.0' },
              { codec_type: 'audio', duration: '6.0' },
            ],
          });
        }
        return '';
      },
    } as unknown as Sandbox;

    await stitch(
      sandbox,
      [
        { file: '/tmp/sandbox/input-0', info: { width: 720, height: 1280, duration: 3, hasAudio: true, format: 'mov,mp4', isImage: false } },
        { file: '/tmp/sandbox/input-1', info: { width: 720, height: 1280, duration: 3, hasAudio: true, format: 'mov,mp4', isImage: false } },
      ],
      [],
      [],
    );

    const encodeCall = calls.find(c => c.binary === config.ffmpeg && c.args.includes('libx264'));
    assert.ok(encodeCall, 'expected ffmpeg encode call with libx264');
    const codecIdx = encodeCall.args.indexOf('libx264');
    assert.equal(encodeCall.args[codecIdx + 1], '-preset');
    assert.equal(encodeCall.args[codecIdx + 2], 'fast');
  });

  it('uses lossless stream-copy fast-path on homogeneous MP4 clips and skips libx264 re-encode', async (t) => {
    const bins = findFfmpegBins();
    if (!bins) {
      t.skip('ffmpeg/ffprobe unavailable');
      return;
    }
    const config = mediaConfig({ FFMPEG_PATH: bins.ffmpeg, FFPROBE_PATH: bins.ffprobe });
    await withSandbox(config, async s => {
      const clip0 = join(s.dir, 'input-0');
      const clip1 = join(s.dir, 'input-1');
      await execFileAsync(bins.ffmpeg, [
        '-y', '-f', 'lavfi', '-i', 'color=c=red:s=360x640:d=2:r=24',
        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=2',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '2', '-f', 'mp4', clip0,
      ]);
      await execFileAsync(bins.ffmpeg, [
        '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=360x640:d=2:r=24',
        '-f', 'lavfi', '-i', 'sine=frequency=660:sample_rate=48000:duration=2',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '2', '-f', 'mp4', clip1,
      ]);

      const info0 = await probe(s, clip0);
      const info1 = await probe(s, clip1);
      const calls: Array<{ binary: string; args: string[] }> = [];
      const spied: Sandbox = {
        ...s,
        async run(binary: string, args: string[]) {
          calls.push({ binary, args });
          return s.run(binary, args);
        },
      };

      const res = await stitch(spied, [{ file: clip0, info: info0 }, { file: clip1, info: info1 }], [], []);
      assert.equal(res.info.hasAudio, true);
      assert.ok(Math.abs(res.info.duration - 4) <= 0.25, `expected ~4s duration, got ${res.info.duration}`);
      assert.ok((await stat(res.file)).size > 1000);
      assert.ok((await stat(res.cover)).size > 100);

      const copyCall = calls.find(c => c.binary === config.ffmpeg && c.args.includes('copy') && c.args.includes('concat'));
      assert.ok(copyCall, 'expected lossless -f concat -c copy fast-path call');
      assert.equal(copyCall.args.includes('-safe') && copyCall.args[copyCall.args.indexOf('-safe') + 1], '1');
      assert.equal(calls.some(c => c.binary === config.ffmpeg && c.args.includes('libx264')), false);
    });
  });

  it('falls back to normalized libx264 re-encode when stream-copy duration verification fails', async () => {
    const config = mediaConfig({ OPENTV_FFMPEG_PRESET: 'veryfast', OPENTV_FFMPEG_THREADS: '2' });
    await withSandbox(config, async s => {
      const calls: Array<{ binary: string; args: string[] }> = [];
      let probeCalls = 0;
      const mocked: Sandbox = {
        ...s,
        async run(binary: string, args: string[]) {
          calls.push({ binary, args });
          if (binary === config.ffprobe) {
            probeCalls += 1;
            // First ffprobe (after stream copy) simulates truncated 3s output; second (after re-encode) returns full 6s.
            const duration = probeCalls === 1 ? '3.0' : '6.0';
            return JSON.stringify({
              format: { duration, format_name: 'mov,mp4,m4a,3gp,3g2,mj2' },
              streams: [
                { codec_type: 'video', codec_name: 'h264', pix_fmt: 'yuv420p', width: 720, height: 1280, duration },
                { codec_type: 'audio', codec_name: 'aac', sample_rate: '48000', channels: 2, duration },
              ],
            });
          }
          return '';
        },
      };

      const homogeneousInfo = {
        width: 720,
        height: 1280,
        duration: 3,
        hasAudio: true,
        format: 'mov,mp4,m4a,3gp,3g2,mj2',
        isImage: false,
        videoCodec: 'h264',
        pixFmt: 'yuv420p',
        frameRate: '24/1',
        videoTimeBase: '1/12288',
      };
      const res = await stitch(
        mocked,
        [
          { file: join(s.dir, 'input-0'), info: homogeneousInfo },
          { file: join(s.dir, 'input-1'), info: homogeneousInfo },
        ],
        [],
        [],
      );
      assert.equal(res.info.duration, 6);
      assert.ok(calls.some(c => c.binary === config.ffmpeg && c.args.includes('copy') && c.args.includes('concat')));
      assert.ok(calls.some(c => c.binary === config.ffmpeg && c.args.includes('libx264')));
    });
  });

  it('skips stream-copy fast-path when transitions, filters, trims, or explicit targetLufs are requested', async () => {
    const config = mediaConfig({ OPENTV_FFMPEG_PRESET: 'fast', OPENTV_FFMPEG_THREADS: '2' });
    await withSandbox(config, async s => {
      const homogeneousInfo = {
        width: 720,
        height: 1280,
        duration: 3,
        hasAudio: true,
        format: 'mov,mp4,m4a,3gp,3g2,mj2',
        isImage: false,
        fps: 24,
        videoCodec: 'h264',
        pixFmt: 'yuv420p',
        frameRate: '24/1',
        videoTimeBase: '1/12288',
      };
      const runCase = async (
        clips: Array<{ file: string; info: typeof homogeneousInfo; transitionIn?: 'dissolve'; filterPreset?: 'cinema'; trimStartSec?: number }>,
        packaging?: { targetLufs?: number },
        expectedDuration = 6,
      ) => {
        const calls: Array<{ binary: string; args: string[] }> = [];
        const mocked: Sandbox = {
          ...s,
          async run(binary: string, args: string[]) {
            calls.push({ binary, args });
            if (binary === config.ffprobe) {
              return JSON.stringify({
                format: { duration: String(expectedDuration), format_name: 'mov,mp4,m4a,3gp,3g2,mj2' },
                streams: [
                  { codec_type: 'video', codec_name: 'h264', pix_fmt: 'yuv420p', width: 720, height: 1280, duration: String(expectedDuration) },
                  { codec_type: 'audio', duration: String(expectedDuration) },
                ],
              });
            }
            return '';
          },
        };
        await stitch(mocked, clips, [], [], packaging);
        assert.equal(calls.some(c => c.binary === config.ffmpeg && c.args.includes('concat')), false);
        assert.ok(calls.some(c => c.binary === config.ffmpeg && c.args.includes('libx264')));
      };

      await runCase(
        [
          { file: join(s.dir, 'input-0'), info: homogeneousInfo },
          { file: join(s.dir, 'input-1'), info: homogeneousInfo, transitionIn: 'dissolve' },
        ],
        undefined,
        5.5,
      );
      await runCase(
        [
          { file: join(s.dir, 'input-0'), info: homogeneousInfo, filterPreset: 'cinema' },
          { file: join(s.dir, 'input-1'), info: homogeneousInfo },
        ],
      );
      await runCase(
        [
          { file: join(s.dir, 'input-0'), info: homogeneousInfo, trimStartSec: 0.5 },
          { file: join(s.dir, 'input-1'), info: homogeneousInfo },
        ],
        undefined,
        5.5,
      );
      await runCase(
        [
          { file: join(s.dir, 'input-0'), info: homogeneousInfo },
          { file: join(s.dir, 'input-1'), info: homogeneousInfo },
        ],
        { targetLufs: -14 },
      );
    });
  });

  it('OPEND-8763: processMedia reports monotonic staged stitch progress and ignores progress callback errors', async () => {
    const bins = findFfmpegBins();
    if (!bins) return;
    assert.equal(stitchProgressKey('ws-1', 'job-9'), 'tv:stitch:progress:ws-1:job-9');

    const config = {
      ...mediaConfig({
        OPENTV_FFMPEG_PRESET: 'ultrafast',
        OPENTV_FFMPEG_THREADS: '2',
      }),
      ffmpeg: bins.ffmpeg,
      ffprobe: bins.ffprobe,
    };

    // Generate two tiny real 1s clips inside a temporary sandbox so processMedia exercises all 5 stages end-to-end
    const clipBuffers: Buffer[] = [];
    await withSandbox(config, async s => {
      const { readFile } = await import('node:fs/promises');
      for (let i = 0; i < 2; i += 1) {
        const out = join(s.dir, `src-${i}.mp4`);
        await execFileAsync(bins.ffmpeg, [
          '-y',
          '-f', 'lavfi', '-i', `color=c=${i === 0 ? 'blue' : 'red'}:s=320x240:r=24:d=1`,
          '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo:d=1',
          '-shortest',
          '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast',
          '-c:a', 'aac',
          out,
        ]);
        clipBuffers.push(await readFile(out));
      }
    });

    const shaA = 'a'.repeat(64);
    const shaB = 'b'.repeat(64);
    const blobBytes = new Map<string, Buffer>([
      [shaA, clipBuffers[0]],
      [shaB, clipBuffers[1]],
    ]);

    const queryFn = async (sql: string, params?: unknown[]) => {
      const text = sql.replace(/\s+/g, ' ').trim();
      if (text === 'BEGIN' || text === 'COMMIT' || text === 'ROLLBACK') return { rows: [], rowCount: 0 };
      if (text.includes("UPDATE tv_jobs SET status = 'running'")) return { rows: [{ job_id: 'job-progress-1' }], rowCount: 1 };
      if (text.startsWith('UPDATE tv_jobs SET status =')) return { rows: [{ status: 'succeeded' }], rowCount: 1 };
      if (text.includes('SELECT asset_id, blob_sha256, remote_cdn_url FROM tv_project_assets')) {
        const candidates = (params?.[2] as string[]) ?? [];
        if (candidates.includes('remote/clip-a.mp4')) {
          return { rows: [{ asset_id: 'remote/clip-a.mp4', blob_sha256: shaA, remote_cdn_url: null }], rowCount: 1 };
        }
        if (candidates.includes('remote/clip-b.mp4')) {
          return { rows: [{ asset_id: 'remote/clip-b.mp4', blob_sha256: shaB, remote_cdn_url: null }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 1 };
    };
    const db = {
      query: queryFn,
      async connect() {
        return { query: queryFn, release() {} };
      },
    } as unknown as Pool;

    const { writeFile, stat: fsStat } = await import('node:fs/promises');
    const store: MediaObjects = {
      async get(s, _ws, sha, name) {
        const file = join(s.dir, name);
        await writeFile(file, blobBytes.get(sha)!);
        return file;
      },
      async put(_s, _ws, file, contentType) {
        const st = await fsStat(file);
        return { blobSha256: 'c'.repeat(64), contentType, sizeBytes: st.size };
      },
    };

    const updates: StitchProgressUpdate[] = [];
    let shouldThrowOnce = true;
    const res = await processMedia(
      db,
      store,
      config,
      {
        kind: 'stitch',
        workspaceId: 'ws_1',
        projectId: 'proj_1',
        jobId: 'job-progress-1',
        standaloneExport: true,
        clips: ['remote/clip-a.mp4', 'remote/clip-b.mp4'],
      },
      false,
      undefined,
      async update => {
        updates.push(update);
        if (shouldThrowOnce) {
          shouldThrowOnce = false;
          throw new Error('transient redis failure');
        }
      },
    );

    assert.ok(res.outputs.video);
    const stages = updates.map(u => u.stage);
    assert.ok(stages.includes('downloading'));
    assert.ok(stages.includes('probing'));
    assert.ok(stages.includes('encoding'));
    assert.ok(stages.includes('uploading'));
    assert.ok(stages.includes('finalizing'));
    for (let i = 1; i < updates.length; i += 1) {
      assert.ok(
        updates[i].progress >= updates[i - 1].progress,
        `progress must be monotonic: ${JSON.stringify(updates)}`,
      );
    }
    assert.equal(updates[0].progress, 12);
    assert.equal(updates.at(-1)?.progress, 95);
  });

  it('OPEND-9236 E2E (real FFmpeg): keeps transition audio frame-synced, handles cut->dissolve timebases, keeps BGM after short VO, and runs full hybrid short-drama mix', async (t) => {
    const bins = findFfmpegBins();
    if (!bins) {
      t.skip('ffmpeg/ffprobe unavailable');
      return;
    }

    async function measureWindowMeanDb(file: string, startSec: number, durSec: number): Promise<number> {
      const { stderr } = await execFileAsync(bins!.ffmpeg, [
        '-ss', String(startSec), '-t', String(durSec), '-i', file,
        '-af', 'volumedetect', '-f', 'null', '-',
      ]);
      const match = /mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/.exec(stderr);
      return match ? Number(match[1]) : -91;
    }

    const config = mediaConfig({ FFMPEG_PATH: bins.ffmpeg, FFPROBE_PATH: bins.ffprobe, OPENTV_FFMPEG_PRESET: 'ultrafast' });

    // 1. Transition sync (3s + 3s + 3s with two 0.5s dissolves -> total 8.0s; Clip 3 starts at 5.0s, tone at +0.5s => 5.5s!)
    await withSandbox(config, async s => {
      const c1 = join(s.dir, 'sync-c1.mp4');
      const c2 = join(s.dir, 'sync-c2.mp4');
      const c3 = join(s.dir, 'sync-c3.mp4');
      await execFileAsync(bins.ffmpeg, [
        '-y', '-f', 'lavfi', '-i', 'color=c=black:s=360x640:d=3:r=24',
        '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo',
        '-t', '3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-f', 'mp4', c1,
      ]);
      await execFileAsync(bins.ffmpeg, [
        '-y', '-f', 'lavfi', '-i', 'color=c=navy:s=360x640:d=3:r=24',
        '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo',
        '-t', '3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-f', 'mp4', c2,
      ]);
      // Clip 3: 0.5s silence followed by 2.5s loud 1000Hz tone
      await execFileAsync(bins.ffmpeg, [
        '-y', '-f', 'lavfi', '-i', 'color=c=maroon:s=360x640:d=3:r=24',
        '-f', 'lavfi', '-i', 'sine=frequency=1000:sample_rate=48000:duration=2.5',
        '-filter_complex', '[1:a]adelay=500|500,apad,atrim=0:3[a]',
        '-map', '0:v:0', '-map', '[a]', '-t', '3',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '2', '-f', 'mp4', c3,
      ]);
      const [i1, i2, i3] = await Promise.all([probe(s, c1), probe(s, c2), probe(s, c3)]);
      const syncOut = await stitch(
        s,
        [
          { file: c1, info: i1, keepAudio: true },
          { file: c2, info: i2, keepAudio: true, transitionIn: 'dissolve', transitionDurationSec: 0.5 },
          { file: c3, info: i3, keepAudio: true, transitionIn: 'dissolve', transitionDurationSec: 0.5 },
        ],
        [],
        [],
      );
      assert.ok(Math.abs(syncOut.info.duration - 8) <= 0.25, `expected ~8s, got ${syncOut.info.duration}`);
      const beforeOnsetDb = await measureWindowMeanDb(syncOut.file, 4.6, 0.5);
      const afterOnsetDb = await measureWindowMeanDb(syncOut.file, 5.65, 0.7);
      assert.ok(beforeOnsetDb < -40, `expected silence before 5.5s onset, got ${beforeOnsetDb} dB`);
      assert.ok(afterOnsetDb > -25, `expected synced tone immediately after 5.5s (not 6.5s!), got ${afterOnsetDb} dB`);
    });

    // 2. Hard cut followed by dissolve + 6s BGM with 1s VO -> no timebase crash, BGM survives after VO ends!
    await withSandbox(config, async s => {
      const c1 = join(s.dir, 'mix-c1.mp4');
      const c2 = join(s.dir, 'mix-c2.mp4');
      const c3 = join(s.dir, 'mix-c3.mp4');
      const vo = join(s.dir, 'vo.wav');
      const bgm = join(s.dir, 'bgm.wav');
      for (const [file, color] of [[c1, 'red'], [c2, 'green'], [c3, 'blue']] as const) {
        await execFileAsync(bins.ffmpeg, [
          '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=360x640:d=2.5:r=24`,
          '-f', 'lavfi', '-i', 'sine=frequency=600:sample_rate=48000:duration=2.5',
          '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '2', '-f', 'mp4', file,
        ]);
      }
      await execFileAsync(bins.ffmpeg, [
        '-y', '-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=48000:duration=1.0', '-ac', '2', vo,
      ]);
      await execFileAsync(bins.ffmpeg, [
        '-y', '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000:duration=8.0', '-ac', '2', bgm,
      ]);

      // Full end-to-end TV Studio plan -> resolved stitch plan -> real FFmpeg execution!
      const graph = {
        aspectRatio: '9:16',
        nodes: [
          {
            id: 'v-intro',
            type: 'video',
            position: { x: 0, y: 0 },
            data: { model: 'seedance-2.0', mode: 'image-to-video', aspectRatio: '9:16', durationSec: 2, generateAudio: false, prompt: 'Silent push', outputAssets: [{ id: 'c1', relativePath: 'c1.mp4' }] },
          },
          {
            id: 'v-mid',
            type: 'video',
            position: { x: 200, y: 0 },
            data: { model: 'seedance-2.0', mode: 'reference-to-video', aspectRatio: '9:16', durationSec: 2, generateAudio: true, prompt: 'Spoken line one', outputAssets: [{ id: 'c2', relativePath: 'c2.mp4' }] },
          },
          {
            id: 'v-end',
            type: 'video',
            position: { x: 400, y: 0 },
            data: { model: 'seedance-2.0', mode: 'reference-to-video', aspectRatio: '9:16', durationSec: 2, generateAudio: true, prompt: 'Spoken line two', outputAssets: [{ id: 'c3', relativePath: 'c3.mp4' }] },
          },
          {
            id: 'vo-1',
            type: 'audio',
            position: { x: 0, y: 200 },
            data: { model: 'multi-tts', audioTrackKind: 'vo', startSec: 0, durationSec: 1, dialogueText: '风雨欲来。', outputAssets: [{ id: 'vo1', relativePath: 'vo1.wav' }] },
          },
          {
            id: 'bgm-1',
            type: 'audio',
            position: { x: 200, y: 200 },
            data: { model: 'music-v1', audioTrackKind: 'bgm', prompt: 'Strings', outputAssets: [{ id: 'bgm1', relativePath: 'bgm1.wav' }] },
          },
          { id: 'ed-1', type: 'editor', position: { x: 600, y: 0 }, data: {} },
        ],
        edges: [
          { id: 'e1', source: 'v-intro', target: 'ed-1' },
          { id: 'e2', source: 'v-mid', target: 'ed-1' },
          { id: 'e3', source: 'v-end', target: 'ed-1' },
          { id: 'e4', source: 'vo-1', target: 'ed-1' },
          { id: 'e5', source: 'bgm-1', target: 'ed-1' },
        ],
      };

      const plannedSteps = planSteps(
        graph as never,
        undefined,
        [
          {
            id: 'opendesign:seedance-2.0',
            name: 'Seedance 2.0',
            displayName: 'Seedance 2.0',
            providerId: 'opendesign-account',
            providerKind: 'opendesign-account',
            modality: 'video',
            categories: ['VIDEO'],
            description: '',
            supportedModes: ['text-to-video', 'image-to-video', 'reference-to-video'],
            capabilities: { audio: { values: ['on', 'off'], default: 'on' }, durations: [2, 5, 10], maxInputImages: 9 },
            source: 'live',
          },
          {
            id: 'opendesign:multi-tts',
            name: 'Multi TTS',
            displayName: 'Multi TTS',
            providerId: 'opendesign-account',
            providerKind: 'opendesign-account',
            modality: 'audio',
            audioSubKind: 'tts',
            voices: ['en_male_tim_uranus_bigtts', 'zh_female_vv_uranus_bigtts'],
            defaultVoice: 'en_male_tim_uranus_bigtts',
            categories: ['AUDIO'],
            description: '',
            supportedModes: ['text-to-speech'],
            source: 'live',
          },
        ],
      );
      assert.equal(JSON.parse(plannedSteps.find(st => st.nodeId === 'v-intro')!.body).generate_audio, false);
      assert.equal(JSON.parse(plannedSteps.find(st => st.nodeId === 'v-mid')!.body).generate_audio, true);
      assert.equal(JSON.parse(plannedSteps.find(st => st.nodeId === 'vo-1')!.body).voice, 'zh_female_vv_uranus_bigtts');

      const resolved = buildResolvedStitchPlan({ nodes: graph.nodes, edges: graph.edges, nodeId: 'ed-1' });
      assert.equal(resolved.clipConfigs[0].keepAudio, undefined);
      assert.equal(resolved.clipConfigs[1].keepAudio, true);
      assert.equal(resolved.clipConfigs[1].speechAudio, true);
      assert.equal(resolved.audioTracks.find(tr => tr.role === 'bgm')?.assetId, 'bgm1.wav');

      // Test hard-cut (clip 1 -> clip 2) followed by dissolve (clip 2 -> clip 3) + short 1s VO + 8s BGM!
      const [i1, i2, i3] = await Promise.all([probe(s, c1), probe(s, c2), probe(s, c3)]);
      const rendered = await stitch(
        s,
        [
          { file: c1, info: i1, keepAudio: resolved.clipConfigs[0].keepAudio, speechAudio: resolved.clipConfigs[0].speechAudio },
          { file: c2, info: i2, keepAudio: resolved.clipConfigs[1].keepAudio, speechAudio: resolved.clipConfigs[1].speechAudio },
          { file: c3, info: i3, keepAudio: resolved.clipConfigs[2].keepAudio, speechAudio: resolved.clipConfigs[2].speechAudio, transitionIn: 'dissolve', transitionDurationSec: 0.5 },
        ],
        [
          { file: vo, startSec: 0, role: 'vo' },
          { file: bgm, startSec: 0, role: 'bgm' },
        ],
        [],
      );
      assert.equal(rendered.info.hasAudio, true);
      assert.ok(Math.abs(rendered.info.duration - 7) <= 0.25, `expected ~7s (2.5+2.5+2.5-0.5), got ${rendered.info.duration}`);
      // After 1s VO finishes on silent clip 1 (1.3s..2.2s), BGM MUST still be audible (not cut off by sidechaincompress EOF!)
      const bgmAfterVoDb = await measureWindowMeanDb(rendered.file, 1.35, 0.85);
      assert.ok(bgmAfterVoDb > -30, `BGM must survive after 1s VO ends (expected > -30 dB, got ${bgmAfterVoDb} dB)`);
      // Native speech on clip 3 during final second (5.8s..6.6s) MUST remain crisp (not crushed by 1.2s master fade!)
      const finalSpeechDb = await measureWindowMeanDb(rendered.file, 5.8, 0.8);
      assert.ok(finalSpeechDb > -25, `Final native dialogue must remain crisp (got ${finalSpeechDb} dB)`);
    });
  });
});
