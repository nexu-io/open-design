import { useEffect, useState } from 'react';
import type { WorkflowJob } from '@shared/types';
import {
  computeSmoothProgress,
  type QueueMediaType,
  type SmoothProgressResult,
} from '@/store/taskQueueEngine';
import { visibleInterval } from '@/utils/visibleInterval';

// Shared monotonic high-water marks per active job ID so both Canvas node cards
// and Task Queue popover rows display identical, non-regressing percentages.
const highWaterMarks = new Map<string, number>();

// Single shared 500ms ticker across all mounted running overlays & open queue popovers.
const listeners = new Set<() => void>();
let stopTicker: (() => void) | undefined;
let currentNowMs = Date.now();

function subscribeClock(listener: () => void): () => void {
  listeners.add(listener);
  if (!stopTicker && typeof window !== 'undefined' && typeof document !== 'undefined') {
    currentNowMs = Date.now();
    stopTicker = visibleInterval(() => {
      currentNowMs = Date.now();
      for (const fn of listeners) fn();
    }, 500);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && stopTicker) {
      stopTicker();
      stopTicker = undefined;
    }
  };
}

export function clearSmoothProgressHighWater(jobId?: string): void {
  if (jobId) highWaterMarks.delete(jobId);
  else highWaterMarks.clear();
}

export function useSmoothProgressClock(active: boolean): number {
  const [nowMs, setNowMs] = useState<number>(() => (active ? Date.now() : currentNowMs));

  useEffect(() => {
    if (!active) return;
    setNowMs(Date.now());
    return subscribeClock(() => setNowMs(currentNowMs));
  }, [active]);

  return nowMs;
}

export function resolveTrackedSmoothProgress(
  job: Pick<WorkflowJob, 'id' | 'status' | 'progress' | 'startedAt' | 'runningStartedAt'>,
  mediaType: QueueMediaType,
  nowMs: number,
): SmoothProgressResult {
  const prevWater = highWaterMarks.get(job.id);
  const result = computeSmoothProgress({
    job,
    mediaType,
    nowMs,
    highWater: prevWater,
  });

  if (job.status === 'running') {
    highWaterMarks.set(job.id, result.percent);
    if (highWaterMarks.size > 400) {
      const oldestKey = highWaterMarks.keys().next().value;
      if (oldestKey) highWaterMarks.delete(oldestKey);
    }
  } else {
    highWaterMarks.delete(job.id);
  }

  return result;
}
