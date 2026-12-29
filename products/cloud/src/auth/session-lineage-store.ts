/**
 * Storage of the merged-site sign-in lineage in `auth_sessions.lineage_root` (PG is authoritative). A merged-host
 * session handed off from an application-host session records that session's id, and the root records its own, so a
 * lineage is every row sharing one `lineage_root`. Nothing writes the column while the merged site is off.
 */
import { and, eq, gt, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Database } from '../db/client.ts';
import { asUpdate } from '../db/helpers.ts';
import { authSessions } from '../db/schema/auth.ts';
import type { AuthSessionRecord } from './store.ts';

export interface SessionLineageStore {
  /** Revokes the session like `revokeSessionByTokenHash`, also returning its lineage root (null outside one). */
  revokeByTokenHash(tokenHash: string): Promise<{ revoked: boolean; lineageRoot: string | null }>;
  /** Makes an active, unexpired session a lineage root (keeping an existing root); null when it is not active. */
  markRoot(sessionId: string): Promise<string | null>;
  /**
   * Adds an active session without a lineage to the lineage while it has fewer than `maxMembers` active members,
   * serialized per root so concurrent joins cannot exceed the cap; false when it is full, the root or the session is
   * not active, or the session is already linked.
   */
  link(sessionId: string, lineageRoot: string, maxMembers: number): Promise<boolean>;
  /** Active, unexpired members, the root included. */
  countActive(lineageRoot: string): Promise<number>;
  /** True when any member was revoked; natural expiry does not count. */
  isRevoked(lineageRoot: string): Promise<boolean>;
  /** Revokes every unrevoked member; returns the token hashes it revoked. */
  revoke(lineageRoot: string): Promise<string[]>;
  /** Token hashes of the other members of the session's lineage, in any state; empty outside a lineage. */
  listPartners(tokenHash: string): Promise<string[]>;
}

/** The lineage root a session row carries (PG rows include the column; other rows carry none). */
export function sessionLineageRoot(row: AuthSessionRecord): string | null {
  return (row as AuthSessionRecord & { lineageRoot?: string | null }).lineageRoot ?? null;
}

export function pgSessionLineageStore(db: Database): SessionLineageStore {
  const active = () => and(isNull(authSessions.revokedAt), gt(authSessions.expiresAt, new Date()));
  return {
    async revokeByTokenHash(tokenHash) {
      const [row] = await db
        .update(authSessions)
        .set(asUpdate(authSessions, { revokedAt: sql`now()` }))
        .where(and(eq(authSessions.tokenHash, tokenHash), isNull(authSessions.revokedAt)))
        .returning({ lineageRoot: authSessions.lineageRoot });
      return { revoked: Boolean(row), lineageRoot: row?.lineageRoot ?? null };
    },
    async markRoot(sessionId) {
      const [row] = await db
        .update(authSessions)
        .set(asUpdate(authSessions, { lineageRoot: sql`coalesce(${authSessions.lineageRoot}, ${authSessions.id})` }))
        .where(and(eq(authSessions.id, sessionId), active()))
        .returning({ lineageRoot: authSessions.lineageRoot });
      return row?.lineageRoot ?? null;
    },
    async link(sessionId, lineageRoot, maxMembers) {
      return await db.transaction(async (tx) => {
        // Locking the active root row serializes joins of one lineage, so the count below cannot go stale.
        const [root] = await tx
          .select({ id: authSessions.id })
          .from(authSessions)
          .where(and(eq(authSessions.id, lineageRoot), eq(authSessions.lineageRoot, lineageRoot), active()))
          .for('update');
        if (!root) return false;
        const [members] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(authSessions)
          .where(and(eq(authSessions.lineageRoot, lineageRoot), active()));
        if (Number(members?.count ?? 0) >= maxMembers) return false;
        const rows = await tx
          .update(authSessions)
          .set(asUpdate(authSessions, { lineageRoot }))
          .where(and(eq(authSessions.id, sessionId), isNull(authSessions.lineageRoot), active()))
          .returning({ id: authSessions.id });
        return rows.length > 0;
      });
    },
    async countActive(lineageRoot) {
      const [row] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(authSessions)
        .where(and(eq(authSessions.lineageRoot, lineageRoot), active()));
      return Number(row?.count ?? 0);
    },
    async isRevoked(lineageRoot) {
      const rows = await db
        .select({ id: authSessions.id })
        .from(authSessions)
        .where(and(eq(authSessions.lineageRoot, lineageRoot), isNotNull(authSessions.revokedAt)))
        .limit(1);
      return rows.length > 0;
    },
    async revoke(lineageRoot) {
      const rows = await db
        .update(authSessions)
        .set(asUpdate(authSessions, { revokedAt: sql`now()` }))
        .where(and(eq(authSessions.lineageRoot, lineageRoot), isNull(authSessions.revokedAt)))
        .returning({ tokenHash: authSessions.tokenHash });
      return rows.map(row => row.tokenHash);
    },
    async listPartners(tokenHash) {
      const [own] = await db
        .select({ lineageRoot: authSessions.lineageRoot })
        .from(authSessions)
        .where(eq(authSessions.tokenHash, tokenHash))
        .limit(1);
      if (!own?.lineageRoot) return [];
      const rows = await db
        .select({ tokenHash: authSessions.tokenHash })
        .from(authSessions)
        .where(eq(authSessions.lineageRoot, own.lineageRoot));
      return rows.map(row => row.tokenHash).filter(hash => hash !== tokenHash);
    },
  };
}

/**
 * The in-memory store's lineage, over its session map. Revocation goes through the store's own
 * `revokeSessionByTokenHash`, so a test that fails that write sees the failure here too.
 */
export function inMemorySessionLineageStore(
  sessions: Map<string, AuthSessionRecord>,
  revokeSessionByTokenHash: (tokenHash: string) => Promise<boolean>,
): SessionLineageStore {
  type Row = AuthSessionRecord & { lineageRoot?: string | null };
  const rows = () => [...sessions.values()] as Row[];
  const isActive = (row: Row) => !row.revokedAt && row.expiresAt.getTime() > Date.now();
  const members = (lineageRoot: string) => rows().filter(row => row.lineageRoot === lineageRoot);
  return {
    async revokeByTokenHash(tokenHash) {
      const row = rows().find(entry => entry.tokenHash === tokenHash && !entry.revokedAt);
      const revoked = await revokeSessionByTokenHash(tokenHash);
      return { revoked, lineageRoot: revoked ? row?.lineageRoot ?? null : null };
    },
    async markRoot(sessionId) {
      const row = sessions.get(sessionId) as Row | undefined;
      if (!row || !isActive(row)) return null;
      row.lineageRoot ??= row.id;
      return row.lineageRoot;
    },
    async link(sessionId, lineageRoot, maxMembers) {
      // No await between the checks and the write: one synchronous step, like the locked PG transaction.
      const row = sessions.get(sessionId) as Row | undefined;
      const root = sessions.get(lineageRoot) as Row | undefined;
      if (!row || !isActive(row) || row.lineageRoot || !root || !isActive(root) || root.lineageRoot !== lineageRoot) return false;
      if (members(lineageRoot).filter(isActive).length >= maxMembers) return false;
      row.lineageRoot = lineageRoot;
      return true;
    },
    async countActive(lineageRoot) {
      return members(lineageRoot).filter(isActive).length;
    },
    async isRevoked(lineageRoot) {
      return members(lineageRoot).some(row => row.revokedAt);
    },
    async revoke(lineageRoot) {
      const revoked: string[] = [];
      for (const row of members(lineageRoot)) {
        if (row.revokedAt) continue;
        row.revokedAt = new Date();
        revoked.push(row.tokenHash);
      }
      return revoked;
    },
    async listPartners(tokenHash) {
      const root = rows().find(row => row.tokenHash === tokenHash)?.lineageRoot;
      return root ? members(root).filter(row => row.tokenHash !== tokenHash).map(row => row.tokenHash) : [];
    },
  };
}
