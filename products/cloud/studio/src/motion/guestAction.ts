import { matchesAuthReturnPath, samePageIgnoringAttribution } from './authReturnPath';
import { studioHref } from '../utils/publicBase';
import { CARRY_GUEST_SEND_DRAFT_KEY as draftKey } from '../../../shared/draft-carry';
import { readStorage, writeStorage } from '../gameHostBoundary/storage';
import { PRIVATE_SCOPE_STORAGE_KEY, STUDIO_LOGOUT_REVISION } from './privateAccountStorage';
import { getPrivateAccountLeaveEpoch, getPrivateStorageEpoch, getPrivateSwrIdentity, subscribePrivateStorageInvalidation } from './swrCache';
import { guestDraftForLogin, readParkedText, readSkillPreviews, retireStudioDrafts, studioSessionStorage, type RecoveredText } from './studioDraftSession';

const actionKey = 'om:guest-action';
const receiptKey = 'om:studio-login-success';
const startKey = 'om:studio-login-start';
const recoveryKey = 'om:guest-draft-return';
const ttl = 30 * 60_000;
type Action = { id: string; key: string; revision: string | null; path: string; at: number };
type Receipt = { id: string; transaction: string; owner: string };
type Permission = Action & { scope: string; epoch: number };
const listeners = new Set<() => void>();
let starting: { action: Action; entryId: string } | null = null;
let permission: Permission | null = null;
type Pending = {
  action: Action; receipt: Pick<Receipt, 'transaction' | 'owner'>; ownsAction: boolean;
  draft?: RecoveredText & { raw?: string };
  previous: string | null; leaves: number; deferred?: boolean;
};
let checking: Pending | null = null;

function path() {
  return location.pathname + location.search + location.hash;
}

function onReturnPage(action: Action) {
  const age = Date.now() - action.at;
  return age >= 0 && age <= ttl && matchesAuthReturnPath(studioHref(action.path))
    && !new URLSearchParams(location.search).has('auth_cancelled');
}

function current(action: Action) {
  return samePageIgnoringAttribution(action.path, path()) && onReturnPage(action) && action.revision === readStorage('local', STUDIO_LOGOUT_REVISION);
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

export function guestLoginFragment(entryId?: string, manual?: 'receipt' | 'redirect') {
  if (starting ? entryId !== starting.entryId : !manual) return '';
  try {
    const action = starting?.action ?? {
      id: crypto.randomUUID(), key: '', revision: readStorage('local', STUDIO_LOGOUT_REVISION), path: path(), at: Date.now(),
    };
    if (!current(action)) return '';
    writeStorage('session', actionKey, JSON.stringify(action));
    // A plain 302 inherits the fragment at the identity provider and cannot issue a Studio receipt.
    if (!action.key && manual === 'redirect') return '';
    if (action.key) writeStorage('local', actionKey, action.id);
    writeStorage('session', startKey, action.id);
    return '#' + action.id;
  } catch {
    revokeGuestAction();
    return '';
  }
}

// The retry record contains no operation ID, send flag or attachments. A reload can recover text only.
function saveRecovery({ action, receipt, draft }: Pending) {
  if (!draft) return;
  const { transaction, owner } = receipt;
  const { path, at, revision } = action;
  const { text, returnTo, composer, modeId, parked, skillPreviews } = draft;
  try {
    writeStorage('session', recoveryKey, JSON.stringify({ path, at, revision, transaction, owner, text, returnTo, composer, modeId, parked, skillPreviews }));
  } catch {
    // A full session store can still recover the text in this document.
    deferGuestLoginReturn();
  }
}

subscribePrivateStorageInvalidation(leaving => {
  if (!leaving) return;
  const pending = checking;
  // Adopting a verified identity over a cold cache also rotates the shared logout revision.
  if (pending?.draft && pending.leaves === getPrivateAccountLeaveEpoch() && getPrivateSwrIdentity()) {
    pending.ownsAction = false;
    pending.action.revision = readStorage('local', STUDIO_LOGOUT_REVISION);
    saveRecovery(pending);
  } else {
    if (pending) forgetAction();
    writeStorage('session', recoveryKey, null);
  }
});

export function deferGuestLoginReturn() {
  if (!checking?.draft) return revokeGuestAction();
  checking.ownsAction = false;
  checking.deferred = true;
  publish(null);
}

/**
 * After ten seconds the page opens while the account is still being checked, so its editors can submit first.
 * Text held for an editor that has submitted is out of date and must not come back when the check ends.
 */
export function discardDeferredGuestDraft(composer: string) {
  const pending = checking;
  if (!pending?.deferred || !pending.draft) return;
  // A deferred return restores text only, so the full record is no longer needed.
  const { parked = [], raw: _, ...current } = pending.draft;
  const [next, ...rest] = [current, ...parked].filter(item => item.composer !== composer);
  if (next) {
    pending.draft = { ...next, parked: rest.length ? rest : undefined };
    saveRecovery(pending);
    return;
  }
  try {
    writeStorage('session', recoveryKey, null);
  } catch {
    console.warn('[guestAction] Could not clear the sign-in draft');
  }
  forgetAction();
}

// Consume before awaiting the account so a reload or a copied tab cannot reuse the receipt.
export function takeGuestLoginReturn() {
  try {
    const raw = readStorage('session', actionKey);
    const success = readStorage('session', receiptKey);
    const stored = readStorage('session', recoveryKey);
    if (!raw && !success && !stored) return;
    const previous = getPrivateSwrIdentity();
    const leaves = getPrivateAccountLeaveEpoch();
    if (!raw && !success) {
      if (!stored) return;
      const { path, at, revision, transaction, owner, text, returnTo, composer, modeId, parked, skillPreviews, skillPreview } = JSON.parse(stored);
      const action = { path, at, revision, id: '', key: '' };
      if (revision !== readStorage('local', STUDIO_LOGOUT_REVISION) || Date.now() - at > ttl) return writeStorage('session', recoveryKey, null);
      if (onReturnPage(action) && typeof text === 'string') {
        const draft = { text, returnTo, composer, modeId, parked: readParkedText(parked), skillPreviews: readSkillPreviews(skillPreviews ?? skillPreview) };
        checking = { action, receipt: { transaction, owner }, ownsAction: false, draft, previous, leaves };
      }
      return;
    }
    writeStorage('session', recoveryKey, null);
    writeStorage('session', receiptKey, null);
    writeStorage('session', actionKey, null);
    writeStorage('session', startKey, null);
    writeStorage('session', 'om:studio-login-transaction', null);
    if (!raw) return;
    forgetAction();
    const action: Action = JSON.parse(raw);
    if (!action.id) return;
    const ownsAction = Boolean(action.key) && readStorage('local', actionKey) === action.id;
    if (ownsAction) writeStorage('local', actionKey, null);
    const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    const draft = guestDraftForLogin(action.key, action.revision);
    if (!action.key && !draft) return;
    const unverifiedSwitch = !action.key && previous;
    if (unverifiedSwitch) writeStorage('session', draftKey, null);
    if (!success || !onReturnPage(action) || action.revision !== readStorage('local', STUDIO_LOGOUT_REVISION) || navigation?.type !== 'navigate') return;
    const receipt: Receipt = JSON.parse(success);
    if (receipt.id !== action.id || !/^[0-9a-f]{64}$/.test(receipt.transaction)) return;
    if (!/^[0-9a-f]{64}$/.test(receipt.owner)) return;
    // A second Send can replace the shared marker before either tab has cached an account.
    checking = { action, receipt, ownsAction, draft, previous, leaves };
    if (draft) {
      if (!unverifiedSwitch) writeStorage('session', draftKey, null);
      saveRecovery(checking);
    }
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
    if (account?.state === 'signed-out') {
      writeStorage('session', recoveryKey, null);
      return forgetAction();
    }
    if (account?.state !== 'signed-in' || !account.userId || !account.activeWorkspace?.id) return deferGuestLoginReturn();
    const scope = account.userId + ':' + account.activeWorkspace.id;
    const { action, receipt } = pending;
    const epoch = getPrivateStorageEpoch();
    const revision = readStorage('local', STUDIO_LOGOUT_REVISION);
    const bytes = new TextEncoder().encode(receipt.transaction + ':' + scope);
    const hash = await crypto.subtle.digest('SHA-256', bytes);
    if (checking !== pending) return;
    if (!onReturnPage(action) || epoch !== getPrivateStorageEpoch() || scope !== getPrivateSwrIdentity()
      || scope !== readStorage('local', PRIVATE_SCOPE_STORAGE_KEY) || revision !== readStorage('local', STUDIO_LOGOUT_REVISION)
      || action.revision !== revision) return deferGuestLoginReturn();
    const owner = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
    if (owner !== receipt.owner) {
      writeStorage('session', recoveryKey, null);
      retireStudioDrafts();
      return forgetAction();
    }
    const sameAccount = !pending.previous || pending.previous === scope;
    const approve = pending.ownsAction && current(action) && sameAccount;
    if (pending.draft) {
      const target = studioSessionStorage();
      if (!target) return deferGuestLoginReturn();
      const { raw, text, returnTo, composer, modeId, parked, skillPreviews } = pending.draft;
      const full = sameAccount && !pending.deferred && (approve || !action.key);
      if (!target.getItem(draftKey)) target.setItem(draftKey, full && raw ? raw : JSON.stringify({ text, returnTo, composer, modeId, parked, skillPreviews }));
      writeStorage('session', recoveryKey, null);
    }
    checking = null;
    publish(approve ? { ...action, scope, epoch } : null);
  } catch {
    console.warn('[guestAction] Could not verify the sign-in return');
    if (checking === pending) deferGuestLoginReturn();
  }
}

export const guestActionStore = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  status: () => checking ? (checking.deferred ? 'deferred' : 'checking') : null,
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
