import { extractPrivateScopeUserId, purgeRecoveredWorkspaceDraftForOwner } from '../../../shared/workspace-switch-guard';
import { parseWorkspaceRetry, workspaceRetryKey } from '../../../shared/chat-submission';
import { safeSessionStorage } from '../utils/safeStorage';
import { clearPrivateAccountStorage, isWorkspaceRevision, PRIVATE_SCOPE_STORAGE_KEY, STUDIO_LOGOUT_REVISION } from './privateAccountStorage';

export type SwrCacheScope = 'public' | 'private';

type SwrEnvelope<T> = {
  v: 1;
  savedAt: number;
  expiresAt: number;
  data: T;
};

const STORAGE_PREFIX = 'om:swr:v1:';
const ACCOUNT_CHANGE_STORAGE_KEY = 'om:account-change';
const DEFAULT_PUBLIC_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_PRIVATE_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_PUBLIC_BYTES = 512 * 1024;
const MAX_PRIVATE_BYTES = 256 * 1024;

const memoryCache = new Map<string, SwrEnvelope<unknown>>();
// Only this tab knows it failed to replace this exact marker. A later deletion is a boundary.
let unwrittenScope: { scope: string; previous: string | null; accountChange: string | null } | undefined;
let activePrivateScope: string | null | undefined = undefined;
let testModeOverride: boolean | null = null;
const privateIdentityListeners = new Set<() => void>();
const accountChangeListeners = new Set<() => void>();
const privateCacheListeners = new Set<() => void>();
const privateStorageListeners = new Set<(leavingAccount: boolean) => void>();
let privateStorageEpoch = 0;
let confirmedDraft: { epoch: number; scope: string } | undefined;
let verifyingOwner = false;
let workspaceHydration: { epoch: number; logout: string | null; beforePlaceholder?: string | null } | undefined;
let privateAccountLeaveEpoch = 0;
let privateUserLeaveEpoch = 0;
let observedLogout: string | null | undefined;
let lastAccountChange: string | null = null;
let scopeVerifiedInTab = false;
type RemoteAccountChange = 'account-changed' | 'signed-out' | 'scope-cleared' | 'scope-changed';
const remoteAccountListeners = new Set<(change: RemoteAccountChange) => void>();
let privateCacheEpoch = 0;
let signOutDispatchDepth = 0;
const accountEvents = new WeakMap<Event, { remote: boolean; signedOut: boolean }>();

export function isVerifyingPrivateOwner(): boolean {
  return verifyingOwner;
}

/** The shared session changed before this tab could read the new account and workspace. */
export function beginPrivateOwnerVerification(): void {
  if (verifyingOwner || !getPrivateSwrIdentity()) return;
  verifyingOwner = true;
  notifyPrivateIdentityChanged();
}

/** Wait only for an existing submission. Callers must recheck its epoch before using it. */
export async function waitForPrivateOwnerVerification(epoch: number, signal?: AbortSignal): Promise<void> {
  while (verifyingOwner && epoch === privateStorageEpoch && !signal?.aborted) {
    await new Promise<void>(resolve => {
      const resume = () => {
        stopIdentity();
        stopStorage();
        signal?.removeEventListener('abort', resume);
        resolve();
      };
      const stopIdentity = subscribePrivateSwrIdentity(resume);
      const stopStorage = subscribePrivateStorageInvalidation(resume);
      signal?.addEventListener('abort', resume, { once: true });
    });
  }
}

export function getPrivateCacheEpoch(): number {
  return privateCacheEpoch;
}

export function subscribePrivateCacheInvalidation(listener: () => void): () => void {
  privateCacheListeners.add(listener);
  return () => { privateCacheListeners.delete(listener); };
}

export function getPrivateStorageEpoch(): number {
  // Freeze the owner before the caller crosses an async or cross-tab boundary.
  getPrivateSwrIdentity();
  return privateStorageEpoch;
}

/**
 * Monotonic counter that advances only when leaving a verified account/workspace
 * (explicit sign-out or account/workspace switch), not on guest-to-signed-in
 * hydration or stale cold-tab scope cleanup.
 */
export function getPrivateAccountLeaveEpoch(): number {
  getPrivateSwrIdentity();
  return privateAccountLeaveEpoch;
}

export function isCurrentPrivateAccount(owner: number) {
  // Initial hydration advances storage without leaving an account. Also check for a cross-tab write awaiting its event.
  return !verifyingOwner && owner === getPrivateAccountLeaveEpoch() && matchesStoredScope(true);
}

/** In-memory edits may outlive a workspace switch, but never a user departure. */
export function getPrivateUserLeaveEpoch(): number {
  getPrivateSwrIdentity();
  return privateUserLeaveEpoch;
}

function sameUser(previous: string | null | undefined, next: string | null) {
  const user = extractPrivateScopeUserId(previous);
  return !!user && user === extractPrivateScopeUserId(next);
}

// Both publishing a placeholder and completing it can rotate the logout revision.
// Accept only the exact local publications since the click, never a sign-out or a return.
export function isWorkspaceHydration(epoch: number, logout: string | null): boolean {
  if (workspaceHydration?.epoch !== privateStorageEpoch || observedLogout !== logoutRevision()) return false;
  return (epoch + 1 === privateStorageEpoch && workspaceHydration.logout === logout)
    || (epoch + 2 === privateStorageEpoch && workspaceHydration.beforePlaceholder === logout);
}

export function subscribePrivateStorageInvalidation(listener: (leavingAccount: boolean) => void): () => void {
  privateStorageListeners.add(listener);
  return () => { privateStorageListeners.delete(listener); };
}

/** Reject late writes, including in a tab that has not processed the scope storage event yet. */
export function isCurrentPrivateStorageEpoch(epoch: number): boolean {
  return !verifyingOwner && epoch === privateStorageEpoch && matchesStoredScope();
}

function matchesStoredScope(repair = false) {
  try {
    const storage = getStorage();
    const scope = getPrivateSwrIdentity();
    // Storage is an early warning only. Private writes still carry the in-memory owner.
    if (!storage) return true;
    const stored = storage.getItem(PRIVATE_SCOPE_STORAGE_KEY)?.trim() || null;
    if (unwrittenScope) {
      const { previous, accountChange } = unwrittenScope;
      if (scopeVerifiedInTab && unwrittenScope.scope === scope && stored === previous
        && observedLogout === logoutRevision() && accountChange === storage.getItem(ACCOUNT_CHANGE_STORAGE_KEY)) {
        if (!repair) return true;
        unwrittenScope = undefined;
        return writeScope(storage, scope, previous);
      }
      unwrittenScope = undefined;
    }
    return stored === scope;
  } catch {
    return true;
  }
}

// Quota can prevent publishing a verified owner even when cross-tab changes are still readable.
function writeScope(storage: Storage, scope: string, previous: string | null): boolean {
  try {
    storage.setItem(PRIVATE_SCOPE_STORAGE_KEY, scope);
    return true;
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'QuotaExceededError')) return false;
    if ((storage.getItem(PRIVATE_SCOPE_STORAGE_KEY)?.trim() || null) !== previous) return false;
    unwrittenScope = { scope, previous, accountChange: storage.getItem(ACCOUNT_CHANGE_STORAGE_KEY) };
    return true;
  }
}

function retireWorkspaceRetry(scope: string | null, user?: string) {
  try {
    const storage = safeSessionStorage();
    const raw = storage?.getItem(workspaceRetryKey);
    if (!raw) return;
    const saved = parseWorkspaceRetry(raw);
    if (!saved || !(user ? user === saved.user : scope?.startsWith(saved.user + ':'))) storage?.removeItem(workspaceRetryKey);
  } catch {
    // fail-open: Restricted session storage cannot supply a draft.
  }
}

/** Invalidates both resident and pending account-scoped caches before views refresh. */
function invalidatePrivateAccountCaches(
  remote = false,
  storageBoundary = false,
  leavingAccount = false,
  leavingVerifiedAccount = false,
  retainedDraftUserId: string | null = null,
  leavingUser = leavingAccount,
): void {
  if (remote) {
    // The originating tab already purged shared storage. Do not delete its new snapshots.
    clearSwrMemory('private');
  } else {
    clearSwrScope('private');
  }
  if (storageBoundary) {
    // Remote storage can retire the old editor, but only a local summary can unlock the next one.
    verifyingOwner = remote && leavingAccount && !!getPrivateSwrIdentity();
    if (remote) scopeVerifiedInTab = false;
    if (remote || !getPrivateSwrIdentity()) retireWorkspaceRetry(getPrivateSwrIdentity());
    const revision = logoutRevision();
    const previous = observedLogout;
    const missedLogout = revision !== null && previous !== undefined && previous !== revision;
    const missedUserDeparture = missedLogout && !isWorkspaceRevision(previous, revision);
    if (!remote) {
      try {
        const storage = getStorage();
        if (storage) clearPrivateAccountStorage(storage, leavingAccount, leavingUser);
      } catch { /* Storage may be unavailable; retire in-memory state regardless. */ }
    }
    observedLogout = logoutRevision();
    // Recovered workspace drafts live in per-tab sessionStorage and memory, so every tab
    // must purge any draft not owned by the active verified user (even on cold tabs).
    purgeRecoveredWorkspaceDraftForOwner(retainedDraftUserId);
    privateStorageEpoch++;
    if (leavingVerifiedAccount || missedLogout) privateAccountLeaveEpoch++;
    if (leavingUser || (leavingAccount && !getPrivateSwrIdentity()) || missedUserDeparture) privateUserLeaveEpoch++;
    for (const listener of [...privateStorageListeners]) {
      try { listener(leavingAccount || leavingVerifiedAccount || missedLogout); } catch { /* Keep invalidation independent of individual subscribers. */ }
    }
  }
  privateCacheEpoch++;
  for (const listener of [...privateCacheListeners]) {
    try { listener(); } catch { /* Keep invalidation independent of individual subscribers. */ }
  }
}

export function subscribeRemoteAccountChange(listener: (change: RemoteAccountChange) => void): () => void {
  remoteAccountListeners.add(listener);
  return () => { remoteAccountListeners.delete(listener); };
}

export function isPrivateAccountSignOutDispatch(): boolean {
  return signOutDispatchDepth > 0;
}

export function subscribePrivateAccountChanged(listener: () => void): () => void {
  accountChangeListeners.add(listener);
  return () => { accountChangeListeners.delete(listener); };
}

function notifyAccountListeners(): void {
  const current = Array.from(accountChangeListeners);
  for (const listener of current) {
    try { listener(); } catch (error) { console.error('Account change listener failed', error); }
  }
}

export function dispatchPrivateAccountChanged(signedOut: boolean, remote = false): void {
  const event = new Event('motion:account-changed');
  accountEvents.set(event, { remote, signedOut });
  if (signedOut) signOutDispatchDepth++;
  try {
    window.dispatchEvent(event);
  } finally {
    if (signedOut) signOutDispatchDepth--;
  }
}

export function subscribePrivateSwrIdentity(listener: () => void): () => void {
  privateIdentityListeners.add(listener);
  return () => { privateIdentityListeners.delete(listener); };
}

function notifyPrivateIdentityChanged(): void {
  for (const listener of [...privateIdentityListeners]) {
    try {
      listener();
    } catch {
      // One subscriber must not prevent the other views from observing the new scope.
    }
  }
}

function isTestRuntime(): boolean {
  if (testModeOverride !== null) return !testModeOverride;
  const metaEnv = (import.meta as ImportMeta & { env?: { MODE?: string } }).env;
  if (metaEnv?.MODE === 'test') return true;
  if (typeof process !== 'undefined' && process.env?.VITEST) return true;
  return false;
}

function getStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/** A persisted scope alone cannot release a draft held after session expiry. */
export function verifiedPrivateScope(): string | null {
  return scopeVerifiedInTab && !verifyingOwner ? getPrivateSwrIdentity() : null;
}

export function logoutRevision(): string | null {
  try {
    return getStorage()?.getItem(STUDIO_LOGOUT_REVISION) ?? null;
  } catch {
    console.warn('[swrCache] Could not check for a missed sign-out');
    return null;
  }
}

export function getPrivateSwrIdentity(): string | null {
  if (activePrivateScope !== undefined) {
    return activePrivateScope;
  }
  const storage = getStorage();
  if (!storage) return null;
  try {
    const persisted = storage.getItem(PRIVATE_SCOPE_STORAGE_KEY);
    observedLogout ??= logoutRevision();
    activePrivateScope = persisted && persisted.trim() ? persisted.trim() : null;
    return activePrivateScope;
  } catch {
    return null;
  }
}

type PrivateIdentity = { userId?: string | null; workspaceId?: string | null } | null;

function privateScope(identity: PrivateIdentity) {
  const userPart = identity?.userId?.trim() || '';
  const workspacePart = identity?.workspaceId?.trim() || '';
  return userPart || workspacePart ? `${userPart}:${workspacePart}` : null;
}

/**
 * A popup may refresh the current login. The same owner keeps drafts, including those held while the
 * session was expired. setPrivateSwrIdentity retires them when the account or workspace differs.
 */
export function refreshPrivateSwrAfterSignIn(identity: PrivateIdentity): void {
  if (!identity || privateScope(identity) !== getPrivateSwrIdentity()) return;
  let persisted: string | null = getPrivateSwrIdentity();
  try {
    const storage = getStorage();
    if (storage) persisted = storage.getItem(PRIVATE_SCOPE_STORAGE_KEY)?.trim() || null;
  } catch { /* Storage may be unavailable; the in-memory owner still applies. */ }
  if (persisted === getPrivateSwrIdentity() && observedLogout === logoutRevision()) invalidatePrivateAccountCaches();
  else clearPrivateSwrCache();
}

/**
 * Binds private SWR snapshots to the verified account + workspace identity.
 * Any identity switch (user change, workspace switch, or sign-out) immediately
 * clears previously cached private entries so cross-account/cross-workspace
 * data is never restored from storage.
 */
export function setPrivateSwrIdentity(identity: PrivateIdentity, signedOut = false): boolean {
  const nextScope = privateScope(identity);
  const currentScope = getPrivateSwrIdentity();
  const wasChecking = verifyingOwner;
  verifyingOwner = false;
  const wasVerified = scopeVerifiedInTab;
  // Mark verified before the no-op early return so a returning tab whose persisted
  // scope already matches the live account still retires drafts on a later sign-out.
  if (nextScope !== null) scopeVerifiedInTab = true;
  const nextUser = extractPrivateScopeUserId(nextScope);
  // Purge any recovered draft not owned by the verified target user even if the persisted
  // scope already matched (e.g. cold reload as guest or different account with stale sessionStorage).
  purgeRecoveredWorkspaceDraftForOwner(nextUser);
  retireWorkspaceRetry(nextScope, identity?.userId?.trim() || '');
  if (currentScope === nextScope) {
    if (unwrittenScope) matchesStoredScope(true);
    if (wasChecking || (!wasVerified && nextScope !== null)) notifyPrivateIdentityChanged();
    return false;
  }
  if (nextScope === null) scopeVerifiedInTab = false;
  const previousMarker = unwrittenScope ? unwrittenScope.previous : currentScope;
  unwrittenScope = undefined;
  activePrivateScope = nextScope;
  const storage = getStorage();
  if (storage) {
    try {
      if (nextScope) {
        writeScope(storage, nextScope, previousMarker);
      } else {
        storage.removeItem(PRIVATE_SCOPE_STORAGE_KEY);
      }
    } catch {
      // Ignore storage write failures.
    }
  }
  // A scope that only disappears can be an expired session, so the caller has to confirm a sign-out.
  const leavingUser = signedOut
    || (currentScope !== null && nextScope !== null && !sameUser(currentScope, nextScope));
  const placeholder = `${nextUser}:default`;
  const logout = logoutRevision();
  if (!leavingUser && nextUser && (logout === null || observedLogout === logout)
    && (!currentScope || currentScope === placeholder || nextScope === placeholder)) {
    workspaceHydration = {
      epoch: privateStorageEpoch + 1, logout,
      beforePlaceholder: currentScope === placeholder && observedLogout === logout && workspaceHydration?.epoch === privateStorageEpoch
        ? workspaceHydration.logout : undefined,
    };
  }
  invalidatePrivateAccountCaches(false, true, currentScope !== null, (wasChecking || wasVerified) && currentScope !== null, nextUser, leavingUser);
  notifyPrivateIdentityChanged();
  return true;
}

function fullKey(scope: SwrCacheScope, key: string): string | null {
  if (scope === 'private') {
    const identity = getPrivateSwrIdentity();
    if (verifyingOwner || !identity) return null;
    return `${STORAGE_PREFIX}private:${identity}:${key}`;
  }
  return `${STORAGE_PREFIX}${scope}:${key}`;
}

export function setSwrCacheEnabledForTests(enabled: boolean | null): void {
  testModeOverride = enabled;
}

export function readSwrCache<T>(scope: SwrCacheScope, key: string): T | null {
  if (isTestRuntime()) return null;
  const k = fullKey(scope, key);
  if (!k) return null;
  const now = Date.now();
  const inMem = memoryCache.get(k);
  if (inMem) {
    if (inMem.expiresAt > now) return inMem.data as T;
    memoryCache.delete(k);
  }
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(k);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SwrEnvelope<T>> | null;
    if (!parsed || parsed.v !== 1 || typeof parsed.expiresAt !== 'number' || !('data' in parsed)) {
      storage.removeItem(k);
      return null;
    }
    if (parsed.expiresAt <= now) {
      storage.removeItem(k);
      return null;
    }
    const envelope: SwrEnvelope<T> = {
      v: 1,
      savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : now,
      expiresAt: parsed.expiresAt,
      data: parsed.data as T,
    };
    memoryCache.set(k, envelope);
    return envelope.data;
  } catch {
    try { storage.removeItem(k); } catch {}
    return null;
  }
}

export function writeSwrCache<T>(
  scope: SwrCacheScope,
  key: string,
  data: T,
  ttlMs = scope === 'public' ? DEFAULT_PUBLIC_TTL_MS : DEFAULT_PRIVATE_TTL_MS,
): void {
  if (isTestRuntime()) return;
  const k = fullKey(scope, key);
  if (!k) return;
  const now = Date.now();
  const envelope: SwrEnvelope<T> = {
    v: 1,
    savedAt: now,
    expiresAt: now + Math.max(1000, ttlMs),
    data,
  };
  memoryCache.set(k, envelope);
  const storage = getStorage();
  if (!storage) return;
  try {
    const serialized = JSON.stringify(envelope);
    const maxBytes = scope === 'public' ? MAX_PUBLIC_BYTES : MAX_PRIVATE_BYTES;
    if (serialized.length > maxBytes) return;
    storage.setItem(k, serialized);
  } catch {
    // Ignore storage quota / privacy mode errors; in-memory cache still serves the session.
  }
}

function clearSwrMemory(scope: SwrCacheScope): void {
  const prefix = `${STORAGE_PREFIX}${scope}:`;
  for (const key of [...memoryCache.keys()]) {
    if (key.startsWith(prefix)) memoryCache.delete(key);
  }
}

export function clearSwrScope(scope: SwrCacheScope): void {
  clearSwrMemory(scope);
  const prefix = `${STORAGE_PREFIX}${scope}:`;
  const storage = getStorage();
  if (!storage) return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k && k.startsWith(prefix)) keysToRemove.push(k);
    }
    for (const k of keysToRemove) storage.removeItem(k);
  } catch {
    // Ignore storage enumeration failures.
  }
}

// A matching first summary can carry private drafts across initial hydration only.
export function confirmPrivateResponseOwner(identity: PrivateIdentity): void {
  const scope = privateScope(identity);
  if (scope && !getPrivateSwrIdentity()) confirmedDraft = { epoch: privateStorageEpoch, scope };
}

export function isCurrentPrivateDraft(epoch?: number): boolean {
  return epoch === undefined || epoch === privateStorageEpoch
    || (epoch === confirmedDraft?.epoch && epoch + 1 === privateStorageEpoch && confirmedDraft.scope === getPrivateSwrIdentity());
}

export function retirePrivateResponseOwner(retainedUser: string | null): void {
  // An opaque label change retires this tab's editors. Only a verified user change can end the shared session.
  invalidatePrivateAccountCaches(false, true, false, true, retainedUser);
}

export function clearPrivateSwrCache(): void {
  const previousScope = getPrivateSwrIdentity();
  const wasVerified = scopeVerifiedInTab;
  scopeVerifiedInTab = false;
  unwrittenScope = undefined;
  activePrivateScope = null;
  const storage = getStorage();
  if (storage) {
    try {
      storage.removeItem(PRIVATE_SCOPE_STORAGE_KEY);
    } catch {
      // Ignore storage removal errors.
    }
  }
  invalidatePrivateAccountCaches(false, true, previousScope !== null, wasVerified && previousScope !== null, null, false);
  if (previousScope !== null) notifyPrivateIdentityChanged();
}

export function clearAllSwrCache(): void {
  clearSwrScope('public');
  clearSwrScope('private');
}


function notifyRemoteAccountChange(change: RemoteAccountChange): void {
  for (const listener of [...remoteAccountListeners]) {
    try { listener(change); } catch { /* Continue notifying the other account stores. */ }
  }
}

// A frozen tab can miss all storage events, even a sign-out followed by a return to the same account.
export function checkMissedLogout() {
  if (observedLogout === undefined) return;
  const revision = logoutRevision();
  const storage = getStorage();
  if (!storage) return;
  try {
    const scope = storage.getItem(PRIVATE_SCOPE_STORAGE_KEY)?.trim() || null;
    const changed = revision !== observedLogout;
    if (!changed && unwrittenScope && matchesStoredScope()) return;
    // Cleared browser storage alone is not a sign-out while the account is unchanged.
    if ((!changed || !revision) && (!activePrivateScope || scope === activePrivateScope)) return;
    lastAccountChange = storage.getItem(ACCOUNT_CHANGE_STORAGE_KEY);
    // A missing marker or a scope change without a fresh marker cannot rule out a sign-out.
    const workspaceOnly = changed && !!revision && sameUser(activePrivateScope, scope) && isWorkspaceRevision(observedLogout, revision);
    scopeVerifiedInTab = false;
    activePrivateScope = scope;
    notifyRemoteAccountChange(scope ? 'scope-changed' : 'signed-out');
    invalidatePrivateAccountCaches(true, true, true, true, workspaceOnly ? extractPrivateScopeUserId(scope) : null, !workspaceOnly);
    notifyPrivateIdentityChanged();
    dispatchPrivateAccountChanged(!scope, true);
  } catch {
    console.warn('[swrCache] Could not read the account on resume');
  }
}

if (typeof window !== 'undefined') {
  try { lastAccountChange = getStorage()?.getItem(ACCOUNT_CHANGE_STORAGE_KEY) ?? null; } catch {}

  window.addEventListener('motion:account-changed', event => {
    const change = accountEvents.get(event);
    // Remote notifications are invalidated before dispatch so auth and view listeners see
    // the new boundary synchronously. Never echo them to the originating tab.
    if (change?.remote) return notifyAccountListeners();
    // Ordinary account events also cover balance/plan refreshes. Persistent task
    // state is retired on a verified identity change or confirmed sign-out only.
    const confirmedSignOut = change?.signedOut === true;
    if (confirmedSignOut) scopeVerifiedInTab = false;
    // Check for an outstanding remote notice before replacing it with our own.
    if (unwrittenScope) matchesStoredScope();
    invalidatePrivateAccountCaches(
      false,
      confirmedSignOut,
      confirmedSignOut,
      confirmedSignOut,
      confirmedSignOut ? null : extractPrivateScopeUserId(activePrivateScope),
    );
    try {
      lastAccountChange = JSON.stringify({
        revision: crypto.randomUUID(),
        signedOut: change?.signedOut ?? false,
      });
      getStorage()?.setItem(ACCOUNT_CHANGE_STORAGE_KEY, lastAccountChange);
      if (unwrittenScope && !confirmedSignOut) unwrittenScope.accountChange = lastAccountChange;
    } catch { /* Storage may be unavailable; local invalidation still holds. */ }
    notifyAccountListeners();
  });

  window.addEventListener('storage', event => {
    if (event.storageArea && event.storageArea !== getStorage()) return;
    if (event.key !== PRIVATE_SCOPE_STORAGE_KEY && event.key !== ACCOUNT_CHANGE_STORAGE_KEY && event.key !== null) return;
    unwrittenScope = undefined;
    const storage = getStorage();
    if (!storage) return;
    try {
      // Both keys may have changed before queued events reach this tab. Reconcile the latest
      // pair once, rather than reopening streams for an intermediate scope during logout.
      const nextScope = storage.getItem(PRIVATE_SCOPE_STORAGE_KEY)?.trim() || null;
      const previousScope = activePrivateScope;
      // A queued A -> B -> A still retires callbacks and editor state from the first session.
      const departed = event.key === PRIVATE_SCOPE_STORAGE_KEY && previousScope != null
        && event.oldValue === previousScope && event.newValue !== previousScope;
      const scopeChanged = previousScope !== nextScope || departed;
      const leavingUser = previousScope != null && (!sameUser(previousScope, nextScope)
        || (departed && !sameUser(previousScope, event.newValue)));
      const raw = storage.getItem(ACCOUNT_CHANGE_STORAGE_KEY);
      const accountChanged = raw !== null && raw !== lastAccountChange;
      lastAccountChange = raw;
      if (accountChanged) {
        const change = JSON.parse(raw) as { signedOut?: boolean };
        const signedOut = nextScope === null && change.signedOut === true;
        if (nextScope === null) scopeVerifiedInTab = false;
        activePrivateScope = nextScope;
        const leavingRemoteAccount = signedOut || (scopeChanged && previousScope != null);
        const retainedUser = signedOut ? null : extractPrivateScopeUserId(nextScope);
        notifyRemoteAccountChange(signedOut ? 'signed-out' : scopeChanged && nextScope ? 'scope-changed' : 'account-changed');
        invalidatePrivateAccountCaches(true, scopeChanged || signedOut, leavingRemoteAccount, leavingRemoteAccount, retainedUser, signedOut || leavingUser);
        if (scopeChanged) notifyPrivateIdentityChanged();
        dispatchPrivateAccountChanged(signedOut, true);
      } else if (scopeChanged) {
        if (nextScope === null) scopeVerifiedInTab = false;
        activePrivateScope = nextScope;
        const retainedUser = extractPrivateScopeUserId(nextScope);
        // A cleared scope can precede the confirmed logout notification. Pause
        // private reads now, but do not treat that alone as a user-initiated logout.
        notifyRemoteAccountChange(nextScope === null ? 'scope-cleared' : 'scope-changed');
        invalidatePrivateAccountCaches(true, true, previousScope != null, previousScope != null, retainedUser, leavingUser);
        notifyPrivateIdentityChanged();
        // Scope-only transitions also reset mounted account-dependent views. A cleared
        // scope is a temporary guest boundary, not a confirmed user-initiated logout.
        dispatchPrivateAccountChanged(nextScope === null, true);
      }
    } catch { /* Ignore unavailable storage or malformed notifications. */ }
  });
}
