import { and, asc, desc, eq, gt, gte, isNotNull, lt, or, type SQL } from 'drizzle-orm';
import { designScenarioToV2WorkType } from '../../shared/cloud-tracking-bridge.ts';
import { CloudError } from '../contracts/errors.ts';
import type { Database } from '../db/client.ts';
import { users } from '../db/schema/auth.ts';
import { designProjects } from '../db/schema/design-projects.ts';
import { gameWebPublications } from '../db/schema/game-publications.ts';
import { trackingWorks } from '../db/schema/tracking-v2.ts';
import { wechatPublishStates } from '../db/schema/wechat-publish.ts';
import { V2_CONTRACT_ENUM_ROWS } from '../../tracking/v2/enums.ts';
import type { V2ContractEnumRow } from '../../tracking/v2/enums.ts';
import { InternalPrincipalsMatcher } from '../../tracking/v2/ingest-helpers.ts';

export const DEFAULT_DIMENSION_EXPORT_LIMIT = 500;
export const MIN_DIMENSION_EXPORT_LIMIT = 1;
export const MAX_DIMENSION_EXPORT_LIMIT = 2000;

const MAX_CURSOR_LENGTH = 1024;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const STRICT_INT_RE = /^\d+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_UTC_TIMESTAMP_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-](\d{2}):(\d{2}))$/;

export type DimensionPaginationMode = 'full' | 'incremental';

export interface DimensionExportOptions {
  limit?: number;
  cursor?: string;
  updatedSince?: Date | string;
}

export interface DimensionExportPage<TRow> {
  rows: TRow[];
  limit: number;
  has_more: boolean;
  next_cursor: string | null;
}

export interface WorksDimensionRow {
  work_id: string;
  work_type: string;
  studio: string;
  author_account_id: string | null;
  workspace_id: string | null;
  created_at: string;
  create_mode: string;
  template_id: string | null;
  source_work_id: string | null;
  work_sub_category: string | null;
  first_usable_at: string | null;
  usable_count: number;
  has_manual_edit: boolean;
}

export interface SharesDimensionRow {
  share_id: string;
  work_id: string;
  work_type: string;
  author_account_id: string | null;
  share_target: string;
  created_at: string;
  status: 'active' | 'stopped';
}

export interface InternalPrincipalDimensionRow {
  principal_type: 'account' | 'device' | 'email_domain';
  principal_id: string;
  note: string | null;
  updated_at: string;
}

interface WorksCursorPayload {
  v: 1;
  mode: DimensionPaginationMode;
  ts: string;
  id: string;
}

type SharesCursorPayload =
  | {
      v: 1;
      mode: DimensionPaginationMode;
      src: 'web';
      ts: string;
      id: string;
    }
  | {
      v: 1;
      mode: DimensionPaginationMode;
      src: 'wechat';
      start: true;
    }
  | {
      v: 1;
      mode: DimensionPaginationMode;
      src: 'wechat';
      ts: string;
      id: string;
    };

type ParsedWorksCursor = {
  mode: DimensionPaginationMode;
  ts: Date;
  id: string;
};

type ParsedSharesCursor =
  | {
      mode: DimensionPaginationMode;
      src: 'web';
      ts: Date;
      id: string;
    }
  | {
      mode: DimensionPaginationMode;
      src: 'wechat';
      start: true;
    }
  | {
      mode: DimensionPaginationMode;
      src: 'wechat';
      start: false;
      ts: Date;
      id: string;
    };

function invalidArgument(message: string): never {
  throw new CloudError('INVALID_ARGUMENT', message, { status: 400, applied: false });
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  switch (month) {
    case 2:
      return isLeapYear(year) ? 29 : 28;
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    default:
      return 31;
  }
}

function parseStrictIsoTimestamp(raw: string, fieldName: string): Date {
  const trimmed = raw.trim();
  const match = ISO_UTC_TIMESTAMP_RE.exec(trimmed);
  if (!match) {
    invalidArgument(`${fieldName} must be a valid ISO-8601 UTC timestamp`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const offsetHour = match[9] ? Number(match[9]) : 0;
  const offsetMinute = match[10] ? Number(match[10]) : 0;
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > daysInMonth(year, month) ||
    hour > 23 ||
    minute > 59 ||
    second > 59 ||
    offsetHour > 23 ||
    offsetMinute > 59
  ) {
    invalidArgument(`${fieldName} must be a valid ISO-8601 UTC timestamp`);
  }
  const parsed = new Date(trimmed);
  if (!Number.isFinite(parsed.getTime())) {
    invalidArgument(`${fieldName} must be a valid ISO-8601 UTC timestamp`);
  }
  return parsed;
}

function normalizeUpdatedSince(value: Date | string | undefined): Date | undefined {
  if (value === undefined) return undefined;
  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) {
      invalidArgument('updated_since must be a valid ISO-8601 UTC timestamp');
    }
    return value;
  }
  if (typeof value === 'string') {
    return parseStrictIsoTimestamp(value, 'updated_since');
  }
  invalidArgument('updated_since must be a valid ISO-8601 UTC timestamp');
}

function clampDirectLimit(limit: number | undefined): number {
  if (limit === undefined) return DEFAULT_DIMENSION_EXPORT_LIMIT;
  if (typeof limit !== 'number' || !Number.isFinite(limit)) {
    return DEFAULT_DIMENSION_EXPORT_LIMIT;
  }
  return Math.max(MIN_DIMENSION_EXPORT_LIMIT, Math.min(MAX_DIMENSION_EXPORT_LIMIT, Math.trunc(limit)));
}

/**
 * Strictly parses HTTP query params (`limit`, `cursor`, `updated_since`) for internal dimension exports.
 * Throws `CloudError('INVALID_ARGUMENT', ..., { status: 400 })` on any malformed or out-of-range input.
 */
export function parseDimensionPaginationQuery(raw: {
  limit?: string;
  cursor?: string;
  updated_since?: string;
}): DimensionExportOptions {
  let limit = DEFAULT_DIMENSION_EXPORT_LIMIT;
  if (raw.limit !== undefined) {
    const trimmedLimit = raw.limit.trim();
    if (!STRICT_INT_RE.test(trimmedLimit)) {
      invalidArgument(
        `limit must be an integer between ${MIN_DIMENSION_EXPORT_LIMIT} and ${MAX_DIMENSION_EXPORT_LIMIT}`,
      );
    }
    const parsedLimit = Number.parseInt(trimmedLimit, 10);
    if (
      !Number.isSafeInteger(parsedLimit) ||
      parsedLimit < MIN_DIMENSION_EXPORT_LIMIT ||
      parsedLimit > MAX_DIMENSION_EXPORT_LIMIT
    ) {
      invalidArgument(
        `limit must be an integer between ${MIN_DIMENSION_EXPORT_LIMIT} and ${MAX_DIMENSION_EXPORT_LIMIT}`,
      );
    }
    limit = parsedLimit;
  }

  let updatedSince: Date | undefined;
  if (raw.updated_since !== undefined) {
    updatedSince = parseStrictIsoTimestamp(raw.updated_since, 'updated_since');
  }

  let cursor: string | undefined;
  if (raw.cursor !== undefined) {
    if (!raw.cursor.trim()) {
      invalidArgument('cursor must be a non-empty valid pagination token');
    }
    cursor = raw.cursor;
  }

  return {
    limit,
    ...(cursor !== undefined ? { cursor } : {}),
    ...(updatedSince !== undefined ? { updatedSince } : {}),
  };
}

function encodeOpaqueCursor(payload: WorksCursorPayload | SharesCursorPayload): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function decodeOpaqueCursorObject(token: string): Record<string, unknown> {
  if (
    typeof token !== 'string' ||
    token.length === 0 ||
    token.length > MAX_CURSOR_LENGTH ||
    !BASE64URL_RE.test(token)
  ) {
    invalidArgument('Invalid cursor token');
  }
  let parsed: unknown;
  try {
    const json = Buffer.from(token, 'base64url').toString('utf8');
    parsed = JSON.parse(json);
  } catch {
    invalidArgument('Invalid cursor token');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    invalidArgument('Invalid cursor token');
  }
  return parsed as Record<string, unknown>;
}

function hasExactKeys(obj: Record<string, unknown>, allowed: readonly string[]): boolean {
  const keys = Object.keys(obj);
  if (keys.length !== allowed.length) return false;
  return allowed.every((key) => Object.prototype.hasOwnProperty.call(obj, key));
}

function decodeWorksCursor(token: string, expectedMode: DimensionPaginationMode): ParsedWorksCursor {
  const obj = decodeOpaqueCursorObject(token);
  if (!hasExactKeys(obj, ['v', 'mode', 'ts', 'id'])) {
    invalidArgument('Invalid works cursor token');
  }
  if (obj.v !== 1 || (obj.mode !== 'full' && obj.mode !== 'incremental')) {
    invalidArgument('Invalid works cursor token');
  }
  if (obj.mode !== expectedMode) {
    invalidArgument('cursor mode does not match updated_since parameter');
  }
  if (typeof obj.ts !== 'string' || typeof obj.id !== 'string' || obj.id.length === 0 || obj.id.length > 128) {
    invalidArgument('Invalid works cursor token');
  }
  const ts = parseStrictIsoTimestamp(obj.ts, 'cursor');
  return { mode: obj.mode, ts, id: obj.id };
}

function decodeSharesCursor(token: string, expectedMode: DimensionPaginationMode): ParsedSharesCursor {
  const obj = decodeOpaqueCursorObject(token);
  if (obj.v !== 1 || (obj.mode !== 'full' && obj.mode !== 'incremental')) {
    invalidArgument('Invalid shares cursor token');
  }
  if (obj.mode !== expectedMode) {
    invalidArgument('cursor mode does not match updated_since parameter');
  }
  if (obj.src !== 'web' && obj.src !== 'wechat') {
    invalidArgument('Invalid shares cursor token');
  }
  if (obj.src === 'wechat' && obj.start === true) {
    if (!hasExactKeys(obj, ['v', 'mode', 'src', 'start'])) {
      invalidArgument('Invalid shares cursor token');
    }
    return { mode: obj.mode, src: 'wechat', start: true };
  }
  if (!hasExactKeys(obj, ['v', 'mode', 'src', 'ts', 'id'])) {
    invalidArgument('Invalid shares cursor token');
  }
  if (typeof obj.ts !== 'string' || typeof obj.id !== 'string' || !UUID_RE.test(obj.id)) {
    invalidArgument('Invalid shares cursor token');
  }
  const ts = parseStrictIsoTimestamp(obj.ts, 'cursor');
  return obj.src === 'web'
    ? { mode: obj.mode, src: 'web', ts, id: obj.id }
    : { mode: obj.mode, src: 'wechat', start: false, ts, id: obj.id };
}

export async function exportWorksDimension(
  db: Database,
  options: DimensionExportOptions = {},
): Promise<DimensionExportPage<WorksDimensionRow>> {
  const limit = clampDirectLimit(options.limit);
  const updatedSince = normalizeUpdatedSince(options.updatedSince);
  const mode: DimensionPaginationMode = updatedSince ? 'incremental' : 'full';
  const cursor = options.cursor !== undefined ? decodeWorksCursor(options.cursor, mode) : undefined;

  const predicates: SQL[] = [];
  if (updatedSince) {
    predicates.push(gte(trackingWorks.updatedAt, updatedSince));
    if (cursor) {
      const keyset = or(
        gt(trackingWorks.updatedAt, cursor.ts),
        and(eq(trackingWorks.updatedAt, cursor.ts), gt(trackingWorks.workId, cursor.id)),
      );
      if (keyset) predicates.push(keyset);
    }
  } else if (cursor) {
    const keyset = or(
      lt(trackingWorks.createdAt, cursor.ts),
      and(eq(trackingWorks.createdAt, cursor.ts), lt(trackingWorks.workId, cursor.id)),
    );
    if (keyset) predicates.push(keyset);
  }

  const baseQuery = db.select().from(trackingWorks);
  const filteredQuery =
    predicates.length === 0
      ? baseQuery
      : predicates.length === 1
        ? baseQuery.where(predicates[0])
        : baseQuery.where(and(...predicates));

  const fetched = await filteredQuery
    .orderBy(
      ...(updatedSince
        ? [asc(trackingWorks.updatedAt), asc(trackingWorks.workId)]
        : [desc(trackingWorks.createdAt), desc(trackingWorks.workId)]),
    )
    .limit(limit + 1);

  const hasMore = fetched.length > limit;
  const pageRows = hasMore ? fetched.slice(0, limit) : fetched;
  const lastRow = pageRows.length > 0 ? pageRows[pageRows.length - 1] : undefined;
  const nextCursor =
    hasMore && lastRow
      ? encodeOpaqueCursor({
          v: 1,
          mode,
          ts: (updatedSince ? lastRow.updatedAt : lastRow.createdAt).toISOString(),
          id: lastRow.workId,
        })
      : null;

  return {
    rows: pageRows.map((row) => ({
      work_id: row.workId,
      work_type: row.workType,
      studio: row.studio,
      author_account_id: row.authorAccountId ?? null,
      workspace_id: row.workspaceId ?? null,
      created_at: row.createdAt.toISOString(),
      create_mode: row.createMode,
      template_id: row.templateId ?? null,
      source_work_id: row.sourceWorkId ?? null,
      work_sub_category: row.workSubCategory ?? null,
      first_usable_at: row.firstUsableAt ? row.firstUsableAt.toISOString() : null,
      usable_count: row.usableCount,
      has_manual_edit: row.hasManualEdit,
    })),
    limit,
    has_more: hasMore,
    next_cursor: nextCursor,
  };
}

function mapWebShareRow(row: {
  slug: string;
  gameId: string;
  targetKind: string;
  status: 'published' | 'stopped';
  publishedAt: Date;
  appUserId: string | null;
  ownerId: string;
  designData?: Record<string, unknown> | null;
}): SharesDimensionRow {
  return {
    share_id: row.slug,
    work_id: row.gameId,
    work_type:
      row.targetKind === 'motion'
        ? 'motion'
        : row.targetKind === 'design'
          ? designScenarioToV2WorkType(
              typeof row.designData?.scenario === 'string' ? row.designData.scenario : undefined,
            )
          : 'game',
    author_account_id: row.appUserId ?? row.ownerId,
    share_target: 'cloud_link',
    created_at: row.publishedAt.toISOString(),
    status: row.status === 'published' ? 'active' : 'stopped',
  };
}

function mapWechatShareRow(row: {
  id: string;
  gameId: string;
  uploadInfo: { at?: string; version?: string } | null;
  updatedAt: Date;
  appUserId: string | null;
  ownerId: string;
}): SharesDimensionRow | null {
  if (!row.uploadInfo) return null;
  const uploadVersion =
    typeof row.uploadInfo.version === 'string' && row.uploadInfo.version.trim()
      ? row.uploadInfo.version.trim()
      : undefined;
  return {
    share_id: uploadVersion ? `wechat:${row.gameId}:${uploadVersion}` : `wechat:${row.id}`,
    work_id: row.gameId,
    work_type: 'game',
    author_account_id: row.appUserId ?? row.ownerId,
    share_target: 'wechat_minigame',
    created_at: row.uploadInfo.at ?? row.updatedAt.toISOString(),
    status: 'active',
  };
}

export async function exportSharesDimension(
  db: Database,
  options: DimensionExportOptions = {},
): Promise<DimensionExportPage<SharesDimensionRow>> {
  const limit = clampDirectLimit(options.limit);
  const updatedSince = normalizeUpdatedSince(options.updatedSince);
  const mode: DimensionPaginationMode = updatedSince ? 'incremental' : 'full';
  const cursor = options.cursor !== undefined ? decodeSharesCursor(options.cursor, mode) : undefined;

  const wechatBasePredicates: SQL[] = [isNotNull(wechatPublishStates.uploadInfo)];
  if (updatedSince) {
    wechatBasePredicates.push(gte(wechatPublishStates.updatedAt, updatedSince));
  }
  const wechatBaseWhere =
    wechatBasePredicates.length === 1 ? wechatBasePredicates[0] : and(...wechatBasePredicates);

  const fetchWechat = async (
    budget: number,
    wechatCursor?: { ts: Date; id: string },
  ) => {
    const predicates: SQL[] = [...wechatBasePredicates];
    if (wechatCursor) {
      const keyset = updatedSince
        ? or(
            gt(wechatPublishStates.updatedAt, wechatCursor.ts),
            and(eq(wechatPublishStates.updatedAt, wechatCursor.ts), gt(wechatPublishStates.id, wechatCursor.id)),
          )
        : or(
            lt(wechatPublishStates.updatedAt, wechatCursor.ts),
            and(eq(wechatPublishStates.updatedAt, wechatCursor.ts), lt(wechatPublishStates.id, wechatCursor.id)),
          );
      if (keyset) predicates.push(keyset);
    }
    const whereClause = predicates.length === 1 ? predicates[0] : and(...predicates);
    return db
      .select({
        id: wechatPublishStates.id,
        gameId: wechatPublishStates.gameId,
        uploadInfo: wechatPublishStates.uploadInfo,
        updatedAt: wechatPublishStates.updatedAt,
        appUserId: users.appUserId,
        ownerId: wechatPublishStates.ownerId,
      })
      .from(wechatPublishStates)
      .leftJoin(users, eq(wechatPublishStates.ownerId, users.id))
      .where(whereClause)
      .orderBy(
        ...(updatedSince
          ? [asc(wechatPublishStates.updatedAt), asc(wechatPublishStates.id)]
          : [desc(wechatPublishStates.updatedAt), desc(wechatPublishStates.id)]),
      )
      .limit(budget + 1);
  };

  // Phase 2 direct continuation when cursor targets WeChat rows.
  if (cursor && cursor.src === 'wechat') {
    const fetchedWechat = await fetchWechat(
      limit,
      'ts' in cursor ? { ts: cursor.ts, id: cursor.id } : undefined,
    );
    const hasMore = fetchedWechat.length > limit;
    const pageWechat = hasMore ? fetchedWechat.slice(0, limit) : fetchedWechat;
    const lastWechat = pageWechat.length > 0 ? pageWechat[pageWechat.length - 1] : undefined;
    const nextCursor =
      hasMore && lastWechat
        ? encodeOpaqueCursor({
            v: 1,
            mode,
            src: 'wechat',
            ts: lastWechat.updatedAt.toISOString(),
            id: lastWechat.id,
          })
        : null;
    const rows: SharesDimensionRow[] = [];
    for (const row of pageWechat) {
      const mapped = mapWechatShareRow(row);
      if (mapped) rows.push(mapped);
    }
    return {
      rows,
      limit,
      has_more: hasMore,
      next_cursor: nextCursor,
    };
  }

  // Phase 1: game_web_publications
  const webPredicates: SQL[] = [];
  if (updatedSince) {
    webPredicates.push(gte(gameWebPublications.updatedAt, updatedSince));
    if (cursor && cursor.src === 'web') {
      const keyset = or(
        gt(gameWebPublications.updatedAt, cursor.ts),
        and(eq(gameWebPublications.updatedAt, cursor.ts), gt(gameWebPublications.id, cursor.id)),
      );
      if (keyset) webPredicates.push(keyset);
    }
  } else if (cursor && cursor.src === 'web') {
    const keyset = or(
      lt(gameWebPublications.publishedAt, cursor.ts),
      and(eq(gameWebPublications.publishedAt, cursor.ts), lt(gameWebPublications.id, cursor.id)),
    );
    if (keyset) webPredicates.push(keyset);
  }

  const webBaseQuery = db
    .select({
      id: gameWebPublications.id,
      slug: gameWebPublications.slug,
      gameId: gameWebPublications.gameId,
      targetKind: gameWebPublications.targetKind,
      status: gameWebPublications.status,
      publishedAt: gameWebPublications.publishedAt,
      updatedAt: gameWebPublications.updatedAt,
      appUserId: users.appUserId,
      ownerId: gameWebPublications.ownerId,
      designData: designProjects.data,
    })
    .from(gameWebPublications)
    .leftJoin(users, eq(gameWebPublications.ownerId, users.id))
    .leftJoin(
      designProjects,
      and(
        eq(gameWebPublications.targetKind, 'design'),
        eq(gameWebPublications.workspaceId, designProjects.workspaceId),
        eq(gameWebPublications.ownerId, designProjects.userId),
        eq(gameWebPublications.gameId, designProjects.projectId),
      ),
    );

  const webFilteredQuery =
    webPredicates.length === 0
      ? webBaseQuery
      : webPredicates.length === 1
        ? webBaseQuery.where(webPredicates[0])
        : webBaseQuery.where(and(...webPredicates));

  const fetchedWeb = await webFilteredQuery
    .orderBy(
      ...(updatedSince
        ? [asc(gameWebPublications.updatedAt), asc(gameWebPublications.id)]
        : [desc(gameWebPublications.publishedAt), desc(gameWebPublications.id)]),
    )
    .limit(limit + 1);

  if (fetchedWeb.length > limit) {
    const pageWeb = fetchedWeb.slice(0, limit);
    const lastWeb = pageWeb[pageWeb.length - 1]!;
    return {
      rows: pageWeb.map(mapWebShareRow),
      limit,
      has_more: true,
      next_cursor: encodeOpaqueCursor({
        v: 1,
        mode,
        src: 'web',
        ts: (updatedSince ? lastWeb.updatedAt : lastWeb.publishedAt).toISOString(),
        id: lastWeb.id,
      }),
    };
  }

  const out: SharesDimensionRow[] = fetchedWeb.map(mapWebShareRow);

  // Exact Phase 1 boundary: probe Phase 2 so `has_more` is accurate without returning an empty page.
  if (fetchedWeb.length === limit) {
    const probeRows = await db
      .select({ id: wechatPublishStates.id })
      .from(wechatPublishStates)
      .where(wechatBaseWhere)
      .limit(1);
    const hasWechat = probeRows.length > 0;
    return {
      rows: out,
      limit,
      has_more: hasWechat,
      next_cursor: hasWechat
        ? encodeOpaqueCursor({
            v: 1,
            mode,
            src: 'wechat',
            start: true,
          })
        : null,
    };
  }

  // Phase 1 exhausted with remaining page budget: fill from Phase 2 (wechat_publish_states).
  const remaining = limit - fetchedWeb.length;
  const fetchedWechat = await fetchWechat(remaining);
  const hasMore = fetchedWechat.length > remaining;
  const pageWechat = hasMore ? fetchedWechat.slice(0, remaining) : fetchedWechat;
  const lastWechat = pageWechat.length > 0 ? pageWechat[pageWechat.length - 1] : undefined;
  for (const row of pageWechat) {
    const mapped = mapWechatShareRow(row);
    if (mapped) out.push(mapped);
  }
  return {
    rows: out,
    limit,
    has_more: hasMore,
    next_cursor:
      hasMore && lastWechat
        ? encodeOpaqueCursor({
            v: 1,
            mode,
            src: 'wechat',
            ts: lastWechat.updatedAt.toISOString(),
            id: lastWechat.id,
          })
        : null,
  };
}

export function exportInternalPrincipalsDimension(
  env: Record<string, string | undefined> = process.env,
  asOf: Date = new Date(),
): InternalPrincipalDimensionRow[] {
  const matcher = new InternalPrincipalsMatcher();
  matcher.addSeedFromEnv(env);
  const updatedAt = asOf.toISOString();
  return matcher.listEntries().map((entry) => ({
    principal_type: entry.principalType,
    principal_id: entry.principalId,
    note: 'env',
    updated_at: updatedAt,
  }));
}

export function exportContractEnumsDimension(): readonly V2ContractEnumRow[] {
  return V2_CONTRACT_ENUM_ROWS;
}
