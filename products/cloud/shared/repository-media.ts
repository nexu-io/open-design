import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import mediaCdn from './repository-media-cdn.json' with { type: 'json' };

export const mediaOrigin = mediaCdn.origin;
export const skillPreviewMedia = /^studio\/src\/motion\/skill-covers\/[a-z0-9-]+\.(?:mp4|webm|gif|webp)$/;
export const mediaPrefix = mediaCdn.prefix;
export const maxMediaBytes = 50 * 1024 * 1024;
export type MediaLock = { path: string; url: string; bytes: number; sha256: string };
export type MediaManifest = { schemaVersion: 1; files: MediaLock[] };
export const mediaDigest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

export function mediaPath(name: string): string {
  assert(typeof name === 'string' && name.length < 500 && /^[\w/.@+ -]+$/.test(name) &&
    !name.startsWith('/') && name.split('/').every(part => part && part !== '.' && part !== '..' && part !== '.git'), 'Unsafe media path');
  return name;
}

export function mediaKey(sha256: string, name: string): string {
  assert(/^[a-f0-9]{64}$/.test(sha256), 'Invalid media SHA-256');
  const extension = /\.(mp4|mov|webm|m4v|avi|mp3|wav|ogg|m4a|aac|flac|png|jpe?g|webp|avif|gif|woff2?|ttf|otf|motion)$/i.exec(name)?.[1].toLowerCase();
  assert(extension, 'Unsupported transfer media type');
  return mediaPrefix + sha256 + '.' + extension;
}

export function cmsUrl(value: unknown): string {
  assert(typeof value === 'string', 'Missing CMS URL');
  const url = new URL(value);
  assert(
    url.origin === 'https://r.open-design.ai' &&
      /^\/files\/[a-f0-9]{64}$/.test(url.pathname) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash,
    'Require a public, content-addressed CMS file URL',
  );
  return value;
}
export function validateMediaLock(file: MediaLock): void {
  mediaPath(file.path);
  assert(Number.isSafeInteger(file.bytes) && file.bytes > 0 && file.bytes <= maxMediaBytes, 'Media exceeds 50 MiB or has invalid size');
  const key = mediaKey(file.sha256, file.path);
  const legacyKey = 'open-motion/media/sha256/' + key.slice(mediaPrefix.length);
  assert(file.url === `${mediaOrigin}/${key}` || file.url === `${mediaOrigin}/${legacyKey}`, 'Require an immutable public media URL matching its SHA-256');
}

export function validateMediaManifest(value: MediaManifest): MediaManifest {
  assert(value.schemaVersion === 1 && Array.isArray(value.files), 'Invalid repository media manifest');
  const paths = new Set<string>();
  for (const file of value.files) {
    validateMediaLock(file);
    assert(skillPreviewMedia.test(file.path) ||
      (/^(?:docs\/readme|library|examples)\//.test(file.path) && !file.path.startsWith('library/templates/catalog/')),
    'Repository media must be in a supported media directory. Catalog media belongs in template.json.remoteAssets');
    assert(!paths.has(file.path), 'Duplicate repository media path');
    paths.add(file.path);
  }
  return value;
}

export type BoundedMediaBodyOptions = {
  onProgress?: (downloadedBytes: number, totalBytes: number) => void;
  stallTimeoutMs?: number;
  signal?: AbortSignal;
};

const transientDownloadCodes = new Set([
  'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN', 'EPIPE', 'ENOTFOUND', 'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_RES_CONTENT_LENGTH_MISMATCH',
]);

/** Return whether a download failure was caused by a transient network/stall timeout rather than corrupt or missing content. */
export function isTransientDownloadError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === 'TimeoutError') return true;
  const directCode = (error as { code?: unknown }).code;
  if (typeof directCode === 'string' && transientDownloadCodes.has(directCode)) return true;
  const cause = error.cause;
  if (cause instanceof Error) {
    if (cause.name === 'TimeoutError') return true;
    const causeCode = (cause as { code?: unknown }).code;
    if (typeof causeCode === 'string' && transientDownloadCodes.has(causeCode)) return true;
  } else if (cause && typeof cause === 'object') {
    const causeCode = (cause as { code?: unknown }).code;
    if (typeof causeCode === 'string' && transientDownloadCodes.has(causeCode)) return true;
  }
  return false;
}

function makeTimeoutError(message: string): Error {
  const error = new Error(message);
  error.name = 'TimeoutError';
  return error;
}

/** Read a bounded stream with optional chunk progress and stall detection; never accept partial/corrupt media. */
export async function boundedMediaBody(
  response: Response,
  limit: number,
  options?: BoundedMediaBodyOptions,
): Promise<Buffer> {
  assert.equal(response.status, 200, `Media download returned HTTP ${response.status}`);
  assert(response.body, 'Missing media body');
  const signal = options?.signal;
  if (signal?.aborted) {
    throw signal.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError');
  }
  const stallTimeoutMs = options?.stallTimeoutMs && options.stallTimeoutMs > 0 ? options.stallTimeoutMs : 0;
  const onProgress = options?.onProgress;
  const chunks: Buffer[] = [];
  let length = 0;

  if (typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const readNextChunk = () => {
      if (!stallTimeoutMs && !signal) return reader.read();
      return new Promise<ReadableStreamReadResult<Uint8Array>>((resolve, reject) => {
        let settled = false;
        let stallTimer: ReturnType<typeof globalThis.setTimeout> | undefined;
        const cleanup = () => {
          if (stallTimer !== undefined) {
            globalThis.clearTimeout(stallTimer);
            stallTimer = undefined;
          }
          if (signal) signal.removeEventListener('abort', onAbort);
        };
        const fail = (err: unknown) => {
          if (settled) return;
          settled = true;
          cleanup();
          void reader.cancel(err).catch(() => undefined);
          reject(err);
        };
        const onAbort = () => {
          fail(signal?.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError'));
        };
        if (signal) {
          if (signal.aborted) {
            onAbort();
            return;
          }
          signal.addEventListener('abort', onAbort, { once: true });
        }
        if (stallTimeoutMs > 0) {
          stallTimer = globalThis.setTimeout(() => {
            fail(makeTimeoutError(`Media download stalled for ${stallTimeoutMs}ms`));
          }, stallTimeoutMs);
        }
        reader.read().then(
          result => {
            if (settled) return;
            settled = true;
            cleanup();
            resolve(result);
          },
          err => {
            if (settled) return;
            settled = true;
            cleanup();
            reject(err);
          },
        );
      });
    };

    try {
      while (true) {
        const { done, value } = await readNextChunk();
        if (done) break;
        if (value && value.byteLength > 0) {
          length += value.byteLength;
          if (length > limit) {
            await reader.cancel('Media response exceeds its declared size').catch(() => undefined);
            throw new Error('Media response exceeds its declared size');
          }
          chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
          onProgress?.(length, limit);
        }
      }
    } finally {
      reader.releaseLock();
    }
    return Buffer.concat(chunks);
  }

  for await (const chunk of response.body) {
    if (signal?.aborted) {
      throw signal.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError');
    }
    length += chunk.length;
    if (length > limit) {
      throw new Error('Media response exceeds its declared size');
    }
    chunks.push(Buffer.from(chunk));
    onProgress?.(length, limit);
  }
  return Buffer.concat(chunks);
}

export type VerifiedDownloadOptions = {
  bytes: number;
  sha256: string;
  headers?: Record<string, string>;
  fetcher?: typeof fetch;
  redirect?: RequestRedirect;
  credentials?: RequestCredentials;
  timeoutMs?: number;
};

export async function downloadVerifiedBytes(url: string, options: VerifiedDownloadOptions): Promise<Buffer> {
  const fetcher = options.fetcher ?? fetch;
  const redirect = options.redirect ?? 'error';
  const timeoutMs = options.timeoutMs ?? 120_000;
  for (let attempt = 0; ; attempt++) {
    try {
      const init: RequestInit = {
        redirect,
        signal: AbortSignal.timeout(timeoutMs),
        ...(options.headers ? { headers: options.headers } : {}),
        ...(options.credentials ? { credentials: options.credentials } : {}),
      };
      const response = await fetcher(url, init);
      const data = await boundedMediaBody(response, options.bytes);
      assert.equal(data.length, options.bytes, 'Media size mismatch');
      assert.equal(mediaDigest(data), options.sha256, 'Media SHA-256 mismatch');
      return data;
    } catch (error) {
      if (attempt === 2 || !isTransientDownloadError(error)) throw error;
      await setTimeout(250 * (attempt + 1));
    }
  }
}

export async function downloadMedia(file: MediaLock, fetcher: typeof fetch = fetch): Promise<Buffer> {
  validateMediaLock(file);
  try {
    return await downloadVerifiedBytes(file.url, { bytes: file.bytes, sha256: file.sha256, fetcher, redirect: 'error' });
  } catch (error) {
    throw new Error(`Media download failed for ${file.path}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
}
