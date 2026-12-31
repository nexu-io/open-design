import { captureBrowserException } from "@openmotion/observability/browser";
import { InitialPreviewLeaseContext } from "../../motion/StudioHost";
import { forwardRef, useCallback, useContext, useEffect, useRef, useState } from "react";
import { Button } from "open-design-ui/button";
import { useI18n } from "../../i18n/I18n";
import { applyPreviewVariablesToUrl } from "../../hooks/previewVariablesStore";
import { buildProjectApiPath } from "../../utils/projectRouting";
import { createPreviewAdapter, observePreviewDocument } from "../lib/previewAdapter";
import { rememberBridgeTimelineState } from "../lib/playbackAdapter";
import { bindPreviewLease } from "../lib/previewLease";
import { rememberPausedPreviewPosition, rememberPreviewPosition } from "../lib/previewReconnect";
import { announcePreviewDocumentLoaded } from "../sceneSwap";
import { forgetPreviewHtmlSources, rememberPreviewHtmlSources } from "../lib/previewHtmlSources";
import { rememberPeerTimingDocument } from "../peerTimingPreview";
import { usePlayerStore } from "../store/playerStore";
import { registerRetryFailedAssetsHandler } from "../store/readinessSlice";
import { isDisplayablePreviewAssetName, type PreviewAssetFailure, type PreviewAssetProgress } from "../lib/previewAssetReadiness";
import { PreviewCompositionLoading } from "./PreviewCompositionLoading";
import type { PlayerProps } from "./Player";

function parseBridgeAssetProgress(raw: unknown): PreviewAssetProgress | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const status = record.status === "ready" ? "ready" : record.status === "loading" ? "loading" : null;
  if (!status) return null;
  const completed = Number.isFinite(record.completed) ? Math.max(0, Number(record.completed)) : 0;
  const total = Number.isFinite(record.total) ? Math.max(0, Number(record.total)) : 0;
  const failed: PreviewAssetFailure[] = Array.isArray(record.failed)
    ? record.failed
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .map((item, idx) => ({
          id: typeof item.id === "string" ? item.id : `asset-${idx}`,
          label: typeof item.label === "string" ? item.label : `asset-${idx + 1}`,
          kind:
            item.kind === "image" ||
            item.kind === "video" ||
            item.kind === "audio" ||
            item.kind === "font" ||
            item.kind === "lottie"
              ? item.kind
              : "image",
          reason: item.reason === "timeout" ? "timeout" : "error",
          ...(typeof item.src === "string" && item.src ? { src: item.src } : {}),
        }))
    : [];
  // Before duration is known the bridge can see a pending file, but the tracker has no totals yet.
  const unknownTotal = record.total === 0 && record.completed === 0;
  const pendingAsset = status === "loading" && (completed < total || unknownTotal) && isDisplayablePreviewAssetName(record.pendingAsset)
    ? record.pendingAsset : undefined;
  return { status, completed, total, failed, pendingAsset };
}

/** The remote runtime owns the document. Studio can size the frame and use its scoped message channel. */
export const IsolatedPlayer = forwardRef<HTMLIFrameElement, PlayerProps & { origin: string; passive?: boolean }>(
  function IsolatedPlayer(props, forwardedRef) {
    const { t } = useI18n();
    const container = useRef<HTMLDivElement>(null);
    const frame = useRef<HTMLIFrameElement>(null);
    const callbacks = useRef(props);
    callbacks.current = props;
    // Shadow promotion changes props and the forwarded ref without replacing the live document.
    const source = useRef(props.directUrl ?? (props.projectId && buildProjectApiPath(props.projectId, "/preview")));
    const initialPortrait = useRef(props.portrait);
    const prepared = useContext(InitialPreviewLeaseContext);
    const initialLease = useRef(prepared);
    const passive = props.passive === true;
    const tracksAssets = useRef(props.trackAssets === true).current;
    const assetReadinessGenRef = useRef(0);
    const lease = useRef<ReturnType<typeof bindPreviewLease> | null>(null);
    const setParked = useRef<((parked: boolean) => void) | null>(null);
    const busyRetries = useRef(0);
    const [error, setError] = useState<string>();
    const [bindAttempt, setBindAttempt] = useState(0);
    const [awaitingFirstFrame, setAwaitingFirstFrame] = useState(props.showInitialLoading === true);
    const attach = useCallback((node: HTMLIFrameElement | null) => {
      frame.current = node;
      if (typeof forwardedRef === "function") forwardedRef(node);
      else if (forwardedRef) forwardedRef.current = node;
    }, [forwardedRef]);

    useEffect(() => {
      const iframe = frame.current;
      const stage = container.current;
      if (!iframe || !stage || !source.current) return;
      const url = new URL(source.current, window.location.origin);
      applyPreviewVariablesToUrl(url);
      let size = initialPortrait.current ? [1080, 1920] : [1920, 1080];
      let ready = false;
      let documentLoaded = false;
      let scriptStarted = false;
      let assetsPending = false;
      let receivedHtmlSources = false;
      let timelineLoaded = false;
      let runtimeTime: number | undefined;
      let bridge: ReturnType<typeof createPreviewAdapter> | undefined;
      let assets: PreviewAssetProgress | null = null;
      let restoreRetry: (() => void) | undefined;
      let loadId = 0;
      let startedAt = performance.now();
      let deadline: ReturnType<typeof setTimeout>;
      let editorGrace: ReturnType<typeof setTimeout>;
      let skippedFirstFrame = false;
      let paintFrame = 0;
      let busyTimer: ReturnType<typeof setTimeout>;
      let busyForLoad = false;
      let sawAssetReadiness = false;
      busyRetries.current = 0;
      if (tracksAssets && !passive) {
        assetReadinessGenRef.current = usePlayerStore.getState().beginAssetReadinessLoad();
      }
      function resize() {
        const [width, height] = size;
        const scale = Math.min(stage!.clientWidth / width, stage!.clientHeight / height);
        Object.assign(iframe!.style, {
          width: width + "px", height: height + "px",
          transform: `translate(-50%, -50%) scale(${scale})`,
        });
      }
      function skipFirstFrame() {
        if (ready || skippedFirstFrame || callbacks.current.parked) return;
        skippedFirstFrame = true;
        clearTimeout(editorGrace);
        // Skipping assets must not hide an error document that never starts the bridge.
        if (timelineLoaded) clearTimeout(deadline);
        setAwaitingFirstFrame(false);
        callbacks.current.onCompositionLoadingChange?.(false);
        callbacks.current.onReadyToShowChange?.(true);
        usePlayerStore.getState().markPreviewBooted();
      }
      const unsubscribeSkip =
        tracksAssets && !passive
          ? usePlayerStore.subscribe((state, prev) => {
              if (state.assetReadinessSkipped && !prev.assetReadinessSkipped) {
                skipFirstFrame();
              }
            })
          : null;
      function fail(message: string) {
        clearTimeout(editorGrace);
        delete iframe!.dataset.clipPainted;
        if (callbacks.current.parked) return;
        ready = true;
        clearTimeout(busyTimer);
        clearTimeout(deadline);
        cancelAnimationFrame(paintFrame);
        setError(message);
        callbacks.current.onCompositionLoadingChange?.(false);
        callbacks.current.onPreviewError?.(message);
        if (tracksAssets && !passive) {
          const store = usePlayerStore.getState();
          store.setPreviewLoadError(true);
          store.setMediaBuffering(false);
          store.updateAssetReadiness(
            { status: "ready", completed: 0, total: 0, failed: [] },
            assetReadinessGenRef.current,
          );
        }
        if (!passive) usePlayerStore.getState().markPreviewBooted();
      }
      function documentLoad() {
        documentLoaded = true;
      }
      function readinessFailure(mediaError = false) {
        if (callbacks.current.parked) return;
        const stage = mediaError || assetsPending ? "assets" : scriptStarted ? "player" : documentLoaded ? "script" : "document";
        captureBrowserException(new Error(mediaError ? "Preview first-frame media error" : "Preview readiness timeout"), {
          area: "motion-preview", tags: { stage }, extra: { elapsedMs: Math.round(performance.now() - startedAt) },
        });
        fail({
          document: "The preview document did not load.",
          script: "The preview script did not start.",
          assets: "Preview assets did not finish loading.",
          player: "The player did not signal readiness.",
        }[stage]);
      }
      function observeAssets(raw: unknown) {
        const parsed = parseBridgeAssetProgress(raw);
        if (!parsed) return;
        assetsPending = parsed.status === "loading" && (parsed.completed < parsed.total || !!parsed.pendingAsset);
        if (tracksAssets && !passive) {
          sawAssetReadiness = true;
          assets = parsed;
          usePlayerStore.getState().updateAssetReadiness(parsed, assetReadinessGenRef.current);
        }
      }
      function message(event: MessageEvent) {
        if (!bridge?.accepts(event)) return;
        if (!event.data.leaving) scriptStarted = true;
        if (event.data.type === "preview-document" && typeof event.data.id === "string") {
          observePreviewDocument(iframe!, event.data.id, event.data.leaving === true);
          return;
        }
        if (callbacks.current.parked) {
          // The pause acknowledgement may be more recent than the last live heartbeat.
          if (event.data.type === "timeline-state" && !event.data.isPlaying && Number.isFinite(event.data.currentTime)) {
            runtimeTime = event.data.currentTime;
          }
          return;
        }
        if (event.data.type === "canvas-framing") {
          setSize(event.data.width, event.data.height);
          return;
        }
        if (event.data.type === "preview-ready") {
          if (!receivedHtmlSources) {
            rememberPreviewHtmlSources(iframe!, event.data.projectId, event.data.htmlSources, event.data.independentSceneFiles);
            receivedHtmlSources = true;
          }
          rememberPeerTimingDocument(iframe!, bridge.token, event.data.timingDocumentId, event.data.styleDocumentId, event.data.liveEdits,
            Array.isArray(event.data.capabilities) && event.data.capabilities.includes("refresh-parked-scene"), event.data.mountedVersions);
          return;
        }
        if (event.data.type === "asset-readiness") {
          observeAssets(event.data);
          return;
        }
        if (event.data.type === "preview-too-large") {
          if (!ready) fail(String(event.data.message || "This page exceeds the preview size limit."));
          return;
        }
        if (event.data.type === "preview-build-failed") {
          if (!ready && !timelineLoaded) fail("Preview failed to load");
          return;
        }
        if (event.data.type === "preview-build-busy") {
          if (ready || busyForLoad) return;
          busyForLoad = true;
          if (busyRetries.current >= 3) {
            fail("Preview builders are busy. Try again shortly.");
            return;
          }
          const baseline = Math.min(5000, Math.max(1000, Number(event.data.retryAfterMs) || 1000));
          const delay = baseline * 2 ** busyRetries.current * (1 + Math.random());
          busyRetries.current++;
          busyTimer = setTimeout(() => void lease.current?.retry(), delay);
          return;
        }
        if (event.data.type !== "timeline-state") return;
        rememberBridgeTimelineState(iframe!, bridge.token, event.data);
        if (Number.isFinite(event.data.currentTime)) runtimeTime = event.data.currentTime;
        if (tracksAssets && !passive && typeof event.data.buffering === "boolean") {
          usePlayerStore.getState().setMediaBuffering(event.data.buffering);
        }
        observeAssets(event.data.assets);
        if (ready || !Number.isFinite(event.data.duration) || event.data.duration <= 0) return;
        if (!timelineLoaded) {
          timelineLoaded = true;
          busyRetries.current = 0;
          clearTimeout(busyTimer);
          setError(undefined);
          clearTimeout(deadline);
          setSize(event.data.width, event.data.height);
          callbacks.current.onLoad();
          if (!passive) announcePreviewDocumentLoaded(iframe!);
          if (!skippedFirstFrame) deadline = setTimeout(readinessFailure, 90_000);
          if (tracksAssets && !passive) {
            // A verified runtime can initialize editing while its first visible media buffers.
            // Only a real paint may dismiss the backdrop or announce a displayable frame.
            editorGrace = setTimeout(() => {
              if (callbacks.current.parked || ready || skippedFirstFrame) return;
              // Hidden previews pause heartbeats. Once editing is available, only an explicit frame error is fatal.
              clearTimeout(deadline);
              usePlayerStore.getState().markPreviewBooted();
              callbacks.current.onCompositionLoadingChange?.(false);
            }, 3_000);
          }
          if (tracksAssets && !passive && usePlayerStore.getState().assetReadinessSkipped) skipFirstFrame();
        }
        if (event.data.firstFrame === "error") {
          if (skippedFirstFrame) {
            // After an explicit Skip, leave recovery to the asset-readiness UI.
            ready = true;
            clearTimeout(deadline);
            return;
          }
          readinessFailure(true);
          return;
        }
        if (event.data.firstFrame !== "ready") return;
        clearTimeout(editorGrace);
        ready = true;
        clearTimeout(deadline);
        paintFrame = requestAnimationFrame(() => {
          if (callbacks.current.parked) return;
          iframe!.dataset.clipPainted = "true";
          setAwaitingFirstFrame(false);
          callbacks.current.onCompositionLoadingChange?.(false);
          callbacks.current.onPainted?.({ iframe: iframe!, startedAt, loadId });
          callbacks.current.onReadyToShowChange?.(true);
          if (tracksAssets && !passive && !sawAssetReadiness) {
            usePlayerStore.getState().updateAssetReadiness(
              { status: "ready", completed: 0, total: 0, failed: [] },
              assetReadinessGenRef.current,
            );
          }
          if (!passive) usePlayerStore.getState().markPreviewBooted();
        });
      }
      setParked.current = (parked) => {
        if (parked) {
          bridge?.send("playback-control", { action: "pause" });
          return;
        }
        if (!ready || iframe.dataset.clipPainted !== "true") return;
        const store = usePlayerStore.getState();
        assetReadinessGenRef.current = store.beginAssetReadinessLoad();
        store.updateAssetReadiness(assets ?? { status: "ready", completed: 0, total: 0, failed: [] }, assetReadinessGenRef.current);
        restoreRetry?.();
        rememberPausedPreviewPosition(iframe, runtimeTime ?? 0);
        resize();
        callbacks.current.onLoad();
        announcePreviewDocumentLoaded(iframe);
        callbacks.current.onCompositionLoadingChange?.(false);
        callbacks.current.onReadyToShowChange?.(true);
        store.markPreviewBooted();
      };
      function setSize(width: number, height: number) {
        if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0 && width <= 16384 && height <= 16384) {
          size = [width, height];
          iframe!.width = String(width);
          iframe!.height = String(height);
        }
        resize();
      }
      const observer = new ResizeObserver(resize);
      observer.observe(stage);
      iframe.addEventListener("load", documentLoad);
      window.addEventListener("message", message);
      lease.current = bindPreviewLease(url, props.origin, (next) => {
        clearTimeout(editorGrace);
        delete iframe.dataset.clipPainted;
        if (callbacks.current.parked) return;
        if (ready && !passive && !callbacks.current.noLoadTimeout) rememberPreviewPosition(iframe, runtimeTime);
        ready = false;
        documentLoaded = false;
        scriptStarted = false;
        assetsPending = false;
        timelineLoaded = false;
        skippedFirstFrame = false;
        sawAssetReadiness = false;
        assets = null;
        setAwaitingFirstFrame(callbacks.current.showInitialLoading === true);
        busyForLoad = false;
        clearTimeout(busyTimer);
        setError(undefined);
        clearTimeout(deadline);
        cancelAnimationFrame(paintFrame);
        startedAt = performance.now();
        loadId++;
        if (tracksAssets && !passive) {
          const store = usePlayerStore.getState();
          store.updateAssetReadiness({ status: "loading", completed: 0, total: 0, failed: [] }, assetReadinessGenRef.current);
          store.setPreviewLoadError(false);
          store.setMediaBuffering(false);
        }
        callbacks.current.onReadyToShowChange?.(false);
        callbacks.current.onCompositionLoadingChange?.(true);
        runtimeTime = undefined;
        receivedHtmlSources = false;
        forgetPreviewHtmlSources(iframe);
        rememberPeerTimingDocument(iframe, null, null);
        rememberBridgeTimelineState(iframe, null, {});
        iframe.src = next.href;
        bridge = createPreviewAdapter({ iframe, expectedOrigin: props.origin });
        if (tracksAssets && !passive) {
          const activeBridge = bridge;
          restoreRetry = () => {
            const gen = assetReadinessGenRef.current;
            registerRetryFailedAssetsHandler(gen, async () => {
              try {
                const result = await activeBridge.request<unknown>("retry-failed-assets", {}, 15_000);
                const parsed = parseBridgeAssetProgress(result);
                if (parsed) {
                  usePlayerStore.getState().updateAssetReadiness(parsed, gen);
                  return parsed.failed;
                }
              } catch {
                /* bridge unavailable */
              }
              return usePlayerStore.getState().assetReadinessFailed;
            });
          };
          restoreRetry();
        }
        deadline = setTimeout(readinessFailure, 15_000);
      }, fail, initialLease.current, () => {
        // A retained iframe must not keep rendering a document granted to the previous account.
        bridge = undefined;
        lease.current = null;
        iframe.src = "about:blank";
        ready = false;
        setAwaitingFirstFrame(false);
        setError("The active account changed.");
        fail("The active account changed.");
      });
      return () => {
        setParked.current = null;
        clearTimeout(editorGrace);
        unsubscribeSkip?.();
        if (tracksAssets && !passive) {
          registerRetryFailedAssetsHandler(assetReadinessGenRef.current, null);
          if (!callbacks.current.parked) usePlayerStore.getState().setMediaBuffering(false);
        }
        clearTimeout(busyTimer);
        clearTimeout(deadline);
        cancelAnimationFrame(paintFrame);
        observer.disconnect();
        iframe.removeEventListener("load", documentLoad);
        window.removeEventListener("message", message);
        lease.current?.dispose();
        lease.current = null;
        forgetPreviewHtmlSources(iframe);
        rememberPeerTimingDocument(iframe, null, null);
        try {
          iframe.src = "about:blank";
        } catch {
          // ignore teardown errors on detached iframes
        }
      };
    }, [props.origin, passive, tracksAssets, bindAttempt]);

    const previouslyParked = useRef(props.parked);
    useEffect(() => {
      if (Boolean(previouslyParked.current) !== Boolean(props.parked)) {
        setParked.current?.(Boolean(props.parked));
      }
      previouslyParked.current = props.parked;
    }, [props.parked]);

    return (
      <div className="relative h-full w-full overflow-hidden" style={props.style} ref={container} inert={props.inert || undefined}>
        <iframe ref={attach} title={t("Composition preview")} sandbox="allow-scripts allow-same-origin"
          referrerPolicy="no-referrer" tabIndex={passive || props.inert ? -1 : undefined}
          allow={passive ? "autoplay 'none'" : "autoplay; fullscreen"}
          className="absolute left-1/2 top-1/2 max-w-none border-0" />
        {awaitingFirstFrame && !error && !passive && props.loadingUi !== "host" && (
          <PreviewCompositionLoading
            showMark={!props.suppressLoadingOverlay}
            canEditWhileLoading={props.canEditWhileLoading}
            loadingPoster={props.loadingPoster}
            assetGeneration={tracksAssets ? assetReadinessGenRef : undefined}
          />
        )}
        {error && !passive && <div data-testid="composition-preview-error" className="absolute inset-0 flex flex-col items-center justify-center bg-studio-surface text-center">
          <p>{t(error)}</p>
          <Button variant="plain" onClick={() => {
            busyRetries.current = 0;
            setError(undefined);
            if (tracksAssets && !passive) {
              assetReadinessGenRef.current = usePlayerStore.getState().beginAssetReadinessLoad();
            }
            setAwaitingFirstFrame(props.showInitialLoading === true);
            if (lease.current) void lease.current.retry();
            else setBindAttempt(value => value + 1);
          }}>{t("Retry preview")}</Button>
        </div>}
      </div>
    );
  },
);
