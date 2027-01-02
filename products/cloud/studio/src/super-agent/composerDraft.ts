import type { StudioSubmission } from '../motion/chatOwner';

// Dispatch requires a verified owner. A draft may wait privately for that verification.
export function draftStatus(submission?: StudioSubmission) {
  if (!submission?.unconfirmed) return true;
  return submission.canRestoreDraft?.() ?? (submission.canDispatch?.(submission) !== false);
}

export function expiredHandoff(submission?: StudioSubmission) {
  return draftStatus(submission) === false;
}
