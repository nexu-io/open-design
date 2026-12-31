import { useEffect, useRef } from 'react';
import { resumableJob, type GenerationJob } from '../../../shared/gateway';
import { useI18n } from '../i18n/I18n';
import { assetRequest } from './assetClient';
import { captureChatSubmission, generationSubmission } from './chatOwner';
import { captureGenerationScope } from './generationOwner';
import * as tracking from './pageTracking';
import { subscribePrivateCacheInvalidation } from './swrCache';

export function useAssetJobRecovery({ jobs, updateJob, onInfo, onError, refreshHistory }: {
  jobs: GenerationJob[];
  updateJob: (job: GenerationJob) => void;
  onInfo: (message: string) => void;
  onError: (message: string) => void;
  refreshHistory: () => void;
}) {
  const { t } = useI18n();
  const checkedJobs = useRef(new Set<string>());
  useEffect(() => subscribePrivateCacheInvalidation(() => checkedJobs.current.clear()), []);

  const cancelJob = (job: GenerationJob) => {
    checkedJobs.current.delete(job.id);
    tracking.reportAssetsClick('asset_tasks', 'cancel_task', { modality: job.modality });
    void assetRequest({ action: 'cancel', jobId: job.id }).then(refreshHistory).catch(error => onError(error.message));
  };
  const resumeJob = async (job: GenerationJob) => {
    const submission = captureChatSubmission();
    const { isCurrent } = captureGenerationScope(submission);
    tracking.reportAssetsClick('asset_tasks', 'resume_task', { modality: job.modality });
    try {
      const { job: next } = await assetRequest<{ job: GenerationJob }>({
        action: 'resume', jobId: job.id, requestId: `resume-${job.id}`, ...(submission ? { [generationSubmission]: submission } : {}),
      });
      if (!isCurrent()) return;
      if (job.model.provider === 'opendesign') checkedJobs.current.add(next.id);
      updateJob(next);
    } catch (error) { onError((error as Error).message); }
  };
  useEffect(() => {
    for (const job of jobs) {
      if (!checkedJobs.current.has(job.id) || job.state === 'queued' || job.state === 'running') continue;
      checkedJobs.current.delete(job.id);
      onInfo(t(resumedJobOutcome(job)));
    }
  }, [jobs, onInfo, t]);
  return { cancelJob, resumeJob };
}

function resumedJobOutcome(job: GenerationJob): string {
  if (job.state === 'completed') return 'Original task checked. The result has been saved to your assets.';
  if (job.savePending) return 'Original task checked. The result is ready but could not be saved. Retry saving.';
  if (resumableJob(job)) return 'Original task checked. Its result is still not confirmed. You can check again later.';
  return 'Original task checked. It ended without a result. Generate again to create a new request.';
}
