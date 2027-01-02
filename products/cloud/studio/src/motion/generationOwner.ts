import { extractPrivateScopeUserId } from '../../../shared/workspace-switch-guard';
import { captureChatResponseScope } from '../utils/chatResponseScope';
import { captureChatSubmission, onceChatAccountBound, type StudioSubmission } from './chatOwner';
import { getPrivateAccountLeaveEpoch, getPrivateStorageEpoch, getPrivateSwrIdentity, isCurrentPrivateStorageEpoch } from './swrCache';

// The first summary invalidates private caches even when it confirms the click's owner.
// Only that first storage transition can be crossed, never a departure or missed logout.
export function captureGenerationScope(submission?: StudioSubmission) {
  // A balance refresh invalidates cached reads without changing the draft owner.
  const epoch = getPrivateStorageEpoch();
  let ownerEpoch = getPrivateAccountLeaveEpoch();
  const hydrated = submission && getPrivateSwrIdentity() === null
    ? captureChatResponseScope(submission).hydrated : submission?.workspaceHydrated;
  const verified = (owner = submission?.binding.owner) => {
    if (!owner || !hydrated?.(owner) || !submission?.session || submission.unconfirmed) return false;
    const current = captureChatSubmission(true);
    return current?.session === submission.session && current.binding.owner?.user === owner.user
      && current.binding.owner.workspace === owner.workspace;
  };
  return {
    hasLeft: () => {
      const current = getPrivateAccountLeaveEpoch();
      if (ownerEpoch === current) return false;
      // The user's default workspace resolving to its real one is not a departure.
      const identity = getPrivateSwrIdentity();
      const user = extractPrivateScopeUserId(identity);
      if (!identity || !user || !submission?.workspaceHydrated?.({ user, workspace: identity.slice(user.length + 1) })) return true;
      ownerEpoch = current;
      return false;
    },
    isCurrent: () => isCurrentPrivateStorageEpoch(epoch) || verified(),
    // Storage listeners run before the page binds the summary. Wait for the click's own lookup.
    verified: async (signal: AbortSignal) => {
      const owner = await (submission?.initial ?? submission?.binding.owner);
      if (!owner || signal.aborted) return false;
      // Storage can precede the page binding during eligibility as well as after dispatch.
      if (hydrated?.(owner) && !captureChatSubmission(true)?.binding.owner) {
        await new Promise<void>(resolve => {
          const finish = () => {
            off();
            signal.removeEventListener('abort', finish);
            resolve();
          };
          const off = onceChatAccountBound(finish);
          signal.addEventListener('abort', finish, { once: true });
        });
      }
      return !signal.aborted && verified(owner);
    },
  };
}
