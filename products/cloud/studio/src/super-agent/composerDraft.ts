import { useEffect, useEffectEvent, useRef, type RefObject } from 'react';
import type { StudioSubmission } from '../motion/chatOwner';
import type { ComposerDraft } from './ConversationStream';

// Dispatch requires a verified owner. A draft may wait privately for that verification.
export function draftStatus(submission?: StudioSubmission) {
  if (!submission?.unconfirmed) return true;
  return submission.canRestoreDraft?.() ?? (submission.canDispatch?.(submission) !== false);
}

export function expiredHandoff(submission?: StudioSubmission) {
  return draftStatus(submission) === false;
}

type SubmittedDraft = ComposerDraft & { scopeKey: string; editingQueuedId?: string | null };

export function useComposerDraftRestore(
  mounted: RefObject<boolean>,
  scope: RefObject<string>,
  apply: (draft: SubmittedDraft) => void,
) {
  const pending = useRef<SubmittedDraft | null>(null);
  const restore = (draft: SubmittedDraft) => {
    // Workspace verification can change the scope. An unconfirmed draft checks its route and owner when applied.
    if (draft.submission?.ownerMismatch || expiredHandoff(draft.submission)
      || (!draft.submission?.unconfirmed && scope.current !== draft.scopeKey)) return;
    // The shared waiting list keeps an unconfirmed draft even after this editor closes.
    if (mounted.current || draft.submission?.unconfirmed) apply(draft);
    else pending.current = draft;
  };

  // Only the same owner's Activity reconnects. Recheck the scope against the live editor.
  const onReveal = useEffectEvent(restore);
  useEffect(() => {
    const draft = pending.current;
    pending.current = null;
    if (draft) onReveal(draft);
  }, []);
  return restore;
}
