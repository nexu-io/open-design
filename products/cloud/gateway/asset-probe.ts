import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { access, open, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { crc32, inflate } from 'node:zlib';
import { execute, pluginRoot } from '../hyperframes.ts';
import { verificationBinaries } from '../scripts/verify-export.ts';
import {
  isAutoManagedEnvPath,
  markNativeComponentFailed,
  nativeRuntimeStatus,
  requireNativeRuntime,
  resolveEffectiveMediaBinaries,
  startNativePreparation,
} from '../scripts/npm-runtime.mjs';
import { inspectGlb } from '../scripts/game-glb-inspect.mjs';
import { MAX_ASSET_BYTES } from '../shared/asset-limits.ts';
import type { AssetModality } from '../shared/asset-library.ts';

const WAVEFORM_BARS = 128;
const MAX_PCM_BYTES = 8 * 1024 * 1024;

/** Extract a normalized 128-bar audio amplitude envelope (6..96) from decoded mono PCM. */
async function extractAudioWaveform(ffmpeg: string, file: string, streamIndex: number, barCount = WAVEFORM_BARS): Promise<number[] | undefined> {
  try {
    const pcm = await new Promise<Buffer>((resolve, reject) => {
      const child = spawn(ffmpeg, [
        '-v', 'error', '-i', file, '-map', `0:${streamIndex}`,
        '-ac', '1', '-ar', '4000', '-f', 's16le', '-',
      ], { cwd: path.dirname(file), stdio: ['ignore', 'pipe', 'ignore'] });
      const chunks: Buffer[] = [];
      let total = 0;
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) { settled = true; child.kill('SIGKILL'); reject(new Error('waveform timeout')); }
      }, 15_000);
      child.stdout.on('data', (chunk: Buffer) => {
        if (total >= MAX_PCM_BYTES) return;
        const remaining = MAX_PCM_BYTES - total;
        chunks.push(chunk.length > remaining ? chunk.subarray(0, remaining) : chunk);
        total += Math.min(chunk.length, remaining);
      });
      child.once('error', error => { clearTimeout(timer); if (!settled) { settled = true; reject(error); } });
      child.once('close', code => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        if (code !== 0 || total < 4) reject(new Error('waveform empty'));
        else resolve(Buffer.concat(chunks, total));
      });
    });
    const sampleCount = Math.floor(pcm.length / 2);
    if (sampleCount < 2) return undefined;
    const raw: number[] = [];
    for (let i = 0; i < barCount; i++) {
      const start = Math.floor((i * sampleCount) / barCount);
      const end = Math.max(start + 1, Math.floor(((i + 1) * sampleCount) / barCount));
      let sumSq = 0;
      let peak = 0;
      const count = Math.max(1, end - start);
      for (let j = start; j < end && j < sampleCount; j++) {
        const sample = Math.abs(pcm.readInt16LE(j * 2)) / 32768;
        sumSq += sample * sample;
        if (sample > peak) peak = sample;
      }
      const rms = Math.sqrt(sumSq / count);
      raw.push(rms * 0.7 + peak * 0.3);
    }
    const maxVal = Math.max(...raw, 0.001);
    const normalized = raw.map(v => {
      const ratio = v / maxVal;
      return ratio < 0.045 ? 0 : Math.pow((ratio - 0.045) / 0.955, 0.88);
    });
    // Light 3-tap smoothing gives speech envelopes organic continuity without losing transients.
    return normalized.map((v, i) => {
      const prev = i > 0 ? normalized[i - 1] : v;
      const next = i < normalized.length - 1 ? normalized[i + 1] : v;
      const smooth = prev * 0.16 + v * 0.68 + next * 0.16;
      return Math.max(6, Math.min(96, Math.round(6 + smooth * 90)));
    });
  } catch {
    return undefined;
  }
}

const MEDIA_RUNTIME_PROBE_TIMEOUT_MS = 15_000;
const MEDIA_RUNTIME_CACHE_TTL_MS = 5 * 60_000;
const TRANSIENT_PROBE_ERRNO = new Set(['EBUSY', 'ETXTBSY']);

const verifiedMediaRuntimeCache = new Map<string, number>();
const inFlightMediaRuntimeProbes = new Map<string, Promise<void>>();

export function clearMediaRuntimeProbeCache() {
  verifiedMediaRuntimeCache.clear();
  inFlightMediaRuntimeProbes.clear();
}

export function resetMediaRuntimeCacheForTest() {
  clearMediaRuntimeProbeCache();
}

function signalAbortError(signal: AbortSignal): Error {
  if (signal.reason instanceof Error) return signal.reason;
  const err = new Error(typeof signal.reason === 'string' && signal.reason ? signal.reason : 'Operation aborted');
  err.name = 'AbortError';
  return err;
}

function raceWithSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(signalAbortError(signal));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signalAbortError(signal));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      value => { signal.removeEventListener('abort', onAbort); resolve(value); },
      error => { signal.removeEventListener('abort', onAbort); reject(error); },
    );
  });
}

async function isExecutableFile(candidate: string): Promise<boolean> {
  try {
    const info = await stat(candidate);
    if (!info.isFile()) return false;
    if (process.platform !== 'win32') await access(candidate, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function resolveExecutablePath(binary: string): Promise<string | null> {
  if (!binary) return null;
  if (path.isAbsolute(binary) || binary.includes('/') || binary.includes('\\')) {
    const resolved = path.resolve(pluginRoot, binary);
    return (await isExecutableFile(resolved)) ? resolved : null;
  }
  const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  const exts = process.platform === 'win32' && !path.extname(binary)
    ? [...(process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean), '']
    : [''];
  for (const dir of dirs) {
    const resolvedDir = path.isAbsolute(dir) ? dir : path.resolve(pluginRoot, dir);
    for (const ext of exts) {
      const candidate = path.join(resolvedDir, binary + ext);
      if (await isExecutableFile(candidate)) return candidate;
    }
  }
  return null;
}

async function resolveAndFingerprint(binary: string): Promise<{ resolvedPath: string | null; fingerprint: string | null }> {
  const resolved = await resolveExecutablePath(binary);
  if (!resolved) return { resolvedPath: null, fingerprint: null };
  try {
    const info = await stat(resolved);
    if (!info.isFile()) return { resolvedPath: null, fingerprint: null };
    return { resolvedPath: resolved, fingerprint: `${resolved}\0${info.size}\0${info.mtimeMs}` };
  } catch {
    return { resolvedPath: null, fingerprint: null };
  }
}

async function probeSingleBinary(
  name: string,
  binary: string,
  source: 'override' | 'managed' | 'system' | 'none',
  retryScope: 'same_request' | 'new_request' = 'same_request',
): Promise<Error | null> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const result = await execute(binary, ['-version'], pluginRoot, MEDIA_RUNTIME_PROBE_TIMEOUT_MS);
      if (result.code) throw new Error('Media tool failed to start');
      return null;
    } catch (error) {
      lastError = error;
      const code = (error as NodeJS.ErrnoException | undefined)?.code;
      if (attempt === 0 && typeof code === 'string' && TRANSIENT_PROBE_ERRNO.has(code)) {
        await new Promise<void>(resolve => {
          const timer = setTimeout(resolve, 250);
          timer.unref?.();
        });
        continue;
      }
      break;
    }
  }
  if (lastError !== undefined) {
    if (source === 'managed') {
      await markNativeComponentFailed(pluginRoot, name, {
        errorCode: 'execution',
        error: lastError instanceof Error ? lastError.message : String(lastError),
      }).catch(() => {});
    }
    const retryHint = retryScope === 'same_request'
      ? 'then retry with the same requestId.'
      : 'wait until media components are ready, then submit a new requestId.';
    return Object.assign(
      new Error(`ASSET_MEDIA_RUNTIME_NOT_READY: ${name} is unavailable. Download or repair media components in Studio (or run openmotion prepare), or install FFmpeg and configure HYPERFRAMES_FFMPEG_PATH and HYPERFRAMES_FFPROBE_PATH, ${retryHint} No model request was made by this check.`),
      {
        code: 'ASSET_MEDIA_RUNTIME_NOT_READY',
        retryable: true,
        runtimeSource: source,
        runtimeErrorCode: source === 'managed' ? 'execution' : 'missing',
      },
    );
  }
  return null;
}

async function probeMediaBinaries(
  binaries: { ffmpeg: string; ffprobe: string },
  source: 'override' | 'managed' | 'system' | 'none',
  retryScope: 'same_request' | 'new_request' = 'same_request',
): Promise<void> {
  // Probe ffmpeg and ffprobe in parallel so cold-start latency stays bounded to one probe budget.
  const errors = await Promise.all(Object.entries(binaries).map(([name, binary]) => probeSingleBinary(name, binary, source, retryScope)));
  const firstError = errors.find((err): err is Error => err !== null);
  if (firstError) throw firstError;
}

function hasExplicitMediaOverride(): boolean {
  const ffmpeg = process.env.HYPERFRAMES_FFMPEG_PATH;
  const ffprobe = process.env.HYPERFRAMES_FFPROBE_PATH;
  return Boolean(
    (ffmpeg && !isAutoManagedEnvPath('HYPERFRAMES_FFMPEG_PATH', ffmpeg))
    || process.env.FFMPEG_PATH
    || (ffprobe && !isAutoManagedEnvPath('HYPERFRAMES_FFPROBE_PATH', ffprobe))
    || process.env.FFPROBE_PATH,
  );
}

async function resolveMediaBinaries(): Promise<{
  binaries: { ffmpeg: string; ffprobe: string };
  source: 'override' | 'managed' | 'system' | 'none';
  cacheKey: string | null;
}> {
  // Respect explicit user/test overrides strictly against PATH; otherwise resolve managed -> system (including common install dirs).
  let raw: { ffmpeg: string; ffprobe: string };
  let source: 'override' | 'managed' | 'system' | 'none';
  if (hasExplicitMediaOverride()) {
    raw = verificationBinaries();
    source = 'override';
  } else {
    const effective = await resolveEffectiveMediaBinaries(pluginRoot);
    raw = { ffmpeg: effective.ffmpeg, ffprobe: effective.ffprobe };
    source = effective.source as 'override' | 'managed' | 'system' | 'none';
  }
  const [ffmpegResolved, ffprobeResolved] = await Promise.all([
    resolveAndFingerprint(raw.ffmpeg),
    resolveAndFingerprint(raw.ffprobe),
  ]);
  const binaries = {
    ffmpeg: ffmpegResolved.resolvedPath ?? raw.ffmpeg,
    ffprobe: ffprobeResolved.resolvedPath ?? raw.ffprobe,
  };
  const cacheKey = ffmpegResolved.fingerprint && ffprobeResolved.fingerprint
    ? `${ffmpegResolved.fingerprint}\0${ffprobeResolved.fingerprint}`
    : null;
  return { binaries, source, cacheKey };
}

/** Default bounded wait for background managed media runtime preparation before a paid generation. */
export const DEFAULT_MEDIA_RUNTIME_WAIT_MS = 30_000;

export function modalityRequiresMediaRuntime(modality: string | undefined): boolean {
  return modality === 'audio' || modality === 'video';
}

export function isStaticImageOrGlbFilename(filename: string | undefined): boolean {
  return typeof filename === 'string' && /\.(?:glb|png|jpe?g|webp|gif)$/i.test(filename);
}

/**
 * Fast lock-free admission check before enqueueing a job that genuinely requires FFmpeg/FFprobe.
 * - Ready (managed, override, or verified system fallback): verifies cached binary execution and passes.
 * - Managed component actively preparing (or auto-retry just became due): lets the job enter the queue
 *   so the worker's bounded wait can smoothly await completion without billing upstream early.
 * - Definitely unavailable (managed failed inside backoff / non-retryable, or unmanaged missing binary):
 *   rejects synchronously without creating a jobId.
 */
export async function checkPreQueueMediaRuntime(options: { signal?: AbortSignal } = {}): Promise<void> {
  if (options.signal?.aborted) throw signalAbortError(options.signal);
  const status = await nativeRuntimeStatus(pluginRoot, ['media', 'ffmpeg', 'ffprobe']);
  if (options.signal?.aborted) throw signalAbortError(options.signal);
  if (status.managed) {
    if (status.capabilities.media) {
      await requireLibraryMediaRuntime({ signal: options.signal, waitForPreparationMs: 0, retryScope: 'same_request' });
      return;
    }
    const now = Date.now();
    const mediaComponents = status.components.filter((c: any) => ['media', 'ffmpeg', 'ffprobe'].includes(c.id));
    const hasBlockingFailure = mediaComponents.some((c: any) =>
      c.stage === 'failed' && (c.retryable === false || typeof c.nextRetryAt !== 'number' || now < c.nextRetryAt),
    );
    await startNativePreparation(pluginRoot, false, ['media', 'ffmpeg', 'ffprobe']).catch(() => {});
    if (hasBlockingFailure) {
      // Throw structured NATIVE_RUNTIME_NOT_READY synchronously instead of enqueueing a job that fails in 5ms.
      await requireNativeRuntime(pluginRoot, 'media', { waitMs: 0, signal: options.signal, retryScope: 'same_request' });
    }
    return;
  }
  // Unmanaged (Desktop without pinned target / source checkout): verify cached or system binaries immediately.
  await requireLibraryMediaRuntime({ signal: options.signal, waitForPreparationMs: 0, retryScope: 'same_request' });
}

/** Check local saving prerequisites before a generation can incur model usage. */
export async function requireLibraryMediaRuntime(options: {
  signal?: AbortSignal;
  waitForPreparationMs?: number;
  retryScope?: 'same_request' | 'new_request';
} = {}) {
  if (options.signal?.aborted) throw signalAbortError(options.signal);
  const retryScope = options.retryScope ?? 'same_request';
  await requireNativeRuntime(pluginRoot, 'media', {
    waitMs: options.waitForPreparationMs ?? 0,
    signal: options.signal,
    retryScope,
  });
  if (options.signal?.aborted) throw signalAbortError(options.signal);
  const { binaries, source, cacheKey } = await resolveMediaBinaries();
  if (options.signal?.aborted) throw signalAbortError(options.signal);
  if (cacheKey) {
    const cachedUntil = verifiedMediaRuntimeCache.get(cacheKey);
    if (cachedUntil !== undefined && cachedUntil > Date.now()) {
      return binaries;
    }
    let probe = inFlightMediaRuntimeProbes.get(cacheKey);
    if (!probe) {
      probe = probeMediaBinaries(binaries, source, retryScope)
        .then(() => {
          if (verifiedMediaRuntimeCache.size >= 16) verifiedMediaRuntimeCache.clear();
          verifiedMediaRuntimeCache.set(cacheKey, Date.now() + MEDIA_RUNTIME_CACHE_TTL_MS);
        })
        .finally(() => {
          if (inFlightMediaRuntimeProbes.get(cacheKey) === probe) {
            inFlightMediaRuntimeProbes.delete(cacheKey);
          }
        });
      // Prevent unhandledRejection when every waiting caller aborts before a failing shared probe settles.
      probe.catch(() => {});
      inFlightMediaRuntimeProbes.set(cacheKey, probe);
    }
    await raceWithSignal(probe, options.signal);
    return binaries;
  }
  // Never positively cache unresolved executables; still honor caller abort cleanly.
  const directProbe = probeMediaBinaries(binaries, source, retryScope);
  directProbe.catch(() => {});
  await raceWithSignal(directProbe, options.signal);
  return binaries;
}

async function isGlbHeader(file: string, size: number): Promise<boolean> {
  if (size < 20) return false;
  const handle = await open(file, 'r');
  try {
    const header = Buffer.alloc(12);
    const { bytesRead } = await handle.read(header, 0, 12, 0);
    return bytesRead === 12
      && header.toString('ascii', 0, 4) === 'glTF'
      && header.readUInt32LE(4) === 2
      && header.readUInt32LE(8) === size;
  } finally {
    await handle.close();
  }
}

const inflateAsync = promisify(inflate);
const MAX_STATIC_PNG_FAST_PROBE_BYTES = 64 * 1024 * 1024;
const MAX_STATIC_IMAGE_DIMENSION = 65_536;
const MAX_FALLBACK_IMAGE_PIXELS = 100_000_000;
const MAX_PNG_INFLATE_BYTES = 64 * 1024 * 1024;

type StaticImageProbeResult = {
  modality: 'image';
  mimeType: string;
  extension: string;
  bytes: number;
  width: number;
  height: number;
  verification?: 'full' | 'structural';
};

function validImageDimensions(width: number, height: number): boolean {
  return Number.isInteger(width)
    && Number.isInteger(height)
    && width > 0
    && height > 0
    && width <= MAX_STATIC_IMAGE_DIMENSION
    && height <= MAX_STATIC_IMAGE_DIMENSION
    && width * height <= MAX_FALLBACK_IMAGE_PIXELS;
}

function readExifOrientation(segment: Buffer): number | undefined {
  if (segment.length < 14 || segment.toString('ascii', 0, 6) !== 'Exif\0\0') return undefined;
  const tiff = segment.subarray(6);
  if (tiff.length < 8) return undefined;
  const littleEndian = tiff[0] === 0x49 && tiff[1] === 0x49;
  const bigEndian = tiff[0] === 0x4d && tiff[1] === 0x4d;
  if (!littleEndian && !bigEndian) return undefined;
  const u16 = (off: number) => (littleEndian ? tiff.readUInt16LE(off) : tiff.readUInt16BE(off));
  const u32 = (off: number) => (littleEndian ? tiff.readUInt32LE(off) : tiff.readUInt32BE(off));
  if (u16(2) !== 42) return undefined;
  const ifd0 = u32(4);
  if (ifd0 < 8 || ifd0 + 2 > tiff.length) return undefined;
  const count = u16(ifd0);
  if (count > 256) return undefined;
  for (let i = 0; i < count; i++) {
    const entry = ifd0 + 2 + i * 12;
    if (entry + 12 > tiff.length) break;
    if (u16(entry) === 0x0112 && u16(entry + 2) === 3 && u32(entry + 4) === 1) {
      const value = u16(entry + 8);
      return value >= 1 && value <= 8 ? value : undefined;
    }
  }
  return undefined;
}

function parseJpegStructural(buf: Buffer, bytes: number): StaticImageProbeResult | undefined {
  if (buf.length < 20 || buf[0] !== 0xff || buf[1] !== 0xd8) return undefined;
  let offset = 2;
  let width = 0;
  let height = 0;
  let orientation: number | undefined;
  let sawSos = false;
  let sawEoi = false;

  while (offset < buf.length) {
    if (buf[offset] !== 0xff) return undefined;
    while (offset < buf.length && buf[offset] === 0xff) offset++;
    if (offset >= buf.length) return undefined;
    const marker = buf[offset++];
    if (marker === 0xd9) {
      sawEoi = offset === buf.length;
      break;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
    if (offset + 2 > buf.length) return undefined;
    const segLen = buf.readUInt16BE(offset);
    if (segLen < 2 || offset + segLen > buf.length) return undefined;
    const dataStart = offset + 2;
    const dataEnd = offset + segLen;
    if (marker === 0xe1 && orientation === undefined) {
      orientation = readExifOrientation(buf.subarray(dataStart, dataEnd));
    } else if (
      marker >= 0xc0 && marker <= 0xcf
      && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
    ) {
      if (segLen < 8) return undefined;
      const precision = buf[dataStart];
      const h = buf.readUInt16BE(dataStart + 1);
      const w = buf.readUInt16BE(dataStart + 3);
      const components = buf[dataStart + 5];
      if (!precision || !components || !w || !h) return undefined;
      width = w;
      height = h;
    } else if (marker === 0xda) {
      sawSos = true;
      // Scan entropy-coded data until the next non-stuffed, non-restart marker.
      offset = dataEnd;
      let foundNextMarker = false;
      while (offset < buf.length) {
        if (buf[offset] !== 0xff) {
          offset++;
          continue;
        }
        let next = offset + 1;
        while (next < buf.length && buf[next] === 0xff) next++;
        if (next >= buf.length) return undefined;
        const nextMarker = buf[next];
        if (nextMarker === 0x00 || (nextMarker >= 0xd0 && nextMarker <= 0xd7)) {
          offset = next + 1;
          continue;
        }
        if (nextMarker === 0xd9) {
          sawEoi = next + 1 === buf.length;
          offset = next + 1;
          foundNextMarker = true;
          break;
        }
        // Progressive JPEG can contain another DHT/DRI/SOS marker before EOI.
        offset = next - 1;
        foundNextMarker = true;
        break;
      }
      if (!foundNextMarker) return undefined;
      continue;
    }
    offset = dataEnd;
  }

  if (!sawSos || !sawEoi || !validImageDimensions(width, height)) return undefined;
  const swapped = orientation !== undefined && orientation >= 5 && orientation <= 8;
  return {
    modality: 'image',
    mimeType: 'image/jpeg',
    extension: 'jpg',
    bytes,
    width: swapped ? height : width,
    height: swapped ? width : height,
    verification: 'structural',
  };
}

function parseWebpStructural(buf: Buffer, bytes: number): StaticImageProbeResult | undefined {
  if (buf.length < 20) return undefined;
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') return undefined;
  const riffSize = buf.readUInt32LE(4);
  if (riffSize + 8 !== buf.length) return undefined;

  let offset = 12;
  let width = 0;
  let height = 0;
  let sawPayload = false;

  while (offset + 8 <= buf.length) {
    const fourCC = buf.toString('ascii', offset, offset + 4);
    const chunkSize = buf.readUInt32LE(offset + 4);
    const dataStart = offset + 8;
    const paddedEnd = dataStart + chunkSize + (chunkSize & 1);
    if (dataStart + chunkSize > buf.length || paddedEnd > buf.length) return undefined;

    if (fourCC === 'ANIM' || fourCC === 'ANMF') {
      // Animated WebP is rejected to match static image policy.
      return undefined;
    }
    if (fourCC === 'VP8X') {
      if (chunkSize < 10) return undefined;
      const flags = buf[dataStart];
      if ((flags & 0x02) !== 0) return undefined;
      width = 1 + (buf[dataStart + 4] | (buf[dataStart + 5] << 8) | (buf[dataStart + 6] << 16));
      height = 1 + (buf[dataStart + 7] | (buf[dataStart + 8] << 8) | (buf[dataStart + 9] << 16));
    } else if (fourCC === 'VP8 ') {
      if (chunkSize < 10) return undefined;
      // Bit 0 of frame tag must be 0 (keyframe) and start code 0x9d 0x01 0x2a must be present.
      if ((buf[dataStart] & 1) !== 0) return undefined;
      if (buf[dataStart + 3] !== 0x9d || buf[dataStart + 4] !== 0x01 || buf[dataStart + 5] !== 0x2a) return undefined;
      if (!width || !height) {
        width = buf.readUInt16LE(dataStart + 6) & 0x3fff;
        height = buf.readUInt16LE(dataStart + 8) & 0x3fff;
      }
      sawPayload = true;
    } else if (fourCC === 'VP8L') {
      if (chunkSize < 5 || buf[dataStart] !== 0x2f) return undefined;
      const bits = buf.readUInt32LE(dataStart + 1);
      if (!width || !height) {
        width = (bits & 0x3fff) + 1;
        height = ((bits >>> 14) & 0x3fff) + 1;
      }
      sawPayload = true;
    }
    offset = paddedEnd;
  }

  if (offset !== buf.length || !sawPayload || !validImageDimensions(width, height)) return undefined;
  return {
    modality: 'image',
    mimeType: 'image/webp',
    extension: 'webp',
    bytes,
    width,
    height,
    verification: 'structural',
  };
}

function parseGifStructural(buf: Buffer, bytes: number): StaticImageProbeResult | undefined {
  if (buf.length < 14) return undefined;
  const sig = buf.toString('ascii', 0, 6);
  if (sig !== 'GIF87a' && sig !== 'GIF89a') return undefined;
  const width = buf.readUInt16LE(6);
  const height = buf.readUInt16LE(8);
  if (!validImageDimensions(width, height)) return undefined;
  const packed = buf[10];
  let offset = 13;
  if ((packed & 0x80) !== 0) {
    offset += 3 * (1 << ((packed & 0x07) + 1));
  }
  if (offset >= buf.length) return undefined;

  let sawImage = false;
  let sawTrailer = false;
  const skipSubBlocks = (): number | undefined => {
    let total = 0;
    while (offset < buf.length) {
      const len = buf[offset++];
      if (len === 0) return total;
      offset += len;
      if (offset > buf.length) return undefined;
      total += len;
    }
    return undefined;
  };

  while (offset < buf.length) {
    const introducer = buf[offset++];
    if (introducer === 0x3b) {
      // Stop at the first valid top-level GIF trailer so intact files with trailing
      // padding or post-trailer metadata remain accepted while truncated streams fail.
      sawTrailer = true;
      break;
    }
    if (introducer === 0x21) {
      if (offset >= buf.length) return undefined;
      offset++; // extension label
      if (skipSubBlocks() === undefined) return undefined;
    } else if (introducer === 0x2c) {
      if (offset + 9 > buf.length) return undefined;
      const imgWidth = buf.readUInt16LE(offset + 4);
      const imgHeight = buf.readUInt16LE(offset + 6);
      if (imgWidth === 0 || imgHeight === 0) return undefined;
      const imgPacked = buf[offset + 8];
      offset += 9;
      if ((imgPacked & 0x80) !== 0) {
        offset += 3 * (1 << ((imgPacked & 0x07) + 1));
      }
      if (offset >= buf.length) return undefined;
      const lzwMin = buf[offset++];
      if (lzwMin > 11) return undefined;
      const lzwBytes = skipSubBlocks();
      if (lzwBytes === undefined || lzwBytes === 0) return undefined;
      sawImage = true;
    } else {
      return undefined;
    }
  }

  if (!sawImage || !sawTrailer) return undefined;
  return {
    modality: 'image',
    mimeType: 'image/gif',
    extension: 'gif',
    bytes,
    width,
    height,
    verification: 'structural',
  };
}

const GIF_VERIFY_CHUNK_BYTES = 64 * 1024;

/**
 * Streaming GIF87a/GIF89a container verifier used after FFmpeg decode so truncated GIFs
 * (which FFmpeg's gif decoder can silently accept even under `-xerror -err_detect explode`
 * when LZW sub-blocks or the `0x3b` trailer are cut off) are rejected without loading
 * large animated GIFs into RAM.
 */
async function verifyGifFileStructural(file: string, size: number): Promise<boolean> {
  if (size < 14) return false;
  const handle = await open(file, 'r');
  try {
    const chunk = Buffer.allocUnsafe(Math.min(size, GIF_VERIFY_CHUNK_BYTES));
    let chunkStart = 0;
    let chunkEnd = 0;
    let pos = 0;

    const refill = async (): Promise<boolean> => {
      if (pos >= size) return false;
      const toRead = Math.min(chunk.length, size - pos);
      const { bytesRead } = await handle.read(chunk, 0, toRead, pos);
      if (bytesRead <= 0) return false;
      chunkStart = pos;
      chunkEnd = pos + bytesRead;
      return true;
    };

    const readByte = async (): Promise<number | undefined> => {
      if (pos < chunkStart || pos >= chunkEnd) {
        if (!(await refill())) return undefined;
      }
      const value = chunk[pos - chunkStart];
      pos += 1;
      return value;
    };

    const readBytes = async (count: number): Promise<Buffer | undefined> => {
      if (pos + count > size) return undefined;
      const out = Buffer.allocUnsafe(count);
      let written = 0;
      while (written < count) {
        if (pos < chunkStart || pos >= chunkEnd) {
          if (!(await refill())) return undefined;
        }
        const avail = Math.min(count - written, chunkEnd - pos);
        chunk.copy(out, written, pos - chunkStart, pos - chunkStart + avail);
        pos += avail;
        written += avail;
      }
      return out;
    };

    const skip = (count: number): boolean => {
      if (pos + count > size) return false;
      pos += count;
      return true;
    };

    const skipSubBlocks = async (): Promise<number | undefined> => {
      let total = 0;
      while (pos < size) {
        const len = await readByte();
        if (len === undefined) return undefined;
        if (len === 0) return total;
        if (!skip(len)) return undefined;
        total += len;
      }
      return undefined;
    };

    const header = await readBytes(13);
    if (!header) return false;
    const sig = header.toString('ascii', 0, 6);
    if (sig !== 'GIF87a' && sig !== 'GIF89a') return false;
    const width = header.readUInt16LE(6);
    const height = header.readUInt16LE(8);
    if (!validImageDimensions(width, height)) return false;
    const packed = header[10];
    if ((packed & 0x80) !== 0 && !skip(3 * (1 << ((packed & 0x07) + 1)))) return false;
    if (pos >= size) return false;

    let sawImage = false;
    let sawTrailer = false;

    while (pos < size) {
      const introducer = await readByte();
      if (introducer === undefined) return false;
      if (introducer === 0x3b) {
        // Stop at the first valid top-level GIF trailer so intact files with trailing
        // padding or post-trailer metadata remain accepted while truncated streams fail.
        sawTrailer = true;
        break;
      }
      if (introducer === 0x21) {
        if ((await readByte()) === undefined) return false; // extension label
        if ((await skipSubBlocks()) === undefined) return false;
      } else if (introducer === 0x2c) {
        const desc = await readBytes(9);
        if (!desc) return false;
        const imgWidth = desc.readUInt16LE(4);
        const imgHeight = desc.readUInt16LE(6);
        if (imgWidth === 0 || imgHeight === 0) return false;
        const imgPacked = desc[8];
        if ((imgPacked & 0x80) !== 0 && !skip(3 * (1 << ((imgPacked & 0x07) + 1)))) return false;
        const lzwMin = await readByte();
        if (lzwMin === undefined || lzwMin > 11) return false;
        const lzwBytes = await skipSubBlocks();
        if (lzwBytes === undefined || lzwBytes === 0) return false;
        sawImage = true;
      } else {
        return false;
      }
    }

    return sawImage && sawTrailer;
  } finally {
    await handle.close();
  }
}

/**
 * Pure-JS structural fallback image validation used ONLY when ffprobe/ffmpeg is unavailable.
 * Covers canonical static PNG, JPEG (with EXIF orientation swap), static WebP, and GIF.
 */
export async function probeFallbackImageBuffer(buf: Buffer, bytes: number): Promise<StaticImageProbeResult | undefined> {
  const png = await probeStaticImageBuffer(buf, bytes);
  if (png) return png;
  return parseJpegStructural(buf, bytes)
    ?? parseWebpStructural(buf, bytes)
    ?? parseGifStructural(buf, bytes);
}

async function hasFallbackImageMagic(file: string, size: number): Promise<boolean> {
  if (size < 14 || size > MAX_STATIC_PNG_FAST_PROBE_BYTES) return false;
  const handle = await open(file, 'r');
  try {
    const header = Buffer.alloc(12);
    const { bytesRead } = await handle.read(header, 0, 12, 0);
    if (bytesRead < 12) return false;
    const isJpeg = header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
    const ascii = header.toString('ascii');
    const isWebp = ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WEBP';
    const isGif = ascii.startsWith('GIF87a') || ascii.startsWith('GIF89a');
    return isJpeg || isWebp || isGif;
  } finally {
    await handle.close();
  }
}

/** Sniff the first 8 bytes to avoid reading non-PNG media (MP4/WebM/MP3/WAV/JPEG/WebP/GIF/AVIF) into RAM. */
async function hasPngMagic(file: string, size: number): Promise<boolean> {
  if (size < 33) return false;
  const handle = await open(file, 'r');
  try {
    const header = Buffer.alloc(8);
    const { bytesRead } = await handle.read(header, 0, 8, 0);
    return bytesRead === 8
      && header[0] === 0x89 && header[1] === 0x50 && header[2] === 0x4e && header[3] === 0x47
      && header[4] === 0x0d && header[5] === 0x0a && header[6] === 0x1a && header[7] === 0x0a;
  } finally {
    await handle.close();
  }
}

function directPngSamplesPerPixel(colorType: number): number | undefined {
  // Direct sample formats (Grayscale, RGB, Gray+Alpha, RGBA): every filtered byte 0..255 is valid once
  // scanline filter bytes (0..4) and exact decompressed byte count are verified. Indexed PNGs (colorType=3)
  // defer to ffprobe/ffmpeg so palette index bounds are fully validated.
  switch (colorType) {
    case 0: return 1;
    case 2: return 3;
    case 4: return 2;
    case 6: return 4;
    default: return undefined;
  }
}

function validDirectPngBitDepth(colorType: number, bitDepth: number): boolean {
  switch (colorType) {
    case 0: return bitDepth === 1 || bitDepth === 2 || bitDepth === 4 || bitDepth === 8 || bitDepth === 16;
    case 2: case 4: case 6: return bitDepth === 8 || bitDepth === 16;
    default: return false;
  }
}

/**
 * Strict async pure-JS validation for canonical non-interlaced, non-animated, non-EXIF static PNGs.
 * Verifies every chunk CRC-32, IHDR invariants, exact IEND EOF, async zlib IDAT decompression to the
 * exact scanline byte length, and every scanline's filter byte (0..4).
 * All other formats (JPEG, WebP, GIF, AVIF, APNG, interlaced/indexed/EXIF PNG, or corrupt files)
 * return `undefined` and fall through to `ffprobe` + `ffmpeg -err_detect explode`.
 */
export async function probeStaticImageBuffer(buf: Buffer, bytes: number): Promise<StaticImageProbeResult | undefined> {
  if (
    buf.length < 33
    || buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47
    || buf[4] !== 0x0d || buf[5] !== 0x0a || buf[6] !== 0x1a || buf[7] !== 0x0a
  ) return undefined;

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = -1;
  const idatChunks: Buffer[] = [];
  while (offset + 12 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const crcOffset = dataStart + len;
    const chunkEnd = crcOffset + 4;
    if (chunkEnd > buf.length) return undefined;
    if (crc32(buf.subarray(offset + 4, crcOffset)) !== buf.readUInt32BE(crcOffset)) return undefined;
    if (offset === 8) {
      if (type !== 'IHDR' || len !== 13) return undefined;
      width = buf.readUInt32BE(dataStart);
      height = buf.readUInt32BE(dataStart + 4);
      bitDepth = buf[dataStart + 8];
      colorType = buf[dataStart + 9];
      const compression = buf[dataStart + 10];
      const filter = buf[dataStart + 11];
      const interlace = buf[dataStart + 12];
      // Require non-interlaced (`interlace === 0`) canonical direct-color PNG; interlaced/indexed defer to ffmpeg.
      if (
        !width || !height || width > MAX_STATIC_IMAGE_DIMENSION || height > MAX_STATIC_IMAGE_DIMENSION
        || !validDirectPngBitDepth(colorType, bitDepth)
        || compression !== 0 || filter !== 0 || interlace !== 0
      ) return undefined;
    } else if (type === 'eXIf' || type === 'acTL' || type === 'fcTL' || type === 'fdAT') {
      // Defer EXIF-oriented PNGs and APNG animations to ffprobe/ffmpeg.
      return undefined;
    } else if (type === 'IDAT') {
      if (len > 0) idatChunks.push(buf.subarray(dataStart, crcOffset));
    } else if (type === 'IEND') {
      if (len !== 0 || chunkEnd !== buf.length || !idatChunks.length) return undefined;
      const spp = directPngSamplesPerPixel(colorType);
      if (!spp) return undefined;
      const rowBytes = Math.ceil((width * spp * bitDepth) / 8);
      const stride = rowBytes + 1;
      const expectedBytes = stride * height;
      if (expectedBytes > MAX_PNG_INFLATE_BYTES) return undefined;
      try {
        const inflated = await inflateAsync(Buffer.concat(idatChunks), { maxOutputLength: MAX_PNG_INFLATE_BYTES });
        if (inflated.length !== expectedBytes) return undefined;
        for (let row = 0; row < height; row++) {
          if (inflated[row * stride] > 4) return undefined;
        }
      } catch {
        return undefined;
      }
      return { modality: 'image', mimeType: 'image/png', extension: 'png', bytes, width, height };
    }
    offset = chunkEnd;
  }
  return undefined;
}

function isRuntimeMissingError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = 'code' in error ? (error as { code?: unknown }).code : undefined;
  if (code === 'NATIVE_RUNTIME_NOT_READY' || code === 'ASSET_MEDIA_RUNTIME_NOT_READY' || code === 'ENOENT' || code === 'EACCES') {
    return true;
  }
  const msg = error instanceof Error ? error.message : String(error);
  return msg.startsWith('NATIVE_RUNTIME_NOT_READY:') || msg.startsWith('ASSET_MEDIA_RUNTIME_NOT_READY:');
}

/** Inspect and decode local media before accepting it into the reusable library. */
export async function probeLibraryMedia(
  file: string,
  options: { retryScope?: 'same_request' | 'retry_save' } = {},
): Promise<{
  modality: AssetModality;
  mimeType: string;
  extension: string;
  bytes: number;
  width?: number;
  height?: number;
  duration?: number;
  waveform?: number[];
  verification?: 'full' | 'structural';
  result?: Record<string, unknown>;
}> {
  const retryScope = options.retryScope === 'retry_save' ? 'retry_save' : 'same_request';
  const runtimeErrorMessage = (tool: 'ffprobe' | 'ffmpeg') => (retryScope === 'retry_save'
    ? `ASSET_MEDIA_RUNTIME_NOT_READY: ${tool} is unavailable. Download or repair media components in Studio (or run openmotion prepare), or install FFmpeg and configure HYPERFRAMES_FFMPEG_PATH and HYPERFRAMES_FFPROBE_PATH, then use Retry saving (or retry_save) on this task; the generated output has been retained.`
    : `ASSET_MEDIA_RUNTIME_NOT_READY: ${tool} is unavailable. Download or repair media components in Studio (or run openmotion prepare), or install FFmpeg and configure HYPERFRAMES_FFMPEG_PATH and HYPERFRAMES_FFPROBE_PATH, then retry with the same requestId. No model request was made by this check.`);
  const info = await stat(file);
  if (!info.isFile() || !info.size || info.size > MAX_ASSET_BYTES) throw new Error('Asset must be a file of at most 500 MB');
  if (await isGlbHeader(file, info.size)) {
    const glbBytes = await readFile(file);
    let glb: Record<string, unknown>;
    try {
      glb = inspectGlb(glbBytes) as Record<string, unknown>;
    } catch (error) {
      throw new Error(`Invalid GLB 2 model: ${(error as Error).message}`);
    }
    return {
      modality: '3d',
      mimeType: 'model/gltf-binary',
      extension: 'glb',
      bytes: info.size,
      result: { glb },
    };
  }
  if (info.size <= MAX_STATIC_PNG_FAST_PROBE_BYTES && await hasPngMagic(file, info.size)) {
    const staticImage = await probeStaticImageBuffer(await readFile(file), info.size);
    if (staticImage) return staticImage;
  }

  const tryImageStructuralFallback = async () => {
    if (!(await hasFallbackImageMagic(file, info.size))) return undefined;
    return await probeFallbackImageBuffer(await readFile(file), info.size);
  };

  let binaries: { ffmpeg: string; ffprobe: string };
  let source: 'override' | 'managed' | 'system' | 'none';
  try {
    await requireNativeRuntime(pluginRoot, 'media', { retryScope });
    const resolved = await resolveMediaBinaries();
    binaries = resolved.binaries;
    source = resolved.source;
  } catch (error) {
    if (isRuntimeMissingError(error)) {
      const fallback = await tryImageStructuralFallback();
      if (fallback) return fallback;
    }
    throw error;
  }

  let result: { code: number; stdout: string; stderr: string };
  try {
    result = await execute(binaries.ffprobe, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file], path.dirname(file), 60_000);
  } catch (error) {
    if (isRuntimeMissingError(error)) {
      if (source === 'managed') {
        await markNativeComponentFailed(pluginRoot, 'ffprobe', {
          errorCode: 'execution',
          error: error instanceof Error ? error.message : String(error),
        }).catch(() => {});
      }
      const fallback = await tryImageStructuralFallback();
      if (fallback) return fallback;
      throw Object.assign(
        new Error(runtimeErrorMessage('ffprobe')),
        { code: 'ASSET_MEDIA_RUNTIME_NOT_READY', retryable: true, runtimeSource: source },
      );
    }
    throw error;
  }
  if (result.code) throw new Error('This file is not readable image, video, audio or GLB 3D media');
  const media = JSON.parse(result.stdout);
  const stream = media.streams?.find((s: any) => s.codec_type === 'video' && !s.disposition?.attached_pic) ?? media.streams?.find((s: any) => s.codec_type === 'audio');
  if (!stream) throw new Error('Unsupported media type');
  const images: Record<string, [string, string]> = { png: ['image/png', 'png'], mjpeg: ['image/jpeg', 'jpg'], webp: ['image/webp', 'webp'], gif: ['image/gif', 'gif'], av1: ['image/avif', 'avif'] };
  const format = String(media.format?.format_name ?? '');
  // ffprobe reads AVIF through the ISO base media demuxer, so only the brand tells it from MP4.
  const avif = format.includes('mov') && /^avi[fs]$/.test(String(media.format?.tags?.major_brand ?? '').trim());
  const image = avif || /image2|_pipe|^gif$/.test(format) ? images[stream.codec_name] : undefined;
  const kind = image ?? (stream.codec_type === 'video' && format.includes('mov') ? ['video/mp4', 'mp4']
    : stream.codec_type === 'video' && /webm|matroska/.test(format) ? ['video/webm', 'webm']
    : stream.codec_type === 'audio' ? ({ wav: ['audio/wav', 'wav'], mp3: ['audio/mpeg', 'mp3'], ogg: ['audio/ogg', 'ogg'], flac: ['audio/flac', 'flac'], aac: ['audio/aac', 'aac'] } as Record<string, string[]>)[format]
      ?? (format.includes('mov') ? ['audio/mp4', 'm4a'] : /webm|matroska/.test(format) ? ['audio/webm', 'webm'] : undefined) : undefined);
  if (!kind || stream.codec_type === 'video' && !(stream.width > 0 && stream.height > 0)) throw new Error('Unsupported media type');
  let decoded: { code: number; stdout: string; stderr: string };
  try {
    decoded = await execute(binaries.ffmpeg, ['-v', 'error', '-xerror', '-err_detect', 'explode', '-i', file, '-map', `0:${stream.index}`, stream.codec_type === 'video' ? '-frames:v' : '-frames:a', '1', '-f', 'null', '-'], path.dirname(file), 60_000);
  } catch (error) {
    if (isRuntimeMissingError(error)) {
      if (source === 'managed') {
        await markNativeComponentFailed(pluginRoot, 'ffmpeg', {
          errorCode: 'execution',
          error: error instanceof Error ? error.message : String(error),
        }).catch(() => {});
      }
      const fallback = await tryImageStructuralFallback();
      if (fallback) return fallback;
      throw Object.assign(
        new Error(runtimeErrorMessage('ffmpeg')),
        { code: 'ASSET_MEDIA_RUNTIME_NOT_READY', retryable: true, runtimeSource: source },
      );
    }
    throw error;
  }
  if (decoded.code) throw new Error('The media file could not be decoded');
  if (kind[0] === 'image/gif' && !(await verifyGifFileStructural(file, info.size))) {
    throw new Error('The media file could not be decoded');
  }
  const waveform = stream.codec_type === 'audio' ? await extractAudioWaveform(binaries.ffmpeg, file, stream.index) : undefined;
  // Phone footage is stored sideways with a display matrix; players and ffmpeg turn it, so report the size it plays at.
  const turned = Math.abs(Number(stream.side_data_list?.find((data: any) => data.rotation !== undefined)?.rotation ?? 0)) % 180 === 90;
  return { modality: kind[0].split('/')[0] as AssetModality, mimeType: kind[0], extension: kind[1], bytes: info.size,
    ...(stream.width ? { width: turned ? stream.height : stream.width, height: turned ? stream.width : stream.height } : {}),
    ...(!image && Number(media.format?.duration) > 0 ? { duration: Number(media.format.duration) } : {}),
    ...(waveform ? { waveform } : {}) };
}
