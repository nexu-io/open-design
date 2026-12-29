import { createHash, randomUUID } from 'node:crypto';
import type { StoragePort } from '../contracts/storage.ts';
import { detectRasterImageMime } from '../../shared/raster-image-mime.ts';
import { MAX_TRAILER_FILE, TRAILER_COVER_EXTENSIONS, type TrailerDelivery, type TrailerRecorder } from '../contracts/trailer-recording.ts';
import { gameTrailerStagingPrefix } from '../infra/storage.ts';
import { recording, closeRecording as close, sameRun, type TrailerJournal, type TrailerMode, type TrailerRow, type TrailerRun } from './trailer-journal.ts';

const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const denied = (): never => { throw new Error('Trailer access denied'); };
const relative = (name: string) => typeof name === 'string' && !/[\\\x00-\x1f]/.test(name) &&
  name.split('/').every(part => part && part !== '.' && part !== '..');
type Staging = Required<Pick<StoragePort, 'listKeys' | 'getObjectBuffer' | 'putObject' | 'deletePrefix'>>;

// API only. Never expose the factory, registration or sweep operations to a render process.
export function createTrailerBroker(journal: TrailerJournal, storage: Staging, timing: {
  lifetimeMs: number; drainMs: number;
}) {
  const { lifetimeMs, drainMs } = timing;
  if (![lifetimeMs, drainMs].every(value => Number.isSafeInteger(value) && value > 0)) denied();

  async function prepare(ownerRun: TrailerRun, directory: string, mode: TrailerMode) {
    const run = { ...ownerRun };
    const prefix = gameTrailerStagingPrefix(run.workspaceId, run.runId);
    if (!relative(directory) || directory.includes('/') || !['default', 'playable_fail_close'].includes(mode)) denied();
    // Register before staging so interruption, including before enqueue, is recoverable.
    await journal.update(run, (row, now) => {
      if (!sameRun(row.run, run) || !recording(row) || row.stage) denied();
      row.stage = { directory, mode, phase: 'staging', expires: now + lifetimeMs };
    });
    async function stage(key: string, data: Buffer, mime: string) {
      if (key !== prefix + 'card.json' && !(key.startsWith(prefix + 'game/') && relative(key.slice(prefix.length + 5)))) denied();
      // Include the database round trip in the drain budget, even if its acknowledgement stalls.
      const signal = AbortSignal.timeout(drainMs);
      await journal.update(run, (row, now) => {
        if (!recording(row) || row.stage?.phase !== 'staging' || !(now < row.stage.expires)) denied();
      });
      signal.throwIfAborted();
      await storage.putObject(key, data, mime, data.length, signal);
    }
    async function issue() {
      const dispatchId = randomUUID();
      await journal.update(run, (row, now) => {
        const stage = row.stage;
        if (!recording(row) || !stage || stage.phase !== 'staging' || !(now < stage.expires)) return denied();
        stage.phase = 'issued';
        stage.dispatchId = dispatchId;
      });
      return { workspaceId: run.workspaceId, runId: run.runId, dispatchId };
    }
    return { stage, issue };
  }

  // Only called behind the active-delivery check. A retry gets a different attempt nonce.
  async function channel(delivery: TrailerDelivery, attempt: string, action: 'claim' | 'read' | 'submit' | 'fail',
    onTerminalFailure?: () => Promise<void>) {
    const { workspaceId, runId, dispatchId } = delivery;
    const run = await journal.resolve(workspaceId, runId);
    if (run.workspaceId !== workspaceId || run.runId !== runId) return denied();
    const prefix = gameTrailerStagingPrefix(workspaceId, runId);
    const proof = digest(attempt);
    const check = (step: typeof action | 'write' | 'complete' | 'abort') => journal.update(run, (row, now) => {
      const stage = row.stage;
      if (!sameRun(row.run, run) || !recording(row) || !stage || !(now < stage.expires) ||
          !dispatchId || stage.dispatchId !== dispatchId) return denied();
      if (step === 'claim') {
        if (stage.phase !== 'issued') return denied();
        stage.phase = 'claimed';
        stage.digest = proof;
      } else {
        const submitting = step === 'complete' || step === 'write' || step === 'abort';
        if (stage.digest !== proof || stage.phase !== (submitting ? 'submitting' : 'claimed')) return denied();
        if (step === 'submit') stage.phase = 'submitting';
        if (step === 'complete' || step === 'fail' || step === 'abort') close(row, step === 'complete', now);
      }
      return { gameId: stage.directory, mode: stage.mode };
    });
    const task = await check(action);
    const input = prefix + 'game/';
    const files = new Set<string>();
    if (action === 'claim') {
      try {
        for (const key of await storage.listKeys(input)) {
          const name = key.slice(input.length);
          if (!key.startsWith(input) || !relative(name)) denied();
          files.add(name);
        }
        if (!files.has('game.json')) denied();
      } catch (error) {
        await check('fail');
        await onTerminalFailure?.();
        throw error;
      }
    }

    const put = async (name: string, data: Buffer, mime: string) => {
      const signal = AbortSignal.timeout(drainMs);
      await check('write');
      signal.throwIfAborted();
      await storage.putObject(prefix + name, data, mime, data.length, signal);
    };
    return Object.freeze({
      ...task, runId: run.runId, files: Object.freeze([...files]),
      async read(name: string) {
        if (action !== 'read' || !relative(name)) return denied();
        return storage.getObjectBuffer(input + name, MAX_TRAILER_FILE);
      },
      async receive(upload: () => Promise<Parameters<TrailerRecorder['submit']>[0]>) {
        if (action !== 'submit') return denied();
        let committing = false;
        try {
          const output = await upload();
          const { hasAudio } = output;
          const ext = output.cover.extension;
          if (typeof hasAudio !== 'boolean' || typeof ext !== 'string' || !TRAILER_COVER_EXTENSIONS.some(value => value === ext) ||
              !Array.isArray(output.clips) || !output.clips.length || output.clips.length > 3) denied();
          const cover = { name: 'cover' + ext, path: 'assets/cover' + ext };
          const seen = new Set<number>();
          const clips = output.clips.map(({ index, bytes }) => {
            if (![1, 2, 3].includes(index) || seen.has(index)) denied();
            seen.add(index);
            return { name: 'trailer/clips/' + run.runId + '-' + index + '.mp4', bytes };
          });
          const image = output.cover.bytes;
          for (const bytes of [image, ...clips.map(clip => clip.bytes)]) {
            if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > MAX_TRAILER_FILE) denied();
          }
          const mime = detectRasterImageMime(image);
          if (!mime || mime !== 'image/' + (ext === '.jpg' ? 'jpeg' : ext.slice(1))) return denied();
          for (const clip of clips) await put(clip.name, clip.bytes, 'video/mp4');
          await put(cover.name, image, mime);
          const manifest = { clips: clips.map(clip => clip.name), hasAudio, cover };
          await put('recording.json', Buffer.from(JSON.stringify(manifest)), 'application/json');
          committing = true;
          await check('complete');
        } catch (error) {
          // A lost acknowledgment can mean composing already committed. Never downgrade it to failure.
          if (!committing) {
            await check('abort');
            await onTerminalFailure?.();
          }
          throw error;
        }
      },
    });
  }

  async function reconcile(run: TrailerRun) {
    const prefix = gameTrailerStagingPrefix(run.workspaceId, run.runId);
    const eligible = (row: TrailerRow, now: number) => {
      const stage = row.stage;
      if (!stage || stage.phase === 'cleaned' || !sameRun(row.run, run)) return false;
      if (recording(row) && now >= stage.expires) close(row, false, now);
      // A replacement closes the jobs row even if its old result JSON still says recording.
      if (!row.terminal) return false;
      if (row.state === 'failed' || row.state === 'cancelled') {
        // Start draining on first observation of an external close, never before the last admitted write.
        stage.expires = Math.min(stage.expires, now);
      } else if (row.state !== 'completed' || row.status !== 'ready') return false;
      return now >= stage.expires + drainMs;
    };
    if (!await journal.update(run, eligible)) return false;
    await storage.deletePrefix(prefix);
    if ((await storage.listKeys(prefix)).length) throw new Error('Trailer cleanup incomplete');
    return journal.update(run, (row, now) => {
      if (!eligible(row, now)) return false;
      row.stage!.phase = 'cleaned';
      delete row.stage!.digest;
      return true;
    });
  }

  async function sweep(after?: string) {
    const page = await journal.scan(after);
    let cleaned = 0, errors = 0;
    for (const run of page.runs) {
      try { if (await reconcile(run)) cleaned++; } catch { errors++; }
    }
    return { cleaned, errors, next: page.next };
  }
  return { prepare, channel, sweep };
}

export interface ScopedRecording {
  prepare: ReturnType<typeof createTrailerBroker>['prepare'];
  dispatch(delivery: TrailerDelivery): Promise<void>;
}
