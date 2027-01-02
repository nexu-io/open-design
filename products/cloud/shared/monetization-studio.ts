import { findScenario, scenarioCategories, type ScenarioCategory } from './scenarios.ts';
import { modeToSuperAgentIntent, type SuperAgentChat, type SuperAgentModeId } from './super-agent.ts';

export type V2SuperAgentStudioId = 'game' | 'motion' | 'design' | 'super_agent' | 'tv' | 'marketing';
type LiveMediaStudioId = Exclude<V2SuperAgentStudioId, 'marketing'>;
export type MonetizationStudioId = LiveMediaStudioId | 'ads';

export function resolveLiveMediaStudioId(
  chat: Pick<SuperAgentChat, 'projectKind' | 'intent'>,
): LiveMediaStudioId {
  if (chat.projectKind === 'game' || chat.intent === 'game') return 'game';
  if (chat.intent === 'tv') return 'tv';
  if (chat.projectKind === 'motion' || chat.intent === 'video' || chat.intent === 'audio') return 'motion';
  if (
    chat.projectKind === 'design'
    || chat.intent === 'design'
    || chat.intent === 'website'
    || chat.intent === 'slides'
    || chat.intent === 'document'
    || chat.intent === 'poster'
    || chat.intent === 'brand'
    || chat.intent === 'image'
  ) {
    return 'design';
  }
  return 'super_agent';
}

export function resolvePickerStudioId(
  mode: SuperAgentModeId | 'poster' | null,
  chat?: Pick<SuperAgentChat, 'projectKind' | 'intent'> | null,
): LiveMediaStudioId {
  return resolveLiveMediaStudioId(mode ? { intent: modeToSuperAgentIntent(mode) } : chat ?? {});
}

const ADS_MARKETING_HINT_RE = /^(?:ads|marketing|ad[-_]?campaign|product[-_]?ads|social[-_]?ads|ugc[-_]?ads|promo[-_]?ads)/i;

/**
 * Resolves the fine-grained monetization studio ID used for V1 funnel attribution,
 * distinguishing Ads / Marketing scenario workflows (`'ads'`) from general Motion / Design.
 */
export function resolveMonetizationStudioId(
  chat?: Pick<SuperAgentChat, 'projectKind' | 'intent'> | null,
  options?: {
    scenarioId?: string | null;
    scenarioCategory?: ScenarioCategory | string | null;
    isAds?: boolean;
    mode?: SuperAgentModeId | 'poster' | null;
  },
): MonetizationStudioId {
  if (options?.isAds) return 'ads';
  const trimmedScenarioId = options?.scenarioId?.trim();
  if (trimmedScenarioId && (findScenario(trimmedScenarioId) || ADS_MARKETING_HINT_RE.test(trimmedScenarioId))) {
    return 'ads';
  }
  if (
    options?.scenarioCategory
    && scenarioCategories.some(category => category.id === options.scenarioCategory)
  ) {
    return 'ads';
  }
  if (options?.mode) {
    return resolvePickerStudioId(options.mode, chat);
  }
  return resolveLiveMediaStudioId(chat ?? {});
}

/** Maps a fine-grained monetization studio ID into the locked Tracking V2 `V2Studio` enum. */
export function toV2MonetizationStudio(studioId: MonetizationStudioId): V2SuperAgentStudioId {
  return studioId === 'ads' ? 'marketing' : studioId;
}
