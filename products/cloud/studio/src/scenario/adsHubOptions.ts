import type { ScenarioId } from '../../../shared/scenarios';
import type { AdsChannelPackId } from './adsStudioSeed';

export type HeroChannelTierHint = 'fast' | 'medium' | 'heavy';

export type HeroChannelOption = {
  id: AdsChannelPackId;
  labelKey: string;
  triggerKey: string;
  subKey: string;
  badgeKey?: string;
  tierHint: HeroChannelTierHint;
  aspect: string;
  sizePack: string;
  commerceGoal?: string;
  batchCount?: number;
};

export type HeroStyleOption = {
  id: string;
  labelKey: string;
  subKey: string;
};

export const HERO_CHANNEL_OPTIONS: readonly HeroChannelOption[] = [
  {
    id: 'quick-hero',
    labelKey: 'Hero Visual',
    triggerKey: 'Hero Visual',
    subKey: '1 hero poster · expand to full kit anytime',
    badgeKey: '~1 min',
    tierHint: 'fast',
    aspect: '3:4',
    sizePack: 'single-hero',
  },
  {
    id: 'short-video',
    labelKey: 'Short Video',
    triggerKey: 'TikTok / Reels',
    subKey: '9:16 vertical reel + cover · TikTok / Reels',
    tierHint: 'medium',
    aspect: '9:16',
    sizePack: 'tiktok-9x16',
    commerceGoal: 'usage-shorts',
  },
  {
    id: 'social-seed',
    labelKey: 'Social Seeding',
    triggerKey: 'Instagram / Social',
    subKey: '3:4 / 4:5 carousel + copy · IG / XHS',
    tierHint: 'medium',
    aspect: '3:4',
    sizePack: 'social-3x4',
    commerceGoal: 'carousel',
    batchCount: 3,
  },
  {
    id: 'storefront',
    labelKey: 'Storefront',
    triggerKey: 'Storefront',
    subKey: 'Hero stills + PDP + specs · Shopify / Amazon',
    tierHint: 'heavy',
    aspect: '1:1',
    sizePack: 'storefront-4',
  },
  {
    id: 'all-channel',
    labelKey: 'All-channel kit',
    triggerKey: 'All-channel kit',
    subKey: 'Landing + Shorts + Social + Stills · 6 assets',
    tierHint: 'heavy',
    aspect: '9:16',
    sizePack: 'multi-channel',
  },
  {
    id: 'launch-x',
    labelKey: 'Launch Campaign',
    triggerKey: 'X / Launch',
    subKey: '16:9 hero + banner + post · X / Web',
    tierHint: 'medium',
    aspect: '16:9',
    sizePack: 'launch-16x9',
  },
];

export function isPaidMarketingPlan(plan?: string | null): boolean {
  const normalized = (plan ?? '').trim().toLowerCase();
  if (!normalized || normalized === 'free' || normalized === 'guest' || normalized === 'trial') {
    return false;
  }
  return true;
}

export function resolveDefaultHeroChannelIndex(
  plan?: string | null,
  hasBalance?: boolean | null,
  hasUsedBefore = false,
): number {
  if (!hasUsedBefore) return 0;
  if (hasBalance === false) return 0;
  if (isPaidMarketingPlan(plan)) {
    const allChannelIdx = HERO_CHANNEL_OPTIONS.findIndex(option => option.id === 'all-channel');
    return allChannelIdx >= 0 ? allChannelIdx : 0;
  }
  return 0;
}

export type FullKitStyleActionMode =
  | 'all-channel'
  | 'guest-hero-fallback'
  | 'upgrade-hero-fallback'
  | 'balance-hero-fallback';

export type FullKitFallbackNotice = {
  messageKey: string;
  actionKey: 'signin' | 'upgrade' | 'topup';
  actionLabelKey: string;
  actionKind: 'guest-signin' | 'subscription';
};

export const FULL_KIT_FALLBACK_NOTICE: Record<
  Exclude<FullKitStyleActionMode, 'all-channel'>,
  FullKitFallbackNotice
> = {
  'guest-hero-fallback': {
    messageKey: 'Style applied in Hero Visual mode — sign in to unlock full 6-piece kits',
    actionKey: 'signin',
    actionLabelKey: 'Sign in',
    actionKind: 'guest-signin',
  },
  'balance-hero-fallback': {
    messageKey: 'Style applied in Hero Visual mode — add credits to build a full 6-piece kit',
    actionKey: 'topup',
    actionLabelKey: 'Top up',
    actionKind: 'subscription',
  },
  'upgrade-hero-fallback': {
    messageKey: 'Style applied in Hero Visual mode — upgrade to build a full 6-piece kit',
    actionKey: 'upgrade',
    actionLabelKey: 'Upgrade',
    actionKind: 'subscription',
  },
};

export function resolveFullKitStyleActionMode(options: {
  cloudGuest: boolean;
  plan?: string | null;
  hasBalance?: boolean | null;
}): FullKitStyleActionMode {
  if (options.cloudGuest) return 'guest-hero-fallback';
  if (!isPaidMarketingPlan(options.plan)) return 'upgrade-hero-fallback';
  if (options.hasBalance === false) return 'balance-hero-fallback';
  return 'all-channel';
}

export const HERO_STYLE_OPTIONS: readonly HeroStyleOption[] = [
  {
    id: 'auto',
    labelKey: 'Auto style',
    subKey: 'Match tone to your product',
  },
  {
    id: 'bf-studio',
    labelKey: 'Clean Studio',
    subKey: 'Crisp Amazon / Shopify studio look',
  },
  {
    id: 'bf-luxury',
    labelKey: 'Quiet Luxury',
    subKey: 'Editorial lighting & clean grid',
  },
  {
    id: 'bf-bold',
    labelKey: 'Bold Conversion',
    subKey: 'High-contrast offer & promo focus',
  },
  {
    id: 'bf-lifestyle',
    labelKey: 'Warm Lifestyle',
    subKey: 'Natural daylight & everyday feel',
  },
];

const GENERIC_CAMERA_NAME_RE =
  /^(?:img|dsc|pxl|photo|image|pic|file|untitled|pasted-product|screenshot|screen\s*shot)[\s_-]*[\d\s._:-]*$/i;

export function sanitizePhotoTitle(rawName?: string): string {
  const trimmed = rawName?.trim() ?? '';
  if (!trimmed) return '';
  const stem = trimmed.replace(/\.(?:png|jpe?g|webp|gif|avif|heic|bmp|svg)$/i, '').trim();
  if (!stem || GENERIC_CAMERA_NAME_RE.test(stem) || /^[\d\s._:-]+$/.test(stem)) {
    return '';
  }
  return stem;
}

export function resolveSkippedStepsForChannel(
  channelId: AdsChannelPackId,
  targetId: ScenarioId,
): string[] {
  if (channelId === 'quick-hero' && targetId === 'black-friday') {
    return ['detail-page', 'sales-film', 'social'];
  }
  if (channelId === 'storefront' && targetId === 'black-friday') {
    return ['sales-film', 'social'];
  }
  if (channelId === 'short-video' && targetId === 'black-friday') {
    return ['detail-page', 'social'];
  }
  if (channelId === 'social-seed' && targetId === 'black-friday') {
    return ['detail-page', 'sales-film'];
  }
  if (channelId === 'launch-x' && targetId === 'design-full-chain') {
    return ['promo-video'];
  }
  return [];
}

export function resolveHeroSubmitLabelKey(channelId: AdsChannelPackId): string {
  if (channelId === 'quick-hero') return 'Generate hero visual';
  if (channelId === 'short-video') return 'Generate video';
  if (channelId === 'social-seed') return 'Generate social pack';
  return 'Generate kit';
}
