import { DramaSceneField, type SceneActions } from './DramaSceneField';
import { Button } from 'open-design-ui/button';
import { Checkbox } from 'open-design-ui/checkbox';
import { Input } from 'open-design-ui/input';
import { Modal } from 'open-design-ui/modal';
import { useId, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { assetMediaUrl } from '../../../shared/asset-library';
import type { Model, ProviderState } from '../../../shared/gateway';
import { MAX_BATCH_ITEMS, type DramaAdCostEstimate, type WorkflowAppRunMode } from '../../../shared/workflow-apps';
import { FieldTrigger } from '../components/ui/FormField';
import { Select, type SelectOption } from '../components/ui/Select';
import { Tab, Tabs, TabsList } from '../components/ui/Tabs';
import { Tooltip } from '../components/ui/Tooltip';
import { useUnsentContent } from '../motion/unsentContent';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import type { CloudAccountSummary } from '../motion/AccountSettings';
import { CreationModelPicker } from '../motion/GenerationModelPickers';
import { clipSummary, fittedClipNotice, fmtUsd, type DraftProductPhoto, type PlannedDraft } from './dramaAdHelpers';

interface DramaAdIntakePanelProps extends SceneActions {
  readonly drafts: readonly PlannedDraft[];
  readonly activeDraft: PlannedDraft | null;
  readonly selectedDraftCount: number;
  readonly batchWarning?: string;
  readonly runMode: WorkflowAppRunMode;
  readonly modelPresetId: string;
  readonly modelSelectOptions: readonly SelectOption[];
  readonly pickerImageModels: readonly Model[];
  readonly pickerVideoModels: readonly Model[];
  readonly liveImageModels: readonly Model[];
  readonly liveVideoModels: readonly Model[];
  readonly selectedImageModel: Model | undefined;
  readonly selectedVideoModel: Model | undefined;
  readonly catalogLoading?: boolean;
  readonly previewCatalogNeeded: boolean;
  readonly catalogProviders: readonly ProviderState[];
  readonly unifiedCloudOnly: boolean;
  readonly accountPrompt: 'sign-in' | 'upgrade' | undefined;
  readonly account: CloudAccountSummary | null;
  readonly modelProvidersEnabled: boolean;
  readonly adaptationNote: string;
  readonly showNoteBox: boolean;
  readonly liveEstimate: Pick<DramaAdCostEstimate, 'stageNowUsd' | 'remainingAfterApprovalUsd' | 'totalUsd' | 'unitShotUsd'> | null;
  readonly castEstimateUsd: number | undefined;
  readonly submitting: boolean;
  readonly onAddBlankDraft: () => void;
  readonly onSelectDraft: (id: string) => void;
  readonly onToggleDraftSelected: (id: string, selected: boolean) => void;
  readonly onUpdateActiveDraft: (patch: Partial<Pick<PlannedDraft, 'title' | 'script' | 'timingMode' | 'aspectRatio'>>) => void;
  readonly onRemoveActiveDraft: () => void;
  readonly onFilesSelected: (files: readonly File[] | FileList | null) => void;
  readonly onProductPhotoChange: (files: readonly File[] | null) => void;
  readonly onPreviewProductPhoto: (url: string) => void;
  readonly onRunModeChange: (mode: WorkflowAppRunMode) => void;
  readonly onChooseImageModel: (id: string) => void;
  readonly onChooseVideoModel: (id: string) => void;
  readonly onChooseModelPreset: (presetId: string) => void;
  readonly onLockedModelClick: (model: Model, modality: 'image' | 'video') => void;
  readonly onOpenModelSettings?: () => void;
  readonly onConfigureProvider?: (providerId: string) => void;
  readonly onOpenPricing: () => void;
  readonly onToggleNoteBox: () => void;
  readonly onAdaptationNoteChange: (value: string) => void;
  readonly onSubmitBatch: () => void;
}

function ProductPhotoField({ photo, submitting, onProductPhotoChange, onPreviewProductPhoto }: Pick<
  DramaAdIntakePanelProps, 'submitting' | 'onProductPhotoChange' | 'onPreviewProductPhoto'
> & { readonly photo?: DraftProductPhoto }) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const preview = photo?.status === 'ready' ? assetMediaUrl(photo.reference.assetId, photo.reference.versionId) : undefined;
  const error = photo?.status === 'invalid'
    ? t('Choose one JPG, PNG or WebP image up to 10 MB.')
    : photo?.status !== 'failed' ? undefined
    : photo.unconfirmed ? t('Check the asset library before uploading unconfirmed files again.')
    : photo.name ? t('Could not upload {name}', { name: photo.name })
    : t('Product photo unavailable.');
  return (
    <div
      className="od-wa-product-photo"
      data-empty={!photo}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        onProductPhotoChange(Array.from(e.dataTransfer.files));
      }}
    >
      <input
        ref={input}
        className="od-wa-file-input"
        type="file"
        accept="image/jpeg,image/png,image/webp"
        disabled={submitting}
        onChange={(e) => {
          const files = Array.from(e.currentTarget.files ?? []);
          e.currentTarget.value = '';
          if (files.length) onProductPhotoChange(files);
        }}
      />
      {!photo && (
        <Button
          variant="ghost"
          size="sm"
          type="button"
          icon={<RemixIcon name="image-line" size={14} />}
          disabled={submitting}
          onClick={() => input.current?.click()}
        >
          {t('Add product photo (optional)')}
        </Button>
      )}
      {photo?.status === 'ready' && preview && (
        <Tooltip label={t('Preview product photo')}>
          <Button
            variant="plain"
            type="button"
            aria-label={t('Preview product photo')}
            onClick={() => onPreviewProductPhoto(preview)}
          >
            <img src={preview} alt={photo.name} className="od-wa-product-thumb" />
          </Button>
        </Tooltip>
      )}
      <div className="od-wa-product-info" aria-live="polite">
        {error ? (
          <span className="od-wa-script-warning">
            <RemixIcon name="error-warning-line" size={13} />
            {error}
          </span>
        ) : photo?.status === 'uploading' ? t('Uploading reference...') : (
          <>
            {photo?.status === 'ready' && <span className="od-wa-draft-name">{photo.name}</span>}
            <span>{t('Used for this script’s turnaround and video only.')}</span>
          </>
        )}
      </div>
      {photo && (
        <>
          <Tooltip label={t('Replace product photo')}>
            <Button
              variant="ghost"
              size="sm"
              type="button"
              aria-label={t('Replace product photo')}
              icon={<RemixIcon name="upload-2-line" size={14} />}
              disabled={submitting}
              onClick={() => input.current?.click()}
            />
          </Tooltip>
          <Tooltip label={t('Remove product photo')}>
            <Button
              variant="ghost"
              size="sm"
              type="button"
              aria-label={t('Remove product photo')}
              icon={<RemixIcon name="close-line" size={14} />}
              disabled={submitting}
              onClick={() => onProductPhotoChange(null)}
            />
          </Tooltip>
        </>
      )}
    </div>
  );
}

function ScriptTiming({ draft }: { draft: PlannedDraft }) {
  const { t } = useI18n();
  const { plan, sections, sec } = draft;
  const { shots, requestedSec, requestedSections } = plan;
  if (!shots.length) return <span>{t('The director will plan the clips and timing.')}</span>;

  const adjusted = requestedSec !== undefined && requestedSec !== sec && !plan.warnings.length;
  const formatSections = (times: number[]) => times.map((duration) => t('{duration}s', { duration })).join(' + ');
  const original = requestedSections?.length === sections.length ? formatSections(requestedSections) : '';
  const planned = formatSections(sections);
  const timing = original && original !== planned ? `${original} → ${planned}` : planned;

  return (
    <>
      {adjusted ? (
        <span className="od-wa-planned-timing">
          {t('Original {from}s → recommended {to}s · Clips {count}', { from: requestedSec, to: sec, count: shots.length })}
        </span>
      ) : (
        <span className="od-wa-mono">{draft.timingMode !== 'original' && '≈ '}{clipSummary(shots, t)}</span>
      )}
      {sections.length > 1 && <span>{t('Script timing: {timing}', { timing })}</span>}
    </>
  );
}

export function DramaAdIntakePanel({
  drafts,
  activeDraft,
  selectedDraftCount,
  batchWarning,
  runMode,
  modelPresetId,
  modelSelectOptions,
  pickerImageModels,
  pickerVideoModels,
  liveImageModels,
  liveVideoModels,
  selectedImageModel,
  selectedVideoModel,
  catalogLoading = false,
  previewCatalogNeeded,
  catalogProviders,
  unifiedCloudOnly,
  accountPrompt,
  account,
  modelProvidersEnabled,
  adaptationNote,
  showNoteBox,
  liveEstimate,
  castEstimateUsd,
  submitting,
  onAddBlankDraft,
  onSelectDraft,
  onToggleDraftSelected,
  onUpdateActiveDraft,
  onRemoveActiveDraft,
  onFilesSelected,
  scene,
  onSceneUpload,
  onProductPhotoChange,
  onPreviewProductPhoto,
  onRunModeChange,
  onChooseImageModel,
  onChooseVideoModel,
  onChooseModelPreset,
  onLockedModelClick,
  onOpenModelSettings,
  onConfigureProvider,
  onOpenPricing,
  onToggleNoteBox,
  onAdaptationNoteChange,
  onSubmitBatch,
}: DramaAdIntakePanelProps) {
  const { t } = useI18n();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  useUnsentContent(() => Boolean(adaptationNote.trim()) || drafts.some(item =>
    item.script.trim() || item.title.trim() || [item.productPhoto, item.scenePhoto].some(photo =>
      photo?.status === 'ready' || photo?.status === 'uploading',
    ),
  ));
  const noteAreaRef = useRef<HTMLTextAreaElement | null>(null);

  const summaryId = useId();
  const plan = activeDraft?.plan;
  const frameLocked = submitting || activeDraft?.sceneJob?.status === 'generating';
  const tooManyScripts = selectedDraftCount > MAX_BATCH_ITEMS;
  const reviewFirst = runMode === 'confirm_turnaround';
  const stageUsd = reviewFirst ? castEstimateUsd : liveEstimate?.stageNowUsd;
  const fitNotice = fittedClipNotice(drafts, selectedVideoModel, t);
  const disabled = submitting || selectedDraftCount === 0 || tooManyScripts || Boolean(batchWarning) ||
    Boolean(fitNotice && !liveEstimate);
  const stageName = reviewFirst
    ? t('Stage 1 est. (turnaround · {count})', { count: selectedDraftCount })
    : t('Full run est. (24h auto · {count})', { count: selectedDraftCount });
  const submitLabel = reviewFirst
    ? t('Generate turnarounds & queue ({count})', { count: selectedDraftCount })
    : t('Submit to 24h auto queue ({count})', { count: selectedDraftCount });
  const videoEstimate = reviewFirst && liveEstimate && t('Est. video: {video} · Total: {total}', {
    video: fmtUsd(liveEstimate.remainingAfterApprovalUsd), total: fmtUsd(liveEstimate.totalUsd),
  });
  const [review, setReview] = useState<{ drafts: typeof drafts; scope: string }>();
  const scope = JSON.stringify([selectedImageModel?.id, selectedVideoModel?.id, runMode, liveEstimate, adaptationNote]);
  const draftTitle = (draft: PlannedDraft) =>
    draft.title.trim() || t('Script {num}', { num: drafts.indexOf(draft) + 1 });

  const renderDraftCheckbox = (draft: PlannedDraft) => (
    <Checkbox
      className="shrink-0"
      checked={draft.selected}
      aria-checked={draft.selected}
      aria-label={t('Select script {title}', { title: draftTitle(draft) })}
      onChange={(event) => onToggleDraftSelected(draft.id, event.target.checked)}
    />
  );

  const handleFileInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    // Snapshot the live FileList BEFORE resetting input.value so browsers never clear files mid-read.
    const selectedFiles = event.target.files ? Array.from(event.target.files) : [];
    event.target.value = '';
    if (selectedFiles.length > 0) {
      onFilesSelected(selectedFiles);
    }
  };

  const handleDrop = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    const droppedFiles = event.dataTransfer.files ? Array.from(event.dataTransfer.files) : [];
    if (droppedFiles.length > 0) {
      onFilesSelected(droppedFiles);
    }
  };

  return (
    <section className="od-wa-pane od-wa-intake" aria-label={t('Script Intake')}>
      <div className="od-wa-pane-head">
        <span className="od-wa-pane-title">
          <span className="od-wa-step-num od-wa-mono">1</span>
          <span className="od-wa-pane-title-text">{t('Script Intake')}</span>
        </span>
        <div className="od-wa-head-actions">
          <Button
            variant="ghost"
            size="sm"
            type="button"
            icon={<RemixIcon name="add-line" size={13} />}
            onClick={onAddBlankDraft}
          >
            {t('New script')}
          </Button>
        </div>
      </div>

      <div className="od-wa-pane-scroll">
        <input
          ref={fileInputRef}
          type="file"
          accept=".docx,.txt,.md,text/plain,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          multiple
          className="od-wa-file-input"
          onChange={handleFileInputChange}
        />
        <Button
          variant="plain"
          type="button"
          className="od-wa-drop-strip"
          onClick={() => fileInputRef.current?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={handleDrop}
        >
          <RemixIcon name="upload-2-line" size={14} />
          <span>{t('Drop DOCX / TXT · Auto-split batch')}</span>
        </Button>

        {drafts.length > 1 && (
          <div className="od-wa-draft-list">
            {drafts.map((item) => (
              <div key={item.id} className="od-wa-draft-row" data-active={item.id === activeDraft?.id}>
                {renderDraftCheckbox(item)}
                <Button
                  variant="plain"
                  type="button"
                  className="od-wa-draft-select"
                  aria-pressed={item.id === activeDraft?.id}
                  onClick={() => onSelectDraft(item.id)}
                >
                  <span className="od-wa-draft-name">{draftTitle(item)}</span>
                  {(item.productPhoto?.status === 'ready' || item.scenePhoto?.status === 'ready') && <RemixIcon name="image-line" size={13} />}
                  {(item.plan.warnings.length > 0 || item.scenePhoto?.status === 'invalid' || item.scenePhoto?.status === 'failed' || item.sceneJob?.status === 'unconfirmed' || item.productPhoto?.status === 'invalid' || item.productPhoto?.status === 'failed') && (
                    <RemixIcon name="error-warning-line" size={13} />
                  )}
                  {item.aspectRatio === '16:9' && <span className="od-wa-mono">{item.aspectRatio}</span>}
                  {item.sec > 0 && <span className="od-wa-draft-dur od-wa-mono">{`≈${t('{duration}s', { duration: item.sec })}`}</span>}
                </Button>
              </div>
            ))}
          </div>
        )}

        {activeDraft && (
          <div className="od-wa-editor">
            <div className="od-wa-editor-head">
              {drafts.length === 1 && renderDraftCheckbox(activeDraft)}
              <Input
                type="text"
                className="h-auto min-w-0 flex-1 rounded-none border-0 bg-transparent ring-0 focus-within:ring-0"
                inputClassName="od-wa-editor-title px-0"
                value={activeDraft.title}
                onChange={(e) => onUpdateActiveDraft({ title: e.target.value })}
                aria-label={t('Script title')}
                placeholder={t('Script title')}
              />
              <Tooltip label={t('Remove')} side="left">
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  aria-label={t('Remove')}
                  icon={<RemixIcon name="delete-bin-line" size={13} />}
                  onClick={onRemoveActiveDraft}
                />
              </Tooltip>
            </div>
            <textarea
              className="od-wa-editor-body"
              value={activeDraft.script}
              onChange={(e) => onUpdateActiveDraft({ script: e.target.value })}
              aria-label={t('Script Intake')}
              aria-describedby={activeDraft.script.trim() ? summaryId : undefined}
              placeholder={t('One line per dialogue turn: Character: Line...')}
            />
            <div className="od-wa-frame">
              <span className="od-wa-field-dim">{t('Aspect ratio')}</span>
              <Tabs
                value={activeDraft.aspectRatio ?? '9:16'}
                onValueChange={ratio => {
                  if (ratio === '9:16' || ratio === '16:9') onUpdateActiveDraft({ aspectRatio: ratio });
                }}
              >
                <TabsList aria-label={t('Aspect ratio')} className="od-wa-tabs-list">
                  <Tab value="9:16" className="od-wa-tab" disabled={frameLocked}>{t('Portrait')} 9:16</Tab>
                  <Tab value="16:9" className="od-wa-tab" disabled={frameLocked}>{t('Landscape')} 16:9</Tab>
                </TabsList>
              </Tabs>
            </div>
            <ProductPhotoField
              key={activeDraft.id}
              photo={activeDraft.productPhoto}
              submitting={submitting}
              onProductPhotoChange={onProductPhotoChange}
              onPreviewProductPhoto={onPreviewProductPhoto}
            />
            <DramaSceneField
              key={'scene-' + activeDraft.id}
              draft={activeDraft}
              scene={scene}
              onSceneUpload={onSceneUpload}
              model={selectedImageModel}
              preview={onPreviewProductPhoto}
              submitting={submitting}
            />
            {activeDraft.script.trim() && plan && (
              <div className="od-wa-editor-foot" id={summaryId}>
                <span>{t('The AI director identifies the cast during storyboarding.')}</span>
                {plan.shots.length > 0 && plan.turns > 0 && (
                  <span>{t('Estimated dialogue turns: {turns}', { turns: plan.turns })}</span>
                )}
                <ScriptTiming draft={activeDraft} />
                {activeDraft.canUseOriginal && (
                  <Checkbox
                    className="text-step-12"
                    checked={activeDraft.timingMode === 'original'}
                    disabled={submitting}
                    onChange={(event) => onUpdateActiveDraft({ timingMode: event.target.checked ? 'original' : 'smart' })}
                  >
                    {t('Use original timing')}
                  </Checkbox>
                )}
                {plan.warnings.map((warning) => (
                  <span key={warning} className="od-wa-script-warning">
                    <RemixIcon name="error-warning-line" size={13} />
                    {warning === 'dense'
                      ? activeDraft.timingMode === 'original'
                        ? t('Dialogue may sound rushed. Uncheck “{option}” to adjust timing automatically.', { option: t('Use original timing') })
                        : t('Dialogue may sound rushed. Split the script or shorten the lines.')
                      : warning === 'timing'
                        ? t('Some timing marks could not be used. Check the section breaks.')
                        : t('Too many clips. Timing was adjusted to fit the clip limit.')}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="od-wa-settings">
          <div className="od-wa-field-group">
            <div className="od-wa-field-lbl">
              <span>{t('Execution mode')}</span>
            </div>
            <Tabs
              value={runMode}
              onValueChange={(next) => {
                if (next === 'confirm_turnaround' || next === 'auto') onRunModeChange(next);
              }}
            >
              <TabsList aria-label={t('Execution mode')} className="od-wa-tabs-list od-wa-tabs-full">
                <Tab value="confirm_turnaround" className="od-wa-tab">{t('Review cast first')}</Tab>
                <Tab value="auto" className="od-wa-tab">{t('Full auto 24h')}</Tab>
              </TabsList>
            </Tabs>
          </div>

          {pickerImageModels.length > 0 ? (
            <div className="od-wa-field-group od-wa-model-picker">
              <CreationModelPicker
                models={[...pickerImageModels]}
                providers={[...catalogProviders]}
                selected={selectedImageModel}
                runnableModels={unifiedCloudOnly ? liveImageModels : undefined}
                account={account}
                popupClassName="od-wa-model-popup"
                appearance="boxed"
                hideProvider={unifiedCloudOnly}
                suppressCampaign
                accountPrompt={accountPrompt}
                modelHeading={
                  <div className="od-wa-field-lbl">
                    <span>{t('Turnaround image model')}</span>
                  </div>
                }
                disabled={submitting}
                onChoose={onChooseImageModel}
                onLockedModelClick={(model) => onLockedModelClick(model, 'image')}
                onManageProviders={modelProvidersEnabled ? onOpenModelSettings : undefined}
                onConfigureProvider={onConfigureProvider}
              />
            </div>
          ) : catalogLoading ? (
            <div className="od-wa-field-group od-wa-model-picker" aria-busy="true">
              <div className="om-generation-pickers">
                <div className="om-generation-picker">
                  <div className="od-wa-field-lbl">
                    <span>{t('Turnaround image model')}</span>
                  </div>
                  <FieldTrigger appearance="boxed" className="om-picker-trigger" disabled>
                    <span className="om-picker-trigger-label" data-placeholder>{t('Choose model')}</span>
                  </FieldTrigger>
                </div>
              </div>
            </div>
          ) : null}

          <div className="od-wa-field-group od-wa-model-picker">
            {pickerVideoModels.length > 0 ? (
              <CreationModelPicker
                models={[...pickerVideoModels]}
                providers={[...catalogProviders]}
                selected={selectedVideoModel}
                runnableModels={previewCatalogNeeded ? [...liveVideoModels] : undefined}
                account={account}
                popupClassName="od-wa-model-popup"
                appearance="boxed"
                hideProvider={unifiedCloudOnly}
                suppressCampaign
                accountPrompt={accountPrompt}
                modelHeading={
                  <div className="od-wa-field-lbl">
                    <span>{t('Video model engine')}</span>
                    <Button
                      variant="plain"
                      type="button"
                      className="od-wa-link-accent"
                      onClick={onOpenPricing}
                    >
                      {t('Compare pricing')}
                    </Button>
                  </div>
                }
                disabled={submitting}
                onChoose={onChooseVideoModel}
                onLockedModelClick={(model) => onLockedModelClick(model, 'video')}
                onManageProviders={modelProvidersEnabled ? onOpenModelSettings : undefined}
                onConfigureProvider={onConfigureProvider}
              />
            ) : catalogLoading ? (
              <div className="om-generation-pickers" aria-busy="true">
                <div className="om-generation-picker">
                  <div className="od-wa-field-lbl">
                    <span>{t('Video model engine')}</span>
                    <Button
                      variant="plain"
                      type="button"
                      className="od-wa-link-accent"
                      onClick={onOpenPricing}
                    >
                      {t('Compare pricing')}
                    </Button>
                  </div>
                  <FieldTrigger appearance="boxed" className="om-picker-trigger" disabled>
                    <span className="om-picker-trigger-label" data-placeholder>{t('Choose model')}</span>
                  </FieldTrigger>
                </div>
              </div>
            ) : (
              <>
                <div className="od-wa-field-lbl">
                  <span>{t('Video model engine')}</span>
                  <Button
                    variant="plain"
                    type="button"
                    className="od-wa-link-accent"
                    onClick={onOpenPricing}
                  >
                    {t('Compare pricing')}
                  </Button>
                </div>
                <Select
                  label={t('Video model engine')}
                  value={modelPresetId}
                  options={[...modelSelectOptions]}
                  onCommit={onChooseModelPreset}
                />
              </>
            )}
          </div>
        </div>

        <div className="od-wa-note-box">
          <Button
            variant="plain"
            type="button"
            className="od-wa-note-toggle"
            aria-expanded={showNoteBox}
            onClick={() => {
              const willOpen = !showNoteBox;
              onToggleNoteBox();
              if (willOpen) {
                window.requestAnimationFrame(() => {
                  noteAreaRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                });
              }
            }}
          >
            <span>{t('Adaptation note (optional)')}</span>
            <RemixIcon name={showNoteBox ? 'arrow-down-s-line' : 'arrow-right-s-line'} size={14} />
          </Button>
          {showNoteBox && (
            <textarea
              ref={noteAreaRef}
              className="od-wa-textarea-sm"
              aria-label={t('Adaptation note (optional)')}
              value={adaptationNote}
              onChange={(e) => onAdaptationNoteChange(e.target.value)}
              placeholder={t('Describe any changes to the setting, characters or voices')}
            />
          )}
        </div>
      </div>

      <div className="od-wa-pane-foot">
        {fitNotice && !disabled && review?.drafts === drafts && review.scope === scope && liveEstimate && (
          <Modal
            open
            title={t('Confirm adjusted estimate')}
            labels={{ close: t('Close'), cancel: t('Cancel'), confirm: submitLabel }}
            onOpenChange={open => { if (!open) setReview(undefined); }}
            onConfirm={() => { setReview(undefined); onSubmitBatch(); }}
          >
            <strong>{fitNotice}</strong>
            <div>{stageName} · {fmtUsd(liveEstimate.stageNowUsd)}</div>
            {videoEstimate && <div>{videoEstimate}</div>}
            <div>{t('Actual charges may vary.')}</div>
          </Modal>
        )}
        <div className="od-wa-est-box">
          <span className="od-wa-field-dim">{stageName}</span>
          <span className="od-wa-est-usd od-wa-mono">
            {!tooManyScripts && !batchWarning && stageUsd !== undefined ? fmtUsd(stageUsd) : t('Estimate unavailable')}
          </span>
        </div>
        <div className="od-wa-est-sub">
          {tooManyScripts && (
            <span className="od-wa-script-warning" role="alert">
              <RemixIcon name="error-warning-line" size={13} />
              {t('Select up to {limit} scripts per batch.', { limit: MAX_BATCH_ITEMS })}
            </span>
          )}
          {!tooManyScripts && batchWarning && (
            <span className="od-wa-script-warning" role="alert">
              <RemixIcon name="error-warning-line" size={13} />
              {batchWarning}
            </span>
          )}
          {!tooManyScripts && !batchWarning && liveEstimate && selectedDraftCount > 0 && (
            <>
              {fitNotice && <div role="status">{fitNotice}</div>}
              {t('Est. per clip: {usd}', { usd: fmtUsd(liveEstimate.unitShotUsd) })}
              {videoEstimate && ` · ${videoEstimate}`}
              {` · ${t('Actual charges may vary.')}`}
            </>
          )}
          {!tooManyScripts && !batchWarning && !liveEstimate && selectedVideoModel && selectedDraftCount > 0 && (
            <>
              {!reviewFirst && castEstimateUsd !== undefined &&
                `${t('Turnaround')} ${t('Est. {usd}', { usd: fmtUsd(castEstimateUsd) })} · `}
              {t('No video estimate for {model}.', { model: selectedVideoModel.label })}
              {` ${t('Actual charges may vary.')}`}
            </>
          )}
        </div>
        <Button
          variant="primary"
          size="lg"
          type="button"
          className="od-wa-cta-full"
          loading={submitting}
          icon={<RemixIcon name="sparkling-line" size={15} />}
          disabled={disabled}
          onClick={() => fitNotice ? setReview({ drafts, scope }) : onSubmitBatch()}
        >
          {submitting ? t('Queueing cloud batch...') : submitLabel}
        </Button>
      </div>
    </section>
  );
}
