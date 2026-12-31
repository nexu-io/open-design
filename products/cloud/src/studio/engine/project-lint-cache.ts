import { createHash } from 'node:crypto';
import { deserialize, serialize } from 'node:v8';
import type { AuthContext } from '../../contracts/auth.ts';
import { CloudError } from '../../contracts/errors.ts';
import type { ProjectFilesService } from '../../services/project-files-service.ts';
import { fileContentVersion } from '../etag.ts';
import type { VirtualFileRecord } from '../virtual-project-store.ts';
import type { DisklessLintSummary } from './lint-project.ts';
import { LINT_STAGE_TIMEOUT_MS, LintFailure, runProjectLint, withLintDeadline } from './lint-runner.ts';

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
const cache = new Map<string, Entry>();
const flights = new Map<string, Flight>();
const maxBytes = 16 * 1024 * 1024;
let cachedBytes = 0;

function remember(key: string, entry: Entry) {
  if (entry.bytes > maxBytes) return;
  const previous = cache.get(key);
  if (previous) {
    cache.delete(key);
    cachedBytes -= previous.bytes;
  }
  cache.set(key, entry);
  cachedBytes += entry.bytes;
  while (cache.size > 64 || cachedBytes > maxBytes) {
    const [oldest, removed] = cache.entries().next().value!;
    cache.delete(oldest);
    cachedBytes -= removed.bytes;
  }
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

async function join(key: string, flight: Flight, validate: (entry: Entry) => Promise<void>, signal?: AbortSignal) {
  flight.readers++;
  const stop = Promise.withResolvers<never>();
  const abort = () => stop.reject(new LintFailure('aborted'));
  signal?.addEventListener('abort', abort, { once: true });
  try {
    if (signal?.aborted) abort();
    const entry = await Promise.race([flight.result, stop.promise]);
    await Promise.race([validate(entry), stop.promise]);
    if (signal?.aborted) throw new LintFailure('aborted');
    remember(key, entry);
    return entry;
  } finally {
    signal?.removeEventListener('abort', abort);
    if (--flight.readers === 0 && flights.get(key) === flight) {
      flights.delete(key);
      flight.controller.abort();
    }
  }
}

export async function getProjectLint(files: ProjectFilesService, auth: AuthContext, projectId: string,
  options: { compositionPath?: string; signal?: AbortSignal; validate?: (revision: string) => Promise<void> } = {}) {
  // Include the index and revision checks in each caller's overall budget
  // for queueing, loading and execution, even when no worker is needed.
  return withLintDeadline(signal => lookup(files, auth, projectId, signal, options.compositionPath, options.validate),
    options.signal, 3 * LINT_STAGE_TIMEOUT_MS);
}

async function lookup(files: ProjectFilesService, auth: AuthContext, projectId: string, signal: AbortSignal,
  compositionPath?: string, validate?: (revision: string) => Promise<void>) {
  // listFiles checks project access for every caller, including hits and followers.
  // A snapshot-only port has no authoritative index for a cache lookup.
  const index = await files.listFiles?.(auth, projectId);
  signal.throwIfAborted();
  if (!index) {
    const entry = await compute(files, auth, projectId, compositionPath, undefined, signal);
    signal.throwIfAborted();
    await validate?.(entry.revision);
    return entry;
  }
  const digest = fingerprint(index);
  const key = JSON.stringify([auth.workspaceId, projectId, digest, compositionPath]);
  const cached = cache.get(key);
  if (cached) {
    await validate?.(cached.revision);
    signal.throwIfAborted();
    remember(key, cached);
    return cached;
  }
  let flight = flights.get(key);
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
    await validate?.(entry.revision);
  }, signal);
}
