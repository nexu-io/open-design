import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useSkillPreview } from './useSkillPreview';

/** Silent hover playback with an optional fallback for previews without a poster. */
export function AssetHoverVideo({ src, className = 'om-asset-hover-video', fallback, onEnded }: {
  src: string;
  className?: string;
  fallback?: ReactNode;
  onEnded?: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false), [failed, setFailed] = useState(false);
  const videoSource = useSkillPreview(src, !failed, setFailed);
  useEffect(() => {
    const element = video.current;
    if (!element || !videoSource || failed) return;
    let cancelled = false;
    const unavailable = () => { if (!cancelled) setFailed(true); };
    const timeout = window.setTimeout(unavailable, 15000);
    const ready = () => window.clearTimeout(timeout);
    element.addEventListener('playing', ready);
    element.muted = true;
    element.src = videoSource;
    void element.play().catch(unavailable);
    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
      element.removeEventListener('playing', ready);
      element.pause();
      element.removeAttribute('src');
      element.load();
    };
  }, [videoSource, failed]);
  if (failed && fallback) return fallback;
  return <video ref={video} className={className} muted loop={!onEnded} onEnded={onEnded} playsInline preload="auto" aria-hidden="true"
    data-playing={playing && !failed || undefined}
    style={{
      visibility: playing && !failed ? 'visible' : 'hidden',
      opacity: playing && !failed ? 1 : 0,
      transition: 'opacity var(--motion-duration-normal) var(--motion-ease-out)',
    }}
    onPlaying={() => setPlaying(true)} onError={() => setFailed(true)} />;
}
