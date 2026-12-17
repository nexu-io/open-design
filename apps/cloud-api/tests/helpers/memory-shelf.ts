import { createHash } from 'node:crypto';
import type { ManifestFileEntry } from '../../src/db/types.js';
import { ShelfClient, type ShelfWriteResult, type WireFile } from '../../src/shelf/client.js';

type Snapshot = Map<string, ManifestFileEntry>;
type History = { head: number; revisions: Map<string, Snapshot> };

function hash(data: Uint8Array) {
  return createHash('sha256').update(data).digest('hex');
}

function failure(status: number, code: string, details = {}) {
  return Response.json({ error: { code, details } }, { status });
}

export function createMemoryShelf() {
  const blobs = new Map<string, Uint8Array>();
  const projects = new Map<string, History>();
  const locks = new Map<string, number>();
  const requests = new Map<string, object>();

  // Only collect blobs no longer referenced by any retained snapshot, including forks.
  function purgeRevision(projectId: string, revision: string) {
    const project = projects.get(projectId);
    if (!project || revision === String(project.head)) return;
    const removed = project.revisions.get(revision);
    if (!removed) return;
    project.revisions.delete(revision);
    const candidates = new Set([...removed.values()].map(file => file.blobSha256));
    for (const history of projects.values()) {
      for (const snapshot of history.revisions.values()) {
        for (const file of snapshot.values()) candidates.delete(file.blobSha256);
      }
    }
    for (const sha of candidates) blobs.delete(sha);
  }

  const transport: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    request.signal.throwIfAborted();
    const { pathname, searchParams } = new URL(request.url);
    const [, , resource, id, action] = pathname.split('/').map(decodeURIComponent);
    if (resource === 'blobs' && id) {
      if (request.method === 'HEAD') return new Response(null, { status: blobs.has(id) ? 200 : 404 });
      const data = new Uint8Array(await request.arrayBuffer());
      if (hash(data) !== id) return failure(400, 'invalid_request');
      blobs.set(id, data);
      return new Response(null, { status: 204 });
    }

    const missing = () => failure(404, 'not_found');
    if (request.method === 'POST') {
      const payload = await request.json();
      const key = pathname + ':' + request.headers.get('Idempotency-Key');
      const previous = requests.get(key);
      if (previous) return Response.json(previous);
      const projectId = id ?? 'project-' + (projects.size + 1);
      const history: History | undefined = id ? projects.get(id) : { head: 0, revisions: new Map() };
      if (!history) return missing();
      if (locks.has(projectId)) return failure(423, 'locked', { retryAfterMs: locks.get(projectId) });
      const headRevision = String(history.head);
      if (id && payload.baseRevision !== headRevision) {
        return failure(409, 'revision_conflict', { headRevision });
      }
      const snapshot: Snapshot = new Map(history.revisions.get(headRevision));
      const pending = new Map<string, Uint8Array>();
      for (const path of payload.deletes ?? []) snapshot.delete(path);
      const puts: WireFile[] = id ? payload.puts : payload.files;
      for (const { path, dataBase64, blobSha256, contentType } of puts) {
        const data = dataBase64 === undefined ? blobs.get(blobSha256!) : Buffer.from(dataBase64, 'base64');
        if (!data) return missing();
        const sha = blobSha256 ?? hash(data);
        pending.set(sha, data);
        snapshot.set(path, { path, blobSha256: sha, sizeBytes: data.length, ...(contentType && { contentType }) });
      }
      for (const [sha, data] of pending) blobs.set(sha, data);
      const revision = String(++history.head);
      history.revisions.set(revision, snapshot);
      projects.set(projectId, history);
      purgeRevision(projectId, String(history.head - 100));
      const toWireMeta = (f: ManifestFileEntry) => ({
        path: f.path, size: f.sizeBytes, etag: '"sha256:' + f.blobSha256 + '"',
        ...(f.contentType && { contentType: f.contentType }),
      });
      const result = id
        ? { revision, files: [...snapshot.values()].map(toWireMeta) }
        : { projectId, revision };
      requests.set(key, result);
      return Response.json(result);
    }

    const history = id && projects.get(id);
    if (!history) return missing();
    const revision = searchParams.get('revision') ?? String(history.head);
    const snapshot = history.revisions.get(revision);
    if (!snapshot) return missing();
    const toWireMeta = (f: ManifestFileEntry) => ({
      path: f.path, size: f.sizeBytes, etag: '"sha256:' + f.blobSha256 + '"',
      ...(f.contentType && { contentType: f.contentType }),
    });
    if (action === 'files') {
      const prefix = searchParams.get('prefix') ?? '';
      const recursive = searchParams.get('recursive') !== 'false';
      const start = Number(searchParams.get('cursor') ?? 0);
      const limit = Number(searchParams.get('limit') ?? 1000);
      const files = [...snapshot.values()]
        .filter(({ path }) => path.startsWith(prefix) &&
          (recursive || !path.slice(prefix.length).replace(/^\//, '').includes('/')))
        .sort((a, b) => a.path < b.path ? -1 : 1);
      const end = start + limit;
      return Response.json({
        entries: files.slice(start, end).map(f => ({ kind: 'file', ...toWireMeta(f) })),
        revision, ...(end < files.length && { nextCursor: String(end) }),
      });
    }
    const file = snapshot.get(searchParams.get('path') ?? '');
    if (!file) return missing();
    if (pathname.endsWith('/metadata')) return Response.json(toWireMeta(file));
    const data = blobs.get(file.blobSha256);
    if (!data) return missing();
    const etag = '"sha256:' + file.blobSha256 + '"';
    const headers = new Headers({ etag, 'X-Shelf-Revision': revision });
    if (request.headers.get('If-None-Match') === etag) return new Response(null, { status: 304, headers });
    const range = request.headers.get('Range');
    let start = 0;
    let end = data.length;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!match) return failure(416, 'invalid_range');
      start = match[1] ? Number(match[1]) : Math.max(0, end - Number(match[2]));
      if (match[1] && match[2]) end = Math.min(end, Number(match[2]) + 1);
      if (start >= end) return failure(416, 'invalid_range');
    }
    if (file.contentType) headers.set('Content-Type', file.contentType);
    headers.set('Content-Length', String(end - start));
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        request.signal.throwIfAborted();
        const next = Math.min(end, start + 65536);
        if (next > start) controller.enqueue(Uint8Array.from(data.subarray(start, next)));
        start = next;
        if (start === end) controller.close();
      },
    });
    return new Response(stream, { status: range ? 206 : 200, headers });
  };

  return Object.assign(new ShelfClient({ baseUrl: 'http://memory.invalid', fetch: transport }), {
    blobs, purgeRevision,
    lockProject(projectId: string, retryAfterMs = 1000) { locks.set(projectId, retryAfterMs); },
    unlockProject(projectId: string) { locks.delete(projectId); },
  });
}
