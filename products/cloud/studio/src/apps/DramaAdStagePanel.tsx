import { Button } from 'open-design-ui/button';
import './workflowAppsStage.css';
import { useMemo, useState } from 'react';
import { dramaShotEditor, type DramaShotEdit } from '../../../shared/drama-ad-shot-edit';
import { retryDramaSplits, supportsDramaProductReference, supportsDramaSceneReference } from '../../../shared/drama-ad-video';
import type { Model } from '../../../shared/gateway';
import {
  canRecoverDuringRender,
  estimateDramaVideoUsd,
  isWorkflowAppRunTerminal,
  type DramaAdModelPreset,
  type WorkflowAppRunRecord,
} from '../../../shared/workflow-apps';
import { Tab, Tabs, TabsList } from '../components/ui/Tabs';
import { Tooltip } from '../components/ui/Tooltip';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import {
  clampPercent,
  clipSummary,
  dramaJobError,
  dramaMediaLabel,
  dramaVideoWarning,
  fmtUsd,
  dramaRunLabel,
  getRunStatusLabel,
  isUnconfirmed,
  getRunStepLabel,
  mediaStageLabel,
  runProgressPercent,
  shotsAggregatePercent,
  statusTagClass,
  type DramaAdDeliverMode,
  type DramaAdStageTab,
} from './dramaAdHelpers';
import { TurnaroundImage } from './TurnaroundImage';
import { DramaRerollDialog, type RerollCharge } from './DramaRerollDialog';
import { DramaTurnaroundTab } from './DramaTurnaroundTab';
import { workflowArtifactDownloadUrl } from './workflowAppsClient';

interface DramaAdStagePanelProps {
  readonly activeSlug: string;
  readonly selectedRun: WorkflowAppRunRecord | null;
  readonly selectedRunPreset: DramaAdModelPreset | undefined;
  readonly selectedRunCastUsd: number | undefined;
  readonly rerollPreset: DramaAdModelPreset | undefined;
  readonly selectedVideoModel: Model | undefined;
  readonly modelCheckWarning?: string;
  readonly alternativeVideoModels: readonly Model[];
  readonly stageTab: DramaAdStageTab;
  readonly deliverMode: DramaAdDeliverMode;
  readonly castAdjustNote: string;
  readonly viewingCastVersion: number | null;
  readonly runVideoModelLabel: (run: WorkflowAppRunRecord) => string;
  readonly onStageTabChange: (tab: DramaAdStageTab) => void;
  readonly onDeliverModeChange: (mode: DramaAdDeliverMode) => void;
  readonly onCastAdjustNoteChange: (value: string) => void;
  readonly onViewingCastVersionChange: (version: number | null) => void;
  readonly onOpenLightbox: (url: string | null) => void;
  readonly onOpenClone: () => void;
  readonly onOpenExport: () => void;
  readonly onCloseStage: () => void;
  readonly onConfirmRun: (run: WorkflowAppRunRecord) => void;
  readonly onRerollCast: (run: WorkflowAppRunRecord) => void;
  readonly onRerollShot: (
    run: WorkflowAppRunRecord, shotIndex: number, retryAllFailed?: boolean, shotEdit?: DramaShotEdit,
  ) => void;
  readonly onRetryStitch: (run: WorkflowAppRunRecord) => void;
  readonly recoveringClips: boolean;
  readonly retryingClips: boolean;
  readonly onRecoverClips: (run: WorkflowAppRunRecord) => void;
  readonly onCancelRun: (run: WorkflowAppRunRecord) => void;
}

export function DramaAdStagePanel({
  activeSlug,
  selectedRun,
  selectedRunPreset,
  selectedRunCastUsd,
  rerollPreset,
  selectedVideoModel,
  modelCheckWarning,
  alternativeVideoModels,
  stageTab,
  deliverMode,
  castAdjustNote,
  viewingCastVersion,
  runVideoModelLabel,
  onStageTabChange,
  onDeliverModeChange,
  onCastAdjustNoteChange,
  onViewingCastVersionChange,
  onOpenLightbox,
  onOpenClone,
  onOpenExport,
  onCloseStage,
  onConfirmRun,
  onRerollCast,
  onRerollShot,
  onRetryStitch,
  recoveringClips,
  retryingClips,
  onRecoverClips,
  onCancelRun,
}: DramaAdStagePanelProps) {
  const { t } = useI18n();
  const [charge, setCharge] = useState<RerollCharge | null>(null);

  const availableDownloadSlots = useMemo(() => {
    if (!selectedRun) return [];
    const outputs = selectedRun.state.outputs ?? {};
    const orderedKeys = [
      'final',
      'clean',
      'rough_cut',
      'turnaround',
      'subtitles',
      'storyboard',
      ...Object.keys(outputs).filter(
        (key) => !['final', 'clean', 'rough_cut', 'turnaround', 'subtitles', 'storyboard'].includes(key),
      ),
    ];
    return orderedKeys
      .map((key) => outputs[key])
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
  }, [selectedRun]);

  const deliveryArtifact = useMemo(() => {
    if (!selectedRun) return null;
    const outputs = selectedRun.state.outputs ?? {};
    return outputs[deliverMode] ?? null;
  }, [selectedRun, deliverMode]);

  const selectedRunAllShotsReady = useMemo(() => {
    const shots = selectedRun?.state.shots ?? [];
    return shots.length > 0 && shots.every((s) => s.status === 'succeeded');
  }, [selectedRun]);

  const allShots = selectedRun?.state.shots ?? [];
  const doneCount = allShots.filter((s) => s.status === 'succeeded').length;
  const summary = clipSummary(allShots, t);
  const cast = selectedRun?.state.plan?.characters?.map((character) => character.name).join(', ');
  const reconciling = allShots.filter(s => s.status === 'running' && s.stage === 'awaiting_confirmation');
  const concurrencyQueuedCount = allShots.filter(s => s.status === 'running' && s.stage === 'queued_concurrency').length;
  const busyCount = allShots.filter(s => s.status === 'running').length - reconciling.length;
  const awaitingReview = selectedRun?.status === 'awaiting_confirmation';
  const processingShots = selectedRun?.currentStep === 'shots' &&
    (selectedRun.status === 'running' || selectedRun.status === 'queued');
  const runError = dramaJobError(selectedRun?.errorMessage, t);
  const trouble = allShots.filter(s => s.status === 'failed');
  const errCount = trouble.length;
  const shotsPct = shotsAggregatePercent(allShots);
  const showShotsBanner = allShots.length > 0 && !awaitingReview &&
    (processingShots || busyCount > 0 || errCount > 0 || selectedRun?.status === 'failed');
  const firstFailedShot = trouble[0];
  const switchedVideoModel =
    selectedRun && selectedVideoModel && selectedVideoModel.modelId !== selectedRun.input.videoModel
      ? selectedVideoModel
      : null;

  // A status check uses existing job IDs only. Resuming unsubmitted clips can incur charges.
  const failedVideoStep = selectedRun?.status === 'failed' && selectedRun.currentStep === 'shots';
  const canHandleFailures = selectedRun && (failedVideoStep || canRecoverDuringRender(selectedRun));
  const pendingClips = allShots.filter(s => s.status === 'pending' && !s.mediaJobId);
  const firstPending = pendingClips[0];
  const canResume = failedVideoStep && firstPending && doneCount + pendingClips.length === allShots.length &&
    selectedRun.state.turnaround?.status === 'succeeded' && selectedRun.state.plan &&
    (selectedRun.mode === 'auto' || selectedRun.state.turnaround.confirmedAt);
  const canRecover = canHandleFailures && allShots.some(s => (s.status === 'failed' || s.status === 'pending') && s.mediaJobId && s.stage !== 'invalid_output');
  const templateId = selectedRun?.state.plan?.templateId;
  const runRatio = selectedRun?.input.aspectRatio ?? '9:16';
  const directProduct = Boolean(!templateId && selectedRun?.input.productReference);
  const scene = selectedRun?.input.sceneReference;
  const acceptsReferences = (model: Model) => (!directProduct || supportsDramaProductReference(model)) &&
    (!scene || supportsDramaSceneReference(model, directProduct));
  const missingReferenceSupport = selectedVideoModel && !acceptsReferences(selectedVideoModel);
  const frameWarning = dramaVideoWarning(selectedVideoModel, [], t, alternativeVideoModels.filter(acceptsReferences), [runRatio]);
  const retrySplits = selectedRun && !templateId && !modelCheckWarning && !missingReferenceSupport
    ? retryDramaSplits(selectedRun, selectedVideoModel) : undefined;
  const retryCount = errCount + pendingClips.length + (retrySplits?.length ?? 0);
  // Invalidate consent if the run, selected model, rates or billable clips change during polling.
  const chargeScope = JSON.stringify([
    selectedRun?.runId, selectedRun?.status, selectedRun?.state.turnaround?.version, selectedRunCastUsd,
    runRatio, scene, selectedRun?.mode, selectedRun?.input.imageModel, selectedRun?.input.videoModel, selectedRunPreset?.shotUsd,
    selectedVideoModel?.modelId, modelCheckWarning, rerollPreset?.shotUsd, retryCount, Boolean(selectedRun?.state.plan),
    allShots.map(shot => [shot.index, shot.slot, shot.version, shot.durationSec, shot.status, shot.mediaJobId, shot.stage === 'recovery_only']),
  ]);
  const requestShot = (run: WorkflowAppRunRecord, index: number, batch = false) => {
    const count = batch ? retryCount : 1;
    const clips = batch ? [...trouble, ...pendingClips] : [{ index }];
    const ids = clips.map(shot => String(shot.index).padStart(2, '0')).join(', ');
    const model = selectedVideoModel?.label ?? runVideoModelLabel(run);
    setCharge({
      scope: chargeScope,
      target: t('Check clips {clips}', { clips: ids }) + ' · ' + model + ' × ' + count,
      estimate: rerollPreset && estimateDramaVideoUsd(rerollPreset, count),
      shot: { index, batch },
    });
  };
  const modelWarning = modelCheckWarning ?? frameWarning ?? (missingReferenceSupport
    ? scene ? t('Choose a video model that supports all reference images, including the scene.')
      : t('Choose a video model that accepts both the cast and product photos.')
    : canHandleFailures && (templateId || selectedRun.state.plan?.sourceTimeline) && !retrySplits
      ? dramaVideoWarning(selectedVideoModel, allShots.filter(s => s.status === 'failed' || pendingClips.includes(s)), t,
        alternativeVideoModels.filter(acceptsReferences), [runRatio])
      : undefined);
  const retryWarning = modelWarning && `${modelWarning} · ${t('Script Intake')} → ${t('Video model engine')}`;
  const recoverButton = canRecover && (
    <Button
      variant="primary"
      size="sm"
      type="button"
      loading={recoveringClips}
      disabled={retryingClips}
      onClick={() => onRecoverClips(selectedRun)}
    >
      {t('Check and recover original jobs')}
    </Button>
  );
  const resumeButton = canResume && selectedVideoModel && (
    <Button
      variant="primary"
      size="sm"
      type="button"
      disabled={retryingClips || Boolean(retryWarning)}
      onClick={() => requestShot(selectedRun, firstPending.index, true)}
    >
      {t('Continue with {model} ({count})', { model: selectedVideoModel.label, count: pendingClips.length })}
      {rerollPreset && ` · ${t('Est. {usd}', { usd: fmtUsd(estimateDramaVideoUsd(rerollPreset, pendingClips.length)) })}`}
    </Button>
  );

  const retryButton = selectedRun && firstFailedShot && (
    <Button
      variant="secondary"
      size="sm"
      type="button"
      icon={<RemixIcon name="refresh-line" size={12} />}
      disabled={!selectedVideoModel || recoveringClips || retryingClips || Boolean(retryWarning) || !canHandleFailures}
      onClick={() => requestShot(selectedRun, firstFailedShot.index, true)}
    >
      {retrySplits && selectedVideoModel
        ? t('Split and retry with {model} ({count} clips)', { model: selectedVideoModel.label, count: retryCount })
        : pendingClips.length && selectedVideoModel
        ? t('Continue with {model} ({count})', { model: selectedVideoModel.label, count: retryCount })
        : switchedVideoModel
        ? t('Retry failed with {model} ({count})', {
            model: switchedVideoModel.label,
            count: errCount,
          })
        : t('Retry all failed ({count})', { count: errCount })}
      {` · ${t('Billed again')}`}
      {rerollPreset && ` · ${t('Est. {usd}', { usd: fmtUsd(estimateDramaVideoUsd(rerollPreset, retryCount)) })}`}
    </Button>
  );
  const waiting = trouble.filter(isUnconfirmed);
  const awaitingCount = waiting.length + reconciling.length;
  const onlyUnconfirmed = waiting.length > 0 && waiting.length === trouble.length;
  const recoverySummary = trouble.length > 0 && selectedRun?.currentStep === 'shots' && (
    <div className="od-wa-stage-empty-desc" role="status">
      <strong>{t('Check clips {clips}', { clips: trouble.map(s => String(s.index).padStart(2, '0')).join(', ') })}</strong>
      <div>{t('Completed clips are kept. Assembly resumes when every clip is ready.')}</div>
      {retrySplits && <div>{t('Only failed clips with unsupported lengths are split. Total duration stays the same.')}</div>}
      {waiting.length > 0 && canRecover && <div>{t('Check original jobs first. A new attempt may incur another charge.')}</div>}
    </div>
  );

  return (
    <section className="od-wa-pane od-wa-stage" data-ratio={runRatio} aria-label={t('Stage & Delivery')}>
      {selectedRun && charge && charge.scope === chargeScope && (
        <DramaRerollDialog
          charge={charge}
          run={selectedRun}
          model={selectedVideoModel}
          onClose={() => setCharge(null)}
          onConfirm={edit => {
            setCharge(null);
            if (charge.shot) onRerollShot(selectedRun, charge.shot.index, charge.shot.batch, edit);
            else onRerollCast(selectedRun);
          }}
        />
      )}
      <div className="od-wa-pane-head">
        <div className="od-wa-pane-title">
          <span className="od-wa-step-num od-wa-mono">3</span>
          <span className="od-wa-pane-title-text">
            {selectedRun ? selectedRun.title : t('Hero Cinema Stage')}
          </span>
          {selectedRun && (
            <span className={statusTagClass(selectedRun.status)}>{dramaRunLabel(selectedRun, t)}</span>
          )}
        </div>

        <Tabs
          value={stageTab}
          onValueChange={(next) => {
            if (next === 'delivery' || next === 'cast' || next === 'shots') onStageTabChange(next);
          }}
        >
          <TabsList aria-label={t('Stage & Delivery')} className="od-wa-tabs-list">
            <Tab value="delivery" className="od-wa-tab">{t('Delivery')}</Tab>
            <Tab value="cast" className="od-wa-tab">
              {t('Turnaround')}
              {selectedRun?.status === 'awaiting_confirmation' && <span className="od-wa-dot-warn" />}
            </Tab>
            <Tab value="shots" className="od-wa-tab">{t('Shots')}</Tab>
          </TabsList>
        </Tabs>

        <div className="od-wa-head-actions">
          <Tooltip label={t('Clone variants')} side="bottom">
            <Button
              variant="secondary"
              size="sm"
              type="button"
              icon={<RemixIcon name="file-copy-line" size={13} />}
              disabled={!selectedRun || selectedRun.status !== 'succeeded'}
              onClick={onOpenClone}
            >
              {t('Clone')}
            </Button>
          </Tooltip>
          <Button
            variant="primary"
            size="sm"
            type="button"
            icon={<RemixIcon name="download-2-line" size={13} />}
            disabled={!selectedRun || selectedRun.status !== 'succeeded'}
            onClick={onOpenExport}
          >
            {t('Export ZIP')}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            type="button"
            aria-label={t('Close')}
            icon={<RemixIcon name="close-line" size={16} />}
            onClick={onCloseStage}
          />
        </div>
      </div>

      <div className="od-wa-stage-body" key={`${selectedRun?.runId}-${stageTab}-${selectedRun?.status === 'succeeded'}`}>
        {!selectedRun ? (
          <div className="od-wa-cinema-card">
            <div className="od-wa-cinema-viewport">
              <div className="od-wa-stage-empty">
                <div className="od-wa-stage-phone" aria-hidden="true">
                  <RemixIcon name="play-circle-line" size={24} />
                  <span className="od-wa-mono">{runRatio}</span>
                </div>
                <div className="od-wa-stage-empty-title">{t('Ready for 24h Batch Production')}</div>
                <div className="od-wa-stage-empty-desc">
                  {t('Queue scripts to see turnarounds, clips and clean cuts here.')}
                </div>
                <div className="od-wa-flow-pills">
                  <span className="od-wa-flow-pill">{t('Step 1 · Drop DOCX/TXT')}</span>
                  <span className="od-wa-flow-pill">{t('Step 2 · Approve 3:2 Cast')}</span>
                  <span className="od-wa-flow-pill">{t('Step 3 · Clips & Clean Cut')}</span>
                </div>
              </div>
            </div>
          </div>
        ) : stageTab === 'delivery' ? (
          <>
            <div className="od-wa-cinema-card">
              <div className="od-wa-cinema-top">
                <Tabs
                  value={deliverMode}
                  onValueChange={(next) => {
                    if (next === 'final' || next === 'clean' || next === 'rough_cut' || next === 'turnaround') {
                      onDeliverModeChange(next);
                    }
                  }}
                >
                  <TabsList aria-label={t('Delivery')} className="od-wa-tabs-list">
                    <Tab value="final" className="od-wa-tab">{t('Final Video')}</Tab>
                    <Tab value="clean" className="od-wa-tab">{t('Clean Cut (Editors)')}</Tab>
                    <Tab value="rough_cut" className="od-wa-tab">{t('Rough Cut')}</Tab>
                    <Tab value="turnaround" className="od-wa-tab">{t('Turnaround')}</Tab>
                  </TabsList>
                </Tabs>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
                  {selectedRunAllShotsReady &&
                    selectedRun.status !== 'running' &&
                    selectedRun.status !== 'queued' && (
                      <Button
                        variant="secondary"
                        size="sm"
                        type="button"
                        icon={<RemixIcon name="refresh-line" size={12} />}
                        onClick={() => onRetryStitch(selectedRun)}
                      >
                        {t('Re-stitch (free)')}
                      </Button>
                    )}
                  <span className="od-wa-stage-meta od-wa-mono">
                    {`${runRatio} · ${runVideoModelLabel(selectedRun)}`}
                  </span>
                </div>
              </div>

              <div className="od-wa-cinema-viewport">
                {deliveryArtifact && deliveryArtifact.kind === 'video' && deliveryArtifact.url ? (
                  <video
                    key={deliveryArtifact.url}
                    src={deliveryArtifact.url}
                    controls
                    playsInline
                    preload="auto"
                    className="od-wa-media-el"
                  />
                ) : deliveryArtifact?.kind === 'image' ? (
                  <TurnaroundImage run={selectedRun} sheet={deliveryArtifact} label={dramaMediaLabel(deliveryArtifact.label, t)} onZoom={onOpenLightbox} />
                ) : (
                  <div className="od-wa-stage-empty">
                    <span className={statusTagClass(selectedRun.status)}>
                      {dramaRunLabel(selectedRun, t)}
                    </span>
                    {recoverySummary}
                    <div className="od-wa-stage-empty-desc">
                      {retryWarning || (recoverySummary
                        ? t('{done}/{total} clips ready', { done: doneCount, total: allShots.length })
                        : reconciling.length ? t('Checking the original job without resubmitting') : runError) ||
                          t('Current step: {step}. Persisted on server; closing this page will not interrupt the run.', {
                            step: getRunStepLabel(selectedRun, t),
                          })}
                    </div>
                    {(selectedRun.status === 'running' || selectedRun.status === 'queued') && (
                      <div className="od-wa-stage-progress">
                        <div className="od-wa-shot-progress-row">
                          <span className="od-wa-shot-progress-label">
                            <RemixIcon name="loader-4-line" size={13} className="od-wa-spin" />
                            <span>{getRunStepLabel(selectedRun, t)}</span>
                          </span>
                          <span className="od-wa-shot-progress-pct od-wa-mono">
                            {`${runProgressPercent(selectedRun)}%`}
                          </span>
                        </div>
                        <div className="od-wa-q-bar">
                          <div
                            className="od-wa-q-bar-fill od-wa-q-bar-run"
                            style={{ width: `${Math.max(8, runProgressPercent(selectedRun))}%` }}
                          />
                        </div>
                      </div>
                    )}
                    <div className="od-wa-chip-wrap od-wa-recovery-actions">
                      {recoverButton}
                      {resumeButton}
                      {retryButton}
                      {recoverySummary && (
                        <Button variant="secondary" size="sm" type="button" onClick={() => onStageTabChange('shots')}>
                          {t('View clips and retry individually')}
                        </Button>
                      )}
                      {selectedRun.status === 'failed' && selectedRunAllShotsReady && (
                        <Button
                          variant="primary"
                          size="sm"
                          type="button"
                          icon={<RemixIcon name="refresh-line" size={14} />}
                          onClick={() => onRetryStitch(selectedRun)}
                        >
                          {t('Retry stitch (free)')}
                        </Button>
                      )}
                      {selectedRunAllShotsReady && (
                        <Button
                          variant="secondary"
                          size="sm"
                          type="button"
                          icon={<RemixIcon name="film-line" size={14} />}
                          onClick={() => onStageTabChange('shots')}
                        >
                          {t('View completed clips')}
                        </Button>
                      )}
                      {selectedRun.status === 'awaiting_confirmation' && (
                        <Button
                          variant="primary"
                          size="sm"
                          type="button"
                          icon={<RemixIcon name="arrow-right-line" size={14} />}
                          onClick={() => onStageTabChange('cast')}
                        >
                          {t('Review 3:2 turnaround')}
                        </Button>
                      )}
                      {!isWorkflowAppRunTerminal(selectedRun.status) && (
                        <Button
                          variant="secondary"
                          size="sm"
                          type="button"
                          onClick={() => onCancelRun(selectedRun)}
                        >
                          {t('Cancel run')}
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="od-wa-tray-grid">
              <div className="od-wa-tray-card">
                <div className="od-wa-tray-hd">
                  <span>{t('Shots')}</span>
                  <span>{summary || getRunStepLabel(selectedRun, t)}</span>
                </div>
                {cast && <div className="od-wa-shot-line">{t('Cast: {roles}', { roles: cast })}</div>}
                <div className="od-wa-chip-wrap">
                  {allShots.map((shot) => (
                    <span key={shot.slot} className={statusTagClass(shot.status === 'pending' || shot.status === 'skipped'
                      ? 'queued' : shot.status)}>
                      {`${dramaMediaLabel(shot.label, t)} · ${t('{duration}s', { duration: shot.durationSec })}`}
                    </span>
                  ))}
                </div>
              </div>

              <div className="od-wa-tray-card">
                <div className="od-wa-tray-hd">
                  <span>{t('Editor Handoff Downloads')}</span>
                  {selectedRunPreset && selectedRun.state.spentUsd !== undefined && (
                    <span className="od-wa-mono od-wa-field-dim">
                      {t('Est. {usd}', { usd: fmtUsd(selectedRun.state.spentUsd) })}
                    </span>
                  )}
                </div>
                <div className="od-wa-dl-row">
                  {availableDownloadSlots.map((artifact) => (
                    <a
                      key={artifact.slot}
                      href={workflowArtifactDownloadUrl(activeSlug, selectedRun.runId, artifact.slot, true)}
                      className="od-wa-dl-link"
                      download
                    >
                      <RemixIcon name="download-2-line" size={13} />
                      <span>{dramaMediaLabel(artifact.label, t)}</span>
                    </a>
                  ))}
                </div>
              </div>
            </div>
          </>
        ) : stageTab === 'cast' ? (
          <DramaTurnaroundTab
            selectedRun={selectedRun}
            selectedRunPreset={selectedRunPreset}
            selectedRunCastUsd={selectedRunCastUsd}
            videoModel={runVideoModelLabel(selectedRun)}
            cast={cast}
            summary={summary}
            runError={runError}
            viewingCastVersion={viewingCastVersion}
            castAdjustNote={castAdjustNote}
            onOpenLightbox={onOpenLightbox}
            onViewingCastVersionChange={onViewingCastVersionChange}
            onCastAdjustNoteChange={onCastAdjustNoteChange}
            onConfirmRun={onConfirmRun}
            onRequestReroll={(target, estimate) => setCharge({ scope: chargeScope, target, estimate })}
          />
        ) : (
          <>
            <div className="od-wa-foot-row">
              <span className="od-wa-field-dim">
                {[summary, awaitingReview && t('Review cast')].filter(Boolean).join(' · ')}
              </span>
              {awaitingReview ? (
                <Button variant="secondary" size="sm" type="button" onClick={() => onStageTabChange('cast')}>
                  {t('Review 3:2 turnaround')}
                </Button>
              ) : (
                <span className="od-wa-mono od-wa-field-dim">
                  {rerollPreset
                    ? t('Est. per clip: {usd}', { usd: fmtUsd(rerollPreset.shotUsd) })
                    : t('Estimate unavailable')}
                </span>
              )}
            </div>

            {!showShotsBanner && retryWarning && !awaitingReview && (
              <div className="od-wa-shot-banner-err" role="alert">{retryWarning}</div>
            )}
            {showShotsBanner && (
              <div className="od-wa-shots-progress">
                <div className="od-wa-shots-progress-head">
                  <span>
                    {t('{done}/{total} clips ready', { done: doneCount, total: allShots.length })}
                    {busyCount > 0 ? ` · ${t('{count} rendering', { count: busyCount })}` : ''}
                    {awaitingCount > 0 ? ` · ${t('Awaiting confirmation')} (${awaitingCount})` : ''}
                    {errCount > waiting.length ? ` · ${t('{count} failed', { count: errCount - waiting.length })}` : ''}
                  </span>
                  <span className="od-wa-mono">{`${shotsPct}%`}</span>
                </div>
                {recoverySummary}
                {(selectedRunAllShotsReady && selectedRun.status === 'failed' || canRecover || canResume || firstFailedShot) && (
                  <div className="od-wa-chip-wrap">
                    {selectedRun.status === 'failed' && doneCount === allShots.length && allShots.length > 0 && (
                      <Button
                        variant="primary"
                        size="sm"
                        type="button"
                        icon={<RemixIcon name="refresh-line" size={12} />}
                        onClick={() => onRetryStitch(selectedRun)}
                      >
                        {t('Retry stitch (free)')}
                      </Button>
                    )}
                    {recoverButton}
                    {resumeButton}
                    {retryButton}
                  </div>
                )}
                <div className="od-wa-q-bar">
                  <div
                    className={
                      errCount > 0 && busyCount === 0
                        ? 'od-wa-q-bar-fill od-wa-q-bar-err'
                        : busyCount > 0
                          ? 'od-wa-q-bar-fill od-wa-q-bar-run'
                          : 'od-wa-q-bar-fill od-wa-q-bar-done'
                    }
                    style={{ width: `${shotsPct}%` }}
                  />
                </div>
                {concurrencyQueuedCount > 0 && (
                  <div className="od-wa-shots-concurrency-note" role="status">
                    <RemixIcon name="time-line" size={13} />
                    <span>
                      {t('Waiting for an available concurrency slot — clips will render sequentially without needing to resubmit.')}
                    </span>
                  </div>
                )}
                {(retryWarning || (runError && !onlyUnconfirmed)) && (selectedRun.status === 'failed' || errCount > 0) && (
                  <div className="od-wa-shot-banner-err">
                    <RemixIcon name="error-warning-line" size={14} />
                    <span>{retryWarning || runError}</span>
                  </div>
                )}
              </div>
            )}

            <div className="od-wa-shots-grid">
              {allShots.map((shot) => {
                const isErr = shot.status === 'failed';
                const isBusy = shot.status === 'running';
                const checking = (shot.status === 'pending' && shot.stage === 'checking_original') ||
                  (isBusy && shot.stage === 'awaiting_confirmation');
                const held = shot.status === 'pending' && shot.stage === 'recovery_only';
                const isPendingActive = shot.status === 'pending' && processingShots && !held && !checking;
                const shotPct = clampPercent(shot.progress);
                const hasRealShotPct = isBusy && shotPct !== null && shotPct > 0;
                const shotError = dramaJobError(shot.error, t) || (isErr ? runError : null);
                const shotStatusText = isErr && isUnconfirmed(shot) ? t('Awaiting confirmation')
                  : checking ? t('Awaiting confirmation')
                  : held ? t('Not submitted')
                  : shot.status === 'pending'
                  ? awaitingReview ? t('Review cast') : isPendingActive ? t('Queued') : t('Not started')
                  : shot.status === 'skipped' ? t('Not started') : getRunStatusLabel(shot.status, t);
                return (
                  <div
                    key={shot.slot}
                    className={isErr ? 'od-wa-shot-card od-wa-shot-card-err' : 'od-wa-shot-card'}
                  >
                    <div className="od-wa-shot-head">
                      <span className="od-wa-shot-title">
                        {`${dramaMediaLabel(shot.label, t)} · ${t('{duration}s', { duration: shot.durationSec })}`}
                      </span>
                      <span
                        className={
                          shot.status === 'succeeded'
                            ? 'od-wa-tag od-wa-tag-done'
                            : isErr
                              ? 'od-wa-tag od-wa-tag-err'
                              : isBusy
                                ? 'od-wa-tag od-wa-tag-run'
                                : 'od-wa-tag od-wa-tag-queue'
                        }
                      >
                        {shot.version > 1 ? `v${shot.version} · ${shotStatusText}` : shotStatusText}
                      </span>
                    </div>
                    {shot.camera && <div className="od-wa-shot-camera">{shot.camera}</div>}
                    {shot.status === 'succeeded' && shot.url && (
                      <div className="od-wa-shot-preview">
                        <video
                          key={shot.url}
                          src={shot.url}
                          controls
                          playsInline
                          preload="metadata"
                          className="od-wa-shot-video"
                        />
                      </div>
                    )}
                    <div className="od-wa-shot-line">
                      {shot.lines?.length
                        ? shot.lines.map((line, index) => (
                            <div key={index}>
                              <span className="od-wa-mono od-wa-field-dim">{`${t('{duration}s', { duration: line.startSec })} · `}</span>
                              {line.speaker && <strong>{line.speaker} </strong>}
                              {line.text}
                            </div>
                          ))
                        : shot.dialogue}
                    </div>
                    {checking && <div className="od-wa-field-dim">{t('Checking the original job without resubmitting')}</div>}
                    {!checking && (isBusy || isPendingActive) && (
                      <div className="od-wa-shot-progress">
                        <div className="od-wa-shot-progress-row">
                          <span className="od-wa-shot-progress-label">
                            <RemixIcon name="loader-4-line" size={12} className="od-wa-spin" />
                            <span>
                              {isPendingActive
                                ? t('Queued for submission...')
                                : mediaStageLabel(shot.stage, 'video', t)}
                            </span>
                          </span>
                          <span className="od-wa-shot-progress-pct od-wa-mono">
                            {hasRealShotPct ? `${Math.min(99, shotPct)}%` : t('Queued')}
                          </span>
                        </div>
                        <div className="od-wa-q-bar">
                          {hasRealShotPct ? (
                            <div
                              className="od-wa-q-bar-fill od-wa-q-bar-run"
                              style={{ width: `${Math.max(8, Math.min(99, shotPct))}%` }}
                            />
                          ) : (
                            <div className="od-wa-q-bar-fill od-wa-q-bar-run od-wa-bar-indeterminate" />
                          )}
                        </div>
                      </div>
                    )}
                    {isErr && (
                      <div className="od-wa-shot-err" role="alert">
                        <RemixIcon name="error-warning-line" size={13} />
                        <span>{shotError || t('Video generation failed')}</span>
                      </div>
                    )}
                    <div className="od-wa-shot-foot">
                      {shot.url ? (
                        <a
                          href={workflowArtifactDownloadUrl(activeSlug, selectedRun.runId, shot.slot, true)}
                          className="od-wa-dl-link"
                          download
                        >
                          <RemixIcon name="download-2-line" size={12} />
                          <span>{dramaMediaLabel(shot.label, t)}</span>
                        </a>
                      ) : (
                        <span className="od-wa-field-dim od-wa-mono">{shot.slot}</span>
                      )}
                      {!awaitingReview && (isErr || shot.status === 'succeeded') && (
                        <Button
                          variant="secondary"
                          size="sm"
                          type="button"
                          icon={<RemixIcon name="refresh-line" size={12} />}
                          disabled={recoveringClips || retryingClips || selectedRun.status === 'cancelled' || selectedRun.status === 'queued' || selectedRun.status === 'running' ||
                            selectedRun.state.turnaround?.status !== 'succeeded' || Boolean(modelCheckWarning || frameWarning || missingReferenceSupport) ||
                            Boolean((templateId || shot.promptEdited || selectedRun.state.plan?.sourceTimeline) && dramaVideoWarning(selectedVideoModel, [shot], t, [], [runRatio]))}
                          onClick={() => requestShot(selectedRun, shot.index)}
                        >
                          {isErr ? `${t('Retry')} · ${t('Billed again')}`
                            : selectedRun.state.plan && dramaShotEditor(shot, selectedRun.state.plan) ? t('Edit & Reroll') : t('Reroll')}
                          {isErr && rerollPreset && ` · ${t('Est. {usd}', { usd: fmtUsd(rerollPreset.shotUsd) })}`}
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
