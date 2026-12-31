import { MotionMediaTray } from '../composer/MotionMediaTray';
import { Suspense, useRef, useState } from 'react';
import type { SuperAgentResourceAttachment as Attachment } from '../../../shared/super-agent';
import { ensureActiveLocaleNamespaces } from '../i18n/messages';
import { preloadableLazyWithChunkReload } from '../utils/chunkReload';
import { ResourceThumbnail } from './ResourcePickerDialog';
import { assetAttachments } from './composerCatalog';
import { MAX_TURN_ATTACHMENTS } from './composerUploads';
import type { motionComposerTracking } from './motionComposerTracking';
import type { MotionScene } from './motionStarterCards';
import { isMotionMedia } from './useMotionPreviewTracking';
export { isMotionMedia };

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

const noLocalFiles: File[] = [];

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

export function MotionMediaPicker({ tracking, scene, accept = 'image/*,video/*,audio/*', items, attachments, localFiles = noLocalFiles, onRemoveLocal, disabled, uploading, onUpload, onAddAssets, onPreview, onRemove }: {
  tracking?: ReturnType<typeof motionComposerTracking>;
  scene?: MotionScene;
  accept?: string;
  items: Attachment[];
  attachments: Attachment[];
  localFiles?: File[];
  onRemoveLocal: (index: number) => void;
  disabled: boolean;
  uploading: boolean;
  onUpload: (files: File[]) => void;
  onAddAssets: (items: Attachment[]) => void;
  onPreview: (item: Attachment) => void;
  onRemove: (item: Attachment) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const remaining = Math.max(0, MAX_TURN_ATTACHMENTS - attachments.length - localFiles.length);

  return (
    <>
      <MotionMediaTray artwork={MediaArtwork} scene={scene} items={items} localFiles={localFiles} onRemoveLocal={onRemoveLocal}
        disabled={disabled} uploading={uploading} libraryOpen={libraryOpen}
        onOpenMedia={() => tracking?.openMedia()}
        onUpload={() => { tracking?.source('local_upload'); input.current?.click(); }}
        onLibrary={() => { tracking?.source('asset_library'); setLibraryOpen(true); }}
        onPreview={onPreview} onRemove={onRemove}>
        <input ref={input} type="file" accept={accept || undefined} multiple hidden
          onChange={event => {
            const files = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = '';
            if (files.length) onUpload(files);
          }} />
      </MotionMediaTray>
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
    </>
  );
}
