import { useRef } from 'react';
import { send, type Fields } from './reporting';
import { trackV2ElementClicked, trackV2ElementViewed, type V2ClientEventContext } from './trackingV2';
import type { V2Page, V2PageScene } from '../../../tracking/v2/enums';
import { slug } from '../../../tracking/core';
import { isModelHubId, matchesModelHubText } from './modelHubMeta';
import type { ShowcaseRemixMeta } from './ModelShowcaseGallery';
import { useCardImpressions } from './useTemplateImpressions';

const SEEDANCE_HUB = 'seedance-2-6';
export function isSeedance26(id: string | undefined | null) {
  return id === SEEDANCE_HUB;
}
export type RemixSource = NonNullable<Fields<'asset_generation_submit_result'>['remix_source']>;

// Use the same dwell and foreground rules as the gallery. Preview playback is
// deliberately independent: reduced-motion users can still see the Explore card.
export function useSeedanceImpression(
  surface: 'rail' | 'community',
  enabled: boolean,
  position?: number,
  page: 'explore' | 'home' = 'explore',
) {
  const ref = useRef<HTMLDivElement>(null);
  const rail = surface === 'rail';
  useCardImpressions(ref, SEEDANCE_HUB, enabled, surface, id => {
    if (id !== SEEDANCE_HUB) return true;
    const element = rail ? 'card' : 'detail';
    if (page === 'explore') send('surface_view', {
      page_name: rail ? 'explore' : 'model_hub',
      area: rail ? 'explore_featured' : 'hub_header',
      element,
      hub_id: SEEDANCE_HUB,
      ...(position !== undefined ? { position } : {}),
    });
    trackV2ElementViewed({
      page,
      area: rail ? 'home_model_rail' : 'hub_header',
      // V2 views have no option_value. Use the bounded element key for the model.
      element: 'seedance_2_6',
      position,
    });
    return true;
  }, 'data-hub');
  return ref;
}

type DraftOrigin = { hubId?: string; templateId?: string; remixSource?: RemixSource; initialPrompt?: string; promptEdited?: boolean };

export function communityDraftSource(
  hubId: string | null,
  templateId: string,
  initialPrompt: string,
  defaultPrompt: string,
  meta?: ShowcaseRemixMeta,
) {
  // Gallery actions supply card/detail metadata. Only a resolved campaign link
  // applies a Seedance 2.6 template without a local gallery interaction.
  const remixSource: RemixSource | undefined = isSeedance26(hubId) ? meta?.area ?? 'campaign_link' : undefined;
  return {
    hubId: hubId ?? undefined,
    templateId,
    initialPrompt,
    promptEdited: meta?.promptEdited ?? (initialPrompt !== defaultPrompt),
    ...(remixSource ? { remixSource } : {}),
  };
}

export function generationSource(source: DraftOrigin | undefined, prompt: string) {
  if (!source) return undefined;
  const { hubId, templateId, remixSource, initialPrompt } = source;
  return {
    hubId, templateId, remixSource,
    promptEdited: Boolean(source.promptEdited || (initialPrompt !== undefined && prompt.trim() !== initialPrompt.trim())),
  };
}

/**
 * The server uses each request ID as generation_finished.trace_id. One Generate
 * action can fan out into four requests. Count distinct entry_id for actions
 * and trace_id for requests. Retries and terminal outcomes belong to the server.
 */
export function reportSeedanceRequests(
  requestIds: readonly string[],
  modelId: string,
  source: ReturnType<typeof generationSource>,
  page: V2Page,
  scene: V2PageScene,
  context: V2ClientEventContext,
) {
  const fromHub = isSeedance26(source?.hubId);
  // Defer to the registry for direct submissions, including Flash variants.
  if (!fromHub && !(isModelHubId(SEEDANCE_HUB) && matchesModelHubText(SEEDANCE_HUB, [modelId]))) return;
  const templateId = fromHub && source?.templateId && slug.test(source.templateId) ? source.templateId : undefined;
  const origin = templateId ? source?.remixSource ?? 'template' : 'direct';
  requestIds.forEach((traceId, index) => {
    trackV2ElementClicked({
      page, scene, area: 'media_generator', element: 'generate',
      entry_id: requestIds[0],
      position: index + 1,
      template_id: templateId,
      option_value: `seedance_2_6_${origin}${templateId && source?.promptEdited ? '_edited' : ''}`,
    }, { ...context, traceId });
  });
}
