import { useEffect, useEffectEvent, useRef, type RefObject } from 'react';
import type { ChatSubmission } from '../../../shared/chat-submission';

// A failed Home read can precede the first verified account. Sign-out in that
// window retires the session even when the studio's verified owner never changed.
export function expiredHandoff(submission?: ChatSubmission) {
  return submission?.unconfirmed && submission.canDispatch?.(submission) === false;
}

import type { ComposerDraft } from './ConversationStream';

type SubmittedDraft = ComposerDraft & { scopeKey: string; editingQueuedId?: string | null };

export function useComposerDraftRestore(
  mounted: RefObject<boolean>,
  scope: RefObject<string>,
  apply: (draft: SubmittedDraft) => void,
) {
  const pending = useRef<SubmittedDraft | null>(null);
  const restore = (draft: SubmittedDraft) => {
    if (draft.submission?.ownerMismatch || scope.current !== draft.scopeKey) return;
    if (mounted.current) apply(draft);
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
