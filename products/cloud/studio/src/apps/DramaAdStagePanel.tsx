import { Button } from 'open-design-ui/button';
import './workflowAppsStage.css';
import { useState } from 'react';
import { dramaShotEditor, type DramaShotEdit } from '../../../shared/drama-ad-shot-edit';
import { isDramaDurationLocked } from '../../../shared/drama-ad-shot-timing';
import { retryDramaSplits, supportsDramaProductReference, supportsDramaSceneReference } from '../../../shared/drama-ad-video';
import { dramaDurations } from '../../../shared/drama-ad-video-options';
import type { Model } from '../../../shared/gateway';
import {
  canRecoverDuringRender,
  isWorkflowAppRunTerminal,
  type WorkflowAppRunRecord,
  type WorkflowAppShotState,
} from '../../../shared/workflow-apps';
import { DramaDelivery, DramaSection, DramaSettings } from './DramaDelivery';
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
} from './dramaAdHelpers';
import { DramaRerollDialog, type RerollCharge } from './DramaRerollDialog';
import { DramaImageReview, type EditImage } from './DramaImageReview';
import { useDramaQuoteContext } from './dramaQuoteContext';
import { runVideoSpecs } from './dramaQuoteSpecs';
import { savedVideoModel, useRetryQuotes } from './dramaRunQuotes';
import { DramaTurnaroundTab } from './DramaTurnaroundTab';
import { workflowArtifactDownloadUrl } from './workflowAppsClient';

interface DramaAdStagePanelProps {
  readonly activeSlug: string;
  readonly selectedRun: WorkflowAppRunRecord | null;
  readonly runImageModel?: Model;
  readonly selectedVideoModel: Model | undefined;
  readonly modelCheckWarning?: string;
  readonly alternativeVideoModels: readonly Model[];
  readonly deliverMode: DramaAdDeliverMode;
  readonly castAdjustNote: string;
  readonly viewingCastVersion: number | null;
  readonly runVideoModelLabel: (run: WorkflowAppRunRecord) => string;
  readonly onDeliverModeChange: (mode: DramaAdDeliverMode) => void;
  readonly onCastAdjustNoteChange: (value: string) => void;
  readonly onViewingCastVersionChange: (version: number | null) => void;
  readonly onOpenLightbox: (url: string | null) => void;
  readonly onOpenExport: () => void;
  readonly onConfirmRun: (run: WorkflowAppRunRecord) => void | Promise<void>;
  readonly onEditImage?: EditImage;
  readonly onCopyRun?: (run: WorkflowAppRunRecord) => void;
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
  runImageModel,
  selectedVideoModel,
  modelCheckWarning,
  alternativeVideoModels,
  deliverMode,
  castAdjustNote,
  viewingCastVersion,
  runVideoModelLabel,
  onDeliverModeChange,
  onCastAdjustNoteChange,
  onViewingCastVersionChange,
  onOpenLightbox,
  onOpenExport,
  onConfirmRun, onEditImage, onCopyRun,
  onRerollCast,
  onRerollShot,
  onRetryStitch,
  recoveringClips,
  retryingClips,
  onRecoverClips,
  onCancelRun,
}: DramaAdStagePanelProps) {
  const { t } = useI18n();
  const { videoModels, scope } = useDramaQuoteContext();
  const [charge, setCharge] = useState<RerollCharge | null>(null);

  const allShots = selectedRun?.state.shots ?? [];
  const doneCount = allShots.filter((s) => s.status === 'succeeded').length;
  const selectedRunAllShotsReady = allShots.length > 0 && doneCount === allShots.length;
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
  const reviewImages = awaitingReview || (selectedRun?.currentStep === 'turnaround' && selectedRun.status === 'failed');
  const showClips = !reviewImages && selectedRun?.status !== 'succeeded' && allShots.length > 0 && (selectedRun?.currentStep === 'shots' ||
    selectedRun?.currentStep === 'stitch' || selectedRun?.status === 'failed' || selectedRun?.status === 'cancelled');
  const showShotsBanner = showClips && selectedRun?.status !== 'cancelled' &&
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
  const alternatives = alternativeVideoModels.filter(acceptsReferences);
  const frameWarning = dramaVideoWarning(selectedVideoModel, [], t, alternatives, [runRatio]);
  const fixedTarget = selectedRun?.input.targetDurationSec !== undefined;
  const durationOptions = selectedVideoModel && selectedVideoModel.source !== 'builtin' && dramaDurations(selectedVideoModel);
  const hasLockedDuration = (shot: WorkflowAppShotState) =>
    selectedRun && isDramaDurationLocked(selectedRun.input, selectedRun.state.plan, shot);
  const retrySplits = selectedRun && !templateId && !modelCheckWarning && !missingReferenceSupport
    ? retryDramaSplits(selectedRun, selectedVideoModel) : undefined;
  const retryCount = errCount + pendingClips.length + (retrySplits?.length ?? 0);
  const retryModel = selectedVideoModel ?? (selectedRun ? savedVideoModel(selectedRun, videoModels) : undefined);
  const retryClips = [...trouble, ...pendingClips];
  const retry = useRetryQuotes(canHandleFailures ? selectedRun : null, retryModel, retryClips, retrySplits);
  const retryPrice = (usd?: number) => retry.loading ? t('Estimating…')
    : usd === undefined ? t('Estimate unavailable') : t('Est. {usd}', { usd: fmtUsd(usd) });
  // Updating a quote must not discard an edited prompt. Data changes still invalidate the order.
  const chargeScope = JSON.stringify([
    scope, selectedRun?.runId, selectedRun?.status, selectedRun?.state.turnaround?.version, selectedRun?.state.scene?.version,
    runRatio, scene, selectedRun?.mode, selectedRun?.input.imageModel, selectedRun?.input.videoModel,
    retryModel?.id, modelCheckWarning, retrySplits, templateId, selectedRun?.input.productReference, Boolean(selectedRun?.state.plan),
    selectedRun?.input.targetDurationSec, durationOptions,
    allShots.map(shot => [shot.index, shot.slot, shot.version, shot.durationSec, shot.status, shot.mediaJobId, shot.stage === 'recovery_only']),
  ]);
  const requestShot = (run: WorkflowAppRunRecord, index: number, batch = false) => {
    const count = batch ? retryCount : 1;
    const clips = batch ? retryClips : allShots.filter(shot => shot.index === index);
    const ids = clips.map(shot => String(shot.index).padStart(2, '0')).join(', ');
    const model = selectedVideoModel?.label ?? runVideoModelLabel(run);
    setCharge({
      scope: chargeScope,
      target: t('Check clips {clips}', { clips: ids }) + ' · ' + model + ' × ' + count,
      specs: batch ? retry.specs : runVideoSpecs(run, retryModel, clips),
      shot: { index, batch },
    });
  };
  const modelWarning = modelCheckWarning ?? frameWarning ?? (missingReferenceSupport
    ? scene ? t('Choose a video model that supports all reference images, including the scene.')
      : t('Choose a video model that accepts both the cast and product photos.')
    : fixedTarget && !durationOptions ? t('Choose a video model that supports a fixed duration.') : undefined);
  // A split batch has already checked both parts. Single retries cannot use that split.
  const canRedo = selectedRun?.status === 'succeeded' || selectedRun?.status === 'failed';
  const checkedClips = canHandleFailures ? retryClips : canRedo ? allShots : [];
  const retryIssue = modelWarning ?? (retrySplits ? undefined
    : dramaVideoWarning(selectedVideoModel, checkedClips.filter(hasLockedDuration), t, alternatives, [runRatio]));
  const retryWarning = retryIssue && `${retryIssue} · ${t('Script Intake')} → ${t('Video model engine')}`;
  const canReroll = (shot: WorkflowAppShotState) =>
    !recoveringClips && !retryingClips && canRedo && selectedRun.state.turnaround?.status === 'succeeded' && !modelWarning &&
    !(hasLockedDuration(shot) && dramaVideoWarning(selectedVideoModel, [shot], t, [], [runRatio]));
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
      disabled={retryingClips || Boolean(retryWarning) || retry.loading}
      onClick={() => requestShot(selectedRun, firstPending.index, true)}
    >
      {t('Continue with {model} ({count})', { model: selectedVideoModel.label, count: pendingClips.length })}
      {' · '}{retryPrice(retry.total)}
    </Button>
  );

  const retryButton = selectedRun && firstFailedShot && (
    <Button
      variant="secondary"
      size="sm"
      type="button"
      icon={<RemixIcon name="refresh-line" size={12} />}
      disabled={!selectedVideoModel || recoveringClips || retryingClips || Boolean(retryWarning) || !canHandleFailures || retry.loading}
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
      {' · '}{retryPrice(retry.total)}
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

  const otherAssets = Object.values(selectedRun?.state.outputs ?? {}).filter(
    asset => asset && !allShots.some(shot => shot.slot === asset.slot),
  );
  const shotDialogue = (shot: WorkflowAppShotState) => (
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
  );
  const details = selectedRun && (
    <div className="od-wa-task-details">
      {!showClips && allShots.length > 0 && <DramaSection title={t('Shots')}>
        {allShots.map(shot => <div key={shot.slot} className="od-wa-planned-shot">
          <strong>{dramaMediaLabel(shot.label, t)} · {t('{duration}s', { duration: shot.durationSec })}</strong>
          {shotDialogue(shot)}
        </div>)}
      </DramaSection>}
      {!reviewImages && selectedRun.state.turnaround?.status === 'succeeded' &&
        <DramaSection title={selectedRun.state.scene ? t('Approved turnaround and scene') : t('Character turnaround')}>
          <DramaImageReview run={selectedRun} preview={onOpenLightbox} />
        </DramaSection>}
      <DramaSection title={t('Script and generation settings')}>
        <DramaSettings run={selectedRun} videoModel={runVideoModelLabel(selectedRun)} onZoom={onOpenLightbox} />
      </DramaSection>
    </div>
  );

  const imagePanel = selectedRun && reviewImages && (
    selectedRun.state.scene || selectedRun.input.generateScene || (onEditImage && !selectedRun.state.turnaround?.confirmedAt) ? (
      <DramaImageReview key={JSON.stringify([selectedRun.runId, selectedRun.status, selectedRun.state.turnaround?.version,
        selectedRun.state.scene?.version, scope])}
        run={selectedRun} imageModel={runImageModel}
        onEdit={onEditImage} onConfirm={onConfirmRun} preview={onOpenLightbox}>
        {details}
      </DramaImageReview>
    ) : <>
      <DramaTurnaroundTab
        selectedRun={selectedRun}
        imageModel={runImageModel}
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
        onRequestReroll={(target, specs) => setCharge({ scope: chargeScope, target, specs })}
      />
      {details}
    </>
  );

  const clipProgress = selectedRun && showClips && (
    <>
      {!showShotsBanner && retryWarning && (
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
            ? isPendingActive ? t('Queued') : t('Not started')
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
              {shotDialogue(shot)}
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
              {(shot.url || isErr || shot.status === 'succeeded') && <div className="od-wa-shot-foot">
                {shot.url && (
                  <a
                    href={workflowArtifactDownloadUrl(activeSlug, selectedRun.runId, shot.slot, true)}
                    className="od-wa-dl-link"
                    download
                  >
                    <RemixIcon name="download-2-line" size={12} />
                    <span>{dramaMediaLabel(shot.label, t)}</span>
                  </a>
                )}
                {(isErr || shot.status === 'succeeded') && (
                  <Button
                    variant="secondary"
                    size="sm"
                    type="button"
                    icon={<RemixIcon name="refresh-line" size={12} />}
                    disabled={!canReroll(shot)}
                    onClick={() => requestShot(selectedRun, shot.index)}
                  >
                    {isErr ? `${t('Retry')} · ${t('Billed again')}`
                      : selectedRun.state.plan && dramaShotEditor(shot, selectedRun.state.plan) ? t('Edit & Reroll') : t('Reroll')}
                    {isErr && !retrySplits && ` · ${retryPrice(retry.single(shot))}`}
                  </Button>
                )}
              </div>}
            </div>
          );
        })}
      </div>
    </>
  );

  return (
    <section className="od-wa-pane od-wa-stage" data-ratio={runRatio} aria-label={t('Stage & Delivery')}>
      {selectedRun && charge && charge.scope === chargeScope && (
        <DramaRerollDialog
          charge={charge}
          run={selectedRun}
          model={retryModel}
          onClose={() => setCharge(null)}
          onConfirm={edit => {
            setCharge(null);
            if (charge.shot) onRerollShot(selectedRun, charge.shot.index, charge.shot.batch, edit);
            else onRerollCast(selectedRun);
          }}
        />
      )}
      {selectedRun?.status === 'succeeded' ? (
        <DramaDelivery key={selectedRun.runId} run={selectedRun} videoModel={runVideoModelLabel(selectedRun)}
          mode={deliverMode} selectMode={onDeliverModeChange}
          onCopy={onCopyRun} onExport={onOpenExport} onZoom={onOpenLightbox}
          onStitch={selectedRunAllShotsReady ? () => onRetryStitch(selectedRun) : undefined}
          retryWarning={retryWarning} canReroll={canReroll}
          onReroll={shot => requestShot(selectedRun, shot.index)} />
      ) : <>
        <div className="od-wa-pane-head">
          <div className="od-wa-pane-title">
            <span className="od-wa-step-num od-wa-mono">3</span>
            <span className="od-wa-pane-title-text">
              {awaitingReview ? t('Review before rendering') : t('Task details')}
            </span>
            {selectedRun && !awaitingReview && (
              <span className={statusTagClass(selectedRun.status)}>{dramaRunLabel(selectedRun, t)}</span>
            )}
          </div>
          <div className="od-wa-head-actions">
            {selectedRun && !isWorkflowAppRunTerminal(selectedRun.status) && (
              <Button variant="ghost" size="sm" type="button" onClick={() => onCancelRun(selectedRun)}>
                {t('Cancel run')}
              </Button>
            )}
            {selectedRun?.input.script && onCopyRun && <Button type="button" variant="ghost" size="sm"
              onClick={() => onCopyRun(selectedRun)}>{t('Copy task')}</Button>}
          </div>
        </div>

        <div className="od-wa-stage-body od-wa-task" key={JSON.stringify([selectedRun?.runId, reviewImages])}>
          {!selectedRun ? (
            <div className="od-wa-stage-empty">
              <div className="od-wa-stage-empty-title">{t('Add scripts to the production queue')}</div>
              <div className="od-wa-stage-empty-desc">{t('Queue scripts to see turnarounds, clips and clean cuts here.')}</div>
            </div>
          ) : <>
            <div>
              <h3>{selectedRun.title}</h3>
              <div className="od-wa-delivery-meta">
                {[runRatio, summary, runVideoModelLabel(selectedRun)].filter(Boolean).join(' · ')}
              </div>
            </div>
            {imagePanel || <>
              {!isWorkflowAppRunTerminal(selectedRun.status) && !showShotsBanner && (
                <div className="od-wa-task-progress" role="status">
                  <div className="od-wa-foot-row">
                    <strong>{getRunStepLabel(selectedRun, t)}</strong>
                    <span className="od-wa-mono">{runProgressPercent(selectedRun)}%</span>
                  </div>
                  <div className="od-wa-q-bar">
                    <div className="od-wa-q-bar-fill od-wa-q-bar-run" style={{ width: `${runProgressPercent(selectedRun)}%` }} />
                  </div>
                </div>
              )}
              {selectedRun.status === 'failed' && !showShotsBanner && runError && (
                <div role="alert" className="od-wa-shot-banner-err">{runError}</div>
              )}
              {clipProgress}
              {otherAssets.length > 0 && <div className="od-wa-dl-row">
                {otherAssets.map(artifact => (
                  <a key={artifact.slot} href={workflowArtifactDownloadUrl(activeSlug, selectedRun.runId, artifact.slot, true)}
                    className="od-wa-dl-link" download>
                    <RemixIcon name="download-2-line" size={13} />
                    {dramaMediaLabel(artifact.label, t)}
                  </a>
                ))}
              </div>}
              {details}
            </>}
          </>}
        </div>
      </>}
    </section>
  );
}
