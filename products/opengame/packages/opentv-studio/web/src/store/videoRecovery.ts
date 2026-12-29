import type { VideoOrder } from '@shared/types';
import { isInspectableVideoFailure } from '@shared/generation-outcome';
import type { VideoRecoveryResult } from '../api/client';
import type { TaskQueueJob } from '../api/cloudJobs';
import type { TranslationDict } from '../i18n';

type VideoCheck = Pick<VideoOrder, 'id' | 'canvasId' | 'nodeId' | 'status' | 'taskId'
  | 'workspaceId' | 'actualCostUsd' | 'waitTimedOut' | 'supersededBy'> & { errorCode?: string | null };

// Live events can precede the upstream ID. The recover route also accepts the job ID.
export function cloudVideoCheck(job?: TaskQueueJob): VideoCheck | undefined {
  if (job?.status !== 'error' || !job.nodeId || !isInspectableVideoFailure(job.errorCode)) return;
  return {
    id: job.id, canvasId: job.canvasId, nodeId: job.nodeId, status: 'failed',
    taskId: job.upstreamTaskId || job.id, errorCode: job.errorCode,
  };
}

export function videoRecoveryNotice(
  copy: TranslationDict['videoRecovery'], result: VideoRecoveryResult,
  original: { id: string; taskId: string; errorCode?: string | null },
) {
  const id = result.upstreamTaskId || original.taskId;
  if (result.status === 'saved') return;
  if (result.upstreamStatus === 'succeeded') return copy.succeeded(id);
  if (result.upstreamPhase === 'needs_reconciliation' || result.waitTimedOut === 'needs_reconciliation') return copy.uncertain(id);
  if (['failed', 'cancelled', 'canceled', 'expired'].includes(result.upstreamStatus ?? '')) return copy.ended(id);
  if (isInspectableVideoFailure(result.errorCode) || isInspectableVideoFailure(original.errorCode)
    || (result.status === 'failed' && result.safeToRetry === false)) return copy.uncertain(id);
}
