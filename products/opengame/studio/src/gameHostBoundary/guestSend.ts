import { useMemo } from 'react';
import { beginGuestAction, claimGuestAction, revokeGuestAction } from '../motion/guestAction';
import { studioSessionStorage } from '../motion/studioDraftSession';
import { useGuestAction } from '../motion/useStudioDraftBoundary';

export function canAccessGuestDraft() {
  return studioSessionStorage() !== null;
}

const actions = { begin: beginGuestAction, claim: claimGuestAction, revoke: revokeGuestAction };

export function useGuestSendPermission(): (typeof actions & { approved: string | null }) | null {
  const approved = useGuestAction();
  return useMemo(() => ({ ...actions, approved }), [approved]);
}
