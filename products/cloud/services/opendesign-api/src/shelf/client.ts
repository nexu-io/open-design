import { createHash } from 'node:crypto';
import type { AgentShelf } from '../write/agent-snapshot.js';
import { CloudError } from '../contracts/errors.js';
import type { ManifestFileEntry } from '../db/types.js';
import { parseShelfDigest } from './digest.js';

export class ShelfError extends Error {
  constructor(
    readonly status: number, readonly code: string, message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'ShelfError';
  }
}

export function mapShelfErrorToCloudError(error: unknown, opts?: { historicalRevision?: boolean }): CloudError {
  if (error instanceof CloudError) return error;
  if (error instanceof ShelfError) {
    const { status, code, details } = error;
    if (status === 423) return new CloudError('PROJECT_BUSY', 'Project is locked', {
      details: { retryAfterMs: details.retryAfterMs },
    });
    if (status === 409 && code === 'revision_conflict') {
      return new CloudError('REVISION_CONFLICT', 'Project revision changed', {
        details: { headRevision: details.headRevision },
      });
    }
    if (status === 409) return new CloudError('CONFLICT', 'Shelf request conflict');
    if (status === 404 && code === 'not_found' && opts?.historicalRevision) {
      return new CloudError('REVISION_GC_PURGED', 'Revision is no longer available');
    }
    if (status === 404) return new CloudError('NOT_FOUND', 'Shelf resource not found');
    if (status === 413 || code === 'too_large') {
      return new CloudError('PAYLOAD_TOO_LARGE', 'Shelf payload too large', {
        ...(details.quota !== undefined && { details: { quota: details.quota } }),
      });
    }
    if (status === 400) return new CloudError('INVALID_ARGUMENT', 'Invalid Shelf request');
  }
  return new CloudError('SHELF_UNAVAILABLE', 'Shelf unavailable');
}

export interface ShelfFile {
  path: string;
  data: Uint8Array | string;
  contentType?: string;
}

export interface WireFile {
  path: string;
  dataBase64?: string;
  blobSha256?: string;
  contentType?: string;
}

export interface ShelfWriteResult {
  projectId: string;
  revision: string;
}

type Project = { projectId: string; revision?: string };
type FileRequest = Project & { path: string };
type ReadRequest = FileRequest & { range?: string; ifNoneMatch?: string; signal?: AbortSignal };
export type ShelfReadResult =
  | { status: 'not_modified'; etag?: string; revision?: string }
  | { status: 'ok'; stream: ReadableStream<Uint8Array>; revision: string; etag: string;
      contentType?: string; sizeBytes?: number };

function invalid(message: string): never {
  throw new ShelfError(400, 'invalid_request', message);
}

function identifier(value: string) {
  if (!value.trim() || value === '.' || value === '..' || /[\\/\x00-\x1f\x7f]/.test(value)) {
    invalid('Invalid identifier');
  }
  return encodeURIComponent(value);
}

function path(value: string) {
  for (const segment of value.split('/')) identifier(segment);
  return value;
}

function digest(value: string) {
  if (!/^[0-9a-f]{64}$/.test(value)) invalid('Invalid SHA-256');
  return value;
}

function revision(value: string) {
  if (!/^(0|[1-9]\d*)$/.test(value)) invalid('Invalid revision');
  return value;
}

function endpoint(project: Project, suffix: string, params: Record<string, unknown>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) query.set(key, String(value));
  }
  if (project.revision !== undefined && project.revision !== 'head') query.set('revision', revision(project.revision));
  return '/projects/' + identifier(project.projectId) + suffix + (query.size ? '?' + query : '');
}

// Only metadata becomes a CAS key. HTTP ETag and If-None-Match must round-trip verbatim.
function shelfDigest(value: string) {
  const hex = parseShelfDigest(value.trim());
  if (!hex) throw new ShelfError(502, 'invalid_response', 'Invalid Shelf SHA-256 metadata');
  return hex;
}

// Shelf paths are project-relative and may include non-entry assets.
function validReceiptPath(value: unknown): value is string {
  return typeof value === 'string' && !/[\\\p{Cc}\p{Cs}]/u.test(value) &&
    !/^[a-z][a-z0-9+.-]*:/i.test(value.trimStart()) &&
    value.split('/').every(part => part.trim() !== '' && part !== '.' && part !== '..');
}

// Shelf omits projectId, so the receipt must confirm the entry sent to the project URL.
function confirmsEntry(files: unknown, entry: string, content: string): boolean {
  if (!Array.isArray(files)) return false;
  const paths = new Set<string>();
  for (const file of files) {
    if (!validReceiptPath(file?.path) || paths.has(file.path) ||
        !Number.isSafeInteger(file.size) || file.size < 0 || typeof file.etag !== 'string' ||
        (file.contentType !== undefined && typeof file.contentType !== 'string')) return false;
    paths.add(file.path);
    const sha = shelfDigest(file.etag);
    if (file.path === entry && (file.size !== Buffer.byteLength(content) ||
        sha !== createHash('sha256').update(content).digest('hex'))) return false;
  }
  // A file cannot also be a directory, regardless of receipt order.
  for (const name of paths) {
    for (let i = name.indexOf('/'); i !== -1; i = name.indexOf('/', i + 1)) {
      if (paths.has(name.slice(0, i))) return false;
    }
  }
  return paths.has(entry);
}

function normalizeManifestEntry(raw: unknown): ManifestFileEntry {
  if (!raw || typeof raw !== 'object') throw new ShelfError(502, 'invalid_response', 'Invalid file metadata');
  const item = raw as Record<string, unknown>;
  if (typeof item.path !== 'string') throw new ShelfError(502, 'invalid_response', 'Missing file path');
  const contentType = typeof item.contentType === 'string' ? item.contentType : undefined;
  if (typeof item.blobSha256 === 'string' && typeof item.sizeBytes === 'number') {
    return { path: item.path, blobSha256: shelfDigest(item.blobSha256), sizeBytes: item.sizeBytes, ...(contentType && { contentType }) };
  }
  if (typeof item.etag === 'string' && typeof item.size === 'number') {
    return { path: item.path, blobSha256: shelfDigest(item.etag), sizeBytes: item.size, ...(contentType && { contentType }) };
  }
  throw new ShelfError(502, 'invalid_response', 'Unrecognized Shelf file metadata');
}

export interface ShelfOptions {
  baseUrl: string;
  token?: string;
  inlineThresholdBytes?: number;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

export class ShelfClient {
  constructor(private readonly options: ShelfOptions) {}

  private async request(route: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    if (this.options.token) headers.set('Authorization', 'Bearer ' + this.options.token);
    const url = this.options.baseUrl.replace(/\/+$/, '') + '/v1' + route;
    const method = (init.method ?? 'GET').toUpperCase();
    const retryDelaysMs = method === 'GET' || method === 'HEAD' ? [100, 250] : [];

    for (let attempt = 0; ; attempt++) {
      const timeout = AbortSignal.timeout(this.options.timeoutMs ?? 30000);
      const signal = init.signal ? AbortSignal.any([timeout, init.signal]) : timeout;
      let response: Response;
      try {
        response = await (this.options.fetch ?? fetch)(url, { ...init, signal, headers, redirect: 'error' });
      } catch (error) {
        if (attempt < retryDelaysMs.length && !init.signal?.aborted) {
          await new Promise(resolve => setTimeout(resolve, retryDelaysMs[attempt]!));
          continue;
        }
        throw error;
      }
      if (response.ok || response.status === 304) return response;
      if (
        (response.status === 502 || response.status === 503 || response.status === 504)
        && attempt < retryDelaysMs.length
        && !init.signal?.aborted
      ) {
        await response.body?.cancel().catch(() => {});
        await new Promise(resolve => setTimeout(resolve, retryDelaysMs[attempt]!));
        continue;
      }
      const body = await response.json().catch(() => null);
      const error = body?.error ?? body;
      const details = { ...body?.details, ...error?.details };
      for (const field of ['retryAfterMs', 'headRevision', 'quota']) {
        const value = error?.[field] ?? body?.[field];
        if (value !== undefined) details[field] = value;
      }
      throw new ShelfError(response.status,
        typeof error === 'string' ? error : error?.code ?? 'unknown',
        error?.message ?? body?.message ?? response.statusText,
        details);
    }
  }

  async headBlob({ sha256 }: { sha256: string }) {
    try {
      await this.request('/blobs/' + digest(sha256), { method: 'HEAD' });
      return true;
    } catch (error) {
      if (error instanceof ShelfError && error.status === 404) return false;
      throw error;
    }
  }

  async uploadBlob({ sha256, body, contentType }: {
    sha256: string; body: Uint8Array; contentType?: string;
  }) {
    const response = await this.request('/blobs/' + digest(sha256), {
      method: 'PUT', body: Buffer.from(body),
      headers: { 'X-Content-SHA256': sha256, 'Content-Type': contentType ?? 'application/octet-stream' },
    });
    await response.body?.cancel();
  }

  private async prepare(files: readonly ShelfFile[], wire: readonly WireFile[]) {
    for (const file of files) path(file.path);
    let total = files.reduce((sum, file) => sum + Buffer.byteLength(file.data), 0);
    for (const file of wire) {
      path(file.path);
      if ((file.dataBase64 === undefined) === (file.blobSha256 === undefined)) {
        invalid('Expected exactly one file data source');
      }
      if (file.blobSha256 !== undefined) digest(file.blobSha256);
      else total += Buffer.byteLength(file.dataBase64!, 'base64');
    }
    const result: WireFile[] = [];
    for (const { data, ...meta } of files) {
      const body = Buffer.from(data);
      if (body.length > (this.options.inlineThresholdBytes ?? 1024 ** 2) || total > 4 * 1024 ** 2) {
        const sha256 = createHash('sha256').update(body).digest('hex');
        if (!await this.headBlob({ sha256 })) await this.uploadBlob({ ...meta, sha256, body });
        result.push({ ...meta, blobSha256: sha256 });
      } else {
        result.push({ ...meta, dataBase64: body.toString('base64') });
      }
    }
    return [...result, ...wire];
  }

  private async post(route: string, requestId: string, payload: object): Promise<ShelfWriteResult> {
    const response = await this.request(route, {
      method: 'POST', body: JSON.stringify(payload),
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': requestId },
    });
    return response.json();
  }

  async createProject({ requestId, title, scopePath, files = [], wireFiles = [] }: {
    requestId: string; title: string; scopePath?: string;
    files?: readonly ShelfFile[]; wireFiles?: readonly WireFile[];
  }) {
    identifier(requestId);
    return this.post('/projects', requestId, {
      title, ...(scopePath !== undefined && { scopePath: path(scopePath) }), files: await this.prepare(files, wireFiles),
    });
  }

  async commitEntry({ projectId, requestId, baseRevision, path: entry, content, beforePost }:
    Parameters<AgentShelf['commitEntry']>[0]): Promise<ShelfWriteResult> {
    identifier(requestId);
    const route = '/projects/' + identifier(projectId) + '/commits';
    const body = JSON.stringify({
      baseRevision: revision(baseRevision), puts: [{ path: path(entry), dataBase64: Buffer.from(content).toString('base64') }],
    });
    const headers = { 'Content-Type': 'application/json', 'Idempotency-Key': requestId };
    await beforePost();
    const response = await this.request(route, { method: 'POST', body, headers });
    const receipt = await response.json();
    const hasProject = receipt?.projectId !== undefined;
    if (receipt?.revision !== String(BigInt(baseRevision) + 1n) ||
        (hasProject && receipt.projectId !== projectId) ||
        (receipt.files === undefined ? !hasProject : !confirmsEntry(receipt.files, entry, content))) {
      throw new ShelfError(502, 'invalid_response', 'Invalid entry receipt');
    }
    return { projectId, revision: receipt.revision };
  }

  async commit({ projectId, requestId, baseRevision, puts = [], wirePuts = [], deletes = [], beforePost }: {
    projectId: string; requestId: string; baseRevision: string; puts?: readonly ShelfFile[];
    wirePuts?: readonly WireFile[]; deletes?: readonly string[]; beforePost?: () => void;
  }): Promise<ShelfWriteResult> {
    identifier(requestId);
    const route = '/projects/' + identifier(projectId) + '/commits';
    const body = JSON.stringify({
      baseRevision: revision(baseRevision), deletes: deletes.map(path), puts: await this.prepare(puts, wirePuts),
    });
    beforePost?.();
    const response = await this.request(route, {
      method: 'POST', body,
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': requestId },
    });
    const result = await response.json() as { projectId?: string; revision?: unknown };
    if (typeof result?.revision !== 'string') throw new ShelfError(502, 'invalid_response', 'Missing commit revision');
    return { projectId: result.projectId ?? projectId, revision: result.revision };
  }

  async listFiles(input: Project & { prefix?: string; recursive?: boolean; cursor?: string; limit?: number; signal?: AbortSignal }):
    Promise<{ files: ManifestFileEntry[]; revision: string; nextCursor?: string }> {
    const { prefix, recursive, cursor, limit } = input;
    if (prefix !== undefined) path(prefix);
    const response = await this.request(endpoint(input, '/files', { prefix, recursive, cursor, limit }), { signal: input.signal ?? null });
    const body = await response.json() as {
      revision?: unknown; nextCursor?: unknown; files?: unknown[]; entries?: Array<Record<string, unknown>>;
    };
    if (typeof body?.revision !== 'string') throw new ShelfError(502, 'invalid_response', 'Missing list revision');
    const files = Array.isArray(body.entries)
      ? body.entries.filter(entry => entry?.kind === 'file').map(normalizeManifestEntry)
      : Array.isArray(body.files)
      ? body.files.map(normalizeManifestEntry)
      : (() => { throw new ShelfError(502, 'invalid_response', 'Missing list entries'); })();
    return {
      files, revision: body.revision,
      ...(typeof body.nextCursor === 'string' && { nextCursor: body.nextCursor }),
    };
  }

  async statFile(input: FileRequest): Promise<ManifestFileEntry | null> {
    try {
      const response = await this.request(endpoint(input, '/file/metadata', { path: path(input.path) }));
      return normalizeManifestEntry(await response.json());
    } catch (error) {
      if ((input.revision === undefined || input.revision === 'head') && error instanceof ShelfError &&
          error.status === 404 && error.code === 'not_found') return null;
      throw error;
    }
  }

  async readFileStream(input: ReadRequest): Promise<ShelfReadResult> {
    const headers = new Headers();
    if (input.range) headers.set('Range', input.range);
    if (input.ifNoneMatch) headers.set('If-None-Match', input.ifNoneMatch);
    const response = await this.request(endpoint(input, '/file', { path: path(input.path) }), {
      headers, ...(input.signal && { signal: input.signal }),
    });
    const etag = response.headers.get('etag');
    const revision = response.headers.get('X-Shelf-Revision');
    if (response.status === 304) {
      return { status: 'not_modified', ...(etag && { etag }), ...(revision && { revision }) };
    }
    if (!response.body || !etag || !revision) {
      await response.body?.cancel();
      throw new ShelfError(502, 'invalid_response', 'Incomplete Shelf response');
    }
    const contentType = response.headers.get('content-type');
    const length = response.headers.get('content-length');
    return {
      status: 'ok', stream: response.body, revision, etag,
      ...(contentType && { contentType }), ...(length && { sizeBytes: Number(length) }),
    };
  }

  async readFileBytes(input: FileRequest & { signal?: AbortSignal }) {
    const result = await this.readFileStream(input);
    if (result.status !== 'ok') throw new ShelfError(502, 'invalid_response', 'Expected file data');
    return new Uint8Array(await new Response(result.stream).arrayBuffer());
  }
}
