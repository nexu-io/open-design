/**
 * Shared visual self-verification helpers for Game Studio and Design Studio.
 * Provides ffmpeg-free contact sheet composition (Chromium HTML canvas + pure-Node PNG fallback),
 * bounded multimodal tool-result formatting across all return channels (Codex local hint vs
 * non-Codex/Claude/Bridge/stdio-MCP/HTTP-MCP <=150KB inline image), and degraded-mode honesty.
 */
import { lstat, mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';
import type { Browser } from 'puppeteer-core';

export const VISUAL_CONTACT_SHEET_MAX_WIDTH = 1024;
export const VISUAL_CONTACT_SHEET_MAX_BYTES = 150 * 1024;
export const VISUAL_FIX_PASS_LIMIT = 2;
export const VISUAL_MAX_KEYFRAMES = 8;

export const OBJECTIVE_VISUAL_DEFECT_CHECKLIST = [
  {
    id: 'blank_canvas',
    check: 'Main canvas or viewport is blank, monochrome, unrendered, or stuck on a loading shell.',
  },
  {
    id: 'overlap_or_clipping',
    check: 'Interactive elements, sprites, cards, or panels overlap unintentionally or are clipped off-screen.',
  },
  {
    id: 'text_or_hud_overflow',
    check: 'HUD labels, scores, headings, or buttons overflow, collide, or truncate unreadable text.',
  },
  {
    id: 'broken_assets',
    check: 'Broken image placeholders, missing textures/sprites, or failed local visual assets appear.',
  },
  {
    id: 'missing_primary_controls',
    check: 'Primary start/play CTA, core controls, or essential interactive controls are missing or unreachable.',
  },
] as const;

export type ObjectiveVisualDefectId = typeof OBJECTIVE_VISUAL_DEFECT_CHECKLIST[number]['id'];

export const VISUAL_REVIEW_ACTIVE_POLICY =
  'Inspect the captured frames against the 5 objective defect checks. Fix objective hard defects only with at most 1-2 targeted visual fix passes; do not perform subjective aesthetic churn.';

export const DEGRADED_VISUAL_VERIFICATION_INSTRUCTION =
  'Visual verification is degraded because headless Chromium was unavailable or failed to launch. NEVER claim visual verification passed or that screenshots were visually inspected; report this degraded state and its concrete reason honestly.';

export type VisualVerificationState = 'verified' | 'unverified' | 'degraded';

export type VisualReviewGuidance = {
  status: 'ready' | 'keyframes_only' | 'degraded';
  contactSheetPath?: string;
  contactSheetLegend?: string;
  keyframes?: Array<{ label: string; path: string }>;
  checklist: typeof OBJECTIVE_VISUAL_DEFECT_CHECKLIST;
  maxFixPasses: number;
  policy: string;
  viewImageHint?: string;
  imageAttached?: boolean;
  imageMimeType?: string;
  imageBytes?: number;
  imageWidth?: number;
  imageHeight?: number;
  imageOmittedReason?: string;
  degradedReason?: string;
};

export type VisualVerifyMcpContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; mimeType: string; data: string };

export type VisualVerifyCodexContentItem =
  | { type: 'inputText'; text: string }
  | { type: 'inputImage'; imageUrl: string };

export type VisualVerifyToolResult = {
  structuredContent: Record<string, unknown>;
  mcpContent: VisualVerifyMcpContentBlock[];
  codexContentItems: VisualVerifyCodexContentItem[];
  visualReview: VisualReviewGuidance;
};

export type ContactSheetTileInput = {
  label: string;
  dataUri: string;
  badge?: string;
  failed?: boolean;
};

export type DecodedPngPixels = { width: number; height: number; rgba: Uint8Array };

export type ImageMeta = {
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  width: number;
  height: number;
  bytes: number;
};

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

/** Pure-Node PNG decoder (8-bit non-interlaced Gray/RGB/Palette/GrayA/RGBA). */
export function decodePngPixels(bytes: Buffer): DecodedPngPixels | null {
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = -1;
  let compression = 0;
  let filter = 0;
  let interlace = 0;
  let palette: Buffer | null = null;
  let transparency: Buffer | null = null;
  const idatChunks: Buffer[] = [];
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > bytes.length) return null;
    if (type === 'IHDR') {
      if (length < 13) return null;
      width = bytes.readUInt32BE(dataStart);
      height = bytes.readUInt32BE(dataStart + 4);
      bitDepth = bytes[dataStart + 8];
      colorType = bytes[dataStart + 9];
      compression = bytes[dataStart + 10];
      filter = bytes[dataStart + 11];
      interlace = bytes[dataStart + 12];
    } else if (type === 'PLTE') {
      palette = bytes.subarray(dataStart, dataEnd);
    } else if (type === 'tRNS') {
      transparency = bytes.subarray(dataStart, dataEnd);
    } else if (type === 'IDAT') {
      idatChunks.push(bytes.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }
  if (!width || !height || width * height > 16_000_000) return null;
  if (bitDepth !== 8 || compression !== 0 || filter !== 0 || interlace !== 0 || idatChunks.length === 0) return null;
  const bpp = colorType === 0 || colorType === 3 ? 1 : colorType === 4 ? 2 : colorType === 2 ? 3 : colorType === 6 ? 4 : 0;
  if (!bpp || (colorType === 3 && !palette)) return null;
  const stride = width * bpp;
  const expectedLength = height * (1 + stride);
  let raw: Buffer;
  try {
    raw = inflateSync(Buffer.concat(idatChunks), { maxOutputLength: expectedLength + 64 });
  } catch {
    return null;
  }
  if (raw.length < expectedLength) return null;
  const rgba = new Uint8Array(width * height * 4);
  const prevRow = new Uint8Array(stride);
  const curRow = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + stride);
    const filterType = raw[rowStart];
    if (filterType > 4) return null;
    for (let x = 0; x < stride; x++) {
      const rawByte = raw[rowStart + 1 + x];
      const a = x >= bpp ? curRow[x - bpp] : 0;
      const b = y > 0 ? prevRow[x] : 0;
      const c = y > 0 && x >= bpp ? prevRow[x - bpp] : 0;
      let val: number;
      if (filterType === 0) val = rawByte;
      else if (filterType === 1) val = (rawByte + a) & 0xff;
      else if (filterType === 2) val = (rawByte + b) & 0xff;
      else if (filterType === 3) val = (rawByte + ((a + b) >>> 1)) & 0xff;
      else {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        val = (rawByte + pr) & 0xff;
      }
      curRow[x] = val;
    }
    const outRow = y * width * 4;
    if (colorType === 6) {
      rgba.set(curRow, outRow);
    } else if (colorType === 2) {
      for (let x = 0; x < width; x++) {
        const s = x * 3;
        const d = outRow + x * 4;
        rgba[d] = curRow[s];
        rgba[d + 1] = curRow[s + 1];
        rgba[d + 2] = curRow[s + 2];
        rgba[d + 3] = 255;
      }
    } else if (colorType === 0) {
      for (let x = 0; x < width; x++) {
        const v = curRow[x];
        const d = outRow + x * 4;
        rgba[d] = v;
        rgba[d + 1] = v;
        rgba[d + 2] = v;
        rgba[d + 3] = 255;
      }
    } else if (colorType === 4) {
      for (let x = 0; x < width; x++) {
        const v = curRow[x * 2];
        const d = outRow + x * 4;
        rgba[d] = v;
        rgba[d + 1] = v;
        rgba[d + 2] = v;
        rgba[d + 3] = curRow[x * 2 + 1];
      }
    } else if (colorType === 3 && palette) {
      for (let x = 0; x < width; x++) {
        const idx = curRow[x];
        const pIdx = idx * 3;
        const d = outRow + x * 4;
        rgba[d] = pIdx + 2 < palette.length ? palette[pIdx] : 0;
        rgba[d + 1] = pIdx + 2 < palette.length ? palette[pIdx + 1] : 0;
        rgba[d + 2] = pIdx + 2 < palette.length ? palette[pIdx + 2] : 0;
        rgba[d + 3] = transparency && idx < transparency.length ? transparency[idx] : 255;
      }
    }
    prevRow.set(curRow);
  }
  return { width, height, rgba };
}

/** Pure-Node PNG encoder (RGB when opaque=true for compact contact sheets, otherwise RGBA). */
export function encodeRgbaPng(width: number, height: number, rgba: Uint8Array, opaque = true): Buffer {
  const bpp = opaque ? 3 : 4;
  const stride = width * bpp;
  const raw = Buffer.alloc(height * (1 + stride));
  for (let y = 0; y < height; y++) {
    const outRow = y * (1 + stride);
    raw[outRow] = 0; // Filter: None
    const srcRow = y * width * 4;
    if (opaque) {
      for (let x = 0; x < width; x++) {
        const s = srcRow + x * 4;
        const d = outRow + 1 + x * 3;
        raw[d] = rgba[s];
        raw[d + 1] = rgba[s + 1];
        raw[d + 2] = rgba[s + 2];
      }
    } else {
      raw.set(rgba.subarray(srcRow, srcRow + width * 4), outRow + 1);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = opaque ? 2 : 6; // color type: RGB or RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Pure-Node box-filter / bilinear RGBA resizer for downscaling screenshots without ffmpeg. */
export function resizeRgba(source: DecodedPngPixels, dstWidth: number, dstHeight: number): DecodedPngPixels {
  const w = Math.max(1, Math.round(dstWidth));
  const h = Math.max(1, Math.round(dstHeight));
  const out = new Uint8Array(w * h * 4);
  const scaleX = source.width / w;
  const scaleY = source.height / h;
  const src = source.rgba;
  const sw = source.width;
  const sh = source.height;

  for (let dy = 0; dy < h; dy++) {
    const sy0 = Math.floor(dy * scaleY);
    const sy1 = Math.min(sh - 1, Math.max(sy0, Math.floor((dy + 1) * scaleY) - 1));
    for (let dx = 0; dx < w; dx++) {
      const sx0 = Math.floor(dx * scaleX);
      const sx1 = Math.min(sw - 1, Math.max(sx0, Math.floor((dx + 1) * scaleX) - 1));
      let r = 0, g = 0, b = 0, a = 0, count = 0;
      // Sample up to 4x4 grid within large source boxes for fast, smooth anti-aliased downscaling.
      const stepY = Math.max(1, Math.floor((sy1 - sy0 + 1) / 4));
      const stepX = Math.max(1, Math.floor((sx1 - sx0 + 1) / 4));
      for (let sy = sy0; sy <= sy1; sy += stepY) {
        const row = sy * sw * 4;
        for (let sx = sx0; sx <= sx1; sx += stepX) {
          const idx = row + sx * 4;
          r += src[idx];
          g += src[idx + 1];
          b += src[idx + 2];
          a += src[idx + 3];
          count++;
        }
      }
      const d = (dy * w + dx) * 4;
      out[d] = Math.round(r / count);
      out[d + 1] = Math.round(g / count);
      out[d + 2] = Math.round(b / count);
      out[d + 3] = Math.round(a / count);
    }
  }
  return { width: w, height: h, rgba: out };
}

/** Inspect magic bytes and image dimensions for PNG, JPEG, or WebP without external binaries. */
export function readImageMeta(bytes: Buffer): ImageMeta | null {
  if (bytes.length >= 24 && bytes.subarray(0, 8).equals(PNG_SIGNATURE)) {
    const width = bytes.readUInt32BE(16);
    const height = bytes.readUInt32BE(20);
    if (width > 0 && height > 0) {
      return { mimeType: 'image/png', width, height, bytes: bytes.length };
    }
  }
  if (bytes.length >= 30 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') {
    const kind = bytes.toString('ascii', 12, 16);
    let width = 0;
    let height = 0;
    if (kind === 'VP8X') {
      width = 1 + bytes.readUIntLE(24, 3);
      height = 1 + bytes.readUIntLE(27, 3);
    } else if (kind === 'VP8 ' && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      width = bytes.readUInt16LE(26) & 0x3fff;
      height = bytes.readUInt16LE(28) & 0x3fff;
    } else if (kind === 'VP8L' && bytes[20] === 0x2f) {
      const bits = bytes.readUInt32LE(21);
      width = 1 + (bits & 0x3fff);
      height = 1 + ((bits >>> 14) & 0x3fff);
    }
    if (width > 0 && height > 0) {
      return { mimeType: 'image/webp', width, height, bytes: bytes.length };
    }
  }
  if (bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    for (let i = 2; i + 4 < bytes.length;) {
      if (bytes[i++] !== 0xff) continue;
      while (i < bytes.length && bytes[i] === 0xff) i++;
      if (i >= bytes.length) break;
      const marker = bytes[i++];
      if (marker === 0xd9 || marker === 0xda) break;
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (i + 2 > bytes.length) break;
      const length = bytes.readUInt16BE(i);
      if (length < 2 || i + length > bytes.length) break;
      if (
        (marker >= 0xc0 && marker <= 0xcf)
        && marker !== 0xc4
        && marker !== 0xc8
        && marker !== 0xcc
        && length >= 7
      ) {
        const height = bytes.readUInt16BE(i + 3);
        const width = bytes.readUInt16BE(i + 5);
        if (width > 0 && height > 0) {
          return { mimeType: 'image/jpeg', width, height, bytes: bytes.length };
        }
        break;
      }
      i += length;
    }
  }
  return null;
}

/** Downscale a PNG buffer in pure Node until width <= maxWidth and bytes <= maxBytes. */
export function downscalePngBufferToFit(
  pngBytes: Buffer,
  options: { maxWidth?: number; maxBytes?: number } = {},
): { buffer: Buffer; width: number; height: number } | null {
  const maxWidth = options.maxWidth ?? VISUAL_CONTACT_SHEET_MAX_WIDTH;
  const maxBytes = options.maxBytes ?? VISUAL_CONTACT_SHEET_MAX_BYTES;
  const decoded = decodePngPixels(pngBytes);
  if (!decoded) return null;

  const baseScale = decoded.width > maxWidth ? maxWidth / decoded.width : 1;
  const factors = [1, 0.78, 0.6, 0.45, 0.32];
  for (const factor of factors) {
    const scale = baseScale * factor;
    const targetW = Math.max(64, Math.min(maxWidth, Math.round(decoded.width * scale)));
    const targetH = Math.max(64, Math.round(decoded.height * (targetW / decoded.width)));
    const resized = targetW === decoded.width && targetH === decoded.height
      ? decoded
      : resizeRgba(decoded, targetW, targetH);
    const encoded = encodeRgbaPng(resized.width, resized.height, resized.rgba, true);
    if (encoded.length <= maxBytes && resized.width <= maxWidth) {
      return { buffer: encoded, width: resized.width, height: resized.height };
    }
  }
  return null;
}

function escapeHtmlText(raw: string): string {
  return raw.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));
}

export function computeBoundedContactSheetGeometry(
  tileCount: number,
  options: { portrait?: boolean; maxWidth?: number } = {},
): { cols: number; rows: number; tileWidth: number; tileHeight: number; pad: number; gap: number; headerHeight: number; width: number; height: number } {
  const maxWidth = Math.max(320, Math.min(VISUAL_CONTACT_SHEET_MAX_WIDTH, options.maxWidth ?? VISUAL_CONTACT_SHEET_MAX_WIDTH));
  const cols = tileCount <= 1 ? 1 : tileCount <= 4 ? 2 : 3;
  const rows = Math.max(1, Math.ceil(Math.max(1, tileCount) / cols));
  const pad = 12;
  const gap = 10;
  const headerHeight = 28;
  const maxTileWidth = Math.floor((maxWidth - pad * 2 - gap * (cols - 1)) / cols);
  let tileWidth: number;
  let tileHeight: number;
  if (options.portrait) {
    tileWidth = Math.min(maxTileWidth, cols === 1 ? 360 : cols === 2 ? 320 : 240);
    tileHeight = Math.round(tileWidth * 16 / 9);
  } else {
    tileWidth = Math.min(maxTileWidth, cols === 1 ? 960 : cols === 2 ? 495 : 326);
    tileHeight = Math.round(tileWidth * 9 / 16);
  }
  const width = pad * 2 + cols * tileWidth + (cols - 1) * gap;
  const height = pad * 2 + rows * (headerHeight + tileHeight) + (rows - 1) * gap;
  return { cols, rows, tileWidth, tileHeight, pad, gap, headerHeight, width, height };
}

/** Build isolated self-contained HTML for a labeled row-major contact sheet (<= 1024px wide). */
export function buildLabeledContactSheetHtml(
  tiles: ContactSheetTileInput[],
  cols: number,
  tileWidth: number,
  tileHeight: number,
  options: { pad?: number; gap?: number; headerHeight?: number } = {},
): { html: string; width: number; height: number } {
  const rows = Math.max(1, Math.ceil(tiles.length / cols));
  const pad = options.pad ?? 12;
  const gap = options.gap ?? 10;
  const headerHeight = options.headerHeight ?? 28;
  const cardHeight = headerHeight + tileHeight;
  const width = pad * 2 + cols * tileWidth + (cols - 1) * gap;
  const height = pad * 2 + rows * cardHeight + (rows - 1) * gap;
  const cards = tiles.map((tile, idx) => `
    <figure class="tile${tile.failed ? ' tile-fail' : ''}">
      <figcaption>
        <span class="label">[${idx + 1}] ${escapeHtmlText(tile.label)}</span>
        ${tile.badge ? `<span class="badge ${tile.failed ? 'bad' : 'ok'}">${escapeHtmlText(tile.badge)}</span>` : ''}
      </figcaption>
      <div class="frame"><img src="${tile.dataUri}" alt="" /></div>
    </figure>`).join('\n');
  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: ${width}px; height: ${height}px; overflow: hidden; background: #111318; color: #f3f4f6; font-family: system-ui, -apple-system, sans-serif; }
    .grid { display: grid; grid-template-columns: repeat(${cols}, ${tileWidth}px); gap: ${gap}px; padding: ${pad}px; }
    .tile { width: ${tileWidth}px; height: ${cardHeight}px; background: #181b24; border: 1px solid #2b3142; border-radius: 8px; overflow: hidden; display: flex; flex-direction: column; }
    .tile.tile-fail { border-color: #ef4444; }
    figcaption { height: ${headerHeight}px; padding: 0 9px; display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: 11px; background: #1f2430; border-bottom: 1px solid #2b3142; }
    .label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; color: #e5e7eb; }
    .badge { flex-shrink: 0; padding: 2px 6px; border-radius: 999px; font-size: 10px; font-weight: 600; }
    .badge.ok { background: rgba(16, 185, 129, 0.18); color: #6ee7b7; }
    .badge.bad { background: rgba(239, 68, 68, 0.2); color: #fca5a5; }
    .frame { width: ${tileWidth}px; height: ${tileHeight}px; display: grid; place-items: center; background: #0d1016; overflow: hidden; }
    .frame img { max-width: 100%; max-height: 100%; object-fit: contain; display: block; }
  </style>
</head>
<body>
  <main class="grid">${cards}</main>
</body>
</html>`;
  return { html, width, height };
}

export function formatContactSheetLegend(labels: readonly string[], cols: number): string {
  const rows = Math.max(1, Math.ceil(labels.length / cols));
  return `Grid ${cols}x${rows} (row-major): ` + labels.map((label, idx) => {
    const r = Math.floor(idx / cols) + 1;
    const c = (idx % cols) + 1;
    return `[${idx + 1}] r${r}c${c}=${label}`;
  }).join(', ');
}

async function writeFileAtomically(filePath: string, data: Buffer): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${randomUUID().slice(0, 8)}.tmp`;
  try {
    await writeFile(tmp, data);
    await rename(tmp, filePath);
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => {});
    throw error;
  }
}

/**
 * Render a bounded labeled contact sheet inside an isolated Chromium page (zero ffmpeg).
 * Guarantees width <= maxWidth (default 1024px) and for JPEG targets steps quality/scale to stay <= maxBytes (default 150KB).
 */
export async function renderContactSheetWithBrowser(
  browser: Browser,
  tiles: ContactSheetTileInput[],
  outputPath: string,
  options: {
    portrait?: boolean;
    maxWidth?: number;
    maxBytes?: number;
    alsoWriteJpegPath?: string;
    cols?: number;
    tileWidth?: number;
    tileHeight?: number;
  } = {},
): Promise<{
  path: string;
  jpegPath?: string;
  legend: string;
  grid: { cols: number; rows: number };
  width: number;
  height: number;
  bytes: number;
  mimeType: 'image/jpeg' | 'image/png';
} | null> {
  if (tiles.length === 0) return null;
  const maxWidth = Math.max(320, Math.min(VISUAL_CONTACT_SHEET_MAX_WIDTH, options.maxWidth ?? VISUAL_CONTACT_SHEET_MAX_WIDTH));
  const maxBytes = options.maxBytes ?? VISUAL_CONTACT_SHEET_MAX_BYTES;
  const wantPng = /\.png$/i.test(outputPath);

  const baseGeom = computeBoundedContactSheetGeometry(tiles.length, {
    portrait: options.portrait,
    maxWidth,
  });
  const cols = options.cols ?? baseGeom.cols;
  const rows = Math.max(1, Math.ceil(tiles.length / cols));
  const baseTileW = options.tileWidth ?? baseGeom.tileWidth;
  const baseTileH = options.tileHeight ?? baseGeom.tileHeight;

  const context = await browser.createBrowserContext();
  try {
    const captureCompressedJpeg = async (
      initialTileW: number,
      initialTileH: number,
    ): Promise<{ buffer: Buffer; width: number; height: number } | null> => {
      const scales = [1, 0.8, 0.65, 0.5];
      const qualities = [82, 70, 58, 46, 36];
      let smallest: { buffer: Buffer; width: number; height: number } | null = null;
      for (const scale of scales) {
        const tw = Math.max(120, Math.round(initialTileW * scale));
        const th = Math.max(90, Math.round(initialTileH * scale));
        const sheet = buildLabeledContactSheetHtml(tiles, cols, tw, th);
        if (sheet.width > maxWidth) continue;
        const page = await context.newPage();
        try {
          await page.setViewport({ width: sheet.width, height: sheet.height, deviceScaleFactor: 1 });
          await page.setRequestInterception(true);
          page.on('request', req => {
            const u = req.url();
            const okUrl = u === 'about:blank' || u.startsWith('data:image/');
            void (okUrl ? req.continue() : req.abort('blockedbyclient')).catch(() => {});
          });
          await page.setContent(sheet.html, { waitUntil: 'load' });
          for (const quality of qualities) {
            const raw = Buffer.from(await page.screenshot({ type: 'jpeg', quality }));
            if (!smallest || raw.length < smallest.buffer.length) {
              smallest = { buffer: raw, width: sheet.width, height: sheet.height };
            }
            if (raw.length <= maxBytes) {
              return { buffer: raw, width: sheet.width, height: sheet.height };
            }
          }
        } finally {
          await page.close().catch(() => {});
        }
      }
      return smallest && smallest.buffer.length <= maxBytes ? smallest : null;
    };

    const legend = formatContactSheetLegend(tiles.map(t => t.label), cols);

    if (wantPng) {
      const sheet = buildLabeledContactSheetHtml(tiles, cols, baseTileW, baseTileH);
      const page = await context.newPage();
      let pngBuf: Buffer;
      let jpegPath: string | undefined;
      try {
        await page.setViewport({ width: sheet.width, height: sheet.height, deviceScaleFactor: 1 });
        await page.setRequestInterception(true);
        page.on('request', req => {
          const u = req.url();
          const okUrl = u === 'about:blank' || u.startsWith('data:image/');
          void (okUrl ? req.continue() : req.abort('blockedbyclient')).catch(() => {});
        });
        await page.setContent(sheet.html, { waitUntil: 'load' });
        pngBuf = Buffer.from(await page.screenshot({ type: 'png' }));
        if (options.alsoWriteJpegPath) {
          let jpegBuf: Buffer | null = null;
          for (const quality of [82, 70, 58, 46, 36]) {
            const candidate = Buffer.from(await page.screenshot({ type: 'jpeg', quality }));
            if (candidate.length <= maxBytes) {
              jpegBuf = candidate;
              break;
            }
          }
          if (!jpegBuf) {
            const scaled = await captureCompressedJpeg(Math.round(baseTileW * 0.8), Math.round(baseTileH * 0.8));
            if (scaled) jpegBuf = scaled.buffer;
          }
          if (jpegBuf) {
            await writeFileAtomically(options.alsoWriteJpegPath, jpegBuf);
            jpegPath = options.alsoWriteJpegPath;
          }
        }
      } finally {
        await page.close().catch(() => {});
      }
      await writeFileAtomically(outputPath, pngBuf);
      return {
        path: outputPath,
        ...(jpegPath ? { jpegPath } : {}),
        legend,
        grid: { cols, rows },
        width: sheet.width,
        height: sheet.height,
        bytes: pngBuf.length,
        mimeType: 'image/png',
      };
    }

    const compressed = await captureCompressedJpeg(baseTileW, baseTileH);
    if (!compressed) return null;
    await writeFileAtomically(outputPath, compressed.buffer);
    return {
      path: outputPath,
      jpegPath: outputPath,
      legend,
      grid: { cols, rows },
      width: compressed.width,
      height: compressed.height,
      bytes: compressed.buffer.length,
      mimeType: 'image/jpeg',
    };
  } catch {
    return null;
  } finally {
    await context.close().catch(() => {});
  }
}

/**
 * Pure-Node ffmpeg-free contact sheet composer (zero external binaries, zero Chromium required).
 * Decodes PNG frames, scales them into a bounded <= 1024px grid, and encodes a compact RGB PNG.
 */
export async function composeNodePngContactSheet(
  shots: Array<{ label: string; path: string }>,
  outputPath: string,
  options: { portrait?: boolean; maxWidth?: number; maxBytes?: number } = {},
): Promise<{
  path: string;
  legend: string;
  grid: { cols: number; rows: number };
  width: number;
  height: number;
  bytes: number;
  mimeType: 'image/png';
} | null> {
  const boundedShots = shots.slice(0, VISUAL_MAX_KEYFRAMES);
  if (boundedShots.length < 2) return null;
  const decodedShots: Array<{ label: string; pixels: DecodedPngPixels }> = [];
  for (const shot of boundedShots) {
    const raw = await readFile(shot.path).catch(() => null);
    if (!raw) continue;
    const pixels = decodePngPixels(raw);
    if (!pixels) continue;
    decodedShots.push({ label: shot.label, pixels });
  }
  if (decodedShots.length < 2) return null;

  const maxWidth = Math.max(320, Math.min(VISUAL_CONTACT_SHEET_MAX_WIDTH, options.maxWidth ?? VISUAL_CONTACT_SHEET_MAX_WIDTH));
  const maxBytes = options.maxBytes ?? VISUAL_CONTACT_SHEET_MAX_BYTES;
  const cols = decodedShots.length <= 4 ? 2 : 3;
  const rows = Math.ceil(decodedShots.length / cols);
  const pad = 8;
  const gap = 8;
  const baseMaxTileW = Math.floor((maxWidth - pad * 2 - gap * (cols - 1)) / cols);
  const baseTileW = options.portrait
    ? Math.min(baseMaxTileW, cols === 2 ? 300 : 220)
    : Math.min(baseMaxTileW, cols === 2 ? 496 : 328);
  const baseTileH = options.portrait ? Math.round(baseTileW * 16 / 9) : Math.round(baseTileW * 9 / 16);

  const renderGridAtScale = (scale: number): { buffer: Buffer; width: number; height: number } => {
    const tw = Math.max(96, Math.round(baseTileW * scale));
    const th = Math.max(64, Math.round(baseTileH * scale));
    const width = pad * 2 + cols * tw + (cols - 1) * gap;
    const height = pad * 2 + rows * th + (rows - 1) * gap;
    const canvas = new Uint8Array(width * height * 4);
    // Fill background with dark #111318 matte.
    for (let i = 0; i < canvas.length; i += 4) {
      canvas[i] = 0x11;
      canvas[i + 1] = 0x13;
      canvas[i + 2] = 0x18;
      canvas[i + 3] = 0xff;
    }
    for (let idx = 0; idx < decodedShots.length; idx++) {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const cellX = pad + col * (tw + gap);
      const cellY = pad + row * (th + gap);
      // Fill cell frame with #1c1e24.
      for (let y = 0; y < th; y++) {
        const dstRow = (cellY + y) * width * 4 + cellX * 4;
        for (let x = 0; x < tw; x++) {
          const d = dstRow + x * 4;
          canvas[d] = 0x1c;
          canvas[d + 1] = 0x1e;
          canvas[d + 2] = 0x24;
          canvas[d + 3] = 0xff;
        }
      }
      const src = decodedShots[idx].pixels;
      const fitScale = Math.min(tw / src.width, th / src.height);
      const drawW = Math.max(1, Math.min(tw, Math.round(src.width * fitScale)));
      const drawH = Math.max(1, Math.min(th, Math.round(src.height * fitScale)));
      const resized = resizeRgba(src, drawW, drawH);
      const offsetX = cellX + Math.floor((tw - drawW) / 2);
      const offsetY = cellY + Math.floor((th - drawH) / 2);
      for (let y = 0; y < drawH; y++) {
        const dstOff = ((offsetY + y) * width + offsetX) * 4;
        const srcOff = y * drawW * 4;
        canvas.set(resized.rgba.subarray(srcOff, srcOff + drawW * 4), dstOff);
      }
    }
    return { buffer: encodeRgbaPng(width, height, canvas, true), width, height };
  };

  let chosen: { buffer: Buffer; width: number; height: number } | null = null;
  for (const scale of [1, 0.75, 0.55, 0.4, 0.3]) {
    const attempt = renderGridAtScale(scale);
    if (attempt.buffer.length <= maxBytes && attempt.width <= maxWidth) {
      chosen = attempt;
      break;
    }
  }
  if (!chosen) return null;

  // Ensure file extension matches PNG bytes when pure-Node fallback runs for a .jpg target path.
  const actualPath = /\.jpe?g$/i.test(outputPath)
    ? outputPath.replace(/\.jpe?g$/i, '.png')
    : outputPath;
  await writeFileAtomically(actualPath, chosen.buffer);
  return {
    path: actualPath,
    legend: formatContactSheetLegend(decodedShots.map(s => s.label), cols),
    grid: { cols, rows },
    width: chosen.width,
    height: chosen.height,
    bytes: chosen.buffer.length,
    mimeType: 'image/png',
  };
}

export function isChromiumDegradedError(error: unknown): boolean {
  if (!error) return false;
  const record = error as { code?: unknown; message?: unknown; visualVerification?: unknown };
  if (record.visualVerification === 'degraded') return true;
  const code = typeof record.code === 'string' ? record.code : '';
  if (code === 'GAME_BROWSER_UNAVAILABLE' || code === 'GAME_BROWSER_LAUNCH_FAILED') return true;
  const msg = error instanceof Error ? error.message : String(record.message ?? error);
  return /GAME_BROWSER_UNAVAILABLE|GAME_BROWSER_LAUNCH_FAILED|Headless(?: game)? browser failed to launch|Local Chrome, Chromium, or Microsoft Edge was not found|Chrome\/Chromium executable not found|Failed to launch the browser process|No usable sandbox|Could not verify active Chromium|unprivileged user namespaces/i.test(msg);
}

export function buildDegradedVisualReview(reason: string): VisualReviewGuidance {
  const cleanReason = reason.trim().slice(0, 400) || 'Headless Chromium was unavailable or failed to launch.';
  return {
    status: 'degraded',
    degradedReason: cleanReason,
    checklist: OBJECTIVE_VISUAL_DEFECT_CHECKLIST,
    maxFixPasses: 0,
    policy: DEGRADED_VISUAL_VERIFICATION_INSTRUCTION,
  };
}

export function normalizeVisualToolName(toolName: string): string {
  return toolName.replace(/^mcp_+(?:openmotion|opengame|opendesign)_+/, '');
}

/** Determine whether a tool invocation is a visual verification tool whose output carries visual review evidence. */
export function isVisualVerifyTool(toolName: string, args: unknown): boolean {
  const name = normalizeVisualToolName(toolName);
  if (
    name === 'openmotion_game_playtest'
    || name === 'motion_game_playtest'
    || name === 'openmotion_design_verify'
    || name === 'motion_design_verify'
  ) {
    return true;
  }
  if (name !== 'opendesign_verify') return false;
  const input = (args && typeof args === 'object' && !Array.isArray(args) ? args : {}) as Record<string, unknown>;
  const studio = typeof input.studio === 'string' ? input.studio : '';
  const verifier = typeof input.verifier === 'string' ? input.verifier : '';
  if (studio === 'game') return verifier === 'playtest';
  if (studio === 'design') {
    if (verifier === 'verify') return true;
    const params = (input.params && typeof input.params === 'object' && !Array.isArray(input.params)
      ? input.params
      : {}) as Record<string, unknown>;
    return input.viewports !== undefined
      || input.steps !== undefined
      || input.checkExportedPptx !== undefined
      || input.exportId !== undefined
      || params.viewports !== undefined
      || params.steps !== undefined
      || params.checkExportedPptx !== undefined
      || params.exportId !== undefined;
  }
  return false;
}

function extractVisualEvidence(raw: Record<string, unknown>): {
  contactSheetPath?: string;
  contactSheetPreviewPath?: string;
  contactSheetLegend?: string;
  keyframes: Array<{ label: string; path: string }>;
  degradedReason?: string;
} {
  const clients = Array.isArray(raw.clients) ? raw.clients : [];
  const firstClient = (clients[0] && typeof clients[0] === 'object' ? clients[0] : undefined) as Record<string, unknown> | undefined;
  const contactSheetPath = typeof raw.contactSheetPath === 'string' && raw.contactSheetPath.trim()
    ? raw.contactSheetPath.trim()
    : typeof firstClient?.contactSheetPath === 'string' && firstClient.contactSheetPath.trim()
      ? firstClient.contactSheetPath.trim()
      : undefined;
  const contactSheetPreviewPath = typeof raw.contactSheetPreviewPath === 'string' && raw.contactSheetPreviewPath.trim()
    ? raw.contactSheetPreviewPath.trim()
    : typeof firstClient?.contactSheetPreviewPath === 'string' && firstClient.contactSheetPreviewPath.trim()
      ? firstClient.contactSheetPreviewPath.trim()
      : undefined;
  const contactSheetLegend = typeof raw.contactSheetLegend === 'string' && raw.contactSheetLegend.trim()
    ? raw.contactSheetLegend.trim()
    : typeof firstClient?.contactSheetLegend === 'string' && firstClient.contactSheetLegend.trim()
      ? firstClient.contactSheetLegend.trim()
      : undefined;

  const rawShots = Array.isArray(raw.screenshots)
    ? raw.screenshots
    : Array.isArray(firstClient?.screenshots)
      ? firstClient.screenshots
      : [];
  const keyframes: Array<{ label: string; path: string }> = [];
  for (const item of rawShots) {
    if (keyframes.length >= VISUAL_MAX_KEYFRAMES) break;
    if (item && typeof item === 'object' && typeof (item as any).path === 'string' && (item as any).path.trim()) {
      keyframes.push({
        label: typeof (item as any).label === 'string' && (item as any).label.trim()
          ? (item as any).label.trim()
          : `frame-${keyframes.length + 1}`,
        path: (item as any).path.trim(),
      });
    }
  }
  if (keyframes.length === 0 && typeof firstClient?.screenshotPath === 'string' && firstClient.screenshotPath.trim()) {
    keyframes.push({ label: 'final', path: firstClient.screenshotPath.trim() });
  }

  const degradedReason = raw.visualVerification === 'degraded'
    ? (typeof raw.visualVerificationReason === 'string' && raw.visualVerificationReason.trim()
      ? raw.visualVerificationReason.trim()
      : 'Headless Chromium was unavailable or failed to launch.')
    : undefined;

  return { contactSheetPath, contactSheetPreviewPath, contactSheetLegend, keyframes, degradedReason };
}

async function isAllowedRegularFile(filePath: string, allowedRoots?: readonly string[]): Promise<boolean> {
  const info = await lstat(filePath).catch(() => null);
  if (!info || !info.isFile() || info.isSymbolicLink()) return false;
  if (!allowedRoots || allowedRoots.length === 0) return true;
  const resolvedFile = await realpath(filePath).catch(() => null);
  if (!resolvedFile) return false;
  for (const root of allowedRoots) {
    const resolvedRoot = await realpath(root).catch(() => null);
    if (!resolvedRoot) continue;
    if (resolvedFile === resolvedRoot || resolvedFile.startsWith(resolvedRoot + path.sep)) {
      return true;
    }
  }
  return false;
}

async function loadBoundedInlineImage(
  contactSheetPath: string | undefined,
  contactSheetPreviewPath: string | undefined,
  options: {
    maxWidth?: number;
    maxBytes?: number;
    allowedRoots?: readonly string[];
    fallbackKeyframePath?: string;
  } = {},
): Promise<
  | { ok: true; mimeType: 'image/jpeg' | 'image/webp' | 'image/png'; data: string; bytes: number; width: number; height: number }
  | { ok: false; reason: string }
> {
  const maxWidth = options.maxWidth ?? VISUAL_CONTACT_SHEET_MAX_WIDTH;
  const maxBytes = options.maxBytes ?? VISUAL_CONTACT_SHEET_MAX_BYTES;
  const candidates: string[] = [];
  if (contactSheetPreviewPath) candidates.push(contactSheetPreviewPath);
  if (contactSheetPath && /\.png$/i.test(contactSheetPath)) {
    const stem = contactSheetPath.slice(0, -4);
    candidates.push(`${stem}.jpg`, `${stem}.webp`);
  }
  if (contactSheetPath) {
    candidates.push(contactSheetPath);
  } else if (options.fallbackKeyframePath) {
    candidates.push(options.fallbackKeyframePath);
  }

  const uniqueCandidates = [...new Set(candidates)];
  if (uniqueCandidates.length === 0) {
    return { ok: false, reason: 'no_contact_sheet' };
  }

  let lastReason = 'contact_sheet_unreadable';
  for (const candidate of uniqueCandidates) {
    if (!(await isAllowedRegularFile(candidate, options.allowedRoots))) {
      continue;
    }
    const raw = await readFile(candidate).catch(() => null);
    if (!raw || raw.length === 0) continue;
    const meta = readImageMeta(raw);
    if (!meta) {
      lastReason = 'unsupported_image_format';
      continue;
    }
    if (meta.width <= maxWidth && meta.bytes <= maxBytes) {
      return {
        ok: true,
        mimeType: meta.mimeType,
        data: raw.toString('base64'),
        bytes: meta.bytes,
        width: meta.width,
        height: meta.height,
      };
    }
    if (meta.mimeType === 'image/png') {
      const shrunk = downscalePngBufferToFit(raw, { maxWidth, maxBytes });
      if (shrunk && shrunk.buffer.length <= maxBytes && shrunk.width <= maxWidth) {
        return {
          ok: true,
          mimeType: 'image/png',
          data: shrunk.buffer.toString('base64'),
          bytes: shrunk.buffer.length,
          width: shrunk.width,
          height: shrunk.height,
        };
      }
      lastReason = 'exceeds_size_budget';
      continue;
    }
    lastReason = meta.bytes > maxBytes ? 'exceeds_size_budget' : 'exceeds_dimension_budget';
  }
  return { ok: false, reason: lastReason };
}

/**
 * Format an `opendesign_verify` (game playtest or design verify) result into a prefix-immutable,
 * bounded visual verification payload with the 5-item objective defect checklist and fix-pass cap.
 *
 * - `mode: 'codex_hint'` (local direct Codex): compact JSON + `contactSheetPath` + `viewImageHint` + checklist (zero base64).
 * - `mode: 'inline_image'` (non-Codex / Claude MCP / Bridge / stdio MCP / HTTP MCP):
 *   JSON text + checklist + at most ONE bounded compressed image block (<= 1024px, <= 150KB).
 */
export async function buildVisualVerifyToolResult(
  rawValue: unknown,
  options: {
    mode: 'codex_hint' | 'inline_image';
    maxWidth?: number;
    maxBytes?: number;
    allowedRoots?: readonly string[];
  },
): Promise<VisualVerifyToolResult> {
  const base: Record<string, unknown> =
    rawValue && typeof rawValue === 'object' && !Array.isArray(rawValue)
      ? { ...(rawValue as Record<string, unknown>) }
      : { value: rawValue };

  const evidence = extractVisualEvidence(base);

  if (evidence.degradedReason) {
    const visualReview = buildDegradedVisualReview(evidence.degradedReason);
    const structuredContent: Record<string, unknown> = {
      ...base,
      visualVerification: 'degraded',
      visualVerificationReason: evidence.degradedReason,
      visualReview,
    };
    const text = JSON.stringify(structuredContent);
    return {
      structuredContent,
      mcpContent: [{ type: 'text', text }],
      codexContentItems: [{ type: 'inputText', text }],
      visualReview,
    };
  }

  const primaryInspectPath = evidence.contactSheetPath ?? evidence.keyframes[0]?.path;
  const baseReview: VisualReviewGuidance = {
    status: evidence.contactSheetPath ? 'ready' : 'keyframes_only',
    ...(evidence.contactSheetPath ? { contactSheetPath: evidence.contactSheetPath } : {}),
    ...(evidence.contactSheetLegend ? { contactSheetLegend: evidence.contactSheetLegend } : {}),
    ...(evidence.keyframes.length ? { keyframes: evidence.keyframes } : {}),
    checklist: OBJECTIVE_VISUAL_DEFECT_CHECKLIST,
    maxFixPasses: VISUAL_FIX_PASS_LIMIT,
    policy: VISUAL_REVIEW_ACTIVE_POLICY,
  };

  if (options.mode === 'codex_hint') {
    const viewImageHint = primaryInspectPath
      ? `Contact sheet materialized at ${primaryInspectPath}. Call view_image({ path: ${JSON.stringify(primaryInspectPath)} }) to inspect it against the 5 objective defect checks (blank_canvas, overlap_or_clipping, text_or_hud_overflow, broken_assets, missing_primary_controls). Fix objective hard defects only (max 1-2 targeted passes; no subjective aesthetic churn).`
      : undefined;
    const visualReview: VisualReviewGuidance = {
      ...baseReview,
      ...(viewImageHint ? { viewImageHint } : {}),
      imageAttached: false,
    };
    const structuredContent: Record<string, unknown> = {
      ...base,
      ...(evidence.contactSheetPath && base.contactSheetPath === undefined ? { contactSheetPath: evidence.contactSheetPath } : {}),
      ...(evidence.contactSheetLegend && base.contactSheetLegend === undefined ? { contactSheetLegend: evidence.contactSheetLegend } : {}),
      ...(viewImageHint ? { viewImageHint } : {}),
      visualReview,
    };
    const text = JSON.stringify(structuredContent);
    return {
      structuredContent,
      mcpContent: [{ type: 'text', text }],
      codexContentItems: [{ type: 'inputText', text }],
      visualReview,
    };
  }

  // Non-Codex / Claude MCP / Bridge / stdio MCP / HTTP MCP: attach at most ONE bounded compressed image block.
  const loaded = await loadBoundedInlineImage(
    evidence.contactSheetPath,
    evidence.contactSheetPreviewPath,
    {
      maxWidth: options.maxWidth,
      maxBytes: options.maxBytes,
      allowedRoots: options.allowedRoots,
      fallbackKeyframePath: evidence.keyframes[0]?.path,
    },
  );

  const omittedReason = !loaded.ok && 'reason' in loaded ? loaded.reason : 'contact_sheet_unreadable';
  const visualReview: VisualReviewGuidance = loaded.ok
    ? {
        ...baseReview,
        imageAttached: true,
        imageMimeType: loaded.mimeType,
        imageBytes: loaded.bytes,
        imageWidth: loaded.width,
        imageHeight: loaded.height,
      }
    : {
        ...baseReview,
        imageAttached: false,
        imageOmittedReason: omittedReason,
        ...(primaryInspectPath
          ? { viewImageHint: `Inspect visual output at ${primaryInspectPath} (inline preview omitted: ${omittedReason}).` }
          : {}),
      };

  // Never duplicate raw base64 image bytes into structuredContent (preserves compact persisted state).
  const structuredContent: Record<string, unknown> = {
    ...base,
    ...(evidence.contactSheetPath && base.contactSheetPath === undefined ? { contactSheetPath: evidence.contactSheetPath } : {}),
    ...(evidence.contactSheetLegend && base.contactSheetLegend === undefined ? { contactSheetLegend: evidence.contactSheetLegend } : {}),
    visualReview,
  };
  const text = JSON.stringify(structuredContent);
  const mcpContent: VisualVerifyMcpContentBlock[] = [{ type: 'text', text }];
  const codexContentItems: VisualVerifyCodexContentItem[] = [{ type: 'inputText', text }];

  if (loaded.ok) {
    mcpContent.push({
      type: 'image',
      mimeType: loaded.mimeType,
      data: loaded.data,
    });
    codexContentItems.push({
      type: 'inputImage',
      imageUrl: `data:${loaded.mimeType};base64,${loaded.data}`,
    });
  }

  return {
    structuredContent,
    mcpContent,
    codexContentItems,
    visualReview,
  };
}

export type BridgeToolContentItem = {
  type?: string;
  text?: string;
  imageUrl?: string;
  audioUrl?: string;
  mimeType?: string;
  data?: string;
};

export type McpContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; mimeType: string; data: string }
  | { type: 'audio'; mimeType: string; data: string };

const DATA_URI_RE = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i;

/**
 * Convert bridge tool-call `contentItems` into standard MCP `content` blocks while enforcing
 * bounded inline image delivery (at most one image block if `maxImages` is provided).
 */
export function toMcpContentBlocks(
  response: {
    error?: string;
    contentItems?: BridgeToolContentItem[];
    structuredContent?: unknown;
  },
  options: { maxImages?: number } = {},
): McpContentBlock[] {
  if (response.error) {
    return [{ type: 'text', text: response.error }];
  }
  const items = Array.isArray(response.contentItems) ? response.contentItems : [];
  if (items.length === 0) {
    return [{ type: 'text', text: JSON.stringify(response.structuredContent ?? {}) }];
  }
  const maxImages = options.maxImages ?? Infinity;
  let imageCount = 0;
  const blocks: McpContentBlock[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    if (item.type === 'image' || item.type === 'inputImage') {
      if (imageCount >= maxImages) continue;
      if (typeof item.mimeType === 'string' && typeof item.data === 'string' && item.data.length > 0) {
        blocks.push({ type: 'image', mimeType: item.mimeType, data: item.data });
        imageCount++;
        continue;
      }
      if (typeof item.imageUrl === 'string') {
        const match = DATA_URI_RE.exec(item.imageUrl.trim());
        if (match) {
          blocks.push({ type: 'image', mimeType: match[1].toLowerCase(), data: match[2].replace(/\s+/g, '') });
          imageCount++;
          continue;
        }
      }
      continue;
    }
    if (item.type === 'audio' || item.type === 'inputAudio') {
      if (typeof item.mimeType === 'string' && typeof item.data === 'string' && item.data.length > 0) {
        blocks.push({ type: 'audio', mimeType: item.mimeType, data: item.data });
        continue;
      }
      if (typeof item.audioUrl === 'string') {
        const match = DATA_URI_RE.exec(item.audioUrl.trim());
        if (match) {
          blocks.push({ type: 'audio', mimeType: match[1].toLowerCase(), data: match[2].replace(/\s+/g, '') });
          continue;
        }
      }
      continue;
    }
    if (typeof item.text === 'string') {
      blocks.push({ type: 'text', text: item.text });
    }
  }
  if (blocks.length === 0) {
    blocks.push({ type: 'text', text: JSON.stringify(response.structuredContent ?? {}) });
  }
  return blocks;
}

/** Extract structured degraded visual verification fields from any caught Error. */
export function extractDegradedVisualErrorFields(error: unknown): {
  visualVerification: 'degraded';
  visualVerificationReason: string;
  visualReview: VisualReviewGuidance;
} | null {
  if (!error || typeof error !== 'object') return null;
  const record = error as {
    visualVerification?: unknown;
    visualVerificationReason?: unknown;
    visualReview?: unknown;
    message?: unknown;
  };
  if (record.visualVerification !== 'degraded') return null;
  const reason = typeof record.visualVerificationReason === 'string' && record.visualVerificationReason.trim()
    ? record.visualVerificationReason.trim()
    : (error instanceof Error ? error.message : String(record.message ?? 'Headless Chromium was unavailable or failed to launch.')).slice(0, 400);
  const visualReview = record.visualReview && typeof record.visualReview === 'object'
    ? (record.visualReview as VisualReviewGuidance)
    : buildDegradedVisualReview(reason);
  return {
    visualVerification: 'degraded',
    visualVerificationReason: reason,
    visualReview,
  };
}
