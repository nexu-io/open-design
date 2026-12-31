import { readFile, readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import type {
  ChatStore,
  ConversationStores,
  PreferenceStore,
  StoredChat,
  StoredUpload,
  UploadStore,
} from '../shared/contracts/agent-conversations.ts';
import { isSuperAgentId } from '../shared/super-agent.ts';
import type { WorkspaceStore } from '../workspace.ts';
import { atomicAssetJson } from './asset-library.ts';
import { boundConversationStores } from './conversation-store-bindings.ts';
import { readSettings, writeSettings } from './settings-storage.ts';

/**
 * Keeps conversations as `chats/<id>.json` under the conversation service's directory, for processes that share
 * one disk: the desktop's windows. A save replaces the whole file, and versions are not tracked.
 */
function diskChatStore(store: WorkspaceStore, root: string): ChatStore {
  const file = (chatId: string) => {
    if (!isSuperAgentId(chatId)) throw new Error('CONVERSATION_NOT_FOUND');
    return store.safePath(`chats/${chatId}.json`, root);
  };
  const read = async (chatId: string) => {
    let raw: string;
    try {
      raw = await readFile(await file(chatId), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
    return { chat: JSON.parse(raw) as StoredChat, version: 0 };
  };
  return {
    read,
    async list() {
      const names = await readdir(path.join(root, 'chats')).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return [] as string[];
        throw error;
      });
      const chats = await Promise.all(names
        .filter(name => name.endsWith('.json') && isSuperAgentId(name.slice(0, -5)))
        .map(name => read(name.slice(0, -5))));
      return chats.filter(chat => chat !== null);
    },
    async save(chat) {
      await atomicAssetJson(await file(chat.id), chat);
      return 0;
    },
    async remove(chatId) {
      await rm(await file(chatId), { force: true });
    },
  };
}

/** Keeps the Agent preferences in `preferences.json`. */
function diskPreferenceStore(store: WorkspaceStore, root: string): PreferenceStore {
  const file = () => store.safePath('preferences.json', root);
  return {
    async read() {
      return readSettings<Record<string, unknown> | null>(await file(), null);
    },
    async update(change) {
      const target = await file();
      let saved: Record<string, unknown> | null | undefined;
      try {
        saved = await readSettings<Record<string, unknown> | null>(target, null);
      } catch (error) {
        // A damaged file can never be read; any other failure may pass.
        if (!((error as { cause?: unknown }).cause instanceof SyntaxError)) throw error;
      }
      const next = change(saved);
      await writeSettings(target, next);
      return next;
    },
  };
}

/**
 * Keeps each upload's record in `uploads/<id>/meta.json`, next to its bytes. A claim is one read and one write run
 * with no other change of the same record in between, so two conversations claiming one draft upload cannot both
 * win here. Other processes sharing the folder are the desktop's own windows, which the person drives one at a time.
 */
function diskUploadStore(store: WorkspaceStore, root: string): UploadStore {
  const file = (uploadId: string) => store.safePath(`uploads/${uploadId}/meta.json`, root);
  const read = async (uploadId: string) => {
    if (!isSuperAgentId(uploadId)) return null;
    const raw = await readFile(await file(uploadId), 'utf8').catch(() => null);
    return raw ? JSON.parse(raw) as StoredUpload : null;
  };
  const save = async (upload: StoredUpload) => {
    await atomicAssetJson(await file(upload.id), upload);
  };
  /** The changes of each upload queued behind one another, so a claim sees the record its own read left. */
  const queues = new Map<string, Promise<void>>();
  const oneAtATime = <T>(uploadId: string, run: () => Promise<T>): Promise<T> => {
    const queued = (queues.get(uploadId) ?? Promise.resolve()).then(run, run);
    const settled = queued.then(() => {}, () => {});
    queues.set(uploadId, settled);
    void settled.then(() => {
      if (queues.get(uploadId) === settled) queues.delete(uploadId);
    });
    return queued;
  };
  return {
    read,
    save,
    claimChat(uploadId, chatId) {
      return oneAtATime(uploadId, async () => {
        const found = await read(uploadId);
        if (!found) return 'not_found';
        const bound = typeof found.chatId === 'string' ? found.chatId : undefined;
        if (bound) return bound.toLowerCase() === chatId.toLowerCase() ? 'already_claimed_same' : 'conflict';
        await save({ ...found, chatId });
        return 'claimed';
      });
    },
    releaseChat(uploadId, chatId) {
      return oneAtATime(uploadId, async () => {
        const found = await read(uploadId);
        if (!found || typeof found.chatId !== 'string' || found.chatId.toLowerCase() !== chatId.toLowerCase()) return;
        const released = { ...found };
        delete released.chatId;
        await save(released);
      });
    },
    async listByChat(chatId) {
      const normalizedChatId = chatId.trim().toLowerCase();
      if (!isSuperAgentId(normalizedChatId)) return [];
      const uploadDir = path.join(root, 'uploads');
      const names = await readdir(uploadDir).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return [] as string[];
        throw error;
      });
      const matched: Array<{ upload: StoredUpload; mtimeMs: number }> = [];
      for (const uploadId of names) {
        if (!isSuperAgentId(uploadId)) continue;
        const metaPath = await file(uploadId).catch(() => null);
        if (!metaPath) continue;
        const [raw, info] = await Promise.all([
          readFile(metaPath, 'utf8').catch(() => null),
          stat(metaPath).catch(() => null),
        ]);
        if (!raw) continue;
        let parsed: StoredUpload;
        try {
          parsed = JSON.parse(raw) as StoredUpload;
        } catch {
          continue;
        }
        if (typeof parsed?.chatId !== 'string' || parsed.chatId.toLowerCase() !== normalizedChatId) continue;
        matched.push({ upload: parsed, mtimeMs: info?.mtimeMs ?? 0 });
      }
      matched.sort((a, b) => b.mtimeMs - a.mtimeMs || a.upload.id.localeCompare(b.upload.id));
      return matched.slice(0, 200).map(entry => entry.upload);
    },
  };
}

/** The stores of the conversation service at `root` in `store`: the bound ones, otherwise the disk. */
export function conversationStoresFor(store: WorkspaceStore, root: string): ConversationStores {
  return boundConversationStores(store.directory) ?? {
    chats: diskChatStore(store, root),
    preferences: diskPreferenceStore(store, root),
    uploads: diskUploadStore(store, root),
  };
}
