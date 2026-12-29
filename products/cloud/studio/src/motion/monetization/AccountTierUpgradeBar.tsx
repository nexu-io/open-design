import { useEffect, useState } from 'react';
import { useI18n } from '../../i18n/I18n';
import type { CloudAccountSummary } from '../cloudAccountTypes';
import { getPrivateStorageEpoch, isCurrentPrivateStorageEpoch } from '../swrCache';
import { HighArpuInlineBar } from './HighArpuInlineBar';
import {
  accountTierUpgradePlacementId,
  dismissAccountTierUpgrade,
  isAccountTierUpgradeDismissed,
  resolveAccountStorageKey,
  resolveTierUpgradeOffer,
  subscribeAccountTierUpgradeChange,
} from './highArpuUpsell';

export interface AccountTierUpgradeBarProps {
  account: CloudAccountSummary | null;
}

/**
 * E26 (Placement A): Restrained, dismissible tier-upgrade inline bar placed beneath the plan & balance
 * cards on `/settings/subscription` (`/account` balance view) for signed-in Plus / Pro / Max subscribers.
 * Recommends the exact next tier (Plus -> Pro, Pro -> Max, Max -> Ultra); hidden for Free / Go / Ultra /
 * Team non-Owner members and signed-out accounts.
 */
export function AccountTierUpgradeBar({ account }: AccountTierUpgradeBarProps) {
  const { t } = useI18n();
  const offer = resolveTierUpgradeOffer(account);
  const accountKey = resolveAccountStorageKey(account);
  const storageEpoch = getPrivateStorageEpoch();
  const targetPlan = offer?.targetPlan;

  const [dismissed, setDismissed] = useState(() => (
    targetPlan ? isAccountTierUpgradeDismissed(accountKey, targetPlan) : false
  ));

  useEffect(() => {
    if (!targetPlan) {
      setDismissed(false);
      return;
    }
    const sync = () => setDismissed(isAccountTierUpgradeDismissed(accountKey, targetPlan));
    sync();
    return subscribeAccountTierUpgradeChange(sync);
  }, [accountKey, targetPlan]);

  if (!offer || dismissed) return null;

  return (
    <HighArpuInlineBar
      testId="e26-account-tier-upgrade-bar"
      surface="account"
      ariaLabel={t('Recommended plan upgrade')}
      copy={t(offer.accountTitleKey)}
      ctaLabel={t(offer.accountCtaKey)}
      showCampaignDiscountBadge
      account={account}
      accountKey={accountKey}
      pageName="settings"
      v2Page="account"
      v2Area="account"
      v2ViewElement="tier_upgrade_bar"
      v2ClickOptionValue={`tier_upgrade_${offer.targetPlan}`}
      v2DismissOptionValue="tier_upgrade_bar"
      v2HookId="workspace_upgrade"
      v2Studio="none"
      studioId="account"
      v1HookId="account_tier_upgrade"
      viewKey={`tier_upgrade_bar:${offer.targetPlan}`}
      placementId={accountTierUpgradePlacementId(offer.targetPlan)}
      recommendedPlan={offer.targetPlan}
      billingCycle="yearly"
      dataAttributes={{
        'data-current-plan': offer.currentPlan,
        'data-target-plan': offer.targetPlan,
      }}
      onDismiss={() => {
        if (isCurrentPrivateStorageEpoch(storageEpoch)) {
          dismissAccountTierUpgrade(accountKey, offer.targetPlan);
        } else {
          setDismissed(true);
        }
      }}
    />
  );
}
