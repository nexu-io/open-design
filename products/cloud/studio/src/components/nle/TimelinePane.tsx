import { useI18n } from "../../i18n/I18n";
import type { ReactNode } from "react";
import { Timeline, usePlayerStore } from "../../player";
import type { TimelineElement, TimelineTimeRange } from "../../player";
import type { TimelineProps } from "../../player/components/TimelineTypes";
import type { BlockedTimelineEditIntent } from "../../player/components/timelineEditing";
import { AudioMeterStrip } from "./AudioMeterStrip";
import { useTimelineEditContext } from "../../contexts/TimelineEditContext";
import { useNLEContext } from "./NLEContext";
import { useTimelineDockSizing } from "./useTimelineDockSizing";
import { MotionTimelineMedia } from "../../motion/MotionTimelineMedia";
import { useTimelineContentReady } from "./useTimelineContentReady";
import { TimelineCompositionNavigation } from "./TimelineCompositionNavigation";

export interface TimelinePaneProps {
  /** Slot rendered above the timeline tracks (toolbar with split, delete, zoom) */
  timelineToolbar?: ReactNode;
  /** Slot rendered below the timeline tracks */
  timelineFooter?: ReactNode;
  /** Slot for a host's own overlay spanning the whole timeline area (e.g. a draft/ghost
   *  clip), positioned absolutely the same way PreviewPane's previewOverlay is. */
  timelineOverlay?: ReactNode;
  /** Custom clip content renderer for timeline (thumbnails, waveforms, etc.) */
  renderClipContent?: (
    element: TimelineElement,
    style: { clip: string; label: string },
  ) => ReactNode;
  onFileDrop?: (
    files: File[],
    placement?: Pick<TimelineElement, "start" | "track">,
  ) => Promise<void> | void;
  onDeleteElement?: (element: TimelineElement) => Promise<void> | void;
  onAssetDrop?: (
    assetPath: string,
    placement: Pick<TimelineElement, "start" | "track">,
    duration?: number,
    reportFailure?: boolean,
  ) => Promise<void> | void;
  onBlockDrop?: (
    blockName: string,
    placement: Pick<TimelineElement, "start" | "track">,
  ) => Promise<void> | void;
  onCompositionDrop?: (
    sourcePath: string,
    placement: Pick<TimelineElement, "start" | "track">,
  ) => Promise<void> | void;
  onBlockedEditAttempt?: (element: TimelineElement, intent: BlockedTimelineEditIntent) => void;
  onSelectTimelineElement?: (element: TimelineElement | null) => void;
  onRangeSelect?: (range: TimelineTimeRange | null) => void;
  /** Copy/paste/duplicate act on the store's own selection, not a passed
   *  element, so unlike onDeleteElement they need no composition-basis wrapper. */
  onCopyClip?: () => boolean;
  onPasteClip?: () => Promise<void>;
  onDuplicateClip?: () => Promise<boolean>;
  canPasteClip?: () => boolean;
  clipMenuItems?: TimelineProps["clipMenuItems"];
  splitShortcut?: TimelineProps["splitShortcut"];
}

export function TimelinePane({
  timelineToolbar,
  timelineFooter,
  timelineOverlay,
  renderClipContent,
  onFileDrop,
  onDeleteElement,
  onAssetDrop,
  onBlockDrop,
  onCompositionDrop,
  onBlockedEditAttempt,
  onSelectTimelineElement,
  onRangeSelect,
  onCopyClip,
  onPasteClip,
  onDuplicateClip,
  canPasteClip,
  clipMenuItems,
  splitShortcut,
}: TimelinePaneProps) {
  const { t } = useI18n();
  const context = useNLEContext();
  const {
    projectId,
    seek,
    handleDrillDown,
    compositionStack,
    handleNavigateComposition,
    updateCompositionStack,
    timelineSessionEpoch,
    initialTimelineElements,
    initialTimelineDuration,
    hasCachedTimelineSnapshot,
  } = context;

  const isCurrentProject = usePlayerStore(state => state.timelineProjectId === projectId);
  const { activeSource, ready } = useTimelineContentReady(context);
  const sizing = useTimelineDockSizing(activeSource);
  const timelineDisabled = !ready;

  // Move/resize/split come from the timeline edit context, not props.
  const { onMoveElement, onMoveElements, onResizeElement, onResizeElements, onSplitElement } =
    useTimelineEditContext();

  return (
    <div
      className="relative flex h-full flex-col"
      data-studio-timeline="true"
      aria-disabled={timelineDisabled || undefined}
      aria-busy={timelineDisabled || undefined}
      onDragOver={timelineDisabled ? event => event.preventDefault() : undefined}
      onDrop={timelineDisabled ? event => event.preventDefault() : undefined}
    >
      <div
        className="flex flex-col flex-1 min-h-0 overflow-hidden"
        inert={timelineDisabled}
        onDoubleClick={(e) => {
          if ((e.target as HTMLElement).closest("[data-clip]")) return;
          if (timelineDisabled) return;
          if (compositionStack.length > 1) {
            updateCompositionStack((prev) => prev.slice(0, -1));
          }
        }}
      >
        <div ref={sizing.toolbar} className="shrink-0 motion-timeline-toolbar motion-timeline-toolbar-shell">
          {timelineToolbar}<MotionTimelineMedia projectId={projectId} compositionId={compositionStack.at(-1)?.id ?? 'master'} disabled={timelineDisabled || !onAssetDrop} onFileDrop={onFileDrop} onAssetDrop={onAssetDrop} />
          <TimelineCompositionNavigation stack={compositionStack} onNavigate={handleNavigateComposition} disabled={timelineDisabled} />
        </div>
        <div className="flex min-h-0 flex-1">
          <div className="min-w-0 flex-1">
            {isCurrentProject && <Timeline
              initialElements={initialTimelineElements}
              initialDuration={initialTimelineDuration}
              preferInitialSnapshot={Boolean(hasCachedTimelineSnapshot)}
              readOnly={timelineDisabled}
              autoFitRows={2}
              onContentHeightChange={sizing.onContentHeightChange}
              sessionEpoch={timelineSessionEpoch}
              onSeek={seek}
              onDrillDown={handleDrillDown}
              renderClipContent={timelineDisabled && !hasCachedTimelineSnapshot ? undefined : renderClipContent}
              onFileDrop={onFileDrop}
              onDeleteElement={onDeleteElement}
              onAssetDrop={onAssetDrop}
              onBlockDrop={onBlockDrop}
              onCompositionDrop={onCompositionDrop}
              onMoveElement={onMoveElement}
              onMoveElements={onMoveElements}
              onResizeElement={onResizeElement}
              onResizeElements={onResizeElements}
              onBlockedEditAttempt={onBlockedEditAttempt}
              onSplitElement={onSplitElement}
              onSelectElement={onSelectTimelineElement}
              onRangeSelect={onRangeSelect}
              onCopyClip={onCopyClip}
              onPasteClip={onPasteClip}
              onDuplicateClip={onDuplicateClip}
              canPasteClip={canPasteClip}
              clipMenuItems={clipMenuItems}
              splitShortcut={splitShortcut}
            />}
          </div>
          <AudioMeterStrip />
        </div>
      </div>
      {timelineFooter && <div ref={sizing.footer} className="shrink-0" inert={timelineDisabled}>{timelineFooter}</div>}
      {timelineOverlay && (
        <div className="pointer-events-none absolute inset-0 z-20">{timelineOverlay}</div>
      )}
      {timelineDisabled && <span className="sr-only" role="status">{t("Loading composition…")}</span>}
    </div>
  );
}
