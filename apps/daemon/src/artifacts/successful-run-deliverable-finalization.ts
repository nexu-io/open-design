import type {
  DeliverableSyntaxMetrics,
  DeliverableSyntaxRepairState,
  ProjectMetadata,
} from '@open-design/contracts';

import { resolveProjectDir } from '../projects.js';
import {
  validateRunDeliverable,
  type RunDeliverableValidationResult,
} from '../run-deliverable-validation.js';
import {
  finalizeDeliverableSyntax,
  DeliverableSyntaxInternalError,
  type DeliverableSyntaxFinalizationOutcome,
} from './deliverable-syntax-finalization.js';

export interface SuccessfulRunDeliverableFinalizationResult {
  deliverable: RunDeliverableValidationResult;
  syntax: DeliverableSyntaxFinalizationOutcome;
}

export function deliverableSyntaxFinalizerEnabled(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const value = env.OD_DELIVERABLE_SYNTAX_FINALIZER?.trim().toLowerCase();
  return value !== '0' && value !== 'false' && value !== 'no' && value !== 'off';
}

/**
 * Resolve the canonical output and run the syntax finalizer for every
 * successful physical Run. Media export validity is owned by the exporter,
 * independent of task orchestration and model-authored plans.
 */
export async function finalizeSuccessfulRunDeliverable(input: {
  artifactCount: number;
  concurrentRun?: boolean;
  previousMetrics?: DeliverableSyntaxMetrics;
  processTreeQuiescent: boolean;
  projectId: string | null;
  projectMetadata?: Partial<ProjectMetadata> | Record<string, unknown> | null;
  projectsRoot: string;
  relatedPaths?: readonly string[];
  repairState?: DeliverableSyntaxRepairState;
  touchedPaths?: string[];
  baselineEntryFile?: string;
  allowIndependentOutput?: boolean;
  allowMultipleOutputCandidates?: boolean;
  syntaxFinalizerEnabled?: boolean;
}): Promise<SuccessfulRunDeliverableFinalizationResult> {
  const deliverable = await validateRunDeliverable({
    projectsRoot: input.projectsRoot,
    projectId: input.projectId,
    ...(input.projectMetadata !== undefined
      ? { projectMetadata: input.projectMetadata }
      : {}),
    runStatus: 'succeeded',
    artifactCount: input.artifactCount,
    ...(input.concurrentRun ? { concurrentRun: true } : {}),
    ...(input.touchedPaths ? { touchedPaths: input.touchedPaths } : {}),
    ...(input.baselineEntryFile ? { baselineEntryFile: input.baselineEntryFile } : {}),
    ...(input.allowIndependentOutput ? { allowIndependentOutput: true } : {}),
    ...(input.allowMultipleOutputCandidates ? { allowMultipleOutputCandidates: true } : {}),
  });
  if (
    !deliverable.valid
    || !input.projectId
    || input.syntaxFinalizerEnabled === false
  ) {
    return { deliverable, syntax: { action: 'skip' } };
  }

  const syntaxInput = {
    artifactKind: deliverable.artifactKind,
    projectRoot: resolveProjectDir(
      input.projectsRoot,
      input.projectId,
      input.projectMetadata,
    ),
    entryFile: deliverable.linkedPage ?? deliverable.entryFile,
    relatedPaths: input.relatedPaths ?? [],
    processTreeQuiescent: input.processTreeQuiescent,
    ...(input.repairState ? { repairState: input.repairState } : {}),
    ...(input.previousMetrics ? { previousMetrics: input.previousMetrics } : {}),
  };
  let syntax: DeliverableSyntaxFinalizationOutcome;
  try {
    syntax = await finalizeDeliverableSyntax(syntaxInput);
  } catch (error) {
    if (!(error instanceof DeliverableSyntaxInternalError)) throw error;
    // The product's non-blocking delivery policy must not hide an engine defect.
    // Never log the cause: it may contain generated source or local paths.
    console.error('[deliverable-syntax] internal_error');
    syntax = error.outcome;
  }
  return { deliverable, syntax };
}
