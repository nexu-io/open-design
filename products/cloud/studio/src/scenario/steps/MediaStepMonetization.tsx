import type { Modality, Model } from '../../../../shared/gateway';
import { isOpenDesignMonetizationProvider } from '../../../../shared/monetization-gate';
import type { ScenarioDefinition } from '../../../../shared/scenarios';
import { handleMonetizationGateError } from '../../motion/monetization/monetizationGateBus';
import { resolveMonetizationStudioId, type MonetizationStudioId } from '../../../../shared/monetization-studio';

type ScenarioStudioHint = Pick<ScenarioDefinition, 'id' | 'category'> | null | undefined;

function resolveScenarioMonetizationStudioId(scenario?: ScenarioStudioHint): MonetizationStudioId {
  return resolveMonetizationStudioId(null, {
    scenarioId: scenario?.id,
    scenarioCategory: scenario?.category,
    isAds: !scenario,
  });
}

function resolveScenarioJobProvider(
  job: { model?: string; provider?: string },
  availableModels?: readonly Model[],
): string | undefined {
  const explicit = job.provider?.trim();
  if (explicit) return explicit;
  const matched = availableModels?.find(model => model.id === job.model)?.provider?.trim();
  if (matched) return matched;
  const rawModel = job.model?.trim() ?? '';
  const colon = rawModel.indexOf(':');
  if (colon > 0) return rawModel.slice(0, colon);
  return undefined;
}

export function handleMediaStepGateError(
  error: unknown,
  modality: Modality,
  provider?: string,
  scenario?: ScenarioStudioHint,
): boolean {
  if (!isOpenDesignMonetizationProvider(provider)) return false;
  return Boolean(handleMonetizationGateError(error, {
    pageName: 'creative_studio',
    studioId: resolveScenarioMonetizationStudioId(scenario),
    modality,
    provider,
  }));
}

export function handleScenarioRetryGateError(
  error: unknown,
  job: { modality: Modality; model?: string; provider?: string },
  scenario?: ScenarioStudioHint,
): boolean {
  const provider = resolveScenarioJobProvider(job);
  return handleMediaStepGateError(error, job.modality, provider, scenario);
}
