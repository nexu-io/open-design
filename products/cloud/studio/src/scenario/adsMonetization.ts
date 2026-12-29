import type { V2WorkType } from '../../../tracking/v2/enums';
import {
  handleMonetizationGateError,
  type MonetizationGateRequest,
} from '../motion/monetization/monetizationGateBus';
import { resolveAdsV2WorkType } from './adsTracking';

export type ScenarioMonetizationStudioId = 'design' | 'motion' | 'ads';

/**
 * Resolves the owning studio attribution for shared scenario surfaces
 * (Design Studio entries -> 'design', Motion workflows -> 'motion', Marketing Studio -> 'ads').
 */
export function resolveScenarioMonetizationStudioId(
  scenarioId?: string,
  designEntry = false,
): ScenarioMonetizationStudioId {
  if (designEntry) return 'design';
  if (scenarioId === 'motion-full-chain' || scenarioId === 'gemini-4-neon') return 'motion';
  return 'ads';
}

/**
 * Handles HTTP 402 / 403 monetization gate errors in scenario surfaces
 * (balance, plan, quota, concurrency) and opens `MonetizationGateModal` with the resolved studio attribution.
 */
export function handleAdsMonetizationError(
  error: unknown,
  options: {
    sceneId?: string;
    designEntry?: boolean;
    studioId?: ScenarioMonetizationStudioId;
    modality?: MonetizationGateRequest['modality'];
    workType?: V2WorkType;
    provider?: string | null;
    openModal?: boolean;
    onRetry?: () => void | Promise<unknown>;
  } = {},
): boolean {
  const studioId = options.studioId ?? resolveScenarioMonetizationStudioId(options.sceneId, options.designEntry);
  const resolvedWorkType = options.workType ?? resolveAdsV2WorkType({
    ...(options.modality && options.modality !== 'all' ? { modality: options.modality } : {}),
    sceneId: options.sceneId,
  });
  const gate = handleMonetizationGateError(
    error,
    {
      pageName: 'creative_studio',
      studioId,
      modality: options.modality ?? 'all',
      ...(resolvedWorkType !== 'none' ? { workType: resolvedWorkType } : {}),
      provider: options.provider,
      onRecovered: options.onRetry,
    },
    { openModal: options.openModal },
  );
  return Boolean(gate);
}
