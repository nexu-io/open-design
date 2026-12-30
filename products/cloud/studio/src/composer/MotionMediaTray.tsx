import { Tooltip } from '@base-ui/react/tooltip';
import { IconButton } from 'open-design-ui/icon-button';
import { useEffect, useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { resourceAttachmentKey, type SuperAgentResourceAttachment as Attachment } from '../../../shared/super-agent';
import { POPUP_LAYER } from '../components/ui/floatingSurface';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import type { MotionScene } from '../super-agent/motionStarterCards';
import { MotionMediaUpload } from './MotionMediaUpload';
import './motionMediaPicker.css';

type MediaItem = Attachment & { localIndex?: number };
const noLocalFiles: File[] = [];

function MediaArtwork({ item, preview }: { item: Attachment; preview?: boolean }) {
  const [failedUrl, setFailedUrl] = useState<string>();
  const src = item.previewUrl;
  if (src && item.kind === 'asset' && item.modality === 'video') {
    return <>
      {src !== failedUrl && <video src={src} muted playsInline preload="metadata" autoPlay={preview} loop={preview} onError={() => setFailedUrl(src)} />}
      {!preview && <span className="om-sa-motion-video-play" aria-hidden="true"><RemixIcon name="play-fill" size={17} /></span>}
    </>;
  }
  return src && src !== failedUrl
    ? <img src={src} alt="" loading="lazy" decoding="async" onError={() => setFailedUrl(src)} />
    : <RemixIcon name="image-line" size={20} />;
}

// Image generation and Agent use different upload pipelines but share one thumbnail tray.
export function MotionMediaTray({ children, artwork: Artwork = MediaArtwork, scene, slotLabel, items, localFiles = noLocalFiles, onRemoveLocal, disabled, uploading,
  libraryOpen = false, canAdd = true, onOpenMedia, onUpload, onLibrary, onPreview, onRemove }: {
  artwork?: ComponentType<{ item: Attachment; preview?: boolean }>;
  scene?: MotionScene;
  items: Attachment[];
  localFiles?: File[];
  onRemoveLocal?: (index: number) => void;
  disabled: boolean;
  uploading: boolean;
  libraryOpen?: boolean;
  children?: ReactNode;
  slotLabel?: string;
  canAdd?: boolean;
  onOpenMedia?: () => void;
  onUpload: () => void;
  onLibrary: () => void;
  onPreview?: (item: Attachment) => void;
  onRemove: (item: Attachment) => void;
}) {
  const { t } = useI18n();
  const tray = useRef<HTMLDivElement>(null);
  const [settled, setSettled] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [expandedAtMenuOpen, setExpandedAtMenuOpen] = useState<boolean | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [localItems, setLocalItems] = useState<MediaItem[]>([]);
  useEffect(() => {
    const previews = localFiles.map((file, localIndex) => {
      const url = URL.createObjectURL(file);
      return { localIndex, id: url, kind: 'file' as const, title: file.name, mimeType: file.type, previewUrl: url };
    });
    setLocalItems(previews);
    return () => previews.forEach(item => URL.revokeObjectURL(item.previewUrl));
  }, [localFiles]);
  const all: MediaItem[] = [...items, ...localItems];
  const open = (expandedAtMenuOpen ?? expanded) && all.length > 0;
  useLayoutEffect(() => {
    if (!open) {
      setSettled(false);
      return;
    }
    // Wait for the actual spread, including interrupted transitions. With
    // reduced motion there is nothing to wait for. Ignore looping media icons.
    const transitions = tray.current?.getAnimations?.({ subtree: true })
      .filter(animation => animation instanceof CSSTransition) ?? [];
    if (!transitions.length) {
      setSettled(true);
      return;
    }
    let active = true;
    void Promise.allSettled(transitions.map(animation => animation.finished)).then(() => {
      if (active) setSettled(true);
    });
    return () => { active = false; };
  }, [open]);
  const visible = open ? all : all.slice(-3);
  const upload = slotLabel ? { label: slotLabel, icon: 'add-line' } : scene === 'explain' || scene === 'launch'
    ? { label: t('Upload product'), icon: 'box-3-line' }
    : scene === 'logo' ? { label: t('Upload logo'), icon: 'sparkling-line' }
    : scene === 'social' ? { label: t('Upload media'), icon: 'add-line' }
    : null;
  return (
    <div ref={tray} className="om-sa-motion-media" data-open={open || undefined} data-settled={open && settled || undefined} data-has-items={all.length > 0 || undefined}
      onPointerLeave={event => {
        if (event.pointerType === 'mouse' && !event.currentTarget.querySelector(':focus-visible')) setExpanded(false);
      }}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setExpanded(false);
      }}
      onKeyDown={event => {
        if (event.key === 'Escape') setExpanded(false);
      }}
    >
      {children}
      {all.length > 0 && (
        <div className="om-sa-motion-media-list">
          {visible.map(item => (
            <div className="om-sa-motion-media-item" key={resourceAttachmentKey(item)}>
              <Tooltip.Root disableHoverablePopup disabled={expandedAtMenuOpen !== null || libraryOpen}
                open={open && settled && previewId === item.id}
                onOpenChange={next => {
                  if (next) setExpanded(true);
                  setPreviewId(current => next ? item.id : current === item.id ? null : current);
                }}>
                {/* Passing over a thumbnail on the way to the corner add button should not move it. */}
                <Tooltip.Trigger delay={open ? 0 : 120} render={
                  <IconButton type="button" variant="plain" className="om-sa-motion-media-thumb"
                    aria-label={item.title} icon={<Artwork item={item} />}
                    onClick={() => {
                      if (!open) setExpanded(true);
                      else if (!onPreview || item.localIndex !== undefined) setPreviewId(item.id);
                      else onPreview(item);
                    }} />
                } />
                {open && settled && (
                  <Tooltip.Portal>
                    <Tooltip.Positioner side="top" sideOffset={20} collisionPadding={8} className={`${POPUP_LAYER} pointer-events-none`}>
                      <Tooltip.Popup className="om-sa-motion-media-preview">
                        <Artwork item={item} preview />
                        <span>{item.title}</span>
                      </Tooltip.Popup>
                    </Tooltip.Positioner>
                  </Tooltip.Portal>
                )}
              </Tooltip.Root>
              {slotLabel && <span className="om-media-slot-caption">{slotLabel}</span>}
              {open && (
                <IconButton type="button" variant="plain" className="om-sa-motion-media-remove"
                  aria-label={t('Remove {title}', { title: item.title })} icon={<RemixIcon name="close-line" size={13} />}
                  disabled={uploading && item.localIndex !== undefined}
                  onClick={() => item.localIndex === undefined ? onRemove(item) : onRemoveLocal?.(item.localIndex)} />
              )}
            </div>
          ))}
        </div>
      )}
      {canAdd && <MotionMediaUpload upload={upload} hasItems={Boolean(all.length)} disabled={disabled} uploading={uploading}
        onOpen={next => {
          setExpandedAtMenuOpen(next ? expanded : null);
          if (next) onOpenMedia?.();
        }}
        onUpload={onUpload} onLibrary={onLibrary} />}
    </div>
  );
}
