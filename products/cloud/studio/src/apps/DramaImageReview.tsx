import { Button } from 'open-design-ui/button';
import { Modal } from 'open-design-ui/modal';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import {
  DRAMA_VISUAL_LIMITS, estimateDramaVideoUsd, type DramaAdModelPreset, type DramaReviewImageEdit,
  type WorkflowAppRunRecord, type WorkflowAppTurnaroundVersion,
} from '../../../shared/workflow-apps';
import { useI18n } from '../i18n/I18n';
import { Select } from '../components/ui/Select';
import { clipSummary, dramaJobError, fmtUsd, type DraftProductPhoto } from './dramaAdHelpers';
import { TurnaroundImage, useImageReview } from './TurnaroundImage';
import { VisualReferences } from './DramaVisualFields';
import { readDramaPhoto } from './uploadDramaReference';

export type EditImage = (run: WorkflowAppRunRecord, edit: DramaReviewImageEdit) => Promise<boolean>;
type Target = DramaReviewImageEdit['target'];
interface ReviewProps {
  run: WorkflowAppRunRecord;
  unitUsd?: number;
  preset?: DramaAdModelPreset;
  onEdit?: EditImage;
  children?: ReactNode;
  onConfirm?: (run: WorkflowAppRunRecord) => void | Promise<void>;
  preview: (url: string) => void;
}

function ImageCard({ run, target, historical, onView, disabled, editable, onRequest, preview }: {
  run: WorkflowAppRunRecord;
  target: Target;
  historical?: WorkflowAppTurnaroundVersion;
  onView: (version: number) => void;
  disabled: boolean;
  editable: boolean;
  onRequest: (mode: 'regenerate' | 'replace' | 'restore') => void;
  preview: ReviewProps['preview'];
}) {
  const { t } = useI18n();
  const image = run.state[target];
  const label = target === 'turnaround' ? t('Character turnaround') : t('Scene image');
  const error = image?.status === 'failed' ? dramaJobError(image.error || run.errorMessage, t) : undefined;
  const current = image?.version ?? 1;
  const versions = (image?.versions ?? []).filter(v => v.version !== current && v.assetId && v.versionId);
  return (
    <section className="od-wa-review-image" aria-label={label}>
      <div className="od-wa-foot-row">
        <strong>{label}</strong>
        {versions.length ? <Select label={t('Image version')} disabled={disabled} value={String(historical?.version ?? current)}
          options={[{ value: String(current), label: t('Current · V{n}', { n: current }) },
            ...versions.map(v => ({ value: String(v.version), label: 'V' + v.version }))]}
          onCommit={value => onView(Number(value))} /> : <span className="od-wa-field-dim">V{current}</span>}
      </div>
      <div className="od-wa-review-viewport">
        {historical || image?.status === 'succeeded' ? (
          <TurnaroundImage run={run} target={target} sheet={historical ?? image} version={historical?.version ?? current}
            label={label} onZoom={preview} />
        ) : <span role="status">{error || (image?.status === 'failed' ? t('Image failed to load')
          : run.status === 'cancelled' ? t('Cancelled') : t('Preparing images…'))}</span>}
      </div>
      {editable && <div className="od-wa-review-tools">
        {historical ? <Button type="button" size="sm" variant="secondary" disabled={disabled}
          onClick={() => onRequest('restore')}>{t('Restore this version')}</Button> : <>
          <Button type="button" size="sm" variant="secondary" disabled={disabled}
            onClick={() => onRequest('regenerate')}>{t('Adjust or regenerate')}</Button>
          <Button type="button" size="sm" variant="ghost" disabled={disabled}
            onClick={() => onRequest('replace')}>{t('Replace image')}</Button>
        </>}
      </div>}
    </section>
  );
}

type Dialog = { target: Target; mode: DramaReviewImageEdit['action'] } | { mode: 'video' };

export function DramaImageReview({ run, unitUsd, preset, onEdit, onConfirm, preview, children }: ReviewProps) {
  const { t } = useI18n();
  const { blocked, setInspectingHistory } = useImageReview();
  const [history, setHistory] = useState<Partial<Record<Target, number>>>({});
  const [dialog, setDialog] = useState<Dialog>();
  const [photos, setPhotos] = useState<readonly DraftProductPhoto[]>([]);
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const active = useRef(photos);
  active.current = photos;
  const abort = () => active.current.forEach(photo => {
    if (photo.status === 'uploading') photo.controller.abort();
  });
  useEffect(() => () => abort(), []);
  const close = () => {
    if (submitting.current) return;
    abort();
    setDialog(undefined);
    setFeedback('');
    setPhotos([]);
  };
  const targets: Target[] = run.state.scene || run.input.generateScene ? ['turnaround', 'scene'] : ['turnaround'];
  const approval = run.status === 'awaiting_confirmation';
  const shots = run.state.shots ?? [];
  const videoUsd = preset && shots.length ? estimateDramaVideoUsd(preset, shots.length) : undefined;
  const price = (usd?: number) => usd === undefined ? t('Estimate unavailable') : t('Est. {usd}', { usd: fmtUsd(usd) });
  const past = (target: Target) => run.state[target]?.versions?.find(v => v.version === history[target]);
  const historical = targets.some(target => past(target));
  useEffect(() => {
    if (!historical || !approval) return;
    setInspectingHistory(true);
    return () => setInspectingHistory(false);
  }, [historical, approval, setInspectingHistory]);
  const canConfirm = approval && !!onConfirm && !blocked(run) && !historical && !!onEdit && !!shots.length;
  const canEdit = (target: Target) => {
    const image = run.state[target];
    return !!onEdit && !!image && !image.confirmedAt && (approval && image.status === 'succeeded' ||
      run.status === 'failed' && run.currentStep === 'turnaround' && image.status === 'failed');
  };
  const ready = photos.flatMap(photo => photo.status === 'ready' ? [photo.reference] : []);
  const duplicates = new Set(ready.map(p => JSON.stringify([p.assetId, p.versionId]))).size < ready.length;
  const valid = dialog && !busy && (dialog.mode === 'video' ? canConfirm : canEdit(dialog.target) &&
    (dialog.mode === 'restore' ? !!past(dialog.target) : dialog.mode === 'replace' ? ready.length === 1 :
      ready.length === photos.length && !duplicates));
  const confirm = async () => {
    if (!dialog || !valid || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    try {
      if (dialog.mode === 'video') {
        await onConfirm?.(run);
        setDialog(undefined);
        return;
      }
      const { target, mode } = dialog;
      const version = run.state[target]?.version;
      if (!version || !onEdit) return;
      const edit: DramaReviewImageEdit = mode === 'replace'
        ? { target, version, action: mode, replacement: ready[0] }
        : mode === 'restore' ? { target, version, action: mode, restoreVersion: history[target]! }
        : { target, version, action: mode, confirmed: true, feedback: feedback.trim() || undefined, references: ready };
      if (await onEdit(run, edit)) setDialog(undefined);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };
  const replace = async (file?: File) => {
    if (!file || busy) return;
    abort();
    const controller = new AbortController();
    setPhotos([{ status: 'uploading', controller }]);
    const photo = await readDramaPhoto(file, controller.signal);
    if (!controller.signal.aborted) setPhotos([photo]);
  };
  const charge = dialog?.mode === 'regenerate' || dialog?.mode === 'video';
  const action = charge ? t('Confirm and generate') :
    dialog?.mode === 'restore' ? t('Restore this version') : t('Replace image');
  const summary = [run.input.videoModel, run.input.aspectRatio, clipSummary(shots, t), price(videoUsd)].filter(Boolean).join(' · ');
  return (
    <div className="od-wa-review">
      <div className="od-wa-review-grid">
        {targets.map(target => <ImageCard key={target} target={target} run={run} preview={preview}
          disabled={busy} editable={canEdit(target)} historical={past(target)}
          onView={version => setHistory(prev => ({ ...prev, [target]: version === run.state[target]?.version ? undefined : version }))}
          onRequest={mode => setDialog({ mode, target })} />)}
      </div>
      {run.status === 'failed' && run.errorMessage && <div role="alert">{dramaJobError(run.errorMessage, t)}</div>}
      {children}
      {approval && onEdit && <div className="od-wa-review-action">
        {historical && <span role="status">{t('Restore the selected version or return to the current image before approval.')}</span>}
        <Button type="button" variant="primary" disabled={!canConfirm || busy} className="od-wa-render-button od-wa-cta-full"
          onClick={() => setDialog({ mode: 'video' })}>
          <span className="od-wa-render-label"><span>{t('Confirm & render')}</span><span className="od-wa-mono">{price(videoUsd)}</span></span>
        </Button>
      </div>}
      {dialog && <Modal open title={charge ? t('Confirm generation charges') : action}
        labels={{ close: t('Close'), cancel: t('Cancel'), confirm: action }}
        onOpenChange={open => { if (!open) close(); }}
        footer={<>
          <Button type="button" variant="outline" disabled={busy} onClick={close}>{t('Cancel')}</Button>
          <Button type="button" variant="primary" disabled={!valid} onClick={() => void confirm()}>{action}</Button>
        </>}>
        <strong>{run.title}</strong>
        <div>{dialog.mode === 'video' ? summary : [dialog.target === 'scene' ? t('Scene image') : t('Character turnaround'),
          dialog.mode === 'regenerate' ? [run.input.imageModel, price(unitUsd)].filter(Boolean).join(' · ') : t('No generation charge')].join(' · ')}</div>
        {dialog.mode === 'regenerate' && <VisualReferences
          label={t('Adjustments')} placeholder={t('Describe what to change and what to keep. Leave blank to regenerate.')}
          maxChars={DRAMA_VISUAL_LIMITS.maxRequirementChars} disabled={busy} value={feedback} onChange={setFeedback}
          update={setPhotos} photos={photos} preview={preview} />}
        {duplicates && <div role="alert">{t('Remove duplicate references.')}</div>}
        {dialog.mode === 'replace' && <div className="od-wa-review-upload">
          <input type="file" disabled={busy} accept="image/jpeg,image/png,image/webp" aria-label={t('Replace image')}
            onChange={event => { void replace(event.target.files?.[0]); event.target.value = ''; }} />
          {photos[0]?.status === 'ready' ? <span>{photos[0].name}</span> : photos.length > 0 &&
            <span role="status">{photos[0].status === 'uploading' ? t('Uploading reference...') : t('Upload failed')}</span>}
        </div>}
        {dialog.mode !== 'video' && <div>{t('Video generation starts after approval and is billed separately.')}</div>}
        {charge && <div>{t('Actual charges may vary.')}</div>}
      </Modal>}
    </div>
  );
}
