/**
 * Client-side PNG compression guardrails for browser annotation and preview screenshots.
 *
 * Keeps payloads strictly `image/png` (preserving server/gateway/Pilot attachment contracts)
 * while bounding pixel dimensions and decoded byte size well below all backend caps:
 * - Pilot vision per-image limit: 5 MiB
 * - Gateway annotation storage limit: 8 MiB
 * - HTTP JSON request body limit: 12 MiB
 */

const PNG_DATA_URL_PREFIX = 'data:image/png;base64,';
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

/** Default maximum edge (px) before proportional downscaling. */
export const ANNOTATION_PNG_MAX_EDGE = 1600;

/** Target decoded PNG size budget (3.5 MiB). */
export const ANNOTATION_PNG_TARGET_BYTES = Math.floor(3.5 * 1024 * 1024);

/** Hard decoded PNG size ceiling (4.5 MiB), strictly below Pilot's 5 MiB vision cap. */
export const ANNOTATION_PNG_MAX_BYTES = Math.floor(4.5 * 1024 * 1024);

/** Descending max-edge step-down ladder used when an encoded PNG exceeds the hard byte budget. */
export const ANNOTATION_PNG_STEP_DOWN_EDGES = [1600, 1280, 960, 720, 512] as const;

export interface AnnotationPngCompressionOptions {
  maxEdge?: number;
  maxBytes?: number;
  edgeLadder?: readonly number[];
  createCanvas?: () => HTMLCanvasElement | null;
  loadImage?: (dataUrl: string) => Promise<HTMLImageElement | null>;
}

/**
 * Estimates the exact decoded byte length of a `data:` URL payload without allocating a Buffer/Uint8Array.
 */
export function estimateDataUrlDecodedBytes(dataUrl: string): number {
  if (!dataUrl || !dataUrl.startsWith('data:')) return 0;
  const comma = dataUrl.indexOf(',');
  if (comma === -1) return 0;
  const header = dataUrl.slice(0, comma);
  const payload = dataUrl.slice(comma + 1);
  if (!payload) return 0;
  if (/;base64$/i.test(header)) {
    const clean = /\s/.test(payload) ? payload.replace(/\s+/g, '') : payload;
    if (!clean) return 0;
    let padding = 0;
    if (clean.endsWith('==')) padding = 2;
    else if (clean.endsWith('=')) padding = 1;
    return Math.max(0, Math.floor((clean.length * 3) / 4) - padding);
  }
  try {
    return new TextEncoder().encode(decodeURIComponent(payload)).byteLength;
  } catch {
    return payload.length;
  }
}

/**
 * Reads PNG IHDR dimensions directly from the first 24 bytes (32 base64 characters) of a PNG data URL.
 * Returns `null` when the payload does not carry a valid PNG header.
 */
export function readPngDataUrlDimensions(dataUrl: string): { width: number; height: number } | null {
  if (!dataUrl.startsWith(PNG_DATA_URL_PREFIX) || typeof atob !== 'function') return null;
  const base64Head = dataUrl.slice(PNG_DATA_URL_PREFIX.length, PNG_DATA_URL_PREFIX.length + 32);
  if (base64Head.length < 32) return null;
  try {
    const bin = atob(base64Head);
    if (bin.length < 24) return null;
    for (let i = 0; i < PNG_SIGNATURE.length; i += 1) {
      if (bin.charCodeAt(i) !== PNG_SIGNATURE[i]) return null;
    }
    if (bin.slice(12, 16) !== 'IHDR') return null;
    const width = (
      ((bin.charCodeAt(16) << 24) >>> 0)
      | (bin.charCodeAt(17) << 16)
      | (bin.charCodeAt(18) << 8)
      | bin.charCodeAt(19)
    ) >>> 0;
    const height = (
      ((bin.charCodeAt(20) << 24) >>> 0)
      | (bin.charCodeAt(21) << 16)
      | (bin.charCodeAt(22) << 8)
      | bin.charCodeAt(23)
    ) >>> 0;
    return width > 0 && height > 0 ? { width, height } : null;
  } catch {
    return null;
  }
}

/**
 * Computes aspect-preserving canvas dimensions bounded by `maxEdge` without ever upscaling.
 */
export function computeBoundedCanvasSize(
  width: number,
  height: number,
  maxEdge: number = ANNOTATION_PNG_MAX_EDGE,
): { width: number; height: number } {
  const safeWidth = Number.isFinite(width) && width > 0 ? Math.round(width) : 1;
  const safeHeight = Number.isFinite(height) && height > 0 ? Math.round(height) : 1;
  const limit = Number.isFinite(maxEdge) && maxEdge > 0 ? Math.floor(maxEdge) : ANNOTATION_PNG_MAX_EDGE;
  const longest = Math.max(safeWidth, safeHeight);
  if (longest <= limit) {
    return { width: safeWidth, height: safeHeight };
  }
  const scale = limit / longest;
  return {
    width: Math.max(1, Math.min(limit, Math.round(safeWidth * scale))),
    height: Math.max(1, Math.min(limit, Math.round(safeHeight * scale))),
  };
}

/**
 * Builds the descending max-edge sequence to attempt for a given source resolution.
 */
export function buildStepDownEdges(
  sourceWidth: number,
  sourceHeight: number,
  maxEdge: number = ANNOTATION_PNG_MAX_EDGE,
  edgeLadder: readonly number[] = ANNOTATION_PNG_STEP_DOWN_EDGES,
): number[] {
  const safeMaxEdge = Number.isFinite(maxEdge) && maxEdge > 0 ? Math.floor(maxEdge) : ANNOTATION_PNG_MAX_EDGE;
  const longest = Math.max(
    Number.isFinite(sourceWidth) && sourceWidth > 0 ? Math.round(sourceWidth) : 1,
    Number.isFinite(sourceHeight) && sourceHeight > 0 ? Math.round(sourceHeight) : 1,
  );
  const startEdge = Math.min(longest, safeMaxEdge);
  const edges: number[] = [startEdge];
  for (const rung of edgeLadder) {
    const normalized = Number.isFinite(rung) ? Math.floor(rung) : 0;
    if (normalized > 0 && normalized < edges[edges.length - 1]) {
      edges.push(normalized);
    }
  }
  return edges;
}

/**
 * Loads a data URL into an `HTMLImageElement`, resolving to `null` if unavailable or unreadable.
 */
export function loadImageElement(dataUrl: string): Promise<HTMLImageElement | null> {
  if (typeof Image === 'undefined') return Promise.resolve(null);
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

function defaultCreateCanvas(): HTMLCanvasElement | null {
  return typeof document !== 'undefined' ? document.createElement('canvas') : null;
}

/**
 * Renders a drawing callback onto a bounded PNG canvas and steps down along the resolution ladder
 * until the decoded PNG payload is strictly below `maxBytes` (default 4.5 MiB).
 */
export function renderBoundedAnnotationPng(
  sourceWidth: number,
  sourceHeight: number,
  draw: (ctx: CanvasRenderingContext2D, width: number, height: number) => void,
  options: AnnotationPngCompressionOptions = {},
): string | null {
  const maxEdge = options.maxEdge ?? ANNOTATION_PNG_MAX_EDGE;
  const maxBytes = options.maxBytes ?? ANNOTATION_PNG_MAX_BYTES;
  const edgeLadder = options.edgeLadder ?? ANNOTATION_PNG_STEP_DOWN_EDGES;
  const createCanvas = options.createCanvas ?? defaultCreateCanvas;

  const canvas = createCanvas();
  if (!canvas) return null;

  const edges = buildStepDownEdges(sourceWidth, sourceHeight, maxEdge, edgeLadder);
  let bestDataUrl: string | null = null;
  let bestBytes = Number.POSITIVE_INFINITY;

  for (const edge of edges) {
    const { width, height } = computeBoundedCanvasSize(sourceWidth, sourceHeight, edge);
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return bestDataUrl;

    try {
      ctx.clearRect(0, 0, width, height);
      ctx.imageSmoothingEnabled = true;
      if ('imageSmoothingQuality' in ctx) {
        ctx.imageSmoothingQuality = 'high';
      }
      draw(ctx, width, height);
      const encoded = canvas.toDataURL('image/png');
      if (typeof encoded !== 'string' || !encoded.startsWith(PNG_DATA_URL_PREFIX)) {
        continue;
      }
      const bytes = estimateDataUrlDecodedBytes(encoded);
      if (bytes <= 0) continue;
      if (bytes < bestBytes) {
        bestBytes = bytes;
        bestDataUrl = encoded;
      }
      if (bytes < maxBytes) {
        return encoded;
      }
    } catch {
      return bestDataUrl;
    }
  }

  return bestDataUrl;
}

/**
 * Compresses a raw `image/png` data URL to at most `maxEdge` (default 1600 px) and strictly under
 * `maxBytes` (default 4.5 MiB decoded), stepping down if needed. Falls back safely to the original
 * data URL in non-browser/jsdom environments where image decoding or 2D canvas is unavailable.
 */
export async function compressAnnotationPngDataUrl(
  dataUrl: string,
  options: AnnotationPngCompressionOptions = {},
): Promise<string> {
  if (!dataUrl || !dataUrl.startsWith(PNG_DATA_URL_PREFIX)) {
    return dataUrl;
  }
  const maxEdge = options.maxEdge ?? ANNOTATION_PNG_MAX_EDGE;
  const maxBytes = options.maxBytes ?? ANNOTATION_PNG_MAX_BYTES;
  const originalBytes = estimateDataUrlDecodedBytes(dataUrl);
  const headerDims = readPngDataUrlDimensions(dataUrl);
  if (
    headerDims
    && Math.max(headerDims.width, headerDims.height) <= maxEdge
    && originalBytes > 0
    && originalBytes < maxBytes
  ) {
    return dataUrl;
  }

  const loadImage = options.loadImage ?? loadImageElement;
  const img = await loadImage(dataUrl);
  if (!img || img.naturalWidth <= 0 || img.naturalHeight <= 0) {
    return dataUrl;
  }

  const exceedsEdge = Math.max(img.naturalWidth, img.naturalHeight) > maxEdge;
  if (!exceedsEdge && originalBytes > 0 && originalBytes < maxBytes) {
    return dataUrl;
  }

  const compressed = renderBoundedAnnotationPng(
    img.naturalWidth,
    img.naturalHeight,
    (ctx, width, height) => {
      ctx.drawImage(img, 0, 0, width, height);
    },
    options,
  );
  if (!compressed) {
    return dataUrl;
  }

  const compressedBytes = estimateDataUrlDecodedBytes(compressed);
  if (!exceedsEdge && originalBytes > 0 && compressedBytes >= originalBytes) {
    return dataUrl;
  }
  return compressed;
}
