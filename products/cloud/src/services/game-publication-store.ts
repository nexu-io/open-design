import { and, eq, sql } from 'drizzle-orm';
import type { Database, DbExecutor } from '../db/client.ts';
import { gameWebPublications as table } from '../db/schema/index.ts';

export type GamePublication = typeof table.$inferSelect;
export interface PublicationOwnerScope {
  workspaceId: string;
  ownerId: string;
}
export interface GamePublicationStore {
  byGame(id: string, owner?: PublicationOwnerScope): Promise<GamePublication | null>;
  bySlug(slug: string): Promise<GamePublication | null>;
  mutate(
    id: string,
    update: (previous: GamePublication | null) => Promise<GamePublication>,
    owner?: PublicationOwnerScope,
  ): Promise<GamePublication>;
}

export function pgGamePublications(db: Database, targetKind: 'game' | 'motion' | 'design' = 'game'): GamePublicationStore {
  const byGame = async (tx: DbExecutor, id: string, owner?: PublicationOwnerScope) => {
    const predicate = owner
      ? and(eq(table.workspaceId, owner.workspaceId), eq(table.ownerId, owner.ownerId), eq(table.gameId, id), eq(table.targetKind, targetKind))
      : and(eq(table.gameId, id), eq(table.targetKind, targetKind));
    return (await tx.select().from(table).where(predicate))[0] ?? null;
  };
  return {
    byGame: (id, owner) => byGame(db, id, owner),
    async bySlug(slug) {
      return (await db.select().from(table).where(and(eq(table.slug, slug), eq(table.targetKind, targetKind))))[0] ?? null;
    },
    mutate: (id, update, owner) => db.transaction(async tx => {
      // Serialize first publication as well as updates, stop, resume and link rotation.
      const lockKey = owner
        ? `${targetKind}-share:${owner.workspaceId}:${owner.ownerId}:${id}`
        : `${targetKind}-share:${id}`;
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`);
      const previous = await byGame(tx, id, owner);
      const next = await update(previous);
      if (previous) await tx.update(table).set(next).where(eq(table.id, previous.id));
      else await tx.insert(table).values(next);
      return next;
    }),
  };
}
