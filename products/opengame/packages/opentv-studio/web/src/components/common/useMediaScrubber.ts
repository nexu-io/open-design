import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import { clampMediaTime, computeScrubberStep } from '@/utils/mediaPlayback';

export interface UseMediaScrubberOptions {
  mediaRef: React.RefObject<HTMLMediaElement | null>;
  mediaKey: string;
  duration: number;
}

export interface UseMediaScrubberResult {
  playing: boolean;
  currentTime: number;
  scrubberStep: number;
  onSeekPreview: (next: number) => void;
  onSeekCommit: (next: number) => void;
  onSeekEnd: () => void;
}

/**
 * Drives smooth 60fps scrubber updates via requestAnimationFrame while media plays,
 * avoiding coarse ~4Hz HTML5 timeupdate aliasing and guarding active scrubbing.
 */
export function useMediaScrubber({
  mediaRef,
  mediaKey,
  duration,
}: UseMediaScrubberOptions): UseMediaScrubberResult {
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const scrubbingRef = useRef(false);
  const durationRef = useRef(duration);
  durationRef.current = duration;

  useEffect(() => {
    scrubbingRef.current = false;
    const el = mediaRef.current;
    if (!el) {
      setPlaying(false);
      setCurrentTime(0);
      return;
    }

    const getEffectiveDuration = () =>
      Number.isFinite(el.duration) && el.duration > 0 ? el.duration : durationRef.current;

    setPlaying(!el.paused && !el.ended);
    setCurrentTime(clampMediaTime(el.currentTime, getEffectiveDuration()));

    const onPlay = () => setPlaying(true);
    const onPause = () => {
      setPlaying(false);
      if (!scrubbingRef.current && !el.seeking) {
        setCurrentTime(clampMediaTime(el.currentTime, getEffectiveDuration()));
      }
    };
    const onEnded = () => {
      setPlaying(false);
      setCurrentTime(clampMediaTime(el.currentTime, getEffectiveDuration()));
    };
    const onSeeked = () => {
      if (!scrubbingRef.current) {
        setCurrentTime(clampMediaTime(el.currentTime, getEffectiveDuration()));
      }
    };
    const onTimeUpdate = () => {
      if (el.paused && !scrubbingRef.current && !el.seeking) {
        setCurrentTime(clampMediaTime(el.currentTime, getEffectiveDuration()));
      }
    };

    el.addEventListener('play', onPlay);
    el.addEventListener('pause', onPause);
    el.addEventListener('ended', onEnded);
    el.addEventListener('seeked', onSeeked);
    el.addEventListener('timeupdate', onTimeUpdate);

    return () => {
      el.removeEventListener('play', onPlay);
      el.removeEventListener('pause', onPause);
      el.removeEventListener('ended', onEnded);
      el.removeEventListener('seeked', onSeeked);
      el.removeEventListener('timeupdate', onTimeUpdate);
    };
  }, [mediaRef, mediaKey]);

  useEffect(() => {
    if (!playing) return;
    let rafId = 0;

    const tick = () => {
      const el = mediaRef.current;
      if (!el || el.paused || el.ended) return;

      if (!scrubbingRef.current && !el.seeking && Number.isFinite(el.currentTime)) {
        const effectiveDuration =
          Number.isFinite(el.duration) && el.duration > 0 ? el.duration : durationRef.current;
        const next = clampMediaTime(el.currentTime, effectiveDuration);
        setCurrentTime((prev) => (Math.abs(prev - next) >= 1e-4 ? next : prev));
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [playing, mediaRef, mediaKey]);

  const applySeek = useCallback(
    (next: number) => {
      const el = mediaRef.current;
      if (!el || !Number.isFinite(next)) return;
      const effectiveDuration =
        Number.isFinite(el.duration) && el.duration > 0 ? el.duration : durationRef.current;
      const clamped = clampMediaTime(next, effectiveDuration);
      el.currentTime = clamped;
      setCurrentTime(clamped);
    },
    [mediaRef],
  );

  const onSeekPreview = useCallback(
    (next: number) => {
      scrubbingRef.current = true;
      applySeek(next);
    },
    [applySeek],
  );

  const onSeekCommit = useCallback(
    (next: number) => {
      scrubbingRef.current = false;
      applySeek(next);
    },
    [applySeek],
  );

  const onSeekEnd = useCallback(() => {
    scrubbingRef.current = false;
  }, []);

  return {
    playing,
    currentTime,
    scrubberStep: computeScrubberStep(duration),
    onSeekPreview,
    onSeekCommit,
    onSeekEnd,
  };
}
