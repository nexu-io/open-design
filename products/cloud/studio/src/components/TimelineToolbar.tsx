import { Button } from "open-design-ui/button";
import { Slider } from "open-design-ui/slider";
import { TimelineBehaviorToggles } from "./TimelineBehaviorToggles";
import { TimelineTrimButtons } from "./TimelineTrimButtons";
import type { TimelineEditCallbacks } from "../player/components/timelineCallbacks";
import { MotionIcon } from "../motion/icons";
import { trackStudioClick } from "../motion/editorTracking";
import { useMvpEditor } from "../motion/StudioHost";
import { useI18n } from "../i18n/I18n";
import { memo, useEffect, useRef, type ReactNode } from "react";
import {
  useEnableKeyframes,
  isPlayheadWithinTween,
  type EnableKeyframesSession,
} from "../hooks/useEnableKeyframes";
import { computeElementPercentage, playsNear } from "../hooks/gsapShared";
import { useKeyframeKeyboard } from "../hooks/useKeyframeKeyboard";
import {
  timelineZoomPercentToSlider,
  timelineSliderToZoomPercent,
} from "../player/components/timelineZoom";
import { useTimelineZoom } from "../player/components/useTimelineZoom";
import {
  canZoomToSelectedClips,
  useShownTimelineZoomPercent,
  zoomTimelineStep,
  zoomTimelineToSelectedClips,
} from "../player/components/timelineZoomInput";
import { usePlayerStore, type TimelineElement } from "../player";
import { Tooltip } from "./ui";
import { AudioMetersIcon } from "./icons/AudioMetersIcon";
import { flatActive, flatBtn, flatDisabled, flatIdle } from "./timelineToolbarStyles";
import { TimelineHistoryButtons, type TimelineHistoryButtonsProps } from "./TimelineHistoryButtons";
import { TimelineToolPicker } from "./TimelineToolPicker";
import type { GsapAnimation } from "@hyperframes/core/gsap-parser";
import type { DomEditSelection } from "./editor/domEditingTypes";
import {
  CANVAS_SPLIT_UNSUPPORTED_MESSAGE,
  canSplitElementAt,
  isSplitTimeWithinBounds,
  isUnsplittableCanvasElement,
  selectPlayheadSplitElements,
} from "../utils/timelineElementSplit";
import { useAudioMetersVisible } from "../utils/audioMeterVisibility";
import { LinkedSelectionToggle } from "./LinkedSelectionToggle";
import { useLinkedClipPreferences } from "../utils/linkedClipPreferences";
import { useProjectHasAudio } from "../utils/audioMeterMath";
import { canAddBeatAt, addBeatAtCompositionTime } from "../utils/beatEditActions";
import { isTypingTarget } from "../utils/typingTarget";
import { keyHint, matchesKey, useStudioKeys } from "../player/components/studioShortcuts";
import type { TimelineProps } from "../player/components/TimelineTypes";
import { RiExpandHorizontalLine, RiFocus3Line, RiImageLine, RiZoomInLine, RiZoomOutLine } from "open-design-ui/icons";

interface DomEditSessionSlice extends EnableKeyframesSession {
  domEditSelection: DomEditSelection | null;
  selectedGsapAnimations: GsapAnimation[];
}

export interface TimelineToolbarProps {
  domEditSession?: DomEditSessionSlice;
  onResizeElement?: TimelineEditCallbacks["onResizeElement"];
  onSplitAtPlayhead?: (splitTime: number) => void;
  onSplitElement?: (element: TimelineElement, splitTime: number) => void;
  splitShortcut?: TimelineProps["splitShortcut"];
  history?: TimelineHistoryButtonsProps;
  showHistory?: boolean;
  showSelectAroundPlayhead?: boolean;
  showAddBeat?: boolean;
  /** Hides Add keyframe and auto-record, and turns off auto-record and the K shortcut with them. */
  showKeyframes?: boolean;
  rightActions?: ReactNode;
  leftActions?: ReactNode;
}

interface KeyframeToggleState {
  state: "active" | "inactive" | "none";
  isMotionPath: boolean;
  pathEndpoint: boolean;
  willExtend: boolean;
}

const NO_KEYFRAME_TOGGLE: KeyframeToggleState = {
  state: "none",
  isMotionPath: false,
  pathEndpoint: false,
  willExtend: false,
};

function isMotionPathEndpoint(animation: GsapAnimation | undefined, percentage: number): boolean {
  if (!animation?.keyframes) return false;
  const keyframes = animation.keyframes.keyframes;
  return [keyframes[0], keyframes.at(-1)].some(
    (keyframe) => keyframe && playsNear(animation, keyframe.percentage, percentage),
  );
}

function resolveKeyframeToggleState(
  session: DomEditSessionSlice | undefined,
  currentTime: number,
): KeyframeToggleState {
  if (!session?.domEditSelection) return NO_KEYFRAME_TOGGLE;
  const arcAnimation = session.selectedGsapAnimations.find(
    (animation) => animation.arcPath && animation.keyframes,
  );
  const animation =
    arcAnimation ??
    session.selectedGsapAnimations.find((candidate) => candidate.keyframes && !candidate.arcPath);
  if (!animation?.keyframes) return NO_KEYFRAME_TOGGLE;

  const isMotionPath = Boolean(arcAnimation);
  if (!isPlayheadWithinTween(animation, currentTime)) {
    return { state: "inactive", isMotionPath, pathEndpoint: false, willExtend: true };
  }

  const percentage = computeElementPercentage(currentTime, session.domEditSelection, animation);
  const pathEndpoint = isMotionPathEndpoint(arcAnimation, percentage);
  const active = animation.keyframes.keyframes.some((keyframe) =>
    playsNear(animation, keyframe.percentage, percentage),
  );
  return {
    state: pathEndpoint ? "none" : active ? "active" : "inactive",
    isMotionPath,
    pathEndpoint,
    willExtend: false,
  };
}

/**
 * Can this element be keyframed at all?
 *
 * An audio clip cannot. It has no box on the canvas, so there is nothing to move,
 * scale or fade — and "add a keyframe" on one seeds a tween from the position
 * properties, which produced a position lane on a track that has no position. Audio
 * is automated instead: volume and effect parameters, on their own lanes.
 */
function isKeyframeable(element: TimelineElement | undefined): boolean {
  return element?.tag !== "audio";
}

function useKeyframeToggle(session?: DomEditSessionSlice) {
  const currentTime = usePlayerStore((s) => s.currentTime);
  const selectedElementId = usePlayerStore((s) => s.selectedElementId);
  const elements = usePlayerStore((s) => s.elements);
  const sessionRef = useRef(session);
  sessionRef.current = session;

  const onToggle = useEnableKeyframes(
    sessionRef as React.RefObject<EnableKeyframesSession | undefined>,
  );

  const selected = elements.find((element) => (element.key ?? element.id) === selectedElementId);
  if (!isKeyframeable(selected)) return { ...NO_KEYFRAME_TOGGLE, onToggle: undefined };

  const toggleState = resolveKeyframeToggleState(session, currentTime);

  return {
    ...toggleState,
    onToggle: session?.domEditSelection && !toggleState.pathEndpoint ? onToggle : undefined,
  };
}

// fallow-ignore-next-line complexity
export const TimelineToolbar = memo(function TimelineToolbar({
  domEditSession,
  onSplitElement,
  onResizeElement,
  onSplitAtPlayhead,
  splitShortcut,
  history,
  showHistory = true,
  showSelectAroundPlayhead = true,
  showAddBeat = true,
  showKeyframes = true,
  rightActions,
  leftActions,
}: TimelineToolbarProps) {
  const { t } = useI18n();
  const mvp = useMvpEditor();
  showHistory = showHistory && !mvp;
  showSelectAroundPlayhead = showSelectAroundPlayhead && !mvp;
  showAddBeat = showAddBeat && !mvp;
  showKeyframes = showKeyframes && !mvp;
  const keys = useStudioKeys();
  const kf = keyHint("addKeyframe", keys);
  const autoKeyframeEnabled = usePlayerStore((s) => s.autoKeyframeEnabled);
  const setAutoKeyframeEnabled = usePlayerStore((s) => s.setAutoKeyframeEnabled);
  const thumbnailMode = usePlayerStore((s) => s.thumbnailMode);
  const setThumbnailMode = usePlayerStore((s) => s.setThumbnailMode);
  const thumbnailsVisible = thumbnailMode === "adaptive";
  const audioMetersVisible = useAudioMetersVisible((s) => s.visible);
  const setAudioMetersVisible = useAudioMetersVisible((s) => s.setVisible);
  const projectHasAudio = useProjectHasAudio();
  // Subscribe so the add-beat button reacts to playhead movement and analysis load.
  const currentTime = usePlayerStore((s) => s.currentTime);
  const beatAnalysisReady = usePlayerStore((s) => s.beatAnalysis !== null);
  // Subscribed, so the split button follows the selection, not only playhead ticks.
  const selectedElementId = usePlayerStore((s) => s.selectedElementId);
  const selectedElementIds = usePlayerStore((s) => s.selectedElementIds);
  const elements = usePlayerStore((s) => s.elements);
  const zoomDisabled = mvp && elements.length === 0;
  const canZoomSelection = canZoomToSelectedClips({
    elements,
    selectedElementId,
    selectedElementIds,
  });
  const timelineFitPps = usePlayerStore((s) => s.timelineFitPps);
  const { zoomMode, setZoomMode, setManualZoomPercent } = useTimelineZoom();
  const displayedTimelineZoomPercent = useShownTimelineZoomPercent();
  const timelineZoomLabel = `${Math.round(displayedTimelineZoomPercent)}%`;
  const showsFit = zoomMode === "fit" && displayedTimelineZoomPercent === 100;
  const {
    state: keyframeState,
    isMotionPath: keyframeIsMotionPath,
    pathEndpoint: keyframePathEndpoint,
    willExtend: keyframeWillExtend,
    onToggle: onToggleKeyframe,
  } = useKeyframeToggle(domEditSession);

  // Wire the Add keyframe shortcut the toolbar advertises. Active only when
  // there's a keyframeable selection; otherwise K stays JKL-pause in playback.
  useKeyframeKeyboard({
    enabled: showKeyframes && Boolean(onToggleKeyframe),
    onAddKeyframe: onToggleKeyframe,
  });

  useEffect(() => {
    if (!showKeyframes) setAutoKeyframeEnabled(false);
  }, [showKeyframes, setAutoKeyframeEnabled]);

  useEffect(() => {
    if (!mvp) return;
    const store = usePlayerStore.getState();
    store.setThumbnailMode("adaptive");
    useAudioMetersVisible.getState().setVisible(false);
    useLinkedClipPreferences.getState().setLinkedSelection(false);
  }, [mvp]);

  // "N" toggles timeline snapping (industry convention: Resolve/FCP).
  // Skip when typing in an input/contenteditable.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!matchesKey(e, "timelineSnap")) return;
      if (isTypingTarget(e.target)) return;
      const store = usePlayerStore.getState();
      store.setTimelineSnapEnabled(!store.timelineSnapEnabled);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div className="motion-timeline-toolbar motion-timeline-icon-controls border-b border-neutral-800/60">
      <div className="flex items-center justify-between px-2 py-0.5">
        <div className="flex items-center gap-0.5">
          {showHistory && <TimelineHistoryButtons {...history} />}
          <TimelineToolPicker showSelectAroundPlayhead={showSelectAroundPlayhead} splitShortcut={splitShortcut} />
          {/* Divider: tool-mode | editing-actions */}
          <div aria-hidden="true" className="mx-1 h-4 w-px bg-neutral-800" />
          {(onSplitAtPlayhead || onSplitElement) &&
            (() => {
              const el = elements.find((element) => (element.key ?? element.id) === selectedElementId);
              const targets = onSplitAtPlayhead
                ? selectPlayheadSplitElements({ elements, selectedElementId, selectedElementIds }, currentTime)
                : el && canSplitElementAt(el, currentTime) ? [el] : [];
              const canSplit = targets.length > 0;
              const unsplittableCanvas =
                !canSplit &&
                (el
                  ? isUnsplittableCanvasElement(el)
                  : elements.some(
                      (item) =>
                        isUnsplittableCanvasElement(item) &&
                        isSplitTimeWithinBounds(currentTime, item.start, item.duration),
                    ));
              const splitTooltip = unsplittableCanvas
                ? t(CANVAS_SPLIT_UNSUPPORTED_MESSAGE)
                : t("Split ({value0})", { value0: splitShortcut ?? keyHint("split", keys) });
              return (
                <Tooltip label={splitTooltip}>
                  <Button variant="plain"
                    type="button"
                    disabled={!canSplit}
                    aria-label={t("Split")}
                    onClick={() => {
                      if (!canSplit) return;
                      if (onSplitAtPlayhead) onSplitAtPlayhead(currentTime);
                      else if (el) onSplitElement?.(el, currentTime);
                    }}
                    className={canSplit ? flatIdle : flatDisabled}
                  >
                    <MotionIcon name="timeline-split" size={16} />
                  </Button>
                </Tooltip>
              );
            })()}
          <TimelineTrimButtons onResize={onResizeElement} />
          {leftActions}
          {!mvp && <LinkedSelectionToggle />}
          {!mvp && projectHasAudio && (
            <Tooltip label={audioMetersVisible ? t("Hide audio meters") : t("Show audio meters")}>
              <Button variant="plain"
                type="button"
                onClick={() => setAudioMetersVisible(!audioMetersVisible)}
                aria-label={t("Toggle audio meters")}
                aria-pressed={audioMetersVisible}
                className={audioMetersVisible ? flatActive : flatIdle}
              >
                <AudioMetersIcon size={16} />
              </Button>
            </Tooltip>
          )}
          {showKeyframes && (
            <>
              {/* With no keyframeable selection the button fades to disabled instead of
              unmounting, so the toolbar layout never shifts (CapCut-style). */}
              <Tooltip
                label={
                  keyframePathEndpoint
                    ? t("Motion path endpoints cannot be removed")
                    : !onToggleKeyframe
                      ? t("Select an animated element to add keyframes")
                      : keyframeIsMotionPath
                        ? keyframeWillExtend
                          ? t("Extend motion path to playhead ({kf})", { kf: kf })
                          : keyframeState === "active"
                            ? t("Remove waypoint from motion path ({kf})", { kf: kf })
                            : t("Add waypoint to motion path ({kf})", { kf: kf })
                        : keyframeState === "active"
                          ? t("Remove keyframe at playhead ({kf})", { kf: kf })
                          : keyframeState === "inactive"
                            ? keyframeWillExtend
                              ? t("Add keyframe at playhead, extends animation ({kf})", { kf: kf })
                              : t("Add keyframe at playhead ({kf})", { kf: kf })
                            : t("Add keyframe ({kf})", { kf: kf })
                }
              >
                <Button variant="plain"
                  type="button"
                  disabled={!onToggleKeyframe}
                  onClick={onToggleKeyframe}
                  aria-label={
                    keyframePathEndpoint
                      ? t("Motion path endpoint")
                      : keyframeIsMotionPath
                        ? keyframeState === "active"
                          ? t("Remove motion path waypoint")
                          : keyframeWillExtend
                            ? t("Extend motion path to playhead")
                            : t("Add motion path waypoint")
                        : keyframeState === "active"
                          ? t("Remove keyframe at playhead")
                          : t("Add keyframe at playhead")
                  }
                  className={
                    !onToggleKeyframe
                      ? flatDisabled
                      : `${flatBtn} active:scale-[0.98] hover:bg-hover ${
                          keyframeState === "active"
                            ? "text-accent-ink"
                            : keyframeState === "inactive"
                              ? "text-neutral-400 hover:text-accent-ink"
                              : "text-neutral-600 hover:text-neutral-400"
                        }`
                  }
                >
                  <svg width="16" height="16" viewBox="0 0 10 10" fill="currentColor">
                    {keyframeState === "active" ? (
                      <path d="M5 0.5L9.5 5L5 9.5L0.5 5Z" />
                    ) : (
                      <path
                        d="M5 1.2L8.8 5L5 8.8L1.2 5Z"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.2"
                      />
                    )}
                  </svg>
                </Button>
              </Tooltip>
              <Tooltip
                label={
                  autoKeyframeEnabled
                    ? t("Auto-record manual edits as keyframes (click to turn off)")
                    : t("Manual edits will not be recorded as keyframes (click to turn on)")
                }
              >
                <Button variant="plain"
                  type="button"
                  onClick={() => setAutoKeyframeEnabled(!autoKeyframeEnabled)}
                  aria-label={t("Auto-record manual edits as keyframes")}
                  aria-pressed={autoKeyframeEnabled}
                  className={`${flatBtn} active:scale-[0.98] hover:bg-hover ${
                    autoKeyframeEnabled
                      ? "text-danger-ink"
                      : "text-neutral-600 hover:text-neutral-400"
                  }`}
                >
                  <svg width="16" height="16" viewBox="0 0 10 10" fill="none">
                    {/* Same diamond outline as the Add-keyframe icon, with a
                      record-style dot inside: filled = auto-recording,
                      hollow = manual edits won't be keyframed. */}
                    <path d="M5 0.7L9.3 5L5 9.3L0.7 5Z" stroke="currentColor" strokeWidth="1" />
                    <circle
                      cx="5"
                      cy="5"
                      r="1.8"
                      fill={autoKeyframeEnabled ? "currentColor" : "none"}
                      stroke="currentColor"
                      strokeWidth="1"
                    />
                  </svg>
                </Button>
              </Tooltip>
            </>
          )}
          {(() => {
            if (!showAddBeat) return null;
            // Rendered whenever shown (CapCut-style): before beat analysis loads (or when
            // the project has no analyzed music) the button fades to a disabled
            // state instead of unmounting, so the toolbar layout never shifts.
            const canAdd = beatAnalysisReady && canAddBeatAt(currentTime);
            return (
              <Tooltip
                label={
                  !beatAnalysisReady
                    ? t("Add a music track with beat analysis to place beats")
                    : canAdd
                      ? t("Add beat at playhead")
                      : t("A beat already exists at the playhead")
                }
              >
                <Button variant="plain"
                  type="button"
                  disabled={!canAdd}
                  aria-label={t("Add beat at playhead")}
                  onClick={() => {
                    if (canAdd) addBeatAtCompositionTime(currentTime);
                  }}
                  className={
                    canAdd
                      ? `${flatBtn} text-text-2 hover:bg-hover hover:text-accent-ink active:scale-[0.98]`
                      : flatDisabled
                  }
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                    <path
                      d="M21 10C21 12.2091 16.9706 14 12 14M21 10C21 7.79086 16.9706 6 12 6C7.02944 6 3 7.79086 3 10M21 10V16C21 18.2091 16.9706 20 12 20M12 14C7.02944 14 3 12.2091 3 10M12 14V20M3 10V16C3 18.2091 7.02944 20 12 20M7 19.3264V13.3264M17 19.3264V13.3264M12 10L20 4"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </Button>
              </Tooltip>
            );
          })()}
        </div>
        <div className="flex items-center gap-0.5">
          <TimelineBehaviorToggles />
          {rightActions}
{!mvp && <>           <Tooltip
            label={
              thumbnailsVisible
                ? t("Hide thumbnails: labels only")
                : t("Show thumbnails: posters stay visible; richer previews appear on interaction")
            }
          >
            <Button variant="plain"
              type="button"
              aria-label={
                thumbnailsVisible
                  ? t("Hide thumbnails: labels only")
                  : t("Show thumbnails: posters stay visible; richer previews appear on interaction")
              }
              aria-pressed={thumbnailsVisible}
              onClick={() => setThumbnailMode(thumbnailsVisible ? "hidden" : "adaptive")}
              className={`h-7 px-2 rounded-md text-[11px] font-medium transition-colors ${
                thumbnailsVisible
                  ? "bg-studio-accent/10 text-accent-ink"
                  : "text-neutral-400 hover:bg-hover hover:text-neutral-200"
              }`}
            >
              <RiImageLine size={16} aria-hidden="true" />
            </Button>
          </Tooltip> </>}
          <Tooltip
            label={t("Zoom to selected clips ({value0})", { value0: keyHint("zoomSelection", keys) })}
            description={
              canZoomSelection
                ? t("Adjust the timeline view to fit the selected clips, making detailed edits easier.")
                : t("First select one or more clips in the timeline, then use this to fit them into view.")
            }
          >
            <Button variant="plain"
              type="button"
              disabled={!canZoomSelection}
              aria-label={
                canZoomSelection ? t("Zoom to selected clips") : t("Select a clip to zoom the timeline")
              }
              onClick={() => {
                trackStudioClick("timeline", "zoom_selection");
                zoomTimelineToSelectedClips();
              }}
              className={canZoomSelection ? flatIdle : flatDisabled}
            >
              <RiFocus3Line size={16} aria-hidden="true" />
            </Button>
          </Tooltip>
          <Tooltip
            label={t("Fit timeline to width")}
            description={t("Show the full timeline in the available width. This only changes the view, not the video duration.")}
          >
            <Button variant="plain"
              type="button"
              disabled={zoomDisabled}
              onClick={() => {
                if (zoomDisabled) return;
                trackStudioClick("timeline", "zoom_fit");
                setZoomMode("fit");
              }}
              aria-label={t("Fit timeline to width")}
              className={zoomDisabled ? flatDisabled : flatIdle}
            >
              <RiExpandHorizontalLine size={16} aria-hidden="true" />
            </Button>
          </Tooltip>
          <div
            role="group"
            aria-label={t("Timeline zoom")}
            className={mvp ? "motion-timeline-zoom mx-3 flex shrink-0 items-center gap-0" : "contents"}
          >
          <Tooltip label={t("Zoom out")}>
            <Button variant="plain"
              type="button"
              aria-label={t("Zoom out")}
              disabled={zoomDisabled}
              onClick={() => {
                if (zoomDisabled) return;
                trackStudioClick("timeline", "zoom_out");
                zoomTimelineStep("out");
              }}
              className={zoomDisabled ? flatDisabled : flatIdle}
            >
              <RiZoomOutLine size={16} aria-hidden="true" />
            </Button>
          </Tooltip>
          <Tooltip label={timelineZoomLabel} wrap>
            <span data-studio-control="timeline-zoom" className="mx-1 inline-flex w-24 items-center">
              <Slider
                label={t("Timeline zoom")}
                disabled={zoomDisabled}
                min={0}
                max={100}
                step={1}
                value={timelineZoomPercentToSlider(displayedTimelineZoomPercent, timelineFitPps)}
                onPreview={(next) => {
                  if (!zoomDisabled) {
                    setManualZoomPercent(timelineSliderToZoomPercent(next, timelineFitPps));
                  }
                }}
                onCommit={(next) => {
                  if (!zoomDisabled) {
                    setManualZoomPercent(timelineSliderToZoomPercent(next, timelineFitPps));
                  }
                }}
                className="w-full data-disabled:cursor-not-allowed data-disabled:opacity-50"
              />
            </span>
          </Tooltip>
          <Tooltip label={t("Zoom in")}>
            <Button variant="plain"
              type="button"
              aria-label={t("Zoom in")}
              disabled={zoomDisabled}
              onClick={() => {
                if (zoomDisabled) return;
                trackStudioClick("timeline", "zoom_in");
                zoomTimelineStep("in");
              }}
              className={zoomDisabled ? flatDisabled : flatIdle}
            >
              <RiZoomInLine size={16} aria-hidden="true" />
            </Button>
          </Tooltip>
          </div>
          {/* The compact MVP keeps zoom controls without a numeric readout. */}
          {!mvp && <span
            className="ml-1 w-[38px] text-right font-mono text-[11px] tabular-nums text-neutral-500 select-none"
            aria-label={t("Timeline zoom level")}
          >
            {showsFit ? t("Fit") : timelineZoomLabel}
          </span>}
        </div>
      </div>
    </div>
  );
});
