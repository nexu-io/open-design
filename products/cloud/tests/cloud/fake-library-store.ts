/** In-memory stand-in for the Shelf library file store (OPEND-6234) used by worker and service tests. */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import {
  LIBRARY_READ_CHUNK_BYTES,
  libraryFileGone,
  libraryFilePath,
  type LibraryByteRange,
  type LibraryFileLocation,
  type LibraryFilePutFileInput,
  type LibraryFileStore,
} from '../../src/services/shelf-asset-store.ts';

export const FAKE_LIBRARY_PROJECT = 'shelf-library-project';

type StoredFile = { body: Buffer; contentType: string; revision: string; etag: string };

export class FakeLibraryFileStore implements LibraryFileStore {
  /** Files by `<projectId>:<path>`. */
  readonly files = new Map<string, StoredFile>();
  readonly trace: string[] = [];
  /** Makes the next `put` throw this error once. */
  failNextPut?: Error;
  private revisions = 0;

  /** Adds a file outside the library project, such as a game's media. */
  seed(projectId: string, path: string, body: Buffer | string, contentType = 'application/octet-stream'): LibraryFileLocation {
    const bytes = Buffer.from(body);
    const revision = `rev-${++this.revisions}`;
    const etag = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
    this.files.set(`${projectId}:${path}`, { body: bytes, contentType, revision, etag });
    return { projectId, path, revision, etag, size: bytes.byteLength };
  }

  async put(input: Parameters<LibraryFileStore['put']>[0]): Promise<LibraryFileLocation> {
    this.trace.push(`put:${input.assetId}/${input.versionId}`);
    if (this.failNextPut) {
      const error = this.failNextPut;
      this.failNextPut = undefined;
      throw error;
    }
    return this.seed(FAKE_LIBRARY_PROJECT, libraryFilePath(input.assetId, input.versionId, input.filename), Buffer.from(input.body), input.contentType);
  }

  async putFile(input: LibraryFilePutFileInput): Promise<LibraryFileLocation> {
    return this.put({
      workspaceId: input.workspaceId,
      assetId: input.assetId,
      versionId: input.versionId,
      filename: input.filename,
      body: await readFile(input.filePath),
      contentType: input.contentType,
      ...(input.requestId ? { requestId: input.requestId } : {}),
    });
  }

  async *read(location: LibraryFileLocation, range?: LibraryByteRange): AsyncIterable<Uint8Array> {
    this.trace.push(`read:${location.path}${range ? `:${range.start}-${range.end}` : ''}`);
    const file = this.files.get(`${location.projectId}:${location.path}`);
    if (!file || (location.etag && file.etag !== location.etag)) throw libraryFileGone();
    const start = range?.start ?? 0;
    const end = range?.end ?? file.body.byteLength - 1;
    for (let offset = start; offset <= end; offset += LIBRARY_READ_CHUNK_BYTES) {
      yield file.body.subarray(offset, Math.min(end, offset + LIBRARY_READ_CHUNK_BYTES - 1) + 1);
    }
  }

  async remove(_workspaceId: string, location: Pick<LibraryFileLocation, 'projectId' | 'path'>): Promise<void> {
    this.trace.push(`remove:${location.projectId}:${location.path}`);
    if (location.projectId !== FAKE_LIBRARY_PROJECT) return;
    this.files.delete(`${location.projectId}:${location.path}`);
  }

  /** The bytes stored at a library path, or undefined. */
  bytesAt(path: string, projectId = FAKE_LIBRARY_PROJECT): Buffer | undefined {
    return this.files.get(`${projectId}:${path}`)?.body;
  }
}
