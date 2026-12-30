import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, readSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createInflateRaw, crc32 } from 'node:zlib';
import { PROJECT_ARCHIVE_LIMITS } from '../../shared/project-archive.ts';
import { indexProjectZip } from '../../shared/project-zip.ts';
import { CloudError } from '../contracts/errors.ts';
import { archiveSignal } from './archive-budget.ts';
import { withArchiveDirectory } from './archive-spool.ts';

function invalid(): never {
  throw new Error('INVALID_PROJECT_ARCHIVE: Invalid or unsupported ZIP');
}

// Only directory records and local headers use random reads. Stream each payload
// into its final allocation, or discard it during export verification.
export async function readSpoolZip(path: string, verifyOnly = false) {
  const handle = await open(path, 'r');
  const files = new Map<string, Buffer>();
  const signal = archiveSignal();
  try {
    const entries = indexProjectZip((await handle.stat()).size, (offset, size) => {
      const data = Buffer.allocUnsafe(size);
      for (let i = 0; i < size;) {
        i += readSync(handle.fd, data, i, size - i, offset + i) || invalid();
      }
      return data;
    });
    const scratch = verifyOnly ? Buffer.allocUnsafe(256 * 1024) : undefined;
    for (const [name, entry] of entries) {
      signal?.throwIfAborted();
      const { payload, compressed, bytes, method, crc } = entry;
      const output = verifyOnly ? undefined : Buffer.allocUnsafe(bytes);
      let size = 0;
      let checksum = 0;
      if (method === 0) {
        // STORE entries can be read straight into the final buffer. Verification
        // only needs one reusable block, regardless of the size of the ZIP.
        while (size < bytes) {
          signal?.throwIfAborted();
          const block = scratch ?? output!.subarray(size, size + 256 * 1024);
          const { bytesRead } = await handle.read(block, 0, Math.min(block.length, bytes - size), payload + size);
          if (!bytesRead) invalid();
          checksum = crc32(block.subarray(0, bytesRead), checksum);
          size += bytesRead;
        }
      } else {
        if (!compressed) invalid();
        const source = createReadStream(path, { start: payload, end: payload + compressed - 1, signal });
        await pipeline(source, createInflateRaw(), async (stream: AsyncIterable<Buffer>) => {
          for await (const chunk of stream) {
            if (size + chunk.length > bytes) invalid();
            output?.set(chunk, size);
            size += chunk.length;
            checksum = crc32(chunk, checksum);
          }
        }, { signal });
      }
      if (size !== bytes || checksum !== crc) invalid();
      if (output && !name.endsWith('/')) files.set(name, output);
    }
    return files;
  } finally {
    await handle.close();
  }
}

function* zipChunks(entries: ReadonlyMap<string, Buffer>) {
  const sortedNames = [...entries.keys()].sort((a, b) => a.localeCompare(b));
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const name of sortedNames) {
    const data = entries.get(name)!;
    const nameBytes = Buffer.from(name, 'utf8');
    const crc = crc32(data) >>> 0;
    const size = data.byteLength;

    // Local file header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(0, 8); // method 0 (STORE)
    localHeader.writeUInt16LE(0, 10); // mod time
    localHeader.writeUInt16LE(0x5421, 12); // mod date
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(size, 18);
    localHeader.writeUInt32LE(size, 22);
    localHeader.writeUInt16LE(nameBytes.byteLength, 26);
    localHeader.writeUInt16LE(0, 28);

    yield localHeader;
    yield nameBytes;
    yield data;

    // Central directory header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE((3 << 8) | 20, 4); // UNIX + version 2.0
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0x5421, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(size, 20);
    centralHeader.writeUInt32LE(size, 24);
    centralHeader.writeUInt16LE(nameBytes.byteLength, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE((0o100644 << 16) >>> 0, 38); // regular file mode
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBytes);
    offset += 30 + nameBytes.byteLength + size;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(sortedNames.length, 8);
  eocd.writeUInt16LE(sortedNames.length, 10);
  eocd.writeUInt32LE(centralBuf.byteLength, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  yield centralBuf;
  yield eocd;
}

export function buildProjectZip(entries: ReadonlyMap<string, Buffer>): Buffer {
  return Buffer.concat([...zipChunks(entries)]);
}

export function uploadProjectZip(
  entries: ReadonlyMap<string, Buffer>,
  upload: (stream: Readable, size: number, signal?: AbortSignal) => Promise<void>,
) {
  return withArchiveDirectory(async dir => {
    const path = join(dir, 'export.zip');
    const signal = archiveSignal();
    const hash = createHash('sha256');
    let bytes = 0;
    function* checked() {
      for (const chunk of zipChunks(entries)) {
        bytes += chunk.length;
        if (bytes > PROJECT_ARCHIVE_LIMITS.bytes) {
          throw new CloudError('INVALID_ARGUMENT', 'Finished archive exceeds 500 MB limit.', { status: 413, applied: false });
        }
        hash.update(chunk);
        yield chunk;
      }
    }
    await pipeline(checked(), createWriteStream(path, { mode: 0o600 }), { signal });
    await readSpoolZip(path, true);
    const stream = createReadStream(path, { signal });
    try {
      await upload(stream, bytes, signal);
    } finally {
      stream.destroy();
    }
    return { bytes, sha256: hash.digest('hex') };
  });
}
