import { createHash } from 'node:crypto';
import { and, asc, desc, eq, notInArray, sql, type SQL } from 'drizzle-orm';
import {
  CHAT_SAVE_CONFLICT,
  CHAT_TURN_HELD_ELSEWHERE,
  type ChatStore,
  type ConversationOwner,
  type ConversationStores,
  type ConversationStoresByOwner,
  type StoredChat,
  type StoredChatMessage,
  type StoredUpload,
  type VersionedChat,
} from '../contracts/agent-conversations.ts';
import type { Database } from '../db/client.ts';
import { asInsert, asUpdate } from '../db/helpers.ts';
import { agentChatMessages, agentChatProjects, agentChats, agentPreferences, agentUploads } from '../db/schema/agent-conversations.ts';
import { agentTurns } from '../db/schema/agent-turns.ts';
import { PROCESS_TURN_HOLDER, turnHolderValue } from './agent-turns.ts';

/** How many conversations' messages a process remembers, to tell which messages a save changed. */
const REMEMBERED_CHATS = 500;

/**
 * JSON text PostgreSQL's jsonb accepts. JSON.stringify writes U+0000 and an unpaired surrogate (left by cutting text
 * between the halves of an emoji) as `\u` escapes that jsonb refuses; the first is dropped, the second becomes U+FFFD.
 * Only an escape preceded by an even number of backslashes is a character; any other is literal text.
 */
export function sanitizeJsonbEscapes(json: string): string {
  return json.replace(
    /(?<!\\)((?:\\\\)*)\\u(0000|d[89a-f][0-9a-f]{2})/gi,
    (_match, backslashes: string, code: string) => backslashes + (code === '0000' ? '' : '\\ufffd'),
  );
}

export function jsonbText(value: unknown): string {
  return sanitizeJsonbEscapes(JSON.stringify(value));
}

/** JSON with keys in order, so a message gives the same text however jsonb reordered its keys. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(item => item === undefined ? 'null' : canonicalJson(item)).join(',')}]`;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort()
      .filter(key => record[key] !== undefined)
      .map(key => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** A message's fingerprint, the same before and after it is kept in jsonb. */
function fingerprint(message: StoredChatMessage): string {
  return createHash('sha1').update(sanitizeJsonbEscapes(canonicalJson(message))).digest('base64');
}

/**
 * The `message_id` key of a message. A message ID can carry text from an Agent (`tool:<callId>`), so it is keyed by
 * the text jsonb keeps of it, and an ID that is then not short printable ASCII by a hash of that text; the ID itself
 * stays in `data`. The ID read back from `data` therefore gives the same key. A plain ID never starts with `#`, so
 * it cannot equal a hashed key.
 */
export function messageKey(id: string): string {
  const kept = jsonbText(id);
  const text = JSON.parse(kept) as string;
  return /^[\x21\x22\x24-\x7e][\x21-\x7e]{0,199}$/.test(text)
    ? text
    : `#${createHash('sha256').update(kept).digest('base64url')}`;
}

/** A value for a jsonb column, in a form jsonb accepts. */
const jsonb = (value: unknown): SQL => sql`${jsonbText(value)}::jsonb`;

/** Resolve only this member's conversations. Earlier projects can predate the Pilot mount table. */
export async function findMotionProjectChat(db: Database, owner: ConversationOwner, projectId: string): Promise<string | null> {
  const hasArtifact = sql`${agentChats.data}->'artifacts' @> ${jsonb([{ kind: 'motion-project', projectId }])}`;
  const hasHandoff = sql`${agentChats.data}->'externalHandoff' @> ${jsonb({ studio: 'motion', projectId })}`;
  const hasProject = sql`exists (${db.select({ id: agentChatProjects.chatId }).from(agentChatProjects).where(and(
    eq(agentChatProjects.workspaceId, agentChats.workspaceId),
    eq(agentChatProjects.userId, agentChats.userId),
    eq(agentChatProjects.chatId, agentChats.chatId),
    eq(agentChatProjects.studio, 'motion'),
    eq(agentChatProjects.projectId, projectId),
  ))})`;
  // Do not let an empty handoff displace a conversation with actual user instructions.
  const hasMessages = sql`exists (${db.select({ id: agentChatMessages.messageId }).from(agentChatMessages).where(and(
    eq(agentChatMessages.workspaceId, agentChats.workspaceId),
    eq(agentChatMessages.userId, agentChats.userId),
    eq(agentChatMessages.chatId, agentChats.chatId),
    sql`${agentChatMessages.data}->>'role' = 'user'`,
  ))})`;
  const [match] = await db.select({ chatId: agentChats.chatId }).from(agentChats)
    .where(and(eq(agentChats.workspaceId, owner.workspaceId), eq(agentChats.userId, owner.userId),
      sql`(${hasArtifact} or ${hasHandoff} or ${hasProject})`))
    .orderBy(desc(hasMessages), desc(agentChats.updatedAt), asc(agentChats.chatId)).limit(1);
  return match?.chatId ?? null;
}

/** How this process last read or saved one message. */
interface KnownMessage {
  fingerprint: string;
  position: number;
}

/**
 * Keeps every person's conversations, Agent preferences and upload records in PostgreSQL (OPEND-6399), so any API
 * replica serves them. A conversation is one `agent_chats` row plus one `agent_chat_messages` row per message: a
 * save writes the conversation row and only the messages that changed since this process last read or saved it.
 * A message keeps its position while the messages around it change, so dropping the oldest message rewrites no
 * other. `holder` names this process; `createPgPilotTurnStores` must be given the same name.
 */
export function createPgConversationStores(db: Database, options: { holder?: string } = {}): ConversationStoresByOwner {
  const holder = options.holder ?? PROCESS_TURN_HOLDER;
  if (holder.includes('#')) throw new Error('Turn holder name must not contain "#"');
  /** Per conversation, each message as this process last read or saved it. */
  const known = new Map<string, Map<string, KnownMessage>>();
  const remember = (key: string, messages: Map<string, KnownMessage>) => {
    known.delete(key);
    known.set(key, messages);
    if (known.size > REMEMBERED_CHATS) known.delete(known.keys().next().value!);
  };

  return {
    forOwner(owner: ConversationOwner): ConversationStores {
      const chatRow = (chatId: string): SQL => and(
        eq(agentChats.workspaceId, owner.workspaceId),
        eq(agentChats.userId, owner.userId),
        eq(agentChats.chatId, chatId),
      )!;
      const messageRows = (chatId: string): SQL => and(
        eq(agentChatMessages.workspaceId, owner.workspaceId),
        eq(agentChatMessages.userId, owner.userId),
        eq(agentChatMessages.chatId, chatId),
      )!;
      const keyOf = (chatId: string) => `${owner.workspaceId}:${owner.userId}:${chatId}`;
      const assemble = (data: Record<string, unknown>, chatId: string, messages: StoredChatMessage[]): StoredChat =>
        ({ ...data, id: chatId, messages });

      const chats: ChatStore = {
        async read(chatId) {
          // One snapshot, so the messages are those of the version read.
          return db.transaction(async tx => {
            const [found] = await tx
              .select({ version: agentChats.version, data: agentChats.data })
              .from(agentChats)
              .where(chatRow(chatId));
            if (!found) return null;
            const rows = await tx
              .select({ data: agentChatMessages.data, position: agentChatMessages.position })
              .from(agentChatMessages)
              .where(messageRows(chatId))
              .orderBy(asc(agentChatMessages.position), asc(agentChatMessages.messageId));
            const messages = rows.map(row => row.data as StoredChatMessage);
            remember(keyOf(chatId), new Map(rows.map((row, index) => [
              messages[index].id,
              { fingerprint: fingerprint(messages[index]), position: row.position },
            ])));
            return { chat: assemble(found.data, chatId, messages), version: found.version };
          }, { isolationLevel: 'repeatable read' });
        },

        async list() {
          const rows = await db
            .select({ chatId: agentChats.chatId, version: agentChats.version, data: agentChats.data })
            .from(agentChats)
            .where(and(eq(agentChats.workspaceId, owner.workspaceId), eq(agentChats.userId, owner.userId)));
          if (!rows.length) return [];
          const messageRowsOfOwner = await db
            .select({ chatId: agentChatMessages.chatId, data: agentChatMessages.data })
            .from(agentChatMessages)
            .where(and(eq(agentChatMessages.workspaceId, owner.workspaceId), eq(agentChatMessages.userId, owner.userId)))
            .orderBy(asc(agentChatMessages.chatId), asc(agentChatMessages.position), asc(agentChatMessages.messageId));
          const messages = new Map<string, StoredChatMessage[]>();
          for (const row of messageRowsOfOwner) {
            const list = messages.get(row.chatId) ?? [];
            list.push(row.data as StoredChatMessage);
            messages.set(row.chatId, list);
          }
          return rows.map((row): VersionedChat => ({
            chat: assemble(row.data, row.chatId, messages.get(row.chatId) ?? []),
            version: row.version,
          }));
        },

        async listForSummary() {
          const rows = await db
            .select({ chatId: agentChats.chatId, version: agentChats.version, data: agentChats.data })
            .from(agentChats)
            .where(and(eq(agentChats.workspaceId, owner.workspaceId), eq(agentChats.userId, owner.userId)));
          if (!rows.length) return [];
          // Omit heavy `tool` and `reasoning` rows when building sidebar summaries (OPEND-6708).
          const messageRowsOfOwner = await db
            .select({ chatId: agentChatMessages.chatId, data: agentChatMessages.data })
            .from(agentChatMessages)
            .where(and(
              eq(agentChatMessages.workspaceId, owner.workspaceId),
              eq(agentChatMessages.userId, owner.userId),
              sql`COALESCE(${agentChatMessages.data}->>'role', '') NOT IN ('tool', 'reasoning')`,
            ))
            .orderBy(asc(agentChatMessages.chatId), asc(agentChatMessages.position), asc(agentChatMessages.messageId));
          const messages = new Map<string, StoredChatMessage[]>();
          for (const row of messageRowsOfOwner) {
            const list = messages.get(row.chatId) ?? [];
            list.push(row.data as StoredChatMessage);
            messages.set(row.chatId, list);
          }
          return rows.map((row): VersionedChat => ({
            chat: assemble(row.data, row.chatId, messages.get(row.chatId) ?? []),
            version: row.version,
          }));
        },

        async save(chat, { version, turn }) {
          const { messages, ...data } = chat;
          const key = keyOf(chat.id);
          const before = known.get(key);
          // A message keeps its position while it stays after the messages before it; any other takes the next one.
          const after = new Map<string, KnownMessage>();
          let last = -1;
          for (const message of messages) {
            const kept = before?.get(message.id)?.position;
            last = kept !== undefined && kept > last ? kept : last + 1;
            after.set(message.id, { fingerprint: fingerprint(message), position: last });
          }
          const changed = messages.filter(message => {
            const was = before?.get(message.id);
            const now = after.get(message.id)!;
            return was?.fingerprint !== now.fingerprint || was.position !== now.position;
          });

          const saved = await db.transaction(async tx => {
            if (turn) {
              // Only the turn's holder saves it; the lock keeps the hold from moving until the save commits.
              const [held] = await tx
                .select({ holder: agentTurns.holder })
                .from(agentTurns)
                .where(and(
                  eq(agentTurns.workspaceId, owner.workspaceId),
                  eq(agentTurns.userId, owner.userId),
                  eq(agentTurns.chatId, chat.id),
                ))
                .for('share');
              if (held?.holder !== turnHolderValue(holder, turn)) throw new Error(CHAT_TURN_HELD_ELSEWHERE);
            }
            const next = version === null
              ? await tx
                .insert(agentChats)
                .values(asInsert(agentChats, { ...owner, chatId: chat.id, version: 1, data: jsonb(data) }))
                .onConflictDoNothing()
                .returning({ version: agentChats.version })
              : await tx
                .update(agentChats)
                .set(asUpdate(agentChats, { data: jsonb(data), version: sql`${agentChats.version} + 1`, updatedAt: sql`now()` }))
                .where(and(chatRow(chat.id), eq(agentChats.version, version)))
                .returning({ version: agentChats.version });
            if (!next.length) throw new Error(CHAT_SAVE_CONFLICT);
            // `chat` has every message the conversation had at `version`: a message it does not have was removed.
            await tx.delete(agentChatMessages).where(messages.length
              ? and(messageRows(chat.id), notInArray(agentChatMessages.messageId, messages.map(message => messageKey(message.id))))
              : messageRows(chat.id));
            if (changed.length) {
              await tx
                .insert(agentChatMessages)
                .values(changed.map(message => asInsert(agentChatMessages, {
                  ...owner,
                  chatId: chat.id,
                  messageId: messageKey(message.id),
                  position: after.get(message.id)!.position,
                  data: jsonb(message),
                })))
                .onConflictDoUpdate({
                  target: [agentChatMessages.workspaceId, agentChatMessages.userId, agentChatMessages.chatId, agentChatMessages.messageId],
                  set: asUpdate(agentChatMessages, {
                    position: sql`excluded.position`,
                    data: sql`excluded.data`,
                    updatedAt: sql`now()`,
                  }),
                });
            }
            return next[0].version;
          });
          remember(key, after);
          return saved;
        },

        async remove(chatId) {
          await db.delete(agentChats).where(chatRow(chatId));
          known.delete(keyOf(chatId));
        },
      };

      const preferencesRow = and(eq(agentPreferences.workspaceId, owner.workspaceId), eq(agentPreferences.userId, owner.userId));
      const uploadRow = (uploadId: string) => and(
        eq(agentUploads.workspaceId, owner.workspaceId),
        eq(agentUploads.userId, owner.userId),
        eq(agentUploads.uploadId, uploadId),
      );

      return {
        chats,
        preferences: {
          async read() {
            const [found] = await db.select({ data: agentPreferences.data }).from(agentPreferences).where(preferencesRow);
            return found?.data ?? null;
          },
          // The row is locked from the read to the write, so an update another replica makes in between waits.
          async update(change) {
            return db.transaction(async (tx) => {
              const created = await tx
                .insert(agentPreferences)
                .values(asInsert(agentPreferences, { ...owner, data: jsonb({}) }))
                .onConflictDoNothing()
                .returning({ userId: agentPreferences.userId });
              const [found] = created.length
                ? []
                : await tx.select({ data: agentPreferences.data }).from(agentPreferences).where(preferencesRow).for('update');
              const next = change(found?.data ?? null);
              await tx
                .update(agentPreferences)
                .set(asUpdate(agentPreferences, { data: jsonb(next), updatedAt: sql`now()` }))
                .where(preferencesRow);
              return next;
            });
          },
        },
        uploads: {
          async read(uploadId) {
            const [found] = await db.select({ data: agentUploads.data }).from(agentUploads).where(uploadRow(uploadId));
            return (found?.data as StoredUpload | undefined) ?? null;
          },
          async save(upload) {
            await db
              .insert(agentUploads)
              .values(asInsert(agentUploads, { ...owner, uploadId: upload.id, data: jsonb(upload) }))
              .onConflictDoUpdate({
                target: [agentUploads.workspaceId, agentUploads.userId, agentUploads.uploadId],
                set: asUpdate(agentUploads, { data: sql`excluded.data`, updatedAt: sql`now()` }),
              });
          },
          // One conditional update, so the database decides the one claim that binds an upload nobody holds yet:
          // replicas claiming it at the same time cannot both read it unbound and both save their own conversation.
          async claimChat(uploadId, chatId) {
            const claimed = await db
              .update(agentUploads)
              .set(asUpdate(agentUploads, {
                data: sql`jsonb_set(${agentUploads.data}, '{chatId}', to_jsonb(${chatId}::text), true)`,
                updatedAt: sql`now()`,
              }))
              .where(and(uploadRow(uploadId), sql`${agentUploads.data}->>'chatId' is null`))
              .returning({ uploadId: agentUploads.uploadId });
            if (claimed.length) return 'claimed';
            const [found] = await db.select({ data: agentUploads.data }).from(agentUploads).where(uploadRow(uploadId));
            if (!found) return 'not_found';
            const bound = found.data.chatId;
            return typeof bound === 'string' && bound.toLowerCase() === chatId.toLowerCase()
              ? 'already_claimed_same'
              : 'conflict';
          },
          async releaseChat(uploadId, chatId) {
            await db
              .update(agentUploads)
              .set(asUpdate(agentUploads, { data: sql`${agentUploads.data} - 'chatId'`, updatedAt: sql`now()` }))
              .where(and(uploadRow(uploadId), sql`lower(${agentUploads.data}->>'chatId') = lower(${chatId}::text)`));
          },
          async listByChat(chatId) {
            const rows = await db
              .select({ data: agentUploads.data })
              .from(agentUploads)
              .where(and(
                eq(agentUploads.workspaceId, owner.workspaceId),
                eq(agentUploads.userId, owner.userId),
                sql`lower(${agentUploads.data}->>'chatId') = lower(${chatId}::text)`,
              ))
              .orderBy(desc(agentUploads.updatedAt))
              .limit(200);
            return rows.map(row => row.data as StoredUpload);
          },
        },
      };
    },
  };
}
