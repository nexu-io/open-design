import { crc32 } from 'node:zlib';
import { CloudError } from '../contracts/errors.js';
import type { ManifestFileEntry } from '../db/types.js';

const flags = 0x0808; // UTF-8 names and trailing data descriptors
const dosDate = 0x21; // 1980-01-01

// Store entries verbatim. Only directory metadata survives between files.
export async function streamZip(
  files: readonly ManifestFileEntry[],
  open: (path: string) => Promise<ReadableStream<Uint8Array>>,
  write: (chunk: Uint8Array) => Promise<void>,
) {
  // Reject ZIP64 sizes before committing any HTTP headers.
  let length = 22;
  for (const { path, sizeBytes } of files) {
    const nameLength = Buffer.byteLength(path);
    length += 30 + 16 + 46 + 2 * nameLength + sizeBytes;
    if (files.length >= 0xffff || nameLength > 0xffff || length >= 0xffffffff) {
      throw new CloudError('PAYLOAD_TOO_LARGE', 'Archive requires ZIP64');
    }
  }

  const directory: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.path);
    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt16LE(name.length, 26);
    name.copy(local, 30);

    // Open before writing so a missing first file can still return HTTP 410.
    const reader = (await open(file.path)).getReader();
    let crc = 0;
    let size = 0;
    try {
      await write(local);
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > file.sizeBytes) throw new CloudError('SHELF_UNAVAILABLE', 'Oversized file');
        crc = crc32(value, crc);
        await write(value);
      }
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
    if (size !== file.sizeBytes) throw new CloudError('SHELF_UNAVAILABLE', 'Incomplete file');

    const descriptor = Buffer.alloc(16);
    descriptor.writeUInt32LE(0x08074b50);
    descriptor.writeUInt32LE(crc, 4);
    descriptor.writeUInt32LE(size, 8);
    descriptor.writeUInt32LE(size, 12);
    await write(descriptor);

    const central = Buffer.alloc(46 + name.length);
    central.writeUInt32LE(0x02014b50);
    central.writeUInt16LE(20, 4);
    local.copy(central, 6, 4, 14); // version, flags, method, time and date
    descriptor.copy(central, 16, 4);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    name.copy(central, 46);
    directory.push(central);
    offset += local.length + size + descriptor.length;
  }

  const start = offset;
  for (const record of directory) {
    await write(record);
    offset += record.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(offset - start, 12);
  end.writeUInt32LE(start, 16);
  await write(end);
}
