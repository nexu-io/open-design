export type WorkflowScope = { nodeIds: string[] } | { all: true };

export type VideoSpec = { durationSec: number; resolution: string };
export type ExpectedVideoSpecs = Record<string, VideoSpec>;

// A lost, malformed or empty selection must never turn into a full-canvas run.
export function parseWorkflowScope(raw: { nodeIds?: unknown; all?: unknown }): WorkflowScope {
  const ids = raw?.nodeIds;
  if (raw?.all === true && ids === undefined) return { all: true };
  if (raw?.all === undefined && Array.isArray(ids) && ids.length > 0 &&
      [...ids].every(id => typeof id === 'string' && id.length > 0 && id.trim() === id) &&
      new Set(ids).size === ids.length) {
    return { nodeIds: [...ids] };
  }
  throw new Error('Specify non-empty, unique nodeIds or all: true, never both.');
}

export interface NodeFailure {
  nodeId: string;
  reason: 'network' | 'policy' | 'balance' | 'input' | 'order' | 'skipped' | 'other';
  jobId?: string;
  batchWarning?: number;
  taskId?: string;
}
