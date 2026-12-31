import "../../design-system/loading.css";
import { Button } from "open-design-ui/button";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { StudioToastViewport } from "../../../studio/src/components/StudioToastViewport";
import { OpenDesignLoadingMark } from "../../../studio/src/components/ui/OpenDesignLoadingMark";
import { useToast } from "../../../studio/src/hooks/useToast";
import { trackGuestSignInDismiss, trackGuestSignInStart, type ManagedGuestSignIn, type ManagedGuestSignInStatus } from "./GuestSignInLayer";
import type { ActiveGuestPrompt } from "./host/account/guestPrompt";
import { useI18n } from "./host/i18n";

const failure = "Sign-in failed. Please try again or choose another sign-in method.";
const cancelledMessage = "Sign-in was cancelled.";

/**
 * Retired the full-screen EntitlementPromoView marketing modal:
 * - When mounted by `GuestSignInLayer`, renders the scoped redirecting overlay and retryable
 *   feedback toasts for an attempt already started synchronously in the click gesture.
 * - When mounted standalone (e.g. direct unit tests), initiates sign-in cleanly with React
 *   `<StrictMode>` recovery, bfcache `pageshow` close, and retryable `retry`/`failed` handling.
 */
export function GuestSignInModal({
  prompt,
  onClose,
  managed,
}: {
  prompt: ActiveGuestPrompt;
  onClose: () => void;
  managed?: ManagedGuestSignIn;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const [standaloneStatus, setStandaloneStatus] = useState<ManagedGuestSignInStatus>("pending");
  const mounted = useRef(true);
  const started = useRef(false);
  const attemptSeq = useRef(0);
  const attempt = useRef<AbortController | null>(null);
  const cancellation = useRef<(() => Promise<void>) | null>(null);
  const noticeToastId = useRef<number | null>(null);
  const lastManagedNoticeKey = useRef<string | null>(null);

  const dismissNoticeToast = () => {
    const id = noticeToastId.current;
    if (id !== null) {
      noticeToastId.current = null;
      toast.dismissToast(id);
    }
  };

  const dismissStandalone = () => {
    attemptSeq.current += 1;
    const controller = attempt.current;
    attempt.current = null;
    cancellation.current = null;
    controller?.abort();
    dismissNoticeToast();
    setStandaloneStatus("pending");
    prompt.cancel();
    onClose();
  };

  const cancelStandaloneRedirect = async (dismissMethod?: "close_button" | "escape_key") => {
    if (dismissMethod) trackGuestSignInDismiss(prompt, dismissMethod);
    attemptSeq.current += 1;
    const controller = attempt.current;
    attempt.current = null;
    controller?.abort();
    const waitCancel = cancellation.current;
    cancellation.current = null;
    await waitCancel?.();
    dismissNoticeToast();
    setStandaloneStatus("pending");
    prompt.cancel();
    onClose();
  };

  const showRetryableNotice = (status: "retry" | "failed", key: string, onRetry: () => void) => {
    dismissNoticeToast();
    const isFailed = status === "failed";
    noticeToastId.current = toast.showToast(
      t(isFailed ? failure : cancelledMessage),
      isFailed ? "error" : "info",
      undefined,
      {
        label: t("Try again"),
        key,
        onClick: onRetry,
      },
    );
  };

  const startStandalone = (fromEffect: boolean, isRetry = false) => {
    dismissNoticeToast();
    setStandaloneStatus("pending");
    trackGuestSignInStart(prompt, isRetry);
    attempt.current?.abort();
    const controller = new AbortController();
    attempt.current = controller;
    cancellation.current = null;
    const seq = ++attemptSeq.current;
    const current = () => mounted.current && attempt.current === controller && attemptSeq.current === seq && !controller.signal.aborted;
    let inSyncCall = true;
    void prompt.start({
      signal: controller.signal,
      redirecting: cancelled => {
        if (!current()) return;
        cancellation.current = cancelled;
        // Avoid calling `flushSync` while inside a React effect; use `flushSync` from user clicks & async callbacks.
        if (fromEffect && inSyncCall) {
          setStandaloneStatus("redirecting");
        } else {
          flushSync(() => setStandaloneStatus("redirecting"));
        }
      },
    }).catch(() => "failed" as const).then(outcome => {
      if (!current()) return;
      if (outcome === "redirect") return;
      attempt.current = null;
      cancellation.current = null;
      if (outcome === "success") {
        onClose();
        return;
      }
      const nextStatus = outcome === "failed" ? "failed" : "retry";
      setStandaloneStatus(nextStatus);
      showRetryableNotice(nextStatus, `game-signin-retry-${prompt.id}-${seq}`, () => {
        if (!mounted.current || attemptSeq.current !== seq) return;
        startStandalone(false, true);
      });
    });
    inSyncCall = false;
  };

  // Sync retryable/failure feedback when managed by GuestSignInLayer.
  useEffect(() => {
    if (!managed) return;
    if (managed.status === "retry" || managed.status === "failed") {
      const key = `${prompt.id}:${managed.attemptSeq}:${managed.status}`;
      if (lastManagedNoticeKey.current === key) return;
      lastManagedNoticeKey.current = key;
      showRetryableNotice(managed.status, `game-signin-retry-${key}`, () => managed.retry());
    } else {
      lastManagedNoticeKey.current = null;
      dismissNoticeToast();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [managed?.status, managed?.attemptSeq, prompt.id]);

  // Standalone lifecycle: bfcache pageshow close, Escape dismiss, and StrictMode-safe auto-start.
  useEffect(() => {
    if (managed) return;
    mounted.current = true;
    const win = typeof window !== "undefined" ? window : undefined;
    const restore = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      dismissStandalone();
    };
    win?.addEventListener("pageshow", restore);
    if (!started.current) {
      started.current = true;
      startStandalone(true);
    }
    return () => {
      mounted.current = false;
      started.current = false;
      attemptSeq.current += 1;
      attempt.current?.abort();
      attempt.current = null;
      win?.removeEventListener("pageshow", restore);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [managed]);

  useEffect(() => {
    if (managed || standaloneStatus === "pending") return;
    const win = typeof window !== "undefined" ? window : undefined;
    if (!win) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      if (standaloneStatus === "redirecting") {
        void cancelStandaloneRedirect("escape_key");
      } else {
        trackGuestSignInDismiss(prompt, "escape_key");
        dismissStandalone();
      }
    };
    win.addEventListener("keydown", onKeyDown);
    return () => win.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [managed, standaloneStatus]);

  const status = managed ? managed.status : standaloneStatus;

  const handleDismissToast = (toastId: number) => {
    toast.dismissToast(toastId);
    if (toastId === noticeToastId.current) {
      noticeToastId.current = null;
      if (managed) managed.dismiss();
      else dismissStandalone();
    }
  };

  return (
    <>
      <StudioToastViewport toasts={toast.toasts} dismissToast={handleDismissToast} />
      {status === "redirecting" && (
        <div className="motion-loading" data-full-page data-fixed role="status" aria-live="polite">
          <OpenDesignLoadingMark height={32} className="motion-loading-mark" />
          <span className="motion-loading-label">{t("Connecting…")}</span>
          <Button
            variant="plain"
            type="button"
            className="om-button"
            onClick={() => void (managed ? managed.cancelRedirect() : cancelStandaloneRedirect("close_button"))}
          >
            {t("Cancel")}
          </Button>
        </div>
      )}
    </>
  );
}
