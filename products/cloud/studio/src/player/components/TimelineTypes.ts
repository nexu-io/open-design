import type { ReactNode } from "react";
import type { TimelineElement } from "../store/playerStore";
import type { TimelineTimeRange } from "../store/rangeSelectionSlice";
import type { TimelineDropCallbacks } from "./timelineCallbacks";
import type { TimelineTheme } from "./timelineTheme";
import type { TimelineTrackPadding } from "./timelineLayout";
import type { TimelineEditOverrides } from "./useResolvedTimelineEditCallbacks";
import type { TimelineStackingSyncProps } from "./useTimelineStackingSync";

export interface TimelineClipRenderContext {
  priority: "overscan" | "visible" | "interaction";
  rich: boolean;
}

export interface TimelineClipMenuItem {
  id: string;
  label: string;
  icon?: ReactNode;
  shortcut?: string;
  disabled?: boolean;
  onSelect: () => void;
}

export interface TimelineProps
  extends TimelineDropCallbacks, TimelineEditOverrides, TimelineStackingSyncProps {
  /** Read-only source rows while the active preview is still discovering its authoritative timeline. */
  initialElements?: TimelineElement[];
  /** Cached composition duration paired with `initialElements` while switching compositions. */
  initialDuration?: number;
  /** When true, show `initialElements` immediately whenever live elements/manifest are cleared (e.g. composition switch). */
  preferInitialSnapshot?: boolean;
  /** Project-scoped reset boundary; soft source refreshes retain the same epoch. */
  sessionEpoch?: number;
  /** Limit automatic panel sizing without shortening the scrollable canvas. */
  autoFitRows?: number;
  /** Preferred track height, excluding the host toolbar and footer. */
  onContentHeightChange?: (height: number) => void;
  onSeek?: (time: number, options?: { keepPlaying?: boolean; follow?: boolean }) => void;
  onDrillDown?: (element: TimelineElement) => void;
  /** Picture only: takes no pointer input. Interactive content goes in renderClipOverlay. */
  renderClipContent?: (
    element: TimelineElement,
    style: { clip: string; label: string },
    context: TimelineClipRenderContext,
  ) => ReactNode;
  renderClipOverlay?: (element: TimelineElement) => ReactNode;
  onDeleteElement?: (element: TimelineElement) => Promise<void> | void;
  onSelectElement?: (element: TimelineElement | null) => void;
  /** Notification only; null when cleared. The value lives in usePlayerStore.rangeSelection. */
  onRangeSelect?: (range: TimelineTimeRange | null) => void;
  onCopyClip?: () => boolean;
  onPasteClip?: () => Promise<void>;
  onDuplicateClip?: () => Promise<boolean>;
  canPasteClip?: () => boolean;
  clipMenuItems?: (element: TimelineElement) => readonly TimelineClipMenuItem[];
  splitShortcut?: string;
  theme?: Partial<TimelineTheme>;
  showAudioEffects?: boolean;
  showKeyframes?: boolean;
  trackPadding?: TimelineTrackPadding;
  readOnly?: boolean;
  onReadOnlyPress?: () => void;
}
