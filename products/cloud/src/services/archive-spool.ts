import { Busboy, type BusboyInstance } from '@fastify/busboy';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { runtimeEnv } from '../../shared/runtime-env.ts';
import { PROJECT_ARCHIVE_LIMITS } from '../../shared/project-archive.ts';
import { CloudError } from '../contracts/errors.ts';
import { archiveSignal } from './archive-budget.ts';

export async function withArchiveDirectory<T>(work: (dir: string) => Promise<T>): Promise<T> {
  // The cloud data volume has more scratch space than the system temporary volume.
  const root = runtimeEnv.get('dataDir') || tmpdir();
  await mkdir(root, { recursive: true });
  const dir = await mkdtemp(join(root, 'archive-'));
  try {
    return await work(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export type SpoolFile = { path: string; name: string; type: string; byteLength: number; sha256: string };

function tooLarge() {
  return new CloudError('INVALID_ARGUMENT', 'Project archive exceeds 500 MB limit.', { status: 413, applied: false });
}

function invalidForm() {
  return new CloudError('INVALID_ARGUMENT', 'Invalid multipart form.', { status: 400, applied: false });
}

function requestStream(request: Request, signal: AbortSignal) {
  if (!request.body) return Readable.from([]);
  const body = request.body as import('node:stream/web').ReadableStream<Uint8Array>;
  return Readable.fromWeb(body, { signal });
}

export async function spoolUpload(
  request: Request,
  dir: string,
  maxBytes: number = PROJECT_ARCHIVE_LIMITS.bytes,
  phase?: (name: 'receive' | 'hash') => void,
) {
  const length = request.headers.get('content-length');
  const reserved = length && /^\d+$/.test(length) ? Number(length) : maxBytes;
  if (reserved > maxBytes) throw tooLarge();
  const type = request.headers.get('content-type') ?? '';
  const multipart = /^multipart\/form-data\b/i.test(type);
  const fields = new Map<string, string>();
  const files: SpoolFile[] = [];
  const signal = archiveSignal() ?? request.signal;
  const source = requestStream(request, signal);
  let total = 0;
  const counter = new Transform({
    transform(chunk, _, done) {
      total += chunk.length;
      done(total > reserved ? tooLarge() : null, chunk);
    },
  });
  async function save(input: Readable, name: string, mime: string) {
    const file = { path: join(dir, String(files.length)), name, type: mime, byteLength: 0, sha256: '' };
    files.push(file);
    const hash = createHash('sha256');
    const digest = new Transform({
      transform(chunk, _, done) {
        file.byteLength += chunk.length;
        phase?.('hash');
        hash.update(chunk);
        phase?.('receive');
        done(null, chunk);
      },
    });
    const destination = createWriteStream(file.path, { flags: 'wx', mode: 0o600 });
    if (multipart) await pipeline(input, digest, destination, { signal });
    else await pipeline(input, counter, digest, destination, { signal });
    file.sha256 = hash.digest('hex');
  }
  if (!multipart) {
    await save(source, '', type);
    return { files, fields, multipart };
  }

  let parser: BusboyInstance;
  try {
    parser = new Busboy({ headers: { 'content-type': type }, limits: { fieldSize: 64 * 1024 } });
  } catch {
    source.destroy();
    throw invalidForm();
  }
  let write: Promise<void> | undefined;
  let active: Readable | undefined;
  let failure: Error | undefined;
  const fail = (error: Error) => {
    failure ??= error;
    parser.destroy(error);
  };
  parser.on('field', (key, value, _, truncated) => {
    if (truncated) return fail(invalidForm());
    if (key === 'requestId' && !fields.has(key)) fields.set(key, value);
  });
  parser.on('file', (key, stream, name, _, mime) => {
    if (key !== 'file' || write) {
      stream.on('error', fail).resume();
      return;
    }
    active = stream;
    write = save(stream, name ?? '', mime).catch(fail);
  });
  try {
    await pipeline(source, counter, parser, { signal });
  } catch (error) {
    active?.destroy();
    signal.throwIfAborted();
    throw failure ?? (error instanceof CloudError ? error : invalidForm());
  } finally {
    await write;
  }
  if (failure) throw failure;
  return { files, fields, multipart };
}

export async function readExportMetadata(request: Request) {
  // A full selection of 100 UUIDs and their revisions takes about 15 KiB.
  const maxBytes = 1024 * 1024;
  const oversized = () => new CloudError('INVALID_ARGUMENT', 'Archive export JSON exceeds 1 MiB.', {
    status: 413, applied: false,
  });
  if (Number(request.headers.get('content-length')) > maxBytes) throw oversized();
  if (!request.body) return {};
  const buffer = Buffer.allocUnsafe(maxBytes);
  let total = 0;
  for await (const chunk of requestStream(request, archiveSignal() ?? request.signal)) {
    if (total + chunk.byteLength > maxBytes) throw oversized();
    buffer.set(chunk, total);
    total += chunk.byteLength;
  }
  try {
    return JSON.parse(buffer.toString('utf8', 0, total));
  } catch (cause) {
    throw new CloudError('INVALID_ARGUMENT', 'Invalid archive export JSON.', { status: 400, applied: false, cause });
  }
}
