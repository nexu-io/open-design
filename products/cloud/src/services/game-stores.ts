import { createHash } from 'node:crypto';
import { and, asc, eq, like, or, sql, type SQL } from 'drizzle-orm';
import {
  defaultVisibilityForWorkspace,
  type ResourceVisibility,
} from '../auth/resource-visibility.ts';
import {
  GAME_RECEIPT_CONFLICT,
  GAME_SAVE_CONFLICT,
  type GameOwner,
  type GameReceiptRecord,
  type GameStore,
  type GameStoresByOwner,
  type GameVisibilityRecord,
  type StoredGameRecord,
} from '../contracts/game-store.ts';
import type { Database } from '../db/client.ts';
import { asInsert, asUpdate } from '../db/helpers.ts';
import { users, workspaces } from '../db/schema/auth.ts';
import { workspaceGames } from '../db/schema/games.ts';
import { idempotencyReceipts } from '../db/schema/jobs.ts';
import { jsonbText } from './agent-conversations.ts';
import { heldAdvisoryLocks } from './pg-held-lock.ts';

/** How long a delivery waits for another replica delivering the same game, as the desktop's file lock does. */
const DELIVERY_LOCK_WAIT_MS = 30_000;
/** How often a waiting delivery tries the lock again; it holds no connection in between. */
const DELIVERY_LOCK_RETRY_MS = 250;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What a game's create or remix receipt keeps: the request's intent, then the attempt that completed it. */
interface ReceiptPayload {
  intent: GameReceiptRecord;
  completion?: GameReceiptRecord;
}

interface TrackedGameBasis {
  version: number;
  ownerUserId: string;
}

const jsonb = (value: unknown): SQL => sql`${jsonbText(value)}::jsonb`;
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const conflict = () =>
  Object.assign(new Error('requestId was already used for a different game'), { code: GAME_RECEIPT_CONFLICT });
const isPgUniqueViolation = (error: unknown): boolean => {
  if (!error || typeof error !== 'object') return false;
  const record = error as { code?: unknown; cause?: unknown };
  if (record.code === '23505') return true;
  if (record.cause && typeof record.cause === 'object' && (record.cause as { code?: unknown }).code === '23505') {
    return true;
  }
  return false;
};

/**
 * Keeps every person's game metadata in the `games` table and their create and remix receipts in
 * `idempotency_receipts` (OPEND-6399), so any API replica serves the same games.
 *
 * Visibility rules (OPEND-8266):
 * - In personal workspaces, games remain strictly private to `(workspace_id, user_id)`.
 * - In team workspaces, games default to `visibility = 'team'` so teammates in the same workspace
 *   can list, read, play, remix, edit, and serialize deliveries on shared team games while still
 *   keeping `visibility = 'private'` games isolated to their creator.
 */
export function createPgGameStores(pool: Database): GameStoresByOwner {
  // A delivery holds one pool connection: the store's queries made for its work use the lock's connection.
  const deliveries = heldAdvisoryLocks(pool, { waitMs: DELIVERY_LOCK_WAIT_MS, retryMs: DELIVERY_LOCK_RETRY_MS });
  const executor = deliveries.executor;

  const isTeamWorkspace = async (workspaceId: string): Promise<boolean> => {
    const [ws] = await executor()
      .select({ workspaceType: workspaces.workspaceType })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
      .limit(1);
    return ws?.workspaceType === 'team';
  };

  return {
    forOwner(owner: GameOwner): GameStore {
      const ownGameRow = (gameId: string, ownerUserId = owner.userId): SQL =>
        and(
          eq(workspaceGames.workspaceId, owner.workspaceId),
          eq(workspaceGames.userId, ownerUserId),
          eq(workspaceGames.gameId, gameId),
        )!;

      // Receipts are kept per workspace; the scope keeps each person's request keys apart.
      const ownScope = `og-game:${owner.userId}`;
      const receiptRow = (key: string, scope = ownScope): SQL =>
        and(
          eq(idempotencyReceipts.workspaceId, owner.workspaceId),
          eq(idempotencyReceipts.scope, scope),
          eq(idempotencyReceipts.requestId, key),
        )!;

      /** The version & true creator row each record this store read or saved was at. */
      const versions = new WeakMap<StoredGameRecord, TrackedGameBasis>();
      /** Remembered creator userId for team-shared games & their Shelf receipt keys. */
      const receiptOwnerByKey = new Map<string, string>();

      const loadOwnerProfile = async (
        userId: string,
      ): Promise<{ ownerName: string | null; ownerAvatarUrl: string | null }> => {
        if (!UUID_RE.test(userId)) {
          return { ownerName: null, ownerAvatarUrl: null };
        }
        try {
          const [row] = await executor()
            .select({ displayName: users.displayName, avatarUrl: users.avatarUrl })
            .from(users)
            .where(eq(users.id, userId))
            .limit(1);
          return {
            ownerName: row?.displayName ?? null,
            ownerAvatarUrl: row?.avatarUrl ?? null,
          };
        } catch {
          return { ownerName: null, ownerAvatarUrl: null };
        }
      };

      const resolveReadableRow = async (
        gameId: string,
      ): Promise<{
        userId: string;
        data: Record<string, unknown>;
        version: number;
        visibility: ResourceVisibility;
      } | null> => {
        const [mine] = await executor()
          .select({
            userId: workspaceGames.userId,
            data: workspaceGames.data,
            version: workspaceGames.version,
            visibility: workspaceGames.visibility,
          })
          .from(workspaceGames)
          .where(ownGameRow(gameId))
          .limit(1);
        if (mine) return mine;

        if (!(await isTeamWorkspace(owner.workspaceId))) return null;

        const [shared] = await executor()
          .select({
            userId: workspaceGames.userId,
            data: workspaceGames.data,
            version: workspaceGames.version,
            visibility: workspaceGames.visibility,
          })
          .from(workspaceGames)
          .where(
            and(
              eq(workspaceGames.workspaceId, owner.workspaceId),
              eq(workspaceGames.gameId, gameId),
              eq(workspaceGames.visibility, 'team'),
            ),
          )
          .orderBy(asc(workspaceGames.createdAt), asc(workspaceGames.userId))
          .limit(1);
        return shared ?? null;
      };

      const readReceipt = async (key: string): Promise<ReceiptPayload | undefined> => {
        const [own] = await executor()
          .select({ payload: idempotencyReceipts.responsePayload })
          .from(idempotencyReceipts)
          .where(receiptRow(key))
          .limit(1);
        if (own?.payload) return own.payload as unknown as ReceiptPayload;

        if (!(await isTeamWorkspace(owner.workspaceId))) return undefined;

        const hintedUserId = receiptOwnerByKey.get(key);
        if (hintedUserId && hintedUserId !== owner.userId) {
          const [hinted] = await executor()
            .select({ payload: idempotencyReceipts.responsePayload })
            .from(idempotencyReceipts)
            .where(receiptRow(key, `og-game:${hintedUserId}`))
            .limit(1);
          const payload = hinted?.payload as unknown as ReceiptPayload | undefined;
          if (payload?.intent?.gameId) {
            const [allowed] = await executor()
              .select({ gameId: workspaceGames.gameId })
              .from(workspaceGames)
              .where(
                and(
                  eq(workspaceGames.workspaceId, owner.workspaceId),
                  eq(workspaceGames.userId, hintedUserId),
                  eq(workspaceGames.gameId, payload.intent.gameId),
                  eq(workspaceGames.visibility, 'team'),
                ),
              )
              .limit(1);
            if (allowed) return payload;
          }
        }

        // Fallback lookup for team-visible game Shelf bindings read by a teammate.
        const candidates = await executor()
          .select({ scope: idempotencyReceipts.scope, payload: idempotencyReceipts.responsePayload })
          .from(idempotencyReceipts)
          .where(
            and(
              eq(idempotencyReceipts.workspaceId, owner.workspaceId),
              eq(idempotencyReceipts.requestId, key),
              like(idempotencyReceipts.scope, 'og-game:%'),
            ),
          );
        for (const candidate of candidates) {
          const payload = candidate.payload as unknown as ReceiptPayload | undefined;
          const creatorUserId = candidate.scope.slice('og-game:'.length);
          if (!payload?.intent?.gameId || !creatorUserId) continue;
          const [allowed] = await executor()
            .select({ gameId: workspaceGames.gameId })
            .from(workspaceGames)
            .where(
              and(
                eq(workspaceGames.workspaceId, owner.workspaceId),
                eq(workspaceGames.userId, creatorUserId),
                eq(workspaceGames.gameId, payload.intent.gameId),
                eq(workspaceGames.visibility, 'team'),
              ),
            )
            .limit(1);
          if (allowed) {
            receiptOwnerByKey.set(key, creatorUserId);
            return payload;
          }
        }
        return undefined;
      };

      const stripTransientFields = (game: StoredGameRecord): StoredGameRecord => {
        const {
          ownerUserId: _ownerUserId,
          ownerName: _ownerName,
          ownerAvatarUrl: _ownerAvatarUrl,
          isOwner: _isOwner,
          visibility: _visibility,
          ...persisted
        } = game;
        return persisted as StoredGameRecord;
      };

      const read = async (gameId: string) => {
        const row = await resolveReadableRow(gameId);
        if (!row) return null;
        const ownerProfile = await loadOwnerProfile(row.userId);
        const game = {
          ...row.data,
          id: gameId,
          visibility: row.visibility,
          ownerUserId: row.userId,
          ownerName: ownerProfile.ownerName,
          ownerAvatarUrl: ownerProfile.ownerAvatarUrl,
          isOwner: row.userId === owner.userId,
        } as StoredGameRecord;
        versions.set(game, { version: row.version, ownerUserId: row.userId });
        if (typeof row.data.shelfRemixReceiptKey === 'string' && row.userId !== owner.userId) {
          receiptOwnerByKey.set(row.data.shelfRemixReceiptKey, row.userId);
        }
        return game;
      };

      const resolveGameVisibility = (game: StoredGameRecord, team: boolean): ResourceVisibility => {
        const requestedVis =
          game.visibility === 'private' || game.visibility === 'team' ? game.visibility : undefined;
        return team ? (requestedVis ?? defaultVisibilityForWorkspace('team')) : 'private';
      };

      const buildInsertValues = (game: StoredGameRecord, team: boolean) => {
        const visibility = resolveGameVisibility(game, team);
        return asInsert(workspaceGames, {
          workspaceId: owner.workspaceId,
          userId: owner.userId,
          ownerMemberId: owner.memberId ?? null,
          gameId: game.id,
          visibility,
          data: jsonb(stripTransientFields(game)),
        });
      };

      return {
        read,

        async ids() {
          const team = await isTeamWorkspace(owner.workspaceId);
          const rows = await executor()
            .select({ gameId: workspaceGames.gameId })
            .from(workspaceGames)
            .where(
              team
                ? and(
                    eq(workspaceGames.workspaceId, owner.workspaceId),
                    or(eq(workspaceGames.userId, owner.userId), eq(workspaceGames.visibility, 'team')),
                  )
                : and(eq(workspaceGames.workspaceId, owner.workspaceId), eq(workspaceGames.userId, owner.userId)),
            )
            .orderBy(asc(workspaceGames.gameId));
          const uniqueIds: string[] = [];
          for (const row of rows) {
            if (uniqueIds.length === 0 || uniqueIds[uniqueIds.length - 1] !== row.gameId) {
              uniqueIds.push(row.gameId);
            }
          }
          return uniqueIds;
        },

        async save(game, basis) {
          // Saving changes an existing game; aligned with Design (OPEND-8266 review #04/#05),
          // in-place source edits are strictly owner-only — teammates must Remix into their own copy.
          const tracked = basis ? versions.get(basis) : undefined;
          let targetOwnerUserId = tracked?.ownerUserId;
          if (!targetOwnerUserId) {
            const existing = await resolveReadableRow(game.id);
            if (!existing) {
              throw Object.assign(new Error(`Game ${game.id} does not exist`), { code: 'ENOENT' });
            }
            targetOwnerUserId = existing.userId;
          }
          if (targetOwnerUserId !== owner.userId) {
            throw Object.assign(
              new Error(`Only the game owner can modify ${game.id}; remix it to create your own copy.`),
              { code: 'FORBIDDEN', status: 403 },
            );
          }
          const expected = tracked?.version;
          const rowCondition = ownGameRow(game.id, owner.userId);
          const [saved] = await executor()
            .update(workspaceGames)
            .set(
              asUpdate(workspaceGames, {
                data: jsonb(stripTransientFields(game)),
                version: sql`${workspaceGames.version} + 1`,
                updatedAt: sql`now()`,
              }),
            )
            .where(expected === undefined ? rowCondition : and(rowCondition, eq(workspaceGames.version, expected)))
            .returning({ version: workspaceGames.version });
          if (saved) {
            const nextTracked: TrackedGameBasis = { version: saved.version, ownerUserId: owner.userId };
            versions.set(game, nextTracked);
            if (basis) versions.set(basis, nextTracked);
            return;
          }
          if (expected !== undefined && (await read(game.id))) {
            throw Object.assign(new Error(`Game ${game.id} was changed by another request`), {
              code: GAME_SAVE_CONFLICT,
            });
          }
          throw Object.assign(new Error(`Game ${game.id} does not exist`), { code: 'ENOENT' });
        },

        async remove(gameId) {
          // Deleting a game is strictly owner-only (OPEND-8266 review #04/#05).
          const existing = await resolveReadableRow(gameId);
          if (!existing) return;
          if (existing.userId !== owner.userId) {
            throw Object.assign(
              new Error(`Only the game owner can delete ${gameId}.`),
              { code: 'FORBIDDEN', status: 403 },
            );
          }
          await executor().delete(workspaceGames).where(ownGameRow(gameId, owner.userId));
        },

        async readIntent(key) {
          return (await readReceipt(key))?.intent;
        },

        async installIntent(key, intent) {
          // A game receipt never expires: it is how a Shelf project is shown to belong to its game.
          await executor()
            .insert(idempotencyReceipts)
            .values(
              asInsert(idempotencyReceipts, {
                workspaceId: owner.workspaceId,
                scope: ownScope,
                requestId: key,
                inputHash: sha256(intent.fingerprint),
                state: 'pending',
                responsePayload: jsonb({ intent } satisfies ReceiptPayload),
                expiresAt: sql`'infinity'::timestamptz`,
              }),
            )
            .onConflictDoNothing();
          const recorded = (await readReceipt(key))?.intent;
          if (!recorded) throw new Error(`The receipt for game request ${key} is missing`);
          if (recorded.fingerprint !== intent.fingerprint) throw conflict();
          return recorded;
        },

        async readCompletion(key) {
          return (await readReceipt(key))?.completion;
        },

        async complete(key, completion, game) {
          const team = await isTeamWorkspace(owner.workspaceId);
          return executor().transaction(async (tx) => {
            const [row] = await tx
              .select({ payload: idempotencyReceipts.responsePayload })
              .from(idempotencyReceipts)
              .where(receiptRow(key))
              .for('update');
            const payload = row?.payload as unknown as ReceiptPayload | undefined;
            if (!payload) throw new Error(`The receipt for game request ${key} is missing`);
            if (payload.completion) return payload.completion;
            await tx
              .update(idempotencyReceipts)
              .set(
                asUpdate(idempotencyReceipts, {
                  state: 'completed',
                  responsePayload: jsonb({ intent: payload.intent, completion } satisfies ReceiptPayload),
                  updatedAt: sql`now()`,
                }),
              )
              .where(receiptRow(key));
            // Atomic game reservation inside the completion transaction (OPEND-8266 review #05):
            // Serialize concurrent team completions on (workspace_id, game_id) with an advisory xact
            // lock + partial unique index `uq_games_workspace_game_team` so two teammates can never
            // both insert a 'team'-visible game with the same gameId.
            const insertVisibility = resolveGameVisibility(game, team);
            const insertValues = buildInsertValues(game, team);
            if (team && insertVisibility === 'team') {
              await tx.execute(
                sql`SELECT pg_advisory_xact_lock(hashtextextended(${`og-game-team:${owner.workspaceId}:${game.id}`}, 0))`,
              );
              const [teammateConflict] = await tx
                .select({ userId: workspaceGames.userId })
                .from(workspaceGames)
                .where(
                  and(
                    eq(workspaceGames.workspaceId, owner.workspaceId),
                    eq(workspaceGames.gameId, game.id),
                    eq(workspaceGames.visibility, 'team'),
                    sql`${workspaceGames.userId} <> ${owner.userId}`,
                  ),
                )
                .limit(1);
              if (teammateConflict) {
                throw conflict();
              }
            }
            let inserted: Array<{ gameId: string }>;
            try {
              inserted = await tx
                .insert(workspaceGames)
                .values(insertValues)
                .onConflictDoNothing({ target: [workspaceGames.workspaceId, workspaceGames.userId, workspaceGames.gameId] })
                .returning({ gameId: workspaceGames.gameId });
            } catch (error) {
              if (isPgUniqueViolation(error)) throw conflict();
              throw error;
            }
            if (inserted.length === 0) {
              // Existing row under this owner+gameId: keep idempotent behavior if the same game
              // already exists, otherwise surface conflict rather than silently losing the completion.
              const [existingOwn] = await tx
                .select({ gameId: workspaceGames.gameId })
                .from(workspaceGames)
                .where(ownGameRow(game.id))
                .limit(1);
              if (!existingOwn) {
                throw conflict();
              }
            }
            return completion;
          });
        },

        // The game was recorded with its completion, so it is available already; missing means deleted since.
        settle: (_key, completion) => read(completion.gameId),

        async place(game) {
          const team = await isTeamWorkspace(owner.workspaceId);
          try {
            await executor().insert(workspaceGames).values(buildInsertValues(game, team));
          } catch (error) {
            if (isPgUniqueViolation(error)) throw conflict();
            throw error;
          }
        },

        async withDeliveryLock(gameId, work) {
          // Serialize deliveries across teammates sharing the same team game by locking the true owner row.
          const existing = await resolveReadableRow(gameId);
          const lockOwnerUserId = existing?.userId ?? owner.userId;
          return deliveries.withLock(
            `og-game-delivery:${owner.workspaceId}:${lockOwnerUserId}:${gameId}`,
            work,
            `Timed out waiting for another delivery of game ${gameId}`,
          );
        },
      };
    },

    async ownersOf(gameId) {
      const rows = await executor()
        .select({ workspaceId: workspaceGames.workspaceId, userId: workspaceGames.userId })
        .from(workspaceGames)
        .where(eq(workspaceGames.gameId, gameId))
        .orderBy(asc(workspaceGames.workspaceId), asc(workspaceGames.userId));
      return rows;
    },

    async updateVisibility(workspaceId, actorUserId, gameId, visibility, options = {}): Promise<GameVisibilityRecord | null> {
      const team = options.workspaceType !== undefined ? options.workspaceType === 'team' : await isTeamWorkspace(workspaceId);
      if (!team && visibility === 'team') {
        throw Object.assign(new Error('Team visibility is only available inside a team workspace.'), {
          code: 'INVALID_ARGUMENT',
          status: 400,
        });
      }
      const [mine] = await executor()
        .select({
          userId: workspaceGames.userId,
          visibility: workspaceGames.visibility,
        })
        .from(workspaceGames)
        .where(
          and(
            eq(workspaceGames.workspaceId, workspaceId),
            eq(workspaceGames.userId, actorUserId),
            eq(workspaceGames.gameId, gameId),
          ),
        )
        .limit(1);

      let target = mine;
      if (!target && team && options.canManageOthers) {
        const [shared] = await executor()
          .select({
            userId: workspaceGames.userId,
            visibility: workspaceGames.visibility,
          })
          .from(workspaceGames)
          .where(
            and(
              eq(workspaceGames.workspaceId, workspaceId),
              eq(workspaceGames.gameId, gameId),
              eq(workspaceGames.visibility, 'team'),
            ),
          )
          .orderBy(asc(workspaceGames.createdAt), asc(workspaceGames.userId))
          .limit(1);
        target = shared;
      }
      if (!target) return null;

      let updated: GameVisibilityRecord | undefined;
      try {
        [updated] = await executor()
          .update(workspaceGames)
          .set(asUpdate(workspaceGames, { visibility, updatedAt: sql`now()` }))
          .where(
            and(
              eq(workspaceGames.workspaceId, workspaceId),
              eq(workspaceGames.userId, target.userId),
              eq(workspaceGames.gameId, gameId),
            ),
          )
          .returning({
            gameId: workspaceGames.gameId,
            workspaceId: workspaceGames.workspaceId,
            ownerUserId: workspaceGames.userId,
            visibility: workspaceGames.visibility,
          });
      } catch (error) {
        if (isPgUniqueViolation(error)) {
          throw Object.assign(
            new Error('Another team member already owns a team-visible game with this ID.'),
            { code: GAME_RECEIPT_CONFLICT, status: 409 },
          );
        }
        throw error;
      }
      return updated ?? null;
    },
  };
}
