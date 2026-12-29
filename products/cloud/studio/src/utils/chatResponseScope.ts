import type { ChatSubmission } from '../../../shared/chat-submission';
import {
  getPrivateAccountLeaveEpoch, getPrivateStorageEpoch, getPrivateSwrIdentity, isCurrentPrivateStorageEpoch,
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
