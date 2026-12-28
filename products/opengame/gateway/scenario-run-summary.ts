import { isScenarioJobPending, type ScenarioRun, type ScenarioRunSummary } from '../shared/scenario-runs.ts';
import { findScenario } from '../shared/scenarios.ts';

export function summarizeRun(run: ScenarioRun): ScenarioRunSummary {
  const scenario = findScenario(run.scenarioId);
  const validStepIds = scenario ? new Set(scenario.steps.map(step => step.id)) : null;
  const stepStates = Object.entries(run.steps)
    .filter(([stepId]) => !validStepIds || validStepIds.has(stepId))
    .map(([, step]) => step);
  const doneSteps = stepStates.filter(step => step.status === 'done').length;
  let pendingJobs = 0;
  for (const step of stepStates) {
    for (const iter of step.iterations) {
      if (iter.job && isScenarioJobPending(iter.job.state)) {
        pendingJobs += 1;
      }
    }
  }
  const rawBriefProduct =
    (typeof run.brief?.productName === 'string' && run.brief.productName.trim())
    || (typeof run.brief?.brandName === 'string' && run.brief.brandName.trim())
    || (typeof run.brief?.gameTitle === 'string' && run.brief.gameTitle.trim())
    || '';
  return {
    id: run.id,
    scenarioId: run.scenarioId,
    title: run.title,
    ...(rawBriefProduct ? { productName: rawBriefProduct } : {}),
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    archivedAt: run.archivedAt,
    revision: run.revision,
    activeStepId: run.activeStepId,
    poolCount: run.pool.length,
    doneSteps,
    pendingJobs,
  };
}
