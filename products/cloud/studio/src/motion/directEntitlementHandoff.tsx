import { GITHUB_EMAIL_UNVERIFIED_MESSAGE } from '../../../shared/auth-popup';
import { Button } from 'open-design-ui/button';
import { OpenDesignLoadingMark } from '../components/ui/OpenDesignLoadingMark';
import { useI18n } from '../i18n/I18n';
import { motionLaneEnabled } from '../utils/motionLane';
import { isDesktopApp } from '../utils/platformHost';
import { publicUrl } from '../utils/publicBase';
import { buildLoginUrl, probeHostedAccountAfterSignIn, syncHostedAccountAfterSignIn } from './AccountSettings';
import {
  beginGuestRecoveryLogin, pendingRecoveryOwner, clearAuthPendingDraft,
  clearAuthReturnExpectation,
  isHomeBriefDraftAction,
  readAuthPendingDraft,
  recordAuthReturnExpectation,
  saveAuthPendingDraft,
  type AuthPendingDraft,
} from './authRecoveryStore';
import { templateTrackingIds } from './entitlementAttribution';
import {
  entitlementAttributionFields,
  type EntitlementAttributionContext,
  type EntitlementHookId,
} from './entitlementModalBus';
import { openBalanceGate, openPlanGate, openResolutionGate } from './monetization/monetizationGateBus';
import { createAuthPopupAttemptId, openAuthPopup } from './popupAuth';
import { dispatchPrivateAccountChanged } from './swrCache';
import { trackMotion } from './tracking';
import { trackV2ElementClicked } from './trackingV2';
import type { useV2RouteContext } from '../router/V2RouteContext';
import { normalizeHookId } from '../../../tracking/v2/contract.ts';

const SIGN_IN_FAILED_MESSAGE = 'Sign-in failed. Please try again or choose another sign-in method.';
const SIGN_IN_TIMED_OUT_MESSAGE = 'Sign-in timed out.';

const BALANCE_GATE_HOOK_IDS = new Set<EntitlementHookId>([
  'failure_card_topup',
  'signup_grant_low_warning',
  'signup_grant_exhausted',
  'mcp_balance_low',
]);

/**
 * Delegates non-guest entitlement requests to the unified MonetizationGateModal,
 * preserving balance/top-up vs resolution vs plan routing and all attribution fields.
 */
export function delegateUpgradeToMonetizationGate(
  hookId: EntitlementHookId,
  entryId: string,
  attribution?: EntitlementAttributionContext,
): void {
  const gateReason = attribution?.gateReason;
  const shared = {
    hookId,
    entryId,
    ...(attribution?.studioId ? { studioId: attribution.studioId } : {}),
    ...(attribution?.modality ? { modality: attribution.modality } : {}),
    ...(attribution?.gameId ? { gameId: attribution.gameId } : {}),
    ...(attribution?.templateId ? { templateId: attribution.templateId } : {}),
    ...(attribution?.hubId ? { hubId: attribution.hubId } : {}),
    ...(attribution?.skillId ? { skillId: attribution.skillId } : {}),
    ...(attribution?.subGate ? { subGate: attribution.subGate } : {}),
    ...(attribution?.placementId ? { placementId: attribution.placementId } : {}),
  };

  if (
    gateReason === 'insufficient_credits'
    || gateReason === 'quota_exhausted'
    || BALANCE_GATE_HOOK_IDS.has(hookId)
  ) {
    openBalanceGate({
      reason: gateReason === 'quota_exhausted' ? 'quota_exceeded' : 'insufficient_balance',
      ...(hookId === 'failure_card_topup' ? { mediaFailure: true } : {}),
      ...shared,
    });
    return;
  }

  if (gateReason === 'resolution_locked' || hookId === 'studio_res_gate') {
    openResolutionGate(shared);
    return;
  }

  openPlanGate({
    reason: 'plan_not_included',
    ...shared,
  });
}

export interface DirectGuestSignInParams {
  hookId: EntitlementHookId;
  entryId: string;
  /** True when the caller already emitted v2 `element_clicked(sign_in)` with the same `entryId`. */
  signInClickTracked?: boolean;
  invitationRedirect?: boolean;
  attribution?: EntitlementAttributionContext;
  returnTo?: string;
  preferPopup?: boolean;
  pendingRedirectDraft?: Omit<AuthPendingDraft, 'returnTo' | 'idempotencyKey' | 'savedAt' | 'homeDraftSnapshot'>;
  onBeforeAuthRedirect?: () => void;
  onAuthSuccess?: () => void | Promise<void>;
  routeCtx: Pick<ReturnType<typeof useV2RouteContext>, 'page' | 'scene' | 'studio'>;
  /** True when the caller is still mounted and owns this attempt. */
  isCurrent: () => boolean;
  /** Flush `.motion-loading` into the DOM before `window.location.assign`. `fromEffect` is true only during a React lifecycle effect where `flushSync` must not run. */
  showRedirectingOverlay: (fromEffect: boolean) => void;
  hideRedirectingOverlay: () => void;
  onComplete: () => void;
  onDismiss: () => void;
  onFailure: (messageKey: typeof SIGN_IN_FAILED_MESSAGE | typeof SIGN_IN_TIMED_OUT_MESSAGE | typeof GITHUB_EMAIL_UNVERIFIED_MESSAGE) => void;
  /** True when invoked from inside a React effect rather than a user event/async callback. */
  fromEffect?: boolean;
}

export interface DirectGuestSignInHandle {
  readonly controller: AbortController;
  readonly attemptId: string | null;
}

/**
 * Starts direct guest sign-in (popup when `preferPopup`, else full-page redirect).
 * Designed to run synchronously inside the originating click handler so browsers
 * preserve the user gesture for `window.open` and allow `flushSync` before navigation.
 */
export function startDirectGuestSignIn(params: DirectGuestSignInParams): DirectGuestSignInHandle {
  const {
    hookId,
    entryId,
    signInClickTracked = false,
    attribution,
    returnTo,
    preferPopup = false,
    pendingRedirectDraft,
    onBeforeAuthRedirect,
    onAuthSuccess,
    routeCtx,
    isCurrent,
    showRedirectingOverlay,
    hideRedirectingOverlay,
    onComplete,
    onDismiss,
    onFailure,
    fromEffect = false,
  } = params;

  if (!params.invitationRedirect || !signInClickTracked) {
    void trackMotion('ui_click', {
      page_name: 'studio',
      area: 'entitlement_modal',
      element: 'sign_in',
      hook_id: hookId,
      entry_id: entryId,
      ...entitlementAttributionFields(attribution),
    });
  }
  if (!signInClickTracked) {
    trackV2ElementClicked(
      {
        page: routeCtx.page,
        ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
        area: 'entitlement_gate',
        element: 'sign_in',
        hook_id: normalizeHookId(hookId),
        entry_id: entryId,
        ...templateTrackingIds(attribution),
      },
      { studio: attribution?.studioId ?? routeCtx.studio },
    );
  }

  const controller = new AbortController();
  const guestRecovery = beginGuestRecoveryLogin(controller.signal);
  const redirectForSignIn = (url: string, invokedFromEffect: boolean) => {
    showRedirectingOverlay(invokedFromEffect);
    recordAuthReturnExpectation({ returnTo, hookId, action: pendingRedirectDraft?.action });
    try {
      window.location.assign(publicUrl(url));
    } catch {
      clearAuthReturnExpectation();
      if (guestRecovery) controller.abort();
      hideRedirectingOverlay();
      onFailure(SIGN_IN_FAILED_MESSAGE);
    }
  };

  const fullPageUrl = () => buildLoginUrl(returnTo, {
    hookId, entryId,
    ...(params.invitationRedirect && { studioId: attribution?.studioId, workType: attribution?.workType }),
  });

  if (preferPopup && !isDesktopApp()) {
    const attemptId = createAuthPopupAttemptId();
    let sessionAnnounced = false;
    let sessionVerified = false;
    let disconnected = false;
    let sessionProbe: Promise<boolean> | undefined;
    const announceSession = (keepBriefAutoResume = false) => {
      if (sessionAnnounced) return;
      sessionAnnounced = true;
      clearAuthReturnExpectation();
      const pending = readAuthPendingDraft();
      if (pending) {
        if (isHomeBriefDraftAction(pending.action) || pending.action === 'remix_game') {
          if (pending.autoResume && !keepBriefAutoResume) {
            saveAuthPendingDraft({ ...pending, autoResume: false });
          }
        } else if (!pendingRecoveryOwner()) {
          clearAuthPendingDraft();
        }
      }
      // The lane callback already published the cross-tab result, including same-account retries.
      dispatchPrivateAccountChanged(false, motionLaneEnabled());
    };
    const popupUrl = buildLoginUrl(returnTo, { hookId, entryId, popup: true, popupAttemptId: attemptId });
    void openAuthPopup(popupUrl, {
      attemptId,
      signal: controller.signal,
      verifySessionOnClose: () => {
        const probe = (async () => {
          const ok = Boolean(await probeHostedAccountAfterSignIn());
          sessionVerified ||= ok;
          // A superseded probe can commit the live account in the shared cache.
          // Announce it without replaying the cancelled intent.
          if (ok && !isCurrent()) announceSession();
          return ok;
        })();
        sessionProbe = probe;
        return probe.finally(() => {
          if (sessionProbe === probe) sessionProbe = undefined;
        });
      },
      onPopupDisconnected: () => {
        // Keep the attempt & BroadcastChannel/storage/focus listeners alive across
        // COOP browsing-context-group switches so the eventual sign-in can complete.
        disconnected = true;
      },
    }).then(async outcome => {
      if (outcome.kind === 'blocked') {
        if (!isCurrent()) return;
        if (pendingRedirectDraft) {
          saveAuthPendingDraft({ ...pendingRedirectDraft, returnTo, autoResume: true });
        }
        onBeforeAuthRedirect?.();
        // Inside an async promise microtask (outside React lifecycle), flushSync is safe.
        redirectForSignIn(fullPageUrl(), false);
        return;
      }
      if (outcome.kind === 'success') {
        const ownsIntent = isCurrent();
        const probed = sessionProbe
          ? await sessionProbe.catch(() => {
              // fail-open: fall back to syncHostedAccountAfterSignIn when the close probe rejects.
              return false;
            })
          : false;
        const account = outcome.verifiedViaSession || probed || sessionVerified || Boolean(await syncHostedAccountAfterSignIn());
        if (!account) {
          if (guestRecovery) controller.abort();
          if (ownsIntent && isCurrent()) {
            onFailure(SIGN_IN_FAILED_MESSAGE);
          }
          return;
        }
        // A close/focus probe can see an unrelated tab's first session.
        const autoResume = pendingRedirectDraft?.action === 'create_brief' || pendingRedirectDraft?.action === 'remix_game'
          || pendingRedirectDraft?.action === 'use_template' || hookId === 'studio_generate';
        const confirmed = ownsIntent && isCurrent() && !(autoResume && outcome.verifiedViaSession);
        announceSession(confirmed);
        if (confirmed) {
          try {
            await onAuthSuccess?.();
          } catch {
            // fail-open: callers handle their own replay errors; still close cleanly.
          }
        }
        if (!isCurrent()) return;
        onComplete();
        return;
      }
      if (!isCurrent()) return;
      if (guestRecovery) controller.abort();
      if (outcome.kind === 'github_email_unverified') {
        onFailure(GITHUB_EMAIL_UNVERIFIED_MESSAGE);
        return;
      }
      if (outcome.kind === 'error') {
        onFailure(SIGN_IN_FAILED_MESSAGE);
        return;
      }
      if (outcome.kind === 'timeout') {
        if (!disconnected) {
          onFailure(SIGN_IN_TIMED_OUT_MESSAGE);
          return;
        }
        // A COOP-disconnected popup may have been manually closed by the user.
        onDismiss();
        return;
      }
      onDismiss();
    });
    return { controller, attemptId };
  }

  if (pendingRedirectDraft) {
    saveAuthPendingDraft({ ...pendingRedirectDraft, returnTo, autoResume: true });
  }
  onBeforeAuthRedirect?.();
  redirectForSignIn(fullPageUrl(), fromEffect);
  return { controller, attemptId: null };
}

export function DirectSignInOverlay({ onCancel }: { onCancel: () => void }) {
  const { t } = useI18n();
  return (
    <div className="motion-loading" data-full-page data-fixed role="status" aria-live="polite">
      <OpenDesignLoadingMark height={32} className="motion-loading-mark" />
      <span className="motion-loading-label">{t('Connecting…')}</span>
      <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
        {t('Cancel')}
      </Button>
    </div>
  );
}
