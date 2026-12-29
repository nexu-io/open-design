import { usePlayheadPosition } from './playhead';
import { useStore, type StoreApi } from 'zustand';
import { MediaThumbnail } from '@/components/common/MediaThumbnail';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import RiAnchorLine from 'open-design-ui/icons/anchor-line';
import RiAddLine from 'open-design-ui/icons/add-line';
import RiAlignItemLeftLine from 'open-design-ui/icons/align-item-left-line';
import RiArrowGoBackLine from 'open-design-ui/icons/arrow-go-back-line';
import RiArrowGoForwardLine from 'open-design-ui/icons/arrow-go-forward-line';
import RiClosedCaptioningLine from 'open-design-ui/icons/closed-captioning-line';
import RiDeleteBinLine from 'open-design-ui/icons/delete-bin-line';
import RiEyeLine from 'open-design-ui/icons/eye-line';
import RiEyeOffLine from 'open-design-ui/icons/eye-off-line';
import RiFilmLine from 'open-design-ui/icons/film-line';
import RiFullscreenLine from 'open-design-ui/icons/fullscreen-line';
import RiImageLine from 'open-design-ui/icons/image-line';
import RiMicLine from 'open-design-ui/icons/mic-line';
import RiMusic2Line from 'open-design-ui/icons/music-2-line';
import RiScissorsCutLine from 'open-design-ui/icons/scissors-cut-line';
import RiVolumeMuteLine from 'open-design-ui/icons/volume-mute-line';
import RiVolumeUpLine from 'open-design-ui/icons/volume-up-line';
import RiZoomInLine from 'open-design-ui/icons/zoom-in-line';
import RiZoomOutLine from 'open-design-ui/icons/zoom-out-line';
import { DuplicateIcon } from '@/components/common/ToolIcons';
import { Button } from 'open-design-ui/button';
import { Slider } from 'open-design-ui/slider';
import { cn } from 'open-design-ui/cn';
import { timelineThumbnailUrl } from '@shared/asset-urls';
import { api } from '@/api/client';
import { getSignedCacheVersion, subscribeSignedAssets } from '@/api/cloudAssetCache';
import { useAppStore } from '@/store/useAppStore';
import type {
  EditorSubtitleItem,
  EditorTimelineClip,
  EditorTimelineState,
  EditorTrackKind,
} from '@shared/types';
import {
  clampNum,
  computeActualContentEndSec,
  computeFitPxPerSec,
  computeRulerTickStep,
  computeTimelineDuration,
  computeZoomedPxPerSec,
  DEFAULT_TIMELINE_PX_PER_SEC,
  findSplittableClipAtTime,
  formatRulerTime,
  MAX_TIMELINE_PX_PER_SEC,
  MIN_CLIP_DURATION_SEC,
  MIN_TIMELINE_PX_PER_SEC,
  type MediaTarget,
  pxPerSecToZoomSlider,
  rippleCompactVideoTrack,
  roundSec,
  splitClipAtTime,
  zoomSliderToPxPerSec,
} from './timelineUtils';

export type EditorSelection =
  | { kind: 'clip'; id: string }
  | { kind: 'subtitle'; id: string }
  | null;

export interface EditorTimelineProps {
  timeline: EditorTimelineState;
  missingClipIds: ReadonlySet<string>;
  playhead: StoreApi<number>;
  selection: EditorSelection;
  canUndo: boolean;
  canRedo: boolean;
  isZh: boolean;
  onSelect: (selection: EditorSelection) => void;
  onChangeTimeline: (next: EditorTimelineState, recordHistory?: boolean) => void;
  onCommitSnapshot: (snapshot: EditorTimelineState, latestTimeline?: EditorTimelineState) => void;
  onUndo: () => void;
  onRedo: () => void;
  onRequestAddMedia: (track: MediaTarget) => void;
  onAddSubtitle: () => void;
}

const WAVEFORM_HEIGHTS = [8, 16, 11, 20, 14, 18, 9, 15, 19, 12, 17, 10, 16, 13, 21, 12, 18, 9, 15, 11];
const HEADER_COL_PX = 184;
const TIMELINE_PAD_LEFT = 14;

const FILTER_LABELS_ZH: Record<string, string> = {
  cinema: '电影',
  noir: '黑白',
  warm: '暖阳',
  cool: '赛博',
  vivid: '鲜明',
};

const TRANSITION_LABELS_ZH: Record<string, string> = {
  fade: '淡入',
  dissolve: '叠化',
  wipeleft: '左擦',
  wiperight: '右擦',
  slideleft: '左推',
};

export const EditorTimeline: React.FC<EditorTimelineProps> = ({
  timeline,
  missingClipIds,
  playhead,
  selection,
  canUndo,
  canRedo,
  isZh,
  onSelect,
  onChangeTimeline,
  onCommitSnapshot,
  onUndo,
  onRedo,
  onRequestAddMedia,
  onAddSubtitle,
}) => {
  const [pxPerSec, setPxPerSec] = useState(DEFAULT_TIMELINE_PX_PER_SEC);
  const [viewportWidth, setViewportWidth] = useState(0);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const subtitleTrackHidden = timeline.burnSubtitles === false;
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const activeProjectId = useAppStore((s) => s.activeProjectId);
  // Re-render timeline clip thumbnails immediately once cloud signing or renewal populates cache.
  useSyncExternalStore(subscribeSignedAssets, getSignedCacheVersion, getSignedCacheVersion);
  useEffect(() => {
    if (selection?.kind === 'clip' && missingClipIds.has(selection.id)) {
      scrollContainerRef.current?.querySelector('.otv-ve-clip.is-selected.is-missing')
        ?.scrollIntoView({ block: 'nearest', inline: 'center' });
    }
  }, [selection, missingClipIds]);
  const rulerLaneRef = useRef<HTMLDivElement>(null);
  const timelineRef = useRef(timeline);
  timelineRef.current = timeline;
  const pxPerSecRef = useRef(pxPerSec);
  pxPerSecRef.current = pxPerSec;
  const pendingAnchorRef = useRef<{ sec: number; viewportX: number } | null>(null);
  const didInitialFitRef = useRef(false);

  const contentDuration = useMemo(() => computeTimelineDuration(timeline), [timeline]);
  const actualContentEnd = useMemo(() => computeActualContentEndSec(timeline), [timeline]);
  const rulerDuration = Math.max(contentDuration + 4, 12);
  const availLaneWidth = Math.max(360, (viewportWidth || 800) - HEADER_COL_PX);
  const trackWidthPx = Math.max(
    availLaneWidth,
    Math.ceil(rulerDuration * pxPerSec) + TIMELINE_PAD_LEFT + 64,
  );

  // Measure scroll viewport width and auto-fit initial timeline once
  useEffect(() => {
    const scroller = scrollContainerRef.current;
    if (!scroller) return;

    const updateWidth = () => {
      const w = scroller.clientWidth;
      if (w > 0) {
        setViewportWidth(w);
        const latest = timelineRef.current;
        if (
          !didInitialFitRef.current &&
          (latest.clips.length > 0 || latest.subtitles.length > 0)
        ) {
          didInitialFitRef.current = true;
          const fit = computeFitPxPerSec(
            computeActualContentEndSec(latest),
            Math.max(240, w - HEADER_COL_PX - TIMELINE_PAD_LEFT),
          );
          pxPerSecRef.current = fit;
          setPxPerSec(fit);
        }
      }
    };

    updateWidth();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateWidth);
    ro.observe(scroller);
    return () => ro.disconnect();
  }, []);

  // Apply scroll anchor synchronously after pxPerSec updates
  useLayoutEffect(() => {
    const anchor = pendingAnchorRef.current;
    const scroller = scrollContainerRef.current;
    if (!anchor || !scroller) return;
    pendingAnchorRef.current = null;
    scroller.scrollLeft = Math.max(
      0,
      anchor.sec * pxPerSec + TIMELINE_PAD_LEFT - anchor.viewportX,
    );
  }, [pxPerSec]);

  const zoomTo = useCallback((nextPxPerSec: number, anchorClientX?: number) => {
    const prevPx = pxPerSecRef.current;
    const clamped = clampNum(
      Math.round(nextPxPerSec * 10) / 10,
      MIN_TIMELINE_PX_PER_SEC,
      MAX_TIMELINE_PX_PER_SEC,
    );
    const scroller = scrollContainerRef.current;
    if (scroller) {
      const rect = scroller.getBoundingClientRect();
      const laneViewportW = Math.max(100, scroller.clientWidth - HEADER_COL_PX);
      let viewportX: number;
      if (anchorClientX !== undefined) {
        viewportX = clampNum(anchorClientX - rect.left - HEADER_COL_PX, 0, laneViewportW);
      } else {
        const playheadViewportX =
          playhead.getState() * prevPx + TIMELINE_PAD_LEFT - scroller.scrollLeft;
        viewportX =
          playheadViewportX >= 0 && playheadViewportX <= laneViewportW
            ? playheadViewportX
            : laneViewportW / 2;
      }
      const existingAnchor = pendingAnchorRef.current;
      const anchorSec = existingAnchor
        ? existingAnchor.sec
        : Math.max(0, (scroller.scrollLeft + viewportX - TIMELINE_PAD_LEFT) / prevPx);
      pendingAnchorRef.current = { sec: anchorSec, viewportX };
    }
    pxPerSecRef.current = clamped;
    setPxPerSec(clamped);
  }, [playhead]);

  const handleFitAll = useCallback(() => {
    const scroller = scrollContainerRef.current;
    const availWidth = scroller
      ? Math.max(240, scroller.clientWidth - HEADER_COL_PX - TIMELINE_PAD_LEFT)
      : 720;
    const target = computeFitPxPerSec(actualContentEnd, availWidth);
    pendingAnchorRef.current = null;
    pxPerSecRef.current = target;
    setPxPerSec(target);
    if (scroller) {
      scroller.scrollLeft = 0;
    }
  }, [actualContentEnd]);

  // Native non-passive wheel handler for trackpad pinch / Ctrl+Wheel / ruler wheel / horizontal scroll
  useEffect(() => {
    const scroller = scrollContainerRef.current;
    if (!scroller) return;

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) {
        e.preventDefault();
        zoomTo(computeZoomedPxPerSec(pxPerSecRef.current, e.deltaY), e.clientX);
        return;
      }

      const targetEl = e.target instanceof HTMLElement ? e.target : null;
      if (targetEl?.closest('.otv-ve-ruler-lane')) {
        e.preventDefault();
        const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
        zoomTo(computeZoomedPxPerSec(pxPerSecRef.current, delta), e.clientX);
        return;
      }

      const hasVerticalOverflow = scroller.scrollHeight > scroller.clientHeight + 1;
      if (
        e.shiftKey ||
        (!hasVerticalOverflow && Math.abs(e.deltaY) > Math.abs(e.deltaX))
      ) {
        e.preventDefault();
        scroller.scrollLeft += e.deltaY;
      }
    };

    scroller.addEventListener('wheel', onWheel, { passive: false });
    return () => scroller.removeEventListener('wheel', onWheel);
  }, [zoomTo]);

  // Keyboard zoom shortcuts: Cmd/Ctrl + =/+, Cmd/Ctrl + -, Cmd/Ctrl + 0
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey || (!e.metaKey && !e.ctrlKey)) return;
      if (e.target instanceof HTMLElement) {
        const tag = e.target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target.isContentEditable) {
          return;
        }
      }
      if (e.key === '=' || e.key === '+') {
        e.preventDefault();
        zoomTo(pxPerSecRef.current * 1.25);
      } else if (e.key === '-') {
        e.preventDefault();
        zoomTo(pxPerSecRef.current / 1.25);
      } else if (e.key === '0') {
        e.preventDefault();
        handleFitAll();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleFitAll, zoomTo]);

  const videoClips = useMemo(
    () => timeline.clips.filter((c) => c.track === 'video').sort((a, b) => a.startSec - b.startSec),
    [timeline.clips],
  );
  const voClips = useMemo(
    () => timeline.clips.filter((c) => c.track === 'audio-vo').sort((a, b) => a.startSec - b.startSec),
    [timeline.clips],
  );
  const bgmSfxClips = useMemo(
    () =>
      timeline.clips
        .filter((c) => c.track === 'audio-bgm' || c.track === 'audio-sfx')
        .sort((a, b) => a.startSec - b.startSec),
    [timeline.clips],
  );
  const subtitles = useMemo(
    () => [...timeline.subtitles].sort((a, b) => a.startSec - b.startSec),
    [timeline.subtitles],
  );

  const selectedClip = useMemo(
    () =>
      selection?.kind === 'clip'
        ? timeline.clips.find((c) => c.id === selection.id) ?? null
        : null,
    [selection, timeline.clips],
  );

  const selectedSubtitle = useMemo(
    () =>
      selection?.kind === 'subtitle'
        ? timeline.subtitles.find((s) => s.id === selection.id) ?? null
        : null,
    [selection, timeline.subtitles],
  );

  const splittableClip = useStore(playhead, seconds =>
    findSplittableClipAtTime(timeline.clips, seconds, selectedClip?.id),
  );
  const canSplit = Boolean(splittableClip);

  const collectSnapTargets = (excludeId?: string): number[] => {
    const pts = new Set<number>([0, playhead.getState()]);
    for (const c of timeline.clips) {
      if (c.id === excludeId) continue;
      pts.add(c.startSec);
      pts.add(roundSec(c.startSec + c.durationSec));
    }
    for (const s of timeline.subtitles) {
      if (s.id === excludeId) continue;
      pts.add(s.startSec);
      pts.add(s.endSec);
    }
    return Array.from(pts);
  };

  const applySnap = (sec: number, excludeId?: string): number => {
    if (!snapEnabled) return Math.max(0, roundSec(sec));
    const thresholdSec = 10 / pxPerSec;
    const targets = collectSnapTargets(excludeId);
    let best = sec;
    let bestDist = thresholdSec;
    for (const target of targets) {
      const d = Math.abs(sec - target);
      if (d <= bestDist) {
        best = target;
        bestDist = d;
      }
    }
    return Math.max(0, roundSec(best));
  };

  // Toolbar actions
  const handleSplitSelected = () => {
    if (!splittableClip) return;
    const prevIds = new Set(timeline.clips.map((c) => c.id));
    const nextClips = splitClipAtTime(timeline.clips, splittableClip.id, playhead.getState());
    if (nextClips !== timeline.clips) {
      onChangeTimeline({ ...timeline, clips: nextClips }, true);
      const rightClip = nextClips.find((c) => !prevIds.has(c.id));
      if (rightClip) {
        onSelect({ kind: 'clip', id: rightClip.id });
      }
    }
  };

  const handleDuplicateSelected = () => {
    if (selectedClip) {
      const endTime = roundSec(selectedClip.startSec + selectedClip.durationSec);
      const dup: EditorTimelineClip = {
        ...selectedClip,
        id: `${selectedClip.id}-copy-${Date.now().toString(36).slice(-4)}`,
        startSec: endTime,
        transitionIn: 'none',
      };
      onChangeTimeline({ ...timeline, clips: [...timeline.clips, dup] }, true);
      onSelect({ kind: 'clip', id: dup.id });
    } else if (selectedSubtitle) {
      const dur = Math.max(0.5, selectedSubtitle.endSec - selectedSubtitle.startSec);
      const dup: EditorSubtitleItem = {
        ...selectedSubtitle,
        id: `sub-${Date.now().toString(36)}`,
        startSec: selectedSubtitle.endSec,
        endSec: roundSec(selectedSubtitle.endSec + dur),
      };
      onChangeTimeline({ ...timeline, subtitles: [...timeline.subtitles, dup] }, true);
      onSelect({ kind: 'subtitle', id: dup.id });
    }
  };

  const handleDeleteSelected = () => {
    if (selectedClip) {
      onChangeTimeline(
        {
          ...timeline,
          clips: timeline.clips.filter((c) => c.id !== selectedClip.id),
        },
        true,
      );
      onSelect(null);
    } else if (selectedSubtitle) {
      onChangeTimeline(
        {
          ...timeline,
          subtitles: timeline.subtitles.filter((s) => s.id !== selectedSubtitle.id),
        },
        true,
      );
      onSelect(null);
    }
  };

  const handleRippleCompact = () => {
    const compacted = rippleCompactVideoTrack(timeline.clips);
    onChangeTimeline({ ...timeline, clips: compacted }, true);
  };

  // Ruler scrubbing
  const seekFromClientX = (clientX: number, trackLaneEl: HTMLElement) => {
    const rect = trackLaneEl.getBoundingClientRect();
    const x = Math.max(0, clientX - rect.left - TIMELINE_PAD_LEFT);
    const sec = clampNum(x / pxPerSec, 0, Math.max(rulerDuration, (trackWidthPx - TIMELINE_PAD_LEFT) / pxPerSec));
    playhead.setState(roundSec(sec));
  };

  const handleRulerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const lane = rulerLaneRef.current ?? e.currentTarget;
    seekFromClientX(e.clientX, lane);

    const onMove = (ev: PointerEvent) => seekFromClientX(ev.clientX, lane);
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleTrackLanePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || e.target !== e.currentTarget) return;
    e.preventDefault();
    onSelect(null);
    const lane = e.currentTarget;
    seekFromClientX(e.clientX, lane);

    const onMove = (ev: PointerEvent) => seekFromClientX(ev.clientX, lane);
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Clip drag & trim
  const startClipDrag = (
    e: React.PointerEvent<HTMLElement>,
    clip: EditorTimelineClip,
    mode: 'move' | 'trim-left' | 'trim-right',
  ) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    onSelect({ kind: 'clip', id: clip.id });

    const startX = e.clientX;
    const snapshot = timeline;
    let latestTimeline = snapshot;
    const origStart = clip.startSec;
    const origDur = clip.durationSec;
    const origTrimStart = clip.trimStartSec ?? 0;
    const speed = clampNum(clip.speed ?? 1, 0.5, 2.0);
    const maxSourceDur =
      clip.kind === 'image'
        ? 60
        : Math.max(
            origTrimStart + origDur * speed,
            clip.sourceDurationSec ?? origTrimStart + origDur * speed,
          );
    let moved = false;

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      if (Math.abs(dx) > 2) moved = true;
      const deltaSec = dx / pxPerSec;

      const updatedClips = snapshot.clips.map((c) => {
        if (c.id !== clip.id) return c;

        if (mode === 'move') {
          const rawStart = Math.max(0, origStart + deltaSec);
          let nextStart = roundSec(rawStart);
          if (snapEnabled) {
            const thresholdSec = 10 / pxPerSec;
            const targets = collectSnapTargets(clip.id);
            let bestDist = thresholdSec;
            for (const target of targets) {
              const startDist = Math.abs(rawStart - target);
              if (startDist <= bestDist) {
                bestDist = startDist;
                nextStart = Math.max(0, roundSec(target));
              }
              const endDist = Math.abs(rawStart + origDur - target);
              if (endDist <= bestDist && target - origDur >= 0) {
                bestDist = endDist;
                nextStart = Math.max(0, roundSec(target - origDur));
              }
            }
          }
          return { ...c, startSec: nextStart };
        }

        if (mode === 'trim-left') {
          const maxShift = origDur - MIN_CLIP_DURATION_SEC;
          const minShift =
            clip.kind === 'image'
              ? Math.max(-origStart, -(60 - origDur))
              : Math.max(-origStart, -origTrimStart / speed);
          const clampedDelta = clampNum(deltaSec, minShift, maxShift);
          const snappedStart = applySnap(origStart + clampedDelta, clip.id);
          const finalDelta = clampNum(snappedStart - origStart, minShift, maxShift);
          const nextStart = roundSec(origStart + finalDelta);
          const nextDur = roundSec(origDur - finalDelta);
          const nextTrimStart =
            clip.kind === 'image'
              ? 0
              : roundSec(Math.max(0, origTrimStart + finalDelta * speed));
          return {
            ...c,
            startSec: nextStart,
            durationSec: nextDur,
            trimStartSec: nextTrimStart,
          };
        }

        // trim-right
        const maxDurBySource = Math.max(
          MIN_CLIP_DURATION_SEC,
          (maxSourceDur - origTrimStart) / speed,
        );
        const rawEnd = origStart + clampNum(origDur + deltaSec, MIN_CLIP_DURATION_SEC, maxDurBySource);
        const snappedEnd = applySnap(rawEnd, clip.id);
        const nextDur = clampNum(roundSec(snappedEnd - origStart), MIN_CLIP_DURATION_SEC, maxDurBySource);
        const nextTrimEnd = roundSec(origTrimStart + nextDur * speed);
        return {
          ...c,
          durationSec: nextDur,
          trimEndSec: nextTrimEnd,
        };
      });

      latestTimeline = { ...snapshot, clips: updatedClips };
      onChangeTimeline(latestTimeline, false);
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (moved) {
        onCommitSnapshot(snapshot, latestTimeline);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Subtitle drag & resize
  const startSubtitleDrag = (
    e: React.PointerEvent<HTMLElement>,
    sub: EditorSubtitleItem,
    mode: 'move' | 'resize-left' | 'resize-right',
  ) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    onSelect({ kind: 'subtitle', id: sub.id });

    const startX = e.clientX;
    const snapshot = timeline;
    let latestTimeline = snapshot;
    const origStart = sub.startSec;
    const origEnd = sub.endSec;
    const origDur = Math.max(0.3, origEnd - origStart);
    let moved = false;

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      if (Math.abs(dx) > 2) moved = true;
      const deltaSec = dx / pxPerSec;

      const updatedSubs = snapshot.subtitles.map((s) => {
        if (s.id !== sub.id) return s;
        if (mode === 'move') {
          const nextStart = applySnap(Math.max(0, origStart + deltaSec), sub.id);
          return {
            ...s,
            startSec: nextStart,
            endSec: roundSec(nextStart + origDur),
          };
        }
        if (mode === 'resize-left') {
          const nextStart = applySnap(
            clampNum(origStart + deltaSec, 0, origEnd - 0.3),
            sub.id,
          );
          return { ...s, startSec: Math.min(nextStart, roundSec(origEnd - 0.3)) };
        }
        const nextEnd = applySnap(
          Math.max(origStart + 0.3, origEnd + deltaSec),
          sub.id,
        );
        return { ...s, endSec: Math.max(roundSec(origStart + 0.3), nextEnd) };
      });

      latestTimeline = { ...snapshot, subtitles: updatedSubs };
      onChangeTimeline(latestTimeline, false);
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (moved) {
        onCommitSnapshot(snapshot, latestTimeline);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Track Mute toggles
  const isTrackMuted = (tracks: EditorTrackKind[]): boolean => {
    const matching = timeline.clips.filter((c) => tracks.includes(c.track));
    return matching.length > 0 && matching.every((c) => c.muted === true);
  };

  const toggleTrackMute = (tracks: EditorTrackKind[]) => {
    const nextMuted = !isTrackMuted(tracks);
    const nextClips = timeline.clips.map((c) =>
      tracks.includes(c.track) ? { ...c, muted: nextMuted } : c,
    );
    onChangeTimeline({ ...timeline, clips: nextClips }, true);
  };

  // Dynamic ruler ticks across full track width
  const { majorSec, minorDivisions } = computeRulerTickStep(pxPerSec);
  const maxTickSec = Math.max(rulerDuration, (trackWidthPx - TIMELINE_PAD_LEFT) / pxPerSec);
  const totalMajorTicks = Math.ceil(maxTickSec / majorSec);
  const ticks: number[] = [];
  const subTicks: number[] = [];
  for (let i = 0; i <= totalMajorTicks; i += 1) {
    const sec = roundSec(i * majorSec);
    ticks.push(sec);
    if (i < totalMajorTicks) {
      for (let m = 1; m < minorDivisions; m += 1) {
        const subSec = roundSec(sec + (majorSec * m) / minorDivisions);
        if (subSec <= maxTickSec) {
          subTicks.push(subSec);
        }
      }
    }
  }

  const headRef = usePlayheadPosition(playhead, pxPerSec, TIMELINE_PAD_LEFT);
  const lineRef = usePlayheadPosition(playhead, pxPerSec, HEADER_COL_PX + TIMELINE_PAD_LEFT);

  const clipLabel = (clip: EditorTimelineClip) => missingClipIds.has(clip.id)
    ? `${isZh ? '缺少素材' : 'Missing media'} · ${clip.label} (${clip.assetPath})`
    : clip.label;

  const renderAudioClip = (clip: EditorTimelineClip) => {
    const isSelected = selection?.kind === 'clip' && selection.id === clip.id;
    const widthPx = Math.max(28, Math.round(clip.durationSec * pxPerSec));
    const leftPx = TIMELINE_PAD_LEFT + Math.round(clip.startSec * pxPerSec);
    const volPct = Math.round((clip.volume ?? 1) * 100);
    const roleLabel =
      clip.track === 'audio-bgm' ? 'BGM' : clip.track === 'audio-sfx' ? 'SFX' : 'VO';

    return (
      <div
        key={clip.id}
        role="button"
        tabIndex={0}
        className={cn(
          'otv-ve-clip',
          'otv-ve-clip-audio',
          missingClipIds.has(clip.id) && 'is-missing',
          clip.track === 'audio-bgm' && 'is-bgm',
          clip.track === 'audio-sfx' && 'is-sfx',
          clip.muted && 'is-muted',
          widthPx < 72 && 'is-compact',
          isSelected && 'is-selected',
        )}
        style={{ left: leftPx, width: widthPx }}
        onPointerDown={(e) => startClipDrag(e, clip, 'move')}
        onDoubleClick={(e) => {
          e.stopPropagation();
          playhead.setState(roundSec(clip.startSec));
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelect({ kind: 'clip', id: clip.id });
          }
        }}
        title={`${clipLabel(clip)} (${clip.durationSec.toFixed(1)}s)`}
      >
        <div
          className="otv-ve-trim-handle is-left"
          onPointerDown={(e) => startClipDrag(e, clip, 'trim-left')}
          aria-hidden="true"
        />

        <div className="otv-ve-clip-body">
          <div className="otv-ve-audio-head">
            <span className="otv-ve-clip-tag">{roleLabel}</span>
            <span className="otv-ve-clip-title">{clipLabel(clip)}</span>
            <span className="otv-ve-clip-meta">
              {clip.muted ? (isZh ? '静音' : 'Muted') : `${volPct}%`}
            </span>
          </div>
          <svg
            className="otv-ve-waveform-svg"
            viewBox={`0 0 ${WAVEFORM_HEIGHTS.length * 6} 24`}
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {WAVEFORM_HEIGHTS.map((h, i) => (
              <rect
                key={i}
                x={i * 6 + 1}
                y={(24 - h) / 2}
                width={3}
                height={h}
                rx={1.5}
                fill="currentColor"
              />
            ))}
          </svg>
        </div>

        <div
          className="otv-ve-trim-handle is-right"
          onPointerDown={(e) => startClipDrag(e, clip, 'trim-right')}
          aria-hidden="true"
        />
      </div>
    );
  };

  return (
    <div className="otv-ve-timeline">
      {/* Timeline Toolbar */}
      <div className="otv-ve-tl-toolbar">
        <div className="otv-ve-tl-tools">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={!canSplit}
            icon={<RiScissorsCutLine size={13} aria-hidden="true" />}
            title={isZh ? '在播放头位置分割选中片段 (S)' : 'Split selected at playhead (S)'}
            onClick={handleSplitSelected}
          >
            <span className="otv-ve-tool-label">{isZh ? '分割' : 'Split'}</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={!selectedClip && !selectedSubtitle}
            icon={<DuplicateIcon size={13} aria-hidden="true" />}
            title={isZh ? '复制选中项' : 'Duplicate selected'}
            onClick={handleDuplicateSelected}
          >
            <span className="otv-ve-tool-label">{isZh ? '复制' : 'Duplicate'}</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={!selectedClip && !selectedSubtitle}
            icon={<RiDeleteBinLine size={13} aria-hidden="true" />}
            title={isZh ? '删除选中项 (Delete)' : 'Delete selected (Delete)'}
            onClick={handleDeleteSelected}
          >
            <span className="otv-ve-tool-label">{isZh ? '删除' : 'Delete'}</span>
          </Button>
          <span className="otv-ve-tl-divider" aria-hidden="true" />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={videoClips.length < 2}
            icon={<RiAlignItemLeftLine size={13} aria-hidden="true" />}
            title={isZh ? '紧凑对齐视频轨，消除片段间空隙' : 'Ripple close gaps on video track'}
            onClick={handleRippleCompact}
          >
            <span className="otv-ve-tool-label">{isZh ? '对齐去空隙' : 'Close Gaps'}</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            icon={<RiClosedCaptioningLine size={13} aria-hidden="true" />}
            title={isZh ? '在播放头位置添加字幕' : 'Add subtitle at playhead'}
            onClick={onAddSubtitle}
          >
            <span className="otv-ve-tool-label">{isZh ? '+ 字幕' : '+ Subtitle'}</span>
          </Button>
          <span className="otv-ve-tl-divider" aria-hidden="true" />
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={!canUndo}
            aria-label={isZh ? '撤销' : 'Undo'}
            title={isZh ? '撤销 (Cmd/Ctrl+Z)' : 'Undo (Cmd/Ctrl+Z)'}
            icon={<RiArrowGoBackLine size={13} aria-hidden="true" />}
            onClick={onUndo}
          />
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={!canRedo}
            aria-label={isZh ? '重做' : 'Redo'}
            title={isZh ? '重做 (Cmd/Ctrl+Shift+Z)' : 'Redo (Cmd/Ctrl+Shift+Z)'}
            icon={<RiArrowGoForwardLine size={13} aria-hidden="true" />}
            onClick={onRedo}
          />
        </div>

        <div className="otv-ve-tl-tools">
          <Button
            type="button"
            variant="ghost"
            className="otv-editor-toggle"
            size="sm"
            icon={<RiAnchorLine size={13} aria-hidden="true" />}
            aria-pressed={snapEnabled}
            title={isZh ? '磁吸对齐开关' : 'Toggle magnetic snapping'}
            onClick={() => setSnapEnabled((v) => !v)}
          >
            <span className="otv-ve-tool-label">{isZh ? '吸附' : 'Snap'}</span>
          </Button>
          <span className="otv-ve-tl-divider" aria-hidden="true" />
          <div className="otv-ve-zoom-box">
            <span className="otv-ve-zoom-label">{isZh ? '缩放' : 'Zoom'}</span>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={pxPerSec <= MIN_TIMELINE_PX_PER_SEC + 0.1}
              aria-label={isZh ? '缩小时间轴' : 'Zoom out timeline'}
              title={isZh ? '缩小时间轴 (Cmd/Ctrl+-)' : 'Zoom out (Cmd/Ctrl+-)'}
              icon={<RiZoomOutLine size={13} aria-hidden="true" />}
              onClick={() => zoomTo(pxPerSec / 1.35)}
            />
            <div className="otv-ve-zoom-slider">
              <Slider
                label={isZh ? '时间线缩放' : 'Timeline zoom'}
                value={pxPerSecToZoomSlider(pxPerSec)}
                min={0}
                max={100}
                step={1}
                onPreview={(next) => zoomTo(zoomSliderToPxPerSec(next))}
                onCommit={(next) => zoomTo(zoomSliderToPxPerSec(next))}
              />
            </div>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={pxPerSec >= MAX_TIMELINE_PX_PER_SEC - 0.1}
              aria-label={isZh ? '放大时间轴' : 'Zoom in timeline'}
              title={isZh ? '放大时间轴 (Cmd/Ctrl+=)' : 'Zoom in (Cmd/Ctrl+=)'}
              icon={<RiZoomInLine size={13} aria-hidden="true" />}
              onClick={() => zoomTo(pxPerSec * 1.35)}
            />
            <Button
              type="button"
              variant="ghost"
              size="xs"
              icon={<RiFullscreenLine size={12} aria-hidden="true" />}
              title={isZh ? '适配全部时间线 (Cmd/Ctrl+0)' : 'Fit entire timeline (Cmd/Ctrl+0)'}
              onClick={handleFitAll}
            >
              <span className="otv-ve-tool-label">{isZh ? '全览' : 'Fit'}</span>
            </Button>
          </div>
        </div>
      </div>

      {/* Scrollable Multitrack Canvas */}
      <div className="otv-ve-tl-scroll" ref={scrollContainerRef}>
        <div className="otv-ve-tl-grid" style={{ minWidth: HEADER_COL_PX + trackWidthPx }}>
          {/* Ruler Row */}
          <div className="otv-ve-tl-row is-ruler">
            <div className="otv-ve-track-header is-ruler">
              <span>{isZh ? '时间轴' : 'Timecode'}</span>
              <span className="otv-ve-pill-badge is-neutral">
                {actualContentEnd.toFixed(1)}s
              </span>
            </div>
            <div
              ref={rulerLaneRef}
              className="otv-ve-ruler-lane"
              style={{ width: trackWidthPx }}
              onPointerDown={handleRulerPointerDown}
            >
              {subTicks.map((subSec) => (
                <div
                  key={`sub-${subSec}`}
                  className="otv-ve-ruler-subtick"
                  style={{ left: TIMELINE_PAD_LEFT + Math.round(subSec * pxPerSec) }}
                />
              ))}
              {ticks.map((sec) => (
                <div
                  key={sec}
                  className="otv-ve-ruler-tick"
                  style={{ left: TIMELINE_PAD_LEFT + Math.round(sec * pxPerSec) }}
                >
                  <span>{formatRulerTime(sec, majorSec)}</span>
                </div>
              ))}
              <div
                className="otv-ve-playhead-head"
                ref={headRef}
                onPointerDown={(e) => {
                  if (e.button !== 0 || !rulerLaneRef.current) return;
                  e.stopPropagation();
                  e.preventDefault();
                  const lane = rulerLaneRef.current;
                  seekFromClientX(e.clientX, lane);
                  const onMove = (ev: PointerEvent) => seekFromClientX(ev.clientX, lane);
                  const onUp = () => {
                    window.removeEventListener('pointermove', onMove);
                    window.removeEventListener('pointerup', onUp);
                  };
                  window.addEventListener('pointermove', onMove);
                  window.addEventListener('pointerup', onUp);
                }}
                title={isZh ? '拖动调整播放头位置' : 'Drag playhead'}
              />
            </div>
          </div>

          {/* Track 1: V1 视频轨 */}
          <div className="otv-ve-tl-row is-video">
            <div className="otv-ve-track-header">
              <div className="otv-ve-track-title">
                <RiFilmLine size={13} aria-hidden="true" />
                <span>{isZh ? 'V1 视频轨' : 'V1 Video'}</span>
              </div>
              <div className="otv-ve-track-actions">
                <Button
                  type="button"
                  variant="ghost"
                  className="otv-editor-toggle"
                  aria-pressed={isTrackMuted(['video'])}
                  size="xs"
                  aria-label={isZh ? '视频轨静音开关' : 'Toggle video track mute'}
                  title={isZh ? '静音原片音频' : 'Mute video track audio'}
                  icon={
                    isTrackMuted(['video']) ? (
                      <RiVolumeMuteLine size={12} aria-hidden="true" />
                    ) : (
                      <RiVolumeUpLine size={12} aria-hidden="true" />
                    )
                  }
                  onClick={() => toggleTrackMute(['video'])}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  aria-label={isZh ? '添加视频或图片片段' : 'Add video or image clip'}
                  title={isZh ? '添加画面片段' : 'Add visual clip'}
                  icon={<RiAddLine size={12} aria-hidden="true" />}
                  onClick={() => onRequestAddMedia('video')}
                />
              </div>
            </div>

            <div
              className="otv-ve-track-lane is-video"
              style={{ width: trackWidthPx }}
              onPointerDown={handleTrackLanePointerDown}
            >
              {videoClips.map((clip) => {
                const isSelected = selection?.kind === 'clip' && selection.id === clip.id;
                const widthPx = Math.max(32, Math.round(clip.durationSec * pxPerSec));
                const leftPx = TIMELINE_PAD_LEFT + Math.round(clip.startSec * pxPerSec);
                const filterTag =
                  clip.filterPreset && clip.filterPreset !== 'none'
                    ? isZh
                      ? FILTER_LABELS_ZH[clip.filterPreset] ?? clip.filterPreset
                      : clip.filterPreset
                    : '';
                const transTag =
                  clip.transitionIn && clip.transitionIn !== 'none'
                    ? isZh
                      ? TRANSITION_LABELS_ZH[clip.transitionIn] ?? clip.transitionIn
                      : clip.transitionIn
                    : '';

                return (
                  <div
                    key={clip.id}
                    role="button"
                    tabIndex={0}
                    className={cn(
                      'otv-ve-clip',
                      'otv-ve-clip-video',
                      missingClipIds.has(clip.id) && 'is-missing',
                      clip.muted && 'is-muted',
                      widthPx < 72 && 'is-compact',
                      isSelected && 'is-selected',
                    )}
                    style={{ left: leftPx, width: widthPx }}
                    onPointerDown={(e) => startClipDrag(e, clip, 'move')}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      playhead.setState(roundSec(clip.startSec));
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelect({ kind: 'clip', id: clip.id });
                      }
                    }}
                    title={`${clipLabel(clip)} · ${clip.durationSec.toFixed(1)}s`}
                  >
                    <div
                      className="otv-ve-trim-handle is-left"
                      onPointerDown={(e) => startClipDrag(e, clip, 'trim-left')}
                      aria-hidden="true"
                    />

                    {transTag && (
                      <span className="otv-ve-clip-trans-chip" title={transTag}>
                        {transTag}
                      </span>
                    )}

                    <div className="otv-ve-clip-body">
                      <div className="otv-ve-clip-thumb">
                        {(() => {
                          const thumbSrc = api.getAssetFileUrl(activeProjectId, {
                            relativePath: clip.assetPath,
                            url: timelineThumbnailUrl(clip),
                            sourceProjectId: clip.sourceProjectId,
                          });
                          if (thumbSrc && clip.kind === 'image') {
                            return <MediaThumbnail src={thumbSrc} alt="" />;
                          }
                          if (thumbSrc && clip.kind === 'video' && widthPx >= 64) {
                            return <MediaThumbnail src={thumbSrc} kind="video" />;
                          }
                          return clip.kind === 'image' ? (
                            <RiImageLine size={13} aria-hidden="true" />
                          ) : (
                            <RiFilmLine size={13} aria-hidden="true" />
                          );
                        })()}
                      </div>
                      <div className="otv-ve-clip-info">
                        <span className="otv-ve-clip-title">{clipLabel(clip)}</span>
                        <div className="otv-ve-clip-badges">
                          <span className="otv-ve-clip-badge">{clip.durationSec.toFixed(1)}s</span>
                          {clip.speed && clip.speed !== 1 && (
                            <span className="otv-ve-clip-badge is-accent">{clip.speed}x</span>
                          )}
                          {filterTag && (
                            <span className="otv-ve-clip-badge is-filter">{filterTag}</span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div
                      className="otv-ve-trim-handle is-right"
                      onPointerDown={(e) => startClipDrag(e, clip, 'trim-right')}
                      aria-hidden="true"
                    />
                  </div>
                );
              })}
            </div>
          </div>

          {/* Track 2: T1 字幕轨 */}
          <div className="otv-ve-tl-row is-subtitle">
            <div className="otv-ve-track-header">
              <div className="otv-ve-track-title">
                <RiClosedCaptioningLine size={13} aria-hidden="true" />
                <span>{isZh ? 'T1 字幕轨' : 'T1 Subtitles'}</span>
              </div>
              <div className="otv-ve-track-actions">
                <Button
                  type="button"
                  variant="ghost"
                  className="otv-editor-toggle"
                  size="xs"
                  aria-label={isZh ? '显示并导出字幕' : 'Show and export subtitles'}
                  aria-pressed={!subtitleTrackHidden}
                  title={isZh ? '显示并导出字幕' : 'Show and export subtitles'}
                  icon={
                    subtitleTrackHidden ? (
                      <RiEyeOffLine size={12} aria-hidden="true" />
                    ) : (
                      <RiEyeLine size={12} aria-hidden="true" />
                    )
                  }
                  onClick={() => {
                    onChangeTimeline({ ...timeline, burnSubtitles: subtitleTrackHidden }, true);
                  }}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  aria-label={isZh ? '添加字幕' : 'Add subtitle'}
                  title={isZh ? '在播放头处添加字幕' : 'Add subtitle at playhead'}
                  icon={<RiAddLine size={12} aria-hidden="true" />}
                  onClick={onAddSubtitle}
                />
              </div>
            </div>

            <div
              className="otv-ve-track-lane is-subtitle"
              style={{ width: trackWidthPx }}
              onPointerDown={handleTrackLanePointerDown}
            >
              {subtitles.map((sub) => {
                const isSelected = selection?.kind === 'subtitle' && selection.id === sub.id;
                const dur = Math.max(0.3, sub.endSec - sub.startSec);
                const leftPx = TIMELINE_PAD_LEFT + Math.round(sub.startSec * pxPerSec);
                const widthPx = Math.max(28, Math.round(dur * pxPerSec));

                return (
                  <div
                    key={sub.id}
                    role="button"
                    tabIndex={0}
                    className={cn(
                      'otv-ve-clip',
                      'otv-ve-clip-subtitle',
                      subtitleTrackHidden && 'is-muted',
                      widthPx < 72 && 'is-compact',
                      isSelected && 'is-selected',
                    )}
                    style={{ left: leftPx, width: widthPx }}
                    onPointerDown={(e) => startSubtitleDrag(e, sub, 'move')}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      playhead.setState(roundSec(sub.startSec));
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelect({ kind: 'subtitle', id: sub.id });
                      }
                    }}
                    title={sub.text}
                  >
                    <div
                      className="otv-ve-trim-handle is-left"
                      onPointerDown={(e) => startSubtitleDrag(e, sub, 'resize-left')}
                      aria-hidden="true"
                    />
                    <div className="otv-ve-clip-body">
                      <span className="otv-ve-clip-title">{sub.text.trim() || (isZh ? '空字幕' : 'Empty subtitle')}</span>
                      <span className="otv-ve-clip-meta">{dur.toFixed(1)}s</span>
                    </div>
                    <div
                      className="otv-ve-trim-handle is-right"
                      onPointerDown={(e) => startSubtitleDrag(e, sub, 'resize-right')}
                      aria-hidden="true"
                    />
                  </div>
                );
              })}
            </div>
          </div>

          {/* Track 3: A1 配音轨 */}
          <div className="otv-ve-tl-row is-audio">
            <div className="otv-ve-track-header">
              <div className="otv-ve-track-title">
                <RiMicLine size={13} aria-hidden="true" />
                <span>{isZh ? 'A1 配音轨' : 'A1 Voiceover'}</span>
              </div>
              <div className="otv-ve-track-actions">
                <Button
                  type="button"
                  variant="ghost"
                  className="otv-editor-toggle"
                  aria-pressed={isTrackMuted(['audio-vo'])}
                  size="xs"
                  aria-label={isZh ? '配音轨静音开关' : 'Toggle voiceover track mute'}
                  title={isZh ? '静音配音轨' : 'Mute voiceover track'}
                  icon={
                    isTrackMuted(['audio-vo']) ? (
                      <RiVolumeMuteLine size={12} aria-hidden="true" />
                    ) : (
                      <RiVolumeUpLine size={12} aria-hidden="true" />
                    )
                  }
                  onClick={() => toggleTrackMute(['audio-vo'])}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  aria-label={isZh ? '添加配音素材' : 'Add voiceover clip'}
                  title={isZh ? '添加配音音频' : 'Add voiceover'}
                  icon={<RiAddLine size={12} aria-hidden="true" />}
                  onClick={() => onRequestAddMedia('audio-vo')}
                />
              </div>
            </div>

            <div
              className="otv-ve-track-lane is-audio"
              style={{ width: trackWidthPx }}
              onPointerDown={handleTrackLanePointerDown}
            >
              {voClips.map(renderAudioClip)}
            </div>
          </div>

          {/* Track 4: A2 配乐/音效轨 */}
          <div className="otv-ve-tl-row is-audio">
            <div className="otv-ve-track-header">
              <div className="otv-ve-track-title">
                <RiMusic2Line size={13} aria-hidden="true" />
                <span>{isZh ? 'A2 配乐/音效轨' : 'A2 BGM / SFX'}</span>
              </div>
              <div className="otv-ve-track-actions">
                <Button
                  type="button"
                  variant="ghost"
                  className="otv-editor-toggle"
                  aria-pressed={isTrackMuted(['audio-bgm', 'audio-sfx'])}
                  size="xs"
                  aria-label={isZh ? '配乐音效轨静音开关' : 'Toggle BGM/SFX track mute'}
                  title={isZh ? '静音配乐/音效轨' : 'Mute BGM/SFX track'}
                  icon={
                    isTrackMuted(['audio-bgm', 'audio-sfx']) ? (
                      <RiVolumeMuteLine size={12} aria-hidden="true" />
                    ) : (
                      <RiVolumeUpLine size={12} aria-hidden="true" />
                    )
                  }
                  onClick={() => toggleTrackMute(['audio-bgm', 'audio-sfx'])}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  aria-label={isZh ? '添加配乐或音效' : 'Add BGM or SFX'}
                  title={isZh ? '添加配乐或音效' : 'Add BGM or SFX'}
                  icon={<RiAddLine size={12} aria-hidden="true" />}
                  onClick={() => onRequestAddMedia('audio-bgm')}
                />
              </div>
            </div>

            <div
              className="otv-ve-track-lane is-audio"
              style={{ width: trackWidthPx }}
              onPointerDown={handleTrackLanePointerDown}
            >
              {bgmSfxClips.map(renderAudioClip)}
            </div>
          </div>

          {/* Global Playhead Needle Line */}
          <div
            className="otv-ve-playhead-line"
            ref={lineRef}
            aria-hidden="true"
          />
        </div>
      </div>
    </div>
  );
};
