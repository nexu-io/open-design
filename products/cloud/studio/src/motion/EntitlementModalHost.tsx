import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { useToast } from '../hooks/useToast';
import { useI18n } from '../i18n/I18n';
import { resolveNavTrackingPage, resolveV2PageArrival } from '../router/routeRegistry';
import { useV2RouteContext } from '../router/V2RouteContext';
import { isEmbeddedAuthEnabled } from '../utils/cloudRuntime';
import { hostedPopupApi } from '../utils/hostedPopup';
import { isDesktopApp } from '../utils/platformHost';
import { cancelAuthPendingIntent, currentReturnToPath } from './authRecoveryStore';
import { newCampaignEntryId } from './campaignAttribution';
import {
  delegateUpgradeToMonetizationGate,
  DirectSignInOverlay,
  startDirectGuestSignIn,
} from './directEntitlementHandoff';
import { templateTrackingIds } from './entitlementAttribution';
import {
  consumeExternalCheckoutPending,
  entitlementAttributionFields,
  setEntitlementModalOpenSignal,
  subscribeEntitlementModal,
  type EntitlementModalRequest,
} from './entitlementModalBus';
import { gatewayRequest } from './gatewayClient';
import { cancelActiveAuthPopup } from './popupAuth';
import { getV2ActivePageContext, trackV2ElementClicked, trackV2ElementViewedWithEntryId } from './trackingV2';
import { notifyProvidersChanged } from './useProviderDirectory';
import { readWorkspacePage } from './workspacePageRouting';
import { normalizeHookId } from '../../../tracking/v2/contract.ts';

type EntitlementPromoModalComponent = typeof import('./EntitlementPromoModal').EntitlementPromoModal;

let loadedEntitlementPromoModal: EntitlementPromoModalComponent | null = null;
let entitlementPromoModalPromise: Promise<EntitlementPromoModalComponent> | null = null;

function loadEntitlementPromoModal(): Promise<EntitlementPromoModalComponent> {
  if (loadedEntitlementPromoModal) return Promise.resolve(loadedEntitlementPromoModal);
  entitlementPromoModalPromise ??= import('./EntitlementPromoModal')
    .then(mod => {
      loadedEntitlementPromoModal = mod.EntitlementPromoModal;
      return mod.EntitlementPromoModal;
    })
    .catch(error => {
      entitlementPromoModalPromise = null;
      throw error;
    });
  return entitlementPromoModalPromise;
}

/** Warms the lazy entitlement modal chunk & stylesheet off the critical path so embedded login opens immediately. */
export function preloadEntitlementPromoModal(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (connection?.saveData) return Promise.resolve();
  return loadEntitlementPromoModal().then(() => undefined, () => undefined);
}

interface ActiveEmbeddedRequest {
  readonly kind: 'embedded';
  readonly id: number;
  readonly request: EntitlementModalRequest & { entryId: string };
}

interface ActiveDirectRequest {
  readonly kind: 'direct';
  readonly id: number;
  readonly request: EntitlementModalRequest & { entryId: string };
  readonly redirecting: boolean;
  readonly failed: boolean;
}

type ActiveHostRequest = ActiveEmbeddedRequest | ActiveDirectRequest;

function emitHostExposure(
  request: EntitlementModalRequest & { entryId: string },
  callerEntryId: string | undefined,
): string {
  if (typeof window === 'undefined' || request.mode !== 'guest') return request.entryId;
  // Section 7.1 Rule 3: outer modal host owns the single `element_viewed` exposure;
  // inner `EntitlementPromoModal` / direct handoff MUST NOT emit duplicate exposure events.
  const activeCtx = getV2ActivePageContext();
  const fallbackArrival = activeCtx
    ? null
    : (() => {
        const route = readWorkspacePage(location.search, location.hash, location.pathname);
        return resolveV2PageArrival(route, {
          templatesPage: route.templates,
          standaloneMcp: route.settings === 'mcp' && !route.mcpInSettings,
          pathname: location.pathname,
        });
      })();
  const resolvedPage = activeCtx?.page ?? fallbackArrival?.page ?? 'explore';
  const resolvedScene = activeCtx?.scene ?? fallbackArrival?.scene;
  const viewKey = callerEntryId
    ? `entitlement_promo_modal:${callerEntryId}`
    : `entitlement_promo_modal:${request.mode}:${request.hookId}`;
  const result = trackV2ElementViewedWithEntryId(
    {
      page: resolvedPage,
      ...(resolvedScene ? { scene: resolvedScene } : {}),
      area: 'entitlement_gate',
      element: 'gate',
      hook_id: normalizeHookId(request.hookId),
      entry_id: request.entryId,
      ...templateTrackingIds(request.attribution),
    },
    {
      studio: request.attribution?.studioId ?? activeCtx?.studio ?? fallbackArrival?.studio,
      workType: request.attribution?.workType ?? (request.attribution?.modality === 'video' ? 'motion' : undefined),
      viewKey,
    },
  );
  if (result.status === 'duplicate' && result.entryId && result.entryId !== request.entryId) {
    return result.entryId;
  }
  return request.entryId;
}

/**
 * Lightweight global host mounted in WorkspaceFrame:
 * 1. Runs direct guest sign-in synchronously inside the originating click gesture (preserving user gesture for popups
 *    and flushing `.motion-loading` synchronously before redirects), while keeping EmbeddedLoginModal lazily loaded.
 * 2. Routes upgrade / balance / resolution requests directly to MonetizationGateModal with full attribution.
 * 3. Refreshes account billing & provider directory whenever the user returns to the window
 *    after clicking an external Pricing / Upgrade / Black Friday link.
 */
export function EntitlementModalHost() {
  const { t } = useI18n();
  const routeCtx = useV2RouteContext({ page: 'studio' });
  const toast = useToast();
  const [active, setActive] = useState<ActiveHostRequest | null>(null);
  const [loadedModal, setLoadedModal] = useState<EntitlementPromoModalComponent | null>(() => loadedEntitlementPromoModal);

  const mountedRef = useRef(true);
  const nextIdRef = useRef(0);
  const activeRef = useRef<ActiveHostRequest | null>(null);
  activeRef.current = active;
  const activeDirectIdRef = useRef<number | null>(null);
  const activeDirectSeqRef = useRef(0);
  const activeDirectAbortRef = useRef<AbortController | null>(null);
  const failureToastIdRef = useRef<number | null>(null);
  const routeCtxRef = useRef(routeCtx);
  routeCtxRef.current = routeCtx;
  const tRef = useRef(t);
  tRef.current = t;
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const runDirectAttemptRef = useRef<(id: number, request: EntitlementModalRequest & { entryId: string }) => void>(() => {});

  const dismissFailureToast = () => {
    const id = failureToastIdRef.current;
    if (id !== null) {
      failureToastIdRef.current = null;
      toastRef.current.dismissToast(id);
    }
  };

  const clearDirectRefs = (id: number) => {
    if (activeDirectIdRef.current === id) {
      activeDirectIdRef.current = null;
      activeDirectSeqRef.current += 1;
      activeDirectAbortRef.current?.abort();
      activeDirectAbortRef.current = null;
    }
  };

  const closeDirect = (id: number, cancelled: boolean, dismissMethod?: 'close_button' | 'escape_key') => {
    const current = activeRef.current;
    clearDirectRefs(id);
    dismissFailureToast();
    if (cancelled && current?.kind === 'direct' && current.id === id) {
      if (dismissMethod) {
        const ctx = routeCtxRef.current;
        trackV2ElementClicked(
          {
            page: ctx.page,
            ...(ctx.scene ? { scene: ctx.scene } : {}),
            area: 'entitlement_gate',
            element: 'dismiss',
            option_value: dismissMethod,
            hook_id: normalizeHookId(current.request.hookId),
            entry_id: current.request.entryId,
            ...templateTrackingIds(current.request.attribution),
          },
          { studio: current.request.attribution?.studioId ?? ctx.studio },
        );
      }
      cancelAuthPendingIntent();
      current.request.onAuthCancel?.();
    }
    if (current?.id === id) {
      activeRef.current = null;
      setEntitlementModalOpenSignal(false);
    }
    setActive(prev => (prev?.id === id ? null : prev));
  };

  const runDirectAttempt = (id: number, request: EntitlementModalRequest & { entryId: string }, isRetry = false) => {
    dismissFailureToast();
    activeDirectAbortRef.current?.abort();
    activeDirectIdRef.current = id;
    const attemptSeq = ++activeDirectSeqRef.current;

    const isPopupAttempt = Boolean(request.preferPopup && !isDesktopApp());
    if (isPopupAttempt) {
      const initialState: ActiveDirectRequest = {
        kind: 'direct',
        id,
        request,
        redirecting: false,
        failed: false,
      };
      activeRef.current = initialState;
      setEntitlementModalOpenSignal(true);
      setActive(initialState);
    }

    const isCurrent = () => mountedRef.current && activeDirectIdRef.current === id && activeDirectSeqRef.current === attemptSeq;

    const handle = startDirectGuestSignIn({
      hookId: request.hookId,
      entryId: request.entryId,
      signInClickTracked: isRetry ? false : request.signInClickTracked,
      attribution: request.attribution,
      returnTo: request.returnTo,
      preferPopup: request.preferPopup,
      pendingRedirectDraft: request.pendingRedirectDraft,
      onBeforeAuthRedirect: request.onBeforeAuthRedirect,
      onAuthSuccess: request.onAuthSuccess,
      routeCtx: routeCtxRef.current,
      isCurrent,
      showRedirectingOverlay: () => {
        if (!isCurrent()) return;
        const nextState: ActiveDirectRequest = {
          kind: 'direct',
          id,
          request,
          redirecting: true,
          failed: false,
        };
        activeRef.current = nextState;
        setEntitlementModalOpenSignal(true);
        flushSync(() => setActive(nextState));
      },
      hideRedirectingOverlay: () => {
        if (!isCurrent()) return;
        setActive(prev => (prev?.kind === 'direct' && prev.id === id ? { ...prev, redirecting: false } : prev));
      },
      onComplete: () => {
        if (!isCurrent()) return;
        closeDirect(id, false);
      },
      onDismiss: () => {
        if (!isCurrent()) return;
        closeDirect(id, true);
      },
      onFailure: messageKey => {
        if (!isCurrent()) return;
        activeDirectAbortRef.current = null;
        const failedState: ActiveDirectRequest = {
          kind: 'direct',
          id,
          request,
          redirecting: false,
          failed: true,
        };
        activeRef.current = failedState;
        setEntitlementModalOpenSignal(true);
        setActive(failedState);
        failureToastIdRef.current = toastRef.current.showToast(
          tRef.current(messageKey),
          'error',
          undefined,
          {
            label: tRef.current('Try again'),
            key: `retry-signin-${id}-${attemptSeq}`,
            onClick: () => {
              if (!isCurrent()) return;
              runDirectAttempt(id, request, true);
            },
          },
        );
      },
    });
    if (isCurrent()) {
      activeDirectAbortRef.current = handle.controller;
    }
  };
  runDirectAttemptRef.current = runDirectAttempt;

  useEffect(() => {
    mountedRef.current = true;
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      const current = activeRef.current;
      if (current?.kind === 'direct') {
        closeDirect(current.id, true);
      }
    };
    window.addEventListener('pageshow', onPageShow);
    return () => {
      mountedRef.current = false;
      activeDirectIdRef.current = null;
      activeDirectAbortRef.current?.abort();
      activeDirectAbortRef.current = null;
      window.removeEventListener('pageshow', onPageShow);
    };
  }, []);

  useEffect(() => {
    return subscribeEntitlementModal(next => {
      // A pending navigation can change the studio before the guest confirms sign-in.
      const returnTo = next.returnTo ?? (next.mode === 'guest' ? currentReturnToPath() : undefined);
      const prev = activeRef.current;
      if (prev) {
        if (prev.kind === 'direct') {
          clearDirectRefs(prev.id);
          dismissFailureToast();
        }
        cancelActiveAuthPopup();
        if (prev.request.mode === 'guest') {
          prev.request.onAuthCancel?.();
        }
      }

      const id = ++nextIdRef.current;
      const callerEntryId = next.entryId;
      const initialEntryId = callerEntryId ?? newCampaignEntryId();
      const provisionalRequest = { ...next, returnTo, entryId: initialEntryId };
      const effectiveEntryId = emitHostExposure(provisionalRequest, callerEntryId);
      const resolvedRequest = { ...provisionalRequest, entryId: effectiveEntryId };

      if (resolvedRequest.mode !== 'guest') {
        activeRef.current = null;
        setEntitlementModalOpenSignal(false);
        setActive(null);
        delegateUpgradeToMonetizationGate(resolvedRequest.hookId, resolvedRequest.entryId, resolvedRequest.attribution);
        return;
      }

      if ((hostedPopupApi || isEmbeddedAuthEnabled()) && !isDesktopApp()) {
        const embeddedState: ActiveEmbeddedRequest = { kind: 'embedded', id, request: resolvedRequest };
        activeRef.current = embeddedState;
        setEntitlementModalOpenSignal(true);
        setActive(embeddedState);
        return;
      }

      // Direct guest sign-in: execute synchronously inside this click gesture.
      runDirectAttemptRef.current(id, resolvedRequest);
    });
  }, []);

  const hasActive = Boolean(active);
  useEffect(() => {
    setEntitlementModalOpenSignal(hasActive);
    return () => setEntitlementModalOpenSignal(false);
  }, [hasActive]);

  useEffect(() => {
    if (active?.kind !== 'direct' || (!active.redirecting && !active.failed)) return;
    const activeId = active.id;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      closeDirect(activeId, true, 'escape_key');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active]);

  // Resolve the embedded modal chunk without <Suspense> so preloaded opens commit synchronously.
  const Modal = loadedEntitlementPromoModal ?? loadedModal;
  useEffect(() => {
    if (active?.kind !== 'embedded' || Modal) return;
    const activeId = active.id;
    const activeRequest = active.request;
    let cancelled = false;
    void loadEntitlementPromoModal()
      .then(component => {
        if (!cancelled) setLoadedModal(() => component);
      })
      .catch(() => {
        if (!cancelled) {
          cancelAuthPendingIntent();
          activeRequest.onAuthCancel?.();
          setActive(current => (current?.id === activeId ? null : current));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [active, Modal]);

  // Warm the embedded modal chunk during browser idle only when embedded auth is enabled.
  useEffect(() => {
    if (typeof window === 'undefined' || !(hostedPopupApi || isEmbeddedAuthEnabled()) || isDesktopApp()) return;
    let idleId: number | null = null;
    let timerId: number | null = null;
    const scheduleWarmup = () => {
      const win = window as Window & {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
        cancelIdleCallback?: (id: number) => void;
      };
      if (typeof win.requestIdleCallback === 'function') {
        idleId = win.requestIdleCallback(() => {
          idleId = null;
          preloadEntitlementPromoModal();
        }, { timeout: 2500 });
      } else {
        timerId = window.setTimeout(() => {
          timerId = null;
          preloadEntitlementPromoModal();
        }, 1200);
      }
    };
    if (document.readyState === 'complete') {
      scheduleWarmup();
      return () => {
        const win = window as Window & { cancelIdleCallback?: (id: number) => void };
        if (idleId !== null) win.cancelIdleCallback?.(idleId);
        if (timerId !== null) window.clearTimeout(timerId);
      };
    }
    window.addEventListener('load', scheduleWarmup, { once: true });
    return () => {
      window.removeEventListener('load', scheduleWarmup);
      const win = window as Window & { cancelIdleCallback?: (id: number) => void };
      if (idleId !== null) win.cancelIdleCallback?.(idleId);
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, []);

  useEffect(() => {
    const onReturn = () => {
      if (document.visibilityState !== 'visible') return;
      const pending = consumeExternalCheckoutPending();
      if (!pending) return;
      void (async () => {
        const reportRefresh = (outcome: 'success' | 'failure', planAfter?: string) => {
          if (typeof window === 'undefined') return;
          const attr = entitlementAttributionFields(pending.attribution);
          const route = readWorkspacePage(location.search, location.hash, location.pathname);
          const pageName = resolveNavTrackingPage(route, { templatesPage: route.templates, standaloneMcp: route.settings === 'mcp' && !route.mcpInSettings });
          void import('./tracking').then(({ trackMotion }) => trackMotion('entitlement_refresh_result', {
            page_name: pageName,
            plan_changed: Boolean(attr.user_plan && planAfter && attr.user_plan !== planAfter),
            outcome,
            ...(pending.hookId ? { hook_id: pending.hookId } : {}),
            ...(pending.entryId ? { entry_id: pending.entryId } : {}),
            ...(attr.studio_id ? { studio_id: attr.studio_id } : {}),
            ...(attr.modality ? { modality: attr.modality } : {}),
          }));
        };
        try {
          const summary = await gatewayRequest<{
            plan?: string | null;
            billingUnavailable?: boolean;
            billing?: { plan?: string | null; unavailable?: boolean } | null;
          }>('account/summary?refresh=true');
          notifyProvidersChanged();
          window.dispatchEvent(new Event('motion:account-changed'));
          const unavailable = Boolean(summary?.billing?.unavailable || summary?.billingUnavailable);
          const rawPlan = summary?.plan ?? summary?.billing?.plan;
          const normalized = typeof rawPlan === 'string' && rawPlan.trim()
            ? rawPlan.trim().toLowerCase().replace(/\s+/g, '_')
            : undefined;
          const isPlaceholder = !normalized || normalized === 'cloud' || normalized === 'unknown';
          if (unavailable || isPlaceholder) {
            reportRefresh('failure');
          } else {
            reportRefresh('success', normalized);
          }
        } catch {
          reportRefresh('failure');
        }
      })();
    };
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, []);

  const handleDismissToast = (toastId: number) => {
    toast.dismissToast(toastId);
    if (toastId === failureToastIdRef.current) {
      failureToastIdRef.current = null;
      const current = activeRef.current;
      if (current?.kind === 'direct' && current.failed) {
        closeDirect(current.id, true);
      }
    }
  };

  const embeddedOverlay = active?.kind === 'embedded' && Modal ? (
    <Modal
      key={active.id}
      open
      mode={active.request.mode}
      hookId={active.request.hookId}
      entryId={active.request.entryId}
      signInClickTracked={active.request.signInClickTracked}
      attribution={active.request.attribution}
      returnTo={active.request.returnTo}
      preferPopup={active.request.preferPopup}
      draftPreserved={active.request.draftPreserved}
      pendingRedirectDraft={active.request.pendingRedirectDraft}
      resumeNotice={active.request.resumeNotice}
      canRedirect={active.request.canRedirect}
      onBeforeAuthRedirect={active.request.onBeforeAuthRedirect}
      onAuthSuccess={active.request.onAuthSuccess}
      onOfferContinue={active.request.onOfferContinue}
      onCompleted={() => setActive(current => (current?.id === active.id ? null : current))}
      onClose={() => {
        // Dismissing the guest sign-in prompt cancels the login intent saved by the click.
        if (active.request.mode === 'guest') {
          cancelAuthPendingIntent();
          active.request.onAuthCancel?.();
        }
        setActive(current => (current?.id === active.id ? null : current));
      }}
    />
  ) : null;

  return (
    <>
      <StudioToastViewport toasts={toast.toasts} dismissToast={handleDismissToast} />
      {embeddedOverlay}
      {active?.kind === 'direct' && active.redirecting && (
        <DirectSignInOverlay onCancel={() => closeDirect(active.id, true, 'close_button')} />
      )}
    </>
  );
}
