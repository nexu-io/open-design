import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { useI18n } from "../i18n/I18n";
import { useArtifactViewActive } from "../motion/ArtifactViewState";
import {
  EDITOR_ASSET_AUTO_RELEASE_MS,
  EDITOR_ASSET_ESCAPE_HATCH_MS,
  UnifiedEditorOpeningCover,
  useEditorOpeningGate,
} from "../motion/editorOpeningGate";
import { usePlayerStore } from "../player/store/playerStore";
import {
  hasRetryFailedAssetsHandler,
  retryFailedPreviewAssets,
} from "../player/store/readinessSlice";
import { thumbnailScheduler } from "../player/lib/thumbnailScheduler";
import type { PreviewAssetFailure } from "../player/lib/previewAssetReadiness";
import type { AppToast } from "../utils/studioHelpers";

export { EDITOR_ASSET_AUTO_RELEASE_MS, EDITOR_ASSET_ESCAPE_HATCH_MS };

export interface EditorAssetLoadingOverlayProps {
  visible: boolean;
  onSkip: () => void;
  escapeDelayMs?: number;
  autoReleaseMs?: number;
}

/**
 * Seamless solid full-cover opening gate shared with `MotionApp`'s shell loading
 * boundary. When mounted inside `EditorOpeningGateHost`, delegates state to the
 * single host cover so shell resolution -> Suspense -> editor readiness stay on
 * one unbroken DOM node without resetting copy or animation; renders directly
 * when mounted standalone.
 */
export function EditorAssetLoadingOverlay({
  visible,
  onSkip,
  escapeDelayMs = EDITOR_ASSET_ESCAPE_HATCH_MS,
  autoReleaseMs = EDITOR_ASSET_AUTO_RELEASE_MS,
}: EditorAssetLoadingOverlayProps) {
  const openingGate = useEditorOpeningGate();
  const ownerRef = useRef<symbol | null>(null);
  if (!ownerRef.current) ownerRef.current = Symbol("editor-opening-gate");
  const onSkipRef = useRef(onSkip);
  onSkipRef.current = onSkip;
  const stableSkip = useCallback(() => onSkipRef.current(), []);

  useLayoutEffect(() => {
    if (!openingGate) return;
    openingGate.setDelegation({
      owner: ownerRef.current!,
      visible,
      onSkip: stableSkip,
      escapeDelayMs,
      autoReleaseMs,
    });
  }, [autoReleaseMs, escapeDelayMs, openingGate, stableSkip, visible]);

  useLayoutEffect(() => {
    if (!openingGate) return;
    const owner = ownerRef.current!;
    return () => {
      openingGate.clearDelegation(owner);
    };
  }, [openingGate]);

  if (openingGate) return null;

  return (
    <UnifiedEditorOpeningCover
      visible={visible}
      onSkip={onSkip}
      escapeDelayMs={escapeDelayMs}
      autoReleaseMs={autoReleaseMs}
      fadeOnExit
    />
  );
}

type ShowToastFn = (
  message: string,
  tone?: AppToast["tone"],
  presentation?: AppToast["presentation"],
  action?: AppToast["action"],
) => number;

export function formatAssetFailureMessage(
  failed: readonly PreviewAssetFailure[],
  t: (message: string, values?: Record<string, string | number>) => string,
): string {
  if (failed.length === 1) {
    return t("{count} asset failed to load ({name})", { count: 1, name: failed[0].label });
  }
  return t("{count} assets failed to load", { count: failed.length });
}

function hasNonDomRetryableFailure(failed: readonly PreviewAssetFailure[]): boolean {
  return failed.some((item) => item.kind === "font" || item.kind === "lottie");
}

let activeRetryRunner: (() => Promise<void>) | null = null;

/**
 * Trigger the active editor's asset retry flow (used by both the failure toast and
 * the persistent PlayerControls retry pill). Falls back to calling the registered
 * preview retry handler directly when invoked outside a mounted StudioApp (e.g. unit tests).
 */
export async function triggerEditorAssetRetry(): Promise<void> {
  if (activeRetryRunner) {
    await activeRetryRunner();
    return;
  }
  const store = usePlayerStore.getState();
  if (store.assetReadinessRetrying) return;
  store.setAssetReadinessRetrying(true);
  try {
    await retryFailedPreviewAssets();
    if (store.timelineProjectId) {
      thumbnailScheduler.retryFailed(store.timelineProjectId);
    }
  } finally {
    usePlayerStore.getState().setAssetReadinessRetrying(false);
  }
}

/** Keep the project cover until its file tree arrives and report media failures independently. */
export function useEditorAssetReadiness({
  projectId,
  fileTreeLoaded,
  unreachableProject,
  compositionMissing,
  agentUpdating = false,
  toasts,
  showToast,
  dismissToast,
  onReloadPreview,
}: {
  projectId: string | null;
  fileTreeLoaded: boolean;
  unreachableProject: boolean;
  compositionMissing: boolean;
  agentUpdating?: boolean;
  toasts?: readonly { id: number; leaving?: boolean }[];
  showToast: ShowToastFn;
  dismissToast?: (id: number) => void;
  onReloadPreview?: () => void;
}) {
  const { t } = useI18n();
  const active = useArtifactViewActive();
  const activeRef = useRef(active);
  activeRef.current = active;
  const agentUpdatingRef = useRef(agentUpdating);
  agentUpdatingRef.current = agentUpdating;
  const assetPhase = usePlayerStore((s) => s.assetReadinessPhase);
  const failed = usePlayerStore((s) => s.assetReadinessFailed);
  const skipped = usePlayerStore((s) => s.assetReadinessSkipped);
  const retrying = usePlayerStore((s) => s.assetReadinessRetrying);
  const loadGeneration = usePlayerStore((s) => s.assetReadinessGeneration);
  const previewLoadError = usePlayerStore((s) => s.previewLoadError);
  const suppress = !projectId || previewLoadError || unreachableProject || compositionMissing;
  // The file tree belongs to this project. Each panel owns readiness of its own contents.
  const blocking = !suppress && !skipped && !fileTreeLoaded;

  // Global editor shortcuts can still receive key events outside an inert viewer.
  useLayoutEffect(() => {
    usePlayerStore.getState().setEditorInputLocked(blocking || !active);
    return () => {
      usePlayerStore.getState().setEditorInputLocked(false);
    };
  }, [active, blocking]);

  const skip = useCallback(() => {
    usePlayerStore.getState().skipAssetReadiness();
  }, []);

  const reportedGenRef = useRef<number>(-1);
  const postAgentRetryPendingRef = useRef(false);
  const wasAgentUpdatingRef = useRef(agentUpdating);
  const silentRetryInFlightRef = useRef(false);
  const retrySequenceRef = useRef(0);
  const failureToastIdRef = useRef<number | null>(null);
  const onReloadPreviewRef = useRef(onReloadPreview);
  onReloadPreviewRef.current = onReloadPreview;

  const dismissFailureToast = useCallback(() => {
    if (failureToastIdRef.current !== null) {
      dismissToast?.(failureToastIdRef.current);
      failureToastIdRef.current = null;
    }
    usePlayerStore.getState().setAssetFailureToastVisible(false);
  }, [dismissToast]);

  const notifyFailuresRef = useRef<(failures: readonly PreviewAssetFailure[], generation: number) => void>(
    () => {},
  );

  const runAssetRetry = useCallback(
    async ({ silent = false }: { silent?: boolean } = {}) => {
      const store = usePlayerStore.getState();
      if (store.assetReadinessRetrying) return;
      const currentFailed = store.assetReadinessFailed;
      const gen = store.assetReadinessGeneration;
      if (silent) {
        silentRetryInFlightRef.current = true;
        store.setAssetFailureSuppressed(true);
      }
      store.setAssetReadinessRetrying(true);
      try {
        if (projectId) {
          thumbnailScheduler.retryFailed(projectId);
        }
        if (!hasRetryFailedAssetsHandler() || hasNonDomRetryableFailure(currentFailed)) {
          if (hasRetryFailedAssetsHandler()) {
            await retryFailedPreviewAssets();
          }
          const remainingAfterDomRetry = usePlayerStore.getState().assetReadinessFailed;
          if (remainingAfterDomRetry.length === 0) {
            dismissFailureToast();
            if (!silent && activeRef.current) showToast(t("Assets reloaded"), "info", "feedback");
            return;
          }
          if (onReloadPreviewRef.current && hasNonDomRetryableFailure(remainingAfterDomRetry)) {
            dismissFailureToast();
            onReloadPreviewRef.current();
            return;
          }
          if (!agentUpdatingRef.current) {
            notifyFailuresRef.current(remainingAfterDomRetry, gen);
          }
          return;
        }
        const remaining = await retryFailedPreviewAssets();
        if (remaining.length === 0) {
          dismissFailureToast();
          if (!silent && activeRef.current) showToast(t("Assets reloaded"), "info", "feedback");
          return;
        }
        if (!agentUpdatingRef.current) {
          notifyFailuresRef.current(remaining, gen);
        }
      } finally {
        const latestStore = usePlayerStore.getState();
        latestStore.setAssetReadinessRetrying(false);
        if (silent) {
          silentRetryInFlightRef.current = false;
          if (!agentUpdatingRef.current) {
            latestStore.setAssetFailureSuppressed(false);
          }
        }
      }
    },
    [dismissFailureToast, projectId, showToast, t],
  );

  const retryFailedAssets = useCallback(() => runAssetRetry({ silent: false }), [runAssetRetry]);

  const notifyFailures = useCallback(
    (failures: readonly PreviewAssetFailure[], generation: number) => {
      if (!activeRef.current || agentUpdatingRef.current || failures.length === 0) return;
      dismissFailureToast();
      const attemptKey = `asset-retry-${generation}-${++retrySequenceRef.current}`;
      failureToastIdRef.current = showToast(formatAssetFailureMessage(failures, t), "error", "feedback", {
        key: attemptKey,
        label: t("Retry"),
        onClick: retryFailedAssets,
      });
      usePlayerStore.getState().setAssetFailureToastVisible(true);
    },
    [dismissFailureToast, retryFailedAssets, showToast, t],
  );
  notifyFailuresRef.current = notifyFailures;

  useEffect(() => {
    if (!toasts || failureToastIdRef.current === null) return;
    const stillVisible = toasts.some(
      (item) => item.id === failureToastIdRef.current && !item.leaving,
    );
    if (!stillVisible) {
      failureToastIdRef.current = null;
      usePlayerStore.getState().setAssetFailureToastVisible(false);
    }
  }, [toasts]);

  useEffect(() => {
    const wasUpdating = wasAgentUpdatingRef.current;
    wasAgentUpdatingRef.current = agentUpdating;
    if (agentUpdating) {
      postAgentRetryPendingRef.current = false;
      usePlayerStore.getState().setAssetFailureSuppressed(true);
      dismissFailureToast();
      return;
    }
    if (wasUpdating) {
      postAgentRetryPendingRef.current = true;
    }
    if (postAgentRetryPendingRef.current) {
      if (suppress || !active) {
        postAgentRetryPendingRef.current = false;
      } else if (!blocking && assetPhase === "ready") {
        postAgentRetryPendingRef.current = false;
        if (failed.length > 0) {
          reportedGenRef.current = loadGeneration;
          if (retrying) {
            if (!silentRetryInFlightRef.current) {
              usePlayerStore.getState().setAssetFailureSuppressed(false);
            }
          } else {
            void runAssetRetry({ silent: true });
          }
          return;
        }
      } else {
        return;
      }
    }
    if (!silentRetryInFlightRef.current) {
      usePlayerStore.getState().setAssetFailureSuppressed(false);
    }
  }, [
    agentUpdating,
    active,
    suppress,
    blocking,
    assetPhase,
    failed,
    loadGeneration,
    retrying,
    dismissFailureToast,
    runAssetRetry,
  ]);

  useEffect(() => () => {
    usePlayerStore.getState().setAssetFailureSuppressed(false);
  }, []);

  useEffect(() => {
    if (!active || suppress || agentUpdating || failed.length === 0) {
      dismissFailureToast();
    }
  }, [active, suppress, agentUpdating, failed.length, dismissFailureToast]);

  useEffect(() => () => {
    dismissFailureToast();
  }, [projectId, dismissFailureToast]);

  useEffect(() => {
    activeRetryRunner = retryFailedAssets;
    return () => {
      if (activeRetryRunner === retryFailedAssets) {
        activeRetryRunner = null;
      }
    };
  }, [retryFailedAssets]);

  useEffect(() => {
    if (
      !active ||
      suppress ||
      blocking ||
      agentUpdating ||
      assetPhase !== "ready" ||
      failed.length === 0 ||
      reportedGenRef.current === loadGeneration
    ) {
      return;
    }
    reportedGenRef.current = loadGeneration;
    notifyFailures(failed, loadGeneration);
  }, [active, suppress, blocking, agentUpdating, assetPhase, failed, loadGeneration, notifyFailures]);

  return {
    blocking,
    failed,
    skip,
    retryFailedAssets,
  };
}
