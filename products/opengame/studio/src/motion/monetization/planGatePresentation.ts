import type { useI18n } from '../../i18n/I18n';

export type PlanGateTier = 'go' | 'plus' | 'pro' | 'max' | 'ultra';

export type GatePresentation = {
  tone: 'accent' | 'warning' | 'danger';
  icon: 'sparkling-line' | 'lock-line' | 'flashlight-line' | 'image-line' | 'stack-line';
  badge: string;
  requiredPlanLabel?: string;
  title: string;
  description: string;
  perksTitle: string;
  ctaLabel: string;
};

/**
 * Resolves the effective plan tier shown for a `plan_not_included` gate so paid
 * accounts (Plus/Pro/Max/Ultra/Team/Enterprise) never fall back to Plus copy.
 */
export function resolvePlanGateTier(options: {
  requiredPlan?: PlanGateTier;
  isPaidAccount: boolean;
  isGoOrPlus: boolean;
  isPro: boolean;
  isMax: boolean;
  isUltra: boolean;
}): PlanGateTier | undefined {
  const { requiredPlan, isPaidAccount, isGoOrPlus, isPro, isMax, isUltra } = options;
  if (requiredPlan === 'go' || requiredPlan === 'pro' || requiredPlan === 'max' || requiredPlan === 'ultra') {
    return requiredPlan;
  }
  if (!isPaidAccount) return 'plus';
  if (isUltra) return undefined;
  if (isMax) return 'ultra';
  if (isPro) return 'max';
  if (isGoOrPlus) return 'pro';
  return undefined;
}

export function describePlanGate(tier: PlanGateTier | undefined, t: ReturnType<typeof useI18n>['t']): GatePresentation {
  if (tier === 'ultra') {
    return {
      tone: 'accent',
      icon: 'sparkling-line',
      badge: 'Ultra',
      requiredPlanLabel: 'Ultra',
      title: t('Upgrade to OpenDesign Ultra'),
      description: t('Unlock 4K output, up to 100 parallel builds, highest priority queue, and up to $8,000/mo quota pool. I’ll continue automatically after upgrade.'),
      perksTitle: t('Included with OpenDesign Ultra'),
      ctaLabel: t('Upgrade to Ultra'),
    };
  }
  if (tier === 'max') {
    return {
      tone: 'accent',
      icon: 'sparkling-line',
      badge: 'Max',
      requiredPlanLabel: 'Max',
      title: t('Upgrade plan for this model'),
      description: t("Your current plan does not include this model or capability. Upgrade to a higher tier and I'll continue automatically."),
      perksTitle: t('Included with OpenDesign Max & above'),
      ctaLabel: t('Upgrade plan'),
    };
  }
  if (tier === 'pro') {
    return {
      tone: 'accent',
      icon: 'sparkling-line',
      badge: t('Pro or above'),
      requiredPlanLabel: t('Pro or above'),
      title: t('Upgrade to Pro'),
      description: t('Upgrade to Pro to unlock flagship image models like Seedream 5.5, higher resolutions, and larger quotas. Max and Ultra include them too.'),
      perksTitle: t('Included with OpenDesign Pro & above'),
      ctaLabel: t('Upgrade plan'),
    };
  }
  if (tier === 'go') {
    return {
      tone: 'accent',
      icon: 'sparkling-line',
      badge: 'Go',
      requiredPlanLabel: 'Go',
      title: t('Upgrade plan for this model'),
      description: t("Your current plan does not include this model or capability. Upgrade to a higher tier and I'll continue automatically."),
      perksTitle: t('Included with OpenDesign Plus & above'),
      ctaLabel: t('Upgrade plan'),
    };
  }
  if (tier === 'plus') {
    return {
      tone: 'accent',
      icon: 'sparkling-line',
      badge: t('Plus or above'),
      requiredPlanLabel: t('Plus or above'),
      title: t('Upgrade to Plus'),
      description: t('Upgrade to Plus to generate images, video, 3D assets, SFX, and music across all studios. Pro and Max include them too.'),
      perksTitle: t('Included with OpenDesign Plus & above'),
      ctaLabel: t('Upgrade plan'),
    };
  }
  return {
    tone: 'accent',
    icon: 'sparkling-line',
    badge: t('Upgrade plan'),
    title: t('Upgrade plan for this model'),
    description: t("Your current plan does not include this model or capability. Upgrade to a higher tier and I'll continue automatically."),
    perksTitle: t('Upgrade plan'),
    ctaLabel: t('Upgrade plan'),
  };
}
