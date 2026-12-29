import { useEffect, useRef, useState } from 'react';

export function GuideVideo({ poster, clip, active, className, label, onSecond }: {
  poster: string;
  clip: string;
  active: boolean;
  className: string;
  label?: string;
  onSecond?: (second: number | null) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const lastSecond = useRef<number | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    lastSecond.current = null;
    onSecond?.(null);
  }, [clip, onSecond]);

  useEffect(() => {
    const player = video.current;
    if (!player || failed) return;
    const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let inView = typeof IntersectionObserver === 'undefined';
    const sync = () => {
      player.defaultMuted = true;
      player.muted = true;
      const visible = active && inView && !document.hidden && !motion?.matches;
      if (visible) void player.play?.()?.catch?.(() => {});
      else player.pause?.();
    };
    const observer = typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver(([entry]) => {
          inView = Boolean(entry?.isIntersecting);
          sync();
        })
      : undefined;
    observer?.observe(player);
    document.addEventListener('visibilitychange', sync);
    motion?.addEventListener?.('change', sync);
    player.addEventListener('loadeddata', sync);
    sync();
    return () => {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', sync);
      motion?.removeEventListener?.('change', sync);
      player.removeEventListener('loadeddata', sync);
      player.pause?.();
    };
  }, [active, clip, failed]);

  if (failed) return <img src={poster} alt={label ?? ''} className={className} />;
  return <video
    key={clip}
    ref={video}
    className={className}
    poster={poster}
    src={clip}
    muted
    loop
    playsInline
    preload="metadata"
    aria-label={label}
    onTimeUpdate={onSecond && (event => {
      const second = Math.min(5, Math.max(0, Math.floor(event.currentTarget.currentTime)));
      if (second !== lastSecond.current) {
        lastSecond.current = second;
        onSecond(second);
      }
    })}
    onError={() => {
      setFailed(true);
      onSecond?.(null);
    }}
  />;
}
