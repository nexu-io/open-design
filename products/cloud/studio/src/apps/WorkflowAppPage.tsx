import { Button } from 'open-design-ui/button';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { Tooltip } from '../components/ui/Tooltip';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import '../motion/assets.css';
import { DramaAdIntakePanel } from './DramaAdIntakePanel';
import { DramaAdModals } from './DramaAdModals';
import { TurnaroundReview } from './TurnaroundImage';
import { DramaAdQueuePanel } from './DramaAdQueuePanel';
import { DramaAdStagePanel } from './DramaAdStagePanel';
import { SchemaWorkflowAppMain } from './SchemaWorkflowAppMain';
import { useWorkflowAppWorkbench } from './useWorkflowAppWorkbench';
import './workflowApps.css';
import './workflowAppsStage.css';
import './workflowAppsProduction.css';

interface WorkflowAppPageProps {
  readonly slug?: string | null;
  readonly onSelectApp?: (slug: string) => void;
  readonly onBack?: () => void;
}

export function WorkflowAppPage({ slug }: WorkflowAppPageProps) {
  const { t } = useI18n();
  const wb = useWorkflowAppWorkbench(slug);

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
              onClick={() => wb.setQueueOpen((open) => !open)}
            >
              {t('Production Queue')}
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
              onClick={() => wb.setPricingModalOpen(true)}
            >
              <span className="od-wa-pulse-dot" aria-hidden="true" />
              <span>
                {t('Slots')}{' '}
                <strong className="od-wa-mono">{`${wb.activeRunCount}/${wb.concurrencyLimit}`}</strong>
              </span>
            </Button>
          </Tooltip>
          {wb.production && (wb.stageOpen || wb.queueOpen) && <Button size="sm" type="button" variant="secondary"
            onClick={() => { wb.setStageOpen(false); wb.setQueueOpen(false); }}>{t('Continue writing')}</Button>}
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
            <span>{t('Sign in to OpenDesign to submit jobs and view the team production queue.')}</span>
          </span>
          <Button variant="primary" size="sm" type="button" onClick={() => wb.triggerSignIn('header_signin')}>
            {t('Sign in now')}
          </Button>
        </div>
      )}
      <StudioToastViewport {...wb.toast} />

      {wb.activeApp.uiMode === 'drama_ad_workbench' ? (
        <TurnaroundReview runs={wb.runs} ownerId={wb.production ? wb.ownerId : undefined}>
        <main className="od-wa-workbench" data-queue={wb.queueOpen} data-stage={wb.stageOpen}>
          <DramaAdIntakePanel
            production={wb.production}
            sceneCount={wb.sceneCount}
            titleOffset={wb.titleOffset}
            onVisualPhotosChange={wb.updateVisualPhotos}
            onSignIn={wb.authRequired ? () => wb.triggerSignIn('studio_generate') : undefined}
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
            previewCatalogNeeded={wb.previewCatalogNeeded}
            catalogProviders={wb.catalogProviders}
            unifiedCloudOnly={wb.unifiedCloudOnly}
            accountPrompt={wb.accountPrompt}
            account={wb.account}
            modelProvidersEnabled={wb.modelProvidersEnabled}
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
            onSubmitBatch={() => void wb.handleSubmitDramaBatch()}
          />

          {wb.queueOpen && (
            <DramaAdQueuePanel
              production={wb.production}
              runs={wb.runs}
              ownerId={wb.ownerId}
              onRename={wb.handleTaskChange}
              presets={wb.presets}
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
              onBatchApprove={wb.handleBatchApprove}
              onSelectRun={wb.showRun}
              onOpenExport={() => wb.setExportModalOpen(true)}
            />
          )}

          {wb.stageOpen && (
            <DramaAdStagePanel
              onEditImage={wb.production && wb.ownerId && wb.selectedRun?.userId === wb.ownerId ? wb.handleTaskChange : undefined}
              onCopyRun={wb.production && wb.ownerId && wb.selectedRun?.userId === wb.ownerId ? wb.copyRun : undefined}
              activeSlug={wb.activeSlug}
              selectedRun={wb.selectedRun}
              selectedRunPreset={wb.selectedRunPreset}
              selectedRunCastUsd={wb.selectedRunCastUsd}
              rerollPreset={wb.rerollPreset}
              modelCheckWarning={wb.modelCheckWarning}
              alternativeVideoModels={wb.alternativeVideoModels}
              selectedVideoModel={wb.selectedVideoModel}
              deliverMode={wb.deliverMode}
              castAdjustNote={wb.castAdjustNote}
              viewingCastVersion={wb.viewingCastVersion}
              runVideoModelLabel={wb.runVideoModelLabel}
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
              onConfirmRun={wb.handleConfirmRun}
              onRerollCast={(run) => void wb.handleRerollCast(run)}
              onRerollShot={wb.handleRerollShot}
              onRetryStitch={(run) => void wb.handleRetryStitch(run)}
              recoveringClips={wb.recoveringClips}
              retryingClips={wb.retryingClips}
              onRecoverClips={(run) => void wb.handleRecoverClips(run)}
              onCancelRun={(run) => void wb.handleCancelRun(run)}
            />
          )}
        </main>
        </TurnaroundReview>
      ) : (
        <SchemaWorkflowAppMain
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
      )}

      <DramaAdModals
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
    </div>
  );
}
