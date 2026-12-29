import { useEffect, useState } from 'react';
import { activeGrants, activePeriod, billingCycle, type MembershipData } from '@shared/tv-membership';
import { apiFetch } from '@/api/transport';
import { useAppStore } from '@/store/useAppStore';
import { tvMembership } from '@/i18n/tvMembership';

export function useMembership(enabled = true) {
  const account = useAppStore(s => s.accountStatus);
  const locale = useAppStore(s => s.locale);
  const standalone = useAppStore(s => s.standalone && s.runtimeConfig.featureFlags.pricingPageEnabled);
  const scope = account?.signedIn ? account.accountScope : undefined;
  const workspace = account?.signedIn ? account.workspaceId : undefined;
  const key = enabled && standalone && account && !account.workspaceConfirmationRequired && !account.billingWorkspaceUnresolved &&
    (!account.signedIn || (scope && workspace)) ? JSON.stringify([scope, workspace, locale]) : undefined;
  const [state, setState] = useState<{ key: string; data?: MembershipData; error?: 'workspace' | 'unavailable' }>();
  const [now, tick] = useState(Date.now);
  const [revision, refresh] = useState(0);
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const load = async () => {
      const response = await apiFetch('/billing/membership?locale=' + encodeURIComponent(locale), {
        signal: controller.signal, cache: 'no-store', headers: scope ? { 'X-OpenTV-Account-Scope': scope } : {},
      });
      if (response.status === 409) {
        if (!controller.signal.aborted) setState({ key, error: 'workspace' });
        return;
      }
      if (!response.ok) throw new Error('Membership unavailable');
      const data: MembershipData = await response.json();
      if (data.config && data.workspaceId !== workspace) {
        if (!controller.signal.aborted) setState({ key, error: 'workspace' });
        return;
      }
      if (!controller.signal.aborted) {
        tick(Date.now());
        setState({ key, data: data.config ? data : undefined });
      }
    };
    void load().catch(() => {
      if (!controller.signal.aborted) setState({ key, error: 'unavailable' });
    });
    const update = () => refresh(n => n + 1);
    const timer = window.setInterval(update, 60000);
    window.addEventListener('focus', update);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener('focus', update);
    };
  }, [key, workspace, scope, locale, revision]);
  const result = key && state?.key === key ? state : undefined;
  const data = result?.data;
  const reload = async () => {
    if (result?.error === 'workspace') {
      await useAppStore.getState().refreshAccount(true, { skipModels: true });
    }
    refresh(n => n + 1);
  };
  useEffect(() => {
    if (!data) return;
    const timer = window.setInterval(() => tick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [data]);
  const event = data?.config?.campaign;
  const campaign = event && activePeriod(event, now) ? event : undefined;
  const grants = activeGrants(data?.grants ?? [], now);
  const date = (time: string) => new Date(time).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
  const text = tvMembership[locale];
  // The TV merchandising resource is optional. Subscription status belongs to the active workspace.
  const billing = result?.error !== 'workspace' && key && scope && workspace && !account?.billingSyncWarning && account?.billing?.source === 'workspace_snapshot'
    ? account.billing : undefined;
  const current = data?.current ?? (billing?.planTier ? {
    tier: billing.planTier, interval: billingCycle(billing.billingInterval), status: billing.planStatus,
    periodEnd: billing.planPeriodEnd, availableUsd: billing.subscriptionCreditsUsd,
  } : undefined);
  const resolving = standalone && (!account || Boolean(key && !result));
  return { resolving, scopeKey: key, signedIn: !!account?.signedIn, data, current, campaign, grants, now, date, text, workspaceName: account?.activeWorkspace?.workspaceName,
    error: Boolean(result?.error), reload };
}
