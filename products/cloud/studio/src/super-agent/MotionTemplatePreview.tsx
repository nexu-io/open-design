import { useEffect, useRef, useState } from 'react';
import { useNearViewport } from '../hooks/useNearViewport';
import { useTemplatePlaybackActive, type TemplatePlaybackStore } from '../motion/useTemplatePlayback';
import { releaseMediaElement } from '../utils/releaseMediaElement';
import { getCachedCloudDisklessMode } from '../utils/cloudRuntime';
import clips from '../../../shared/motion-hover-clips.json';

const clipKeys = new Set(clips);
const videoClass = 'pointer-events-none absolute inset-0 size-full object-cover';

// The CDN filename is the source digest. Never show a stale excerpt after a template update.
export function motionHoverClip(src: string, hosted = import.meta.env.DEV || getCachedCloudDisklessMode()) {
  if (!hosted) return undefined;
  const key = /^https:\/\/r\.open-design\.ai\/files\/([a-f0-9]{16})[a-f0-9]{48}$/.exec(src)?.[1];
  return key && clipKeys.has(key) ? `/motion-hover/${key}.mp4` : undefined;
}

export function MotionTemplatePreview({ id, src, playback, active }: {
  id: string;
  src: string;
  playback: TemplatePlaybackStore;
  active: boolean;
}) {
  const requested = useTemplatePlaybackActive(playback, id);
  return <MotionPreviewPlayer src={src} clip={motionHoverClip(src)} requested={requested} active={active} />;
}

export function MotionPreviewPlayer({ src, clip, requested, active }: {
  src: string;
  clip?: string;
  requested: boolean;
  active: boolean;
}) {
  const [container, setContainer] = useState<HTMLSpanElement | null>(null);
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  const nearby = useNearViewport(container, Boolean(active && clip && !connection?.saveData
    && window.matchMedia?.('(hover: hover) and (prefers-reduced-motion: no-preference)').matches));
  const intro = useRef<HTMLVideoElement>(null);
  const full = useRef<HTMLVideoElement>(null);
  const [introPlaying, setIntroPlaying] = useState(false);
  const [fullPlaying, setFullPlaying] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!requested) return;
    const video = intro.current;
    if (video) {
      video.currentTime = 0;
      void video.play().catch(() => {
        // fail-open: Autoplay can be blocked. The full preview is started independently below.
      });
    }
    const original = full.current!;
    let cancelled = false;
    // Align only once the full file can actually play, not when its header arrives.
    const start = () => {
      const time = video?.currentTime;
      if (time && time < original.duration) original.currentTime = time;
      void original.play().catch(() => { if (!cancelled) setFailed(true); });
    };
    original.addEventListener('canplay', start, { once: true });
    original.muted = true;
    original.src = src;
    return () => {
      cancelled = true;
      original.removeEventListener('canplay', start);
      releaseMediaElement(original);
      video?.pause();
      setIntroPlaying(false);
      setFullPlaying(false);
      setFailed(false);
    };
  }, [requested, src]);

  return <span ref={setContainer} className="pointer-events-none absolute inset-0" aria-hidden="true">
    {clip && (nearby || requested) && <video ref={intro} src={clip} muted playsInline loop preload="auto"
      className={videoClass} style={{ opacity: requested && introPlaying && !fullPlaying ? 1 : 0 }}
      onPlaying={() => setIntroPlaying(true)} />}
    {requested && <video ref={full} muted playsInline loop preload="auto" className={videoClass}
      style={{ opacity: fullPlaying ? 1 : 0 }}
      onPlaying={() => {
        intro.current?.pause();
        setFullPlaying(true);
      }}
      onError={() => setFailed(true)} />}
    {requested && !introPlaying && !fullPlaying && !failed && <span
      className="absolute right-2 top-2 size-4 animate-spin rounded-full border-2 border-white border-t-transparent shadow-sm" />}
  </span>;
}
