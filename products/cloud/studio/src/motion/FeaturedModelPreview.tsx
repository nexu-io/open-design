import { useEffect, useRef, useState } from 'react';
import { useNearViewport } from '../hooks/useNearViewport';
import { releaseMediaElement } from '../utils/releaseMediaElement';
import { BrandLogo } from '../../../packages/design-system/react/BrandLogo';
import './seedanceCover.css';

export function FeaturedModelPreview({ active, poster, src, posterClassName, videoClassName, eager }: {
  active: boolean;
  poster: string;
  src: string;
  posterClassName: string;
  videoClassName: string;
  eager?: boolean;
}) {
  const [posterElement, setPosterElement] = useState<HTMLImageElement | null>(null);
  const inView = useNearViewport(posterElement, '0px');
  const playing = active && inView;
  const videoRef = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = videoRef.current;
    if (!playing || !video) return;
    video.src = src;
    return () => releaseMediaElement(video);
  }, [playing, src]);

  return <>
    <img ref={setPosterElement} className={posterClassName} src={poster} alt="" decoding="async" loading={eager ? 'eager' : 'lazy'} />
    {playing && <video ref={videoRef} className={videoClassName} poster={poster} autoPlay loop muted playsInline preload="metadata" aria-hidden="true" />}
  </>;
}

export function SeedanceCover({ wordmark, compactBrand = true, ...preview }: {
  active: boolean;
  poster: string;
  src: string;
  wordmark: string;
  compactBrand?: boolean;
  eager?: boolean;
}) {
  return <>
    <FeaturedModelPreview {...preview} posterClassName="om-home-seedance-art" videoClassName="om-home-seedance-video" />
    <span className="om-home-seedance-lockup" aria-hidden="true">
      <span className="om-home-seedance-brand">
        <BrandLogo variant="editor" compact={compactBrand} />
      </span>
      <img className="om-home-seedance-wordmark" src={wordmark} alt="" decoding="async" loading={preview.eager ? 'eager' : 'lazy'} />
    </span>
  </>;
}
