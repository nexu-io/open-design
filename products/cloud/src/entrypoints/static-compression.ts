import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { promisify } from 'node:util';
import { brotliCompress, constants as zlibConstants, gzip } from 'node:zlib';

const COMPRESSIBLE_STATIC_MIME_PREFIXES = [
  'application/javascript',
  'text/javascript',
  'text/css',
  'text/html',
  'application/json',
  'image/svg+xml',
  'text/plain',
  'application/xml',
];

const MIN_COMPRESS_BYTES = 1024;
const MAX_STATIC_CACHE_FILE_BYTES = 4 * 1024 * 1024;
const MAX_STATIC_CACHE_ENTRIES = 128;
const MAX_STATIC_CACHE_TOTAL_BYTES = 32 * 1024 * 1024;
const IMMUTABLE_STATIC_CACHE_TTL_MS = 60 * 60 * 1000;
const MUTABLE_STATIC_CACHE_TTL_MS = 60 * 1000;

const brotliCompressAsync = promisify(brotliCompress);
const gzipAsync = promisify(gzip);

type NegotiatedEncoding = 'br' | 'gzip' | 'identity';

interface CachedStaticAsset {
  raw: Buffer;
  br?: Buffer | null;
  gzip?: Buffer | null;
  sha256: string;
  totalBytes: number;
  expiresAt: number;
}

const staticAssetCache = new Map<string, CachedStaticAsset>();
const staticAssetLoadInFlight = new Map<string, Promise<CachedStaticAsset>>();
const staticAssetEncodeInFlight = new Map<string, Promise<Buffer | null>>();
let staticAssetCacheBytes = 0;

function isCompressibleMime(mimeType: string): boolean {
  const lower = mimeType.toLowerCase();
  return COMPRESSIBLE_STATIC_MIME_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

function negotiateStaticEncoding(acceptEncoding: string | null | undefined): NegotiatedEncoding {
  if (!acceptEncoding) return 'identity';
  const weights = new Map<string, number>();
  for (const part of acceptEncoding.split(',')) {
    const [rawEnc, ...params] = part.trim().toLowerCase().split(';');
    const enc = rawEnc?.trim();
    if (!enc) continue;
    let q = 1;
    for (const p of params) {
      const [k, v] = p.trim().split('=');
      if (k?.trim() === 'q' && v) {
        const parsed = Number.parseFloat(v.trim());
        if (Number.isFinite(parsed)) q = parsed;
      }
    }
    weights.set(enc, q);
  }
  const brQ = weights.get('br') ?? 0;
  const gzipQ = weights.get('gzip') ?? 0;
  if (brQ > 0 && brQ >= gzipQ) return 'br';
  if (gzipQ > 0) return 'gzip';
  if (brQ > 0) return 'br';
  return 'identity';
}

async function compressBufferAsync(raw: Buffer, encoding: NegotiatedEncoding): Promise<Buffer> {
  if (encoding === 'br') {
    return brotliCompressAsync(raw, {
      params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 5 },
    });
  }
  if (encoding === 'gzip') {
    return gzipAsync(raw, { level: 6 });
  }
  return raw;
}

export function appendVary(existing: string | null, token: string): string {
  if (!existing) return token;
  const parts = existing.split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.some((p) => p.toLowerCase() === token.toLowerCase())) return parts.join(', ');
  return [...parts, token].join(', ');
}

function evictStaticCacheToFit(extraBytes: number, preserveKey?: string): void {
  while (
    staticAssetCache.size >= MAX_STATIC_CACHE_ENTRIES ||
    staticAssetCacheBytes + extraBytes > MAX_STATIC_CACHE_TOTAL_BYTES
  ) {
    let evicted = false;
    for (const key of staticAssetCache.keys()) {
      if (key === preserveKey && staticAssetCache.size > 1) continue;
      const oldest = staticAssetCache.get(key);
      staticAssetCache.delete(key);
      if (oldest) staticAssetCacheBytes -= oldest.totalBytes;
      evicted = true;
      break;
    }
    if (!evicted) break;
  }
}

function getFreshCachedStaticAsset(filePath: string, now: number): CachedStaticAsset | null {
  const cached = staticAssetCache.get(filePath);
  if (!cached) return null;
  if (cached.expiresAt <= now) {
    staticAssetCache.delete(filePath);
    staticAssetCacheBytes -= cached.totalBytes;
    return null;
  }
  staticAssetCache.delete(filePath);
  staticAssetCache.set(filePath, cached);
  return cached;
}

async function loadCachedStaticAsset(filePath: string, ttlMs: number, load?: () => Promise<Buffer>): Promise<CachedStaticAsset> {
  const now = Date.now();
  const hit = getFreshCachedStaticAsset(filePath, now);
  if (hit) return hit;

  const existingFlight = staticAssetLoadInFlight.get(filePath);
  if (existingFlight) return existingFlight;

  const loadPromise = (async (): Promise<CachedStaticAsset> => {
    const raw = await (load ? load() : readFile(filePath));
    const sha256 = createHash('sha256').update(raw).digest('hex');
    const entry: CachedStaticAsset = {
      raw,
      sha256,
      totalBytes: raw.byteLength,
      expiresAt: Date.now() + ttlMs,
    };
    if (raw.byteLength <= MAX_STATIC_CACHE_FILE_BYTES && raw.byteLength <= MAX_STATIC_CACHE_TOTAL_BYTES) {
      const prev = staticAssetCache.get(filePath);
      if (prev) {
        staticAssetCache.delete(filePath);
        staticAssetCacheBytes -= prev.totalBytes;
      }
      evictStaticCacheToFit(entry.totalBytes, filePath);
      staticAssetCache.set(filePath, entry);
      staticAssetCacheBytes += entry.totalBytes;
    }
    return entry;
  })();

  staticAssetLoadInFlight.set(filePath, loadPromise);
  try {
    return await loadPromise;
  } finally {
    staticAssetLoadInFlight.delete(filePath);
  }
}

async function getOrCompressStaticVariant(
  filePath: string,
  entry: CachedStaticAsset,
  encoding: 'br' | 'gzip',
): Promise<Buffer | null> {
  if (entry.raw.byteLength < MIN_COMPRESS_BYTES || entry.raw.byteLength > MAX_STATIC_CACHE_FILE_BYTES) {
    return null;
  }
  const existing = encoding === 'br' ? entry.br : entry.gzip;
  if (existing !== undefined) return existing;

  const flightKey = `${filePath}:${entry.sha256}:${encoding}`;
  const inFlight = staticAssetEncodeInFlight.get(flightKey);
  if (inFlight) return inFlight;

  const encodePromise = (async (): Promise<Buffer | null> => {
    const compressed = await compressBufferAsync(entry.raw, encoding);
    const usable = compressed.byteLength < entry.raw.byteLength ? compressed : null;
    if (encoding === 'br') entry.br = usable;
    else entry.gzip = usable;

    if (usable && staticAssetCache.get(filePath) === entry) {
      const delta = usable.byteLength;
      if (entry.totalBytes + delta <= MAX_STATIC_CACHE_TOTAL_BYTES) {
        evictStaticCacheToFit(delta, filePath);
        entry.totalBytes += delta;
        staticAssetCacheBytes += delta;
      }
    }
    return usable;
  })();

  staticAssetEncodeInFlight.set(flightKey, encodePromise);
  try {
    return await encodePromise;
  } finally {
    staticAssetEncodeInFlight.delete(flightKey);
  }
}

async function readCachedStaticPayload(
  filePath: string,
  options: { compressible: boolean; immutable: boolean; negotiated: NegotiatedEncoding; load?: () => Promise<Buffer> },
): Promise<{ raw: Buffer; payload: Buffer; activeEncoding: NegotiatedEncoding; sha256: string | null }> {
  const { compressible, immutable, negotiated } = options;
  if (!options.load && !compressible && !immutable) {
    const raw = await readFile(filePath);
    return { raw, payload: raw, activeEncoding: 'identity', sha256: null };
  }
  const ttlMs = immutable ? IMMUTABLE_STATIC_CACHE_TTL_MS : MUTABLE_STATIC_CACHE_TTL_MS;
  let entry = getFreshCachedStaticAsset(filePath, Date.now());
  if (!entry && !options.load) {
    const fileInfo = await stat(filePath);
    if (fileInfo.size > MAX_STATIC_CACHE_FILE_BYTES) {
      const raw = await readFile(filePath);
      return { raw, payload: raw, activeEncoding: 'identity', sha256: null };
    }
  }
  entry ??= await loadCachedStaticAsset(filePath, ttlMs, options.load);
  if (compressible && negotiated !== 'identity') {
    const variant = await getOrCompressStaticVariant(filePath, entry, negotiated);
    if (variant) {
      return { raw: entry.raw, payload: variant, activeEncoding: negotiated, sha256: entry.sha256 };
    }
  }
  return { raw: entry.raw, payload: entry.raw, activeEncoding: 'identity', sha256: entry.sha256 };
}

export async function buildCompressedStaticResponse(
  filePath: string,
  mimeType: string,
  matchesIfNoneMatch: (header: string | null | undefined, etag: string) => boolean,
  options: {
    cacheControl?: string;
    corsAll?: boolean;
    headOnly?: boolean;
    etag?: boolean;
    ifNoneMatch?: string | null;
    acceptEncoding?: string | null;
    immutable?: boolean;
    load?: () => Promise<Buffer>;
  } = {},
): Promise<Response | null> {
  const compressible = isCompressibleMime(mimeType);
  const negotiated = compressible ? negotiateStaticEncoding(options.acceptEncoding) : 'identity';
  try {
    const { raw, payload, activeEncoding, sha256 } = await readCachedStaticPayload(filePath, {
      compressible,
      immutable: Boolean(options.immutable),
      negotiated,
      load: options.load,
    });
    const headers = new Headers({
      'Content-Type': mimeType,
      'Content-Length': String(payload.byteLength),
      'X-Content-Type-Options': 'nosniff',
    });
    if (options.cacheControl) headers.set('Cache-Control', options.cacheControl);
    if (options.corsAll) headers.set('Access-Control-Allow-Origin', '*');
    if (compressible) headers.set('Vary', appendVary(headers.get('Vary'), 'Accept-Encoding'));
    if (activeEncoding !== 'identity') headers.set('Content-Encoding', activeEncoding);
    if (options.etag) {
      const digest = sha256 ?? createHash('sha256').update(raw).digest('hex');
      const etag = activeEncoding === 'identity' ? `"sha256:${digest}"` : `"sha256:${digest}:${activeEncoding}"`;
      headers.set('ETag', etag);
      if (matchesIfNoneMatch(options.ifNoneMatch, etag)) {
        headers.delete('Content-Type');
        headers.delete('Content-Length');
        headers.delete('Content-Encoding');
        return new Response(null, { status: 304, headers });
      }
    }
    return new Response(options.headOnly ? null : new Uint8Array(payload), { status: 200, headers });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export async function encodeHtmlResponsePayload(
  bytes: Buffer,
  acceptEncoding: string | null | undefined,
  policy: { publicOrigin: string; embeddedAuth: boolean; documentSecurityHeaders: Record<string, string> },
): Promise<{ payload: Buffer; encoding: NegotiatedEncoding; etag: string }> {
  const negotiated = negotiateStaticEncoding(acceptEncoding);
  // A 304 cannot remove a cached report-only header. Revalidate only under the same document policy.
  const bodyHash = createHash('sha256').update(bytes).digest('hex');
  const policyHash = createHash('sha256').update(JSON.stringify(policy)).digest('base64url');
  const digest = `${bodyHash}:${policyHash}`;
  let payload: Buffer = bytes;
  let encoding: NegotiatedEncoding = 'identity';
  if (negotiated !== 'identity' && bytes.byteLength >= MIN_COMPRESS_BYTES) {
    const compressed = await compressBufferAsync(bytes, negotiated);
    if (compressed.byteLength < bytes.byteLength) {
      payload = compressed;
      encoding = negotiated;
    }
  }
  const etag = encoding === 'identity' ? `"sha256:${digest}"` : `"sha256:${digest}:${encoding}"`;
  return { payload, encoding, etag };
}
