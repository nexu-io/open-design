/**
 * Which conversation project table each workspace directory uses (OPEND-6489). The cloud bridge binds each
 * person's directory to their rows in PostgreSQL; a directory nobody bound keeps its records in memory, which only
 * tests and the desktop, where no cloud Agent runs, rely on.
 */
import path from 'node:path';
import type { ChatProjectRecord, ChatProjectStore } from '../shared/contracts/agent-chat-projects.ts';

const bound = new Map<string, ChatProjectStore>();
const inMemory = new Map<string, ChatProjectStore>();

export function setChatProjectStore(directory: string, store: ChatProjectStore): void {
  bound.set(path.resolve(directory), store);
}

/** A conversation project table kept in memory. */
export function memoryChatProjectStore(): ChatProjectStore {
  const records = new Map<string, ChatProjectRecord[]>();
  return {
    async list(chatId) {
      return [...(records.get(chatId) ?? [])];
    },
    async add(chatId, project) {
      const list = records.get(chatId) ?? [];
      const index = list.findIndex(item => item.studio === project.studio && item.projectId === project.projectId);
      if (index >= 0) {
        const existing = list[index];
        if (existing.shelfProjectId || !project.shelfProjectId) return existing;
        const filled = { ...existing, shelfProjectId: project.shelfProjectId };
        records.set(chatId, list.map((item, at) => (at === index ? filled : item)));
        return filled;
      }
      const record = { ...project, addedAt: Date.now() };
      records.set(chatId, [...list, record]);
      return record;
    },
  };
}

export function chatProjectStoreFor(directory: string): ChatProjectStore {
  const key = path.resolve(directory);
  const store = bound.get(key) ?? inMemory.get(key) ?? memoryChatProjectStore();
  if (!bound.has(key)) inMemory.set(key, store);
  return store;
}

/** Whether the person a workspace directory belongs to may still change projects: an editor or above (OPEND-6489). */
export type PilotWriteAccessCheck = () => Promise<boolean>;

const writeAccess = new Map<string, PilotWriteAccessCheck>();

/**
 * Binds the check that decides how a cloud Agent session mounts the person's projects. The cloud bridge binds each
 * person's directory; an unbound directory (tests, the desktop) mounts projects as the project table records them.
 */
export function setPilotWriteAccess(directory: string, check: PilotWriteAccessCheck | undefined): void {
  if (check) writeAccess.set(path.resolve(directory), check);
  else writeAccess.delete(path.resolve(directory));
}

export function pilotWriteAccessFor(directory: string): PilotWriteAccessCheck | undefined {
  return writeAccess.get(path.resolve(directory));
}
