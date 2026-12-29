import {
  CHAT_SAVE_CONFLICT,
  CHAT_TURN_HELD_ELSEWHERE,
  type ConversationStores,
  type StoredUpload,
} from '../src/contracts/agent-conversations.ts';
import { turnHolderValue } from '../src/services/agent-turns.ts';
import type { SuperAgentChat } from '../shared/super-agent.ts';

/**
 * Conversation stores every simulated replica shares, as PostgreSQL is shared in the cloud: versions refuse a save
 * over a newer one and, given `holderOf`, a turn's save is refused unless the saving replica holds the turn.
 * `beforeSave` runs queued steps just before the next saves, to save from "another replica" in between a read and
 * a save; `failPreferenceReads` makes reading preferences fail as an unreachable database does.
 */
export function sharedConversations(holderOf?: (chatId: string) => string | undefined) {
  const chats = new Map<string, { version: number; json: string }>();
  const uploads = new Map<string, StoredUpload>();
  const beforeSave: (() => void)[] = [];
  const state = { failPreferenceReads: false };
  let preferences: Record<string, unknown> | null = null;
  const stored = (chatId: string) => JSON.parse(chats.get(chatId)!.json) as SuperAgentChat;
  /** Saves a change to the conversation as another replica does. */
  const saveElsewhere = (chatId: string, change: (chat: SuperAgentChat) => void) => {
    const found = chats.get(chatId)!;
    const chat = JSON.parse(found.json) as SuperAgentChat;
    change(chat);
    chats.set(chatId, { version: found.version + 1, json: JSON.stringify(chat) });
  };
  const replica = (holder: string): ConversationStores => ({
    chats: {
      read: async chatId => {
        const found = chats.get(chatId);
        return found ? { chat: JSON.parse(found.json), version: found.version } : null;
      },
      list: async () => [...chats.values()].map(found => ({ chat: JSON.parse(found.json), version: found.version })),
      save: async (chat, { version, turn }) => {
        beforeSave.shift()?.();
        if (turn && holderOf && holderOf(chat.id) !== turnHolderValue(holder, turn)) {
          throw new Error(CHAT_TURN_HELD_ELSEWHERE);
        }
        if ((chats.get(chat.id)?.version ?? null) !== version) throw new Error(CHAT_SAVE_CONFLICT);
        const next = (version ?? 0) + 1;
        chats.set(chat.id, { version: next, json: JSON.stringify(chat) });
        return next;
      },
      remove: async chatId => { chats.delete(chatId); },
    },
    preferences: {
      read: async () => {
        if (state.failPreferenceReads) throw new Error('connection terminated');
        return preferences && structuredClone(preferences);
      },
      update: async change => {
        if (state.failPreferenceReads) throw new Error('connection terminated');
        const next = change(preferences && structuredClone(preferences));
        preferences = structuredClone(next);
        return next;
      },
    },
    uploads: {
      read: async uploadId => structuredClone(uploads.get(uploadId)) ?? null,
      save: async upload => { uploads.set(upload.id, structuredClone(upload)); },
      // Like the database, the first claim of an unbound upload wins; a second conversation is refused without a
      // turn in between, because the check and the write are one synchronous step.
      claimChat: async (uploadId, chatId) => {
        const found = uploads.get(uploadId);
        if (!found) return 'not_found';
        const bound = typeof found.chatId === 'string' ? found.chatId : undefined;
        if (bound) return bound.toLowerCase() === chatId.toLowerCase() ? 'already_claimed_same' : 'conflict';
        uploads.set(uploadId, { ...found, chatId });
        return 'claimed';
      },
      releaseChat: async (uploadId, chatId) => {
        const found = uploads.get(uploadId);
        if (!found || typeof found.chatId !== 'string' || found.chatId.toLowerCase() !== chatId.toLowerCase()) return;
        const released = { ...found };
        delete released.chatId;
        uploads.set(uploadId, released);
      },
    },
  });
  return {
    chats,
    uploads,
    beforeSave,
    state,
    replica,
    stored,
    saveElsewhere,
    preferences: () => preferences,
  };
}
