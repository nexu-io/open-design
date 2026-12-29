import { useSyncExternalStore } from 'react';
import { subscribeAccountChanged } from '../../gameHostBoundary/account';
import { captureStorageScope, flushStorage } from '../../gameHostBoundary/storage';
import type { GameCard, GameCustomization } from '../../../../shared/game-contract';
import { remixStateCustomization } from '../../../../shared/game-remix-inject';
import type { gameApi } from './gameCatalogRuntime';
import { getPrivateSwrIdentity } from '../swrCache';
import { getCachedCloudDisklessMode, getCloudAuthHint } from '../../utils/cloudRuntime';

export const remixScope = () => getCachedCloudDisklessMode()
  ? 'cloud:' + (getCloudAuthHint() === 'guest' ? 'guest' : getPrivateSwrIdentity() ?? 'guest') : '';

type Save = {
  kind: 'selection' | 'agent';
  build: (api: typeof gameApi) => Promise<{ game: GameCard; selection: GameCustomization }>;
};
type Queue = {
  jobs: Save[];
  revisions: Set<string>;
  saved?: GameCard;
  serial: number;
  attempts: number;
  failed?: { kind: Save['kind']; error: Error };
  running?: Promise<GameCard>;
};

const queues = new Map<string, Queue>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  const offAccount = subscribeAccountChanged(listener);
  return () => {
    listeners.delete(listener);
    offAccount();
  };
};
const queueKey = (id: string) => JSON.stringify([remixScope(), id]);
const queueFor = (id: string) => queues.get(queueKey(id));

export function getCopySyncedVersion(id?: string | null): string {
  const queue = id ? queueFor(id) : undefined;
  return queue?.saved ? (queue.saved.shelfRevision ?? queue.saved.updatedAt) + '/' + queue.serial : '';
}

export const useCopySyncedVersion = (id?: string | null) =>
  useSyncExternalStore(subscribe, () => getCopySyncedVersion(id), () => '');

/** Revision aliases only include commits made by this editor in one uninterrupted revision chain. */
export function remixEditRevision(id: string, selected?: string) {
  const queue = queueFor(id);
  return selected && queue?.revisions.has(selected) ? queue.saved?.shelfRevision ?? selected : selected;
}

// Only the mounted storage scope observes pending edits for its leave guard.
function reportRemixChanges(scope: { current(): boolean; remixChanged?(snapshot: () => boolean): void } | undefined) {
  scope?.remixChanged?.(() => {
    const owner = remixScope();
    for (const [key, queue] of queues) {
      if ((queue.running || queue.failed) && JSON.parse(key)[0] === owner) return true;
    }
    return false;
  });
}

function enqueue(id: string, job: Save): Promise<GameCard> {
  const key = queueKey(id);
  const queue: Queue = queues.get(key) ?? { jobs: [], revisions: new Set(), serial: 0, attempts: 0 };
  queues.set(key, queue);
  queue.attempts++;
  if (job.kind === 'selection' && queue.jobs.at(-1)?.kind === 'selection') queue.jobs.pop();
  queue.jobs.push(job);
  if (queue.running) return queue.running;
  const scope = captureStorageScope();
  const requireScope = () => {
    if (scope?.current() === false || key !== queueKey(id) || queue !== queues.get(key)) throw new Error('The active game workspace changed.');
  };
  queue.running = Promise.resolve().then(async () => {
    try {
      while (queue.jobs.length) {
        const next = queue.jobs.shift()!;
        // Automatic hero updates read Shelf and cannot recover an unsaved player selection.
        if (next.kind === 'agent' && queue.failed?.kind === 'selection') continue;
        try {
          const { gameApi } = await import('./gameCatalogRuntime');
          requireScope();
          const { game, selection } = await next.build(gameApi);
          requireScope();
          const revision = remixEditRevision(id, game.shelfRevision);
          const saved = await gameApi.saveRemixState(id, selection, revision);
          requireScope();
          if (saved.id !== id || saved.shelfProjectId !== game.shelfProjectId) throw new Error('Game identity changed while saving.');
          if (revision !== queue.saved?.shelfRevision) queue.revisions.clear();
          if (revision) queue.revisions.add(revision);
          if (saved.shelfRevision) queue.revisions.add(saved.shelfRevision);
          queue.saved = saved;
          queue.serial += 1;
          queue.failed = undefined;
          listeners.forEach(notify => notify());
        } catch (error) {
          queue.failed = { kind: next.kind, error: error instanceof Error ? error : new Error(String(error)) };
        }
      }
      if (queue.failed) throw queue.failed.error;
      return queue.saved!;
    } finally {
      queue.running = undefined;
      reportRemixChanges(scope);
    }
  });
  reportRemixChanges(scope);
  return queue.running;
}

export function persistGameCopy(game: GameCard, selection: GameCustomization, onSaved?: (game: GameCard) => void) {
  const saved = enqueue(game.id, { kind: 'selection', build: async () => ({ game, selection }) });
  return onSaved ? saved.then(card => { onSaved(card); return card; }) : saved;
}

/** Read after the Agent's file edits, then clear any hero override against that very same revision. */
export function persistAgentHero(id: string) {
  return enqueue(id, {
    kind: 'agent',
    build: async gameApi => {
      const game = await gameApi.remixState(id);
      const { hero: _replaced, ...saved } = remixStateCustomization(game.remixState, game.remix);
      return { game, selection: { ...saved, agentHero: true } };
    },
  });
}

export const hasPendingRemixSaves = (id: string) => Boolean(queueFor(id)?.running);
export const remixSaveAttempt = (id: string) => queueFor(id)?.attempts ?? 0;

/** Adopt the head returned by a fresh reopen only if no edit began during that read. */
export function reconcileRemixReopen(game: GameCard, openedAfter: number): 'adopt' | 'same' | 'stale' {
  if (openedAfter !== remixSaveAttempt(game.id)) return 'stale';
  const queue = queueFor(game.id);
  if (!queue) return 'same';
  if (queue.running) return 'stale';
  if (!queue.failed && (!game.shelfRevision || game.shelfRevision === queue.saved?.shelfRevision)) return 'same';
  queue.revisions.clear();
  queue.saved = undefined;
  queue.failed = undefined;
  reportRemixChanges(captureStorageScope());
  return 'adopt';
}
export const hasUnsavedRemixChanges = (id: string) => Boolean(queueFor(id)?.running || queueFor(id)?.failed);

/** A chat can edit several copies without putting any of their IDs in the URL. */
async function flushWorkspaceRemixSaves(): Promise<void> {
  const lifetime = captureStorageScope();
  const scope = remixScope();
  for (;;) {
    if (lifetime?.current() === false || scope !== remixScope()) throw new Error('The active game workspace changed.');
    const pending: Promise<GameCard>[] = [];
    let failure: Error | undefined;
    for (const [key, queue] of queues) {
      if (JSON.parse(key)[0] !== scope) continue;
      if (queue.running) pending.push(queue.running);
      else failure ??= queue.failed?.error;
    }
    if (!pending.length) {
      if (failure) throw failure;
      return;
    }
    // A failed copy must not abort its siblings. Recheck for retries and new queues.
    await Promise.allSettled(pending);
  }
}

export function flushPendingRemixSaves(options: { workspace: true }): Promise<void>;
export function flushPendingRemixSaves(id: string): Promise<GameCard | undefined>;
export async function flushPendingRemixSaves(id: string | { workspace: true }): Promise<GameCard | void> {
  if (typeof id !== 'string') return flushWorkspaceRemixSaves();
  const scope = captureStorageScope();
  const key = queueKey(id);
  const queue = queues.get(key);
  while (queue?.running) await queue.running;
  if (scope?.current()) await flushStorage();
  if (scope?.current() === false || key !== queueKey(id)) throw new Error('The active game workspace changed.');
  if (queue?.failed) throw queue.failed.error;
  return queue?.saved;
}

export async function resolveRemixOutputRevision(id: string, selected?: string) {
  const pending = hasPendingRemixSaves(id);
  const saved = await flushPendingRemixSaves(id);
  return pending && !selected ? saved?.shelfRevision : remixEditRevision(id, selected);
}

export const resetRemixSaveQueues = () => queues.clear();
