import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { useRef, useState, type ClipboardEvent } from 'react';
import { assetMediaUrl } from '../../../shared/asset-library';
import { MAX_DRAMA_TARGET_SEC, MIN_DRAMA_TARGET_SEC } from '../../../shared/drama-ad-target';
import { DRAMA_VISUAL_LIMITS } from '../../../shared/workflow-apps';
import { Select } from '../components/ui/Select';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import type { DraftProductPhoto, DraftScriptItem } from './dramaAdHelpers';
import { readDramaPhoto } from './uploadDramaReference';

export type PhotoUpdate = (update: (photos: readonly DraftProductPhoto[]) => readonly DraftProductPhoto[]) => void;

export function VisualReferences({ photos, update, disabled, preview, label, value, onChange, placeholder, maxChars, onSignIn, pinnedScene, onRemoveScene, chooseTargets, allowReferences = true }: {
  photos: readonly DraftProductPhoto[];
  update: PhotoUpdate;
  disabled: boolean;
  preview: (url: string) => void;
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  maxChars: number;
  allowReferences?: boolean;
  onSignIn?: () => void;
  pinnedScene?: DraftProductPhoto;
  onRemoveScene?: () => void;
  chooseTargets?: boolean;
}) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const [overflow, setOverflow] = useState(false);
  const add = (files: File[]) => {
    if (!files.length || disabled || !allowReferences) return;
    if (onSignIn) return onSignIn();
    if (files.length + photos.length > DRAMA_VISUAL_LIMITS.maxReferences) return setOverflow(true);
    setOverflow(false);
    const pending = files.map(() => ({ status: 'uploading' as const, controller: new AbortController() }));
    update(current => [...current, ...pending]);
    // Reserve numbered slots before uploading. Completion order must not change the prompt's image numbers.
    files.forEach((file, index) => {
      const slot = pending[index];
      void readDramaPhoto(file, slot.controller.signal).then(result => {
        if (!slot.controller.signal.aborted) update(current => current.map(photo => photo === slot ? result : photo));
      });
    });
  };
  const paste = (event: ClipboardEvent) => {
    const files = Array.from(event.clipboardData.files);
    if (!files.length) return;
    event.preventDefault();
    add(files);
  };
  return (
    <div className="od-wa-visual" onPaste={paste} onDragOver={event => event.preventDefault()}
      onDrop={event => { event.preventDefault(); add(Array.from(event.dataTransfer.files)); }}>
      <label>
        <span className="od-wa-field-lbl">{label}</span>
        <textarea className="od-wa-textarea-sm" rows={3} maxLength={maxChars} value={value}
          disabled={disabled} placeholder={placeholder} onChange={event => onChange(event.target.value)} />
      </label>
      {allowReferences && <div className="od-wa-ref-list">
        {photos.map((photo, i) => {
          const name = t('Image {n}', { n: i + 1 });
          return (
            <div key={i} className="od-wa-ref-item">
              {photo.status === 'ready' ? (
                <Button variant="plain" type="button" size="sm" aria-label={t('Preview {name}', { name }, 'reference image')}
                  onClick={() => preview(assetMediaUrl(photo.reference.assetId, photo.reference.versionId))}>
                  <img className="od-wa-product-thumb" src={assetMediaUrl(photo.reference.assetId, photo.reference.versionId)} alt={photo.name} />
                  {name}
                </Button>
              ) : photo.status === 'unavailable' ? (
                <span role="status">{name} · {t('Scene image')} · {t('Unavailable')}</span>
              ) : photo.status === 'failed' && !photo.name ? (
                <span role="status">{name} · {t('Unavailable')}</span>
              ) : <span role="status">{name} · {photo.status === 'uploading' ? t('Uploading reference...') : t('Upload failed')}</span>}
              {chooseTargets && photo.status === 'ready' && (
                <Select label={t('Use for Image {n}', { n: i + 1 })} value={photo.target ?? 'unset'} disabled={disabled}
                  options={[
                    { value: 'unset', label: t('Choose use'), disabled: true },
                    { value: 'turnaround', label: t('Character / style') },
                    { value: 'scene', label: t('Scene image'), disabled: Boolean(pinnedScene) },
                  ]}
                  onCommit={target => {
                    if (target !== 'turnaround' && target !== 'scene') return;
                    update(current => current.map(p => p === photo ? { ...photo, target } : p));
                  }} />
              )}
              <Button type="button" size="sm" variant="ghost" aria-label={t('Remove {name}', { name })}
                icon={<RemixIcon name="close-line" size={14} />} disabled={disabled} onClick={() => {
                  if (photo.status === 'uploading') photo.controller.abort();
                  update(current => current.filter(p => p !== photo));
                  setOverflow(false);
                }} />
            </div>
          );
        })}
        {pinnedScene && (
          <div className="od-wa-ref-item">
            {pinnedScene.status === 'ready' ? (
              <Button type="button" size="sm" variant="plain" aria-label={t('Preview scene image')}
                onClick={() => preview(assetMediaUrl(pinnedScene.reference.assetId, pinnedScene.reference.versionId))}>
                <img className="od-wa-product-thumb" alt="" src={assetMediaUrl(pinnedScene.reference.assetId, pinnedScene.reference.versionId)} />
                {t('Scene image')}
              </Button>
            ) : <span role="status">{pinnedScene.status === 'uploading'
              ? t('Uploading reference...') : <>{t('Scene image')} · {t('Unavailable')}</>}</span>}
            <Button type="button" size="sm" variant="ghost" aria-label={t('Remove scene image')}
              icon={<RemixIcon name="close-line" size={14} />} disabled={disabled} onClick={onRemoveScene} />
          </div>
        )}
        <input ref={input} className="od-wa-file-input" aria-label={t('Reference images')} type="file"
          disabled={disabled} multiple accept="image/png,image/jpeg,image/webp" onChange={event => {
            add(Array.from(event.target.files ?? []));
            event.target.value = '';
          }} />
        <Button type="button" variant="ghost" size="sm" disabled={disabled || photos.length >= DRAMA_VISUAL_LIMITS.maxReferences}
          icon={<RemixIcon name="add-line" size={14} />} onClick={() => input.current?.click()}>{t('Add reference images')}</Button>
      </div>}
      {chooseTargets && pinnedScene && photos.length > 0 &&
        <span role="status">{t('Remove the fixed scene to generate a new one from scene references.')}</span>}
      {overflow && <span role="alert">{t('Add up to {n} references.', { n: DRAMA_VISUAL_LIMITS.maxReferences })}</span>}
      {photos.some(p => p.status === 'invalid' || p.status === 'failed') &&
        <span className="od-wa-script-warning" role="alert">{t('Choose one JPG, PNG or WebP image up to 10 MB.')}</span>}
    </div>
  );
}

const presets = [30, 45, 60];

export function DramaDuration({ draft, disabled, onChange }: {
  draft: DraftScriptItem;
  disabled: boolean;
  onChange: (seconds: number | undefined) => void;
}) {
  const { t } = useI18n();
  const seconds = draft.targetDurationSec;
  const [custom, setCustom] = useState(seconds !== undefined && !presets.includes(seconds));
  return (
    <div className="od-wa-duration">
      <span className="od-wa-field-dim">{t('Target duration')}</span>
      <Select label={t('Target duration')} disabled={disabled}
        value={custom ? 'custom' : seconds === undefined ? 'auto' : String(seconds)}
        options={[
          { value: 'auto', label: t('Auto match') },
          ...presets.map(n => ({ value: String(n), label: t('{duration}s', { duration: n }) })),
          { value: 'custom', label: t('Custom duration') },
        ]}
        onCommit={value => {
          setCustom(value === 'custom');
          onChange(value === 'auto' ? undefined : value === 'custom' ? seconds ?? 0 : Number(value));
        }} />
      {custom && (
        <Input type="number" aria-label={t('Duration in seconds')} placeholder={t('Seconds')}
          value={seconds || ''} min={MIN_DRAMA_TARGET_SEC} max={MAX_DRAMA_TARGET_SEC} step={1}
          disabled={disabled} onChange={event => onChange(Number(event.target.value))} />
      )}
    </div>
  );
}
