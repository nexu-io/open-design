import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { and, desc, eq, isNotNull, isNull, ne, or, lt, gte, sql, type SQL } from 'drizzle-orm';
import {
  PILOT_TURN_HOLD_TTL_MS,
  parseStoredPilotGrant,
  type PilotTurnOwner,
  type PilotTurnStore,
  type PilotTurnStores,
  type StoredPilotGrant,
} from '../contracts/pilot-turns.ts';
import type { Database, DbExecutor } from '../db/client.ts';
import { asInsert, asUpdate } from '../db/helpers.ts';
import { agentChatMessages, agentChats } from '../db/schema/agent-conversations.ts';
import { agentTurns } from '../db/schema/agent-turns.ts';
import type { AppConfig } from '../infra/config.ts';
import { openSecret, sealSecret, secretBoxKey } from '../infra/secret-box.ts';

/** Heartbeats older than this belong to a process that is gone. Compared with the database clock. */
const staleBefore = sql`now() - make_interval(secs => ${Math.ceil(PILOT_TURN_HOLD_TTL_MS / 1000)}::int)`;
/** Maximum window a detached Pilot grant without a live holder may keep a Motion project soft-locked. */
const DETACHED_GRANT_LOCK_MAX_AGE_MS = 30 * 60 * 1000;
const detachedGrantCutoff = sql`now() - make_interval(secs => ${Math.ceil(DETACHED_GRANT_LOCK_MAX_AGE_MS / 1000)}::int)`;

/** This process's name as a turn holder; the conversation store checks it before a turn's save. */
export const PROCESS_TURN_HOLDER = `${hostname().replaceAll('#', '_')}:${process.pid}:${randomUUID()}`;

/** Encodes an optional per-turn monotonic fencing token into the `agent_turns.holder` value. */
export function turnHolderValue(holder: string, token?: boolean | string): string {
  return typeof token === 'string' && token.length > 0 ? `${holder}#${token}` : holder;
}

export interface ActiveProjectAgentTurn {
  readonly chatId: string;
  readonly state: 'running' | 'waiting';
}

export function extractActiveAgentTurnState(chatData: unknown): 'running' | 'waiting' | null {
  if (!chatData || typeof chatData !== 'object') return null;
  const state = (chatData as { state?: unknown }).state;
  return state === 'running' || state === 'waiting' ? state : null;
}

/**
 * Checks whether a serialized Super Agent conversation header (`agent_chats.data` or in-memory
 * `SuperAgentChat`) references a specific Motion project via artifacts or external handoff.
 */
export function chatReferencesMotionProject(chatData: unknown, projectId: string): boolean {
  if (!projectId || !chatData || typeof chatData !== 'object') return false;
  const record = chatData as {
    artifacts?: unknown;
    externalHandoff?: unknown;
    messages?: unknown;
  };
  if (Array.isArray(record.artifacts)) {
    for (const item of record.artifacts) {
      if (
        item &&
        typeof item === 'object' &&
        (item as { kind?: unknown }).kind === 'motion-project' &&
        (item as { projectId?: unknown }).projectId === projectId
      ) {
        return true;
      }
    }
  }
  if (
    record.externalHandoff &&
    typeof record.externalHandoff === 'object' &&
    (record.externalHandoff as { studio?: unknown }).studio === 'motion' &&
    (record.externalHandoff as { projectId?: unknown }).projectId === projectId
  ) {
    return true;
  }
  if (Array.isArray(record.messages)) {
    for (let i = record.messages.length - 1; i >= 0; i -= 1) {
      const msg = record.messages[i];
      if (msg && typeof msg === 'object' && (msg as { role?: unknown }).role === 'user') {
        return messageReferencesMotionProject(msg, projectId);
      }
    }
  }
  return false;
}

/** Checks whether a Super Agent user message attaches a specific Motion project. */
export function messageReferencesMotionProject(messageData: unknown, projectId: string): boolean {
  if (!projectId || !messageData || typeof messageData !== 'object') return false;
  const attachments = (messageData as { attachments?: unknown }).attachments;
  if (!Array.isArray(attachments)) return false;
  return attachments.some(
    (att) =>
      att &&
      typeof att === 'object' &&
      (att as { kind?: unknown }).kind === 'motion-project' &&
      (att as { id?: unknown }).id === projectId,
  );
}

/**
 * Looks up whether any live Super Agent turn in the workspace is currently running or waiting
 * against the given Motion project (OPEND-6424). Reads PostgreSQL `agent_turns` + `agent_chats`
 * so every API replica sees the same soft-lock state and releases immediately on terminal states
 * (`idle` / `failed` / `cancelled`) or stale heartbeat expiry.
 */
export async function findActiveMotionAgentTurn(
  db: Database,
  workspaceId: string,
  projectId: string,
): Promise<ActiveProjectAgentTurn | null> {
  if (!projectId) return null;
  const rows = await db
    .select({
      chatId: agentTurns.chatId,
      userId: agentTurns.userId,
      chatData: agentChats.data,
    })
    .from(agentTurns)
    .innerJoin(
      agentChats,
      and(
        eq(agentChats.workspaceId, agentTurns.workspaceId),
        eq(agentChats.userId, agentTurns.userId),
        eq(agentChats.chatId, agentTurns.chatId),
      ),
    )
    .where(
      and(
        eq(agentTurns.workspaceId, workspaceId),
        or(
          and(isNotNull(agentTurns.holder), gte(agentTurns.heartbeatAt, staleBefore)),
          and(isNotNull(agentTurns.grantId), gte(agentTurns.updatedAt, detachedGrantCutoff)),
        ),
      ),
    );

  const candidates: Array<{ chatId: string; userId: string; state: 'running' | 'waiting' }> = [];
  for (const row of rows) {
    const state = extractActiveAgentTurnState(row.chatData);
    if (!state) continue;
    if (chatReferencesMotionProject(row.chatData, projectId)) {
      return { chatId: row.chatId, state };
    }
    candidates.push({ chatId: row.chatId, userId: row.userId, state });
  }

  // Fallback for a first-turn Motion continuation where the project was attached on the latest
  // user message before being added to `chat.artifacts`. Filter to `role = 'user'` in SQL so
  // turns with many tool/reasoning rows never push the user message out of the window.
  for (const candidate of candidates) {
    const [latestUserMessage] = await db
      .select({ data: agentChatMessages.data })
      .from(agentChatMessages)
      .where(
        and(
          eq(agentChatMessages.workspaceId, workspaceId),
          eq(agentChatMessages.userId, candidate.userId),
          eq(agentChatMessages.chatId, candidate.chatId),
          sql`${agentChatMessages.data}->>'role' = 'user'`,
        ),
      )
      .orderBy(desc(agentChatMessages.position))
      .limit(1);
    if (latestUserMessage && messageReferencesMotionProject(latestUserMessage.data, projectId)) {
      return { chatId: candidate.chatId, state: candidate.state };
    }
  }

  return null;
}

type GrantKeyConfig = Pick<AppConfig, 'PILOT_GRANT_ENCRYPTION_KEY' | 'AUTH_MODE' | 'ALLOW_INSECURE_DEV_AUTH' | 'NODE_ENV'>;

/**
 * Keeps every person's turn holds and Pilot grants in `agent_turns` (OPEND-6399), so a turn left by one API
 * replica is seen and picked up by another. `holder` names this process; tests pass one per simulated process.
 */
export function createPgPilotTurnStores(
  db: DbExecutor,
  config: GrantKeyConfig,
  options: { holder?: string } = {},
): PilotTurnStores {
  const key = secretBoxKey(config.PILOT_GRANT_ENCRYPTION_KEY, config, 'opengame-dev-only-pilot-grant-key');
  if (!key) throw new Error('PILOT_GRANT_ENCRYPTION_KEY is required to keep cloud turns in PostgreSQL');
  const holder = options.holder ?? PROCESS_TURN_HOLDER;
  if (holder.includes('#')) throw new Error('Turn holder name must not contain "#"');

  return {
    forOwner(owner: PilotTurnOwner): PilotTurnStore {
      const row = (chatId: string): SQL => and(
        eq(agentTurns.workspaceId, owner.workspaceId),
        eq(agentTurns.userId, owner.userId),
        eq(agentTurns.chatId, chatId),
      )!;
      const aad = (chatId: string) => ['pilot-grant', 1, owner.workspaceId, owner.userId, chatId];
      // A row lives only while a process holds the turn or a grant is saved.
      const prune = (chatId: string) =>
        db.delete(agentTurns).where(and(row(chatId), isNull(agentTurns.holder), isNull(agentTurns.grantId)));

      return {
        async hold(chatId, token) {
          const effectiveHolder = turnHolderValue(holder, token);
          const held = await db
            .insert(agentTurns)
            .values(asInsert(agentTurns, { ...owner, chatId, holder: effectiveHolder, heartbeatAt: sql`now()`, updatedAt: sql`now()` }))
            .onConflictDoUpdate({
              target: [agentTurns.workspaceId, agentTurns.userId, agentTurns.chatId],
              set: asUpdate(agentTurns, { holder: effectiveHolder, heartbeatAt: sql`now()`, updatedAt: sql`now()` }),
              setWhere: or(
                isNull(agentTurns.holder),
                eq(agentTurns.holder, effectiveHolder),
                isNull(agentTurns.heartbeatAt),
                lt(agentTurns.heartbeatAt, staleBefore),
              ),
            })
            .returning({ chatId: agentTurns.chatId });
          return held.length > 0;
        },

        async release(chatId, token) {
          const matchHolder = typeof token === 'string' && token.length > 0
            ? eq(agentTurns.holder, turnHolderValue(holder, token))
            : sql`split_part(${agentTurns.holder}, '#', 1) = ${holder}`;
          await db
            .update(agentTurns)
            .set(asUpdate(agentTurns, { holder: null, heartbeatAt: null, updatedAt: sql`now()` }))
            .where(and(row(chatId), matchHolder));
          await prune(chatId);
        },

        async heldElsewhere(chatId, token) {
          const otherHolder = typeof token === 'string' && token.length > 0
            ? ne(agentTurns.holder, turnHolderValue(holder, token))
            : sql`split_part(${agentTurns.holder}, '#', 1) <> ${holder}`;
          const rows = await db
            .select({ chatId: agentTurns.chatId })
            .from(agentTurns)
            .where(and(row(chatId), isNotNull(agentTurns.holder), otherHolder, gte(agentTurns.heartbeatAt, staleBefore)));
          return rows.length > 0;
        },

        async readGrant(chatId) {
          const [found] = await db
            .select({ sealed: agentTurns.grantSealed })
            .from(agentTurns)
            .where(row(chatId));
          if (!found?.sealed) return null;
          try {
            return parseStoredPilotGrant(JSON.parse(openSecret(key, found.sealed, aad(chatId)).toString('utf8')));
          } catch {
            // Sealed with another key: this process cannot use the grant, and callers leave the row to a replica
            // with the right key. The warning names a key that differs between replicas or was replaced.
            console.warn('[agent-turns] A stored Pilot grant could not be opened; check PILOT_GRANT_ENCRYPTION_KEY', { chatId });
            throw new Error('PILOT_GRANT_UNREADABLE');
          }
        },

        async saveGrant(chatId, stored: StoredPilotGrant, token) {
          // Only the process holding the turn keeps its grant: one that lost the hold must not replace the grant
          // the turn's new holder uses.
          const effectiveHolder = turnHolderValue(holder, token);
          const grant = { grantId: stored.grant.id, grantSealed: sealSecret(key, JSON.stringify(stored), aad(chatId)) };
          const saved = await db
            .update(agentTurns)
            .set(asUpdate(agentTurns, { ...grant, updatedAt: sql`now()` }))
            .where(and(row(chatId), eq(agentTurns.holder, effectiveHolder)))
            .returning({ chatId: agentTurns.chatId });
          return saved.length > 0;
        },

        async removeGrant(chatId, grantId) {
          await db
            .update(agentTurns)
            .set(asUpdate(agentTurns, { grantId: null, grantSealed: null, updatedAt: sql`now()` }))
            .where(and(row(chatId), eq(agentTurns.grantId, grantId)));
          await prune(chatId);
        },

        async listGrants() {
          const rows = await db
            .select({ chatId: agentTurns.chatId })
            .from(agentTurns)
            .where(and(
              eq(agentTurns.workspaceId, owner.workspaceId),
              eq(agentTurns.userId, owner.userId),
              isNotNull(agentTurns.grantId),
            ));
          return rows.map(item => item.chatId);
        },
      };
    },

    async listDetached() {
      // A process that stopped between taking a hold and saving a grant leaves a row nothing else removes.
      await db.delete(agentTurns).where(and(isNull(agentTurns.grantId), lt(agentTurns.heartbeatAt, staleBefore)));
      return db
        .selectDistinct({ workspaceId: agentTurns.workspaceId, userId: agentTurns.userId })
        .from(agentTurns)
        .where(and(
          isNotNull(agentTurns.grantId),
          or(isNull(agentTurns.holder), isNull(agentTurns.heartbeatAt), lt(agentTurns.heartbeatAt, staleBefore)),
        ));
    },
  };
}
