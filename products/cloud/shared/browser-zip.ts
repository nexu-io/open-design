const CRC32_NIBBLES = new Uint32Array([
  0x00000000, 0x1db71064, 0x3b6e20c8, 0x26d930ac,
  0x76dc4190, 0x6b6b51f4, 0x4db26158, 0x5005713c,
  0xedb88320, 0xf00f9344, 0xd6d6a3e8, 0xcb61b38c,
  0x9b64c2b0, 0x86d3d2d4, 0xa00ae278, 0xbdbdf21c,
]);

export class ZipError extends Error {
  readonly code: 'ZIP_TOO_LARGE' | 'INVALID_ZIP';
  constructor(code: 'ZIP_TOO_LARGE' | 'INVALID_ZIP', message: string) {
    super(message);
    this.name = 'ZipError';
    this.code = code;
  }
}

const DEFAULT_MAX_ZIP_FILES = 5000;
const DEFAULT_MAX_EXPANDED_BYTES = 200 * 1024 * 1024;
const UNSAFE_WINDOWS_SEGMENT_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

function crc32Bytes(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.byteLength; i += 1) {
    crc ^= data[i]!;
    crc = (crc >>> 4) ^ CRC32_NIBBLES[crc & 0x0f]!;
    crc = (crc >>> 4) ^ CRC32_NIBBLES[crc & 0x0f]!;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function concatChunks(chunks: Uint8Array[], totalLength?: number): Uint8Array {
  let total = totalLength ?? 0;
  if (totalLength === undefined) {
    for (const chunk of chunks) total += chunk.byteLength;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function runDeflateStream(
  data: Uint8Array,
  mode: 'compress' | 'decompress',
  maxOutputBytes?: number,
): Promise<Uint8Array> {
  const StreamCtor = mode === 'compress' ? globalThis.CompressionStream : globalThis.DecompressionStream;
  if (typeof StreamCtor !== 'function') {
    throw new ZipError('INVALID_ZIP', `INVALID_ZIP: ${mode === 'compress' ? 'CompressionStream' : 'DecompressionStream'} is unavailable`);
  }
  const stream = new StreamCtor('deflate-raw');
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();

  const writePromise = (async () => {
    await writer.write(new Uint8Array(data));
    await writer.close();
  })();

  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        total += value.byteLength;
        if (maxOutputBytes !== undefined && total > maxOutputBytes) {
          throw new ZipError('ZIP_TOO_LARGE', 'ZIP_TOO_LARGE: Decompressed ZIP entry exceeds expected size');
        }
        chunks.push(value);
      }
    }
    await writePromise;
    return concatChunks(chunks, total);
  } catch (error) {
    // Stop both sides and observe any pending write when the reader stops early.
    await Promise.allSettled([reader.cancel(), writer.abort(), writePromise]);
    throw error;
  }
}

function hasUnsafePathSegment(seg: string): boolean {
  if (!seg || seg === '.' || seg === '..') return true;
  if (seg.endsWith('.') || seg.endsWith(' ')) return true;
  return UNSAFE_WINDOWS_SEGMENT_RE.test(seg);
}

/**
 * Parses a ZIP buffer in browser or Node using Web Streams without external dependencies.
 * Rejects unsafe paths, encrypted archives, overlapping entries, and CRC mismatches.
 * Symlinks are skipped by default or rejected when requested by the caller.
 */
export async function readZipEntries(
  bytes: Uint8Array,
  options?: {
    maxFiles?: number;
    maxExpandedBytes?: number;
    rejectSymlinks?: boolean;
    shouldSkipPath?: (cleanPath: string) => boolean;
    onSkip?: (cleanPath: string, uncompressedBytes: number) => void;
  },
): Promise<Map<string, Uint8Array>> {
  const maxFiles = options?.maxFiles ?? DEFAULT_MAX_ZIP_FILES;
  const maxExpandedBytes = options?.maxExpandedBytes ?? DEFAULT_MAX_EXPANDED_BYTES;
  const failInvalid = (detail = 'Invalid or unsupported ZIP archive'): never => {
    throw new Error(`INVALID_ZIP: ${detail}`);
  };

  if (bytes.byteLength > maxExpandedBytes) {
    throw new ZipError('ZIP_TOO_LARGE', `ZIP_TOO_LARGE: Archive exceeds ${Math.round(maxExpandedBytes / (1024 * 1024))} MiB limit`);
  }
  if (bytes.byteLength < 22) {
    return failInvalid();
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.byteLength - 22;
  const minEnd = Math.max(0, bytes.byteLength - 65557);
  for (; end >= minEnd; end -= 1) {
    if (
      view.getUint32(end, true) === 0x06054b50
      && end + 22 + view.getUint16(end + 20, true) === bytes.byteLength
    ) {
      break;
    }
  }
  if (end < minEnd || view.getUint32(end, true) !== 0x06054b50) {
    return failInvalid('Missing ZIP end-of-central-directory record');
  }

  const diskNumber = view.getUint16(end + 4, true);
  const cdDisk = view.getUint16(end + 6, true);
  const diskEntries = view.getUint16(end + 8, true);
  const count = view.getUint16(end + 10, true);
  const cdSize = view.getUint32(end + 12, true);
  const cdStart = view.getUint32(end + 16, true);
  if (
    diskNumber !== 0
    || cdDisk !== 0
    || diskEntries !== count
    || count > maxFiles + 1000
    || cdStart + cdSize !== end
  ) {
    return failInvalid('Corrupt or multi-disk ZIP directory');
  }

  const utf8Decoder = new TextDecoder('utf-8', { fatal: true });
  const files = new Map<string, Uint8Array>();
  const names = new Set<string>();
  const ranges: Array<[number, number]> = [];
  let offset = cdStart;
  let expanded = 0;

  for (let i = 0; i < count; i += 1) {
    if (offset + 46 > end || view.getUint32(offset, true) !== 0x02014b50) {
      return failInvalid('Corrupt central directory entry');
    }
    const flags = view.getUint16(offset + 8, true);
    const method = view.getUint16(offset + 10, true);
    const crc = view.getUint32(offset + 16, true);
    const compressed = view.getUint32(offset + 20, true);
    const uncompressed = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const entryDisk = view.getUint16(offset + 34, true);
    const mode = view.getUint32(offset + 38, true) >>> 16;
    const local = view.getUint32(offset + 42, true);

    const isSymlinkEntry = (mode & 0xf000) === 0xa000;
    if (
      (flags & 0x001) !== 0
      || (flags & ~(method === 8 ? 0x80e : 0x808)) !== 0
      || (method !== 0 && method !== 8)
      || entryDisk !== 0
      || (!isSymlinkEntry && (mode & 0xf000) !== 0 && (mode & 0xf000) !== 0x8000 && (mode & 0xf000) !== 0x4000)
    ) {
      return failInvalid('Unsupported ZIP entry flags or encryption');
    }

    if (offset + 46 + nameLength + extraLength + commentLength > end || local + 30 > cdStart) {
      return failInvalid('Out-of-bounds ZIP entry header');
    }

    const rawName = bytes.subarray(offset + 46, offset + 46 + nameLength);
    let name: string;
    try {
      name = utf8Decoder.decode(rawName);
    } catch {
      if ((flags & 0x800) !== 0) {
        return failInvalid('Non-UTF8 ZIP filename');
      }
      try {
        name = new TextDecoder('gb18030', { fatal: false }).decode(rawName);
      } catch {
        name = new TextDecoder('utf-8', { fatal: false }).decode(rawName);
      }
    }

    const isDir = name.endsWith('/');
    const clean = isDir ? name.slice(0, -1) : name;
    if (
      !clean
      || clean.length > 400
      || /[\\:\x00-\x1f\x7f]/.test(clean)
      || clean.split('/').some(hasUnsafePathSegment)
    ) {
      return failInvalid(`Unsafe ZIP entry path "${clean || name}"`);
    }

    const key = clean.normalize('NFC').toLowerCase();
    if (names.has(key)) {
      return failInvalid(`Duplicate ZIP entry "${clean}"`);
    }
    names.add(key);

    if (
      view.getUint32(local, true) !== 0x04034b50
      || view.getUint16(local + 6, true) !== flags
      || view.getUint16(local + 8, true) !== method
    ) {
      return failInvalid('Mismatched ZIP local header');
    }

    const localNameLength = view.getUint16(local + 26, true);
    const localExtraLength = view.getUint16(local + 28, true);
    const payloadStart = local + 30 + localNameLength + localExtraLength;
    if (
      payloadStart + compressed > cdStart
      || !bytesEqual(bytes.subarray(local + 30, local + 30 + localNameLength), rawName)
    ) {
      return failInvalid('ZIP payload header mismatch');
    }

    if ((flags & 8) === 0) {
      if (
        view.getUint32(local + 14, true) !== crc
        || view.getUint32(local + 18, true) !== compressed
        || view.getUint32(local + 22, true) !== uncompressed
      ) {
        return failInvalid('ZIP local entry metadata mismatch');
      }
    }

    ranges.push([local, payloadStart + compressed]);
    offset += 46 + nameLength + extraLength + commentLength;

    if (isSymlinkEntry) {
      if (options?.rejectSymlinks) return failInvalid('Symbolic links are not allowed');
      continue;
    }

    if (isDir) {
      if (uncompressed !== 0) return failInvalid('Non-empty ZIP directory entry');
      continue;
    }

    if (options?.shouldSkipPath?.(clean)) {
      options.onSkip?.(clean, uncompressed);
      continue;
    }

    if (files.size >= maxFiles) {
      throw new ZipError('ZIP_TOO_LARGE', `ZIP_TOO_LARGE: ZIP contains more than ${maxFiles} files`);
    }

    expanded += uncompressed;
    if (expanded > maxExpandedBytes) {
      throw new ZipError('ZIP_TOO_LARGE', `ZIP_TOO_LARGE: Expanded ZIP content exceeds ${Math.round(maxExpandedBytes / (1024 * 1024))} MiB`);
    }

    const packed = bytes.subarray(payloadStart, payloadStart + compressed);
    let unpacked: Uint8Array;
    if (method === 0) {
      unpacked = packed.slice();
    } else if (uncompressed === 0) {
      unpacked = new Uint8Array(0);
    } else {
      try {
        unpacked = await runDeflateStream(packed, 'decompress', uncompressed);
      } catch (err) {
        if (err instanceof ZipError && err.code === 'ZIP_TOO_LARGE') throw err;
        return failInvalid(`Corrupt compressed data in "${clean}"`);
      }
    }

    if (unpacked.byteLength !== uncompressed || crc32Bytes(unpacked) !== crc) {
      return failInvalid(`CRC mismatch in "${clean}"`);
    }

    files.set(clean, unpacked);
  }

  if (offset !== end) {
    return failInvalid('Truncated ZIP central directory');
  }

  ranges.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < ranges.length; i += 1) {
    if (ranges[i]![0] < ranges[i - 1]![1]) {
      return failInvalid('Overlapping ZIP entry ranges');
    }
  }

  const fileNames = new Set([...files.keys()].map(name => name.normalize('NFC').toLowerCase()));
  for (const name of files.keys()) {
    const parts = name.split('/');
    parts.pop();
    while (parts.length > 0) {
      if (fileNames.has(parts.join('/').normalize('NFC').toLowerCase())) {
        return failInvalid('Conflicting file and directory names in ZIP');
      }
      parts.pop();
    }
  }

  return files;
}

/**
 * Builds a deterministic UTF-8 ZIP archive compatible with `shared/project-zip.ts`.
 * Uses Web `CompressionStream('deflate-raw')` when smaller than STORE.
 */
export async function createZipArchive(
  entries: ReadonlyArray<{ name: string; data: Uint8Array }>,
  options?: { deflate?: boolean },
): Promise<Uint8Array> {
  const allowDeflate = options?.deflate !== false && typeof globalThis.CompressionStream === 'function';
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;
  let directorySize = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const data = entry.data;
    const crc = crc32Bytes(data);

    let payload = data;
    let useDeflate = false;
    if (allowDeflate && data.byteLength >= 128) {
      try {
        const compressed = await runDeflateStream(data, 'compress');
        if (compressed.byteLength < data.byteLength) {
          payload = compressed;
          useDeflate = true;
        }
      } catch {
        // fail-open: fall back to uncompressed STORE if CompressionStream fails in exotic runtimes
      }
    }

    const header = new Uint8Array(30);
    const hv = new DataView(header.buffer);
    hv.setUint32(0, 0x04034b50, true);
    hv.setUint16(4, 20, true);
    hv.setUint16(6, 0x800, true);
    hv.setUint16(8, useDeflate ? 8 : 0, true);
    hv.setUint16(12, 33, true);
    hv.setUint32(14, crc, true);
    hv.setUint32(18, payload.byteLength, true);
    hv.setUint32(22, data.byteLength, true);
    hv.setUint16(26, nameBytes.byteLength, true);

    const dir = new Uint8Array(46);
    const dv = new DataView(dir.buffer);
    dv.setUint32(0, 0x02014b50, true);
    dv.setUint16(4, 20, true);
    dv.setUint16(6, 20, true);
    dv.setUint16(8, 0x800, true);
    dv.setUint16(10, useDeflate ? 8 : 0, true);
    dv.setUint16(14, 33, true);
    dv.setUint32(16, crc, true);
    dv.setUint32(20, payload.byteLength, true);
    dv.setUint32(24, data.byteLength, true);
    dv.setUint16(28, nameBytes.byteLength, true);
    dv.setUint32(42, offset, true);

    localParts.push(header, nameBytes, payload);
    centralParts.push(dir, nameBytes);
    offset += header.byteLength + nameBytes.byteLength + payload.byteLength;
    directorySize += dir.byteLength + nameBytes.byteLength;
  }

  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, directorySize, true);
  ev.setUint32(16, offset, true);

  return concatChunks([...localParts, ...centralParts, end], offset + directorySize + end.byteLength);
}
