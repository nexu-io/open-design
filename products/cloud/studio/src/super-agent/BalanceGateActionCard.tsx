import { useEffect, useRef, type MouseEvent } from 'react';
import { Button } from 'open-design-ui/button';
import { isEntitlementHookId } from '../../../shared/entitlement-hooks';
import type { AccountSummary } from '../../../shared/provider-directory';
import { classifyBalanceGateAudience, nextHigherPlanForSubscriber } from '../../../shared/plan-audience';
import { normalizeHookId } from '../../../tracking/v2/contract.ts';
import type { EntitlementHookId } from '../../../tracking/events.ts';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { formatBalance, quotaShare } from '../motion/BalanceEntry';
import { campaignPricingUrl, campaignRechargeUrl, useBlackFridayActive } from '../motion/campaignAttribution';
import { markExternalCheckoutPending, useCloudWebMode } from '../motion/entitlementModalBus';
import { closeMonetizationGate, openBalanceGate } from '../motion/monetization/monetizationGateBus';
import { SignupGrantRescueHint } from '../motion/monetization/SignupGrantRescueHint';
import { reportEntitlementGateClick } from '../motion/pageTracking';
import { trackV2ElementClicked } from '../motion/trackingV2';
import { isUltraPlanTier } from '../motion/yearEndFlagships';
import { yearEndFields } from '../motion/yearEndTracking';
import { isDesktopApp, openExternalUrl } from '../utils/platformHost';
import { useCloudBalanceRecovery } from './useCloudBalanceRecovery';
import './balanceGateActionCard.css';

export type ResolvedGateStudio = 'game' | 'motion' | 'design' | 'tv' | 'super_agent' | 'odi';

export interface BalanceGateTeamMemberNotice {
  workspaceName?: string | null;
  checking?: boolean;
  onCheckBalance: () => void;
  noticeTestId?: string;
  checkButtonTestId?: string;
}

export interface BalanceGateActionCardProps {
  descriptionId: string;
  modelQuota?: boolean;
  hookId: EntitlementHookId;
  entryId: string;
  resolvedStudio: ResolvedGateStudio;
  account: AccountSummary | null | undefined;
  onRotateEntryId: () => void;
  onRecovered?: (source?: 'retry') => void | Promise<unknown>;
  onBegin?: () => void;
  retry?: () => void;
  /** Force direct checkout links instead of opening a stacked monetization modal (used by Cloud-native cards such as OpenTV). */
  directLinks?: boolean;
  /** Optional status hint displayed on the left side of the footer (e.g. while checking balance). */
  footHint?: string | null;
  /** Optional callback fired when a direct checkout link is clicked so callers can arm custom balance polling. */
  onCheckoutOpened?: (clickedEntryId: string) => void;
  /** Optional extra data-* attributes attached to the card root element. */
  rootAttributes?: Record<string, string | undefined>;
  /** Non-owner team workspace notice: suppresses checkout CTAs and shows Contact-owner + Check balance. */
  teamMember?: BalanceGateTeamMemberNotice;
}

/**
 * Unified SuperAgent balance/quota gate card (E07), matched 1:1 to Atlas Section 12:
 * bank-card-line icon, "Credits required to continue", standard single-sentence copy,
 * Current balance KV row, Year-End promo strip, and [More plans] + [Top up credits] CTAs
 * with real studio attribution and button-level `od_placement_id`s.
 */
export function BalanceGateActionCard({
  descriptionId,
  modelQuota,
  hookId,
  entryId,
  resolvedStudio,
  account,
  onRotateEntryId,
  onRecovered, onBegin, retry,
  directLinks,
  footHint,
  onCheckoutOpened,
  rootAttributes,
  teamMember,
}: BalanceGateActionCardProps) {
  const { locale, t } = useI18n();
  const cloud = useCloudWebMode();
  const useDirectLinks = directLinks ?? cloud;
  const campaign = useBlackFridayActive();

  const isSignedInWithBilling = account?.state === 'signed-in' && !account.billingUnavailable;
  const signedInPlan = isSignedInWithBilling
    ? account.plan?.trim().toLowerCase()
    : undefined;
  const audience = classifyBalanceGateAudience(signedInPlan);
  const isPaid = audience === 'paid';
  const isUltra = isUltraPlanTier(signedInPlan);
  const upgradePrimary = isSignedInWithBilling && !isPaid;
  const recommendedPlan: 'plus' | 'pro' | 'max' | undefined = isPaid ? nextHigherPlanForSubscriber(signedInPlan) : 'plus';
  const billingCycle: 'monthly' | 'yearly' | undefined = recommendedPlan
    ? (isPaid
      ? (account?.billingInterval === 'month' ? 'monthly' : 'yearly')
      : 'monthly')
    : undefined;
  const accountContext = account ? { account } : {};
  const showCampaignPromo = campaign && !isUltra;

  const balanceText = account?.state === 'signed-in' && account.balance != null
    ? formatBalance(account.balance)
    : null;
  const quotaPercent = account?.state === 'signed-in'
    ? quotaShare(account.quota)
    : null;

  const isTeamMember = Boolean(teamMember);
  const title = isTeamMember ? t('Workspace credits depleted') : t('Credits required to continue');
  const description = isTeamMember
    ? t('This team workspace is out of credits. Contact the workspace owner to top up credits, then click Check balance to continue.')
    : modelQuota
      ? t('Your cloud model balance or plan quota is used up.')
      : t('Your available balance is too low to continue calling multimodal tools. It will resume automatically after top-up.');

  const v2HookId = normalizeHookId(hookId) ?? 'insufficient_balance_gate';
  const checkoutPendingHookId = isEntitlementHookId(hookId) ? hookId : 'failure_card_topup';

  const morePlansPlacementId = `cloud_web__balance_gate__${resolvedStudio}__all__e07_more_plans`;
  const topUpPlacementId = `cloud_web__balance_gate__${resolvedStudio}__all__e07_topup`;

  const morePlansHref = campaignPricingUrl(locale, 'balance_gate', entryId, {
    hookId,
    studioId: resolvedStudio,
    modality: 'all',
    placementId: morePlansPlacementId,
    ...accountContext,
    ...(recommendedPlan ? { recommendedPlan } : {}),
    ...(billingCycle ? { billingCycle } : {}),
  });
  const topUpHref = campaignRechargeUrl('balance_gate', entryId, {
    hookId,
    studioId: resolvedStudio,
    modality: 'all',
    placementId: topUpPlacementId,
    ...accountContext,
  });

  function reportClick(
    element: 'upgrade' | 'recharge',
    optionValue: 'more_plans' | 'topup',
    clickedId: string,
    target?: { tier?: 'plus' | 'pro' | 'max' | 'ultra'; interval?: 'month' | 'year' },
  ) {
    const yeFields = yearEndFields('ye_12', {
      account: signedInPlan ? { state: 'signed-in', plan: signedInPlan } : undefined,
      campaign,
      ...(target?.tier ? { targetTier: target.tier } : {}),
      ...(target?.interval ? { targetInterval: target.interval } : {}),
    });
    reportEntitlementGateClick('creative_studio', 'open_pricing', hookId, {
      studio_id: resolvedStudio,
      entry_id: clickedId,
      ...yeFields,
    });
    trackV2ElementClicked(
      {
        page: 'chat',
        area: 'entitlement_gate',
        element,
        option_value: optionValue,
        hook_id: v2HookId,
        entry_id: clickedId,
      },
      { studio: resolvedStudio },
    );
  }

  const plansTarget = recommendedPlan
    ? { tier: recommendedPlan, ...(billingCycle ? { interval: billingCycle === 'monthly' ? 'month' as const : 'year' as const } : {}) }
    : undefined;

  const { armRecovery } = useCloudBalanceRecovery({
    enabled: cloud && Boolean(onRecovered),
    account,
    onRecovered,
  });

  const rotateTimerRef = useRef<number | null>(null);
  useEffect(() => () => {
    if (rotateTimerRef.current !== null) {
      window.clearTimeout(rotateTimerRef.current);
      rotateTimerRef.current = null;
    }
  }, []);

  function scheduleRotateEntryId() {
    if (rotateTimerRef.current !== null) {
      window.clearTimeout(rotateTimerRef.current);
    }
    rotateTimerRef.current = window.setTimeout(() => {
      rotateTimerRef.current = null;
      onRotateEntryId();
    }, 0);
  }

  function handleMorePlansAnchor(event: MouseEvent<HTMLAnchorElement>) {
    const clickedId = entryId;
    const targetHref = campaignPricingUrl(locale, 'balance_gate', clickedId, {
      hookId,
      studioId: resolvedStudio,
      modality: 'all',
      placementId: morePlansPlacementId,
      ...accountContext,
      ...(recommendedPlan ? { recommendedPlan } : {}),
      ...(billingCycle ? { billingCycle } : {}),
      persistAuthContext: true,
    });
    event.currentTarget.href = targetHref;
    reportClick('upgrade', 'more_plans', clickedId, plansTarget);
    closeMonetizationGate();
    if (event.type !== 'auxclick' && isDesktopApp()) {
      event.preventDefault();
      void openExternalUrl(targetHref).catch(() => {});
    }
    markExternalCheckoutPending(checkoutPendingHookId, clickedId, { studioId: resolvedStudio, userPlan: signedInPlan });
    armRecovery();
    onCheckoutOpened?.(clickedId);
    scheduleRotateEntryId();
  }

  function handleMorePlansButton() {
    const clickedId = entryId;
    reportClick('upgrade', 'more_plans', clickedId, plansTarget);
    openBalanceGate({
      reason: isPaid ? 'insufficient_balance' : 'plan_not_included',
      ...(recommendedPlan ? { recommendedPlan } : {}),
      ...(billingCycle ? { billingCycle } : {}),
      pageName: 'creative_studio',
      studioId: resolvedStudio,
      entryId: clickedId,
      hookId,
      ...(onRecovered ? { onRecovered } : {}),
    });
    onRotateEntryId();
  }

  function handleTopUpAnchor(event: MouseEvent<HTMLAnchorElement>) {
    const clickedId = entryId;
    const targetHref = campaignRechargeUrl('balance_gate', clickedId, {
      hookId,
      studioId: resolvedStudio,
      modality: 'all',
      placementId: topUpPlacementId,
      ...accountContext,
      persistAuthContext: true,
    });
    event.currentTarget.href = targetHref;
    reportClick('recharge', 'topup', clickedId);
    closeMonetizationGate();
    if (event.type !== 'auxclick' && isDesktopApp()) {
      event.preventDefault();
      void openExternalUrl(targetHref).catch(() => {});
    }
    markExternalCheckoutPending(checkoutPendingHookId, clickedId, { studioId: resolvedStudio, userPlan: signedInPlan });
    armRecovery();
    onCheckoutOpened?.(clickedId);
    scheduleRotateEntryId();
  }

  function handleTopUpButton() {
    const clickedId = entryId;
    reportClick('recharge', 'topup', clickedId);
    openBalanceGate({
      reason: 'insufficient_balance',
      mediaFailure: true,
      pageName: 'creative_studio',
      studioId: resolvedStudio,
      entryId: clickedId,
      hookId,
      ...(onRecovered ? { onRecovered } : {}),
    });
    onRotateEntryId();
  }

  const hasMetrics = Boolean(balanceText || quotaPercent !== null);
  const plansLabel = upgradePrimary
    ? (showCampaignPromo ? t('Upgrade · 60% OFF') : t('Upgrade plan'))
    : (showCampaignPromo ? t('Upgrade · 60% OFF') : t('More plans'));

  function renderActionCta({
    cta,
    label,
    href,
    isPrimary,
    onAnchorClick,
    onButtonClick,
  }: {
    cta: 'more_plans' | 'top_up_credits';
    label: string;
    href: string;
    isPrimary: boolean;
    onAnchorClick: (event: MouseEvent<HTMLAnchorElement>) => void;
    onButtonClick: () => void;
  }) {
    const className = isPrimary
      ? 'om-sa-deliverable-btn om-sa-action-card-btn'
      : 'om-sa-action-card-ghost om-sa-action-card-btn';
    if (isPrimary && retry) {
      label = t('Retry');
      onButtonClick = retry;
    }
    const content = isPrimary ? <span>{label}</span> : label;
    if (useDirectLinks && !(isPrimary && retry)) {
      return (
        <a
          className={className}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          data-primary={isPrimary || undefined}
          data-cta={cta}
          aria-describedby={isPrimary ? descriptionId : undefined}
          onClick={event => { onBegin?.(); onAnchorClick(event); }}
          onAuxClick={event => { if (event.button === 1) { onBegin?.(); onAnchorClick(event); } }}
        >
          {content}
        </a>
      );
    }
    return (
      <Button
        variant="plain"
        type="button"
        className={className}
        data-primary={isPrimary || undefined}
        data-cta={cta}
        aria-describedby={isPrimary ? descriptionId : undefined}
        onClick={() => { if (!retry) onBegin?.(); onButtonClick(); }}
      >
        {content}
      </Button>
    );
  }

  const plansCta = (isPrimary: boolean) => renderActionCta({
    cta: 'more_plans',
    label: plansLabel,
    href: morePlansHref,
    isPrimary,
    onAnchorClick: handleMorePlansAnchor,
    onButtonClick: handleMorePlansButton,
  });

  const topUpCta = (isPrimary: boolean) => renderActionCta({
    cta: 'top_up_credits',
    label: t('Top up credits'),
    href: topUpHref,
    isPrimary,
    onAnchorClick: handleTopUpAnchor,
    onButtonClick: handleTopUpButton,
  });

  return (
    <div
      className="om-sa-action-card om-sa-action-card-structured"
      data-kind="top_up"
      data-paid={isTeamMember ? undefined : 'true'}
      data-role-notice={isTeamMember ? 'team-member' : undefined}
      data-audience={audience}
      data-studio={resolvedStudio}
      role="group"
      aria-label={title}
      {...rootAttributes}
    >
      <div className="om-sa-action-card-head">
        <div className="om-sa-action-card-title">
          <span className="om-sa-action-card-icon" aria-hidden="true">
            <RemixIcon name="bank-card-line" size={15} />
          </span>
          <strong>{title}</strong>
        </div>
        <span className="om-sa-action-card-tag" data-tone="warn">
          {t('Credits required')}
        </span>
      </div>

      <div className="om-sa-action-card-body om-sa-action-card-copy">
        <p id={descriptionId}>{description}</p>
        {teamMember && (
          <div className="om-mg-status" data-tone="warn" role="status" data-testid={teamMember.noticeTestId ?? 'gate-action-contact-owner'}>
            <RemixIcon name="information-line" size={14} />
            <span>
              {teamMember.workspaceName
                ? t('Only the owner of "{workspace}" can top up credits or update billing.', { workspace: teamMember.workspaceName })
                : t('Only the workspace owner can top up credits or update billing.')}
            </span>
          </div>
        )}
        {hasMetrics && (
          <div className="om-sa-action-card-kv-list">
            {balanceText && (
              <div className="om-sa-action-card-kv">
                <span>{t('Current balance')}</span>
                <strong data-tone="warn">{balanceText}</strong>
              </div>
            )}
            {quotaPercent !== null && (
              <div className="om-sa-action-card-kv">
                <span>{t('Weekly quota')}</span>
                <strong>{`${Math.round(quotaPercent * 100)}%`}</strong>
              </div>
            )}
          </div>
        )}
        {!isTeamMember && <SignupGrantRescueHint studioId={resolvedStudio} />}
        {!isTeamMember && showCampaignPromo && (
          <div className="om-sa-action-card-promo">
            <span className="om-sa-action-card-promo-copy">
              <RemixIcon name="flashlight-fill" size={12} />
              <span>{t('Year-End 60% off · 10 flagship models up to 365 days unlimited')}</span>
            </span>
            <span className="om-sa-action-card-promo-badge" lang="en">-60%</span>
          </div>
        )}
      </div>

      <div className="om-sa-action-card-foot" data-has-hint={footHint ? 'true' : undefined}>
        {footHint && <span className="om-sa-action-card-hint">{footHint}</span>}
        <div className="om-sa-action-card-actions">
          {teamMember ? (
            <Button
              variant="plain"
              type="button"
              className="om-sa-action-card-ghost om-sa-action-card-btn"
              data-testid={teamMember.checkButtonTestId ?? 'gate-action-check-balance'}
              disabled={teamMember.checking}
              aria-describedby={descriptionId}
              onClick={teamMember.onCheckBalance}
            >
              <span>{teamMember.checking ? t('Checking balance…') : t('Check balance')}</span>
            </Button>
          ) : upgradePrimary ? (
            <>
              {topUpCta(false)}
              {plansCta(true)}
            </>
          ) : (
            <>
              {!isUltra && plansCta(false)}
              {topUpCta(true)}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
