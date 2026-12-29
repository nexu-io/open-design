import { useMemo } from 'react';
import { beginGuestAction, claimGuestAction, revokeGuestAction } from '../motion/guestAction';
import { studioSessionStorage } from '../motion/studioDraftSession';
import { useGuestAction, useGuestLoginStatus } from '../motion/useStudioDraftBoundary';

export function canAccessGuestDraft() {
  return studioSessionStorage() !== null;
}

const actions = { begin: beginGuestAction, claim: claimGuestAction, revoke: revokeGuestAction };

export function useGuestSendPermission(): (typeof actions & { approved: string | null; verifying: boolean }) | null {
  const approved = useGuestAction();
  const verifying = Boolean(useGuestLoginStatus());
  return useMemo(() => ({ ...actions, approved, verifying }), [approved, verifying]);
}
