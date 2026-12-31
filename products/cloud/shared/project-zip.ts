import { crc32, inflateRawSync } from 'node:zlib';
import { PROJECT_ARCHIVE_LIMITS as limits } from './project-archive.ts';
import { unsafePortableSegment } from './project-name.ts';

/** Inspect central and local records before accepting bytes; never extract paths with a shell. */
export function indexProjectZip(length: number, read: (offset: number, size: number) => Buffer, maxBytes: number = limits.bytes) {
  const fail = () => { throw new Error('INVALID_PROJECT_ARCHIVE: Invalid or unsupported ZIP'); };
  if (length > maxBytes) {
    throw new Error(`PROJECT_ARCHIVE_TOO_LARGE: Archive exceeds ${Math.round(maxBytes / (1024 * 1024))} MB`);
  }
  if (length < 22) return fail();
  const tailStart = Math.max(0, length - 65557);
  const tail = read(tailStart, length - tailStart);
  let pos = tail.length - 22;
  for (; pos >= 0; pos--) {
    if (tail.readUInt32LE(pos) === 0x06054b50 && pos + 22 + tail.readUInt16LE(pos + 20) === tail.length) break;
  }
  if (pos < 0) return fail();
  const end = pos + tailStart;
  const count = tail.readUInt16LE(pos + 10), size = tail.readUInt32LE(pos + 12), start = tail.readUInt32LE(pos + 16);
  if (tail.readUInt32LE(pos + 4) || tail.readUInt16LE(pos + 8) !== count || count > limits.files + 1000 || start + size !== end) return fail();
  const entries = new Map<string, { payload: number; compressed: number; bytes: number; method: number; crc: number }>();
  const files = new Set<string>(), names = new Set<string>(), ranges: [number, number][] = [];
  let offset = start, expanded = 0;
  for (let i = 0; i < count; i++) {
    if (offset + 46 > end) return fail();
    const central = read(offset, 46);
    if (central.readUInt32LE(0) !== 0x02014b50) return fail();
    const flags = central.readUInt16LE(8), method = central.readUInt16LE(10), crc = central.readUInt32LE(16);
    const compressed = central.readUInt32LE(20), bytes = central.readUInt32LE(24);
    const nameLength = central.readUInt16LE(28), extra = central.readUInt16LE(30), comment = central.readUInt16LE(32);
    const mode = central.readUInt32LE(38) >>> 16, local = central.readUInt32LE(42);
    if ((flags & ~(method === 8 ? 0x80e : 0x808)) || ![0, 8].includes(method) || central.readUInt16LE(34) || ![0, 0x8000, 0x4000].includes(mode & 0xf000)) return fail();
    if (offset + 46 + nameLength + extra + comment > end || local + 30 > start) return fail();
    const rawName = read(offset + 46, nameLength);
    const name = new TextDecoder('utf-8', { fatal: true }).decode(rawName);
    const clean = name.endsWith('/') ? name.slice(0, -1) : name;
    if (!clean || clean.length > 400 || /[\\:\x00-\x1f\x7f]/.test(clean) || clean.split('/').some(p => !p || p === '.' || p === '..' || unsafePortableSegment(p))) return fail();
    const key = clean.normalize('NFC').toLowerCase();
    if (names.has(key)) return fail(); names.add(key);
    const header = read(local, 30);
    if (header.readUInt32LE(0) !== 0x04034b50 || header.readUInt16LE(6) !== flags || header.readUInt16LE(8) !== method) return fail();
    const localNameLength = header.readUInt16LE(26), localExtra = header.readUInt16LE(28);
    const payload = local + 30 + localNameLength + localExtra;
    if (payload + compressed > start || !read(local + 30, localNameLength).equals(rawName)) return fail();
    if (!(flags & 8) && (header.readUInt32LE(14) !== crc || header.readUInt32LE(18) !== compressed || header.readUInt32LE(22) !== bytes)) return fail();
    ranges.push([local, payload + compressed]);
    expanded += bytes;
    if (expanded > maxBytes) {
      throw new Error(`PROJECT_ARCHIVE_TOO_LARGE: Expanded content exceeds ${Math.round(maxBytes / (1024 * 1024))} MB`);
    }
    if ((method === 0 && compressed !== bytes) || (name.endsWith('/') && bytes !== 0)) return fail();
    entries.set(name, { payload, compressed, bytes, method, crc });
    if (!name.endsWith('/')) files.add(name);
    offset += 46 + nameLength + extra + comment;
  }
  if (offset !== end || files.size > limits.files) return fail();
  ranges.sort((a, b) => a[0] - b[0]);
  if (ranges.some((range, i) => i > 0 && range[0] < ranges[i - 1][1])) return fail();
  const fileNames = new Set([...files.keys()].map(name => name.normalize('NFC').toLowerCase()));
  for (const name of files.keys()) {
    const parts = name.split('/'); parts.pop();
    while (parts.length) { if (fileNames.has(parts.join('/').normalize('NFC').toLowerCase())) return fail(); parts.pop(); }
  }
  return entries;
}

export function readProjectZip(data: Buffer, maxBytes: number = limits.bytes): Map<string, Buffer> {
  const entries = indexProjectZip(data.length, (offset, size) => data.subarray(offset, offset + size), maxBytes);
  const files = new Map<string, Buffer>();
  for (const [name, { payload, compressed, bytes, method, crc }] of entries) {
    const packed = data.subarray(payload, payload + compressed);
    const unpacked = method === 0 ? packed : inflateRawSync(packed, { maxOutputLength: Math.max(1, bytes) });
    if (unpacked.length !== bytes || crc32(unpacked) !== crc) throw new Error('INVALID_PROJECT_ARCHIVE: Invalid or unsupported ZIP');
    if (!name.endsWith('/')) files.set(name, unpacked);
  }
  return files;
}
