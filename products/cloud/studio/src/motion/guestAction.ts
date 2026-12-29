import { readStorage, writeStorage } from '../gameHostBoundary/storage';
import { PRIVATE_SCOPE_STORAGE_KEY, STUDIO_LOGOUT_REVISION } from './privateAccountStorage';
import { getPrivateStorageEpoch, getPrivateSwrIdentity } from './swrCache';
import { retireStudioDrafts } from './studioDraftSession';

const actionKey = 'om:guest-action';
const receiptKey = 'om:studio-login-success';
const startKey = 'om:studio-login-start';
const ttl = 30 * 60_000;
type Action = { id: string; key: string; revision: string | null; path: string; at: number };
type Receipt = { id: string; transaction: string; owner: string };
type Permission = Action & { scope: string; epoch: number };
const listeners = new Set<() => void>();
let starting: { action: Action; entryId: string } | null = null;
let permission: Permission | null = null;
let checking: { action: Action; receipt: Receipt } | null = null;

function path() {
  return location.pathname + location.search + location.hash;
}

function current(action: Action) {
  const age = Date.now() - action.at;
  return age >= 0 && age <= ttl && action.path === path()
    && !new URLSearchParams(location.search).has('auth_cancelled')
    && action.revision === readStorage('local', STUDIO_LOGOUT_REVISION);
}

function publish(next: Permission | null) {
  permission = next;
  for (const listener of listeners) listener();
}

function forgetAction() {
  starting = null;
  checking = null;
  publish(null);
}

export function revokeGuestAction(key?: string) {
  if (key && key !== (starting?.action.key ?? checking?.action.key ?? permission?.key)) return;
  try {
    if (starting) writeStorage('session', startKey, null);
  } catch {
    console.warn('[guestAction] Could not clear the sign-in attempt');
  }
  forgetAction();
}

// The tracking entry ID selects the outgoing link. Only the operation ID can match the return.
export function beginGuestAction(key: string, entryId: string) {
  revokeGuestAction();
  let action: Action;
  try {
    action = { id: crypto.randomUUID(), key, revision: readStorage('local', STUDIO_LOGOUT_REVISION), path: path(), at: Date.now() };
    starting = { action, entryId };
  } catch {
    return () => false;
  }
  return () => {
    if (starting?.action !== action) return false;
    starting = null;
    try {
      const scope = getPrivateSwrIdentity();
      if (!scope || !current(action) || readStorage('local', PRIVATE_SCOPE_STORAGE_KEY) !== scope) return false;
      publish({ ...action, scope, epoch: getPrivateStorageEpoch() });
      return true;
    } catch {
      revokeGuestAction();
      return false;
    }
  };
}

export function guestLoginFragment(entryId?: string) {
  if (!starting || entryId !== starting.entryId) return '';
  const { action } = starting;
  try {
    if (!current(action)) return '';
    writeStorage('session', actionKey, JSON.stringify(action));
    writeStorage('local', actionKey, action.id);
    writeStorage('session', startKey, action.id);
    return '#' + action.id;
  } catch {
    revokeGuestAction();
    return '';
  }
}

// Consume before awaiting the account so a reload or a copied tab cannot reuse the receipt.
export function takeGuestLoginReturn() {
  try {
    const raw = readStorage('session', actionKey);
    const success = readStorage('session', receiptKey);
    if (!raw && !success) return;
    writeStorage('session', receiptKey, null);
    writeStorage('session', actionKey, null);
    writeStorage('session', startKey, null);
    writeStorage('session', 'om:studio-login-transaction', null);
    if (!raw) return;
    forgetAction();
    const action: Action = JSON.parse(raw);
    if (!action.id || readStorage('local', actionKey) !== action.id) return;
    writeStorage('local', actionKey, null);
    const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    if (!success || !current(action) || navigation?.type !== 'navigate') return;
    const receipt: Receipt = JSON.parse(success);
    if (receipt.id !== action.id || !/^[0-9a-f]{64}$/.test(receipt.transaction)) return;
    if (/^[0-9a-f]{64}$/.test(receipt.owner)) checking = { action, receipt };
  } catch {
    revokeGuestAction();
  }
}

// The persisted scope can predate a missed logout. Verify this document's account before mounting composers.
export async function verifyGuestLoginReturn(account: {
  state: string; userId?: string; activeWorkspace?: { id: string } | null;
} | null) {
  const pending = checking;
  if (!pending) return;
  try {
    if (account?.state !== 'signed-in' || !account.userId || !account.activeWorkspace?.id) return;
    const scope = account.userId + ':' + account.activeWorkspace.id;
    const { action, receipt } = pending;
    const epoch = getPrivateStorageEpoch();
    const bytes = new TextEncoder().encode(receipt.transaction + ':' + scope);
    const hash = await crypto.subtle.digest('SHA-256', bytes);
    if (checking !== pending) return;
    const owner = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
    if (owner !== receipt.owner) {
      retireStudioDrafts();
      return;
    }
    if (!current(action) || epoch !== getPrivateStorageEpoch() || scope !== getPrivateSwrIdentity()) return;
    checking = null;
    publish({ ...action, scope, epoch });
  } catch {
    console.warn('[guestAction] Could not verify the sign-in return');
  } finally {
    if (checking === pending) revokeGuestAction();
  }
}

export const guestActionStore = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  waiting: () => Boolean(checking),
  approved: () => permission?.key ?? null,
};

export function claimGuestAction(key: string) {
  const grant = permission;
  if (!grant || grant.key !== key) return false;
  publish(null);
  try {
    return current(grant) && grant.epoch === getPrivateStorageEpoch() && grant.scope === getPrivateSwrIdentity()
      && readStorage('local', PRIVATE_SCOPE_STORAGE_KEY) === grant.scope;
  } catch {
    revokeGuestAction();
    return false;
  }
}

if (typeof window !== 'undefined') window.addEventListener('pagehide', forgetAction);
