import { useMemo } from 'react';
import { beginGuestAction, claimGuestAction, revokeGuestAction } from '../motion/guestAction';
import { studioSessionStorage } from '../motion/studioDraftSession';
import { useAccountSummary } from '../motion/AccountSettings';
import { isDesktopApp } from '../utils/platformHost';
import { hostedPopupApi } from '../utils/hostedPopup';
import { confirmedSubmission } from '../motion/chatOwner';
import { openBalanceGate } from '../motion/monetization/monetizationGateBus';
import { useGuestAction, useGuestLoginStatus } from '../motion/useStudioDraftBoundary';

export function canAccessGuestDraft() {
  return studioSessionStorage() !== null;
}

const actions = { confirmedSubmission, begin: beginGuestAction, claim: claimGuestAction, revoke: revokeGuestAction };

export function useGuestSendPermission(): (typeof actions & { approved: string | null; verifying: boolean; hosted: boolean; checkBalance: () => boolean }) | null {
  const approved = useGuestAction();
  const verifying = Boolean(useGuestLoginStatus());
  // Observe the summary verified by the login flow without starting a second account request.
  const { account } = useAccountSummary({ enabled: false });
  return useMemo(() => ({
    ...actions, approved, verifying, hosted: Boolean(hostedPopupApi) && !isDesktopApp(),
    checkBalance() {
      if (account?.state !== 'signed-in') return false;
      if (account.hasBalance !== false) return true;
      openBalanceGate({ reason: 'insufficient_balance', pageName: 'explore' });
      return false;
    },
  }), [approved, verifying, account]);
}
