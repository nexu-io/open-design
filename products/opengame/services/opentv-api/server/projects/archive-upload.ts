import { createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import busboy from 'busboy';
import { mediaType } from '../request-guard.ts';

export class ArchiveTooLarge extends Error {
  constructor() { super('Archive exceeds maximum allowed size'); }
}

function limitBytes(limit: number) {
  return new Transform({
    transform(chunk, _, done) {
      limit -= chunk.length;
      done(limit < 0 ? new ArchiveTooLarge() : null, chunk);
    },
  });
}

// Hono's generic body limit buffers chunked requests. Count bytes in the
// pipeline instead, including multipart overhead and unrecognized fields.
export async function receiveArchive(request: Request, maxBytes: number, incoming?: Readable) {
  const type = request.headers.get('content-type') ?? '';
  const multipart = mediaType(request) === 'multipart/form-data';
  const limit = maxBytes + (multipart ? 1024 * 1024 : 0);
  if (Number(request.headers.get('content-length')) > limit) throw new ArchiveTooLarge();
  if (!incoming?.iterator && !request.body) throw new Error('Missing ZIP body');
  const directory = await mkdtemp(path.join(tmpdir(), 'opentv-import-'));
  const file = path.join(directory, 'bundle.zip');
  const dispose = () => rm(directory, { recursive: true, force: true, maxRetries: 3 });
  const output = () => createWriteStream(file, { flags: 'wx', mode: 0o600 });
  let writing: Promise<void> | undefined;
  let name: string | undefined;
  try {
    // The Node adapter's toWeb(incoming) counts chunks with a byte-sized
    // high water mark. Read the native iterator to preserve backpressure.
    // Let the adapter drain rejected uploads after sending the 413 response.
    const input = incoming?.iterator
      ? incoming.iterator({ destroyOnReturn: false })
      : Readable.fromWeb(request.body as import('node:stream/web').ReadableStream<Uint8Array>);
    const options = { signal: request.signal };
    if (multipart) {
      const parser = busboy({
        headers: { 'content-type': type },
        limits: { fieldSize: 4096, parts: 32 },
      });
      parser.on('field', (key, value) => {
        if (key === 'name') name = value.trim() || undefined;
      });
      parser.on('file', (key, stream) => {
        if (key !== 'file' || writing) {
          stream.resume();
          return;
        }
        writing = pipeline(stream, limitBytes(maxBytes), output(), options);
        void writing.catch(error => parser.destroy(error));
      });
      await pipeline(input, limitBytes(limit), parser, options);
      if (!writing) throw new Error('Missing ZIP file field "file"');
      await writing;
    } else {
      await pipeline(input, limitBytes(limit), output(), options);
      name = new URL(request.url).searchParams.get('name') || undefined;
    }
    return { file, name, dispose };
  } catch (error) {
    await writing?.catch(() => {});
    await dispose();
    throw error;
  }
}
