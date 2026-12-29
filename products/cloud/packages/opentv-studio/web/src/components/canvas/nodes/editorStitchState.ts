import type { WorkflowJob } from '../../../../../../opentv-shared/types.ts';

/**
 * Unified running/queued detection for `editor` stitch nodes (OPEND-8703).
 * Checks both the persisted node status AND live Zustand job state (including
 * externally triggered `kind === 'stitch'` jobs whose `nodeId` may match or be omitted).
 */
export function isEditorNodeStitching(
  nodeDataStatus: string | undefined,
  jobs: readonly WorkflowJob[],
  projectId: string | null | undefined,
  canvasId: string | null | undefined,
  nodeId: string,
): boolean {
  if (nodeDataStatus === 'running' || nodeDataStatus === 'queued') return true;
  if (!projectId || !canvasId) return false;
  return jobs.some(
    (j) =>
      j.projectId === projectId &&
      j.canvasId === canvasId &&
      !j.finishedAt &&
      (j.status === 'running' || j.status === 'queued') &&
      (j.nodeId === nodeId || (j.kind === 'stitch' && !j.nodeId)),
  );
}
