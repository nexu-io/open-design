import type { GameCard } from '../../../../shared/game-contract';
import { isDesktopApp } from '../../utils/platformHost';
import { navigateToHostedLogin } from '../accountLogin';
import { buildLoginUrl, getHostedAccountState } from '../AccountSettings';
import { clearAuthPendingDraft, currentReturnToPath, saveAuthPendingDraft } from '../authRecoveryStore';
import { hasEntitlementModalListeners, openEntitlementModal } from '../entitlementModalBus';

export interface GameInteractionSignInOptions {
  readonly action: 'game_reaction' | 'game_favorite';
  readonly gameId: string;
  readonly gameSource?: GameCard['source'];
  readonly reactionValue?: -1 | 0 | 1;
  readonly favoriteValue?: boolean;
  readonly onAuthSuccess: () => void | Promise<void>;
  readonly onAuthCancel?: () => void;
}

/**
 * True when the hosted account summary has already confirmed that the current viewer is signed out.
 */
export function isConfirmedCloudGuest(): boolean {
  return getHostedAccountState() === 'signed-out';
}

export function canPromptGameInteractionSignIn(): boolean {
  return isDesktopApp() || hasEntitlementModalListeners();
}

export function requireGameRemixSignIn(cloud: boolean, guestNeedsSignIn: boolean, request: () => void): boolean {
  if (!cloud || (!guestNeedsSignIn && !isConfirmedCloudGuest())) return false;
  request();
  return true;
}

/**
 * Open the global guest sign-in modal in popup mode so the player stays inside
 * their active game without reloading the iframe. Passes `pendingRedirectDraft`
 * to the modal so `sessionStorage` is ONLY written if the browser blocks the popup
 * and falls back to full-page OIDC redirect — preventing `WorkspaceFrame` auto-resume
 * from double-replaying or retrying mid-login on an expired cookie.
 *
 * Returns `false` only in isolated contexts where neither the modal host nor the
 * Desktop bridge is mounted, letting callers keep their toast fallback.
 */
export function requestInteractionSignIn(options: GameInteractionSignInOptions): boolean {
  const returnTo = currentReturnToPath();
  const pendingRedirectDraft = {
    action: options.action,
    gameId: options.gameId,
    gameSource: options.gameSource,
    reactionValue: options.reactionValue,
    favoriteValue: options.favoriteValue,
  } as const;

  if (isDesktopApp()) {
    saveAuthPendingDraft({
      ...pendingRedirectDraft,
      returnTo,
      autoResume: true,
    });
    void navigateToHostedLogin(buildLoginUrl(returnTo, { hookId: 'community_signin' }), {
      returnTo,
      hookId: 'community_signin',
      entryType: 'game_interaction',
      action: options.action,
    })
      .then((ok) => {
        if (!ok) {
          clearAuthPendingDraft();
        }
      })
      .catch(() => {
        // fail-open: clear pending draft if desktop sign-in launch fails
        clearAuthPendingDraft();
      });
    return true;
  }

  if (!hasEntitlementModalListeners()) {
    return false;
  }

  openEntitlementModal({
    mode: 'guest',
    hookId: 'community_signin',
    returnTo,
    preferPopup: true,
    pendingRedirectDraft,
    attribution: {
      studioId: 'game',
      gateReason: 'guest_signin',
    },
    onAuthSuccess: options.onAuthSuccess,
    onAuthCancel: options.onAuthCancel,
  });
  return true;
}

export { requestInteractionSignIn as openGameInteractionSignIn };
