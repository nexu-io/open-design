import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type {
  DesignCommentRecord,
  DesignPublicationRecord,
  Queryable,
  ShareStopReason,
} from '../db/types.js';
import {
  extractClientIp,
  type ShareAuthService,
} from '../share-auth/service.js';
import type { DesignBackendMetrics, ShareStopSurface } from '../observability/metrics.js';
import { isValidShareCommentContent } from './bridge/share-comment-content.js';

const MAX_COMMENT_BODY_JSON_BYTES = 16 * 1024;
const MAX_COMMENT_NOTE_UTF8_BYTES = 4000;
const MAX_SELECTOR_LENGTH = 512;
const MAX_ELEMENT_ID_LENGTH = 256;
const MAX_HTML_HINT_LENGTH = 512;
const MAX_LIST_LIMIT = 200;
const COMMENT_POST_LIMIT_PER_USER_PER_MIN = 20;
const COMMENT_POST_LIMIT_PER_IP_PER_MIN = 60;

export interface PublicSharePosition {
  left: number;
  top: number;
  width: number;
  height: number;
  viewportWidth: number;
  viewportHeight: number;
}

export interface PublicShareCommentDto {
  id: string;
  seq: number;
  author: {
    kind: 'member' | 'user';
    authorKey: string;
    displayName?: string;
    avatarUrl?: string;
  };
  isMine: boolean;
  note: string;
  filePath: string;
  elementId: string;
  selector: string;
  htmlHint: string;
  anchoredVersion?: number;
  position?: PublicSharePosition;
  status: 'open' | 'pending_review' | 'resolved';
  createdAt: number;
  updatedAt: number;
}

export interface PublicShareMetaDto {
  publicToken: string;
  title: string;
  entryPath: string;
  generation: number;
  publishedAt: number;
  artifactUrl: string;
  filesCount: number;
}

export interface PublicShareApiDeps {
  db: Queryable;
  shareAuth: ShareAuthService;
  previewPublicOrigin: string;
  shareShellOrigin: string;
  now?: () => Date;
  metrics?: DesignBackendMetrics;
}

class CommentRateLimiter {
  private readonly buckets = new Map<string, number[]>();
  constructor(private readonly limit: number, private readonly windowMs: number) {}

  retryAfterSeconds(key: string, nowMs: number): number {
    const cutoff = nowMs - this.windowMs;
    const hits = (this.buckets.get(key) ?? []).filter(ts => ts > cutoff);
    if (hits.length >= this.limit) {
      this.buckets.set(key, hits);
      return Math.max(1, Math.ceil((hits[0]! + this.windowMs - nowMs) / 1000));
    }
    hits.push(nowMs);
    this.buckets.set(key, hits);
    if (this.buckets.size > 10_000) {
      for (const [k, ts] of this.buckets) {
        if (!ts.some(t => t > cutoff)) this.buckets.delete(k);
      }
    }
    return 0;
  }
}

const userRateLimiter = new CommentRateLimiter(COMMENT_POST_LIMIT_PER_USER_PER_MIN, 60_000);
const ipRateLimiter = new CommentRateLimiter(COMMENT_POST_LIMIT_PER_IP_PER_MIN, 60_000);

function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

export function normalizeShareStopReason(raw: unknown): ShareStopReason {
  if (
    raw === 'stopped_by_owner' ||
    raw === 'removed_from_share' ||
    raw === 'workspace_deleted' ||
    raw === 'moved_workspace'
  ) {
    return raw;
  }
  return 'unspecified';
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function isValidPosition(value: unknown): value is PublicSharePosition {
  const p = asRecord(value);
  if (!p) return false;
  const { left, top, width, height, viewportWidth, viewportHeight } = p;
  if (
    typeof left !== 'number' || !Number.isFinite(left) ||
    typeof top !== 'number' || !Number.isFinite(top) ||
    typeof width !== 'number' || !Number.isFinite(width) ||
    typeof height !== 'number' || !Number.isFinite(height) ||
    typeof viewportWidth !== 'number' || !Number.isFinite(viewportWidth) ||
    typeof viewportHeight !== 'number' || !Number.isFinite(viewportHeight)
  ) {
    return false;
  }
  return (
    left >= 0 && left <= 1_000_000 &&
    top >= 0 && top <= 1_000_000 &&
    width > 0 && width <= 1_000_000 &&
    height > 0 && height <= 1_000_000 &&
    viewportWidth > 0 && viewportWidth <= 32_768 &&
    viewportHeight > 0 && viewportHeight <= 32_768 &&
    left + width <= viewportWidth + 1 &&
    top + height <= viewportHeight + 1
  );
}

function extractSharePosition(anchor: Record<string, unknown>): PublicSharePosition | undefined {
  const pos = asRecord(anchor.position);
  if (!pos) return undefined;
  const viewport = asRecord(anchor.viewport);
  const left = typeof pos.left === 'number' ? pos.left : typeof pos.x === 'number' ? pos.x : undefined;
  const top = typeof pos.top === 'number' ? pos.top : typeof pos.y === 'number' ? pos.y : undefined;
  const width = typeof pos.width === 'number' ? pos.width : undefined;
  const height = typeof pos.height === 'number' ? pos.height : undefined;
  const viewportWidth =
    typeof pos.viewportWidth === 'number'
      ? pos.viewportWidth
      : typeof viewport?.width === 'number'
        ? viewport.width
        : undefined;
  const viewportHeight =
    typeof pos.viewportHeight === 'number'
      ? pos.viewportHeight
      : typeof viewport?.height === 'number'
        ? viewport.height
        : undefined;
  if (
    left === undefined || top === undefined ||
    width === undefined || height === undefined ||
    viewportWidth === undefined || viewportHeight === undefined
  ) {
    return undefined;
  }
  const candidate: PublicSharePosition = {
    left: Math.max(0, left),
    top: Math.max(0, top),
    width: Math.max(1, width),
    height: Math.max(1, height),
    viewportWidth,
    viewportHeight,
  };
  return isValidPosition(candidate) ? candidate : undefined;
}

function projectPublicComment(
  row: DesignCommentRecord,
  viewerAppUserId: string | null,
  shareAuth: ShareAuthService,
): PublicShareCommentDto | null {
  // Never expose internal Studio review comments (`editor`, `legacy_import`) on public share pages (OPEND-8972).
  if (row.source !== 'public_share') return null;

  const anchor = asRecord(row.anchor) ?? {};
  const elementObj = asRecord(anchor.element);
  const selector =
    (typeof anchor.selector === 'string' && anchor.selector.trim()) ||
    (typeof elementObj?.selector === 'string' && elementObj.selector.trim()) ||
    '';
  const elementId =
    (typeof anchor.elementId === 'string' && anchor.elementId.trim()) ||
    (typeof elementObj?.elementId === 'string' && elementObj.elementId.trim()) ||
    selector;
  // Project-level or unanchored notes without a DOM selector cannot drop a pin on the share page.
  if (!selector || selector === 'body') return null;

  const htmlHint =
    (typeof anchor.htmlHint === 'string' && anchor.htmlHint.slice(0, MAX_HTML_HINT_LENGTH)) ||
    (typeof anchor.label === 'string' && anchor.label.slice(0, MAX_HTML_HINT_LENGTH)) ||
    '';
  const position = extractSharePosition(anchor);
  const createdMs = row.created_at instanceof Date ? row.created_at.getTime() : new Date(row.created_at).getTime();
  const updatedMs = row.updated_at instanceof Date ? row.updated_at.getTime() : new Date(row.updated_at).getTime();
  const isExternal = row.source === 'public_share' || row.author_member_id.startsWith('external:');
  const authorKey = shareAuth.authorKeyForAppUser(row.author_app_user_id || row.author_member_id);
  const anchoredGen =
    typeof row.anchored_generation === 'number' && row.anchored_generation > 0
      ? row.anchored_generation
      : typeof anchor.shareGeneration === 'number' && anchor.shareGeneration > 0
        ? anchor.shareGeneration
        : undefined;

  return {
    id: row.comment_id,
    seq: Number(row.seq ?? 0),
    author: {
      kind: isExternal ? 'user' : 'member',
      authorKey,
      ...(row.author_display_name ? { displayName: row.author_display_name } : {}),
      ...(row.author_avatar_url ? { avatarUrl: row.author_avatar_url } : {}),
    },
    isMine: Boolean(viewerAppUserId && row.author_app_user_id === viewerAppUserId),
    note: row.body,
    filePath: row.file_path,
    elementId,
    selector,
    htmlHint,
    ...(anchoredGen !== undefined && { anchoredVersion: anchoredGen }),
    ...(position && { position }),
    status: row.status,
    createdAt: Number.isFinite(createdMs) ? createdMs : Date.now(),
    updatedAt: Number.isFinite(updatedMs) ? updatedMs : Date.now(),
  };
}

type PublicPublicationRow = Pick<
  DesignPublicationRecord,
  | 'publication_id'
  | 'project_id'
  | 'workspace_id'
  | 'public_token'
  | 'status'
  | 'stop_reason'
  | 'generation'
  | 'title'
  | 'entry_path'
  | 'source_revision'
  | 'files_manifest'
  | 'published_at'
>;

async function loadPublicationByToken(
  db: Queryable,
  publicToken: string,
): Promise<PublicPublicationRow | null> {
  const result = await db.query<PublicPublicationRow>(
    `SELECT pub.publication_id, pub.project_id, pub.workspace_id, pub.public_token, pub.status,
            pub.stop_reason, pub.generation, pub.title, pub.entry_path, pub.source_revision,
            pub.files_manifest, pub.published_at
     FROM design_publications pub
     WHERE pub.public_token = $1
       AND EXISTS (
         SELECT 1 FROM design_projects p
         WHERE p.project_id = pub.project_id
           AND p.workspace_id = pub.workspace_id
           AND p.deleted_at IS NULL
       )`,
    [publicToken],
  );
  return result.rows[0] ?? null;
}

/**
 * Look up a migrated legacy share URL (`/artifact/:projectId/:slug`) and return its
 * canonical new `public_token` for 302 redirection.
 */
export async function resolveLegacyShareRedirect(
  db: Queryable,
  legacyProjectId: string,
  legacySlug: string,
): Promise<{ publicToken: string; status: 'active' | 'stopped' } | null> {
  if (!legacyProjectId.trim() || !legacySlug.trim()) return null;
  const result = await db.query<{ public_token: string; status: 'active' | 'stopped' }>(
    `SELECT pub.public_token, pub.status
     FROM design_publications pub
     WHERE pub.legacy_project_id = $1
       AND pub.legacy_slug = $2
       AND pub.public_token NOT LIKE 'revoked:%'
       AND EXISTS (
         SELECT 1 FROM design_projects p
         WHERE p.project_id = pub.project_id
           AND p.workspace_id = pub.workspace_id
           AND p.deleted_at IS NULL
       )`,
    [legacyProjectId.trim(), legacySlug.trim()],
  );
  const row = result.rows[0];
  return row ? { publicToken: row.public_token, status: row.status } : null;
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown> | 'too_large' | 'invalid'> {
  const ct = req.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase();
  if (ct !== 'application/json') return 'invalid';
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > MAX_COMMENT_BODY_JSON_BYTES) {
      req.resume();
      return 'too_large';
    }
    chunks.push(buf);
  }
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return asRecord(parsed) ?? 'invalid';
  } catch {
    return 'invalid';
  }
}

export async function handlePublicShareApiRequest(
  req: IncomingMessage,
  res: ServerResponse,
  deps: PublicShareApiDeps,
): Promise<boolean> {
  const rawUrl = req.url ?? '/';
  const pathname = rawUrl.split('?', 1)[0] ?? '/';
  const match = /^\/api\/design\/shares\/([\w-]{32})\/(meta|comments)$/.exec(pathname);
  if (!match) return false;

  const token = match[1]!;
  const endpoint = match[2]!;
  const surface: ShareStopSurface = endpoint === 'meta' ? 'meta' : 'comments';
  const url = new URL(rawUrl, deps.shareShellOrigin);
  const now = deps.now ?? (() => new Date());

  try {
    const pub = await loadPublicationByToken(deps.db, token);
    if (!pub) {
      deps.metrics?.recordPublicShareAccess({ surface, outcome: 'not_found', failureCode: 'not_found' });
      sendJson(res, 404, { code: 'SHARE_NOT_FOUND', error: 'SHARE_NOT_FOUND' });
      return true;
    }
    if (pub.status === 'stopped') {
      deps.metrics?.recordPublicShareAccess({
        surface,
        outcome: 'blocked_stopped',
        failureCode: 'publication_stopped',
      });
      deps.metrics?.recordShareStopEnforcement({ surface, statusCode: 410 });
      sendJson(res, 410, {
        code: 'SHARE_STOPPED',
        error: 'SHARE_STOPPED',
        reason: normalizeShareStopReason(pub.stop_reason),
      });
      return true;
    }
    if (pub.status !== 'active') {
      deps.metrics?.recordShareStopEnforcement({ surface, statusCode: 200, outcome: 'leaked' });
    }

    if (endpoint === 'meta') {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.setHeader('Allow', 'GET, HEAD');
        sendJson(res, 405, { code: 'METHOD_NOT_ALLOWED' });
        return true;
      }
      const encodedEntry = pub.entry_path.split('/').map(encodeURIComponent).join('/');
      const publishedMs =
        pub.published_at instanceof Date ? pub.published_at.getTime() : new Date(pub.published_at).getTime();
      const payload: PublicShareMetaDto = {
        publicToken: pub.public_token,
        title: pub.title,
        entryPath: pub.entry_path,
        generation: pub.generation,
        publishedAt: Number.isFinite(publishedMs) ? publishedMs : Date.now(),
        artifactUrl: `${deps.previewPublicOrigin}/p/${pub.public_token}/v${pub.generation}/${encodedEntry}?commentBridge=1`,
        filesCount: Array.isArray(pub.files_manifest) ? pub.files_manifest.length : 1,
      };
      if (req.method === 'HEAD') {
        res.statusCode = 200;
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end();
        deps.metrics?.recordPublicShareAccess({ surface, outcome: 'success', failureCode: 'none' });
        return true;
      }
      sendJson(res, 200, payload);
      deps.metrics?.recordPublicShareAccess({ surface, outcome: 'success', failureCode: 'none' });
      return true;
    }

    // endpoint === 'comments'
    if (req.method === 'GET') {
      const requestedFile = url.searchParams.get('filePath')?.trim() || pub.entry_path;
      const manifestHasFile =
        Array.isArray(pub.files_manifest) && pub.files_manifest.some(f => f.path === requestedFile);
      if (!manifestHasFile) {
        sendJson(res, 404, { code: 'FILE_NOT_FOUND', error: 'FILE_NOT_FOUND' });
        return true;
      }
      const afterSeqParam = url.searchParams.get('afterSeq');
      let afterSeq = 0;
      if (afterSeqParam !== null && afterSeqParam !== '') {
        if (!/^\d+$/.test(afterSeqParam)) {
          sendJson(res, 400, { code: 'INVALID_ARGUMENT', error: 'Invalid afterSeq' });
          return true;
        }
        afterSeq = Number(afterSeqParam);
      }
      const limitParam = url.searchParams.get('limit');
      const limit = limitParam && /^\d+$/.test(limitParam)
        ? Math.max(1, Math.min(MAX_LIST_LIMIT, Number(limitParam)))
        : MAX_LIST_LIMIT;

      const viewer = await deps.shareAuth.resolveShareSession(req.headers);
      const viewerAppUserId = viewer?.appUserId ?? null;

      const { rows } = await deps.db.query<DesignCommentRecord>(
        `SELECT comment_id, project_id, author_app_user_id, author_member_id, author_display_name,
                file_path, anchor, body, status, shelf_revision, seq, anchored_generation, source,
                author_avatar_url, created_at, updated_at
         FROM design_project_comments
         WHERE project_id = $1 AND file_path = $2 AND seq > $3 AND source = 'public_share'
         ORDER BY seq ASC, created_at ASC
         LIMIT $4`,
        [pub.project_id, requestedFile, afterSeq, limit],
      );

      const projected: PublicShareCommentDto[] = [];
      for (const row of rows) {
        const dto = projectPublicComment(row, viewerAppUserId, deps.shareAuth);
        if (dto) projected.push(dto);
      }

      const totals = await deps.db.query<{ latest_seq: string | number | null; unresolved_total: string | number }>(
        `SELECT COALESCE(MAX(seq), 0) AS latest_seq,
                SUM(CASE WHEN status <> 'resolved' THEN 1 ELSE 0 END) AS unresolved_total
         FROM design_project_comments
         WHERE project_id = $1 AND file_path = $2 AND source = 'public_share'`,
        [pub.project_id, requestedFile],
      );
      const latestSeq = Number(totals.rows[0]?.latest_seq ?? 0);
      const unresolvedTotal = Number(totals.rows[0]?.unresolved_total ?? 0);

      sendJson(res, 200, {
        comments: projected,
        latestSeq,
        unresolvedTotal,
        generation: pub.generation,
      });
      deps.metrics?.recordPublicShareAccess({ surface, outcome: 'success', failureCode: 'none' });
      return true;
    }

    if (req.method === 'POST') {
      if (req.headers.origin !== deps.shareShellOrigin) {
        sendJson(res, 403, { code: 'FORBIDDEN_ORIGIN', error: 'FORBIDDEN_ORIGIN' });
        return true;
      }
      const viewer = await deps.shareAuth.resolveShareSession(req.headers);
      if (!viewer) {
        sendJson(res, 401, { code: 'UNAUTHENTICATED', error: 'UNAUTHENTICATED' });
        return true;
      }

      const nowMs = now().getTime();
      const ipRetry = ipRateLimiter.retryAfterSeconds(
        extractClientIp(req.headers, req.socket.remoteAddress, deps.shareAuth.config.trustProxyHops ?? 0),
        nowMs,
      );
      const userRetry = userRateLimiter.retryAfterSeconds(viewer.appUserId, nowMs);
      const retryAfter = Math.max(ipRetry, userRetry);
      if (retryAfter > 0) {
        res.setHeader('Retry-After', String(retryAfter));
        sendJson(res, 429, { code: 'RATE_LIMITED', error: 'RATE_LIMITED', retryAfterSeconds: retryAfter });
        return true;
      }

      const body = await readJsonBody(req);
      if (body === 'too_large') {
        sendJson(res, 413, { code: 'BODY_TOO_LARGE', error: 'BODY_TOO_LARGE' });
        return true;
      }
      if (body === 'invalid') {
        sendJson(res, 400, { code: 'INVALID_ARGUMENT', error: 'Invalid JSON request body' });
        return true;
      }

      const note = typeof body.note === 'string' ? body.note : '';
      if (!isValidShareCommentContent(note)) {
        sendJson(res, 400, { code: 'INVALID_ARGUMENT', error: 'Comment text is required' });
        return true;
      }
      if (Buffer.byteLength(note, 'utf8') > MAX_COMMENT_NOTE_UTF8_BYTES) {
        sendJson(res, 413, { code: 'BODY_TOO_LARGE', error: 'Comment exceeds maximum byte limit' });
        return true;
      }

      const filePath = typeof body.filePath === 'string' && body.filePath.trim()
        ? body.filePath.trim()
        : pub.entry_path;
      const manifestHasFile =
        Array.isArray(pub.files_manifest) && pub.files_manifest.some(f => f.path === filePath);
      if (!manifestHasFile) {
        sendJson(res, 400, { code: 'INVALID_ARGUMENT', error: 'Target file is not part of published snapshot' });
        return true;
      }

      const selector = typeof body.selector === 'string' ? body.selector.trim() : '';
      const elementId = typeof body.elementId === 'string' ? body.elementId.trim() : '';
      const htmlHint = typeof body.htmlHint === 'string' ? body.htmlHint.slice(0, MAX_HTML_HINT_LENGTH) : '';
      if (
        !selector || selector === 'body' || selector.length > MAX_SELECTOR_LENGTH ||
        !elementId || elementId.length > MAX_ELEMENT_ID_LENGTH
      ) {
        sendJson(res, 400, { code: 'INVALID_ARGUMENT', error: 'Valid element selector and elementId are required' });
        return true;
      }

      const position = body.position !== undefined ? body.position : undefined;
      if (position !== undefined && !isValidPosition(position)) {
        sendJson(res, 400, { code: 'INVALID_ARGUMENT', error: 'Invalid element position bounds' });
        return true;
      }

      if (body.generation !== undefined) {
        if (typeof body.generation !== 'number' || !Number.isInteger(body.generation) || body.generation < 1) {
          sendJson(res, 400, { code: 'INVALID_ARGUMENT', error: 'Invalid generation' });
          return true;
        }
        if (body.generation !== pub.generation) {
          sendJson(res, 409, {
            code: 'SHARE_GENERATION_MISMATCH',
            error: 'SHARE_GENERATION_MISMATCH',
            generation: pub.generation,
          });
          return true;
        }
      }

      // Dual-compatible anchor payload: works seamlessly for both the 1:1 Share Page
      // (left/top/width/height/viewportWidth/viewportHeight) AND the Cloud Editor + SuperAgent
      // (x/y/width/height + viewport + selector + elementId + label).
      const anchor: Record<string, unknown> = {
        selector,
        elementId,
        htmlHint,
        label: htmlHint || selector,
        source: 'public_share',
        shareGeneration: pub.generation,
        ...(position
          ? {
              position: {
                x: position.left,
                y: position.top,
                left: position.left,
                top: position.top,
                width: position.width,
                height: position.height,
                viewportWidth: position.viewportWidth,
                viewportHeight: position.viewportHeight,
              },
              viewport: {
                width: position.viewportWidth,
                height: position.viewportHeight,
              },
            }
          : {}),
      };

      const commentId = randomUUID();
      const displayName = viewer.name || 'Reviewer';
      const { rows } = await deps.db.query<DesignCommentRecord>(
        `INSERT INTO design_project_comments
          (comment_id, project_id, author_app_user_id, author_member_id, author_display_name,
           file_path, anchor, body, status, shelf_revision, anchored_generation, source, author_avatar_url)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'open', $9, $10, 'public_share', $11)
         RETURNING comment_id, project_id, author_app_user_id, author_member_id, author_display_name,
                   file_path, anchor, body, status, shelf_revision, seq, anchored_generation, source,
                   author_avatar_url, created_at, updated_at`,
        [
          commentId,
          pub.project_id,
          viewer.appUserId,
          `external:${viewer.appUserId}`,
          displayName,
          filePath,
          JSON.stringify(anchor),
          note,
          pub.source_revision,
          pub.generation,
          viewer.image ?? null,
        ],
      );
      let inserted = rows[0]!;
      // SQLite AFTER INSERT trigger updates `seq` after RETURNING evaluates; re-read if 0.
      if (Number(inserted.seq ?? 0) === 0) {
        const refreshed = await deps.db.query<DesignCommentRecord>(
          `SELECT comment_id, project_id, author_app_user_id, author_member_id, author_display_name,
                  file_path, anchor, body, status, shelf_revision, seq, anchored_generation, source,
                  author_avatar_url, created_at, updated_at
           FROM design_project_comments WHERE comment_id = $1`,
          [commentId],
        );
        if (refreshed.rows[0]) inserted = refreshed.rows[0];
      }
      const projected = projectPublicComment(inserted, viewer.appUserId, deps.shareAuth);
      sendJson(res, 201, { comment: projected, generation: pub.generation });
      deps.metrics?.recordPublicShareAccess({ surface, outcome: 'success', failureCode: 'none' });
      return true;
    }

    res.setHeader('Allow', 'GET, POST');
    sendJson(res, 405, { code: 'METHOD_NOT_ALLOWED' });
    return true;
  } catch {
    deps.metrics?.recordPublicShareAccess({ surface, outcome: 'failed', failureCode: 'internal_error' });
    if (!res.headersSent) {
      sendJson(res, 503, { code: 'SHARE_STATE_UNAVAILABLE', error: 'SHARE_STATE_UNAVAILABLE' });
    }
    return true;
  }
}
