import { useDramaQuotes } from './useDramaQuotes';
import { useDramaQuoteContext } from './dramaQuoteContext';
import { imageQuoteSpec } from './dramaQuoteSpecs';
import { Button } from 'open-design-ui/button';
import { Modal } from 'open-design-ui/modal';
import { useRef, useState } from 'react';
import { assetMediaUrl } from '../../../shared/asset-library';
import type { Model } from '../../../shared/gateway';
import { Tooltip } from '../components/ui/Tooltip';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { fmtUsd, type PlannedDraft } from './dramaAdHelpers';
import type { useDramaScene } from './useDramaScene';

export interface SceneActions {
  scene: ReturnType<typeof useDramaScene>;
  onSceneUpload: (files: readonly File[] | null) => void;
}

export function DramaSceneField({
  draft, scene, onSceneUpload, model, preview, submitting,
}: SceneActions & {
  draft: PlannedDraft;
  model?: Model;
  preview: (url: string) => void;
  submitting: boolean;
}) {
  const { t } = useI18n();
  const file = useRef<HTMLInputElement>(null);
  const [description, setDescription] = useState('');
  const [review, setReview] = useState<string>();
  const { scenePhoto: photo, sceneJob: job } = draft;
  const ratio = draft.aspectRatio ?? '9:16';
  const ready = photo?.status === 'ready' ? photo : undefined;
  const owner = useDramaQuoteContext();
  const scope = JSON.stringify([owner.scope, model?.id, draft.script, ratio, ready?.reference]);
  const spec = imageQuoteSpec(model, 'scene', ratio, 0);
  const quotes = useDramaQuotes(review === scope ? [spec] : []);
  const estimate = quotes.price(spec);
  const busy = submitting || photo?.status === 'uploading' || Boolean(job);
  const disabled = busy || Boolean(scene.warning) || (!description.trim() && !draft.script.trim());
  const submit = () => {
    if (disabled || review !== scope || !quotes.current()) return false;
    setReview(undefined);
    void scene.submit(description);
  };
  const charge = t('Confirm and generate');
  return (
    <div className="od-wa-product-photo od-wa-scene" data-empty={!ready}
      onDragOver={e => e.preventDefault()}
      onDrop={e => {
        e.preventDefault();
        if (!busy) onSceneUpload(Array.from(e.dataTransfer.files));
      }}>
      <input ref={file} className="od-wa-file-input" type="file" accept="image/jpeg,image/png,image/webp"
        aria-label={t('Upload scene image')} disabled={busy}
        onChange={e => {
          const files = Array.from(e.currentTarget.files ?? []);
          e.currentTarget.value = '';
          if (files.length) onSceneUpload(files);
        }} />
      {ready && (
        <Tooltip label={t('Preview scene image')}>
          <Button variant="plain" type="button" aria-label={t('Preview scene image')}
            onClick={() => preview(assetMediaUrl(ready.reference.assetId, ready.reference.versionId))}>
            <img className="od-wa-product-thumb" alt={ready.name}
              src={assetMediaUrl(ready.reference.assetId, ready.reference.versionId)} />
          </Button>
        </Tooltip>
      )}
      <div className="od-wa-product-info" aria-live="polite">
        <span className="font-medium text-text-0">{t('Fixed scene')}</span>
        {job?.status === 'generating' ? t('Generating scene image...')
          : job ? t('Result unconfirmed. Check the library before paying again.')
          : photo?.status === 'uploading' ? t('Uploading reference...')
          : photo?.status === 'invalid' ? t('Choose one JPG, PNG or WebP image up to 10 MB.')
          : photo?.status === 'failed' ? t('Replace or remove the flagged scene image.')
          : t('Use the same setting across clips.')}
      </div>
      {job?.status === 'unconfirmed' ? (
        <>
          <Button variant="ghost" size="sm" type="button" onClick={scene.check}>{t('Check status')}</Button>
          <Button variant="ghost" type="button" size="sm" onClick={scene.dismiss}>{t('Dismiss')}</Button>
        </>
      ) : !busy && (
        <div className="flex flex-wrap items-center">
          <Button variant="ghost" size="sm" type="button" icon={<RemixIcon name="upload-2-line" size={14} />}
            onClick={() => file.current?.click()}>{t('Upload scene image')}</Button>
          <Button variant="ghost" size="sm" type="button" icon={<RemixIcon name="image-line" size={14} />}
            onClick={() => setReview(scope)}>{t('Generate scene image')}</Button>
          {photo && (
            <Tooltip label={t('Remove scene image')}>
              <Button variant="ghost" type="button" size="sm" aria-label={t('Remove scene image')}
                onClick={() => onSceneUpload(null)} icon={<RemixIcon name="close-line" size={14} />} />
            </Tooltip>
          )}
        </div>
      )}
      {review === scope && (
        <Modal open title={t('Generate scene image')}
          labels={{ close: t('Close'), cancel: t('Cancel'), confirm: charge }}
          onOpenChange={open => { if (!open) setReview(undefined); }}
          onConfirm={submit}
          footer={<>
            <Button variant="ghost" type="button" onClick={() => setReview(undefined)}>{t('Cancel')}</Button>
            <Button variant="primary" type="button" disabled={disabled || quotes.loading} onClick={submit}>{charge}</Button>
          </>}>
          <label className="block">
            <span className="font-medium">{t('Scene description')}</span>
            <textarea rows={4} maxLength={1500} className="my-2 block w-full resize-y rounded-lg bg-(--motion-inset) p-2 text-text-0"
              placeholder={t('Leave blank to infer the setting from this script.')}
              value={description} onChange={e => setDescription(e.target.value)} />
          </label>
          <div>{model?.label} · {ratio} · {quotes.loading ? t('Estimating…') : estimate === undefined
            ? t('Estimate unavailable') : t('Est. {usd}', { usd: fmtUsd(estimate) })}</div>
          <div>{t('One image is billed separately. This will not start the video.')}</div>
          <div>{t('Actual charges may vary.')}</div>
          {scene.warning && <div role="alert">{scene.warning}</div>}
        </Modal>
      )}
    </div>
  );
}
