import type { MotionSelectionSnapshot } from "../../../../../studio/src/motion/superAgentMotionBridge";

// Game opens Motion projects in their own Studio and has no embedded layout controls.
export const motionLayoutPresets = [] as const;

export function formatTimeShort(seconds: number): string {
  return (Number.isFinite(seconds) && seconds >= 0 ? seconds : 0).toFixed(1) + "s";
}

export function hasRichMotionSelection(snapshot: MotionSelectionSnapshot | null): boolean {
  return Boolean(snapshot && (snapshot.domSelection || snapshot.timelineClips.length ||
    snapshot.groupSelections.length || snapshot.rangeSelection || snapshot.keyframeCount));
}

export function formatMotionSelectionLabel(snapshot: MotionSelectionSnapshot | null) {
  if (!snapshot) return "Attach selection";
  const { currentTime, domSelection, groupSelections, timelineClips: clips, rangeSelection, inPoint, outPoint, duration } = snapshot;
  const time = formatTimeShort(currentTime);
  const range = (start: number, end: number) => formatTimeShort(start) + "–" + formatTimeShort(end);
  if (domSelection) {
    const extra = groupSelections.length - 1;
    return (domSelection.label || domSelection.selector) + (extra > 0 ? ` (+${extra})` : "") + " · " + time;
  }
  if (clips.length) {
    const label = clips.length === 1 ? clips[0].label : clips.length + " clips";
    const first = Math.min(...clips.map(clip => clip.start));
    const last = Math.max(...clips.map(clip => clip.start + clip.duration));
    return label + " · " + range(first, last);
  }
  if (rangeSelection) return range(rangeSelection.start, rangeSelection.end);
  if (inPoint !== null || outPoint !== null) return range(inPoint ?? 0, outPoint ?? duration);
  return duration > 0 ? time + " / " + formatTimeShort(duration) : time;
}
