import { Suspense } from 'react';
import { Button } from 'open-design-ui/button';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { Tooltip } from '../components/ui/Tooltip';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { warmModule } from '../utils/chunkLoadRecovery';
import { lazyWithChunkReload } from '../utils/chunkReload';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { useCloudDisklessMode } from '../utils/cloudRuntime';
import { WorkflowAppsHostPage } from './WorkflowAppsHostPage';
import { DramaAdIntakePanel } from './DramaAdIntakePanel';
import { TurnaroundReview } from './TurnaroundImage';
import { useWorkflowAppWorkbench } from './useWorkflowAppWorkbench';
import './workflowApps.css';

const loadDramaAdQueuePanel = () =>
  import('./DramaAdQueuePanel').then((m) => ({ default: m.DramaAdQueuePanel }));
const loadDramaAdStagePanel = () =>
  import('./DramaAdStagePanel').then((m) => ({ default: m.DramaAdStagePanel }));
const loadSchemaWorkflowAppMain = () =>
  import('./SchemaWorkflowAppMain').then((m) => ({ default: m.SchemaWorkflowAppMain }));
const loadDramaAdModals = () =>
  import('./DramaAdModals').then((m) => ({ default: m.DramaAdModals }));

const LazyDramaAdQueuePanel = lazyWithChunkReload(loadDramaAdQueuePanel);
const LazyDramaAdStagePanel = lazyWithChunkReload(loadDramaAdStagePanel);
const LazySchemaWorkflowAppMain = lazyWithChunkReload(loadSchemaWorkflowAppMain);
const LazyDramaAdModals = lazyWithChunkReload(loadDramaAdModals);

interface WorkflowAppPageProps {
  readonly slug?: string | null;
  readonly onSelectApp?: (slug: string) => void;
  readonly onBack?: () => void;
}

export function WorkflowAppPage({ slug, onSelectApp }: WorkflowAppPageProps) {
  const cloudDiskless = useCloudDisklessMode();
  const standaloneEnabled = useCloudFeatureEnabled('workflowAppsStandalone');
  if (cloudDiskless && standaloneEnabled) {
    return <WorkflowAppsHostPage slug={slug} onSelectApp={onSelectApp} />;
  }
  return <LegacyWorkflowAppPage slug={slug} />;
}

function LegacyWorkflowAppPage({ slug }: { readonly slug?: string | null }) {
  const { t } = useI18n();
  const wb = useWorkflowAppWorkbench(slug);
  const anyModalOpen =
    wb.cloneModalOpen || wb.exportModalOpen || wb.pricingModalOpen || Boolean(wb.lightboxUrl);
  const warmQueueAndStage = () => {
    void warmModule(loadDramaAdQueuePanel);
    void warmModule(loadDramaAdStagePanel);
  };
  const warmModals = () => {
    void warmModule(loadDramaAdModals);
  };

  return (
    <div className="od-wa-page">
      <header className="od-wa-topbar">
        <div className="od-wa-topbar-left">
          <span className="od-wa-topbar-title">
            <RemixIcon name="clapperboard-line" size={16} />
            <span>{t(wb.activeApp.headline)}</span>
          </span>
        </div>

        <div className="od-wa-topbar-right">
          {wb.activeApp.uiMode === 'drama_ad_workbench' && (
            <Button
              ref={wb.queueButtonRef}
              variant="ghost"
              size="sm"
              type="button"
              className="od-wa-queue-toggle"
              aria-expanded={wb.queueOpen}
              aria-controls={wb.queueOpen ? 'od-wa-queue' : undefined}
              icon={<RemixIcon name="stack-line" size={15} />}
              onMouseEnter={warmQueueAndStage}
              onFocus={warmQueueAndStage}
              onClick={() => wb.setQueueOpen((open) => !open)}
            >
              {t('24h Queue')}
              {wb.queueCounts.review > 0 ? (
                <span className="od-wa-tag od-wa-tag-review">{t('Pending')} {wb.queueCounts.review}</span>
              ) : wb.queueCounts.running > 0 && (
                <span className="od-wa-mono">{wb.queueCounts.running}</span>
              )}
              <RemixIcon name={wb.queueOpen ? 'arrow-down-s-line' : 'arrow-right-s-line'} size={14} />
            </Button>
          )}
          <Tooltip label={t('Workspace concurrency & model USD pricing')} side="bottom">
            <Button
              variant="plain"
              type="button"
              className="od-wa-slot-pill"
              onMouseEnter={warmModals}
              onFocus={warmModals}
              onClick={() => wb.setPricingModalOpen(true)}
            >
              <span className="od-wa-pulse-dot" aria-hidden="true" />
              <span>
                {t('Slots')}{' '}
                <strong className="od-wa-mono">{`${wb.activeRunCount}/${wb.concurrencyLimit}`}</strong>
              </span>
            </Button>
          </Tooltip>
          <Tooltip label={t('Copy share link')} side="bottom">
            <Button
              variant="ghost"
              size="sm"
              type="button"
              aria-label={t('Copy share link')}
              icon={<RemixIcon name="share-forward-line" size={15} />}
              onClick={() => void wb.handleCopyShareLink()}
            />
          </Tooltip>
        </div>
      </header>

      {wb.authRequired && (
        <div className="od-wa-notice-strip od-wa-notice-auth" role="status">
          <span className="od-wa-notice-text">
            <RemixIcon name="user-line" size={14} />
            <span>{t('Sign in to OpenDesign to submit 24h cloud jobs and view your team queue.')}</span>
          </span>
          <Button variant="primary" size="sm" type="button" onClick={() => wb.triggerSignIn('header_signin')}>
            {t('Sign in now')}
          </Button>
        </div>
      )}
      <StudioToastViewport {...wb.toast} />

      {wb.activeApp.uiMode === 'drama_ad_workbench' ? (
        <TurnaroundReview runs={wb.runs}>
        <main className="od-wa-workbench" data-queue={wb.queueOpen} data-stage={wb.stageOpen}>
          <DramaAdIntakePanel
            drafts={wb.drafts}
            activeDraft={wb.activeDraft}
            selectedDraftCount={wb.selectedDraftCount}
            batchWarning={wb.batchWarning}
            runMode={wb.runMode}
            modelPresetId={wb.modelPresetId}
            modelSelectOptions={wb.modelSelectOptions}
            pickerImageModels={wb.pickerImageModels}
            pickerVideoModels={wb.pickerVideoModels}
            liveImageModels={wb.liveImageModels}
            liveVideoModels={wb.liveVideoModels}
            selectedImageModel={wb.selectedImageModel}
            selectedVideoModel={wb.selectedVideoModel}
            catalogLoading={wb.catalogLoading}
            previewCatalogNeeded={wb.previewCatalogNeeded}
            catalogProviders={wb.catalogProviders}
            unifiedCloudOnly={wb.unifiedCloudOnly}
            accountPrompt={wb.accountPrompt}
            account={wb.account}
            modelProvidersEnabled={wb.modelProvidersEnabled}
            adaptationNote={wb.adaptationNote}
            showNoteBox={wb.showNoteBox}
            liveEstimate={wb.liveEstimate}
            castEstimateUsd={wb.castEstimateUsd}
            submitting={wb.submitting}
            onAddBlankDraft={wb.addBlankDraft}
            onSelectDraft={wb.setActiveDraftId}
            onToggleDraftSelected={(id, selected) =>
              wb.setDrafts((prev) => prev.map((item) => (item.id === id ? { ...item, selected } : item)))
            }
            onUpdateActiveDraft={wb.updateActiveDraft}
            onRemoveActiveDraft={wb.removeActiveDraft}
            onFilesSelected={(files) => void wb.handleFilesSelected(files)}
            scene={wb.scene}
            onSceneUpload={files => void wb.handleProductPhoto(files, 'scenePhoto')}
            onProductPhotoChange={(files) => void wb.handleProductPhoto(files)}
            onPreviewProductPhoto={wb.setLightboxUrl}
            onRunModeChange={wb.setRunMode}
            onChooseImageModel={wb.setSelectedImageModelId}
            onChooseVideoModel={wb.setSelectedVideoModelId}
            onChooseModelPreset={wb.setModelPresetId}
            onLockedModelClick={wb.openLockedModelGate}
            onOpenModelSettings={wb.chrome?.openModelSettings}
            onConfigureProvider={
              wb.chrome?.openProviderSettings
                ? (providerId) => wb.chrome?.openProviderSettings?.(providerId)
                : undefined
            }
            onOpenPricing={() => wb.setPricingModalOpen(true)}
            onToggleNoteBox={() => wb.setShowNoteBox((prev) => !prev)}
            onAdaptationNoteChange={wb.setAdaptationNote}
            onSubmitBatch={() => void wb.handleSubmitDramaBatch()}
          />

          {wb.queueOpen && (
            <Suspense fallback={null}>
              <LazyDramaAdQueuePanel
                queueScope={wb.queueScope}
                queueFilter={wb.queueFilter}
                queueCounts={wb.queueCounts}
                filteredRuns={wb.filteredRuns}
                selectedRun={wb.selectedRun}
                todayCompleted={wb.todayCompletedCount}
                runVideoModelLabel={wb.runVideoModelLabel}
                onScopeChange={wb.setQueueScope}
                onFilterChange={wb.setQueueFilter}
                onManualRefresh={wb.refreshManual}
                onBatchApprove={() => void wb.handleBatchApprove()}
                onSelectRun={wb.showRun}
                onOpenExport={() => wb.setExportModalOpen(true)}
              />
            </Suspense>
          )}

          {wb.stageOpen && (
            <Suspense fallback={null}>
              <LazyDramaAdStagePanel
                activeSlug={wb.activeSlug}
                selectedRun={wb.selectedRun}
                selectedRunPreset={wb.selectedRunPreset}
                selectedRunCastUsd={wb.selectedRunCastUsd}
                rerollPreset={wb.rerollPreset}
                modelCheckWarning={wb.modelCheckWarning}
                alternativeVideoModels={wb.alternativeVideoModels}
                selectedVideoModel={wb.selectedVideoModel}
                stageTab={wb.stageTab}
                deliverMode={wb.deliverMode}
                castAdjustNote={wb.castAdjustNote}
                viewingCastVersion={wb.viewingCastVersion}
                runVideoModelLabel={wb.runVideoModelLabel}
                onStageTabChange={wb.setStageTab}
                onDeliverModeChange={wb.setDeliverMode}
                onCastAdjustNoteChange={wb.setCastAdjustNote}
                onViewingCastVersionChange={wb.setViewingCastVersion}
                onOpenLightbox={wb.setLightboxUrl}
                onOpenClone={() => { wb.setCloneScenes([]); wb.setClonePersonas([]); wb.setCloneModalOpen(true); }}
                onOpenExport={() => wb.setExportModalOpen(true)}
                onCloseStage={() => {
                  wb.setStageOpen(false);
                  window.requestAnimationFrame(() => wb.queueButtonRef.current?.focus());
                }}
                onConfirmRun={(run) => void wb.handleConfirmRun(run)}
                onRerollCast={(run) => void wb.handleRerollCast(run)}
                onRerollShot={wb.handleRerollShot}
                onRetryStitch={(run) => void wb.handleRetryStitch(run)}
                recoveringClips={wb.recoveringClips}
                retryingClips={wb.retryingClips}
                onRecoverClips={(run) => void wb.handleRecoverClips(run)}
                onCancelRun={(run) => void wb.handleCancelRun(run)}
              />
            </Suspense>
          )}
        </main>
        </TurnaroundReview>
      ) : (
        <Suspense fallback={null}>
          <LazySchemaWorkflowAppMain
            activeSlug={wb.activeSlug}
            activeApp={wb.activeApp}
            formTitle={wb.formTitle}
            formValues={wb.formValues}
            runs={wb.runs}
            submitting={wb.submitting}
            onFormTitleChange={wb.setFormTitle}
            onFormValueChange={(key, value) => wb.setFormValues((prev) => ({ ...prev, [key]: value }))}
            onSubmit={() => void wb.handleSubmitSchemaForm()}
            onRefresh={wb.refreshManual}
          />
        </Suspense>
      )}

      {anyModalOpen && (
        <Suspense fallback={null}>
          <LazyDramaAdModals
            activeSlug={wb.activeSlug}
            selectedRun={wb.selectedRun}
            selectedRunPreset={wb.selectedRunPreset}
            concurrencyLimit={wb.concurrencyLimit}
            pricingRows={wb.pricingRows}
            selectedShotCounts={wb.selectedShotCounts}
            cloneModalOpen={wb.cloneModalOpen}
            cloneCount={wb.cloneCount}
            cloneScenes={wb.cloneScenes}
            clonePersonas={wb.clonePersonas}
            exportModalOpen={wb.exportModalOpen}
            exportIncludes={wb.exportIncludes}
            pricingModalOpen={wb.pricingModalOpen}
            lightboxUrl={wb.lightboxUrl}
            onCloneModalOpenChange={wb.setCloneModalOpen}
            onCloneCountChange={wb.setCloneCount}
            onToggleCloneScene={(scene) =>
              wb.setCloneScenes((prev) => (prev.includes(scene) ? prev.filter((s) => s !== scene) : [...prev, scene]))
            }
            onToggleClonePersona={(persona) =>
              wb.setClonePersonas((prev) =>
                prev.includes(persona) ? prev.filter((p) => p !== persona) : [...prev, persona],
              )
            }
            onSubmitCloneVariants={() => void wb.handleCloneVariants()}
            onExportModalOpenChange={wb.setExportModalOpen}
            onToggleExportInclude={(key, on) =>
              wb.setExportIncludes((prev) => (on ? [...prev, key] : prev.filter((k) => k !== key)))
            }
            onPricingModalOpenChange={wb.setPricingModalOpen}
            onCloseLightbox={() => wb.setLightboxUrl(null)}
          />
        </Suspense>
      )}
    </div>
  );
}
