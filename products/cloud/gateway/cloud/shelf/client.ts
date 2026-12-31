/**
 * Shelf SDK client for the cloud game files (OPEND-6092).
 *
 * In the cloud, a game's files (code and assets) live in one Shelf project. The OpenGame Server creates the
 * project when the game is created and reads it after each Agent turn and for play; the Agent sandbox writes
 * it. Game metadata is a row of PostgreSQL's `games` table, and playtest screenshots and trailer files are kept in
 * the game's media project (`game-media.ts`), so the server needs no data disk (OPEND-6399).
 *
 * Configuration:
 * - `SHELF_BASE_URL`: the Shelf HTTP address, e.g. `http://amr-shelf.od-test.svc.cluster.local:18220`. Without it
 *   no client is created and games keep their files in the server data directory (`APP_DATA_DIR`), as before.
 * - `SHELF_SERVICE_TOKEN_FILE` or `SHELF_SERVICE_TOKEN`: the service token. During a rotation the value lists several
 *   tokens separated by commas (new first); the first one is sent. Shelf does not know users, so the server checks
 *   workspace ownership itself before every Shelf call.
 *
 * The variable names follow the Shelf integration guide, so the deployment configures them once for every caller.
 * The OpenGame api pod also needs the `od.powerformer.net/amr-client: "true"` label to pass Shelf's network policy.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { readFile } from 'node:fs/promises';
import type { ShelfClient } from '@powerformer-internal/shelf-sdk';
import { loadShelfSdkModule } from '../internal-sdk.ts';
import { runtimeEnv } from '../../../shared/runtime-env.ts';
import { gameServiceFetch } from './request-context.ts';

export type { ShelfClient };

// Source-only template checks and public source installations import this module without the optional SDK.
// Resolve the SDK's ESM import entry only when a caller actually needs Shelf; a missing SDK throws
// InternalSdkMissingError with installation guidance.
export function loadShelfSdk(): typeof import('@powerformer-internal/shelf-sdk') {
  return loadShelfSdkModule();
}

/** The game page every Shelf project must contain at its root; play starts here. */
export const SHELF_GAME_ENTRY = 'index.html';

/**
 * The folder of a game's Shelf project that holds what the user attached in the conversation (OPEND-6095). Pilot
 * reads attachments only from the project its session is bound to, so they are copied here before a turn. The
 * files are the user's material, not game output: the delivery check leaves them out.
 */
export const SHELF_ATTACHMENTS_DIR = '.openmotion/attachments';

export function shelfAddress(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env.SHELF_BASE_URL?.trim() || runtimeEnv.with(env).get('shelfUrl') || undefined;
}

/** The token to send: the first non-empty entry of a comma-separated list, so rotations need no code change. */
export function firstServiceToken(value: string | undefined): string | undefined {
  return value?.split(',').map(item => item.trim()).find(Boolean);
}

/** The `Authorization` header value for Shelf, read from the environment on every request. */
export function shelfAuthorization(env: NodeJS.ProcessEnv): () => Promise<string> {
  return async () => {
    const file = env.SHELF_SERVICE_TOKEN_FILE?.trim();
    const token = firstServiceToken(file ? await readFile(file, 'utf8') : env.SHELF_SERVICE_TOKEN);
    if (!token) throw new Error('Shelf service token is not configured (set SHELF_SERVICE_TOKEN_FILE or SHELF_SERVICE_TOKEN)');
    return `Bearer ${token}`;
  };
}

const DEFAULT_SHELF_CLIENT_TIMEOUT_MS = 180_000;

/** Timeout for Shelf HTTP/upload requests (overrides SDK default 30s for large library/game writes). */
function shelfTimeoutMs(env?: NodeJS.ProcessEnv): number {
  const configured = (env ? runtimeEnv.with(env) : runtimeEnv).number('shelfClientTimeoutMs');
  return configured !== undefined && Number.isFinite(configured) && configured > 0
    ? Math.floor(configured)
    : DEFAULT_SHELF_CLIENT_TIMEOUT_MS;
}

// The SDK's list input has no signal. Bind cancellation only to the current listing's HTTP requests,
// preserving the SDK timeout and the shared client's concurrent requests.
const listingSignal = new AsyncLocalStorage<AbortSignal>();
const shelfFetch: typeof fetch = (url, init) => {
  const signal = listingSignal.getStore();
  if (!signal) return gameServiceFetch(url, init);
  return gameServiceFetch(url, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, signal]) : signal });
};

/** Creates a client from the environment, or returns null when no Shelf address is configured. */
export function createGameShelfClient(env: NodeJS.ProcessEnv = process.env): ShelfClient | null {
  const baseUrl = shelfAddress(env);
  const timeoutMs = shelfTimeoutMs(env);
  if (env.SHELF_BASE_URL?.trim() && baseUrl) {
    return loadShelfSdk().createShelfClient({
      baseUrl,
      timeoutMs,
      fetch: shelfFetch,
      getAuthorization: shelfAuthorization(env),
    });
  }
  const token = runtimeEnv.with(env).get('shelfServiceToken');
  if (!baseUrl && !token) return null;
  if (!baseUrl || !token) throw new Error('Shelf requires both a service URL and a service token');
  return loadShelfSdk().createShelfClient({
    baseUrl,
    timeoutMs,
    fetch: shelfFetch,
    getAuthorization: () => `Bearer ${token}`,
  });
}

let shared: ShelfClient | null | undefined;

/** The process-wide client; created on first use. */
export function gameShelf(): ShelfClient | null {
  if (shared === undefined) shared = createGameShelfClient();
  return shared;
}

/** Replaces the process-wide client; tests pass a stand-in, `undefined` resets to the environment. */
export function setGameShelfForTesting(client: ShelfClient | null | undefined): void {
  shared = client;
}

/** The Shelf create request ID of a game: one project per game of one data directory, so a retried create never makes two. */
export function shelfProjectRequestId(ownerKey: string, gameId: string): string {
  return `og-game:${ownerKey}:${gameId}`;
}

export type ShelfFileEntry = { path: string; size: number; etag: string };

export function verifyShelfRevision(expected: string | undefined, actual: string): void {
  if (expected && expected !== actual) throw new (loadShelfSdk().ShelfError)('unavailable', 'Shelf did not return the requested revision.');
}

/** A file recorded at a revision, with the etag it had there when known. */
export type RecordedShelfFile = { projectId: string; path: string; revision?: string; etag?: string };

/**
 * Reads a file at the revision it was recorded at (OPEND-6655). Shelf prunes old revisions of a busy project, so when
 * that revision is gone and the file at the latest revision still has the recorded etag (the same bytes), the latest
 * revision is read instead. Without a recorded etag, or when the file changed since, the not-found error stands.
 * The result names the revision actually read, so further range reads of the same file can stay on it.
 */
export async function readRecordedShelfFile(
  client: Pick<ShelfClient, 'read'>,
  file: RecordedShelfFile,
  range?: string,
): Promise<Awaited<ReturnType<ShelfClient['read']>>> {
  const { projectId, path, revision, etag } = file;
  try {
    return await client.read({ projectId, path, ...(revision ? { revision } : {}), ...(range ? { range } : {}) });
  } catch (error) {
    const { ShelfError } = loadShelfSdk();
    if (!revision || !etag || !(error instanceof ShelfError) || error.code !== 'not_found') throw error;
    const latest = await client.read({ projectId, path, ...(range ? { range } : {}) }).catch((fallback: unknown) => {
      // A file deleted since keeps the original not-found; any other failure (Shelf unavailable) is reported as it is.
      throw fallback instanceof ShelfError && fallback.code === 'not_found' ? error : fallback;
    });
    if (latest.status === 'ok' && latest.etag === etag) return latest;
    throw error;
  }
}

/** Every file of a project, across list pages, sorted by path. */
export async function listShelfFiles(client: Pick<ShelfClient, 'list'>, projectId: string, signal?: AbortSignal, revision?: string, prefix?: string): Promise<ShelfFileEntry[]> {
  return (await listShelfFilesAt(client, projectId, signal, revision, prefix)).files;
}

/** A bounded listing could not establish a complete, coherent snapshot. No partial list is usable. */
export class ShelfListingTruncatedError extends Error {}

type ShelfListingLimits = { maxPages?: number; maxEntries?: number };

/** List the latest or a pinned revision. Only callers opting into limits get truncation errors. */
export async function listShelfFilesAt(
  client: Pick<ShelfClient, 'list'>,
  projectId: string,
  signal?: AbortSignal,
  revisionOrLimits?: string | ShelfListingLimits,
  prefix?: string,
): Promise<{ revision: string; files: ShelfFileEntry[] }> {
  const limits = typeof revisionOrLimits === 'object' ? revisionOrLimits : undefined;
  let revision = typeof revisionOrLimits === 'string' ? revisionOrLimits : undefined;
  const files: ShelfFileEntry[] = [];
  let cursor: string | undefined;
  const seen = new Set<string>();
  let entryCount = 0;
  do {
    signal?.throwIfAborted();
    if (limits?.maxPages !== undefined && seen.size >= limits.maxPages) {
      throw new ShelfListingTruncatedError('Shelf listing exceeded the page limit.');
    }
    const readPage = () => client.list({ projectId, recursive: true, revision, ...(prefix ? { prefix } : {}), ...(cursor ? { cursor } : {}) });
    const page = await (limits && signal ? listingSignal.run(signal, readPage) : readPage());
    if (limits) {
      signal?.throwIfAborted();
      if (!page.revision || (revision && revision !== page.revision)) {
        throw new ShelfListingTruncatedError('Shelf listing changed revision.');
      }
      entryCount += page.entries.length;
      if (limits.maxEntries !== undefined && entryCount > limits.maxEntries) {
        throw new ShelfListingTruncatedError('Shelf listing exceeded the entry limit.');
      }
    } else {
      verifyShelfRevision(revision, page.revision);
    }
    for (const entry of page.entries) {
      if (entry.kind === 'file') files.push({ path: entry.path, size: entry.size, etag: entry.etag });
    }
    revision ??= page.revision;
    cursor = page.nextCursor;
    if (cursor) {
      if (seen.has(cursor)) {
        const message = 'Shelf returned a repeated directory cursor.';
        if (limits) throw new ShelfListingTruncatedError(message);
        throw new (loadShelfSdk().ShelfError)('unavailable', message);
      }
      seen.add(cursor);
    }
  } while (cursor);
  return { revision: revision ?? '', files: files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)) };
}
