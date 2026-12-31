import { createHash, randomUUID } from 'node:crypto';
import type { PoolRef, ScenarioRun } from '../shared/scenario-runs.ts';
import type {
  V2ExportFailureCode,
  V2ExportFailureStage,
  V2FailureCategory,
  V2Studio,
  V2WorkType,
} from '../tracking/v2/enums.ts';
import { getCloudTrackingBridge } from './cloud-tracking-context.ts';

export function resolveScenarioV2Attribution(scenarioId: string): {
  studio: V2Studio;
  workType: V2WorkType;
  hasManualEdit?: boolean;
} {
  if (scenarioId === 'design-full-chain') return { studio: 'marketing', workType: 'design' };
  if (scenarioId === 'motion-full-chain' || scenarioId === 'gemini-4-neon') {
    return { studio: 'marketing', workType: 'motion', hasManualEdit: false };
  }
  return { studio: 'marketing', workType: 'other' };
}

function scenarioDeliverableRefKey(ref: PoolRef): string {
  switch (ref.type) {
    case 'asset':
      return `asset:${ref.assetId}:${ref.versionId}`;
    case 'design':
      return `design:${ref.projectId}:${ref.versionId ?? ''}:${ref.revision ?? ''}`;
    case 'motion':
      return `motion:${ref.projectId}`;
    case 'text':
      return `text:${ref.stepId}:${ref.iterationId}`;
  }
}

/**
 * Returns a deterministic fingerprint of concrete produced deliverables in a Scenario run
 * (settled generated media assets or built Design pages), excluding raw uploads, pre-existing
 * workspace links, script-only text iterations, and unrendered Motion project stubs.
 */
export function resolveScenarioDeliverableDedupKey(run: ScenarioRun): string | null {
  const keys = [
    ...new Set(
      run.pool
        .filter(
          (item) =>
            item.source === 'generated' ||
            (item.source === 'step-output' && item.kind === 'page'),
        )
        .map((item) => scenarioDeliverableRefKey(item.ref)),
    ),
  ].sort();
  if (keys.length === 0) return null;
  const digest = createHash('sha256').update(JSON.stringify(keys)).digest('hex').slice(0, 32);
  return `scenario:${digest}`;
}

export function emitScenarioWorkCreated(
  dataDirectory: string,
  input: {
    scenarioId: string;
    workId: string;
    createdAt?: Date;
  },
): void {
  const bridge = getCloudTrackingBridge(dataDirectory);
  if (!bridge) return;
  const attribution = resolveScenarioV2Attribution(input.scenarioId);
  try {
    void Promise.resolve(
      bridge.hooks.onWorkCreated(bridge.actor, {
        workId: input.workId,
        workType: attribution.workType,
        studio: attribution.studio,
        createMode: 'template',
        templateId: input.scenarioId,
        caller: bridge.actor.caller ?? 'user',
        ...(bridge.actor.clientApp ? { clientApp: bridge.actor.clientApp } : {}),
        ...(bridge.actor.chatId ? { chatId: bridge.actor.chatId } : {}),
        ...(input.createdAt ? { createdAt: input.createdAt } : {}),
      }),
    ).catch(() => {
      // fail-open: best-effort work_created analytics must never break scenario creation
    });
  } catch {
    // fail-open: synchronous hook failure must never break persisted scenario creation
  }
}

export function emitScenarioWorkUsableReached(
  dataDirectory: string,
  run: ScenarioRun,
): void {
  const dedupKey = resolveScenarioDeliverableDedupKey(run);
  if (!dedupKey) return;
  const bridge = getCloudTrackingBridge(dataDirectory);
  if (!bridge) return;
  const attribution = resolveScenarioV2Attribution(run.scenarioId);
  try {
    void Promise.resolve(
      bridge.hooks.onWorkUsableReached(bridge.actor, {
        workId: run.id,
        workType: attribution.workType,
        studio: attribution.studio,
        dedupKey,
        verification: 'status_set',
        ...(attribution.hasManualEdit !== undefined ? { hasManualEdit: attribution.hasManualEdit } : {}),
        ...(bridge.actor.chatId ? { chatId: bridge.actor.chatId } : {}),
        ...(bridge.actor.turnId ? { turnId: bridge.actor.turnId } : {}),
        workCreatedAt: new Date(run.createdAt),
      }),
    ).catch(() => {
      // fail-open: best-effort work_usable_reached analytics must never break scenario execution
    });
  } catch {
    // fail-open: synchronous hook failure must never break persisted scenario deliverables
  }
}

function classifyScenarioExportFailure(error: unknown): {
  failureStage: V2ExportFailureStage;
  failureCode: V2ExportFailureCode;
  failureCategory: V2FailureCategory;
} {
  const code = error instanceof Error ? (error as Error & { code?: unknown }).code : undefined;
  if (code === 'INVALID_ARGUMENT' || code === 'RUN_NOT_FOUND' || code === 'SCENARIO_NOT_FOUND' || code === 'STEP_NOT_FOUND') {
    return { failureStage: 'validation', failureCode: 'invalid_project', failureCategory: 'user' };
  }
  if (code === 'ASSET_NOT_FOUND' || code === 'POOL_ITEM_NOT_FOUND') {
    return { failureStage: 'validation', failureCode: 'missing_assets', failureCategory: 'product' };
  }
  if (code === 'AUTH_REQUIRED') {
    return { failureStage: 'validation', failureCode: 'entitlement_required', failureCategory: 'user' };
  }
  if (code === 'LIMIT_EXCEEDED') {
    return { failureStage: 'package', failureCode: 'package_failed', failureCategory: 'product' };
  }
  return { failureStage: 'package', failureCode: 'package_failed', failureCategory: 'infra' };
}

export function emitScenarioBundleExportFinished(
  dataDirectory: string,
  input: {
    scenarioId: string;
    workId: string;
    exportId: string;
    durationMs: number;
    outcome: 'success' | 'failure';
    error?: unknown;
  },
): void {
  const bridge = getCloudTrackingBridge(dataDirectory);
  if (!bridge?.hooks.onExportFinished) return;
  const attribution = resolveScenarioV2Attribution(input.scenarioId);
  const failure = input.outcome === 'failure' ? classifyScenarioExportFailure(input.error) : undefined;
  try {
    void Promise.resolve(bridge.hooks.onExportFinished(bridge.actor, {
      exportId: input.exportId || randomUUID(),
      attemptNo: 1,
      workId: input.workId,
      workType: attribution.workType,
      studio: attribution.studio,
      format: 'source_zip',
      ...(attribution.hasManualEdit !== undefined ? { hasManualEdit: attribution.hasManualEdit } : {}),
      caller: bridge.actor.caller ?? 'user',
      ...(bridge.actor.clientApp ? { clientApp: bridge.actor.clientApp } : {}),
      ...(bridge.actor.chatId ? { chatId: bridge.actor.chatId } : {}),
      outcome: input.outcome,
      ...failure,
      durationMs: input.durationMs,
    })).catch(() => {
      // fail-open: best-effort export_finished analytics must never break bundle exports
    });
  } catch {
    // fail-open: synchronous hook failure must never break bundle exports
  }
}
