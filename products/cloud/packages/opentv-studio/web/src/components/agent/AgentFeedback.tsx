import { useState } from 'react';
import { safeRechargeUrl } from '@shared/link-billing';
import { external, getHost } from '@/host';
import { getTranslations } from '@/i18n';
import { workspaceUnavailable } from '@/i18n/pricing';
import { Button } from 'open-design-ui/button';
import { AttributedOutboundLink } from '@/components/common/AttributedOutboundLink';
import type { AgentTurnError } from '@shared/types';
import { useAppStore } from '@/store/useAppStore';
import { createTrackingEntryId, trackUiClick } from '@/tracking/tracert';
import { useElementViewed } from '@/tracking/useElementViewed';

async function openRecharge(url: string) {
  const showFailure = () => {
    const state = useAppStore.getState();
    state.pushToast(getTranslations(state.locale).agentFeedback.openFailed, 'error');
  };
  try {
    const result = await getHost().invoke<{ ok: boolean }>(external, 'openExternal', { url });
    if (!result.ok || !result.data?.ok) showFailure();
  } catch {
    showFailure();
  }
}

export function AgentErrorNotice({ error }: { error: AgentTurnError }) {
  const locale = useAppStore((s) => s.locale);
  const activeProjectId = useAppStore((s) => s.activeProjectId);
  const openSettings = useAppStore((s) => s.openSettings);
  const copy = getTranslations(locale).agentFeedback;
  const [entryId, setEntryId] = useState<string>(() => createTrackingEntryId());
  const pricingEnabled = useAppStore(s => s.runtimeConfig.featureFlags.pricingPageEnabled);
  const isBillingError = error.code === 'tier_limit_exceeded' || error.code === 'insufficient_balance';
  const isAuthError = error.code === 'not_signed_in';
  const hookId =
    error.code === 'tier_limit_exceeded'
      ? 'agent_upgrade'
      : error.code === 'insufficient_balance'
        ? 'agent_topup'
        : isAuthError
          ? 'agent_auth_signin'
          : null;
  const [viewKey] = useState<string>(() => `agent_error:${error.code}:${entryId}`);
  useElementViewed(
    Boolean(hookId) && (!isBillingError || pricingEnabled),
    hookId ? viewKey : null,
    'agent_error',
    isAuthError ? 'signin_cta' : 'paywall_cta',
    hookId
      ? {
          hook_id: hookId,
          entry_id: entryId,
          ...(activeProjectId ? { work_id: activeProjectId } : {}),
        }
      : undefined,
  );
  if (error.code === 'dsh_missing_provider' || error.code === 'dsh_config_error') {
    return (
      <div role="alert">
        {error.code === 'dsh_missing_provider' ? copy.dshMissingProvider : copy.dshConfigError}
        {error.message && (
          <details>
            <summary>{locale === 'zh-CN' ? '技术详情' : 'Technical details'}</summary>
            {error.message}
          </details>
        )}
      </div>
    );
  }
  if (error.code === 'aborted') {
    return <div className="otv-muted">{copy.stopped}</div>;
  }
  if (isAuthError) {
    return (
      <div role="alert">
        <div>{copy.auth}</div>
        <Button
          type="button"
          size="sm"
          onClick={() => {
            trackUiClick('agent_error', 'signin_cta', {
              hook_id: 'agent_auth_signin',
              entry_id: entryId,
              ...(activeProjectId ? { work_id: activeProjectId } : {}),
            });
            openSettings('account');
          }}
        >
          {copy.signIn}
        </Button>
      </div>
    );
  }
  if (error.code === 'rate_limited') {
    return <div role="alert">{copy.slow}</div>;
  }
  if (error.code === 'workspace_unavailable') return <div role="alert">{workspaceUnavailable[locale]}</div>;
  if (error.code === 'model_unavailable') {
    return <div role="alert">{copy.model}</div>;
  }
  const tier = error.code === 'tier_limit_exceeded';
  if (!isBillingError) {
    return <div role="alert">{error.message || copy.failed}</div>;
  }
  const { resetAt, rechargeUrl, recharge_url } = error.details ?? {};
  const billingHookId = tier ? 'agent_upgrade' : 'agent_topup';
  const reset = resetAt == null ? null : new Date(typeof resetAt === 'number' && resetAt < 1e12 ? resetAt * 1000 : resetAt);
  const action = tier ? copy.upgrade : copy.topUp;
  return (
    <div role="alert">
      <div>{tier ? copy.tier : copy.balance}</div>
      {reset && Number.isFinite(reset.getTime()) && (
        <div>{copy.reset}{reset.toLocaleString(locale)}</div>
      )}
      <AttributedOutboundLink
        targetKind={tier ? 'billing_plan' : 'billing_recharge'}
        hookId={billingHookId}
        entryId={entryId}
        onEntryIdRotated={setEntryId}
        area="agent_error"
        element={billingHookId}
        billingUrl={safeRechargeUrl(rechargeUrl ?? recharge_url)}
        onOpenExternal={getHost().available(external) ? openRecharge : undefined}
      >
        {action}
      </AttributedOutboundLink>
    </div>
  );
}
