import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { flushSync } from 'react-dom';
import { Button } from 'open-design-ui/button';
import RiPlayFill from 'open-design-ui/icons/play-fill';
import { MediaThumbnail } from './MediaThumbnail';

export function useInlineVideo(src: string, reviewing = false) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [active, setActive] = useState('');
  const mounted = !!src && active === src;
  const resume = useRef(0);

  useEffect(() => {
    resume.current = 0;
    setActive('');
  }, [src]);

  useEffect(() => {
    const video = videoRef.current;
    if (!mounted || !video) return;
    let timer: number;
    const cancel = () => window.clearTimeout(timer);
    const idle = () => {
      cancel();
      if (video.paused) timer = window.setTimeout(() => {
        // Keep a selected cut readable during a long pause. Deselection restarts idle cleanup.
        if (reviewing && video.textTracks[0]?.activeCues?.length) return;
        if (video.paused) {
          resume.current = video.ended ? 0 : video.currentTime;
          setActive('');
        }
      }, 15_000);
    };
    video.addEventListener('play', cancel);
    video.addEventListener('pause', idle);
    video.addEventListener('seeking', idle);
    idle();
    return () => {
      cancel();
      video.removeEventListener('play', cancel);
      video.removeEventListener('pause', idle);
      video.removeEventListener('seeking', idle);
      if (!video.isConnected) {
        video.pause();
        video.removeAttribute('src');
        video.load();
      }
    };
  }, [mounted, src, reviewing]);

  function ensurePlayer() {
    if (!videoRef.current) {
      // Keep play() within the user gesture and allow the first scrub to seek.
      flushSync(() => setActive(src));
      const video = videoRef.current as HTMLVideoElement | null;
      if (video && resume.current) video.currentTime = resume.current;
    }
    return videoRef.current;
  }

  function togglePlay(event: MouseEvent) {
    event.stopPropagation();
    const video = ensurePlayer();
    if (!video) return;
    if (video.paused) void video.play().catch(() => {});
    else video.pause();
  }

  return { videoRef, mounted, ensurePlayer, togglePlay };
}

interface Props {
  src: string;
  label: string;
  className?: string;
  muted?: boolean;
  loop?: boolean;
}

export function InlineVideo({ src, label, className, muted, loop }: Props) {
  const { videoRef, mounted, togglePlay } = useInlineVideo(src);
  if (mounted) return (
    <video ref={videoRef} src={src} className={className} controls playsInline muted={muted} loop={loop} />
  );
  return (
    <>
      <MediaThumbnail src={src} kind="video" hasPlayButton className={className} onClick={togglePlay} />
      <Button variant="ghost" aria-label={label} icon={<RiPlayFill size={18} />} onClick={togglePlay}
        style={{ position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)' }} />
    </>
  );
}
