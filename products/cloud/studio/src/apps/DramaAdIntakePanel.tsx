import { useDraftPrices } from './dramaDraftPrices';
import { useDramaQuoteContext } from './dramaQuoteContext';
import { DRAMA_VISUAL_LIMITS, MAX_BATCH_ITEMS, type WorkflowAppRunMode } from '../../../shared/workflow-apps';
import { DramaDuration, VisualReferences, type PhotoUpdate } from './DramaVisualFields';
import { DramaSceneField, type SceneActions } from './DramaSceneField';
import { Button } from 'open-design-ui/button';
import { Checkbox } from 'open-design-ui/checkbox';
import { Input } from 'open-design-ui/input';
import { Modal } from 'open-design-ui/modal';
import { useId, useLayoutEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { assetMediaUrl } from '../../../shared/asset-library';
import type { Model, ProviderState } from '../../../shared/gateway';
import { FieldTrigger } from '../components/ui/FormField';
import { Select, type SelectOption } from '../components/ui/Select';
import { Tab, Tabs, TabsList } from '../components/ui/Tabs';
import { Tooltip } from '../components/ui/Tooltip';
import { useUnsentContent } from '../motion/unsentContent';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import type { CloudAccountSummary } from '../motion/AccountSettings';
import { CreationModelPicker } from '../motion/GenerationModelPickers';
import {
  clipSummary, fittedClipNotice, fmtUsd, productPhotoWarning, targetDurationWarning, type DraftProductPhoto, type PlannedDraft,
} from './dramaAdHelpers';
import { visualWarning } from './dramaProduction';

interface DramaAdIntakePanelProps extends SceneActions {
  readonly production?: boolean;
  readonly sceneCount?: number;
  readonly titleOffset?: number;
  readonly onVisualPhotosChange?: PhotoUpdate;
  readonly onSignIn?: () => void;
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
  readonly modelCheckWarning?: string;
  readonly previewCatalogNeeded: boolean;
  readonly catalogProviders: readonly ProviderState[];
  readonly unifiedCloudOnly: boolean;
  readonly accountPrompt: 'sign-in' | 'upgrade' | undefined;
  readonly account: CloudAccountSummary | null;
  readonly modelProvidersEnabled: boolean;
  readonly submitting: boolean;
  readonly onAddBlankDraft: () => void;
  readonly onSelectDraft: (id: string) => void;
  readonly onToggleDraftSelected: (id: string, selected: boolean) => void;
  readonly onUpdateActiveDraft: (patch: Partial<Pick<PlannedDraft, 'title' | 'script' | 'timingMode' | 'aspectRatio' | 'visualRequirements' | 'targetDurationSec'>>) => void;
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
  modelCheckWarning,
  previewCatalogNeeded,
  catalogProviders,
  unifiedCloudOnly,
  accountPrompt,
  account,
  modelProvidersEnabled,
  submitting,
  onAddBlankDraft,
  onSelectDraft,
  onToggleDraftSelected,
  production, sceneCount = 0, titleOffset = 0, onVisualPhotosChange, onSignIn,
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
  onSubmitBatch,
}: DramaAdIntakePanelProps) {
  const { t } = useI18n();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  useUnsentContent(() => drafts.some(item =>
    item.script.trim() || item.title.trim() || item.visualRequirements?.trim() ||
    item.aspectRatio === '16:9' || item.targetDurationSec !== undefined ||
    [item.productPhoto, item.scenePhoto, ...item.visualPhotos ?? []].some(photo =>
      photo?.status === 'ready' || photo?.status === 'uploading',
    ),
  ));

  const summaryId = useId();
  const editorId = useId();
  const editorBodyRef = useRef<HTMLTextAreaElement>(null);
  const expandedRowRef = useRef<HTMLDivElement>(null);
  const [collapsedId, setCollapsedId] = useState<string>();
  const multiple = drafts.length > 1;
  const expandedId = multiple && collapsedId === activeDraft?.id ? undefined : activeDraft?.id;

  useLayoutEffect(() => {
    if (collapsedId && collapsedId !== activeDraft?.id) setCollapsedId(undefined);
    const body = editorBodyRef.current;
    const row = expandedRowRef.current;
    const pane = row?.closest('.od-wa-pane-scroll');
    if (!body || !row || !pane) return;
    body.scrollTop = 0;
    // Collapsing the previous card can move the next heading above the viewport.
    const bounds = pane.getBoundingClientRect();
    const top = row.getBoundingClientRect().top;
    const editor = row.nextElementSibling;
    const end = (editor?.nextElementSibling ?? editor)?.getBoundingClientRect().bottom;
    // Show the following title if it fits, without hiding the start of a long script.
    const bottom = end && end - top <= bounds.height ? end : body.getBoundingClientRect().bottom;
    if (top < bounds.top || bottom > bounds.bottom) {
      pane.scrollTop += Math.min(top - bounds.top, Math.max(0, bottom - bounds.bottom));
    }
  }, [activeDraft?.id, collapsedId, multiple]);

  const plan = activeDraft?.plan;
  const frameLocked = submitting || activeDraft?.sceneJob?.status === 'generating';
  const tooManyScripts = selectedDraftCount > MAX_BATCH_ITEMS;
  const reviewFirst = runMode === 'confirm_turnaround';
  const prices = useDraftPrices(drafts, Boolean(batchWarning), selectedImageModel, selectedVideoModel);
  const { scope: quoteScope } = useDramaQuoteContext();
  const stageUsd = reviewFirst ? prices.images : prices.total;
  const fitNotice = fittedClipNotice(drafts, selectedVideoModel, t);
  const disabled = submitting || selectedDraftCount === 0 || tooManyScripts || Boolean(batchWarning) ||
    prices.loading || Boolean(fitNotice && stageUsd === undefined);
  const confirmCharge = fitNotice || production || (stageUsd === undefined && !onSignIn);
  const combined = sceneCount > 0 || (selectedDraftCount === 0 && production && activeDraft?.generateScene && !activeDraft.scenePhoto);
  const stageName = reviewFirst && combined
    ? t('Images now ({count})', { count: selectedDraftCount + sceneCount })
    : reviewFirst
    ? t('Stage 1 est. (turnaround · {count})', { count: selectedDraftCount })
    : t('Full run est. (auto · {count})', { count: selectedDraftCount });
  const submitLabel = reviewFirst && combined
    ? t('Queue cast and scenes ({count})', { count: selectedDraftCount })
    : reviewFirst
    ? t('Generate turnarounds & queue ({count})', { count: selectedDraftCount })
    : t('Queue for automatic production ({count})', { count: selectedDraftCount });
  const videoEstimate = reviewFirst && prices.video !== undefined && prices.total !== undefined
    ? t('Est. video: {video} · Total: {total}', { video: fmtUsd(prices.video), total: fmtUsd(prices.total) }) : undefined;
  const missingVideoEstimate = prices.video === undefined && selectedVideoModel
    ? t('No video estimate for {model}.', { model: selectedVideoModel.label }) : undefined;
  const [review, setReview] = useState<{ drafts: typeof drafts; scope: string }>();
  const scope = JSON.stringify([quoteScope, selectedImageModel?.id, selectedVideoModel?.id, runMode, prices.total, stageUsd]);
  useLayoutEffect(() => {
    if (review && (disabled || review.drafts !== drafts || review.scope !== scope)) setReview(undefined);
  }, [review, disabled, drafts, scope]);

  const draftTitle = (draft: PlannedDraft) =>
    draft.title.trim() || t('Script {num}', { num: titleOffset + drafts.indexOf(draft) + 1 });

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
      setCollapsedId(undefined);
      onFilesSelected(selectedFiles);
    }
  };

  const handleDrop = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    const droppedFiles = event.dataTransfer.files ? Array.from(event.dataTransfer.files) : [];
    if (droppedFiles.length > 0) {
      setCollapsedId(undefined);
      onFilesSelected(droppedFiles);
    }
  };

  // Restored drafts can be visible before the server flags or verified catalog.
  // Keep local validation active even if the current models are still unknown.
  const checkModels = production !== undefined && !catalogLoading && !modelCheckWarning;
  const draftRows = multiple ? drafts.map(item => {
    const expanded = item.id === expandedId;
    const warning = targetDurationWarning([item], t)
      ?? visualWarning([item], production, selectedImageModel, t, checkModels)
      ?? productPhotoWarning([item], selectedImageModel, selectedVideoModel, t, checkModels);
    const hasImage = [item.productPhoto, item.scenePhoto, ...item.visualPhotos ?? []].some(p => p?.status === 'ready');
    return (
      <div key={item.id} className="od-wa-draft-row" data-active={expanded} ref={expanded ? expandedRowRef : undefined}>
        {renderDraftCheckbox(item)}
        <Button
          variant="plain"
          type="button"
          className="od-wa-draft-select"
          title={warning}
          aria-description={warning}
          aria-expanded={expanded}
          aria-controls={expanded ? editorId : undefined}
          onClick={() => {
            setCollapsedId(expanded ? item.id : undefined);
            if (!expanded) onSelectDraft(item.id);
          }}
        >
          <span className="od-wa-draft-name">{draftTitle(item)}</span>
          {hasImage && <RemixIcon name="image-line" size={13} />}
          {(warning || item.plan.warnings.length > 0) && <RemixIcon name="error-warning-line" size={13} />}
          {item.aspectRatio === '16:9' && <span className="od-wa-mono">{item.aspectRatio}</span>}
          {item.sec > 0 && <span className="od-wa-draft-dur od-wa-mono">{`≈${t('{duration}s', { duration: item.sec })}`}</span>}
          <RemixIcon name={expanded ? 'arrow-down-s-line' : 'arrow-right-s-line'} size={16} />
        </Button>
      </div>
    );
  }) : [];

  if (activeDraft && expandedId) {
    const insertAt = multiple ? drafts.findIndex(item => item.id === expandedId) + 1 : 0;
    draftRows.splice(insertAt, 0,
      <div key="editor" id={editorId} className="od-wa-editor">
        <div className="od-wa-editor-head">
          {drafts.length === 1 && renderDraftCheckbox(activeDraft)}
          <Input
            type="text"
            className="h-auto min-w-0 flex-1 rounded-none border-0 bg-transparent ring-0 focus-within:ring-0"
            inputClassName="od-wa-editor-title px-0"
            value={activeDraft.title}
            maxLength={200} disabled={submitting}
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
          ref={editorBodyRef}
          className="od-wa-editor-body"
          value={activeDraft.script}
          onChange={(e) => onUpdateActiveDraft({ script: e.target.value })}
          aria-label={t('Script Intake')}
          aria-describedby={activeDraft.script.trim() ? summaryId : undefined}
          disabled={submitting}
          placeholder={t('One line per dialogue turn: Character: Line...')}
        />
        {onVisualPhotosChange && <VisualReferences key={'refs-' + activeDraft.id}
          label={t('Visual requirements')} value={activeDraft.visualRequirements ?? ''}
          placeholder={t('Describe characters, location and style. Paste or drop images, then refer to Image 1, Image 2…')}
          pinnedScene={production && !activeDraft.sceneJob ? activeDraft.scenePhoto : undefined}
          onRemoveScene={() => onSceneUpload(null)}
          chooseTargets={production} photos={activeDraft.visualPhotos ?? []} update={onVisualPhotosChange} onSignIn={onSignIn}
          disabled={submitting} preview={onPreviewProductPhoto} maxChars={DRAMA_VISUAL_LIMITS.maxRequirementChars}
          onChange={visualRequirements => onUpdateActiveDraft({ visualRequirements })} />}
        <ProductPhotoField
          key={activeDraft.id}
          photo={activeDraft.productPhoto}
          submitting={submitting}
          onProductPhotoChange={onProductPhotoChange}
          onPreviewProductPhoto={onPreviewProductPhoto}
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
        <DramaDuration key={'duration-' + activeDraft.id} draft={activeDraft} disabled={submitting}
          onChange={targetDurationSec => onUpdateActiveDraft({ targetDurationSec })} />
        {/* Servers without paired review still need the standalone scene workflow. */}
        {((!production && !onSignIn) || activeDraft.sceneJob) && (
          <DramaSceneField
            key={'scene-' + activeDraft.id}
            draft={activeDraft}
            scene={scene}
            onSceneUpload={onSceneUpload}
            model={selectedImageModel}
            preview={onPreviewProductPhoto}
            submitting={submitting}
          />
        )}
        {activeDraft.script.trim() && plan && (
          <div className="od-wa-editor-foot" id={summaryId}>
            <span>{t('The AI director identifies the cast during storyboarding.')}</span>
            {plan.shots.length > 0 && plan.turns > 0 && (
              <span>{t('Estimated dialogue turns: {turns}', { turns: plan.turns })}</span>
            )}
            <ScriptTiming draft={activeDraft} />
            {activeDraft.canUseOriginal && activeDraft.targetDurationSec === undefined && (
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
    );
  }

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

        <div className="od-wa-draft-list" data-multiple={multiple}>{draftRows}</div>

        <div className="od-wa-settings">
          <div className="od-wa-field-group od-wa-skip-review">
            <Checkbox checked={!reviewFirst} disabled={submitting}
              onChange={event => onRunModeChange(event.target.checked ? 'auto' : 'confirm_turnaround')}>
              {t('Skip image review and generate video directly')}
            </Checkbox>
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
                    <span>{production && activeDraft?.generateScene ? t('Image model') : t('Turnaround image model')}</span>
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
                    <span>{production && activeDraft?.generateScene ? t('Image model') : t('Turnaround image model')}</span>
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
      </div>

      <div className="od-wa-pane-foot">
        {confirmCharge && !disabled && review?.drafts === drafts && review.scope === scope && (
          <Modal
            open
            title={fitNotice ? t('Confirm adjusted estimate') : t('Confirm generation charges')}
            labels={{ close: t('Close'), cancel: t('Cancel'), confirm: submitLabel }}
            onOpenChange={open => { if (!open) setReview(undefined); }}
            onConfirm={() => { if (!prices.current()) return false; setReview(undefined); onSubmitBatch(); }}
          >
            {fitNotice && <strong>{fitNotice}</strong>}
            <div>{stageName} · {stageUsd === undefined ? t('Estimate unavailable') : fmtUsd(stageUsd)}</div>
            {production && <div>
              {t('Character turnaround')} × {selectedDraftCount}
              {sceneCount > 0 && ` · ${t('Scene image')} × ${sceneCount}`}
            </div>}
            <div>{reviewFirst ? t('Video generation starts after approval and is billed separately.')
              : t('This includes automatic video generation without image review.')}</div>
            {(videoEstimate || missingVideoEstimate) && <div>{videoEstimate ?? missingVideoEstimate}</div>}
            <div>{t('Actual charges may vary.')}</div>
          </Modal>
        )}
        <div className="od-wa-est-box">
          <span className="od-wa-field-dim">{stageName}</span>
          <span className="od-wa-est-usd od-wa-mono">
            {prices.loading ? t('Estimating…') : !tooManyScripts && !batchWarning && stageUsd !== undefined ? fmtUsd(stageUsd) : t('Estimate unavailable')}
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
          {!tooManyScripts && !batchWarning && selectedDraftCount > 0 && !prices.loading && (
            <>
              {fitNotice && <div role="status">{fitNotice}</div>}
              {[
                prices.perClip && t('Est. per clip: {usd}', { usd: prices.perClip }),
                videoEstimate,
                prices.images === undefined && t('Image estimate unavailable.'),
                !reviewFirst && prices.images !== undefined && prices.video === undefined &&
                  t('Images now ({count})', { count: selectedDraftCount + sceneCount }) + ' ' + fmtUsd(prices.images),
                missingVideoEstimate,
                t('Actual charges may vary.'),
              ].filter(Boolean).join(' · ')}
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
          onClick={() => {
            if (!prices.current()) return;
            if (confirmCharge) setReview({ drafts, scope });
            else onSubmitBatch();
          }}
        >
          {submitting ? t('Submitting to the production queue...') : submitLabel}
        </Button>
      </div>
    </section>
  );
}
