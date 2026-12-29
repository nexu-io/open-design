import type { SuperAgentMessage } from '../../../shared/super-agent';

export const DIRECT_KEEP_ATTACHMENTS_OPTS = {
  interactionTrack: 'direct' as const,
  supportsChoiceCard: false,
  keepDraftAttachments: true,
};

type TranslateFn = (key: string, params?: Record<string, string | number>) => string;

export function buildMarketingKitExpandPrompt(title: string, t: TranslateFn): string {
  return t(
    'Keep the visual direction of "{title}" and expand it into the full 6-piece marketing kit (9:16 TikTok reel, storefront PDP, 3 social carousel cards, and ZIP bundle). Keep the first hero visual as-is.',
    { title },
  );
}

export function canExpandQuickHeroTurn(options: {
  isActiveTurn: boolean;
  isLastTurn: boolean;
  hasExpandHandler: boolean;
  heroDeliverableCount: number;
  userMessage?: SuperAgentMessage;
  t: TranslateFn;
}): boolean {
  const { isActiveTurn, isLastTurn, hasExpandHandler, heroDeliverableCount, userMessage, t } = options;
  return Boolean(
    !isActiveTurn
    && isLastTurn
    && hasExpandHandler
    && heroDeliverableCount === 1
    && (
      userMessage?.hiddenInstructions?.includes('Marketing Studio Fast-Start Directives')
      || userMessage?.contextTags?.some(tag =>
        tag.label.includes('Hero Visual') || tag.label.includes(t('Hero Visual')),
      )
    ),
  );
}
