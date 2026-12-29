import { STUDIO_LOGOUT_REVISION } from '../../../shared/draft-carry';
import { ACCOUNT_SCOPE_STORAGE_KEY } from '../../../shared/studio-products';
import { safeLocalStorage, safeSessionStorage } from '../utils/safeStorage';
import { getPrivateStorageEpoch, getPrivateSwrIdentity } from '../motion/swrCache';
import { LANDING_HOME_HANDOFF_POINTER_KEY as key, type HostedAccountIdentity } from './landingHomeHandoff';

// Only the original mounted reader can resume an inconclusive guest lookup.
// Mark the pointer before awaiting the account, so a reload cannot start over.
export function startGuestRead(id: string) {
  try {
    const session = safeSessionStorage();
    const local = safeLocalStorage();
    if (!session || !local) return null;
    const original = session.getItem(key);
    if (!original) return null;
    const pointer = JSON.parse(original);
    if (pointer.id !== id || pointer.verifying) return null;
    const marked = JSON.stringify({ ...pointer, verifying: true });
    const scope = getPrivateSwrIdentity(true);
    const epoch = getPrivateStorageEpoch();
    // Compare the pointer’s pre-login snapshot even on the first successful read.
    // Legacy pointers without a snapshot can only match an absent logout revision.
    const revision = pointer.logoutRevision ?? null;
    if (revision !== local.getItem(STUDIO_LOGOUT_REVISION)) return null;
    const stored = local.getItem(ACCOUNT_SCOPE_STORAGE_KEY);
    session.setItem(key, marked);
    if (session.getItem(key) !== marked) return null;
    return {
      id,
      interrupted: false,
      isCurrent() {
        try {
          return !this.interrupted && revision === local.getItem(STUDIO_LOGOUT_REVISION);
        } catch {
          return false;
        }
      },
      matches(owner: HostedAccountIdentity | null) {
        try {
          return this.isCurrent() && !!owner?.userId && !!owner.workspaceId &&
            scope === `${owner.userId}:${owner.workspaceId}` && scope === getPrivateSwrIdentity(true) &&
            epoch === getPrivateStorageEpoch() &&
            (!stored || stored === scope) && stored === local.getItem(ACCOUNT_SCOPE_STORAGE_KEY);
        } catch {
          console.warn('[landingGuestRetry] Cannot confirm the original account.');
          return false;
        }
      },
      release() {
        try {
          if (session.getItem(key) === marked) session.setItem(key, original);
        } catch {
          console.warn('[landingGuestRetry] Could not release the pending account check.');
        }
      },
    };
  } catch {
    console.warn('[landingGuestRetry] Cannot protect the guest handoff during verification.');
    return null;
  }
}
