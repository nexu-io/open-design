import { visualSourceIndices } from '../../../shared/drama-ad-visual';
import { Button } from 'open-design-ui/button';
import { Modal } from 'open-design-ui/modal';
import { Tab, TabPanel, Tabs, TabsList } from 'open-design-ui/tabs';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { supportsDramaProductReference } from '../../../shared/drama-ad-video';
import { modelReferenceLimit, type Model } from '../../../shared/gateway';
import {
  DRAMA_VISUAL_LIMITS, type DramaImageEditMode, type DramaReviewImageEdit,
  type WorkflowAppRunRecord, type WorkflowAppTurnaroundVersion,
} from '../../../shared/workflow-apps';
import { useI18n } from '../i18n/I18n';
import { Select } from '../components/ui/Select';
import { clipSummary, dramaJobError, fmtUsd, type DraftProductPhoto } from './dramaAdHelpers';
import { TurnaroundImage, useImageReview } from './TurnaroundImage';
import { VisualReferences, type PhotoUpdate } from './DramaVisualFields';
import { readDramaPhoto } from './uploadDramaReference';
import { useDramaQuoteContext } from './dramaQuoteContext';
import { imageQuoteSpec } from './dramaQuoteSpecs';
import { approvalOrder } from './dramaRunQuotes';
import { useDramaQuotes } from './useDramaQuotes';

export type EditImage = (run: WorkflowAppRunRecord, edit: DramaReviewImageEdit) => Promise<boolean>;
type Target = DramaReviewImageEdit['target'];
interface ReviewProps {
  run: WorkflowAppRunRecord;
  imageModel?: Model;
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

type ImageDraft = { feedback?: string; photos?: readonly DraftProductPhoto[] };

// Switching modes must not send an invisible instruction or upload from another tab.
function useImageDrafts(mode: DramaImageEditMode | 'replace') {
  const [drafts, setDrafts] = useState<Partial<Record<typeof mode, ImageDraft>>>({});
  const active = useRef(drafts);
  active.current = drafts;
  const abort = () => Object.values(active.current).forEach(draft => draft.photos?.forEach(photo => {
    if (photo.status === 'uploading') photo.controller.abort();
  }));
  useEffect(() => () => abort(), []);
  const update: PhotoUpdate = change => setDrafts(prev => ({
    ...prev, [mode]: { ...prev[mode], photos: change(prev[mode]?.photos ?? []) },
  }));
  return {
    photos: drafts[mode]?.photos ?? [],
    feedback: drafts[mode]?.feedback ?? '',
    setFeedback: (feedback: string) => setDrafts(prev => ({ ...prev, [mode]: { ...prev[mode], feedback } })),
    update, abort, reset: () => { abort(); setDrafts({}); },
  };
}

export function DramaImageReview({ run, imageModel, onEdit, onConfirm, preview, children }: ReviewProps) {
  const { t } = useI18n();
  const { blocked, setInspectingHistory } = useImageReview();
  const [history, setHistory] = useState<Partial<Record<Target, number>>>({});
  const [dialog, setDialog] = useState<Dialog>();
  const [method, setMethod] = useState<DramaImageEditMode>('adjust');
  const { photos, feedback, update, setFeedback, abort, reset } = useImageDrafts(dialog?.mode === 'replace' ? 'replace' : method);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const close = () => {
    reset();
    setDialog(undefined);
  };
  const targets: Target[] = run.state.scene || run.input.generateScene ? ['turnaround', 'scene'] : ['turnaround'];
  const approval = run.status === 'awaiting_confirmation';
  const shots = run.state.shots ?? [];
  const { videoModels } = useDramaQuoteContext();
  const order = approval && onEdit ? approvalOrder(run, videoModels) : undefined;
  const videoQuotes = useDramaQuotes(order?.specs ?? []);
  const videoUsd = order && videoQuotes.total(order.specs);
  const price = (loading: boolean, usd?: number) => loading ? t('Estimating…')
    : usd === undefined ? t('Estimate unavailable') : t('Est. {usd}', { usd: fmtUsd(usd) });
  const past = (target: Target) => run.state[target]?.versions?.find(v => v.version === history[target]);
  const historical = targets.some(target => past(target));
  useEffect(() => {
    if (!historical || !approval) return;
    setInspectingHistory(true);
    return () => setInspectingHistory(false);
  }, [historical, approval, setInspectingHistory]);
  const canConfirm = approval && !!onConfirm && !blocked(run) && !historical && !!onEdit && !!order?.pending.length;
  const canEdit = (target: Target) => {
    const image = run.state[target];
    return !!onEdit && !!image && !image.confirmedAt && (approval && image.status === 'succeeded' ||
      run.status === 'failed' && run.currentStep === 'turnaround' && image.status === 'failed');
  };
  const currentAvailable = (target: Target) => {
    const image = run.state[target];
    return image?.status === 'succeeded' && !!image.assetId && !!image.versionId;
  };
  const uploaded = photos.filter(photo => photo.status === 'ready');
  const ready = uploaded.map(photo => photo.reference);
  const duplicates = new Set(ready.map(p => JSON.stringify([p.assetId, p.versionId]))).size < ready.length;
  const editing = dialog?.mode === 'regenerate';
  const adjustable = editing && currentAvailable(dialog.target);
  const productCount = editing && dialog.target === 'turnaround' && run.input.productReference ? 1 : 0;
  const originals = editing ? visualSourceIndices(run.input, dialog.target, run.state.plan?.sceneReferenceIndices) : [];
  const referenceCount = productCount + (method === 'regenerate' ? originals.length
    : method === 'adjust' ? 1 + ready.length : Math.max(1, ready.length));
  const unsupported = editing && imageModel && (referenceCount > modelReferenceLimit(imageModel) ||
    uploaded.some(photo => !supportsDramaProductReference(imageModel, photo)));
  const complete = method === 'adjust' ? adjustable && !!feedback.trim() : method !== 'reference' || ready.length > 0;
  const image = editing && ready.length === photos.length && !unsupported && !duplicates &&
    (method !== 'reference' || ready.length > 0)
    ? imageQuoteSpec(imageModel, dialog.target === 'scene' ? 'scene' : 'cast', run.input.aspectRatio ?? '9:16', referenceCount)
    : undefined;
  const imageQuotes = useDramaQuotes(image ? [image] : []);
  const chargeQuotes = editing ? imageQuotes : dialog?.mode === 'video' ? videoQuotes : undefined;
  const valid = dialog && !busy && !chargeQuotes?.loading && (dialog.mode === 'video' ? canConfirm : canEdit(dialog.target) &&
    (dialog.mode === 'restore' ? !!past(dialog.target) : dialog.mode === 'replace' ? ready.length === 1 :
      complete && ready.length === photos.length && !duplicates && !unsupported));
  const confirm = async () => {
    if (!dialog || !valid || submitting.current || (chargeQuotes && !chargeQuotes.current())) return;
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
        : { target, version, action: mode, mode: method, confirmed: true, feedback: feedback.trim() || undefined, references: ready };
      if (await onEdit(run, edit)) close();
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };
  const replace = async (file?: File) => {
    if (!file || busy) return;
    abort();
    const controller = new AbortController();
    update(() => [{ status: 'uploading', controller }]);
    const photo = await readDramaPhoto(file, controller.signal);
    if (!controller.signal.aborted) update(() => [photo]);
  };
  const charge = Boolean(chargeQuotes);
  const action = charge ? t('Confirm and generate') :
    dialog?.mode === 'restore' ? t('Restore this version') : t('Replace image');
  const summary = [order?.model?.label ?? run.input.videoModel, run.input.aspectRatio, clipSummary(order?.pending ?? shots, t),
    price(videoQuotes.loading, videoUsd)].filter(Boolean).join(' · ');
  return (
    <div className="od-wa-review">
      <div className="od-wa-review-grid">
        {targets.map(target => <ImageCard key={target} target={target} run={run} preview={preview}
          disabled={busy} editable={canEdit(target)} historical={past(target)}
          onView={version => setHistory(prev => ({ ...prev, [target]: version === run.state[target]?.version ? undefined : version }))}
          onRequest={mode => {
            setMethod(currentAvailable(target) ? 'adjust' : 'regenerate');
            setDialog({ mode, target });
          }} />)}
      </div>
      {run.status === 'failed' && run.errorMessage && <div role="alert">{dramaJobError(run.errorMessage, t)}</div>}
      {children}
      {approval && onEdit && <div className="od-wa-review-action">
        {historical && <span role="status">{t('Restore the selected version or return to the current image before approval.')}</span>}
        <Button type="button" variant="primary" disabled={!canConfirm || busy} className="od-wa-render-button od-wa-cta-full"
          onClick={() => setDialog({ mode: 'video' })}>
          <span className="od-wa-render-label"><span>{t('Confirm & render')}</span><span className="od-wa-mono">{price(videoQuotes.loading, videoUsd)}</span></span>
        </Button>
      </div>}
      {dialog && <Modal open title={charge ? t('Confirm generation charges') : action}
        labels={{ close: t('Close'), cancel: t('Cancel'), confirm: action }}
        onOpenChange={open => { if (!open && !submitting.current) close(); }}
        footer={<>
          <Button type="button" variant="outline" disabled={busy} onClick={close}>{t('Cancel')}</Button>
          <Button type="button" variant="primary" disabled={!valid} onClick={() => void confirm()}>{action}</Button>
        </>}>
        <strong>{run.title}</strong>
        <div>{dialog.mode === 'video' ? summary : [dialog.target === 'scene' ? t('Scene image') : t('Character turnaround'),
          dialog.mode === 'regenerate' ? [run.input.imageModel, price(imageQuotes.loading, imageQuotes.price(image))].filter(Boolean).join(' · ') : t('No generation charge')].join(' · ')}</div>
        {editing && <Tabs value={method} variant="capsule" size="sm" scrollable onValueChange={value => {
          if (!busy && (value === 'adjust' || value === 'regenerate' || value === 'reference')) setMethod(value);
        }}>
          <TabsList aria-label={t('Adjust or regenerate')}>
            <Tab value="adjust" disabled={busy || !adjustable}>{t('Adjust current')}</Tab>
            <Tab value="regenerate" disabled={busy}>{t('Regenerate image')}</Tab>
            <Tab value="reference" disabled={busy}>{t('From references')}</Tab>
          </TabsList>
          <TabPanel key={method} value={method}>
            {!adjustable && <div role="status">{t('No current image to adjust.')}</div>}
            <VisualReferences allowReferences={method !== 'regenerate'}
              label={method === 'adjust' ? t('Adjustments') : t('Visual requirements')}
              placeholder={method === 'adjust' ? t('Describe what to change. Keep the rest of the current image.')
                : method === 'regenerate' ? t('Start without the current image. Leave blank to reuse your last full brief.')
                  : t('Upload new references and specify the subject or style to use from each.')}
              maxChars={DRAMA_VISUAL_LIMITS.maxRequirementChars} disabled={busy} value={feedback} onChange={setFeedback}
              update={update} photos={photos} preview={preview} />
            {unsupported && <div role="alert">{t('This image model cannot use these references. Remove some or choose another mode.')}</div>}
          </TabPanel>
        </Tabs>}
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
