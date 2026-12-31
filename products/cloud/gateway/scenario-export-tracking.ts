import { randomUUID } from 'node:crypto';
import type {
  V2ExportFailureCode,
  V2ExportFailureStage,
  V2FailureCategory,
  V2Studio,
  V2WorkType,
} from '../tracking/v2/enums.ts';
import { getCloudTrackingBridge } from './cloud-tracking-context.ts';

function resolveScenarioExportV2Attribution(scenarioId: string): {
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
  const attribution = resolveScenarioExportV2Attribution(input.scenarioId);
  const failure = input.outcome === 'failure' ? classifyScenarioExportFailure(input.error) : undefined;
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
}
