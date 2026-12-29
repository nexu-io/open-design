import { createWriteStream } from 'node:fs';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { runCommand } from './child-processes.ts';
import { parseUploadPartBytes } from '../../upload-config.ts';

const VALID_X264_PRESETS = new Set([
  'ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow', 'slower', 'veryslow',
]);

export function mediaConfig(env: NodeJS.ProcessEnv) {
  function limit(key: string, fallback: number, max = Number.MAX_SAFE_INTEGER) {
    const value = Number(env['OPENTV_' + key] ?? fallback);
    if (!Number.isSafeInteger(value) || value <= 0 || value > max) throw new Error('Invalid ' + key);
    return value;
  }
  const partBytes = parseUploadPartBytes(env);
  const stitchPreset = (env.OPENTV_FFMPEG_PRESET ?? 'fast').trim().toLowerCase();
  if (!VALID_X264_PRESETS.has(stitchPreset)) throw new Error('Invalid FFMPEG_PRESET');
  return {
    adaptPlatformImport: env.OPENTV_ADAPT_PLATFORM_IMPORT === '1',
    maxBytes: limit('UPLOAD_MAX_BYTES', 524288000),
    partBytes,
    maxClips: limit('STITCH_MAX_CLIPS', 60),
    maxDuration: limit('STITCH_MAX_DURATION_SEC', 1800),
    threads: String(limit('FFMPEG_THREADS', 2)),
    filterThreads: String(limit('FFMPEG_FILTER_THREADS', 2)),
    stitchPreset,
    stitchPrepConcurrency: limit('STITCH_PREP_CONCURRENCY', 4, 16),
    timeout: limit('FFMPEG_TIMEOUT_MS', 900000, 2147483647),
    concurrency: limit('MEDIA_CONCURRENCY', 4),
    lockDuration: limit('MEDIA_LOCK_DURATION_MS', 180000, 2147483647),
    disk: { available: limit('WORKER_TMP_MAX_BYTES', 8589934592) },
    root: env.TMPDIR || tmpdir(),
    path: env.PATH,
    ffmpeg: env.FFMPEG_PATH || 'ffmpeg',
    ffprobe: env.FFPROBE_PATH || 'ffprobe',
    sculta: env.SCULTA_BIN || 'sculta-3d',
    fontDir: env.OPENTV_FONT_DIR,
  };
}
export type MediaConfig = ReturnType<typeof mediaConfig>;
export type Sandbox = {
  dir: string;
  config: MediaConfig;
  signal: AbortSignal;
  cancel?: (reason?: unknown) => void;
  save: (name: string, source: AsyncIterable<Uint8Array>, length?: number) => Promise<string>;
  trackFiles: (work: () => Promise<string>, maxFileBytes?: number) => Promise<string>;
  run: (binary: string, args: string[]) => Promise<string>;
};

// A single budget is shared by all concurrent jobs in this worker.
export async function withSandbox<T>(config: MediaConfig, work: (sandbox: Sandbox) => Promise<T>) {
  const dir = await mkdtemp(join(config.root, 'opentv-'));
  const abort = new AbortController();
  const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(config.timeout)]);
  let used = 0;
  let disposed = false;
  let saveVersion = 0;
  const activeSaveBytes = new Map<string, number>();

  function cancel(reason?: unknown) {
    if (!abort.signal.aborted) abort.abort(reason);
  }
  function account(total: number) {
    if (disposed) return;
    config.disk.available -= total - used;
    used = total;
    if (config.disk.available < 0) throw new Error('Media scratch space exhausted');
  }
  async function measure(maxFileBytes = Infinity) {
    if (disposed) return;
    const beforeVersion = saveVersion;
    const seen = new Set<string>();
    let total = 0;
    for (const name of await readdir(dir)) {
      seen.add(name);
      try {
        const { size } = await stat(join(dir, name));
        const effectiveSize = Math.max(size, activeSaveBytes.get(name) ?? 0);
        if (effectiveSize > maxFileBytes) throw new Error('Media too large');
        total += effectiveSize;
      } catch (error) {
        // A child can unlink a scratch file after readdir returns.
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
    for (const [name, pendingSize] of activeSaveBytes) {
      if (!seen.has(name)) {
        if (pendingSize > maxFileBytes) throw new Error('Media too large');
        total += pendingSize;
      }
    }
    // Never shrink accounted bytes while concurrent save() streams are mutating files.
    account(saveVersion === beforeVersion ? total : Math.max(used, total));
  }
  async function save(name: string, source: AsyncIterable<Uint8Array>, length?: number) {
    if (length !== undefined && length > Math.min(config.maxBytes, config.disk.available)) {
      throw new Error('Media too large');
    }
    const path = join(dir, name);
    let size = 0;
    saveVersion += 1;
    activeSaveBytes.set(name, 0);
    try {
      await pipeline(source, async function* (chunks) {
        for await (const chunk of chunks) {
          if ((size += chunk.length) > config.maxBytes) throw new Error('Media too large');
          saveVersion += 1;
          activeSaveBytes.set(name, size);
          account(used + chunk.length);
          yield chunk;
        }
      }, createWriteStream(path, { flags: 'wx' }), { signal });
      if (!size || (length !== undefined && size !== length)) throw new Error('Invalid media length');
      return path;
    } finally {
      saveVersion += 1;
      activeSaveBytes.delete(name);
    }
  }
  // Subprocesses write directly to scratch. Meter partial files as well as the final result.
  async function trackFiles(work: () => Promise<string>, maxFileBytes?: number) {
    signal.throwIfAborted();
    await measure(maxFileBytes);
    signal.throwIfAborted();
    let check: Promise<void> | undefined;
    const timer = setInterval(() => {
      check ??= measure(maxFileBytes).catch(error => abort.abort(error)).finally(() => { check = undefined; });
    }, 250);
    try {
      return await work();
    } finally {
      clearInterval(timer);
      await check;
      await measure(maxFileBytes);
      signal.throwIfAborted();
    }
  }
  function run(binary: string, args: string[]) {
    return trackFiles(() => runCommand(binary, args, dir, {
      PATH: config.path, HOME: dir, TMPDIR: dir, XDG_CACHE_HOME: dir, npm_config_offline: 'true',
    }, signal));
  }
  try {
    return await work({ dir, config, signal, cancel, save, run, trackFiles });
  } finally {
    cancel();
    try {
      await rm(dir, { recursive: true, force: true, maxRetries: 3 });
    } finally {
      if (!disposed) {
        disposed = true;
        config.disk.available += used;
      }
    }
  }
}
