import { open, readFile } from 'node:fs/promises';
import type { AssetRef } from '../../../../packages/opentv-shared/types.ts';

export interface ImageDimensions {
  width: number;
  height: number;
}

const MAX_DIMENSION = 65536;
const INITIAL_HEADER_READ_BYTES = 65536;
const MAX_FALLBACK_READ_BYTES = 20 * 1024 * 1024;

function isValidDimensions(width: number, height: number): boolean {
  return (
    Number.isSafeInteger(width) &&
    Number.isSafeInteger(height) &&
    width > 0 &&
    height > 0 &&
    width <= MAX_DIMENSION &&
    height <= MAX_DIMENSION
  );
}

function validPair(width: number, height: number): ImageDimensions | undefined {
  return isValidDimensions(width, height) ? { width, height } : undefined;
}

function parseExifOrientation(segment: Uint8Array): number | undefined {
  // Expected: "Exif\0\0" + TIFF header ("II" or "MM", 42, IFD0 offset)
  if (segment.length < 14) return undefined;
  if (
    segment[0] !== 0x45 ||
    segment[1] !== 0x78 ||
    segment[2] !== 0x69 ||
    segment[3] !== 0x66 ||
    segment[4] !== 0x00 ||
    segment[5] !== 0x00
  ) {
    return undefined;
  }
  const tiffStart = 6;
  const littleEndian = segment[tiffStart] === 0x49 && segment[tiffStart + 1] === 0x49;
  const bigEndian = segment[tiffStart] === 0x4d && segment[tiffStart + 1] === 0x4d;
  if (!littleEndian && !bigEndian) return undefined;

  const view = new DataView(segment.buffer, segment.byteOffset + tiffStart, segment.byteLength - tiffStart);
  if (view.byteLength < 8) return undefined;
  if (view.getUint16(2, littleEndian) !== 42) return undefined;

  const ifdOffset = view.getUint32(4, littleEndian);
  if (ifdOffset + 2 > view.byteLength) return undefined;
  const entryCount = view.getUint16(ifdOffset, littleEndian);
  for (let i = 0; i < entryCount; i += 1) {
    const entryPos = ifdOffset + 2 + i * 12;
    if (entryPos + 12 > view.byteLength) break;
    const tag = view.getUint16(entryPos, littleEndian);
    if (tag === 0x0112) {
      const type = view.getUint16(entryPos + 2, littleEndian);
      const count = view.getUint32(entryPos + 4, littleEndian);
      if (type === 3 && count === 1) {
        return view.getUint16(entryPos + 8, littleEndian);
      }
      return undefined;
    }
  }
  return undefined;
}

function probePng(buf: Uint8Array, view: DataView): ImageDimensions | undefined {
  if (buf.length < 24) return undefined;
  if (
    buf[0] !== 0x89 ||
    buf[1] !== 0x50 ||
    buf[2] !== 0x4e ||
    buf[3] !== 0x47 ||
    buf[4] !== 0x0d ||
    buf[5] !== 0x0a ||
    buf[6] !== 0x1a ||
    buf[7] !== 0x0a
  ) {
    return undefined;
  }
  if (buf[12] !== 0x49 || buf[13] !== 0x48 || buf[14] !== 0x44 || buf[15] !== 0x52) {
    return undefined;
  }
  return validPair(view.getUint32(16, false), view.getUint32(20, false));
}

function probeGif(buf: Uint8Array, view: DataView): ImageDimensions | undefined {
  if (buf.length < 10) return undefined;
  if (
    buf[0] !== 0x47 ||
    buf[1] !== 0x49 ||
    buf[2] !== 0x46 ||
    buf[3] !== 0x38 ||
    (buf[4] !== 0x37 && buf[4] !== 0x39) ||
    buf[5] !== 0x61
  ) {
    return undefined;
  }
  return validPair(view.getUint16(6, true), view.getUint16(8, true));
}

function probeWebp(buf: Uint8Array, view: DataView): ImageDimensions | undefined {
  if (buf.length < 25) return undefined;
  if (
    buf[0] !== 0x52 ||
    buf[1] !== 0x49 ||
    buf[2] !== 0x46 ||
    buf[3] !== 0x46 ||
    buf[8] !== 0x57 ||
    buf[9] !== 0x45 ||
    buf[10] !== 0x42 ||
    buf[11] !== 0x50
  ) {
    return undefined;
  }
  const c0 = buf[12];
  const c1 = buf[13];
  const c2 = buf[14];
  const c3 = buf[15];
  // VP8 lossy chunk
  if (c0 === 0x56 && c1 === 0x50 && c2 === 0x38 && c3 === 0x20) {
    if (buf.length < 30) return undefined;
    if (buf[23] !== 0x9d || buf[24] !== 0x01 || buf[25] !== 0x2a) return undefined;
    return validPair(view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff);
  }
  // VP8L lossless chunk
  if (c0 === 0x56 && c1 === 0x50 && c2 === 0x38 && c3 === 0x4c) {
    if (buf.length < 25 || buf[20] !== 0x2f) return undefined;
    const bits = view.getUint32(21, true);
    return validPair((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
  }
  // VP8X extended chunk
  if (c0 === 0x56 && c1 === 0x50 && c2 === 0x38 && c3 === 0x58) {
    if (buf.length < 30) return undefined;
    const width = 1 + (buf[24]! | (buf[25]! << 8) | (buf[26]! << 16));
    const height = 1 + (buf[27]! | (buf[28]! << 8) | (buf[29]! << 16));
    return validPair(width, height);
  }
  return undefined;
}

function probeBmp(buf: Uint8Array, view: DataView): ImageDimensions | undefined {
  if (buf.length < 26 || buf[0] !== 0x42 || buf[1] !== 0x4d) return undefined;
  const dibSize = view.getUint32(14, true);
  if (dibSize === 12) {
    return validPair(view.getUint16(18, true), view.getUint16(20, true));
  }
  if (dibSize >= 40) {
    return validPair(Math.abs(view.getInt32(18, true)), Math.abs(view.getInt32(22, true)));
  }
  return undefined;
}

function probeJpeg(buf: Uint8Array, view: DataView): ImageDimensions | undefined {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return undefined;
  let offset = 2;
  let exifOrientation: number | undefined;

  while (offset < buf.length) {
    if (buf[offset] !== 0xff) break;
    while (offset < buf.length && buf[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= buf.length) break;
    const marker = buf[offset]!;
    offset += 1;

    // EOI or SOS (scan data starts; SOF always precedes SOS)
    if (marker === 0xd9 || marker === 0xda) break;
    // Standalone markers without length
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      continue;
    }

    if (offset + 2 > buf.length) break;
    const segLen = view.getUint16(offset, false);
    if (segLen < 2 || offset + segLen > buf.length) break;

    if (marker === 0xe1 && exifOrientation === undefined && segLen > 2) {
      exifOrientation = parseExifOrientation(buf.subarray(offset + 2, offset + segLen));
    }

    const isSof =
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc;
    if (isSof) {
      if (segLen < 7 || offset + 7 > buf.length) break;
      const codedHeight = view.getUint16(offset + 3, false);
      const codedWidth = view.getUint16(offset + 5, false);
      const swapsAxes = exifOrientation !== undefined && exifOrientation >= 5 && exifOrientation <= 8;
      return swapsAxes
        ? validPair(codedHeight, codedWidth)
        : validPair(codedWidth, codedHeight);
    }

    offset += segLen;
  }
  return undefined;
}

export function probeImageBufferDimensions(buffer: Uint8Array | Buffer): ImageDimensions | undefined {
  if (!buffer || buffer.byteLength < 4) return undefined;
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return (
    probePng(bytes, view) ??
    probeJpeg(bytes, view) ??
    probeWebp(bytes, view) ??
    probeGif(bytes, view) ??
    probeBmp(bytes, view)
  );
}

export async function probeImageFileDimensions(filePath: string): Promise<ImageDimensions | undefined> {
  let handle;
  try {
    handle = await open(filePath, 'r');
    const info = await handle.stat();
    if (!info.isFile() || info.size < 4) return undefined;

    const firstSize = Math.min(info.size, INITIAL_HEADER_READ_BYTES);
    const firstBuf = Buffer.allocUnsafe(firstSize);
    let totalRead = 0;
    while (totalRead < firstSize) {
      const { bytesRead } = await handle.read(firstBuf, totalRead, firstSize - totalRead, totalRead);
      if (bytesRead <= 0) break;
      totalRead += bytesRead;
    }
    const slice = firstBuf.subarray(0, totalRead);
    const initial = probeImageBufferDimensions(slice);
    if (initial) return initial;

    // Large JPEG files can carry >64KB ICC/XMP/EXIF APP markers before SOF.
    const isJpeg = totalRead >= 2 && slice[0] === 0xff && slice[1] === 0xd8;
    if (isJpeg && info.size > totalRead && info.size <= MAX_FALLBACK_READ_BYTES) {
      await handle.close().catch(() => undefined);
      handle = undefined;
      const fullBuf = await readFile(filePath);
      return probeImageBufferDimensions(fullBuf);
    }
    return undefined;
  } catch {
    // fail-open: unreadable or invalid image falls back to browser natural dimensions
    return undefined;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

export interface AssetDimensionResolverDeps {
  resolveAssetAbsolutePath: (projectId: string, relativePath: string) => Promise<string>;
  probeVideoDimensions?: (absPath: string) => Promise<ImageDimensions | undefined>;
}

export async function enrichAssetRefsWithDimensions(
  deps: AssetDimensionResolverDeps,
  projectId: string,
  assets: AssetRef[] | undefined,
): Promise<{ assets: AssetRef[] | undefined; changed: boolean }> {
  if (!assets || assets.length === 0) {
    return { assets, changed: false };
  }
  let changed = false;
  const next: AssetRef[] = [];
  for (const ref of assets) {
    const hasDims =
      typeof ref.width === 'number' &&
      Number.isFinite(ref.width) &&
      ref.width > 0 &&
      typeof ref.height === 'number' &&
      Number.isFinite(ref.height) &&
      ref.height > 0;
    if (hasDims || !ref.relativePath || (ref.kind !== 'image' && ref.kind !== 'video')) {
      next.push(ref);
      continue;
    }
    let probed: ImageDimensions | undefined;
    try {
      const ownerProjectId = ref.sourceProjectId || projectId;
      const absPath = await deps.resolveAssetAbsolutePath(ownerProjectId, ref.relativePath);
      if (ref.kind === 'image') {
        probed = await probeImageFileDimensions(absPath);
      } else if (ref.kind === 'video' && deps.probeVideoDimensions) {
        probed = await deps.probeVideoDimensions(absPath);
      }
    } catch {
      // fail-open: missing or inaccessible legacy asset leaves dimensions unset for client fallback
      probed = undefined;
    }
    if (probed && isValidDimensions(probed.width, probed.height)) {
      changed = true;
      next.push({ ...ref, width: probed.width, height: probed.height });
    } else {
      next.push(ref);
    }
  }
  return { assets: changed ? next : assets, changed };
}
