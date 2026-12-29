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
    const revision = local.getItem(STUDIO_LOGOUT_REVISION);
    const stored = local.getItem(ACCOUNT_SCOPE_STORAGE_KEY);
    session.setItem(key, marked);
    if (session.getItem(key) !== marked) return null;
    return {
      id,
      interrupted: false,
      matches(owner: HostedAccountIdentity | null) {
        try {
          return !this.interrupted && !!owner?.userId && !!owner.workspaceId &&
            scope === `${owner.userId}:${owner.workspaceId}` && scope === getPrivateSwrIdentity(true) &&
            epoch === getPrivateStorageEpoch() && revision === local.getItem(STUDIO_LOGOUT_REVISION) &&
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
