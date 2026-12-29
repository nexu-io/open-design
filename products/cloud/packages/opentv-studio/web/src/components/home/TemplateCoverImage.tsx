import { useEffect, useRef, useState, type ReactNode } from 'react';
import { productMediaUrl } from '../../api/transport';

export function TemplateCoverImage({
  src,
  alt = '',
  objectPosition,
  loading = 'lazy',
  fallback = null,
}: {
  src: string;
  alt?: string;
  objectPosition?: string;
  loading?: 'lazy' | 'eager';
  fallback?: ReactNode;
}) {
  const resolvedSrc = productMediaUrl(src);
  const imgRef = useRef<HTMLImageElement>(null);
  const [portraitSrc, setPortraitSrc] = useState<string | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const portrait = portraitSrc === resolvedSrc;
  const failed = failedSrc === resolvedSrc;

  useEffect(() => {
    const el = imgRef.current;
    if (el?.complete && el.naturalWidth > 0 && el.naturalHeight > el.naturalWidth * 1.08) {
      setPortraitSrc(resolvedSrc);
    }
  }, [resolvedSrc]);

  if (failed) {
    return <>{fallback}</>;
  }

  return (
    <>
      {portrait && (
        <img src={resolvedSrc} alt="" aria-hidden="true" className="otv-cover-blur" loading={loading} />
      )}
      <img
        ref={imgRef}
        src={resolvedSrc}
        alt={alt}
        className={portrait ? 'otv-cover-portrait' : undefined}
        style={portrait ? undefined : { objectPosition }}
        loading={loading}
        onLoad={(e) => {
          const el = e.currentTarget;
          if (el.naturalWidth > 0 && el.naturalHeight > el.naturalWidth * 1.08) {
            setPortraitSrc(resolvedSrc);
          }
        }}
        onError={() => setFailedSrc(resolvedSrc)}
      />
    </>
  );
}
