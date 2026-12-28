/**
 * TODO(OPEND-5839): Interim client-side fallback for `/create/remove-background` until AMR
 * `/api/v1/media/images/edits` accepts and forwards `background: "transparent"` to Link and
 * publishes `background` in the live model catalog schema.
 *
 * Removal criteria:
 * 1. AMR `baseImageGenerationSchema` / `imageEditsSchema` accepts `background` and forwards it
 *    in `ImageTaskWorker` parameters.
 * 2. Live `/api/v1/public/media/catalog` publishes `background` for GPT Image 2.6 models.
 * 3. Delete this file, its 1-line call in `gateway/service.ts`, and `tests/transparent-background-fallback.cases.ts` (plus its import in `tests/generation-options.test.ts`).
 *
 * Self-disabling behavior:
 * - Returns original bytes untouched whenever the output PNG already contains transparent pixels.
 * - Only operates on OpenDesign (`account` / `opendesign`) image jobs requesting transparent background.
 * - Only triggers when the outer perimeter is a uniform solid backdrop; never modifies complex scenes
 *   and never throws (falls back safely to original bytes on any error).
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';
import { execute } from '../hyperframes.ts';
import { verificationBinaries } from '../scripts/verify-export.ts';
import type { GenerationJob } from '../shared/gateway.ts';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_FALLBACK_PIXELS = 16_777_216; // 4096x4096 safety ceiling
const BORDER_MATCH_TOL = 22;
const HARD_TOL = 24;
const STEP_TOL = 18;
const SOFT_TOL = 64;
const MIN_BORDER_UNIFORM_RATIO = 0.65;
const MIN_MATCHING_CORNERS = 2;
const MIN_REMOVED_RATIO = 0.01;
const MAX_REMOVED_RATIO = 0.98;

type DecodedRgba = { width: number; height: number; rgba: Uint8Array; hasAlphaChannel: boolean; hasTrns: boolean };

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Buffer {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, 4, 'ascii');
  chunk.set(data, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + data.length)), 8 + data.length);
  return chunk;
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

/** Decode standard 8-bit non-interlaced RGB/RGBA PNGs without external dependencies. */
export function decodeStandardPng(buf: Buffer): DecodedRgba | undefined {
  if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) return undefined;
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = -1;
  let compression = -1;
  let filter = -1;
  let interlace = -1;
  let hasTrns = false;
  const idatChunks: Buffer[] = [];

  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buf.length) return undefined;
    const data = buf.subarray(dataStart, dataEnd);
    if (type === 'IHDR') {
      if (length !== 13) return undefined;
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      compression = data[10];
      filter = data[11];
      interlace = data[12];
    } else if (type === 'tRNS') {
      hasTrns = true;
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }

  if (
    width <= 0 || height <= 0 || width * height > MAX_FALLBACK_PIXELS
    || bitDepth !== 8 || (colorType !== 2 && colorType !== 6)
    || compression !== 0 || filter !== 0 || interlace !== 0
    || !idatChunks.length
  ) {
    return undefined;
  }

  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const inflated = inflateSync(Buffer.concat(idatChunks));
  if (inflated.length < height * (stride + 1)) return undefined;

  const recon = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const filterType = inflated[y * (stride + 1)];
    const rowIn = y * (stride + 1) + 1;
    const rowOut = y * stride;
    for (let x = 0; x < stride; x++) {
      const raw = inflated[rowIn + x];
      const left = x >= bpp ? recon[rowOut + x - bpp] : 0;
      const up = y > 0 ? recon[rowOut - stride + x] : 0;
      const upLeft = y > 0 && x >= bpp ? recon[rowOut - stride + x - bpp] : 0;
      let val: number;
      if (filterType === 0) val = raw;
      else if (filterType === 1) val = (raw + left) & 0xff;
      else if (filterType === 2) val = (raw + up) & 0xff;
      else if (filterType === 3) val = (raw + ((left + up) >>> 1)) & 0xff;
      else if (filterType === 4) val = (raw + paethPredictor(left, up, upLeft)) & 0xff;
      else return undefined;
      recon[rowOut + x] = val;
    }
  }

  if (colorType === 6) {
    return { width, height, rgba: recon, hasAlphaChannel: true, hasTrns };
  }
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0, j = 0; i < recon.length; i += 3, j += 4) {
    rgba[j] = recon[i];
    rgba[j + 1] = recon[i + 1];
    rgba[j + 2] = recon[i + 2];
    rgba[j + 3] = 255;
  }
  return { width, height, rgba, hasAlphaChannel: false, hasTrns };
}

/** Encode an 8-bit RGBA buffer into a standard PNG using Sub scanline filtering. */
export function encodeRgbaPng(width: number, height: number, rgba: Uint8Array): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const filtered = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    const outRow = y * (stride + 1);
    const inRow = y * stride;
    filtered[outRow] = 1; // Sub filter
    for (let x = 0; x < stride; x++) {
      const cur = rgba[inRow + x];
      const left = x >= 4 ? rgba[inRow + x - 4] : 0;
      filtered[outRow + 1 + x] = (cur - left) & 0xff;
    }
  }

  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(filtered, { level: 6 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function rgbDist(r1: number, g1: number, b1: number, r2: number, g2: number, b2: number): number {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

function medianChannel(values: number[]): number {
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[sorted.length >>> 1];
}

function hasNativeTransparency(decoded: DecodedRgba): boolean {
  if (decoded.hasTrns) return true;
  if (!decoded.hasAlphaChannel) return false;
  const { width, height, rgba } = decoded;
  const totalPixels = width * height;
  let transparentPixels = 0;
  for (let i = 3; i < rgba.length; i += 4) {
    if (rgba[i] < 250) transparentPixels++;
  }
  if (transparentPixels >= Math.max(1, Math.floor(totalPixels * 0.002))) return true;

  // Also check perimeter pixels in case only a slim transparent margin exists.
  let borderCount = 0;
  let borderTransparent = 0;
  const checkBorder = (x: number, y: number) => {
    borderCount++;
    if (rgba[(y * width + x) * 4 + 3] < 250) borderTransparent++;
  };
  for (let x = 0; x < width; x++) {
    checkBorder(x, 0);
    if (height > 1) checkBorder(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    checkBorder(0, y);
    if (width > 1) checkBorder(width - 1, y);
  }
  return borderCount > 0 && borderTransparent / borderCount >= 0.05;
}

/**
 * Remove a uniform solid outer backdrop from an opaque RGBA buffer using 4-connected border
 * flood-fill plus 1px anti-aliased fringe decontamination. Returns `true` when modified.
 */
function stripUniformSolidBackdrop(width: number, height: number, rgba: Uint8Array): boolean {
  if (width < 4 || height < 4) return false;

  const borderR: number[] = [];
  const borderG: number[] = [];
  const borderB: number[] = [];
  const borderIndices: number[] = [];
  const pushBorder = (x: number, y: number) => {
    const idx = y * width + x;
    const off = idx * 4;
    borderIndices.push(idx);
    borderR.push(rgba[off]);
    borderG.push(rgba[off + 1]);
    borderB.push(rgba[off + 2]);
  };
  for (let x = 0; x < width; x++) {
    pushBorder(x, 0);
    pushBorder(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    pushBorder(0, y);
    pushBorder(width - 1, y);
  }

  const bgR = medianChannel(borderR);
  const bgG = medianChannel(borderG);
  const bgB = medianChannel(borderB);

  const corners = [
    0,
    width - 1,
    (height - 1) * width,
    height * width - 1,
  ];
  let matchingCorners = 0;
  for (const idx of corners) {
    const off = idx * 4;
    if (rgbDist(rgba[off], rgba[off + 1], rgba[off + 2], bgR, bgG, bgB) <= BORDER_MATCH_TOL) {
      matchingCorners++;
    }
  }
  if (matchingCorners < MIN_MATCHING_CORNERS) return false;

  let matchingBorder = 0;
  for (let i = 0; i < borderIndices.length; i++) {
    if (rgbDist(borderR[i], borderG[i], borderB[i], bgR, bgG, bgB) <= BORDER_MATCH_TOL) {
      matchingBorder++;
    }
  }
  if (matchingBorder / borderIndices.length < MIN_BORDER_UNIFORM_RATIO) return false;

  const totalPixels = width * height;
  const visited = new Uint8Array(totalPixels);
  const queue = new Int32Array(totalPixels);
  let head = 0;
  let tail = 0;

  for (const idx of borderIndices) {
    if (visited[idx]) continue;
    const off = idx * 4;
    if (rgbDist(rgba[off], rgba[off + 1], rgba[off + 2], bgR, bgG, bgB) <= HARD_TOL) {
      visited[idx] = 1;
      queue[tail++] = idx;
    }
  }

  while (head < tail) {
    const idx = queue[head++];
    const off = idx * 4;
    const cr = rgba[off];
    const cg = rgba[off + 1];
    const cb = rgba[off + 2];
    const x = idx % width;
    const y = (idx - x) / width;

    const visitNeighbor = (nIdx: number) => {
      if (visited[nIdx]) return;
      const nOff = nIdx * 4;
      const nr = rgba[nOff];
      const ng = rgba[nOff + 1];
      const nb = rgba[nOff + 2];
      if (
        rgbDist(nr, ng, nb, bgR, bgG, bgB) <= HARD_TOL
        && rgbDist(nr, ng, nb, cr, cg, cb) <= STEP_TOL
      ) {
        visited[nIdx] = 1;
        queue[tail++] = nIdx;
      }
    };

    if (x > 0) visitNeighbor(idx - 1);
    if (x + 1 < width) visitNeighbor(idx + 1);
    if (y > 0) visitNeighbor(idx - width);
    if (y + 1 < height) visitNeighbor(idx + width);
  }

  const removedRatio = tail / totalPixels;
  if (removedRatio < MIN_REMOVED_RATIO || removedRatio > MAX_REMOVED_RATIO) return false;

  for (let i = 0; i < tail; i++) {
    const off = queue[i] * 4;
    rgba[off] = 0;
    rgba[off + 1] = 0;
    rgba[off + 2] = 0;
    rgba[off + 3] = 0;
  }

  // 1px soft anti-aliased fringe pass with backdrop color decontamination to prevent halos.
  const fringed = new Uint8Array(totalPixels);
  for (let i = 0; i < tail; i++) {
    const idx = queue[i];
    const x = idx % width;
    const y = (idx - x) / width;
    const soften = (nIdx: number) => {
      if (visited[nIdx] || fringed[nIdx]) return;
      fringed[nIdx] = 1;
      const nOff = nIdx * 4;
      const nr = rgba[nOff];
      const ng = rgba[nOff + 1];
      const nb = rgba[nOff + 2];
      const d = rgbDist(nr, ng, nb, bgR, bgG, bgB);
      if (d <= HARD_TOL || d > SOFT_TOL) return;
      const alpha = Math.max(0, Math.min(1, (d - HARD_TOL) / (SOFT_TOL - HARD_TOL)));
      rgba[nOff + 3] = Math.round(alpha * 255);
      if (alpha > 0.05) {
        rgba[nOff] = Math.max(0, Math.min(255, Math.round((nr - bgR * (1 - alpha)) / alpha)));
        rgba[nOff + 1] = Math.max(0, Math.min(255, Math.round((ng - bgG * (1 - alpha)) / alpha)));
        rgba[nOff + 2] = Math.max(0, Math.min(255, Math.round((nb - bgB * (1 - alpha)) / alpha)));
      }
    };
    if (x > 0) soften(idx - 1);
    if (x + 1 < width) soften(idx + 1);
    if (y > 0) soften(idx - width);
    if (y + 1 < height) soften(idx + width);
  }

  return true;
}

async function transcodeToPngWithFfmpeg(bytes: Buffer): Promise<Buffer | undefined> {
  const { ffmpeg } = verificationBinaries();
  if (!ffmpeg) return undefined;
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'om-alpha-fallback-'));
  try {
    const inputPath = path.join(tempDir, 'input.img');
    const outputPath = path.join(tempDir, 'output.png');
    await writeFile(inputPath, bytes, { mode: 0o600 });
    const result = await execute(
      ffmpeg,
      ['-v', 'error', '-nostdin', '-y', '-i', inputPath, '-frames:v', '1', '-pix_fmt', 'rgba', outputPath],
      tempDir,
      15_000,
    );
    if (result.code !== 0) return undefined;
    return await readFile(outputPath);
  } catch {
    return undefined;
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

export function shouldAttemptTransparentBackgroundFallback(
  job: Pick<GenerationJob, 'modality' | 'capabilityId' | 'parameters' | 'model'>,
): boolean {
  if (job.modality !== 'image') return false;
  if (job.model.provider !== 'account' && job.model.provider !== 'opendesign') return false;
  return job.parameters?.background === 'transparent' || job.capabilityId === 'remove-background';
}

/**
 * TODO(OPEND-5839): Ensure OpenDesign remove-background outputs produce real alpha PNGs when AMR
 * strips `background: "transparent"` and the model falls back to an opaque solid backdrop.
 * Automatically no-ops when the returned image already contains transparent pixels or has no
 * uniform outer backdrop. Never throws.
 */
export async function ensureTransparentBackgroundFallback(
  job: Pick<GenerationJob, 'modality' | 'capabilityId' | 'parameters' | 'model'>,
  rawBytes: Buffer,
): Promise<Buffer> {
  if (!shouldAttemptTransparentBackgroundFallback(job)) return rawBytes;
  try {
    let decoded = decodeStandardPng(rawBytes);
    if (!decoded) {
      const transcoded = await transcodeToPngWithFfmpeg(rawBytes);
      if (!transcoded) return rawBytes;
      decoded = decodeStandardPng(transcoded);
      if (!decoded) return rawBytes;
    }
    if (hasNativeTransparency(decoded)) return rawBytes;
    const modified = stripUniformSolidBackdrop(decoded.width, decoded.height, decoded.rgba);
    if (!modified) return rawBytes;
    return encodeRgbaPng(decoded.width, decoded.height, decoded.rgba);
  } catch {
    return rawBytes;
  }
}
