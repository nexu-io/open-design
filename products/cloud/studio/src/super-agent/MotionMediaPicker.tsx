import { Tooltip } from '@base-ui/react/tooltip';
import { Button } from 'open-design-ui/button';
import { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { SuperAgentResourceAttachment as Attachment } from '../../../shared/super-agent';
import { Menu, MenuItem } from '../components/ui/Menu';
import { POPUP_LAYER } from '../components/ui/floatingSurface';
import { useI18n } from '../i18n/I18n';
import { ensureActiveLocaleNamespaces } from '../i18n/messages';
import { RemixIcon } from '../icons/RemixIcons';
import { preloadableLazyWithChunkReload } from '../utils/chunkReload';
import { ResourceThumbnail, resourceKey } from './ResourcePickerDialog';
import { assetAttachments } from './composerCatalog';
import { MAX_TURN_ATTACHMENTS } from './composerUploads';
import type { motionComposerTracking } from './motionComposerTracking';
import type { MotionScene } from './motionStarterCards';
import './motionMediaPicker.css';

export const AssetPicker = preloadableLazyWithChunkReload(() =>
  Promise.all([
    import('../motion/AssetBrowser'),
    ensureActiveLocaleNamespaces(['assets']).catch(error => {
      console.warn('Motion asset picker is using fallback labels', error);
    }),
  ]).then(([module]) => ({ default: module.AssetPicker })),
);

function mediaType(item: Attachment) {
  if (item.kind === 'asset') return item.modality;
  if (item.kind === 'file') return item.mimeType?.split('/')[0];
}

export function isMotionMedia(item: Attachment) {
  const type = mediaType(item);
  return type === 'image' || type === 'video' || type === 'audio';
}

function MediaArtwork({ item, preview = false }: { item: Attachment; preview?: boolean }) {
  const [failed, setFailed] = useState(false);
  if (mediaType(item) === 'video' && item.previewUrl && !failed) {
    return (
      <video src={item.previewUrl} muted playsInline preload="metadata" autoPlay={preview} loop={preview}
        onError={() => setFailed(true)} />
    );
  }
  return <ResourceThumbnail item={item} iconSize={20} />;
}

type MediaItem = Attachment & { localIndex?: number };

// Keep the click point attached to the button when the composer scrolls.
export function pointerAnchor(event: Event, trigger?: Element) {
  if (!trigger || !(event instanceof MouseEvent) || !event.detail) return undefined;
  const rect = trigger.getBoundingClientRect();
  const x = event.clientX - rect.left;
  const y = event.clientY - rect.top;
  return {
    contextElement: trigger,
    getBoundingClientRect() {
      const { left, top } = trigger.getBoundingClientRect();
      return new DOMRect(left + x, top + y, 0, 0);
    },
  };
}

export function MotionMediaPicker({ tracking, scene, items, attachments, localFiles, onRemoveLocal, disabled, uploading, onUpload, onAddAssets, onPreview, onRemove }: {
  tracking?: ReturnType<typeof motionComposerTracking>;
  scene?: MotionScene;
  items: Attachment[];
  attachments: Attachment[];
  localFiles: File[];
  onRemoveLocal: (index: number) => void;
  disabled: boolean;
  uploading: boolean;
  onUpload: (files: File[]) => void;
  onAddAssets: (items: Attachment[]) => void;
  onPreview: (item: Attachment) => void;
  onRemove: (item: Attachment) => void;
}) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const tray = useRef<HTMLDivElement>(null);
  const [settled, setSettled] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [expandedAtMenuOpen, setExpandedAtMenuOpen] = useState<boolean | null>(null);
  const [menuAnchor, setMenuAnchor] = useState<ReturnType<typeof pointerAnchor>>();
  const [libraryOpen, setLibraryOpen] = useState(false);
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
  const upload = scene === 'explain' || scene === 'launch'
    ? { label: t('Upload product'), icon: 'box-3-line' }
    : scene === 'logo' ? { label: t('Upload logo'), icon: 'sparkling-line' }
    : scene === 'social' ? { label: t('Upload media'), icon: 'add-line' }
    : null;
  const remaining = Math.max(0, MAX_TURN_ATTACHMENTS - attachments.length - localFiles.length);

  return (
    <div ref={tray} className="om-sa-motion-media" data-open={open || undefined} data-has-items={all.length > 0 || undefined}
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
      {all.length > 0 && (
        <div className="om-sa-motion-media-list">
          {visible.map(item => (
            <div className="om-sa-motion-media-item" key={resourceKey(item)}>
              <Tooltip.Root disableHoverablePopup disabled={expandedAtMenuOpen !== null || libraryOpen}
                open={open && settled && previewId === item.id}
                onOpenChange={next => {
                  if (next) setExpanded(true);
                  setPreviewId(current => next ? item.id : current === item.id ? null : current);
                }}>
                {/* Passing over a thumbnail on the way to the corner add button should not move it. */}
                <Tooltip.Trigger delay={open ? 0 : 120} render={
                  <Button type="button" variant="plain" className="om-sa-motion-media-thumb"
                    aria-label={item.title}
                    onClick={() => {
                      if (!open) setExpanded(true);
                      else if (item.localIndex !== undefined) setPreviewId(item.id);
                      else onPreview(item);
                    }}><MediaArtwork item={item} /></Button>
                } />
                {open && settled && (
                  <Tooltip.Portal>
                    <Tooltip.Positioner side="top" sideOffset={20} collisionPadding={8} className={`${POPUP_LAYER} pointer-events-none`}>
                      <Tooltip.Popup className="om-sa-motion-media-preview">
                        <MediaArtwork item={item} preview />
                        <span>{item.title}</span>
                      </Tooltip.Popup>
                    </Tooltip.Positioner>
                  </Tooltip.Portal>
                )}
              </Tooltip.Root>
              {open && (
                <Button type="button" variant="plain" className="om-sa-motion-media-remove"
                  aria-label={t('Remove {title}', { title: item.title })}
                  disabled={uploading && item.localIndex !== undefined}
                  onClick={() => item.localIndex === undefined ? onRemove(item) : onRemoveLocal(item.localIndex)}><RemixIcon name="close-line" size={13} /></Button>
              )}
            </div>
          ))}
        </div>
      )}
      <Menu
        modal={false}
        aria-label={t('Upload media')}
        className="om-menu-panel min-w-48"
        anchor={menuAnchor}
        sideOffset={menuAnchor ? 0 : undefined}
        onOpenChange={(next, { event, trigger }) => {
          setExpandedAtMenuOpen(next ? expanded : null);
          if (next) {
            tracking?.openMedia();
            setMenuAnchor(pointerAnchor(event, trigger));
          }
        }}
        trigger={upload && !all.length ? (
          <Button type="button" variant="plain" className="om-sa-motion-media-add om-sa-motion-media-labeled"
            disabled={disabled}>
            <RemixIcon name={uploading ? 'loader-4-line' : upload.icon} size={21} />
            <span>{upload.label}</span>
          </Button>
        ) : (
          <Button type="button" variant="plain" className="om-sa-motion-media-add"
            aria-label={t('Upload media')} disabled={disabled}>
            <RemixIcon name={uploading ? 'loader-4-line' : 'add-line'} size={all.length ? 19 : 22} />
          </Button>
        )}
      >
        <MenuItem icon={<RemixIcon name="upload-2-line" size={16} />} onClick={() => { tracking?.source('local_upload'); input.current?.click(); }}>
          {t('Upload files')}
        </MenuItem>
        <MenuItem icon={<RemixIcon name="folder-open-line" size={16} />} onClick={() => { tracking?.source('asset_library'); setLibraryOpen(true); }}>
          {t('Add from asset library')}
        </MenuItem>
      </Menu>
      {libraryOpen && (
        <Suspense fallback={null}>
          <AssetPicker
            multiple
            title="Add from asset library"
            multiConfirmLabel="Add ({count})"
            maxSelect={remaining}
            attachedVersionKeys={new Set(attachments.filter(item => item.kind === 'asset').map(item => `${item.id}/${item.versionId}`))}
            busy={disabled}
            onClose={() => setLibraryOpen(false)}
            onPickMany={picks => {
              onAddAssets(assetAttachments(picks.map(({ asset, reference }) => ({
                ...asset, currentVersionId: reference.versionId,
              }))));
              setLibraryOpen(false);
            }}
          />
        </Suspense>
      )}
      <input ref={input} type="file" accept="image/*,video/*,audio/*" multiple hidden
        onChange={event => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = '';
          if (files.length) onUpload(files);
        }} />
    </div>
  );
}
