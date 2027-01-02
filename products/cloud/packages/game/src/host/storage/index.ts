import { parseWorkspaceRetry, workspaceRetryKey } from "../../../../../shared/chat-submission.ts";
import type { ShellSdk } from "@opendesignai/shell-sdk";
import type { Area, Change, GameHost } from "../types.ts";
import { bridgeKey, initialKeys, storageOwner, targetKey } from "./keys.ts";
import { installCache } from "./swrCache.ts";

export { gameStorageConfig } from "./keys.ts";

const areas = ["local", "session"] as const;
const retryTarget = targetKey("session", workspaceRetryKey);
const reactions = "om.game-feed.reactions.v2:";
const agent = "motion.super-agent.";

function parseIndex(area: Area, prefix: string, raw?: string | null): string[] {
  if (!raw) return [];
  try {
    const list: unknown = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return list.filter(name => {
      if (typeof name !== "string" || !name.startsWith(prefix)) return false;
      try { return Boolean(targetKey(area, name)); } catch {
        // fail-open: An obsolete entry must not invalidate other indexed receipts.
        return false;
      }
    });
  } catch {
    // fail-open: A malformed index still permits hydration of all known keys.
    return [];
  }
}

type Listener = (change: Change) => void;
type Storage = GameHost["storage"] & {
  remixChanged(snapshot: () => boolean): void;
};

export async function createGameStorage(
  { storage }: Pick<ShellSdk, "storage">, account: GameHost["account"] & { read?(): { state: string } }, signal: AbortSignal,
  focusTarget: EventTarget | undefined = typeof window === "undefined" ? undefined : window,
): Promise<Storage> {
  signal.throwIfAborted();
  const listeners = { local: new Set<Listener>(), session: new Set<Listener>() };
  const values = { local: new Map<string, string>(), session: new Map<string, string>() };
  const knownReactions = new Set<string>();
  const knownAgentKeys = { local: new Set<string>(), session: new Set<string>() };
  const pending = new Map<string, { generation: number; cleanup: boolean; done: Promise<void> }>();
  const failures = new Map<string, { area: Area; target: string; value: string | null; cleanup: boolean; error: Error }>();
  const changeListeners = new Set<() => void>();
  let remixPending = () => false;
  function hasChanges() {
    if (failures.size || remixPending()) return true;
    for (const write of pending.values()) if (write.cleanup || write.generation === generation) return true;
    return false;
  }
  function changed() {
    for (const listener of changeListeners) listener();
  }
  const versions = new Map<string, number>();
  let generation = 0;
  let owner = account.owner();
  let scope = storageOwner(account);
  let initializing = true;
  const unavailable = () => account.read?.().state === "unavailable";
  let deferred = unavailable();
  const identity = () => {
    if (!owner) return;
    try {
      const pair = JSON.parse(owner);
      if (Array.isArray(pair) && typeof pair[0] === "string") return { user: pair[0], workspace: pair[1] };
    } catch {
      // fail-open: An opaque owner cannot authorize a draft.
    }
  };
  let user = identity()?.user;

  const indexKey = () => "agent.index.v1:" + (scope ?? "guest");
  const reactionIndex = "feed.reactions.index.v1";

  function emit(area: Area, key: string | null) {
    const newValue = key === null ? null : values[area].get(key) ?? null;
    for (const listener of listeners[area]) listener({ key, newValue });
  }

  // Never overwrite a newer edit with an earlier get or a stale focus refresh.
  async function get(area: Area, target: string, accept: (value: string | null) => void) {
    const id = area + ":" + target;
    const started = generation;
    const write = pending.get(id);
    if (write?.cleanup || write?.generation === started || failures.has(id)) return;
    const revision = (versions.get(id) ?? 0) + 1;
    versions.set(id, revision);
    // The previous owner's optimistic value has already been discarded. Read after its write settles.
    if (write) await write.done;
    const key = bridgeKey(target);
    if (signal.aborted || started !== generation || revision !== versions.get(id)) return;
    const result = await storage.get({ area, key });
    if (signal.aborted || generation !== started || revision !== versions.get(id)) return;
    if (!result.ok) throw new Error("Game storage read failed: " + result.error.code);
    accept(result.data.value);
  }

  async function hydrate(area: Area, names: readonly string[]) {
    signal.throwIfAborted();
    const snapshot = values[area];
    await Promise.all([...new Set(names)].map(name => get(area, targetKey(area, name), value => {
      if (name === workspaceRetryKey && value !== null) {
        const saved = parseWorkspaceRetry(value);
        const active = identity();
        if (!active || saved?.user !== active.user) {
          if (!deferred) queue("session", retryTarget, null, true);
          value = null;
        } else if (saved?.workspace !== active.workspace) value = null;
      }
      if (value === (snapshot.get(name) ?? null)) return;
      if (value === null) snapshot.delete(name);
      else snapshot.set(name, value);
      if (value !== null && name.startsWith(reactions)) knownReactions.add(name);
      if (value !== null && name.startsWith(agent)) knownAgentKeys[area].add(name);
      emit(area, name);
    })));
  }

  async function refresh() {
    const started = generation;
    await Promise.all(areas.map(async area => {
      const names = initialKeys(area, account);
      if (area === "session" && user && !deferred) {
        await pending.get("session:" + retryTarget)?.done;
        if (started !== generation || signal.aborted) return;
        names.push(workspaceRetryKey);
      }
      await Promise.all([
        get(area, indexKey(), raw => {
          for (const name of parseIndex(area, agent, raw)) {
            knownAgentKeys[area].add(name);
            names.push(name);
          }
        }),
        area === "local" && get(area, reactionIndex, raw => {
          // All-scope cleanup needs names only. Never read another owner's reactions.
          knownReactions.clear();
          for (const name of parseIndex(area, reactions, raw)) knownReactions.add(name);
        }),
      ]);
      if (started !== generation || signal.aborted) return;
      await hydrate(area, [...names, ...values[area].keys()]);
    }));
  }

  function queue(area: Area, target: string, value: string | null, cleanup = false) {
    const id = area + ":" + target;
    const started = generation;
    versions.set(id, (versions.get(id) ?? 0) + 1);
    const task = (pending.get(id)?.done ?? Promise.resolve()).then(async () => {
      const key = bridgeKey(target);
      // Retire private data after any outstanding write, even across another quick account change.
      if (!cleanup && (signal.aborted || started !== generation)) throw new Error("Game storage scope expired");
      const result = value === null ? await storage.remove({ area, key }) : await storage.set({ area, key, value });
      if (!result.ok) throw new Error("Game storage write failed", { cause: result.error.code });
      if (cleanup || generation === started) failures.delete(id);
    }).catch(error => {
      if (cleanup || generation === started) failures.set(id, { area, target, value, cleanup, error });
    }).finally(() => {
      if (pending.get(id)?.done === task) {
        pending.delete(id);
        changed();
      }
    });
    pending.set(id, { generation: started, cleanup, done: task });
    if (!cleanup) changed();
  }

  function write(area: Area, name: string, value: string | null) {
    signal.throwIfAborted();
    const key = targetKey(area, name);
    const snapshot = values[area];
    if (name === workspaceRetryKey) {
      const saved = parseWorkspaceRetry(value);
      if (value !== null && (!user || user !== saved?.user || deferred)) return;
      // Serialize with retirement even when the workspace changes before this write starts.
      queue(area, key, value, true);
      if (value && saved?.workspace === identity()?.workspace) snapshot.set(name, value);
      else snapshot.delete(name);
      changed();
      return;
    }
    if (value === null) snapshot.delete(name);
    else snapshot.set(name, value);
    queue(area, key, value);
    if (name.startsWith(agent)) {
      knownAgentKeys[area].add(name);
      queue(area, indexKey(), JSON.stringify([...snapshot.keys()].filter(key => key.startsWith(agent))));
    } else if (name.startsWith(reactions)) {
      if (value === null) knownReactions.delete(name);
      else knownReactions.add(name);
      queue(area, reactionIndex, JSON.stringify([...knownReactions]));
    }
  }

  function retireOwner(previous: string) {
    const localTargets = new Set([
      "share-guide.seen.v1", "build-wait.v1", "build-wait.v1:" + previous,
      "instructions", "feed.reactions.v1", "feed.reactions.v2:" + previous, reactionIndex,
      "remix.copy.v2:cloud:" + previous, "remix.ai-themes.v1:cloud:" + previous,
    ]);
    for (const name of knownReactions) localTargets.add(targetKey("local", name));
    for (const target of localTargets) queue("local", target, null, true);
    queue("session", "remix.session.v3:cloud:" + previous, null, true);
    for (const area of areas) {
      for (const name of knownAgentKeys[area]) queue(area, targetKey(area, name), null, true);
      queue(area, "agent.index.v1:" + previous, null, true);
    }
  }

  const reload = () => { void refresh().catch(error => { if (!signal.aborted) console.warn(error); }); };
  if (!owner && !deferred) queue("session", retryTarget, null, true);
  const off = account.subscribe(() => {
    if (owner === account.owner() && deferred === unavailable()) return;
    const previous = scope;
    owner = account.owner();
    scope = storageOwner(account);
    generation++;
    deferred = unavailable();
    if (!deferred) {
      const next = identity()?.user;
      if (!next || (user && next !== user)) queue("session", retryTarget, null, true);
      user = next;
    }
    for (const [id, failure] of failures) if (!failure.cleanup) failures.delete(id);
    versions.clear();
    for (const area of areas) values[area].clear();
    if (previous !== null) retireOwner(previous);
    knownReactions.clear();
    for (const area of areas) {
      knownAgentKeys[area].clear();
      emit(area, null);
    }
    changed();
    if (!initializing) reload();
  });
  const dispose = () => {
    off();
    changeListeners.clear();
    remixPending = () => false;
    focusTarget?.removeEventListener("focus", reload);
    knownReactions.clear();
    for (const area of areas) {
      listeners[area].clear();
      values[area].clear();
    }
  };
  signal.addEventListener("abort", dispose, { once: true });
  try {
    // Account changes during the first read must settle before evaluating gameSkins.
    let started: number;
    do {
      started = generation;
      await refresh();
      signal.throwIfAborted();
    } while (started !== generation);
    initializing = false;
  } catch (error) {
    signal.removeEventListener("abort", dispose);
    dispose();
    throw error;
  }
  installCache(account, signal);
  focusTarget?.addEventListener("focus", reload);
  return {
    hydrate, write,
    generation: () => generation,
    read: (area, key) => values[area].get(key) ?? null,
    keys: (area, prefix) => {
      const keys = new Set(values[area].keys());
      if (area === "local") for (const name of knownReactions) keys.add(name);
      return [...keys].filter(key => key.startsWith(prefix));
    },
    notify: emit,
    subscribe(area, listener) {
      signal.throwIfAborted();
      listeners[area].add(listener);
      return () => { listeners[area].delete(listener); };
    },
    hasChanges,
    subscribeChanges(listener) {
      changeListeners.add(listener);
      return () => { changeListeners.delete(listener); };
    },
    remixChanged(snapshot) {
      remixPending = snapshot;
      changed();
    },
    async flush(options) {
      signal.throwIfAborted();
      const started = generation;
      if (options?.retryFailed) {
        // Include writes that fail while the leave or unmount flush is already waiting.
        await Promise.all(Array.from(pending.values(), write => write.done));
        signal.throwIfAborted();
        if (started !== generation) throw new Error("Game storage scope expired");
        // Never queue a stale value behind a newer write to the same target.
        for (const [id, { area, target, value, cleanup }] of failures) {
          if (!pending.has(id)) queue(area, target, value, cleanup);
        }
      }
      while (pending.size) await Promise.all(Array.from(pending.values(), write => write.done));
      signal.throwIfAborted();
      if (started !== generation) throw new Error("Game storage scope expired");
      if (failures.size) {
        throw new AggregateError(Array.from(failures.values(), item => item.error), "Game storage writes failed");
      }
    },
  };
}
