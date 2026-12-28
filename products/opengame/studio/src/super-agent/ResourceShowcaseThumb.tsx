import { useState, type ReactNode } from 'react';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { VideoFrameThumbnail } from '../components/ui/VideoFrameThumbnail';
import { ScaledPreviewThumb } from '../design/ScaledPreviewThumb';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { resourceIcon } from './ResourcePickerDialog';

export function ResourceShowcaseThumb({ item, active = true, children }: { item: SuperAgentResourceAttachment; active?: boolean; children?: ReactNode }) {
  const { t } = useI18n();
  const [imgFailed, setImgFailed] = useState(false);

  if ((item.kind === 'design-template' || item.kind === 'design-project') && item.previewUrl) {
    return (
      <div className="om-sa-showcase-thumb om-sa-showcase-iframe-wrap" aria-hidden="true">
        <ScaledPreviewThumb src={item.previewUrl} title={item.title} active={active} />
        {children}
      </div>
    );
  }

  if (item.kind === 'asset' && item.modality === 'video' && item.previewUrl) {
    return (
      <div className="om-sa-showcase-thumb" data-modality="video" aria-hidden="true">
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
      <div className="om-sa-showcase-thumb" aria-hidden="true">
        <img src={item.previewUrl} alt="" loading="lazy" decoding="async" onError={() => setImgFailed(true)} />
        {children}
      </div>
    );
  }

  if (item.swatches?.length) {
    return (
      <div className="om-sa-showcase-thumb om-sa-showcase-swatches" aria-hidden="true">
        {item.swatches.slice(0, 5).map((hex, i) => (
          <span key={`${hex}-${i}`} style={{ background: hex }} />
        ))}
        {children}
      </div>
    );
  }

  return (
    <div className="om-sa-showcase-thumb om-sa-showcase-icon-fallback" aria-hidden="true">
      <RemixIcon name={resourceIcon(item)} size={24} />
      {children}
    </div>
  );
}
