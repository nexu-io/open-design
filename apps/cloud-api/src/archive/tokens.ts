import { randomBytes } from 'node:crypto';
import type { DesignBillingScope } from '../contracts/auth.js';
import { CloudError } from '../contracts/errors.js';

export type ArchiveTokenScope = Pick<DesignBillingScope, 'appUserId' | 'workspaceId' | 'workspaceMemberId'>;

export interface ArchiveUploadTokenStore {
  issueToken(scope: ArchiveTokenScope, ttlMs?: number): string;
  verifyToken(token: string, scope: ArchiveTokenScope): void;
  revokeToken(token: string): void;
  revokeMemberTokens(scope: ArchiveTokenScope): void;
}

function matches(a: ArchiveTokenScope, b: ArchiveTokenScope) {
  return a.appUserId === b.appUserId && a.workspaceId === b.workspaceId &&
    a.workspaceMemberId === b.workspaceMemberId;
}

export function createMemoryUploadTokenStore(now = Date.now): ArchiveUploadTokenStore {
  const tokens = new Map<string, ArchiveTokenScope & { expiresAt: number }>();
  return {
    issueToken({ appUserId, workspaceId, workspaceMemberId }, ttlMs = 15 * 60_000) {
      if (!Number.isSafeInteger(ttlMs) || ttlMs <= 0) throw new CloudError('INVALID_ARGUMENT', 'Invalid token TTL');
      const time = now();
      for (const [key, value] of tokens) if (value.expiresAt <= time) tokens.delete(key);
      const token = randomBytes(32).toString('base64url');
      tokens.set(token, { appUserId, workspaceId, workspaceMemberId, expiresAt: time + ttlMs });
      return token;
    },
    verifyToken(token, scope) {
      const record = tokens.get(token);
      if (!record || record.expiresAt <= now() || !matches(record, scope)) {
        throw new CloudError('UNAUTHORIZED', 'Invalid or expired archive upload token');
      }
    },
    revokeToken(token) {
      tokens.delete(token);
    },
    revokeMemberTokens(scope) {
      for (const [token, record] of tokens) if (matches(record, scope)) tokens.delete(token);
    },
  };
}
