import { anySignal, timeoutSignal } from '@/lib/abort-signal';
import {
  type ShareComment,
  type ShareCommentCreateRequest,
  type ShareCommentListResponse,
  type ShareUrlParts,
  parseSharePath,
  buildSharePath,
} from '@/lib/share-contract.gen';
import type { ShareViewerStopReason } from '@/lib/share-stop-contract.gen';
import { normalizeShareStopReason } from '@/lib/shared-artifact-status';

export class ShareRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code?: string,
    readonly reason: ShareViewerStopReason = 'unspecified',
  ) {
    super(code ?? 'Share request failed');
  }
}

export type PublicSnapshot = {
  name: string;
  filePath: string;
  resourceUrl: string;
  snapshotSlug?: string;
  publishedAt?: number;
  version?: number;
};

export type PublicShareBundle = {
  snapshot: PublicSnapshot;
  comments: ShareCommentListResponse;
};

type MetaResponse = {
  publicToken: string;
  title: string;
  entryPath: string;
  generation: number;
  publishedAt: number;
  artifactUrl: string;
  filesCount: number;
};

const REQUEST_TIMEOUT_MS = 12_000;
const VISIBLE_POLL_INTERVAL_MS = 8_000;

const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

export function parseShareRequestError(
  status: number,
  body: unknown,
  field: 'code' | 'error',
): ShareRequestError {
  const code =
    record(body) && typeof body[field] === 'string'
      ? (body[field] as string)
      : record(body) && typeof body.error === 'string'
        ? (body.error as string)
        : undefined;
  const reason =
    status === 410 && code === 'SHARE_STOPPED' && record(body)
      ? normalizeShareStopReason(body.reason)
      : 'unspecified';
  return new ShareRequestError(status, code, reason);
}

function isComment(value: unknown): value is ShareComment {
  if (!record(value)) return false;
  return (
    typeof value.id === 'string' &&
    typeof value.seq === 'number' &&
    typeof value.note === 'string' &&
    typeof value.filePath === 'string' &&
    typeof value.elementId === 'string' &&
    typeof value.selector === 'string' &&
    typeof value.htmlHint === 'string' &&
    typeof value.isMine === 'boolean' &&
    typeof value.status === 'string' &&
    typeof value.createdAt === 'number' &&
    typeof value.updatedAt === 'number' &&
    record(value.author) &&
    typeof value.author.authorKey === 'string'
  );
}

function parseMeta(value: unknown, token: string): PublicSnapshot {
  if (!record(value)) throw new TypeError('Invalid share metadata');
  const data = value as Partial<MetaResponse>;
  if (
    data.publicToken !== token ||
    typeof data.title !== 'string' ||
    typeof data.entryPath !== 'string' ||
    !data.entryPath ||
    typeof data.generation !== 'number' ||
    !Number.isSafeInteger(data.generation) ||
    data.generation < 1 ||
    typeof data.artifactUrl !== 'string' ||
    !data.artifactUrl
  ) {
    throw new TypeError('Invalid share metadata');
  }
  return {
    name: data.title,
    filePath: data.entryPath,
    resourceUrl: data.artifactUrl,
    snapshotSlug: `${token}:v${data.generation}`,
    publishedAt: typeof data.publishedAt === 'number' ? data.publishedAt : Date.now(),
    version: data.generation,
  };
}

function parseCommentListResponse(value: unknown): ShareCommentListResponse & { generation?: number } {
  if (!record(value) || !Array.isArray(value.comments)) {
    throw new TypeError('Invalid share comments response');
  }
  const comments = value.comments.filter(isComment);
  const latestSeq = typeof value.latestSeq === 'number' && Number.isFinite(value.latestSeq) ? value.latestSeq : 0;
  const unresolvedTotal =
    typeof value.unresolvedTotal === 'number' && Number.isFinite(value.unresolvedTotal)
      ? value.unresolvedTotal
      : comments.filter(c => c.status !== 'resolved').length;
  const generation = typeof value.generation === 'number' ? value.generation : undefined;
  return { comments, latestSeq, unresolvedTotal, ...(generation !== undefined && { generation }) };
}

async function fetchJson(
  url: string,
  init: RequestInit,
  request: typeof fetch,
  signal?: AbortSignal,
): Promise<{ ok: boolean; status: number; body: unknown }> {
  const combined = signal ? anySignal([signal, timeoutSignal(REQUEST_TIMEOUT_MS)]) : timeoutSignal(REQUEST_TIMEOUT_MS);
  const response = await request(url, { ...init, signal: combined, cache: 'no-store' });
  const body = await response.json().catch(() => null);
  return { ok: response.ok, status: response.status, body };
}

async function readMeta(
  token: string,
  request: typeof fetch,
  signal?: AbortSignal,
): Promise<PublicSnapshot> {
  const { ok, status, body } = await fetchJson(
    `/api/design/shares/${encodeURIComponent(token)}/meta`,
    { method: 'GET', credentials: 'omit', headers: { Accept: 'application/json' } },
    request,
    signal,
  );
  if (!ok) throw parseShareRequestError(status, body, 'error');
  return parseMeta(body, token);
}

async function readComments(
  token: string,
  filePath: string,
  request: typeof fetch,
  signal?: AbortSignal,
): Promise<ShareCommentListResponse & { generation?: number }> {
  const params = new URLSearchParams({ filePath });
  const { ok, status, body } = await fetchJson(
    `/api/design/shares/${encodeURIComponent(token)}/comments?${params.toString()}`,
    { method: 'GET', credentials: 'same-origin', headers: { Accept: 'application/json' } },
    request,
    signal,
  );
  if (!ok) throw parseShareRequestError(status, body, 'code');
  return parseCommentListResponse(body);
}

export async function readLatestShareBundle(
  pair: ShareUrlParts,
  options: { fetch?: typeof fetch; signal?: AbortSignal } = {},
): Promise<PublicShareBundle> {
  const request = options.fetch ?? fetch;
  const snapshot = await readMeta(pair.slug, request, options.signal);
  const comments = await readComments(pair.slug, snapshot.filePath, request, options.signal);
  return {
    snapshot,
    comments: {
      comments: comments.comments,
      latestSeq: comments.latestSeq,
      unresolvedTotal: comments.unresolvedTotal,
    },
  };
}

export async function recoverInitialShareFrame(
  pair: ShareUrlParts,
  snapshot: PublicSnapshot,
  signal: AbortSignal,
  options: { fetch?: typeof fetch; onNewer?: () => void } = {},
): Promise<PublicShareBundle | null> {
  const request = options.fetch ?? fetch;
  const latest = await readMeta(pair.slug, request, signal);
  if (signal.aborted) return null;
  if ((latest.version ?? 0) <= (snapshot.version ?? 0) || latest.snapshotSlug === snapshot.snapshotSlug) {
    return null;
  }
  options.onNewer?.();
  const bundle = await readLatestShareBundle(pair, { signal, fetch: request });
  if (signal.aborted || (bundle.snapshot.version ?? 0) <= (snapshot.version ?? 0)) return null;
  return bundle;
}

export async function submitShareComment(
  pair: ShareUrlParts,
  input: ShareCommentCreateRequest,
  signal: AbortSignal,
): Promise<ShareComment> {
  const payload = {
    note: input.note,
    filePath: input.filePath,
    elementId: input.elementId,
    selector: input.selector,
    htmlHint: input.htmlHint,
    ...(input.position ? { position: input.position } : {}),
    ...(input.expectedVersion !== undefined ? { generation: input.expectedVersion } : {}),
  };
  const response = await fetch(`/api/design/shares/${encodeURIComponent(pair.slug)}/comments`, {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
    signal,
  });
  const value: unknown = await response.json().catch(() => null);
  if (!response.ok) throw parseShareRequestError(response.status, value, 'code');
  if (!record(value) || !isComment(value.comment)) {
    throw new TypeError('Invalid comment response');
  }
  return value.comment;
}

type ReadCallbacks = {
  snapshot: (snapshot: PublicSnapshot) => void;
  comments: (comments: ShareCommentListResponse, confirmed?: boolean) => void;
  error: (error: unknown) => void;
  commentsUnavailable?: (retry: () => void, validatedComments?: boolean) => void;
  commentsRetrying?: (retrying: boolean) => void;
  newVersion?: (metadata: { version: number; snapshotSlug: string }) => void;
  reloadRequired?: () => void;
};

type ReadOptions = {
  fetch?: typeof fetch;
  visible?: () => boolean;
  subscribeVisibility?: (callback: () => void) => () => void;
  initialSnapshot?: PublicSnapshot;
  initialComments?: ShareCommentListResponse;
};

export type ShareReadHandle = (() => void) & {
  refresh: (created?: ShareComment) => void;
};

export function startShareRead(
  pair: ShareUrlParts,
  callbacks: ReadCallbacks,
  options: ReadOptions = {},
): ShareReadHandle {
  const handle = (stop: () => void, refresh: ShareReadHandle['refresh']): ShareReadHandle =>
    Object.assign(stop, { refresh });

  const parsed = parseSharePath(buildSharePath(pair));
  if (!parsed || parsed.slug !== pair.slug) {
    callbacks.error(new ShareRequestError(404, 'SHARE_NOT_FOUND'));
    return handle(() => {}, () => {});
  }

  const request = options.fetch ?? fetch;
  const abort = new AbortController();
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inFlight = false;
  let loadedSnapshot: PublicSnapshot | null = options.initialSnapshot ?? null;
  let validatedComments = Boolean(options.initialComments);
  let commentCache = new Map<string, ShareComment>(
    (options.initialComments?.comments ?? []).map(c => [c.id, c]),
  );
  let latestSeq = options.initialComments?.latestSeq ?? 0;

  const emitCache = (confirmed: boolean, unresolvedTotal?: number) => {
    const list = [...commentCache.values()];
    callbacks.comments(
      {
        comments: list,
        latestSeq,
        unresolvedTotal: unresolvedTotal ?? list.filter(c => c.status !== 'resolved').length,
      },
      confirmed,
    );
  };

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const scheduleNext = () => {
    clearTimer();
    if (stopped) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    timer = setTimeout(() => {
      void pull(false);
    }, VISIBLE_POLL_INTERVAL_MS);
  };

  async function pull(isRetry: boolean) {
    if (stopped || inFlight) return;
    inFlight = true;
    if (isRetry) callbacks.commentsRetrying?.(true);
    try {
      if (!loadedSnapshot) {
        const snap = await readMeta(pair.slug, request, abort.signal);
        if (stopped) return;
        loadedSnapshot = snap;
        callbacks.snapshot(snap);
      }
      const next = await readComments(pair.slug, loadedSnapshot.filePath, request, abort.signal);
      if (stopped) return;
      if (
        next.generation !== undefined &&
        loadedSnapshot.version !== undefined &&
        next.generation > loadedSnapshot.version
      ) {
        callbacks.newVersion?.({
          version: next.generation,
          snapshotSlug: `${pair.slug}:v${next.generation}`,
        });
      }
      commentCache = new Map(next.comments.map(c => [c.id, c]));
      latestSeq = next.latestSeq;
      validatedComments = true;
      callbacks.commentsRetrying?.(false);
      emitCache(true, next.unresolvedTotal);
    } catch (err) {
      if (stopped || abort.signal.aborted) return;
      callbacks.commentsRetrying?.(false);
      if (err instanceof ShareRequestError && (err.status === 404 || err.status === 410)) {
        stopped = true;
        clearTimer();
        callbacks.error(err);
        return;
      }
      if (!loadedSnapshot) {
        callbacks.error(err);
        return;
      }
      callbacks.commentsUnavailable?.(() => {
        void pull(true);
      }, validatedComments);
    } finally {
      inFlight = false;
      if (!stopped) scheduleNext();
    }
  }

  const onVisibilityChange = () => {
    if (stopped) return;
    if (document.visibilityState === 'visible') {
      void pull(false);
    } else {
      clearTimer();
    }
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  if (loadedSnapshot) {
    callbacks.snapshot(loadedSnapshot);
    if (options.initialComments) emitCache(true, options.initialComments.unresolvedTotal);
    scheduleNext();
  } else {
    void pull(false);
  }

  return handle(
    () => {
      stopped = true;
      clearTimer();
      abort.abort();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
    },
    (created?: ShareComment) => {
      if (stopped) return;
      if (created) {
        commentCache.set(created.id, created);
        latestSeq = Math.max(latestSeq, created.seq);
        emitCache(false);
      }
      void pull(false);
    },
  );
}
