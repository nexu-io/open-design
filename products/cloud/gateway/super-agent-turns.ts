import { readFile, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import {
  PILOT_TURN_HOLD_TTL_MS,
  parseStoredPilotGrant,
  type PilotTurnStore,
  type StoredPilotGrant,
} from '../shared/contracts/pilot-turns.ts';
import { isSuperAgentId } from '../shared/super-agent.ts';
import type { WorkspaceStore } from '../workspace.ts';
import { atomicAssetJson } from './asset-library.ts';

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException)?.code === 'EPERM';
  }
}

/**
 * Keeps turn holds and Pilot grants as files under the conversations directory (`leases/` and `pilot-grants/`),
 * for processes that share one disk: the desktop's windows. A hold names the process ID, so one left by a process
 * that is gone does not count.
 */
export class DiskPilotTurnStore implements PilotTurnStore {
  private readonly store: WorkspaceStore;
  private readonly root: string;

  constructor(store: WorkspaceStore, root: string) {
    this.store = store;
    this.root = root;
  }

  private file(dir: 'leases' | 'pilot-grants', chatId: string) {
    if (!isSuperAgentId(chatId)) throw new Error('CONVERSATION_NOT_FOUND');
    return this.store.safePath(`${dir}/${chatId}.json`, this.root);
  }

  private async holderPid(chatId: string): Promise<number> {
    try {
      const lease = JSON.parse(await readFile(await this.file('leases', chatId), 'utf8')) as { pid?: unknown; heartbeatAt?: unknown };
      const heartbeatAt = typeof lease?.heartbeatAt === 'number' ? lease.heartbeatAt : 0;
      if (Date.now() - heartbeatAt > PILOT_TURN_HOLD_TTL_MS) return 0;
      return typeof lease?.pid === 'number' ? lease.pid : 0;
    } catch {
      return 0;
    }
  }

  async hold(chatId: string): Promise<boolean> {
    if (await this.heldElsewhere(chatId)) return false;
    await atomicAssetJson(await this.file('leases', chatId), { pid: process.pid, heartbeatAt: Date.now() });
    return true;
  }

  async release(chatId: string): Promise<void> {
    if (await this.heldElsewhere(chatId)) return;
    await rm(await this.file('leases', chatId), { force: true }).catch(() => {});
  }

  async heldElsewhere(chatId: string): Promise<boolean> {
    const pid = await this.holderPid(chatId);
    return Boolean(pid) && pid !== process.pid && isProcessAlive(pid);
  }

  async readGrant(chatId: string): Promise<StoredPilotGrant | null> {
    try {
      return parseStoredPilotGrant(JSON.parse(await readFile(await this.file('pilot-grants', chatId), 'utf8')));
    } catch {
      return null;
    }
  }

  async saveGrant(chatId: string, stored: StoredPilotGrant): Promise<boolean> {
    if (await this.heldElsewhere(chatId)) return false;
    await atomicAssetJson(await this.file('pilot-grants', chatId), stored);
    return true;
  }

  async removeGrant(chatId: string, grantId: string): Promise<void> {
    if ((await this.readGrant(chatId))?.grant.id !== grantId) return;
    await rm(await this.file('pilot-grants', chatId), { force: true }).catch(() => {});
  }

  async listGrants(): Promise<string[]> {
    const names = await readdir(path.join(this.root, 'pilot-grants')).catch(() => [] as string[]);
    return names.flatMap(name => {
      const chatId = name.endsWith('.json') ? name.slice(0, -'.json'.length) : '';
      return isSuperAgentId(chatId) ? [chatId] : [];
    });
  }
}

/** Turn stores bound to conversation directories; a directory without one keeps its turns on disk. */
const boundStores = new Map<string, PilotTurnStore>();

/** Makes the conversations in `directory` keep their turns in `turns`; call before they are first used. */
export function setPilotTurnStore(directory: string, turns: PilotTurnStore): void {
  boundStores.set(path.resolve(directory), turns);
}

export function pilotTurnStoreFor(store: WorkspaceStore, root: string): PilotTurnStore {
  return boundStores.get(path.resolve(store.directory)) ?? new DiskPilotTurnStore(store, root);
}
