import type { StudioSubmission } from '../motion/chatOwner';

// A failed Home read can precede the first verified account. Sign-out in that
// window retires the session even when the studio's verified owner never changed.
export function expiredHandoff(submission?: StudioSubmission) {
  return submission?.unconfirmed && (submission.canDispatch?.(submission) === false || submission.canRestoreDraft?.() === false);
}
