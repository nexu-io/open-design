import { createHash, randomBytes } from 'node:crypto';
import type { Queryable } from '../db/types.js';
import type { DesignBillingScope } from '../contracts/auth.js';
import { CloudError } from '../contracts/errors.js';

export type ArchiveTokenScope = Pick<DesignBillingScope, 'appUserId' | 'workspaceId' | 'workspaceMemberId'>;

type Result<T> = T | Promise<T>;

export interface ArchiveUploadTokenStore {
  issueToken(scope: ArchiveTokenScope, ttlMs?: number): Result<string>;
  verifyToken(token: string, scope: ArchiveTokenScope, tx?: Queryable): Result<void>;
  revokeToken(token: string, scope?: ArchiveTokenScope): Result<void>;
  revokeMemberTokens(scope: ArchiveTokenScope): Result<void>;
}

function matches(a: ArchiveTokenScope, b: ArchiveTokenScope) {
  return a.appUserId === b.appUserId && a.workspaceId === b.workspaceId &&
    a.workspaceMemberId === b.workspaceMemberId;
}

function newToken(ttlMs: number) {
  if (!Number.isSafeInteger(ttlMs) || ttlMs <= 0) throw new CloudError('INVALID_ARGUMENT', 'Invalid token TTL');
  return randomBytes(32).toString('base64url');
}

function unauthorized(): never {
  throw new CloudError('UNAUTHORIZED', 'Invalid or expired archive upload token');
}

export function createMemoryUploadTokenStore(now = Date.now) {
  const tokens = new Map<string, ArchiveTokenScope & { expiresAt: number }>();
  return {
    issueToken({ appUserId, workspaceId, workspaceMemberId }, ttlMs = 15 * 60_000) {
      const token = newToken(ttlMs);
      const time = now();
      for (const [key, value] of tokens) if (value.expiresAt <= time) tokens.delete(key);
      tokens.set(token, { appUserId, workspaceId, workspaceMemberId, expiresAt: time + ttlMs });
      return token;
    },
    verifyToken(token, scope) {
      const record = tokens.get(token);
      if (!record || record.expiresAt <= now() || !matches(record, scope)) {
        unauthorized();
      }
    },
    revokeToken(token: string, scope?: ArchiveTokenScope) {
      const record = tokens.get(token);
      if (!record || record.expiresAt <= now() || (scope && !matches(record, scope))) unauthorized();
      tokens.delete(token);
    },
    revokeMemberTokens(scope) {
      for (const [token, record] of tokens) if (matches(record, scope)) tokens.delete(token);
    },
  } satisfies ArchiveUploadTokenStore;
}

function digest(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

function scopeValues(scope: ArchiveTokenScope) {
  return [scope.workspaceId, scope.workspaceMemberId, scope.appUserId];
}

const active = 'token_sha256 = $1 AND revoked_at IS NULL AND expires_at > NOW()';
const scoped = 'workspace_id = $2 AND owner_member_id = $3 AND app_user_id = $4';

// Both pg.Pool and the application database adapter expose this subset.
interface TokenDatabase {
  query(text: string, values: unknown[]): Promise<{ rowCount: number | null }>;
}

export function createDbArchiveUploadTokenStore(db: TokenDatabase) {
  return {
    async issueToken(scope, ttlMs = 15 * 60_000) {
      const token = newToken(ttlMs);
      await db.query(
        `INSERT INTO design_archive_upload_tokens
          (token_sha256, workspace_id, owner_member_id, app_user_id, expires_at)
         VALUES ($1, $2, $3, $4, $5)`,
        [digest(token), ...scopeValues(scope), new Date(Date.now() + ttlMs)],
      );
      return token;
    },
    async verifyToken(token, scope, tx: TokenDatabase = db) {
      const result = await tx.query(
        `SELECT 1 FROM design_archive_upload_tokens WHERE ${active} AND ${scoped}`,
        [digest(token), ...scopeValues(scope)],
      );
      if (!result.rowCount) unauthorized();
    },
    async revokeToken(token: string, scope?: ArchiveTokenScope) {
      const result = await db.query(
        `UPDATE design_archive_upload_tokens SET revoked_at = NOW()
         WHERE ${active}${scope ? ' AND ' + scoped : ''}`,
        [digest(token), ...(scope ? scopeValues(scope) : [])],
      );
      if (!result.rowCount) unauthorized();
    },
    async revokeMemberTokens(scope) {
      await db.query(
        `UPDATE design_archive_upload_tokens SET revoked_at = NOW()
         WHERE workspace_id = $1 AND owner_member_id = $2 AND app_user_id = $3 AND revoked_at IS NULL`,
        scopeValues(scope),
      );
    },
  } satisfies ArchiveUploadTokenStore;
}
