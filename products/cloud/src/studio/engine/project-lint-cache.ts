import { createHash } from 'node:crypto';
import { deserialize, serialize } from 'node:v8';
import type { AuthContext } from '../../contracts/auth.ts';
import { CloudError } from '../../contracts/errors.ts';
import type { ProjectFilesService } from '../../services/project-files-service.ts';
import { fileContentVersion } from '../etag.ts';
import type { VirtualFileRecord } from '../virtual-project-store.ts';
import type { DisklessLintSummary } from './lint-project.ts';
import { LINT_STAGE_TIMEOUT_MS, runProjectLint, withLintDeadline } from './lint-runner.ts';

// Keep the cached decoder independent of the loader's auth and project references.
function motionReader(buffer: Buffer): Entry['motion'] {
  return () => deserialize(buffer);
}

interface Entry {
  revision: string;
  fullBody: string;
  fullEtag: string;
  findingsBody: string;
  findingsEtag: string;
  motion(): Pick<DisklessLintSummary, 'blocksRender' | 'errorCount' | 'warningCount' | 'diagnostics' | 'skippedLibraryFiles'>;
  bytes: number;
}

interface Flight {
  controller: AbortController;
  result: Promise<Entry>;
  readers: number;
}

// Share immutable response strings across both transports. Bound large reports
// separately from the entry count, accounting for two bytes per UTF-16 unit.
const cache = new Map<string, { entry: Entry; expiresAt: number; timer: NodeJS.Timeout }>();
// Match the preview document cache. Hits update LRU order without extending the TTL.
const ttlMs = 10 * 60_000;
const flights = new Map<string, Flight>();
const maxBytes = 16 * 1024 * 1024;
let cachedBytes = 0;

function forget(key: string) {
  const cached = cache.get(key);
  if (!cached) return;
  clearTimeout(cached.timer);
  cache.delete(key);
  cachedBytes -= cached.entry.bytes;
}

function remember(key: string, entry: Entry) {
  if (entry.bytes > maxBytes || cache.has(key)) return;
  const timer = setTimeout(forget, ttlMs, key);
  timer.unref();
  cache.set(key, { entry, expiresAt: Date.now() + ttlMs, timer });
  cachedBytes += entry.bytes;
  while (cache.size > 64 || cachedBytes > maxBytes) forget(cache.keys().next().value!);
}

function fingerprint(files: readonly VirtualFileRecord[]) {
  const hash = createHash('sha256');
  for (const f of [...files].sort((a, b) => a.path.localeCompare(b.path))) {
    // CAS digest or immutable patch ID, plus the complete metadata record.
    hash.update(JSON.stringify([f.path, f.blobScope, f.sha256, f.sizeBytes, f.mimeType, f.isText, f.updatedAt, f.metadata]));
  }
  return hash.digest('hex');
}

function changed(): never {
  throw new CloudError('VERSION_CONFLICT', 'The project changed during lint. Read it again.', { status: 409 });
}

async function compute(files: ProjectFilesService, auth: AuthContext, projectId: string,
  compositionPath: string | undefined, expected: string | undefined, signal?: AbortSignal): Promise<Entry> {
  let revision = '';
  const result = await runProjectLint(async active => {
    // Keep only the authorized inventory here. The worker caches requested text
    // and waits for each reply before it can request another blob.
    const virtual = await files.loadVirtualProject(auth, projectId, () => false, 0, active);
    if (expected !== undefined && fingerprint(virtual.listFiles()) !== expected) changed();
    revision = virtual.revision;
    return {
      listFiles: () => virtual.listFiles(),
      readText(path, signal) {
        const text = virtual.readText(path);
        if (text !== null) return text;
        const file = virtual.getFile(path);
        return file?.isText ? files.readTextBlob(auth.workspaceId, file.blobScope, file.sha256, signal) : null;
      },
    };
  }, compositionPath, signal);
  const fullBody = JSON.stringify(result);
  // Preserve the findings view's validator across edits with identical visible findings.
  const findings = result.findings.map(({ severity, message, file, fixHint, elementId }) => ({
    severity, message, file, fixHint, elementId,
  }));
  const findingsBody = JSON.stringify({ findings });
  // Preserve optional properties (including explicit undefined) for in-process
  // Motion consumers without letting them mutate another caller's diagnostics.
  const { blocksRender, errorCount, warningCount, diagnostics, skippedLibraryFiles } = result;
  const motion = serialize({ blocksRender, errorCount, warningCount, diagnostics, skippedLibraryFiles });
  return {
    revision, fullBody, findingsBody,
    fullEtag: fileContentVersion(fullBody), findingsEtag: fileContentVersion(findingsBody),
    motion: motionReader(motion),
    bytes: 2 * (fullBody.length + findingsBody.length) + motion.byteLength,
  };
}

async function join(key: string, flight: Flight, validate: (entry: Entry) => Promise<void>, signal: AbortSignal) {
  flight.readers++;
  const stop = Promise.withResolvers<never>();
  const abort = () => stop.reject(signal.reason);
  signal.addEventListener('abort', abort, { once: true });
  try {
    if (signal.aborted) abort();
    const entry = await Promise.race([flight.result, stop.promise]);
    await Promise.race([validate(entry), stop.promise]);
    signal.throwIfAborted();
    remember(key, entry);
    return entry;
  } finally {
    signal.removeEventListener('abort', abort);
    if (--flight.readers === 0 && flights.get(key) === flight) {
      flights.delete(key);
      flight.controller.abort(signal.reason);
    }
  }
}

export async function getProjectLint(files: ProjectFilesService, auth: AuthContext, projectId: string,
  options: {
    compositionPath?: string;
    signal?: AbortSignal;
    getProject?: () => Promise<{ revision: string; currentVersionId: string | null }>;
  } = {}) {
  // Include both Motion project reads and the file index in each caller's budget.
  return withLintDeadline(async signal => {
    const { getProject } = options;
    const project = await getProject?.();
    signal.throwIfAborted();
    const entry = await lookup(files, auth, projectId, signal, options.compositionPath, async snapshotRevision => {
      if (!getProject || !project) return;
      const current = await getProject();
      if ((snapshotRevision !== undefined && snapshotRevision !== project.revision) ||
          current.revision !== project.revision || current.currentVersionId !== project.currentVersionId) changed();
    });
    return { ...entry, revision: project?.revision ?? entry.revision, currentVersionId: project?.currentVersionId ?? null };
  }, options.signal, 3 * LINT_STAGE_TIMEOUT_MS);
}

async function lookup(files: ProjectFilesService, auth: AuthContext, projectId: string, signal: AbortSignal,
  compositionPath: string | undefined, validate: (snapshotRevision?: string) => Promise<void>) {
  // listFiles checks project access for every caller, including hits and followers.
  // A snapshot-only port has no authoritative index for a cache lookup.
  const index = await files.listFiles?.(auth, projectId);
  signal.throwIfAborted();
  if (!index) {
    const entry = await compute(files, auth, projectId, compositionPath, undefined, signal);
    signal.throwIfAborted();
    await validate(entry.revision);
    return entry;
  }
  const digest = fingerprint(index);
  const key = JSON.stringify([auth.workspaceId, projectId, digest, compositionPath]);
  const cached = cache.get(key);
  // Reused work can predate this caller's revision. The complete fingerprint
  // establishes identical inputs. Validate the caller's own version on both sides.
  if (cached && Date.now() < cached.expiresAt) {
    cache.delete(key);
    cache.set(key, cached);
    await validate();
    signal.throwIfAborted();
    return cached.entry;
  }
  if (cached) forget(key);
  let flight = flights.get(key);
  const joining = !!flight;
  if (!flight) {
    const controller = new AbortController();
    const result = compute(files, auth, projectId, compositionPath, digest, controller.signal);
    flight = { controller, result, readers: 0 };
    flights.set(key, flight);
  }
  return join(key, flight, async entry => {
    // Catch edits and metadata-only changes that landed while the worker ran.
    if (fingerprint(await files.listFiles(auth, projectId)) !== digest) changed();
    signal.throwIfAborted();
    await validate(joining ? undefined : entry.revision);
  }, signal);
}
