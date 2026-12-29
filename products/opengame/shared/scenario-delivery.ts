import { publicProductUrl } from './scenario-content.ts';
import { isScenarioJobPending, type PoolItem, type ScenarioRun, type StepIteration } from './scenario-runs.ts';
import type { ScenarioDefinition, ScenarioStepDefinition } from './scenarios.ts';

export type ScenarioDeliveryIssue = { stepId: string; title: string; state: 'failed' | 'cancelled' | 'pending' | 'missing' | 'review'; message?: string };

export type ScenarioStepExecutionState =
  | 'queued'
  | 'running'
  | 'succeeded'
  | 'partial'
  | 'failed'
  | 'cancelled'
  | 'missing'
  | 'skipped'
  | 'idle';

export type ScenarioLifecycleStatus =
  | 'draft'
  | 'saved'
  | 'queued'
  | 'running'
  | 'completed'
  | 'partial'
  | 'failed';

export type ScenarioDeliverableItem = {
  id: string;
  stepId: string;
  stepTitle: string;
  kind: 'image' | 'video' | 'audio' | 'page' | 'motion' | 'social' | 'script';
  label: string;
  refType: 'asset' | 'design' | 'motion' | 'social' | 'script';
  poolItemId?: string;
  assetId?: string;
  versionId?: string;
  projectId?: string;
  iterationId?: string;
};

export type ScenarioStepProgress = {
  stepId: string;
  title: string;
  type: ScenarioStepDefinition['type'];
  state: ScenarioStepExecutionState;
  phase?: string;
  error?: string;
  outputCount: number;
  retryable: boolean;
  retryKind: 'job' | 'step';
  retryIteration: StepIteration | null;
  activeIterationId: string | null;
};

export type ScenarioRunProgressSnapshot = {
  runId: string | null;
  revision: number | null;
  lifecycle: ScenarioLifecycleStatus;
  hasActivity: boolean;
  steps: ScenarioStepProgress[];
  deliverables: ScenarioDeliverableItem[];
  issues: ScenarioDeliveryIssue[];
  counts: {
    totalSteps: number;
    succeededSteps: number;
    queuedSteps: number;
    runningSteps: number;
    failedSteps: number;
    cancelledSteps: number;
    missingSteps: number;
    skippedSteps: number;
    deliverableCount: number;
  };
};

/** A done flag is not delivery evidence. Inspect actual outputs and the latest job. */
export function scenarioDeliveryIssues(run: ScenarioRun, scenario: ScenarioDefinition, stepIds?: string[]): ScenarioDeliveryIssue[] {
  return scenario.steps.flatMap<ScenarioDeliveryIssue>(step => {
    if (step.type === 'brief' || (stepIds && !stepIds.includes(step.id))) return [];
    const state = run.steps[step.id];
    if (state?.status === 'skipped') return [];
    const iteration = state?.iterations.find(item => item.id === state.activeIterationId) ?? state?.iterations.at(-1);
    const job = iteration?.job;
    if (job?.state === 'failed' || job?.state === 'cancelled') return [{ stepId: step.id, title: step.title, state: job.state, message: job.error }];
    if (job && ['queued', 'running', 'cancelling'].includes(job.state)) return [{ stepId: step.id, title: step.title, state: 'pending' as const }];
    const posts = iteration?.outputs.flatMap(output => output.type === 'social' ? output.posts : []) ?? [];
    if (posts.some(post => (post.link && !publicProductUrl(post.link)) || /https?:\/\/(localhost|127\.|\[::1\])/.test(post.text))) {
      return [{ stepId: step.id, title: step.title, state: 'review' as const, message: 'Saved social copy contains a local preview link. Review and save a corrected version before publishing.' }];
    }
    const delivered = Boolean(state?.links.designProjectId || state?.links.motionProjectId)
      || run.pool.some(item => item.stepId === step.id)
      || Boolean(iteration?.outputs.some(output => output.type === 'pool' ? run.pool.some(item => item.id === output.poolItemId)
        : output.type === 'script' ? output.text.trim() : output.type === 'social' ? output.posts.some(post => post.text.trim()) : false));
    return delivered ? [] : [{ stepId: step.id, title: step.title, state: 'missing' as const }];
  });
}

function collectStepDeliverables(
  run: ScenarioRun,
  step: ScenarioStepDefinition,
  poolById: Map<string, PoolItem>,
): ScenarioDeliverableItem[] {
  const stepState = run.steps[step.id];
  if (!stepState) return [];
  const items: ScenarioDeliverableItem[] = [];
  const seenIds = new Set<string>();

  const pushPoolItem = (poolItem: PoolItem | undefined) => {
    if (!poolItem || seenIds.has(`pool:${poolItem.id}`)) return;
    seenIds.add(`pool:${poolItem.id}`);
    if (poolItem.ref.type === 'asset') {
      items.push({
        id: `pool:${poolItem.id}`,
        stepId: step.id,
        stepTitle: step.title,
        kind: poolItem.kind === 'video' ? 'video' : poolItem.kind === 'audio' ? 'audio' : 'image',
        label: poolItem.label,
        refType: 'asset',
        poolItemId: poolItem.id,
        assetId: poolItem.ref.assetId,
        versionId: poolItem.ref.versionId,
      });
    } else if (poolItem.ref.type === 'design') {
      items.push({
        id: `pool:${poolItem.id}`,
        stepId: step.id,
        stepTitle: step.title,
        kind: 'page',
        label: poolItem.label,
        refType: 'design',
        poolItemId: poolItem.id,
        projectId: poolItem.ref.projectId,
      });
    } else if (poolItem.ref.type === 'motion') {
      items.push({
        id: `pool:${poolItem.id}`,
        stepId: step.id,
        stepTitle: step.title,
        kind: 'motion',
        label: poolItem.label,
        refType: 'motion',
        poolItemId: poolItem.id,
        projectId: poolItem.ref.projectId,
      });
    }
  };

  for (const poolItem of run.pool) {
    if (poolItem.stepId === step.id && poolItem.source !== 'upload') {
      pushPoolItem(poolItem);
    }
  }

  const orderedIterations = [
    ...(stepState.activeIterationId ? stepState.iterations.filter(it => it.id === stepState.activeIterationId) : []),
    ...stepState.iterations.filter(it => it.id !== stepState.activeIterationId).reverse(),
  ];

  for (const iteration of orderedIterations) {
    for (const out of iteration.outputs) {
      if (out.type === 'pool') {
        pushPoolItem(poolById.get(out.poolItemId));
      } else if (out.type === 'social') {
        for (const post of out.posts) {
          if (!post.text.trim()) continue;
          const key = `social:${step.id}:${post.id}`;
          if (seenIds.has(key)) continue;
          seenIds.add(key);
          items.push({
            id: key,
            stepId: step.id,
            stepTitle: step.title,
            kind: 'social',
            label: post.title?.trim() || post.platform,
            refType: 'social',
            iterationId: iteration.id,
          });
        }
      } else if (out.type === 'script' && out.text.trim()) {
        const key = `script:${step.id}:${iteration.id}`;
        if (!seenIds.has(key)) {
          seenIds.add(key);
          items.push({
            id: key,
            stepId: step.id,
            stepTitle: step.title,
            kind: 'script',
            label: step.title,
            refType: 'script',
            iterationId: iteration.id,
          });
        }
      }
    }
  }

  if (stepState.links.designProjectId && !items.some(item => item.refType === 'design' && item.projectId === stepState.links.designProjectId)) {
    items.push({
      id: `design:${step.id}:${stepState.links.designProjectId}`,
      stepId: step.id,
      stepTitle: step.title,
      kind: 'page',
      label: step.title,
      refType: 'design',
      projectId: stepState.links.designProjectId,
    });
  }
  if (stepState.links.motionProjectId && !items.some(item => item.refType === 'motion' && item.projectId === stepState.links.motionProjectId)) {
    items.push({
      id: `motion:${step.id}:${stepState.links.motionProjectId}`,
      stepId: step.id,
      stepTitle: step.title,
      kind: 'motion',
      label: step.title,
      refType: 'motion',
      projectId: stepState.links.motionProjectId,
    });
  }

  return items;
}

/**
 * Derives truthful, real execution progress and artifact inventory bound to `run_id`.
 * Never fabricates percentages or claims completion without verified saved outputs.
 */
export function buildScenarioRunProgress(
  run: ScenarioRun | null,
  scenario: ScenarioDefinition,
  options?: {
    agentState?: 'idle' | 'running' | 'waiting' | 'failed' | 'cancelled' | null;
    agentSync?: 'checking' | 'verified' | 'error';
  },
): ScenarioRunProgressSnapshot {
  const deliverableSteps = scenario.steps.filter(step => step.type !== 'brief');

  if (!run) {
    return {
      runId: null,
      revision: null,
      lifecycle: 'draft',
      hasActivity: false,
      steps: deliverableSteps.map(step => ({
        stepId: step.id,
        title: step.title,
        type: step.type,
        state: 'idle',
        outputCount: 0,
        retryable: false,
        retryKind: 'step',
        retryIteration: null,
        activeIterationId: null,
      })),
      deliverables: [],
      issues: [],
      counts: {
        totalSteps: deliverableSteps.length,
        succeededSteps: 0,
        queuedSteps: 0,
        runningSteps: 0,
        failedSteps: 0,
        cancelledSteps: 0,
        missingSteps: 0,
        skippedSteps: 0,
        deliverableCount: 0,
      },
    };
  }

  const poolById = new Map(run.pool.map(item => [item.id, item]));
  const issues = scenarioDeliveryIssues(run, scenario);
  const issueByStep = new Map(issues.map(issue => [issue.stepId, issue]));
  const agentVerified = options?.agentSync === 'verified';
  const agentRunning = Boolean(agentVerified && (options?.agentState === 'running' || options?.agentState === 'waiting'));
  const agentFailed = Boolean(agentVerified && options?.agentState === 'failed');
  const agentTerminal = Boolean(agentVerified && (options?.agentState === 'idle' || options?.agentState === 'failed' || options?.agentState === 'cancelled'));

  const deliverables: ScenarioDeliverableItem[] = [];
  const steps: ScenarioStepProgress[] = [];

  let succeededSteps = 0;
  let queuedSteps = 0;
  let runningSteps = 0;
  let failedSteps = 0;
  let cancelledSteps = 0;
  let missingSteps = 0;
  let skippedSteps = 0;

  for (const step of deliverableSteps) {
    const stepState = run.steps[step.id];
    const stepDeliverables = collectStepDeliverables(run, step, poolById);
    deliverables.push(...stepDeliverables);

    if (stepState?.status === 'skipped') {
      skippedSteps += 1;
      steps.push({
        stepId: step.id,
        title: step.title,
        type: step.type,
        state: 'skipped',
        outputCount: stepDeliverables.length,
        retryable: false,
        retryKind: 'step',
        retryIteration: null,
        activeIterationId: stepState.activeIterationId ?? null,
      });
      continue;
    }

    const activeOrLatest =
      stepState?.iterations.find(item => item.id === stepState.activeIterationId) ??
      stepState?.iterations.at(-1) ??
      null;
    const job = activeOrLatest?.job;
    const issue = issueByStep.get(step.id);

    let state: ScenarioStepExecutionState;
    let phase = job?.phase;
    let error = job?.error ?? issue?.message;

    if (job?.state === 'queued') {
      state = 'queued';
      queuedSteps += 1;
    } else if (job && isScenarioJobPending(job.state)) {
      state = 'running';
      runningSteps += 1;
    } else if (job?.state === 'failed') {
      state = 'failed';
      failedSteps += 1;
    } else if (job?.state === 'cancelled') {
      state = 'cancelled';
      cancelledSteps += 1;
    } else if (issue?.state === 'review') {
      state = 'partial';
    } else if (stepDeliverables.length > 0) {
      state = 'succeeded';
      succeededSteps += 1;
    } else if (agentRunning) {
      state = 'queued';
      queuedSteps += 1;
      phase = options?.agentState === 'waiting' ? 'waiting' : 'queued';
    } else if (
      stepState?.status === 'done'
      || agentTerminal
      || (issue?.state === 'missing' && (job?.state === 'completed' || Boolean(activeOrLatest)))
    ) {
      state = 'missing';
      missingSteps += 1;
    } else {
      state = 'idle';
    }

    const retryable = state === 'failed' || state === 'cancelled' || state === 'missing' || state === 'partial';
    const retryKind: 'job' | 'step' = activeOrLatest?.job ? 'job' : 'step';

    steps.push({
      stepId: step.id,
      title: step.title,
      type: step.type,
      state,
      ...(phase ? { phase } : {}),
      ...(error ? { error } : {}),
      outputCount: stepDeliverables.length,
      retryable,
      retryKind,
      retryIteration: retryKind === 'job' ? activeOrLatest : null,
      activeIterationId: stepState?.activeIterationId ?? null,
    });
  }

  const hasAnyOutputs = deliverables.length > 0;
  // When a run already has real deliverables, any remaining non-skipped idle step is missing from the kit and can be retried/completed.
  if (hasAnyOutputs) {
    for (const step of steps) {
      if (step.state === 'idle') {
        step.state = 'missing';
        step.retryable = true;
        missingSteps += 1;
      }
    }
  }
  const activeTotalSteps = deliverableSteps.length - skippedSteps;
  const hasReviewIssues = issues.some(issue => issue.state === 'review');
  const hasFailures = failedSteps > 0 || cancelledSteps > 0 || agentFailed;
  const hasActiveJobs = runningSteps > 0 || queuedSteps > 0 || agentRunning;
  const hasActivity = hasAnyOutputs || hasActiveJobs || hasFailures || missingSteps > 0 || hasReviewIssues || Boolean(options?.agentState);

  let lifecycle: ScenarioLifecycleStatus;
  if (runningSteps > 0 || (agentRunning && options?.agentState === 'running')) {
    lifecycle = 'running';
  } else if (queuedSteps > 0 || (agentRunning && options?.agentState === 'waiting')) {
    lifecycle = 'queued';
  } else if (activeTotalSteps > 0 && succeededSteps === activeTotalSteps && issues.length === 0 && !agentFailed) {
    lifecycle = 'completed';
  } else if (hasAnyOutputs && (hasFailures || missingSteps > 0 || hasReviewIssues || issues.length > 0)) {
    lifecycle = 'partial';
  } else if (!hasAnyOutputs && (hasFailures || missingSteps > 0)) {
    lifecycle = 'failed';
  } else {
    lifecycle = 'saved';
  }

  return {
    runId: run.id,
    revision: run.revision,
    lifecycle,
    hasActivity,
    steps,
    deliverables,
    issues,
    counts: {
      totalSteps: activeTotalSteps,
      succeededSteps,
      queuedSteps,
      runningSteps,
      failedSteps,
      cancelledSteps,
      missingSteps,
      skippedSteps,
      deliverableCount: deliverables.length,
    },
  };
}
