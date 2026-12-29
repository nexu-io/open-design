import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { VideoFrameThumbnail } from '../components/ui/VideoFrameThumbnail';
import { ScaledPreviewThumb } from '../design/ScaledPreviewThumb';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { resourceIcon } from './ResourcePickerDialog';
import '../components/studioTemplateReveal.css';

export function ResourceShowcaseThumb({
  item,
  active = true,
  viewport,
  aspectRatio,
  children,
}: {
  item: SuperAgentResourceAttachment;
  active?: boolean;
  viewport?: { width: number; height: number };
  aspectRatio?: string;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const [imgFailed, setImgFailed] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);
  useEffect(() => {
    setImgFailed(false);
    setImgLoaded(false);
  }, [item.previewUrl]);
  const attachImg = useCallback((node: HTMLImageElement | null) => {
    if (node && node.complete && node.naturalWidth > 0) {
      setImgLoaded(true);
    }
  }, []);
  const thumbStyle = aspectRatio ? { aspectRatio } : undefined;

  if ((item.kind === 'design-template' || item.kind === 'design-project') && item.previewUrl) {
    return (
      <div className="om-sa-showcase-thumb om-sa-showcase-iframe-wrap" style={thumbStyle} aria-hidden="true">
        <ScaledPreviewThumb src={item.previewUrl} title={item.title} active={active} viewport={viewport} />
        {children}
      </div>
    );
  }

  if (item.kind === 'asset' && item.modality === 'video' && item.previewUrl) {
    return (
      <div className="om-sa-showcase-thumb" data-modality="video" style={thumbStyle} aria-hidden="true">
        <VideoFrameThumbnail key={item.previewUrl} src={item.previewUrl} fallbackLabel={t('Preview unavailable')} />
        {children}
      </div>
    );
  }

  const showImg =
    !imgFailed
    && Boolean(item.previewUrl)
    && (
      item.kind === 'motion-template'
      || item.kind === 'brand-kit'
      || item.kind === 'skill'
      || item.kind === 'design-skill'
      || (item.kind === 'asset' && item.modality === 'image')
    );

  if (showImg) {
    return (
      <div className="om-sa-showcase-thumb" style={thumbStyle} aria-hidden="true">
        <span className="om-sfr-media-shimmer" data-hidden={imgLoaded ? 'true' : undefined} aria-hidden="true" />
        <img
          ref={attachImg}
          src={item.previewUrl}
          alt=""
          loading="lazy"
          decoding="async"
          data-media-reveal="true"
          data-loaded={imgLoaded ? 'true' : 'false'}
          onLoad={() => setImgLoaded(true)}
          onError={() => setImgFailed(true)}
        />
        {children}
      </div>
    );
  }

  if (item.swatches?.length) {
    return (
      <div className="om-sa-showcase-thumb om-sa-showcase-swatches" style={thumbStyle} aria-hidden="true">
        {item.swatches.slice(0, 5).map((hex, i) => (
          <span key={`${hex}-${i}`} style={{ background: hex }} />
        ))}
        {children}
      </div>
    );
  }

  return (
    <div className="om-sa-showcase-thumb om-sa-showcase-icon-fallback" style={thumbStyle} aria-hidden="true">
      <RemixIcon name={resourceIcon(item)} size={24} />
      {children}
    </div>
  );
}
