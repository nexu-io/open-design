/**
 * Where conversations, Agent preferences and upload records are kept (OPEND-6399). The desktop keeps them as
 * files next to the conversations; the cloud keeps them in PostgreSQL so every API replica reads and writes the
 * same data. Records are opaque JSON here: the conversation service owns their shape.
 */

/** One conversation message; `id` is unique within its conversation. */
export interface StoredChatMessage {
  id: string;
  [field: string]: unknown;
}

/** A conversation with its messages, as the conversation service keeps it. */
export interface StoredChat {
  id: string;
  messages: StoredChatMessage[];
  [field: string]: unknown;
}

/** A conversation and the version it was read or saved at. */
export interface VersionedChat {
  chat: StoredChat;
  version: number;
}

/** Thrown by `ChatStore.save` when the conversation was saved by someone else after `version`. */
export const CHAT_SAVE_CONFLICT = 'CHAT_SAVE_CONFLICT';
/** Thrown by `ChatStore.save` for a turn's save when another process holds the conversation's turn. */
export const CHAT_TURN_HELD_ELSEWHERE = 'CHAT_TURN_HELD_ELSEWHERE';

export interface ChatStore {
  /** The conversation, or null when there is none. */
  read(chatId: string): Promise<VersionedChat | null>;
  /** Every conversation of this person. */
  list(): Promise<VersionedChat[]>;
  /**
   * Lightweight conversation list for sidebar summaries (OPEND-6708): may omit heavy `tool` and `reasoning`
   * message payloads that `summarizeSuperAgentChat` does not need. Falls back to `list()` when omitted.
   */
  listForSummary?(): Promise<VersionedChat[]>;
  /**
   * Saves the conversation and returns its new version. `version` is the version it was read or last saved at,
   * null for a new conversation; when it was saved by someone else since, nothing is saved and
   * `CHAT_SAVE_CONFLICT` is thrown. `chat` has every message the conversation had at `version` that it keeps: a
   * message it does not have is removed. A store that keeps one copy per machine may not track versions.
   *
   * `turn` marks the save of a running turn (passing `true` or the turn's fenced hold token): unless this process
   * still holds that turn lease, nothing is saved and `CHAT_TURN_HELD_ELSEWHERE` is thrown, so a stale turn cannot
   * overwrite the conversation.
   */
  save(chat: StoredChat, options: { version: number | null; turn?: boolean | string }): Promise<number>;
  /** Removes the conversation and its messages; nothing happens when there is none. */
  remove(chatId: string): Promise<void>;
}

/** One person's Agent preferences. */
export interface PreferenceStore {
  /** The saved preferences, or null when none are saved. Throws when they are saved but unreadable. */
  read(): Promise<Record<string, unknown> | null>;
  /**
   * Saves what `change` makes of the saved preferences, with no other update in between, and returns it. `change`
   * is given null when none are saved, and undefined when they are saved but can never be read, so they are
   * replaced; when they cannot be read right now the update fails.
   */
  update<T extends Record<string, unknown>>(change: (saved: Record<string, unknown> | null | undefined) => T): Promise<T>;
}

/** What is recorded about one uploaded file; its bytes are kept elsewhere. */
export interface StoredUpload {
  id: string;
  [field: string]: unknown;
}

/**
 * What binding a draft upload to a conversation did. `claimed` bound it now, `already_claimed_same` found it bound to
 * that conversation before, `conflict` found another conversation holding it and left that bind alone, and
 * `not_found` found no such upload.
 */
export type UploadChatClaim = 'claimed' | 'already_claimed_same' | 'conflict' | 'not_found';

/** The records of one person's uploaded files. */
export interface UploadStore {
  /** The record of the upload, or null when there is none. */
  read(uploadId: string): Promise<StoredUpload | null>;
  /** Saves the record, replacing an earlier one of the same upload. */
  save(upload: StoredUpload): Promise<void>;
  /**
   * Binds an upload that no conversation holds yet to `chatId`, in one step, so two conversations claiming the same
   * draft upload at the same time cannot both win (OPEND-6430). A store keeps the first bind: a claim from another
   * conversation reports `conflict` and leaves `chatId` as it was. The bound `chatId` is stored as given.
   */
  claimChat(uploadId: string, chatId: string): Promise<UploadChatClaim>;
  /** Removes the bind a claim made to `chatId`, when the upload still names it, so a failed turn frees the file. */
  releaseChat(uploadId: string, chatId: string): Promise<void>;
  /** Lists uploads bound to `chatId` (case-insensitively), newest first, so `+` / `@` can find them across devices. */
  listByChat?(chatId: string): Promise<StoredUpload[]>;
}

/** Where one person's conversations, preferences and uploads are kept. */
export interface ConversationStores {
  chats: ChatStore;
  preferences: PreferenceStore;
  uploads: UploadStore;
}

export interface ConversationOwner {
  workspaceId: string;
  userId: string;
}

/** Every person's stores, for the cloud bridge. */
export interface ConversationStoresByOwner {
  forOwner(owner: ConversationOwner): ConversationStores;
}
