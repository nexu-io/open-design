/**
 * Pure SSOT helpers for determining whether a canvas workflow / generation run is currently active.
 * Keeps CanvasBottomBar's "Run All" button synchronized with both node statuses and live cloud/local jobs.
 */

export interface CanvasRunNodeLike {
  readonly data?: {
    readonly status?: string;
  };
}

export interface CanvasRunJobLike {
  readonly projectId: string;
  readonly canvasId: string;
  readonly kind?: string;
  readonly status?: string;
  readonly finishedAt?: string;
}

const ACTIVE_NODE_STATUSES = new Set(['running', 'queued']);
const ACTIVE_JOB_STATUSES = new Set(['queued', 'running', 'waiting']);
const EXECUTION_JOB_KINDS = new Set([
  'node',
  'workflow',
  'stitch',
  'director',
  'extract-entities',
  'sculta-build',
  'sculta-render',
]);

/**
 * Returns true if the active canvas has any node or generation/workflow job currently queued or running.
 * Ignores non-execution housekeeping jobs (e.g. asset uploads, exports, agent chat compaction) and jobs
 * belonging to other projects or canvases.
 */
export function isCanvasWorkflowRunning(
  nodes: readonly CanvasRunNodeLike[] | undefined,
  jobs: readonly CanvasRunJobLike[] | undefined,
  projectId: string | null | undefined,
  canvasId: string | null | undefined,
): boolean {
  if (nodes?.some((node) => typeof node.data?.status === 'string' && ACTIVE_NODE_STATUSES.has(node.data.status))) {
    return true;
  }
  if (!projectId || !canvasId || !jobs?.length) return false;
  return jobs.some(
    (job) =>
      job.projectId === projectId
      && job.canvasId === canvasId
      && !job.finishedAt
      && (!job.status || ACTIVE_JOB_STATUSES.has(job.status))
      && (!job.kind || EXECUTION_JOB_KINDS.has(job.kind)),
  );
}
