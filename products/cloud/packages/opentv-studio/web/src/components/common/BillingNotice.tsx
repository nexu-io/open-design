import { useState } from 'react';
import { Button } from 'open-design-ui/button';
import { formatUsdTwoDecimals } from '../../store/cloudQuotePlan';
import { showPricing, useAppStore } from '../../store/useAppStore';
import { safeRechargeUrl, type LinkBilling } from '@shared/link-billing';
import { AttributedOutboundLink } from './AttributedOutboundLink';
import { createTrackingEntryId } from '../../tracking/tracert';
import { useElementViewed } from '../../tracking/useElementViewed';

export function BillingNotice({
  billing,
  zh,
  surface = 'agent',
}: {
  billing: LinkBilling;
  zh: boolean;
  surface?: 'agent' | 'toast';
}) {
  const standalone = useAppStore(s => s.standalone);
  const pricing = useAppStore(showPricing);
  const openModal = useAppStore(s => s.openModal);
  const activeProjectId = useAppStore(s => s.activeProjectId);
  const action = zh ? '充值或升级套餐' : 'Top up or upgrade';
  const tier = billing.code === 'tier_limit_exceeded';
  const area = surface === 'toast' ? 'billing_toast' : 'agent_error';
  const hookId = surface === 'toast'
    ? (tier ? ('toast_billing_upgrade' as const) : ('toast_billing_topup' as const))
    : (tier ? ('agent_upgrade' as const) : ('agent_topup' as const));
  const [entryId, setEntryId] = useState<string>(() => createTrackingEntryId());
  const [viewKey] = useState<string>(() => `billing_notice:${hookId}:${entryId}`);
  useElementViewed(pricing, viewKey, area, 'paywall_cta', {
    hook_id: hookId,
    entry_id: entryId,
    ...(activeProjectId ? { work_id: activeProjectId } : {}),
  });
  const reset = billing.resetAt && new Date(billing.resetAt);
  const resetLabel = reset && Number.isFinite(reset.getTime())
    ? reset.toLocaleString(zh ? 'zh-CN' : 'en-US') : '';
  const sharedLinkProps = {
    targetKind: (tier ? 'billing_plan' : 'billing_recharge') as 'billing_plan' | 'billing_recharge',
    billingUrl: safeRechargeUrl(billing.rechargeUrl),
    hookId,
    entryId,
    onEntryIdRotated: setEntryId,
    variant: 'plain' as const,
    size: 'xs' as const,
  };
  const requiredLabel =
    !tier && typeof billing.requiredUsd === 'number' && Number.isFinite(billing.requiredUsd) && billing.requiredUsd > 0
      ? formatUsdTwoDecimals(billing.requiredUsd)
      : '';
  return (
    <span>
      {tier ? (zh ? '已达到 OpenDesign 套餐限额。' : 'OpenDesign plan limit reached. ')
        : requiredLabel
          ? (zh ? `OpenDesign 余额或套餐额度不足（本次需 ${requiredLabel}）。` : `Insufficient OpenDesign balance or plan allowance (${requiredLabel} required). `)
          : (zh ? 'OpenDesign 余额或套餐额度不足。' : 'Insufficient OpenDesign balance or plan allowance. ')}
      {resetLabel && (zh ? `套餐额度将于 ${resetLabel} 重置。` : `Plan allowance resets at ${resetLabel}. `)}
      {standalone ? (
        surface === 'toast' ? (
          <AttributedOutboundLink
            {...sharedLinkProps}
            area="billing_toast"
            element={tier ? 'toast_billing_upgrade' : 'toast_billing_topup'}
          >
            {action}
          </AttributedOutboundLink>
        ) : (
          <AttributedOutboundLink
            {...sharedLinkProps}
            area="agent_error"
            element={tier ? 'agent_upgrade' : 'agent_topup'}
          >
            {action}
          </AttributedOutboundLink>
        )
      ) : pricing && (
        <Button type="button" variant="plain" size="sm" onClick={() => openModal('pricing', undefined, hookId)}>
          {action}
        </Button>
      )}
    </span>
  );
}
