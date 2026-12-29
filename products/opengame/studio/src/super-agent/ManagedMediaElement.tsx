import { useEffect, useRef } from 'react';
import { releaseMediaElement } from '../utils/releaseMediaElement';

export function ManagedMediaElement({
  kind,
  src,
  onError,
  onCanPlay,
}: {
  kind: 'video' | 'audio';
  src: string;
  onError?: () => void;
  onCanPlay?: () => void;
}) {
  const ref = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    // Attach the source after the previous effect has released the player.
    element.setAttribute('src', src);
    element.load();
    return () => releaseMediaElement(element);
  }, [src, kind]);
  return kind === 'video'
    ? <video ref={ref} controls playsInline onError={onError} onCanPlay={onCanPlay} onLoadedData={onCanPlay} />
    : <audio ref={ref} controls />;
}
