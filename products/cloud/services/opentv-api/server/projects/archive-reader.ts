import { BRAND } from '../../../../packages/opentv-shared/brand.ts';
import { MAX_ARCHIVE_BYTES } from '../../../../packages/opentv-shared/project-archive.ts';
import { createWriteStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { Transform } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { pipeline } from 'node:stream/promises';
import { crc32 } from 'node:zlib';
import { fromBufferPromise, openPromise, type Entry, type ZipFile } from 'yauzl';

export { MAX_ARCHIVE_BYTES };
const MAX_METADATA_BYTES = 32 * 1024 * 1024;

export function isSafeArchiveRelativePath(rel: string): boolean {
  if (!rel || rel.includes('\0') || rel.includes('\\') || path.isAbsolute(rel)) {
    return false;
  }
  const parts = rel.split('/');
  return parts.every((part) => part !== '' && part !== '.' && part !== '..');
}

export async function withArchive<T>(source: Buffer | string, read: (zip: ZipFile) => Promise<T>) {
  const size = typeof source === 'string' ? (await stat(source)).size : source.length;
  if (!size) throw new Error('Archive buffer is empty');
  if (size > MAX_ARCHIVE_BYTES) throw new Error('Archive exceeds maximum allowed size');
  // yauzl normalizes Windows separators before checking absolute paths and "..".
  const options = { autoClose: false, strictFileNames: false };
  const zip = typeof source === 'string'
    ? await openPromise(source, options)
    : await fromBufferPromise(source, options);
  try {
    return await read(zip);
  } finally {
    zip.close();
  }
}

export async function archiveEntries(zip: ZipFile) {
  const entries: Entry[] = [];
  let expanded = 0;
  let directoryBytes = 0;
  for await (const entry of zip.eachEntry()) {
    directoryBytes += entry.fileNameLength + entry.extraFieldLength + entry.fileCommentLength;
    expanded += entry.uncompressedSize;
    if (zip.entriesRead > 50_000 || directoryBytes > MAX_METADATA_BYTES || expanded > 4 * 1024 ** 3) {
      throw new Error('Archive exceeds extraction limits');
    }
    if (((entry.externalFileAttributes >>> 16) & 0xf000) === 0xa000) {
      throw new Error('Unsafe path in archive: ' + entry.fileName);
    }
    if (entry.fileName.endsWith('/') || /(?:^|\/)(?:thumbs\.db|desktop\.ini)$/i.test(entry.fileName) ||
        entry.fileName.split('/').some(p => p === '__MACOSX' || p === '.DS_Store')) continue;
    entries.push(entry);
  }
  if (!entries.length) throw new Error(`Invalid ${BRAND.displayName} archive: no files found`);
  const prefix = projectPrefix(entries);
  const files = new Map<string, Entry>();
  for (const entry of entries) {
    // Hand-made bundles can carry a loose README beside the project folder.
    // It is still path-checked below but never extracted.
    const loose = prefix && !entry.fileName.includes('/');
    if (!loose && !entry.fileName.startsWith(prefix)) throw new Error(`Invalid ${BRAND.displayName} archive: missing project.json`);
    const name = loose ? entry.fileName : entry.fileName.slice(prefix.length);
    // Old uploads could end in a dot. Allow it only on an asset leaf, keeping
    // the original path for references but rejecting Windows aliases in either order.
    const target = name.startsWith('assets/') && name.endsWith('.') ? name.slice(0, -1) : name;
    if ((!loose && (files.has(target) || files.has(target + '.'))) || /[:\0]/.test(target) ||
        target.split('/').some(p => !p || /[. ]$/.test(p))) {
      throw new Error('Unsafe path in archive: ' + name);
    }
    // Only this project may populate its URL-keyed cache, never an imported bundle.
    if (loose || /^assets\/\.template-media(?:\/|$)/i.test(target)) continue;
    files.set(name, entry);
  }
  return files;
}

function projectPrefix(entries: Entry[]) {
  if (entries.some(e => e.fileName === 'project.json')) return '';
  const folders = [...new Set(entries.filter(e => /^[^/]+\/project\.json$/.test(e.fileName))
    .map(e => e.fileName.slice(0, -'project.json'.length)))];
  if (folders.length > 1) {
    // Folder names stay out: they are unbounded and could match other UI error rules.
    // "Invalid" keeps it a 400 validation error; the UI catalog explains it.
    throw new Error(`Invalid archive: contains ${folders.length} project folders. Import one project at a time.`);
  }
  return folders[0] ?? entries[0].fileName.split('/')[0] + '/';
}

export async function readDocument(zip: ZipFile, entry: Entry) {
  if (entry.uncompressedSize > MAX_METADATA_BYTES) throw new Error('Archive document exceeds maximum allowed size');
  const bytes = await buffer(await zip.openReadStreamPromise(entry));
  if (crc32(bytes) !== entry.crc32) throw new Error('Corrupt archive document');
  return bytes;
}

export async function extractFile(zip: ZipFile, entry: Entry, target: string, signal?: AbortSignal) {
  let checksum = 0;
  await pipeline(await zip.openReadStreamPromise(entry), new Transform({
    transform(chunk, _, done) {
      checksum = crc32(chunk, checksum);
      done(null, chunk);
    },
  }), createWriteStream(target, { flags: 'wx' }), { signal });
  if (checksum !== entry.crc32) throw new Error('Corrupt archive asset');
}
