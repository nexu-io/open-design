import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { productMediaUrl } from '../../api/transport';

export function TemplateCoverImage({
  src,
  alt = '',
  objectPosition,
  loading = 'lazy',
  placeholder = null,
  fallback = null,
}: {
  src: string;
  alt?: string;
  objectPosition?: string;
  loading?: 'lazy' | 'eager';
  placeholder?: ReactNode;
  fallback?: ReactNode;
}) {
  const resolvedSrc = productMediaUrl(src);
  const imgRef = useRef<HTMLImageElement>(null);
  const [result, setResult] = useState<{ src: string; state: 'portrait' | 'landscape' | 'failed' }>();
  const state = result?.src === resolvedSrc ? result.state : undefined;
  const portrait = state === 'portrait';

  const showCover = useCallback((image: HTMLImageElement) => {
    const state = image.naturalHeight > image.naturalWidth * 1.08 ? 'portrait' : 'landscape';
    setResult({ src: resolvedSrc, state });
  }, [resolvedSrc]);

  // Cached covers can finish before React attaches the load handler.
  useLayoutEffect(() => {
    const image = imgRef.current;
    if (image?.complete && image.naturalWidth > 0) showCover(image);
  }, [showCover]);

  if (state === 'failed') {
    return <>{fallback}</>;
  }

  return (
    <>
      {!state && placeholder}
      {portrait && (
        <img src={resolvedSrc} alt="" aria-hidden="true" className="otv-cover-blur" loading={loading} />
      )}
      <img
        key={resolvedSrc}
        ref={imgRef}
        src={resolvedSrc}
        alt={alt}
        className={portrait ? 'otv-cover-portrait' : undefined}
        style={portrait ? undefined : { objectPosition }}
        loading={loading}
        onLoad={(event) => showCover(event.currentTarget)}
        onError={() => setResult({ src: resolvedSrc, state: 'failed' })}
      />
    </>
  );
}
