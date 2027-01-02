import { extractPrivateScopeUserId, purgeRecoveredWorkspaceDraftForOwner } from "../../../../../shared/workspace-switch-guard.ts";
import { getGameHost } from "../binding.ts";
import type { GameHost } from "../types.ts";
import { storageOwner } from "./keys.ts";

type Scope = "public" | "private";
type Cache = Map<string, { expires: number; data: unknown }>;
const caches = new WeakMap<GameHost["account"], Record<Scope, Cache>>();
// The catalogue and Super Agent subscribe once at module evaluation, across remounts.
const listeners = new Set<(leavingAccount: boolean) => void>();
let epoch = 0;
let accountLeaveEpoch = 0;

function notifyInvalidation(leavingAccount = false) {
  epoch++;
  if (leavingAccount) accountLeaveEpoch++;
  const snapshot = Array.from(listeners);
  for (const listener of snapshot) {
    try { listener(leavingAccount); }
    catch (error) { console.error("Game cache invalidation listener failed", error); }
  }
}

export function installCache(account: GameHost["account"], signal: AbortSignal) {
  const cache = { public: new Map(), private: new Map() };
  caches.set(account, cache);
  notifyInvalidation();
  let owner = account.owner();
  const invalidate = () => {
    const next = account.owner();
    if (owner === next) return;
    const leavingAccount = owner !== null;
    owner = next;
    cache.private.clear();
    purgeRecoveredWorkspaceDraftForOwner(extractPrivateScopeUserId(next));
    notifyInvalidation(leavingAccount);
  };
  const off = account.subscribe(invalidate);
  signal.addEventListener("abort", () => {
    off();
    caches.delete(account);
    notifyInvalidation();
  }, { once: true });
}

// Game receives the resolved owner directly from the shell, without Studio's verification phase.
export const isVerifyingPrivateOwner = () => false;
export const waitForPrivateOwnerVerification = () => Promise.resolve();
export const getPrivateAccountLeaveEpoch = () => accountLeaveEpoch;
export const getPrivateCacheEpoch = () => epoch;
// Mounted cache invalidation only happens on owner changes and mount boundaries.
export const getPrivateStorageEpoch = getPrivateCacheEpoch;
export const isCurrentPrivateStorageEpoch = (captured: number) => captured === epoch;
export const getPrivateSwrIdentity = () => storageOwner(getGameHost().account);
export const subscribePrivateAccountChanged = (listener: () => void) => getGameHost().account.subscribe(listener);
export const subscribePrivateSwrIdentity = subscribePrivateAccountChanged;

export function subscribePrivateCacheInvalidation(listener: () => void) {
  return subscribePrivateStorageInvalidation(() => listener());
}

export function subscribePrivateStorageInvalidation(listener: (leavingAccount: boolean) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function cacheFor(scope: Scope) {
  const { account } = getGameHost();
  if (scope === "private" && !account.owner()) return;
  return caches.get(account)?.[scope];
}

export function readSwrCache<T>(scope: Scope, key: string): T | null {
  const cache = cacheFor(scope);
  const entry = cache?.get(key);
  if (!entry) return null;
  if (entry.expires > Date.now()) return entry.data as T;
  cache?.delete(key);
  return null;
}

export function writeSwrCache<T>(scope: Scope, key: string, data: T, ttlMs = (scope === "public" ? 24 : 12) * 3600000) {
  cacheFor(scope)?.set(key, { data, expires: Date.now() + Math.max(1000, ttlMs) });
}
