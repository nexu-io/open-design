import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { it } from 'node:test';
import { promisify } from 'node:util';
import { verificationBinaries } from '../../scripts/verify-export.ts';
import { createLogger } from '../../src/infra/logger.ts';
import { workspaceBlobKey } from '../../src/infra/storage.ts';
import { handleLoudnessNormalizeJob } from '../../src/workers/media-ingest.ts';
import { createFakeDb, InMemoryStorage, PID_A, WID_A } from './worker-media-fixtures.ts';

const execFileAsync = promisify(execFile);
const SILENT_LOGGER = createLogger({ level: 'error', sink: () => {} });
const SHA_A = 'a'.repeat(64);

it('measures two played windows of the same audio independently with FFmpeg', async () => {
  const { stdout } = await execFileAsync(verificationBinaries().ffmpeg, [
    '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=4',
    '-af', "volume='if(lt(t,2),2,1)':eval=frame", '-ac', '2', '-f', 'wav', 'pipe:1',
  ], { encoding: 'buffer' });
  const storage = new InMemoryStorage();
  await storage.putObject(workspaceBlobKey(WID_A, SHA_A), stdout, 'audio/wav');
  const measure = (mediaStart: number) => handleLoudnessNormalizeJob({
    db: createFakeDb({}), storage, logger: SILENT_LOGGER, workerId: 'audio',
    eventBus: { publish: async () => 0 },
  }, {
    jobId: randomUUID(), workspaceId: WID_A, projectId: PID_A, blobScope: 'workspace',
    sha256: SHA_A, targetPath: 'assets/voice.wav', targetLufs: -16,
    clip: { mediaStart, duration: 1, playbackRate: 2, volume: 0.5 },
  });
  const loud = await measure(0), quiet = await measure(2);
  assert.ok(Math.abs(Number(quiet.volume) / Number(loud.volume) - 2) < 0.05);
  assert.deepEqual(quiet.clip, { mediaStart: 2, duration: 1, playbackRate: 2, volume: 0.5 });
  assert.equal('derivedKey' in quiet, false);
  assert.equal(storage.objects.size, 1);
  assert.equal(loud.projectedLufs, -16);
  assert.equal(quiet.projectedLufs, -16);
});

it('does not store clip plans as derived assets and reports gain relative to the clip', async () => {
  const storage = new InMemoryStorage();
  await storage.putObject(workspaceBlobKey(WID_A, SHA_A), Buffer.from('audio'), 'audio/wav');
  const baseDeps = {
    db: createFakeDb({}), storage, logger: SILENT_LOGGER, workerId: 'audio',
    eventBus: { publish: async () => 0 },
  };
  const eburStderr = `
Summary:
  Integrated loudness:
    I:         -22.4 LUFS
    Threshold: -32.4 LUFS
  Loudness range:
    LRA:         4.2 LU
  True peak:
    Peak:       -4.1 dBFS
`;
  const measure = (mediaStart: number) => handleLoudnessNormalizeJob({
    ...baseDeps,
    runFfmpegCommand: async (_, args) => {
      assert.equal(args[args.indexOf('-ss') + 1], String(mediaStart));
      assert.equal(args[args.indexOf('-t') + 1], '4');
      return { code: 0, stdout: '', stderr: eburStderr.replace('-22.4', mediaStart === 1 ? '-16.0' : '-20.0') };
    },
  }, {
    jobId: randomUUID(), workspaceId: WID_A, projectId: PID_A, blobScope: 'workspace',
    sha256: SHA_A, targetPath: 'assets/voice.wav', targetLufs: -16,
    clip: { mediaStart, duration: 2, playbackRate: 2, volume: 0.5 },
  });
  const first = await measure(1), second = await measure(5);
  assert.equal('derivedKey' in first, false);
  assert.equal('derivedKey' in second, false);
  assert.equal(storage.objects.size, 1);
  assert.equal(first.volume, 1);
  assert.ok(Math.abs(Number(first.changeDb) - 6.02) < 0.01);
  assert.notEqual(first.volume, second.volume);
});
