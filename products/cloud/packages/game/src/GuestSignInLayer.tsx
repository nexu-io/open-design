import { Button } from "open-design-ui/button";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { OpenDesignLoadingMark } from "../../../studio/src/components/ui/OpenDesignLoadingMark";
import { normalizeHookId } from "../../../tracking/v2/contract.ts";
import { closeGuestPrompt, readGuestPrompt, subscribeGuestPrompt, type ActiveGuestPrompt } from "./host/account/guestPrompt";
import { useGameHost } from "./host/context";
import { useI18n } from "./host/i18n";
import { send } from "./host/tracking/reporting";
import { getV2ActivePageContext, trackV2ElementClicked, trackV2ElementViewed } from "./host/tracking/trackingV2";

type Modal = typeof import("./GuestSignInModal").GuestSignInModal;

export type ManagedGuestSignInStatus = "pending" | "redirecting" | "retry" | "failed";

export interface ManagedGuestSignIn {
  readonly status: ManagedGuestSignInStatus;
  readonly attemptSeq: number;
  readonly retry: () => void;
  readonly cancelRedirect: () => Promise<void>;
  readonly dismiss: () => void;
}

let loadedModal: Modal | null = null;
let loadingModal: Promise<Modal> | null = null;

function loadGuestSignInModal(): Promise<Modal> {
  if (loadedModal) return Promise.resolve(loadedModal);
  loadingModal ??= import("./GuestSignInModal")
    .then(module => {
      loadedModal = module.GuestSignInModal;
      return module.GuestSignInModal;
    })
    .catch(error => {
      loadingModal = null;
      throw error;
    });
  return loadingModal;
}

export function preloadGuestSignInModal(): Promise<void> {
  return loadGuestSignInModal().then(
    () => undefined,
    () => {
      // fail-open: idle preload is best-effort; on-demand import retries on click.
      return undefined;
    },
  );
}

export function trackGuestSignInStart(prompt: ActiveGuestPrompt, isRetry = false): void {
  const { hookId, entryId, attribution } = prompt;
  const fields = {
    ...(attribution?.gateReason && { gate_reason: attribution.gateReason }),
    ...(attribution?.modality && { modality: attribution.modality }),
  };
  const page = getV2ActivePageContext();
  const v2 = {
    page: page?.page ?? "studio",
    ...(page?.scene ? { scene: page.scene } : {}),
    area: "entitlement_gate",
    hook_id: normalizeHookId(hookId),
    entry_id: entryId,
  } as const;
  const studio = { studio: attribution?.studioId ?? "game" };
  send("ui_click", { page_name: "studio", area: "entitlement_modal", element: "sign_in", hook_id: hookId, entry_id: entryId, ...fields });
  if (isRetry || !prompt.signInClickTracked) {
    trackV2ElementClicked({ ...v2, element: "sign_in" }, studio);
  }
}

export function trackGuestSignInDismiss(prompt: ActiveGuestPrompt, method: "close_button" | "escape_key"): void {
  const page = getV2ActivePageContext();
  trackV2ElementClicked(
    {
      page: page?.page ?? "studio",
      ...(page?.scene ? { scene: page.scene } : {}),
      area: "entitlement_gate",
      element: "dismiss",
      option_value: method,
      hook_id: normalizeHookId(prompt.hookId),
      entry_id: prompt.entryId,
    },
    { studio: prompt.attribution?.studioId ?? "game" },
  );
}

interface ActiveAttemptState {
  readonly prompt: ActiveGuestPrompt;
  readonly status: ManagedGuestSignInStatus;
  readonly attemptSeq: number;
}

// Mounting this layer enables direct guest sign-in synchronously inside the originating
// click gesture while keeping GuestSignInModal's scoped CSS & toast viewport off the cold bundle.
export function GuestSignInLayer() {
  const host = useGameHost();
  const { t } = useI18n();
  const [Modal, setModal] = useState<Modal | null>(() => loadedModal);
  const [active, setActive] = useState<ActiveAttemptState | null>(null);

  const mountedRef = useRef(true);
  const activeRef = useRef<ActiveAttemptState | null>(null);
  activeRef.current = active;
  const viewedPromptIdRef = useRef<number | null>(null);
  const attemptSeqRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const cancellationRef = useRef<(() => Promise<void>) | null>(null);

  const ensureModalLoaded = (prompt: ActiveGuestPrompt) => {
    if (loadedModal) return;
    void loadGuestSignInModal().then(component => {
      if (mountedRef.current) setModal(() => component);
    }, () => {
      // fail-open: keep any in-flight redirect or close cleanly if the chunk is unreachable.
      if (!mountedRef.current || activeRef.current?.prompt.id !== prompt.id) return;
      if (activeRef.current.status !== "redirecting") {
        prompt.cancel();
        closeGuestPrompt(host, prompt.id);
      }
    });
  };

  const dismissPrompt = (prompt: ActiveGuestPrompt) => {
    attemptSeqRef.current += 1;
    const controller = controllerRef.current;
    controllerRef.current = null;
    cancellationRef.current = null;
    controller?.abort();
    prompt.cancel();
    closeGuestPrompt(host, prompt.id);
    if (mountedRef.current && activeRef.current?.prompt.id === prompt.id) {
      activeRef.current = null;
      setActive(null);
    }
  };

  const cancelRedirect = async (prompt: ActiveGuestPrompt, dismissMethod?: "close_button" | "escape_key") => {
    if (dismissMethod) trackGuestSignInDismiss(prompt, dismissMethod);
    attemptSeqRef.current += 1;
    const controller = controllerRef.current;
    controllerRef.current = null;
    controller?.abort();
    const waitCancel = cancellationRef.current;
    cancellationRef.current = null;
    await waitCancel?.();
    prompt.cancel();
    closeGuestPrompt(host, prompt.id);
    if (mountedRef.current && activeRef.current?.prompt.id === prompt.id) {
      activeRef.current = null;
      setActive(null);
    }
  };

  const startPromptAttempt = (prompt: ActiveGuestPrompt, fromEffect: boolean, isRetry = false) => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    cancellationRef.current = null;
    const seq = ++attemptSeqRef.current;
    const isCurrent = () =>
      mountedRef.current
      && controllerRef.current === controller
      && attemptSeqRef.current === seq
      && !controller.signal.aborted;

    if (viewedPromptIdRef.current !== prompt.id) {
      viewedPromptIdRef.current = prompt.id;
      const page = getV2ActivePageContext();
      trackV2ElementViewed(
        {
          page: page?.page ?? "studio",
          ...(page?.scene ? { scene: page.scene } : {}),
          area: "entitlement_gate",
          element: "gate",
          hook_id: normalizeHookId(prompt.hookId),
          entry_id: prompt.entryId,
        },
        {
          studio: prompt.attribution?.studioId ?? "game",
          viewKey: `entitlement_promo_modal:${prompt.entryId}`,
        },
      );
    }

    trackGuestSignInStart(prompt, isRetry);

    const pendingState: ActiveAttemptState = { prompt, status: "pending", attemptSeq: seq };
    activeRef.current = pendingState;
    setActive(pendingState);
    ensureModalLoaded(prompt);

    // Run synchronously inside the originating user click gesture so popup windows are not blocked
    // and `redirecting` can flush `.motion-loading` before navigation starts.
    // Avoid calling `flushSync` while synchronously inside a React effect; use `flushSync` from user clicks & async callbacks.
    let inSyncCall = true;
    void prompt.start({
      signal: controller.signal,
      redirecting: cancelled => {
        if (!isCurrent()) return;
        cancellationRef.current = cancelled;
        const nextState: ActiveAttemptState = { prompt, status: "redirecting", attemptSeq: seq };
        activeRef.current = nextState;
        if (fromEffect && inSyncCall) {
          setActive(nextState);
        } else {
          flushSync(() => setActive(nextState));
        }
      },
    }).catch(() => "failed" as const).then(outcome => {
      if (!isCurrent()) return;
      if (outcome === "redirect") return;
      controllerRef.current = null;
      cancellationRef.current = null;
      if (outcome === "success") {
        activeRef.current = null;
        setActive(null);
        closeGuestPrompt(host, prompt.id);
        return;
      }
      // Honor GuestSignInOutcome contract: both `retry` and `failed` keep the prompt open & retryable;
      // neither cancels `prompt` until the user explicitly dismisses or replaces it.
      const nextState: ActiveAttemptState = {
        prompt,
        status: outcome === "failed" ? "failed" : "retry",
        attemptSeq: seq,
      };
      activeRef.current = nextState;
      setActive(nextState);
    });
    inSyncCall = false;
  };

  useEffect(() => {
    mountedRef.current = true;

    const syncPrompt = (fromEffect: boolean) => {
      const prompt = readGuestPrompt(host);
      if (!prompt) {
        if (activeRef.current) {
          attemptSeqRef.current += 1;
          controllerRef.current?.abort();
          controllerRef.current = null;
          cancellationRef.current = null;
          activeRef.current = null;
          setActive(null);
        }
        return;
      }
      if (activeRef.current?.prompt.id === prompt.id) return;
      startPromptAttempt(prompt, fromEffect);
    };

    const unsubscribe = subscribeGuestPrompt(host, () => syncPrompt(false));
    syncPrompt(true);

    const win = host.root.ownerDocument.defaultView ?? (typeof window !== "undefined" ? window : undefined);
    const restore = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      const current = activeRef.current;
      if (current) dismissPrompt(current.prompt);
    };
    win?.addEventListener("pageshow", restore);

    // Warm the lazy modal chunk after cold startup so later sign-in clicks render immediately.
    const warmupTimer = loadedModal ? null : setTimeout(() => {
      void preloadGuestSignInModal().then(() => {
        if (mountedRef.current && loadedModal) setModal(() => loadedModal);
      });
    }, 1500);

    return () => {
      mountedRef.current = false;
      attemptSeqRef.current += 1;
      controllerRef.current?.abort();
      controllerRef.current = null;
      cancellationRef.current = null;
      activeRef.current = null;
      unsubscribe();
      win?.removeEventListener("pageshow", restore);
      if (warmupTimer !== null) clearTimeout(warmupTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [host]);

  useEffect(() => {
    if (!active || active.status === "pending") return;
    const currentPrompt = active.prompt;
    const isRedirecting = active.status === "redirecting";
    const win = host.root.ownerDocument.defaultView ?? (typeof window !== "undefined" ? window : undefined);
    if (!win) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      if (isRedirecting) {
        void cancelRedirect(currentPrompt, "escape_key");
      } else {
        trackGuestSignInDismiss(currentPrompt, "escape_key");
        dismissPrompt(currentPrompt);
      }
    };
    win.addEventListener("keydown", onKeyDown);
    return () => win.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  if (!active) return null;

  const ResolvedModal = loadedModal ?? Modal;
  const managed: ManagedGuestSignIn = {
    status: active.status,
    attemptSeq: active.attemptSeq,
    retry: () => startPromptAttempt(active.prompt, false, true),
    cancelRedirect: () => cancelRedirect(active.prompt, "close_button"),
    dismiss: () => dismissPrompt(active.prompt),
  };

  if (ResolvedModal) {
    return (
      <ResolvedModal
        key={active.prompt.id}
        prompt={active.prompt}
        managed={managed}
        onClose={() => closeGuestPrompt(host, active.prompt.id)}
      />
    );
  }

  if (active.status === "redirecting") {
    return (
      <div className="motion-loading" data-full-page data-fixed role="status" aria-live="polite">
        <OpenDesignLoadingMark height={32} className="motion-loading-mark" />
        <span className="motion-loading-label">{t("Connecting…")}</span>
        <Button variant="plain" type="button" className="om-button" onClick={() => void cancelRedirect(active.prompt, "close_button")}>
          {t("Cancel")}
        </Button>
      </div>
    );
  }

  return null;
}
