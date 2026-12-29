import type { ScenarioId } from '../../../shared/scenarios';
import type { ScenarioRun } from '../../../shared/scenario-runs';
import { writeSavedOutputsPanelPref, type UploadedSeedReference } from './adsStudioSeed';
import { scenarioClient } from './scenarioClient';

export async function provisionBoundAdsHeroRun(options: {
  isCurrentOwner: () => boolean;
  requestToken: string;
  targetId: ScenarioId;
  chatTitle: string;
  idea: string;
  aspect: string;
  locale: string;
  urlPart?: string;
  visualStyle?: string;
  uploadedPhoto?: UploadedSeedReference | null;
  skippedSteps: readonly string[];
  onCreateError?: (err: unknown) => boolean;
}): Promise<{ run: ScenarioRun | null; aborted: boolean }> {
  const aborted = { run: null, aborted: true };
  if (!options.isCurrentOwner()) return aborted;
  let ensuredRun: ScenarioRun | null = null;
  try {
    const briefPayload: Record<string, string | string[]> = {
      idea: options.idea,
      aspect: options.aspect,
      language: options.locale,
      ...(options.urlPart ? { pageUrl: options.urlPart } : {}),
      ...(options.visualStyle ? { visualStyle: options.visualStyle } : {}),
    };
    const created = await scenarioClient.create({
      requestId: `ads-hub-create-${options.requestToken}`,
      scenarioId: options.targetId,
      title: options.chatTitle,
      brief: briefPayload,
      locale: options.locale,
    });
    if (!options.isCurrentOwner()) return aborted;
    ensuredRun = created.run;
  } catch (err) {
    if (!options.isCurrentOwner() || options.onCreateError?.(err)) return aborted;
    console.warn('[marketing-studio] scenarioClient.create failed; launching Super Agent without bound run', err);
    return { run: null, aborted: false };
  }

  if (options.uploadedPhoto && ensuredRun) {
    try {
      const added = await scenarioClient.addPool({
        runId: ensuredRun.id,
        expectedRevision: ensuredRun.revision,
        requestId: `ads-hub-pool-${options.requestToken}`,
        items: [{
          ref: {
            type: 'asset',
            assetId: options.uploadedPhoto.reference.assetId,
            versionId: options.uploadedPhoto.reference.versionId,
          },
          label: options.uploadedPhoto.name,
          tags: ['product', 'product-photo'],
          source: 'upload',
        }],
      });
      if (!options.isCurrentOwner()) return aborted;
      ensuredRun = added.run;
    } catch (err) {
      if (!options.isCurrentOwner()) return aborted;
      console.warn('[marketing-studio] scenarioClient.addPool failed; keeping created run', err);
    }
  }

  for (const stepId of options.skippedSteps) {
    if (!ensuredRun || !ensuredRun.steps[stepId]) continue;
    try {
      const updated = await scenarioClient.updateStep({
        runId: ensuredRun.id,
        expectedRevision: ensuredRun.revision,
        requestId: `ads-hub-skip-${stepId}-${options.requestToken}`,
        stepId,
        status: 'skipped',
      });
      if (!options.isCurrentOwner()) return aborted;
      ensuredRun = updated.run;
    } catch (err) {
      if (!options.isCurrentOwner()) return aborted;
      console.warn(`[marketing-studio] scenarioClient.updateStep(${stepId}) failed; keeping created run`, err);
    }
  }

  if (ensuredRun) {
    writeSavedOutputsPanelPref(ensuredRun.id, true);
  }
  return { run: ensuredRun, aborted: false };
}
