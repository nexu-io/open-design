/**
 * Share + external-comment contract (P0).
 *
 * This module is the ONE place the share feature's cross-surface shapes are
 * frozen. Four independent lanes consume it — the OD daemon publish path, the
 * vela share page, the vela cloud comment API, and the OD client comment
 * sidebar — and none of them can see each other's code. A field renamed here
 * is a four-way break, so prefer adding over changing.
 *
 * `vela` is a SEPARATE pnpm workspace and cannot import this package. Its
 * server-side mirror of these shapes is hand-maintained; the cross-repo
 * agreement is the field NAMES and the literal string unions below, which is
 * why they are spelled out as `const` arrays rather than left implicit in a
 * type alias. Any change here needs the mirror changed in the same change set.
 *
 * Pure TypeScript, dependency-free — safe to import from daemon, web, and CLI.
 */

/* ------------------------------------------------------------------ *
 * Share addressing
 * ------------------------------------------------------------------ */

/**
 * Public share URL shape, frozen 2026-09-21:
 *
 *     https://open-design.ai/cloud/artifact/{projectId}/{slug}
 *                            └── base path ──┘
 *
 * Both segments are load-bearing and neither is decorative:
 *
 * - `projectId` is the OD-side project id. It is what `collab.comment_events`
 *   is keyed by (`(team_id, project_id, seq)`), so carrying it in the path
 *   lets the share page ask for a project's comments without first resolving
 *   the snapshot back to a project.
 * - `slug` is the opaque public share key. It is a STABLE alias, not a
 *   snapshot address: updating a share advances what it points at, so the
 *   link a person was sent keeps working and shows the current version on
 *   their next load. Stop-then-resume restores the same slug.
 *
 * `/cloud/` is the DEPLOYMENT base path (`VITE_APP_BASE_PATH`), not part of
 * the application route, so it is deliberately absent from what this module
 * builds. Baking it in here would produce a wrong URL in every environment
 * that mounts the app somewhere else.
 *
 * `team_id` is deliberately NOT in the URL. The snapshot table already carries
 * that rule for its own public read — team_id is resolved server-side and
 * never exposed publicly — and the share binding follows it.
 *
 * ## Two segments means two independent public inputs
 *
 * A caller supplies `projectId` and `slug` separately, so the server MUST
 * confirm the slug actually belongs to that project before serving anything.
 * Without that check, pairing project A's id with project B's slug reads
 * across the boundary. The single-segment alternative had no such hole by
 * construction; this shape has to close it explicitly — see
 * {@link ShareBindingLookup}.
 *
 * ## `projectId` is a public identifier from now on
 *
 * It appears in URLs, `Referer` headers and browser history. Any existing
 * logic of the form "knowing a projectId is sufficient to do X" needs
 * re-examining against that.
 */
export const SHARE_URL_PATH_SEGMENT = 'artifact';

/**
 * What the server must resolve a share URL's two segments into before it
 * serves a share page or any of its comments.
 *
 * The resolution is the authorization step, not a lookup convenience: it is
 * where "this slug belongs to this project" is established. A caller that has
 * a valid `projectId` and a valid `slug` that do not belong together must be
 * refused with {@link ShareCommentErrorCode} `SHARE_NOT_FOUND` — the same
 * answer an unknown slug gets, so the mismatch does not confirm that either
 * half exists.
 */
export interface ShareBindingLookup {
  projectId: string;
  slug: string;
  /** Resolved server-side; never echoed to the client. */
  teamId: string;
  status: ShareStatus;
}

/** Parsed form of a share URL path. */
export interface ShareUrlParts {
  projectId: string;
  slug: string;
}

/**
 * Build the public path (no origin) for a share. Callers that need an absolute
 * URL join this onto the configured cloud origin themselves — the origin
 * differs per environment and must not be baked into a shared contract.
 */
export function buildSharePath(parts: ShareUrlParts): string {
  if (parts.projectId === 'share') {
    return `/s/${encodeURIComponent(parts.slug)}`;
  }
  return `/${SHARE_URL_PATH_SEGMENT}/${encodeURIComponent(parts.projectId)}/${encodeURIComponent(parts.slug)}`;
}

/**
 * Parse a canonical share path (`/s/{publicToken}`) into `ShareUrlParts` so the
 * 1:1 shared-artifact shell components work unchanged against `opendesign-api`.
 */
export function parseSharePath(pathname: string): ShareUrlParts | null {
  const segments = pathname.split('/').filter(Boolean);
  if (segments.length === 2 && segments[0] === 's') {
    let token: string;
    try {
      token = decodeURIComponent(segments[1]!);
    } catch {
      return null;
    }
    if (!/^[\w-]{32}$/.test(token)) return null;
    return { projectId: 'share', slug: token };
  }
  return null;
}

/* ------------------------------------------------------------------ *
 * Comment authorship
 * ------------------------------------------------------------------ */

/**
 * Which identity union arm an external comment's author came from.
 *
 * - `member` — a workspace member of the owning team. Carries a
 *   `workspaceMemberId`; this is every comment written inside the OD client.
 * - `user` — a site-account holder with NO workspace membership: someone who
 *   opened a share link, logged in, and commented from the share page.
 *
 * This is the discriminator persisted as `collab.comment_events.author_kind`,
 * enforced there by `comment_events_author_shape_check`. Legacy rows default
 * to `member`, which is why no backfill was needed.
 */
export const SHARE_AUTHOR_KINDS = ['member', 'user'] as const;
export type ShareAuthorKind = (typeof SHARE_AUTHOR_KINDS)[number];

/**
 * Stable per-account key used as the AVATAR COLOR SEED on both ends.
 *
 * `authorKey = HMAC(server secret, app_user_id)`, lowercase hex, exactly
 * {@link AUTHOR_KEY_HEX_LENGTH} characters (HMAC-SHA256). Keyed on the ACCOUNT,
 * not the membership, so the same person is the same color whether they
 * commented from the OD client (as a member) or from the share page (as a
 * user).
 *
 * It is a display seed and nothing else. It is NOT a capability, NOT an
 * identity assertion, and must never be used to decide whether a comment
 * belongs to the viewer — `isMine` is computed server-side against the live
 * session, because a client can only compare keys and would get that wrong.
 *
 * The length is frozen because both ends hash it into a fixed palette index;
 * a shorter or differently-cased key silently produces a different color on
 * one side, which reads as a rendering bug rather than a contract break.
 */
export const AUTHOR_KEY_HEX_LENGTH = 64;

/** True when `value` has the frozen `authorKey` shape (lowercase hex, 64 chars). */
export function isValidAuthorKey(value: string): boolean {
  return value.length === AUTHOR_KEY_HEX_LENGTH && /^[0-9a-f]+$/.test(value);
}

/**
 * Display-name snapshot rules, shared by the OD client sidebar and the vela
 * share page (D104 ②: the share page matches the client, and the client is
 * the baseline because it is already shipped).
 *
 * The name is stamped by the SERVER at write time and stored on the event.
 * It is never read back out of the team member directory at render time —
 * that directory is a privacy boundary (real names + roles) that the share
 * page must not be able to reach. A renamed author therefore keeps the name
 * that was current when they wrote, which is intentional: a comment reads as
 * the record of who said it then.
 */
export const AUTHOR_DISPLAY_NAME_MAX_LENGTH = 64;

/**
 * Resolve the name to render for a comment author, with the client's existing
 * fallback ladder. Both ends must call THIS function rather than each
 * re-implementing the ladder — the two-implementation version is exactly how
 * the same author ends up labelled differently on the two surfaces.
 *
 * Ladder: stamped display name → caller-supplied directory name → `null`.
 * A `null` result means "render the existing id-only anonymous form", which
 * is what the client does today; it is not an error.
 */
export function resolveAuthorDisplayName(input: {
  /** Server-stamped snapshot from the comment event. */
  stamped?: string | null;
  /** Locally resolved member-directory name, when the viewer can see one. */
  directory?: string | null;
}): string | null {
  const stamped = input.stamped?.trim();
  if (stamped) return stamped.slice(0, AUTHOR_DISPLAY_NAME_MAX_LENGTH);
  const directory = input.directory?.trim();
  if (directory) return directory.slice(0, AUTHOR_DISPLAY_NAME_MAX_LENGTH);
  return null;
}

/** Author identity as it travels with an external comment. */
export interface ShareCommentAuthor {
  kind: ShareAuthorKind;
  /** Avatar color seed — see {@link AUTHOR_KEY_HEX_LENGTH}. */
  authorKey: string;
  /** Server-stamped name snapshot; absent means render the id-only form. */
  displayName?: string;
  /** Present only when `kind === 'member'`. */
  memberId?: string;
}

/* ------------------------------------------------------------------ *
 * Idempotency
 * ------------------------------------------------------------------ */

/**
 * Client-generated key for one SEND ATTEMPT (D131, frozen 2026-09-21).
 *
 * Per attempt, not per comment: `collab.comment_events` is an append-only
 * event log, so one `comment_id` legitimately produces many events (create,
 * edit, status change) and keying on it would reject the second legitimate
 * event. The uniqueness constraint in the database is therefore
 * `(team_id, project_id, idempotency_key) WHERE idempotency_key IS NOT NULL`,
 * which leaves every legacy row — all NULL — unaffected.
 *
 * The share page generates this BEFORE navigating away to log in, so the
 * replay that happens on return carries the same key and cannot produce a
 * second comment. That is the red-line case: same key POSTed twice yields
 * exactly one comment.
 *
 * Format frozen as a v4 UUID string so both ends can generate it with a
 * platform primitive (`crypto.randomUUID()`) and neither needs a dependency.
 */
export const IDEMPOTENCY_KEY_MAX_LENGTH = 64;

/** True when `value` is an acceptable idempotency key (non-empty, within bounds). */
export function isValidIdempotencyKey(value: string): boolean {
  return value.length > 0 && value.length <= IDEMPOTENCY_KEY_MAX_LENGTH;
}

/* ------------------------------------------------------------------ *
 * Share state (the DTO the OD client reads)
 * ------------------------------------------------------------------ */

/**
 * Lifecycle of one project's share, as the OD client sees it.
 *
 * - `none` — never shared, or the last share was stopped and forgotten.
 * - `preparing` — an upload is in flight. Transient; the client polls.
 * - `active` — a live share link exists.
 * - `stopped` — the owner stopped sharing. The link now answers 410 Gone;
 *   existing comments are retained, not deleted.
 */
export const SHARE_STATUSES = ['none', 'preparing', 'active', 'stopped'] as const;
export type ShareStatus = (typeof SHARE_STATUSES)[number];

/**
 * One file the publish plan could not include, surfaced to the share panel.
 *
 * `missing` — referenced by the document but not present on disk.
 * `invalid` — present but unreadable or of a type the plan refuses.
 *
 * S16: these render as a yellow, expandable list and MUST NOT disable the
 * share button. A partially-complete share is the normal case for a
 * work-in-progress document; blocking on it was explicitly rejected.
 */
export interface SharePlanExclusion {
  path: string;
  reason: 'missing' | 'invalid';
}

/**
 * Total-bytes ceiling for one share (S15). Checked BEFORE the upload starts,
 * so the user is refused immediately rather than after a long transfer.
 *
 * The server publication limit is 50 MiB (52,428,800 bytes).
 * This is the total published file tree, not the ordinary file-upload limit.
 */
export const SHARE_MAX_TOTAL_BYTES = 50 * 1024 * 1024;

/**
 * Summary of what a share WOULD contain, computed by the daemon's
 * `buildSharePlan` before any bytes move. Drives S2/S3/S7/S15/S16.
 */
export interface SharePlanSummary {
  fileCount: number;
  totalBytes: number;
  /** `totalBytes > SHARE_MAX_TOTAL_BYTES` — the S15 pre-upload refusal. */
  exceedsSizeLimit: boolean;
  /** S16. Empty array, never absent, so callers need no `?? []`. */
  exclusions: SharePlanExclusion[];
}

/**
 * The per-project share DTO. This is the single signal the client uses to
 * decide which share-panel state to open (G1 vs G2) and whether a project
 * has a live share at all (A22, replacing two `collab.enabled` reads).
 *
 * There is deliberately no third branch: the panel state is a total function
 * of `status`, so a future state must be added to {@link SHARE_STATUSES}
 * rather than inferred from some other field being present.
 */
export interface ProjectShareState {
  projectId: string;
  status: ShareStatus;
  /** Present when `status` is `active` or `stopped`. */
  slug?: string;
  /** Public path for the share; present exactly when `slug` is. */
  path?: string;
  /** Monotonic publish counter; bumped on each re-publish. */
  version?: number;
  /** Epoch ms of the most recent successful publish. */
  publishedAt?: number;
  /** Last computed plan summary, when one has been computed. */
  plan?: SharePlanSummary;
  /**
   * Count of comments on this project that have not been dealt with, as the
   * SERVER counts them.
   *
   * D116 ②/③, frozen: this is the number of UNRESOLVED comments — the same
   * figure the client already shows — NOT an unread count computed against
   * `lastReadAt`. The design draft asked for an unread count; we keep the
   * shipped meaning and only adopt the draft's red-dot appear/clear behavior.
   *
   * It must come from the server because the share page's list is capped at
   * {@link SHARE_COMMENT_PAGE_LIMIT}; computing it from `list.length` is a
   * negative assertion in the acceptance tests.
   */
  unresolvedTotal?: number;
}

/**
 * True when this project has a share the client should treat as live. A22
 * replaces two `collab.enabled` reads with this predicate — note it is a
 * predicate over the DTO, not over the transport, so a project with cloud
 * collaboration disabled can still have a live share and vice versa.
 */
export function hasActiveShare(state: ProjectShareState | null | undefined): boolean {
  return state?.status === 'active';
}

/* ------------------------------------------------------------------ *
 * Share-page comment API (I4)
 * ------------------------------------------------------------------ */

/**
 * Server-side page cap on the share page's comment list. The list is
 * truncated at this many items; {@link ProjectShareState.unresolvedTotal}
 * carries the real count.
 */
export const SHARE_COMMENT_PAGE_LIMIT = 500;

/**
 * Anti-abuse ceiling on a comment body, in BYTES. Not a product limit.
 *
 * The product decision is that comment length is not limited: no character
 * count, no disabled send button, no truncation, and no `maxLength` on the
 * input. A 4000-character cap was proposed and explicitly rejected, as was an
 * earlier 200-code-point one and a later 1–400 character one. This constant
 * exists only so a single request cannot be used to push unbounded bytes at
 * the server, which is a transport concern.
 *
 * The distinction is load-bearing, not pedantic:
 *
 * - It is measured in BYTES, not characters, because it is about payload size
 *   rather than anything a person types. Never render it as a character
 *   budget, and never derive a counter from it.
 * - Exceeding it is `PAYLOAD_TOO_LARGE`, not `INVALID_COMMENT`. It is not a
 *   validation rule about what a comment may say.
 * - The client must NOT pre-check it. The input stays uncapped; the server
 *   refuses the pathological case. A client-side check would reintroduce the
 *   exact "count and disable" behaviour the product ruled out.
 *
 * 64 KiB is roughly twenty thousand Chinese characters. Anything reaching it
 * is a script or a paste accident, not a person writing a comment.
 */
export const SHARE_COMMENT_MAX_BYTES = 64 * 1024;

/**
 * The four event shapes the comment stream carries. `delete` remains in the
 * union because the OD CLIENT can delete; the SHARE PAGE cannot (D97 — the
 * share page has no edit and no delete entry point at all, and one appearing
 * is a bug).
 */
export const SHARE_COMMENT_EVENT_TYPES = ['create', 'update', 'delete', 'status'] as const;
export type ShareCommentEventType = (typeof SHARE_COMMENT_EVENT_TYPES)[number];

/**
 * Frozen error codes for the share-page comment API (I4).
 *
 * The validation ORDER is part of the contract, not an implementation detail,
 * because each step leaks strictly less than the next: checking the session
 * before the share's liveness avoids telling an unauthenticated caller whether
 * a share exists. D58, narrowed to four steps by D97 (the author-identity step
 * disappeared with edit/delete):
 *
 *     401 UNAUTHENTICATED → 410 SHARE_STOPPED → 400 INVALID_COMMENT → 429 RATE_LIMITED
 *
 * An implementation that reorders these passes its own unit tests and fails
 * the contract, so the order is asserted directly.
 */
export const SHARE_COMMENT_ERROR_CODES = [
  "ACCOUNT_CHANGED",
  /** 401 — no session, or the session expired mid-compose. */
  'UNAUTHENTICATED',
  /** 410 — the owner stopped this share. Both GET and POST answer this. */
  'SHARE_STOPPED',
  /** 404 — no share binding for this `(projectId, slug)` pair. */
  'SHARE_NOT_FOUND',
  /**
   * 400 — body empty or anchor malformed.
   *
   * NOT the answer for an oversized body: that is `PAYLOAD_TOO_LARGE`
   * against {@link SHARE_COMMENT_MAX_BYTES}, because size is a transport
   * fact rather than a judgement about the comment.
   */
  'INVALID_COMMENT',
  /** 429 — per-viewer write throttle tripped; carries `retryAfterSeconds`. */
  'RATE_LIMITED',
  /** 413 — request body exceeded the transport limit. */
  'PAYLOAD_TOO_LARGE',
  /** 409 — a new write targets a superseded share version; keep draft and reload. */
  'STALE_PUBLICATION',
] as const;
export type ShareCommentErrorCode = (typeof SHARE_COMMENT_ERROR_CODES)[number];

/** The order the checks must run in. Asserted, not merely documented. */
export const SHARE_COMMENT_VALIDATION_ORDER: readonly ShareCommentErrorCode[] = [
  'UNAUTHENTICATED',
  'SHARE_STOPPED',
  'INVALID_COMMENT',
  'RATE_LIMITED',
] as const;

/**
 * Error body for the share comment API.
 *
 * vela today answers errors in TWO different shapes depending on the route
 * family (`{ error: string }` and `{ code, retryAfterSeconds }`). This
 * interface is the one shape the share routes use; existing routes are not
 * being migrated as part of P0.
 */
export interface ShareCommentErrorResponse {
  code: ShareCommentErrorCode;
  /** Present only with `RATE_LIMITED`. */
  retryAfterSeconds?: number;
}

/**
 * One comment as the share page receives it.
 *
 * Invariant: this is exactly the POST response body as well. A create returns
 * the same shape a list returns, so the page appends the response directly
 * instead of refetching or synthesizing an optimistic row that can drift from
 * what the server actually stored.
 */
export interface ShareComment {
  id: string;
  seq: number;
  author: ShareCommentAuthor;
  /**
   * Computed SERVER-side against the live session (D87). The client cannot
   * derive this from `author.authorKey` and must not try.
   */
  isMine: boolean;
  note: string;
  filePath: string;
  elementId: string;
  selector: string;
  htmlHint: string;
  /** Server-stamped alias version at insertion, not a viewer-supplied value. */
  anchoredVersion?: number;
  /** Optional normalized anchor geometry; never grants write authority. */
  position?: { left: number; top: number; width: number; height: number; viewportWidth: number; viewportHeight: number };
  status: string;
  createdAt: number;
  updatedAt: number;
}

/** `GET` the share page's comment list. `since` is the `seq` cursor. */
export interface ShareCommentListResponse {
  comments: ShareComment[];
  /** Highest `seq` in this page; pass back as `since` to poll forward. */
  latestSeq: number;
  /** Unresolved count, independent of the page cap. See `unresolvedTotal`. */
  unresolvedTotal: number;
}

/** `POST` a comment from the share page. */
export interface ShareCommentCreateRequest {
  /** Account accepted by the share composer; must match the current share session. */
  expectedAuthorKey: string;
  /** Pinned version of the rendered snapshot; a new key is rejected if the alias advanced. */
  expectedVersion: number;
  /** See {@link IDEMPOTENCY_KEY_MAX_LENGTH}. Required — replay safety. */
  idempotencyKey: string;
  note: string;
  filePath: string;
  elementId: string;
  selector: string;
  htmlHint: string;
  position?: { left: number; top: number; width: number; height: number; viewportWidth: number; viewportHeight: number };
}

/** Same shape as one list item — see {@link ShareComment}. */
export interface ShareCommentCreateResponse {
  comment: ShareComment;
}

/* ------------------------------------------------------------------ *
 * Public HTTP seam
 * ------------------------------------------------------------------ */

/**
 * The share page's public endpoints, frozen 2026-09-21.
 *
 * The page URL and the API URL are different things and only the first was
 * frozen earlier, which left the share page unable to write a request without
 * inventing one. These are the shapes the cloud actually serves.
 *
 * `{slug}` rides in the path and `projectId` in the query. That split is not
 * arbitrary: the slug alone identifies the snapshot bytes, while the project
 * is what scopes the comments, and keeping them in different positions makes
 * it obvious at the call site that BOTH must be supplied. A request missing
 * either half is refused as `SHARE_NOT_FOUND` — the same answer a mismatched
 * pair gets, so probing learns nothing.
 */
export const SHARE_COMMENTS_PATH_PREFIX = '/api/v1/collab/share';

/**
 * `GET {prefix}/{slug}/comments?projectId=&filePath=&since=`
 * → {@link ShareCommentListResponse}
 *
 * `since` is the `seq` cursor: pass back the previous response's `latestSeq`
 * to poll forward. It is a DELTA read, not a full list, so a caller that
 * discards its accumulated comments between polls will show an emptying page.
 */
export function buildShareCommentsUrl(input: {
  slug: string;
  projectId: string;
  filePath: string;
  since?: number;
}): string {
  const query = new URLSearchParams({
    projectId: input.projectId,
    filePath: input.filePath,
  });
  if (input.since !== undefined) query.set('since', String(input.since));
  return `${SHARE_COMMENTS_PATH_PREFIX}/${encodeURIComponent(input.slug)}/comments?${query}`;
}

/**
 * Snapshot metadata comes from the EXISTING public snapshot read, not from a
 * new share-specific endpoint: `GET /api/v1/public/snapshots/{slug}` returns
 * the manifest, which is where the entry file name comes from. There is no
 * directory index and no `index.html` fallback, so the page must read the
 * manifest before it can build an iframe `src`.
 */
export const PUBLIC_SNAPSHOT_PATH_PREFIX = '/api/v1/public/snapshots';

// Compatibility export: the old discovery=false decision is superseded.
export { SHARE_SNAPSHOT_DISCOVERY_IN_P0, SHARE_PAGE_ANNOUNCES_NEW_VERSION, SHARE_SYNC_INTERVALS_MS } from './share-sync-contract.gen';

/* ------------------------------------------------------------------ *
 * Comment read state
 * ------------------------------------------------------------------ */

/**
 * When the viewer last opened this project's comments, as epoch ms.
 *
 * Persisted by the DAEMON, not by the cloud and not in browser storage: the
 * red dot has to survive a restart, and a per-browser value would make the
 * same person on two devices disagree about what they have already seen.
 *
 * ## This is NOT the number on the badge
 *
 * The badge shows {@link ProjectShareState.unresolvedTotal} — how many
 * comments are still unhandled. The design draft asked for an unread count
 * and that was declined: the shipped meaning stays. `lastReadAt` drives only
 * whether the dot APPEARS and when it CLEARS.
 *
 * Keeping the two apart matters because they answer different questions.
 * "Three comments need your attention" is true whether or not you have looked
 * at them; "something arrived since you last looked" stops being true the
 * moment you look. Merging them would make the badge drop to zero on open
 * while three comments were still open.
 */
export interface ProjectCommentReadState {
  projectId: string;
  /** Epoch ms; absent means the viewer has never opened this project's comments. */
  lastReadAt?: number;
}

/**
 * Is there something the viewer has not seen yet?
 *
 * Two conditions, and the second is the one that gets forgotten: a comment
 * the viewer wrote themselves must never light the dot. Without that, sending
 * a comment marks your own project unread.
 *
 * A comment that arrived at exactly `lastReadAt` counts as SEEN. The
 * comparison is strict on purpose — a comment written in the same
 * millisecond as the open is far more likely to be the one that triggered
 * the open than one that arrived after it.
 */
export function hasUnreadComments(input: {
  readState: ProjectCommentReadState | null | undefined;
  comments: ReadonlyArray<{ createdAt: number; author: { authorKey?: string } }>;
  viewerAuthorKey: string | null;
}): boolean {
  const lastReadAt = input.readState?.lastReadAt;
  return input.comments.some((comment) => {
    if (comment.author.authorKey && comment.author.authorKey === input.viewerAuthorKey) {
      return false;
    }
    return lastReadAt === undefined || comment.createdAt > lastReadAt;
  });
}

/** `PUT /api/projects/:projectId/comments/read` — stamps `lastReadAt` to now. */
export interface ProjectCommentReadRequest {
  /** Epoch ms. Server-clamped: a client clock ahead of the server cannot hide future comments. */
  readAt: number;
}
