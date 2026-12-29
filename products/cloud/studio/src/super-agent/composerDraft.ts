import type { ChatSubmission } from '../../../shared/chat-submission';

// A failed Home read can precede the first verified account. Sign-out in that
// window retires the session even when the studio's verified owner never changed.
export function expiredHandoff(submission?: ChatSubmission) {
  return submission?.unconfirmed && submission.canDispatch?.(submission) === false;
}
