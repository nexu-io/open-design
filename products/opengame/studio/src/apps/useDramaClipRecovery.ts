import { useState } from 'react';
import type { DramaShotEdit } from '../../../shared/drama-ad-shot-edit';
import { retryDramaSplits } from '../../../shared/drama-ad-video';
import { isModelRunnableOnProvider } from '../../../shared/gateway';
import { failedClipKeys, findDramaAdModelPreset, type WorkflowAppRunRecord } from '../../../shared/workflow-apps';
import { useI18n } from '../i18n/I18n';
import type { useDramaAdModels } from './useDramaAdModels';
import {
  recoverWorkflowAppClips,
  rerollWorkflowAppShot,
  retryWorkflowAppStitch,
  type WorkflowAppSessionOwner,
} from './workflowAppsClient';

interface ClipRecoveryOptions {
  readonly activeSlug: string;
  readonly models: Pick<ReturnType<typeof useDramaAdModels>, 'selectedVideoModel' | 'catalogProviders' | 'openLockedModelGate'>;
  readonly applyRunChanges: (changes: WorkflowAppRunRecord[]) => void;
  readonly sessionOwner: WorkflowAppSessionOwner | undefined;
  readonly reportActionError: (error: unknown) => void;
  readonly notify: (message: string) => void;
}

export function useDramaClipRecovery({
  activeSlug, models, applyRunChanges, sessionOwner, reportActionError, notify,
}: ClipRecoveryOptions) {
  const { t } = useI18n();
  const [recoveringClips, setRecoveringClips] = useState(false);
  const [retryingClips, setRetryingClips] = useState(false);

  const handleRerollShot = async (
    run: WorkflowAppRunRecord, shotIndex: number, retryAllFailed = false, shotEdit?: DramaShotEdit,
  ) => {
    if (models.selectedVideoModel && models.catalogProviders.length > 0 && !isModelRunnableOnProvider(models.selectedVideoModel, models.catalogProviders)) {
      models.openLockedModelGate(models.selectedVideoModel, 'video');
      return;
    }
    if (retryingClips || recoveringClips) return;
    setRetryingClips(true);
    const nextVideoModel = models.selectedVideoModel?.modelId ??
      (shotEdit ? run.input.videoModel ?? findDramaAdModelPreset(run.input.modelPresetId).modelId : undefined);
    const retrySplits = retryAllFailed ? retryDramaSplits(run, models.selectedVideoModel) : undefined;
    const modelChanged = Boolean(nextVideoModel && nextVideoModel !== run.input.videoModel);
    try {
      const updated = await rerollWorkflowAppShot(activeSlug, run.runId, shotIndex, {
        videoModel: nextVideoModel,
        retryAllFailed,
        retrySplits,
        shotEdit,
        ...(retryAllFailed && (run.status === 'running' || retrySplits) ? { expectedFailedClips: failedClipKeys(run) } : {}),
      }, sessionOwner);
      applyRunChanges([updated]);
      if (retryAllFailed && !run.state.shots?.some(s => s.status === 'failed') && models.selectedVideoModel) {
        notify(t('Continue with {model} ({count})', {
          model: models.selectedVideoModel.label,
          count: run.state.shots?.filter(s => s.status === 'pending' && !s.mediaJobId).length ?? 0,
        }));
      } else if (retryAllFailed) {
        notify(
          modelChanged && models.selectedVideoModel
            ? t('Retrying all failed clips with {model}...', { model: models.selectedVideoModel.label })
            : t('Retrying all failed clips...'),
        );
      } else if (modelChanged && models.selectedVideoModel) {
        notify(
          t('Rerolling clip {idx} with {model} (other clips preserved; auto re-stitch on completion).', {
            idx: String(shotIndex).padStart(2, '0'),
            model: models.selectedVideoModel.label,
          }),
        );
      } else {
        notify(
          t('Rerolling clip {idx} only (other clips preserved; auto re-stitch on completion).', {
            idx: String(shotIndex).padStart(2, '0'),
          }),
        );
      }
    } catch (error) {
      if (shotEdit && error instanceof Error) {
        switch (error.message) {
          case 'Invalid clip prompt or version. Review this clip before retrying.':
          case 'Clip changed. Review its latest prompt before retrying.':
            return reportActionError(new Error(t('Refresh and review the latest clip before retrying.')));
          case 'Shorten the clip prompt and try again.':
            return reportActionError(new Error(t('Shorten the clip prompt and try again.')));
        }
      }
      reportActionError(error);
    } finally {
      setRetryingClips(false);
    }
  };

  const handleRecoverClips = async (run: WorkflowAppRunRecord) => {
    if (retryingClips || recoveringClips) return;
    setRecoveringClips(true);
    try {
      const updated = await recoverWorkflowAppClips(activeSlug, run.runId, sessionOwner);
      applyRunChanges([updated]);
    } catch (error) {
      reportActionError(error);
    } finally {
      setRecoveringClips(false);
    }
  };

  const handleRetryStitch = async (run: WorkflowAppRunRecord) => {
    try {
      const updated = await retryWorkflowAppStitch(activeSlug, run.runId, sessionOwner);
      applyRunChanges([updated]);
      notify(t('Retrying FFmpeg stitch (free; all clips preserved)...'));
    } catch (error) {
      reportActionError(error);
    }
  };

  return { handleRerollShot, handleRecoverClips, handleRetryStitch, recoveringClips, retryingClips };
}
