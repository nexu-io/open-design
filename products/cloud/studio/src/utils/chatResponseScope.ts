import type { ChatSubmission } from '../../../shared/chat-submission';
import {
  getPrivateAccountLeaveEpoch, getPrivateStorageEpoch, getPrivateSwrIdentity, isCurrentPrivateStorageEpoch, isVerifyingPrivateOwner,
} from '../motion/swrCache';

/** The server accepted this write. Discard its private result without offering to send it again. */
export class AcceptedChatOutsideScope extends DOMException {
  constructor() {
    super('The active workspace changed.', 'AbortError');
  }
}

/** Capture before waiting for headers. Only the first publication of the submitted
 * account can carry a write across a storage boundary, never a leave and return. */
export function captureChatResponseScope(submission?: ChatSubmission) {
  const storage = getPrivateStorageEpoch();
  const leave = getPrivateAccountLeaveEpoch();
  const hydrated = () => {
    const owner = submission?.binding.owner;
    return Boolean(owner?.workspace && leave === getPrivateAccountLeaveEpoch()
      && isCurrentPrivateStorageEpoch(storage + 1)
      && getPrivateSwrIdentity() === `${owner.user}:${owner.workspace}`);
  };
  return { hydrated, current: () => isCurrentPrivateStorageEpoch(storage) || hydrated() };
}

// A session notice can arrive while the submission waits for its initial owner.
export function assertChatDispatch(method: string, path: string, submission?: ChatSubmission) {
  if ((method !== 'GET' && (path.startsWith('/chats') || path === '/uploads') && isVerifyingPrivateOwner())
    || (submission?.canDispatch && !submission.canDispatch(submission))) {
    throw new DOMException('The active workspace changed.', 'AbortError');
  }
}
