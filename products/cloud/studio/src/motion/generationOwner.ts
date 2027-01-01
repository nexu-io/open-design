import type { ChatSubmission } from '../../../shared/chat-submission';
import { captureChatResponseScope } from '../utils/chatResponseScope';
import { captureChatSubmission, onceChatAccountBound } from './chatOwner';
import { getPrivateAccountLeaveEpoch, getPrivateStorageEpoch, getPrivateSwrIdentity, isCurrentPrivateStorageEpoch } from './swrCache';

// The first summary invalidates private caches even when it confirms the click's owner.
// Only that first storage transition can be crossed, never a departure or missed logout.
export function captureGenerationScope(submission?: ChatSubmission) {
  // A balance refresh invalidates cached reads without changing the draft owner.
  const epoch = getPrivateStorageEpoch();
  const ownerEpoch = getPrivateAccountLeaveEpoch();
  const scope = submission && getPrivateSwrIdentity() === null ? captureChatResponseScope(submission) : undefined;
  const verified = (owner = submission?.binding.owner) => {
    if (!owner || !scope?.hydrated(owner) || !submission?.session || submission.unconfirmed) return false;
    const current = captureChatSubmission(true);
    return current?.session === submission.session && current.binding.owner?.user === owner.user
      && current.binding.owner.workspace === owner.workspace;
  };
  return {
    hasLeft: () => ownerEpoch !== getPrivateAccountLeaveEpoch(),
    isCurrent: () => isCurrentPrivateStorageEpoch(epoch) || verified(),
    // Storage listeners run before the page binds the summary. Wait for the click's own lookup.
    verified: async (signal: AbortSignal) => {
      const owner = await (submission?.initial ?? submission?.binding.owner);
      if (!owner || signal.aborted) return false;
      // Storage can precede the page binding during eligibility as well as after dispatch.
      if (scope?.hydrated(owner) && !captureChatSubmission(true)?.binding.owner) {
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
