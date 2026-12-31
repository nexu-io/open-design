import { Tooltip } from '@base-ui/react/tooltip';
import { Button } from 'open-design-ui/button';
import { RiCloseLine, RiImageLine } from 'open-design-ui/icons';
import { useLayoutEffect, useRef, useState } from 'react';
import { assetMediaUrl } from '../../../shared/asset-library';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { SUPER_AGENT_API } from '../../../shared/super-agent-shell';
import { useStudioPortalContainer } from '../components/ui/PortalContainer';
import { POPUP_LAYER } from '../components/ui/floatingSurface';
import { useI18n } from '../i18n/I18n';
import { MediaPreviewLightbox } from './MediaPreviewLightbox';
import { playDesignScreenshotFlight } from './designScreenshotFlight';
import { ResourceThumbImage, resourceImagePreviewUrl, resourceKey } from './ResourcePickerDialog';

export function isImageAttachment(item: SuperAgentResourceAttachment) {
  if (item.kind === 'browser-annotation') return item.annotation?.mode === 'screenshot';
  if (item.kind === 'asset') return item.modality === 'image';
  return item.kind === 'file' && (item.modality === 'image' || item.mimeType?.startsWith('image/')
    || (item.rootKey === 'upload' && /\.(?:png|jpe?g|webp|gif|avif|bmp|svg)$/i.test(item.filePath ?? item.title)));
}

function imageUrl(item: SuperAgentResourceAttachment) {
  const preview = resourceImagePreviewUrl(item);
  if (preview) return preview;
  if (item.kind === 'asset' && item.versionId) return assetMediaUrl(item.id, item.versionId);
  if (item.kind === 'file' && item.rootKey === 'upload') return `${SUPER_AGENT_API}/uploads/${encodeURIComponent(item.id)}`;
  return item.annotation?.screenshotUrl;
}

export function ImageAttachmentChip({ item, onPreview, onRemove }: {
  item: SuperAgentResourceAttachment;
  onPreview: (item: SuperAgentResourceAttachment) => void;
  onRemove?: () => void;
}) {
  const { t } = useI18n();
  const portal = useStudioPortalContainer();
  const [open, setOpen] = useState(false);
  const chipRef = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (chipRef.current) playDesignScreenshotFlight(item, chipRef.current);
  }, [item]);
  const src = imageUrl(item);
  const title = item.annotation?.comment || item.title;
  const updatedAt = item.updatedAt ?? 0;
  const trigger = (
    <Button
      variant="plain"
      type="button"
      className={onRemove ? 'om-sa-chip-main' : 'om-sa-attachment-chip'}
      data-kind={onRemove ? undefined : item.kind}
      data-image-attachment={!onRemove || undefined}
      aria-label={title}
      onClick={() => src ? setOpen(true) : onPreview(item)}
    >
      <ResourceThumbImage className="om-sa-attachment-thumb" src={src} fallback={<RiImageLine size={13} />} />
      <span>{title}</span>
    </Button>
  );
  const preview = src ? (
    <Tooltip.Root disableHoverablePopup disabled={open}>
      <Tooltip.Trigger delay={150} closeDelay={0} render={trigger} />
      <Tooltip.Portal container={portal}>
        <Tooltip.Positioner side="top" sideOffset={8} collisionPadding={8} className={`${POPUP_LAYER} pointer-events-none`}>
          <Tooltip.Popup className="om-sa-image-attachment-preview">
            <ResourceThumbImage src={src} fallback={null} />
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  ) : trigger;

  return (
    <>
      {onRemove ? (
        <span ref={chipRef} className="om-sa-attachment-chip" data-kind={item.kind} data-image-attachment>
          {preview}
          <Button variant="plain" type="button" className="om-sa-chip-remove"
            aria-label={t('Remove {title}', { title })} onClick={onRemove}>
            <RiCloseLine size={12} />
          </Button>
        </span>
      ) : preview}
      {open && src && (
        <MediaPreviewLightbox
          open={open}
          onOpenChange={setOpen}
          artifact={{ id: resourceKey(item), kind: 'asset-image', title, previewUrl: src, createdAt: updatedAt, updatedAt }}
          onOpenArtifactId={() => onPreview(item)}
        />
      )}
    </>
  );
}
