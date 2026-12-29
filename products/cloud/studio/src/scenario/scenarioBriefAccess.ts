import { clearAuthPendingDraft, currentReturnToPath, matchesAuthReturnPath, readAuthPendingDraft, saveAuthPendingDraft } from '../motion/authRecoveryStore';
import { hasEntitlementModalListeners, openEntitlementModal } from '../motion/entitlementModalBus';
import type { WorkspaceChrome } from '../motion/WorkspaceChromeContext';
import { isKnownCloudGuest } from '../utils/cloudRuntime';

export function initialScenarioHeroUrl(savedHeroUrl?: string): string {
  if (savedHeroUrl) return savedHeroUrl;
  const pending = readAuthPendingDraft();
  if (pending?.action === 'create_brief' && pending.instruction && matchesAuthReturnPath(pending.returnTo)) {
    return pending.instruction;
  }
  return '';
}

export function handleScenarioBriefAccess(options: {
  cloudGuest: boolean;
  chrome?: Pick<WorkspaceChrome, 'guestMode' | 'startGuestSignIn'> | null;
  instruction: string;
}): boolean {
  const { cloudGuest, chrome, instruction } = options;
  if (cloudGuest || chrome?.guestMode || isKnownCloudGuest()) {
    const returnTo = currentReturnToPath();
    const persistDraft = () => {
      if (!instruction) return;
      saveAuthPendingDraft({
        action: 'create_brief',
        instruction,
        returnTo,
      });
    };
    if (hasEntitlementModalListeners()) {
      // Save before popup sign-in too so remounts triggered by accountEpoch still restore the draft.
      persistDraft();
      openEntitlementModal({
        mode: 'guest',
        hookId: 'studio_generate',
        returnTo,
        preferPopup: true,
        attribution: { studioId: 'ads' },
        onBeforeAuthRedirect: persistDraft,
      });
      return true;
    }
    if (chrome?.startGuestSignIn) {
      chrome.startGuestSignIn({
        action: 'create_brief',
        instruction: instruction || undefined,
        hookId: 'studio_generate',
      });
      return true;
    }
    persistDraft();
    openEntitlementModal({
      mode: 'guest',
      hookId: 'studio_generate',
      returnTo,
      preferPopup: true,
      attribution: { studioId: 'ads' },
      onBeforeAuthRedirect: persistDraft,
    });
    return true;
  }
  const pendingBrief = readAuthPendingDraft();
  if (pendingBrief?.action === 'create_brief' && matchesAuthReturnPath(pendingBrief.returnTo)) {
    clearAuthPendingDraft();
  }
  return false;
}
