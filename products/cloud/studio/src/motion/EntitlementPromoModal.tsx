import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { useToast } from '../hooks/useToast';
import { useI18n } from '../i18n/I18n';
import { useV2RouteContext } from '../router/V2RouteContext';
import { isEmbeddedAuthEnabled } from '../utils/cloudRuntime';
import { hostedPopupApi } from '../utils/hostedPopup';
import { isDesktopApp } from '../utils/platformHost';
import { clearAuthReturnExpectation, type AuthPendingDraft } from './authRecoveryStore';
import { newCampaignEntryId } from './campaignAttribution';
import {
  delegateUpgradeToMonetizationGate,
  DirectSignInOverlay,
  startDirectGuestSignIn,
} from './directEntitlementHandoff';
import { EmbeddedLoginModal } from './EmbeddedLoginModal';
import { templateTrackingIds } from './entitlementAttribution';
import type {
  EntitlementAttributionContext,
  EntitlementHookId,
  EntitlementModalMode,
} from './entitlementModalBus';
import { trackV2ElementClicked } from './trackingV2';
import { normalizeHookId } from '../../../tracking/v2/contract.ts';

export interface EntitlementPromoModalProps {
  open: boolean;
  mode: EntitlementModalMode;
  hookId: EntitlementHookId;
  entryId?: string;
  signInClickTracked?: boolean;
  attribution?: EntitlementAttributionContext;
  returnTo?: string;
  preferPopup?: boolean;
  draftPreserved?: boolean;
  pendingRedirectDraft?: Omit<AuthPendingDraft, 'returnTo' | 'idempotencyKey' | 'savedAt' | 'homeDraftSnapshot'>;
  resumeNotice?: 'message' | 'generation';
  canRedirect?: () => boolean;
  onBeforeAuthRedirect?: () => void;
  onAuthSuccess?: () => void | Promise<void>;
  /** Offer an opening action for manual confirmation in the originating page. */
  onOfferContinue?: () => void | Promise<void>;
  onCompleted?: () => void;
  onClose: () => void;
}

/**
 * Retired the full-screen EntitlementPromoView marketing modal:
 * - Guest mode with embedded auth enabled renders `EmbeddedLoginModal`.
 * - Guest mode without embedded auth starts sign-in directly (popup when `preferPopup`, else redirect)
 *   without an intermediate marketing interstitial.
 * - Upgrade mode delegates directly to the unified `MonetizationGateModal` (`openBalanceGate` / `openResolutionGate` / `openPlanGate`).
 */
export function EntitlementPromoModal(props: EntitlementPromoModalProps) {
  if (props.mode === 'guest' && (hostedPopupApi || isEmbeddedAuthEnabled()) && !isDesktopApp()) return <EmbeddedLoginModal {...props} />;
  return <DirectEntitlementHandoff {...props} />;
}

function DirectEntitlementHandoff({
  open,
  mode,
  hookId,
  entryId: initialEntryId,
  signInClickTracked = false,
  attribution,
  returnTo,
  preferPopup = false,
  pendingRedirectDraft,
  onBeforeAuthRedirect,
  onAuthSuccess,
  onCompleted,
  onClose,
}: EntitlementPromoModalProps) {
  const { t } = useI18n();
  const routeCtx = useV2RouteContext({ page: 'studio' });
  const toast = useToast();
  const mountedRef = useRef(true);
  const startedKeyRef = useRef<string | null>(null);
  const activeAttemptSeqRef = useRef(0);
  const activePopupAbortRef = useRef<AbortController | null>(null);
  const failureToastIdRef = useRef<number | null>(null);
  const [fallbackEntryId] = useState(() => initialEntryId ?? newCampaignEntryId());
  const entryId = initialEntryId ?? fallbackEntryId;
  const isDirectRedirect = open && mode === 'guest' && !(preferPopup && !isDesktopApp());
  // Pre-commit `.motion-loading` on the initial render for direct redirects so the overlay
  // is already in the DOM before `window.location.assign` runs without calling `flushSync` in a layout effect.
  const [redirecting, setRedirecting] = useState(isDirectRedirect);
  const [failed, setFailed] = useState(false);

  const dismissFailureToast = () => {
    const id = failureToastIdRef.current;
    if (id !== null) {
      failureToastIdRef.current = null;
      toast.dismissToast(id);
    }
  };

  const cancelAndClose = () => {
    activeAttemptSeqRef.current += 1;
    startedKeyRef.current = null;
    activePopupAbortRef.current?.abort();
    activePopupAbortRef.current = null;
    dismissFailureToast();
    setRedirecting(false);
    setFailed(false);
    onClose();
  };

  const runDirectSignIn = (fromEffect: boolean, isRetry = false) => {
    dismissFailureToast();
    setFailed(false);
    activePopupAbortRef.current?.abort();
    const seq = ++activeAttemptSeqRef.current;
    const isCurrent = () => mountedRef.current && activeAttemptSeqRef.current === seq;

    const handle = startDirectGuestSignIn({
      hookId,
      entryId,
      signInClickTracked: isRetry ? false : signInClickTracked,
      attribution,
      returnTo,
      preferPopup,
      pendingRedirectDraft,
      onBeforeAuthRedirect,
      onAuthSuccess,
      routeCtx,
      isCurrent,
      showRedirectingOverlay: invokedFromEffect => {
        if (!isCurrent()) return;
        if (invokedFromEffect) {
          setRedirecting(true);
        } else {
          flushSync(() => setRedirecting(true));
        }
      },
      hideRedirectingOverlay: () => {
        if (isCurrent()) setRedirecting(false);
      },
      onComplete: () => {
        if (!isCurrent()) return;
        activePopupAbortRef.current = null;
        dismissFailureToast();
        setRedirecting(false);
        setFailed(false);
        (onCompleted ?? onClose)();
      },
      onDismiss: () => {
        if (!isCurrent()) return;
        cancelAndClose();
      },
      onFailure: messageKey => {
        if (!isCurrent()) return;
        activePopupAbortRef.current = null;
        setRedirecting(false);
        setFailed(true);
        failureToastIdRef.current = toast.showToast(
          t(messageKey),
          'error',
          undefined,
          {
            label: t('Try again'),
            key: `retry-signin-${seq}`,
            onClick: () => {
              if (!mountedRef.current || activeAttemptSeqRef.current !== seq) return;
              runDirectSignIn(false, true);
            },
          },
        );
      },
      fromEffect,
    });
    if (activeAttemptSeqRef.current === seq) {
      activePopupAbortRef.current = handle.controller;
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    const restore = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      clearAuthReturnExpectation();
      cancelAndClose();
    };
    window.addEventListener('pageshow', restore);
    return () => {
      mountedRef.current = false;
      activeAttemptSeqRef.current += 1;
      startedKeyRef.current = null;
      activePopupAbortRef.current?.abort();
      activePopupAbortRef.current = null;
      window.removeEventListener('pageshow', restore);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const emitDismissClickRef = useRef<(method: 'close_button' | 'escape_key') => void>(() => {});
  emitDismissClickRef.current = (method: 'close_button' | 'escape_key') => {
    trackV2ElementClicked(
      {
        page: routeCtx.page,
        ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
        area: 'entitlement_gate',
        element: 'dismiss',
        option_value: method,
        hook_id: normalizeHookId(hookId),
        entry_id: entryId,
        ...templateTrackingIds(attribution),
      },
      { studio: attribution?.studioId ?? routeCtx.studio },
    );
  };

  useEffect(() => {
    if (!redirecting && !failed) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      emitDismissClickRef.current('escape_key');
      cancelAndClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [redirecting, failed, onClose]);

  useLayoutEffect(() => {
    if (!open) {
      startedKeyRef.current = null;
      setRedirecting(false);
      setFailed(false);
      return;
    }
    const runKey = `${mode}:${hookId}:${entryId}`;
    if (startedKeyRef.current === runKey) return;
    startedKeyRef.current = runKey;

    if (mode !== 'guest') {
      delegateUpgradeToMonetizationGate(hookId, entryId, attribution);
      onClose();
      return () => {
        startedKeyRef.current = null;
      };
    }

    runDirectSignIn(true);
    return () => {
      // Reset the started guard on unmount cleanup so React <StrictMode> double-mount
      // cleanly re-initiates instead of deadlocking after aborting the first attempt.
      startedKeyRef.current = null;
      activeAttemptSeqRef.current += 1;
      activePopupAbortRef.current?.abort();
      activePopupAbortRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mode, hookId, entryId]);

  if (!open) return null;

  const handleDismissToast = (toastId: number) => {
    toast.dismissToast(toastId);
    if (toastId === failureToastIdRef.current) {
      failureToastIdRef.current = null;
      cancelAndClose();
    }
  };

  return (
    <>
      <StudioToastViewport toasts={toast.toasts} dismissToast={handleDismissToast} />
      {redirecting && (
        <DirectSignInOverlay
          onCancel={() => {
            emitDismissClickRef.current('close_button');
            cancelAndClose();
          }}
        />
      )}
    </>
  );
}
