import type { useComposerUploads } from './useComposerUploads';
import { Button } from 'open-design-ui/button';
import { Tooltip, TooltipTrigger, TooltipContent } from 'open-design-ui/tooltip';
import { type ComponentProps } from 'react';
import { assetMediaUrl } from '../../../shared/asset-library';
import { useI18n } from '../i18n/I18n';
import { RiAddLine, RiCloseLine, RiLoader4Line, RiRepeatLine } from 'open-design-ui/icons';
import { IconButton } from 'open-design-ui/icon-button';

import type { AssetComposer, AssetDraft } from './AssetComposer';
type ReferenceProps = Pick<ComponentProps<typeof AssetComposer>,
  'draft' | 'setDraft' | 'onReference' | 'onUploadFiles' | 'uploadingReferences'> & {
  uploads: ReturnType<typeof useComposerUploads>;
  dropBlocked: boolean;
  attachableReferences: number;
  videoMediaMode: 'reference' | 'frames';
  videoSupportsEndFrame: boolean;
  videoFirstFrameItem?: AssetDraft['references'][number];
  videoLastFrameItem?: AssetDraft['references'][number];
  missingFirstFrameForEnd: boolean;
  switchVideoMediaMode: (mode: 'frames' | 'reference') => void;
  swapVideoFrames: () => void;
};

export function VideoReferencePanel({
  draft, setDraft, onReference, onUploadFiles, uploadingReferences, uploads, dropBlocked,
  attachableReferences, videoMediaMode, videoSupportsEndFrame, videoFirstFrameItem,
  videoLastFrameItem, missingFirstFrameForEnd, switchVideoMediaMode, swapVideoFrames,
}: ReferenceProps) {
  const { t } = useI18n();
  const { draggingFiles, handleReferenceDragEnter, handleReferenceDragOver, handleReferenceDragLeave, handleReferenceDrop } = uploads;
  const clearReferences = () => setDraft(current => ({ ...current, references: [] }));
  const removeReference = (target: AssetDraft['references'][number]) => setDraft(current => ({
    ...current,
    references: current.references.filter(reference => reference !== target),
  }));
  return (
    <section
      className="om-scene-source om-video-media-wrap"
      data-dragging={draggingFiles || undefined}
      data-drop-blocked={draggingFiles && dropBlocked ? 'true' : undefined}
      onDragEnter={handleReferenceDragEnter}
      onDragOver={handleReferenceDragOver}
      onDragLeave={handleReferenceDragLeave}
      onDrop={handleReferenceDrop}
    >
      <div className="om-video-mode-tabs" role="group" aria-label={t('Reference media')}>
        <Button variant="plain" className="om-video-mode-tab" aria-pressed={videoMediaMode === 'reference'} onClick={() => switchVideoMediaMode('reference')}>
          {t('Reference media')}
        </Button>
        <Button variant="plain" className="om-video-mode-tab" aria-pressed={videoMediaMode === 'frames'} onClick={() => switchVideoMediaMode('frames')}>
          {t('First & end frames')}
        </Button>
      </div>

      <div className="om-video-media-card">
        <div className="om-scene-source-header">
          <h3 className="om-eyebrow om-video-card-title">{t(videoMediaMode === 'frames' ? 'First & end frames' : 'Reference media')}</h3>
          <div className="om-video-card-actions">
            {attachableReferences > 1 && videoMediaMode === 'reference' && (
              <span className="om-eyebrow om-scene-source-count">{draft.references.length} / {attachableReferences}</span>
            )}
            {draft.references.length > 0 ? (
              <Button variant="plain" className="om-video-card-reset" onClick={clearReferences}>{t('Reset')}</Button>
            ) : (
              <span className="om-video-card-meta">{t('Optional')}</span>
            )}
          </div>
        </div>

        {videoMediaMode === 'frames' ? (
          <>
            <div className="om-video-frames-grid">
              <div className="om-video-frame-slot" data-filled={Boolean(videoFirstFrameItem) || undefined}>
                {videoFirstFrameItem ? (
                  <>
                    <Button variant="plain" className="om-video-frame-preview-btn" aria-label={t('First frame')} onClick={() => onReference('first_frame')}>
                      <img src={assetMediaUrl(videoFirstFrameItem.reference.assetId, videoFirstFrameItem.reference.versionId)} alt="" />
                      <span className="om-video-frame-scrim" aria-hidden="true" />
                      <span className="om-video-frame-tag">{t('First frame')}</span>
                    </Button>
                    <IconButton
                      variant="plain"
                      className="om-video-frame-remove"
                      aria-label={t('Remove reference: {name}', { name: videoFirstFrameItem.name })}
                      icon={<RiCloseLine size={12} />}
                      onClick={() => removeReference(videoFirstFrameItem)}
                    />
                  </>
                ) : (
                  <Button
                    variant="plain"
                    className="om-video-frame-empty-btn"
                    disabled={uploadingReferences}
                    aria-busy={uploadingReferences || undefined}
                    onClick={() => onReference('first_frame')}
                  >
                    {uploadingReferences ? <RiLoader4Line size={15} className="animate-spin motion-reduce:animate-none" /> : <RiAddLine size={15} />}
                    <span>{t('Add first frame')}</span>
                  </Button>
                )}
              </div>
              {videoSupportsEndFrame && (videoFirstFrameItem || videoLastFrameItem) && (
                <Tooltip><TooltipTrigger render={<IconButton
                    variant="plain"
                    className="om-video-frame-swap"
                    aria-label={t('Swap first and end frames')}
                    icon={<RiRepeatLine size={13} />}
                    onClick={swapVideoFrames}
                  />} /><TooltipContent positionerClassName="z-200">{t('Swap first and end frames')}</TooltipContent></Tooltip>
              )}
              {videoSupportsEndFrame || videoLastFrameItem ? (
                <div className="om-video-frame-slot" data-filled={Boolean(videoLastFrameItem) || undefined}>
                  {videoLastFrameItem ? (
                    <>
                      <Button variant="plain" className="om-video-frame-preview-btn" aria-label={t('End frame')} onClick={() => onReference('last_frame')} disabled={!videoSupportsEndFrame}>
                        <img src={assetMediaUrl(videoLastFrameItem.reference.assetId, videoLastFrameItem.reference.versionId)} alt="" />
                        <span className="om-video-frame-scrim" aria-hidden="true" />
                        <span className="om-video-frame-tag">{t(videoSupportsEndFrame ? 'End frame' : 'First frame only')}</span>
                      </Button>
                      <IconButton
                        variant="plain"
                        className="om-video-frame-remove"
                        aria-label={t('Remove reference: {name}', { name: videoLastFrameItem.name })}
                        icon={<RiCloseLine size={12} />}
                        onClick={() => removeReference(videoLastFrameItem)}
                      />
                    </>
                  ) : (
                    <Button
                      variant="plain"
                      className="om-video-frame-empty-btn"
                      disabled={uploadingReferences}
                      aria-busy={uploadingReferences || undefined}
                      onClick={() => onReference('last_frame')}
                    >
                      {uploadingReferences ? <RiLoader4Line size={15} className="animate-spin motion-reduce:animate-none" /> : <RiAddLine size={15} />}
                      <span>{t('Add end frame')}</span>
                    </Button>
                  )}
                </div>
              ) : (
                <div className="om-video-frame-slot om-video-frame-slot-soon" aria-disabled="true">
                  <RiAddLine size={14} />
                  <span>{t('End frame')}</span>
                  <small>{t('First frame only')}</small>
                </div>
              )}
            </div>
            {missingFirstFrameForEnd && (
              <p className="text-(--od-muted)" role="status">{t('Add a first frame to pair with the end frame.')}</p>
            )}
          </>
        ) : (
          <div className="om-video-ref-row">
            {draft.references.length < attachableReferences && (
              <div className="om-source-actions om-video-ref-add-wrap" role={onUploadFiles ? 'group' : undefined} tabIndex={onUploadFiles ? 0 : undefined} aria-label={onUploadFiles ? t('Drop or paste images here') : undefined}>
                <Tooltip><TooltipTrigger render={<Button
                    variant="plain"
                    className="om-compact-add-tile"
                    aria-label={t('Choose an asset')}
                    disabled={uploadingReferences}
                    aria-busy={uploadingReferences || undefined}
                    onClick={() => onReference(attachableReferences > 1 ? 'reference' : undefined)}
                  >
                    {uploadingReferences ? <RiLoader4Line size={18} className="animate-spin motion-reduce:animate-none" /> : <RiAddLine size={18} />}
                    <span className="sr-only">{t(uploadingReferences ? 'Uploading…' : 'Choose an asset')}</span>
                  </Button>} /><TooltipContent positionerClassName="z-200">{t('Choose an asset')}</TooltipContent></Tooltip>
              </div>
            )}
            {draft.references.map(item => {
              const { assetId, versionId } = item.reference;
              return (
                <div key={`${assetId}/${versionId}/${item.reference.role ?? ''}`} className="om-scene-source-file om-video-ref-thumb" title={item.name}>
                  <img src={assetMediaUrl(assetId, versionId)} alt="" />
                  <span className="sr-only">{item.name}</span>
                  <IconButton
                    variant="plain"
                    className="om-video-frame-remove"
                    aria-label={t('Remove reference: {name}', { name: item.name })}
                    icon={<RiCloseLine size={12} />}
                    onClick={() => removeReference(item)}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
