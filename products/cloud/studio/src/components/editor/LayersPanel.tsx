import { createPreviewAdapter } from "../../player/lib/previewAdapter";
import { MAX_LAYER_ROWS } from "../../../../shared/preview-layer";
import { Button } from "open-design-ui/button";
import { LayerRow } from "./LayerRow";
import { IsolatedLayersPanel } from "./IsolatedLayersPanel";
import { isolatedPreviewOrigin } from "../../player/lib/previewLease";
import { PanelEmptyState } from "../ui/PanelEmptyState";
import { useMvpEditor } from "../../motion/StudioHost";
import { trackStudioClick } from "../../motion/editorTracking";
import { useI18n } from "../../i18n/I18n";
import { useLivePreviewIframe } from "../../player/store/previewIframeStore";
import { onPreviewContentReplaced } from "../../player/sceneSwap";
import { memo, useState, useCallback, useEffect, useRef } from "react";
import {
  collectDomEditLayerItems,
  getDomEditLayerKey,
  liveLayerElement,
  resolveDomEditSelection,
  type DomEditLayerItem,
} from "./domEditing";
import {
  useStudioPlaybackContextOptional,
  useStudioShellContextOptional,
  type StudioPlaybackValue,
  type StudioShellValue,
} from "../../contexts/StudioContext";
import { useDomEditContext } from "../../contexts/DomEditContext";
import { usePlayerStore, liveTime } from "../../player";
import {
  findMatchingTimelineElementId,
} from "../../utils/studioHelpers";
import { Layers } from "../../icons/SystemIcons";
import { isCompositionHost, layerKindOf } from "./layerKind";
import { useLayerDrag, isLayerDraggable, type LayerReorderEvent } from "./useLayerDrag";
import { getVisibleLayers, sortLayersByZIndex } from "./layersPanelSort";
import { deriveTimelineStoreKey } from "../../player/lib/timelineElementHelpers";
import { resolveZOrderReposition } from "./canvasContextMenuZOrder";
import { buildStableSelector } from "./domEditingDom";
import { zReorderCoalesceKey } from "../../hooks/useElementLifecycleOps";
import { useLayerReorderTimelineMirror } from "../nle/useCanvasZOrderTimelineMirror";
import { runZLaneGesture } from "../nle/zLaneGesture";
import { useLayerRevealOverride } from "./useLayerRevealOverride";
import { RiArrowLeftLine } from "open-design-ui/icons";


/**
 * A trailing-rAF + cooldown throttle: `invoke` runs `run` at most once per
 * animation frame and no more often than `throttleMs`. `cancel` clears any
 * pending frame (call on cleanup). Extracted so the throttle can be exercised
 * directly in tests instead of being reconstructed there.
 */
export function createRafThrottle(
  run: () => void,
  throttleMs = 100,
): { invoke: () => void; cancel: () => void } {
  let rafId: number | null = null;
  let lastFired = 0;
  return {
    invoke: () => {
      const now = performance.now();
      if (rafId !== null || now - lastFired < throttleMs) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        lastFired = performance.now();
        run();
      });
    },
    cancel: () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
    },
  };
}

interface CollapsedState {
  [key: string]: boolean;
}

/** Studio state the panel reads; passed by hosts outside Studio's providers. Keep previewIframeRef stable;
 * a host with its own player calls announcePreviewDocumentLoaded on each new page, or bumps refreshKey. */
export type LayersPanelHost = Pick<
  StudioShellValue,
  "previewIframeRef" | "activeCompPath" | "showToast"
> &
  Pick<StudioPlaybackValue, "timelineElements" | "isPlaying"> &
  Partial<Pick<StudioPlaybackValue, "refreshKey" | "compositionLoading">>;

function useLayersPanelHost(host: LayersPanelHost | undefined): LayersPanelHost {
  const shell = useStudioShellContextOptional();
  const playback = useStudioPlaybackContextOptional();
  if (host) return host;
  if (!shell || !playback) {
    throw new Error("LayersPanel needs a host prop outside Studio's shell and playback providers");
  }
  return { ...shell, ...playback };
}

// fallow-ignore-next-line complexity
export const LayersPanel = memo(function LayersPanel({ host }: { host?: LayersPanelHost }) {
  const resolved = useLayersPanelHost(host);
  const liveFrame = useLivePreviewIframe();
  const frame = resolved.previewIframeRef.current ?? liveFrame;
  const isolatedOrigin = isolatedPreviewOrigin();
  if (isolatedOrigin && (!host || (frame && createPreviewAdapter({ iframe: frame }).targetOrigin === isolatedOrigin))) return <IsolatedLayersPanel iframe={frame} />;
  return <LocalLayersPanel host={resolved} />;
});

const LocalLayersPanel = memo(function LocalLayersPanel({ host }: { host: LayersPanelHost }) {
  const mvp = useMvpEditor();
  const { t } = useI18n();
  const {
    previewIframeRef,
    activeCompPath,
    showToast,
    refreshKey,
    compositionLoading,
    timelineElements,
    isPlaying,
  } = host;
  // Flashless z commits (canvas menu, timeline lane-drag z-sync) mutate iframe
  // z-indexes with no reload and no refreshKey bump — while paused, nothing
  // else re-collects, so the panel's z-sorted order would go stale.
  const zEditVersion = usePlayerStore((s) => s.zEditVersion);
  const {
    domEditSelection,
    activeGroupElement,
    applyDomSelection,
    updateDomEditHoverSelection,
    handleDomZIndexReorderCommit,
    setActiveGroupElement,
  } = useDomEditContext();

  const [layers, setLayers] = useState<DomEditLayerItem[]>([]);
  const [collapsed, setCollapsed] = useState<CollapsedState>({});
  const prevDocVersionRef = useRef(0);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const mirrorLayerReorderToTimeline = useLayerReorderTimelineMirror();
  const { scheduleReveal } = useLayerRevealOverride({
    isPlaying,
    selectedElement: domEditSelection?.element ?? null,
  });

  const isMasterView = !activeCompPath || activeCompPath === "index.html";

  const livePreviewIframe = useLivePreviewIframe();
  const collectLayers = useCallback(() => {
    const iframe = previewIframeRef.current;
    if (!iframe) return;
    let doc: Document | null = null;
    try {
      doc = iframe.contentDocument;
    } catch {
      return;
    }
    if (!doc) return;

    const root =
      doc.querySelector<HTMLElement>("[data-composition-id]") ?? doc.documentElement ?? null;
    if (!root) return;

    // A preview reload detaches the drilled-into wrapper; exit drill-in if so.
    if (activeGroupElement && !activeGroupElement.isConnected) setActiveGroupElement(null);

    const items = collectDomEditLayerItems(
      root,
      { activeCompositionPath: activeCompPath, isMasterView, activeGroupElement },
      // How many rows this panel is willing to render, nothing more. Hit-testing
      // callers deliberately take the whole document instead.
      MAX_LAYER_ROWS,
    );
    setLayers(sortLayersByZIndex(items));
  }, [previewIframeRef, activeCompPath, isMasterView, activeGroupElement, setActiveGroupElement]);

  useEffect(() => {
    collectLayers();
  }, [collectLayers, refreshKey, zEditVersion, livePreviewIframe]);

  useEffect(() => {
    const iframe = previewIframeRef.current;
    if (!iframe) return;
    const handleLoad = () => {
      prevDocVersionRef.current += 1;
      collectLayers();
    };
    return onPreviewContentReplaced(iframe, handleLoad);
  }, [previewIframeRef, livePreviewIframe, collectLayers]);

  useEffect(() => {
    if (!compositionLoading) {
      const timer = setTimeout(collectLayers, 100);
      return () => clearTimeout(timer);
    }
  }, [compositionLoading, collectLayers]);

  // Subscribe to liveTime so the panel refreshes during scrubbing.
  // liveTime bypasses React state (no re-renders per frame), so a plain
  // usePlayerStore(s => s.currentTime) subscription never fires while the
  // RAF loop is running.  Throttle with a trailing rAF + 100 ms cooldown to
  // avoid a collectLayers call on every animation frame.
  useEffect(() => {
    const throttle = createRafThrottle(collectLayers, 100);
    const unsubscribe = liveTime.subscribe(throttle.invoke);
    return () => {
      unsubscribe();
      throttle.cancel();
    };
  }, [collectLayers]);

  const resolveSelection = useCallback(
    (layer: DomEditLayerItem) => {
      const doc = previewIframeRef.current?.contentDocument;
      const el = liveLayerElement(layer, doc, activeCompPath);
      return resolveDomEditSelection(el, {
        activeCompositionPath: activeCompPath,
        isMasterView,
        preferClipAncestor: false,
        activeGroupElement,
      });
    },
    [activeCompPath, isMasterView, previewIframeRef, activeGroupElement],
  );

  const handleSelectLayer = useCallback(
    async (layer: DomEditLayerItem) => {
      const selection = await resolveSelection(layer);
      if (!selection) return;
      const matchedId = findMatchingTimelineElementId(selection, timelineElements);
      let clip = timelineElements.find((item) => (item.key ?? item.id) === matchedId);
      const sourceFile = selection.sourceFile ?? "index.html";
      let ancestor = selection.element.parentElement;
      while (!clip && ancestor) {
        const id = ancestor.id;
        if (id) {
          clip = timelineElements.find((item) => item.domId === id &&
            ((item.sourceFile ?? "index.html") === sourceFile || item.compositionSrc === sourceFile));
        }
        ancestor = ancestor.parentElement;
      }
      if (clip) {
        const time = liveTime.latest();
        if (time < clip.start || time >= clip.start + clip.duration) {
          usePlayerStore.getState().requestSeek(clip.start);
        }
      }
      trackStudioClick("layers", "locate_layer");
      usePlayerStore.getState().setSelectionOrigin("canvas");
      applyDomSelection(selection, { revealPanel: false });
      // Force-reveal AFTER the seek's runtime visibility sync has had a beat:
      // a clip made active by the seek shows naturally and needs no override,
      // so the reveal only touches nodes that REMAIN hidden (animation-parked
      // opacity, non-clip display/visibility hides, hidden ancestors).
      scheduleReveal(selection.element, 150);
    },
    [resolveSelection, applyDomSelection, timelineElements, scheduleReveal],
  );

  // Double-click a group row → drill into it; any other row → select it.
  const handleLayerDoubleClick = useCallback(
    async (layer: DomEditLayerItem) => {
      const selection = await resolveSelection(layer);
      if (selection?.element.hasAttribute("data-hf-group")) {
        setActiveGroupElement(selection.element);
      } else {
        await handleSelectLayer(layer);
      }
    },
    [resolveSelection, setActiveGroupElement, handleSelectLayer],
  );

  const handleLayerHover = useCallback(
    async (layer: DomEditLayerItem | null) => {
      if (!layer) {
        updateDomEditHoverSelection(null);
        return;
      }
      const selection = await resolveSelection(layer);
      updateDomEditHoverSelection(selection);
    },
    [resolveSelection, updateDomEditHoverSelection],
  );

  const toggleCollapse = useCallback((key: string) => {
    setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  // fallow-ignore-next-line complexity
  const handleReorder = useCallback(
    (event: LayerReorderEvent) => {
      const { siblingLayers, fromIndex, toIndex } = event;
      const reordered = [...siblingLayers];
      const [moved] = reordered.splice(fromIndex, 1);
      reordered.splice(toIndex, 0, moved);

      // Panel order is top-first (sortLayersByZIndex: z desc, later-DOM-first),
      // so the desired RENDER order (bottom→top) is the reverse. The minimal
      // resolver (shared with the canvas z-menu) then writes one between-z
      // value when a strict gap exists, band-safe renumber otherwise — instead
      // of the old computeReorderZValues stamp of every sibling.
      const desiredBottomToTop = [...reordered].reverse();
      const patches = resolveZOrderReposition(
        moved.element,
        desiredBottomToTop.map((l) => l.element),
      );
      if (!patches || patches.length === 0) return; // paint order unchanged

      const layerByElement = new Map(siblingLayers.map((l) => [l.element, l]));
      const entries: Array<{
        element: HTMLElement;
        zIndex: number;
        id?: string;
        selector?: string;
        selectorIndex?: number;
        sourceFile: string;
        key?: string;
      }> = [];
      for (const patch of patches) {
        // The renumber fallback can patch a painting sibling the panel didn't
        // list (non-collected family member): derive its identity from the DOM
        // node, exactly like the canvas menu's siblingZIndexEntry. Un-targetable
        // nodes get a live-only style write (reverts on reload).
        const layer = layerByElement.get(patch.element);
        const id = layer?.id ?? (patch.element.id || undefined);
        const selector = layer?.selector ?? buildStableSelector(patch.element);
        if (!id && !selector) {
          patch.element.style.zIndex = String(patch.zIndex);
          continue;
        }
        const sourceFile = layer?.sourceFile ?? moved.sourceFile;
        entries.push({
          element: patch.element,
          zIndex: patch.zIndex,
          id,
          selector,
          selectorIndex: layer?.selectorIndex,
          sourceFile,
          key: deriveTimelineStoreKey({
            domId: id,
            selector,
            selectorIndex: layer?.selectorIndex,
            sourceFile,
          }),
        });
      }
      if (entries.length === 0) return;

      // ONE undo entry for the whole gesture: the z persist and the timeline
      // lane mirror below share this per-gesture-unique key (same contract as
      // the canvas menu's wiring in ConnectedDomEditOverlay).
      const coalesceKey = zReorderCoalesceKey(entries, "layer-drag");
      const desiredOrderKeys = desiredBottomToTop.map(
        (l) =>
          deriveTimelineStoreKey({
            domId: l.id,
            selector: l.selector,
            selectorIndex: l.selectorIndex,
            sourceFile: l.sourceFile,
          }) ?? null,
      );
      const movedKey = deriveTimelineStoreKey({
        domId: moved.id,
        selector: moved.selector,
        selectorIndex: moved.selectorIndex,
        sourceFile: moved.sourceFile,
      });
      // One serialized z→lane transaction (shared queue with the canvas
      // z-order menu): the mirror runs only after a DURABLE z persist, and
      // rapid successive gestures cannot interleave phases — see
      // runZLaneGesture.
      runZLaneGesture({
        commitZ: lanes => handleDomZIndexReorderCommit(entries, coalesceKey, "layer-drag", lanes),
        mirror: commitTogether =>
          mirrorLayerReorderToTimeline({ selectionKey: movedKey, desiredOrderKeys, coalesceKey }, commitTogether),
      }).catch(() => undefined);
    },
    [handleDomZIndexReorderCommit, mirrorLayerReorderToTimeline],
  );

  const selectedKey = domEditSelection ? getDomEditLayerKey(domEditSelection) : null;
  const visibleLayers = getVisibleLayers(layers, collapsed);

  const handleSingleSibling = useCallback(() => {
    showToast("Only one layer at this level", "info");
  }, [showToast]);

  const {
    dragKey,
    insertionLineY,
    handleRowPointerDown,
    handleContainerPointerMove,
    handleContainerPointerUp,
  } = useLayerDrag({
    isDraggable: isLayerDraggable,
    visibleLayers,
    scrollContainerRef,
    onReorder: handleReorder,
    onSingleSibling: handleSingleSibling,
  });

  if (layers.length === 0) {
    if (mvp) return <PanelEmptyState icon="stack-line" message={t("No layers")} />;
    return (
      <div className="flex h-full flex-col items-center justify-center bg-panel-bg px-6 text-center">
        <Layers size={18} className="mb-3 text-panel-text-5" />
        <p className="text-sm font-medium text-panel-text-1">{t("No layers")}</p>
        <p className="mt-1 text-xs text-neutral-500">{t("Load a composition to see its element tree")}</p>
      </div>
    );
  }

  return (
    <div
      className="flex h-full min-h-0 flex-col overflow-hidden bg-panel-bg"
      onPointerLeave={() => handleLayerHover(null)}
    >
      {!mvp && <div className="border-b border-panel-border px-3 py-2 text-[11px] text-panel-text-3">
        {t("{count} layers", { count: layers.length })}
      </div>}
      <div
        ref={scrollContainerRef}
        className="relative min-h-0 flex-1 select-none overflow-y-auto py-1"
        onPointerMove={handleContainerPointerMove}
        onPointerUp={handleContainerPointerUp}
        onPointerCancel={handleContainerPointerUp}
      >
        {activeGroupElement && (
          <Button variant="plain"
            type="button"
            onClick={() => setActiveGroupElement(null)}
            className="mx-1 flex w-[calc(100%-0.5rem)] items-center gap-1.5 rounded-md px-2 py-1 text-left text-[11px] text-panel-text-3 hover:bg-panel-hover/40 hover:text-panel-text-1"
          >
            <RiArrowLeftLine size={14} />
            <span className="truncate">
              {activeGroupElement.getAttribute("data-hf-group") || t("Group")}
            </span>
          </Button>
        )}
        {visibleLayers.map((layer, index) => {
          const selected = layer.key === selectedKey;
          const isDragged = layer.key === dragKey;
          const draggable = isLayerDraggable(layer);
          const isCollapsed = collapsed[layer.key] ?? false;
          const hasChildren = layer.childCount > 0;
          const isCompHost = isCompositionHost(layer.element);
          const kind = layerKindOf(layer.element, hasChildren);
          const hint = draggable
            ? layer.element.hasAttribute("data-hf-group")
              ? "Double-click to enter group"
              : undefined
            : "This layer can't be reordered";

          return (
            <LayerRow key={layer.key} index={index} label={layer.label} depth={layer.depth}
              childCount={layer.childCount} kind={kind} isCompHost={isCompHost} isCollapsed={isCollapsed}
              selected={selected} isDragged={isDragged} dragging={Boolean(dragKey)} hint={hint}
              onSelect={() => { if (!dragKey) void handleSelectLayer(layer); }}
              onDoubleClick={() => { if (!dragKey) void handleLayerDoubleClick(layer); }}
              onPointerDown={e => handleRowPointerDown(index, e)}
              onPointerEnter={() => { if (!dragKey) void handleLayerHover(layer); }}
              onToggle={() => toggleCollapse(layer.key)} />
          );
        })}
        {insertionLineY != null && (
          <div
            className="pointer-events-none absolute left-2 right-2 h-0.5 bg-studio-accent"
            style={{ top: insertionLineY }}
          />
        )}
      </div>
    </div>
  );
});

// The sort helper lives in layersPanelSort.ts (600-line studio cap);
// re-exported so existing imports from "./LayersPanel" still resolve.
export { sortLayersByZIndex } from "./layersPanelSort";
