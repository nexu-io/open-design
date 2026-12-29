import { useEffect, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { useI18n } from '../i18n/I18n';
import { consumePendingAttribution, resolveSettingsAttribution, type EntryAttribution } from './entitlementAttribution';
import { gatewayRequest } from './gatewayClient';
import { buildCloudSubscriptionUrl, getHostedSubscriptionAccount, type HostedSubscriptionAccount } from './accountOffer';
import { getCachedCloudDisklessMode, resolvePendingCloudDisklessMode } from '../utils/cloudRuntime';
import type { V2Area } from '../../../tracking/v2/enums.ts';
import { isDesktopApp, openExternalUrl } from '../utils/platformHost';
import { RiExternalLinkLine, RiSparklingLine } from 'open-design-ui/icons';

// The local service opens the subscription page in the system browser, where sign-in happened, with a fresh entry
// and a one-time account intent. When no browser could be launched, Studio tries the returned link itself; the
// request has used up the click by then, so a blocked popup leaves a link that opens it on the next click.
export type SubscriptionAction = 'manage_subscription' | 'view_plans';
export type SubscriptionClickOptions = { v2Area?: V2Area; billing?: 'plan' | 'recharge' };
export function useSubscriptionOpener(onClick: (action: SubscriptionAction, attribution: EntryAttribution, cardAttributed: boolean, clickOptions?: SubscriptionClickOptions) => void, onError: (message: string) => void, onReturn: (attribution: EntryAttribution) => void, options?: { trackCardClicks?: boolean; account?: HostedSubscriptionAccount | null }) {
  const { t } = useI18n(), [subscriptionUrl, setSubscriptionUrl] = useState<string>();
  const pendingCheckout = useRef<EntryAttribution | undefined>(undefined);
  const fallback = useRef<EntryAttribution | undefined>(undefined);
  const accountRef = useRef<HostedSubscriptionAccount | null | undefined>(options?.account);
  accountRef.current = options?.account;
  function markCheckoutReturn(checkout: EntryAttribution) {
    pendingCheckout.current = checkout;
    return () => { if (pendingCheckout.current === checkout) pendingCheckout.current = undefined; };
  }
  useEffect(() => {
    const refreshOnReturn = () => {
      if (!pendingCheckout.current || document.visibilityState !== 'visible') return;
      const checkout = pendingCheckout.current;
      pendingCheckout.current = undefined;
      onReturn(checkout);
    };
    window.addEventListener('focus', refreshOnReturn);
    document.addEventListener('visibilitychange', refreshOnReturn);
    return () => {
      window.removeEventListener('focus', refreshOnReturn);
      document.removeEventListener('visibilitychange', refreshOnReturn);
    };
  }, [onReturn]);

  async function openSubscription(element: SubscriptionAction, cardAttribution?: EntryAttribution, fallbackEntryId?: string, clickOptions?: SubscriptionClickOptions) {
    const attribution = resolveSettingsAttribution(cardAttribution ?? consumePendingAttribution('subscription', 'settings_subscription', fallbackEntryId));
    if (!cardAttribution || options?.trackCardClicks) onClick(element, attribution, Boolean(cardAttribution), clickOptions);
    fallback.current = attribution;
    setSubscriptionUrl(undefined);
    const cancelCheckoutReturn = markCheckoutReturn(attribution);
    const openHostedUrl = async () => {
      const resolvedAccount = accountRef.current ?? getHostedSubscriptionAccount();
      const billing = clickOptions?.billing;
      const isUpgradeToPlus = element === 'view_plans' && billing !== 'recharge';
      const billingCycle = isUpgradeToPlus
        ? (resolvedAccount?.billingInterval === 'month' ? 'monthly' : 'yearly')
        : undefined;
      const url = buildCloudSubscriptionUrl(
        attribution,
        resolvedAccount,
        {
          requireAuth: true,
          loginForGuest: true,
          ...(billing ? { billing } : {}),
          ...(isUpgradeToPlus ? { recommendedPlan: 'plus', billingCycle } : {}),
        },
      );
      if (isDesktopApp()) {
        await openExternalUrl(url);
        return;
      }
      const page = window.open(url, '_blank');
      if (page) page.opener = null;
      else { cancelCheckoutReturn(); setSubscriptionUrl(url); }
    };
    try {
      // Open synchronously inside the click gesture when cloud mode is already known so browsers do not block the tab.
      if (getCachedCloudDisklessMode()) {
        await openHostedUrl();
        return;
      }
      if (await resolvePendingCloudDisklessMode()) {
        await openHostedUrl();
        return;
      }
      const payload = clickOptions?.billing ? { ...attribution, billing: clickOptions.billing } : attribution;
      const { url, opened } = await gatewayRequest<{ url: string; opened: boolean }>('settings/account/subscription', 'POST', payload);
      if (opened) return;
      const page = window.open(url, '_blank');
      if (page) page.opener = null;
      else { cancelCheckoutReturn(); setSubscriptionUrl(url); }
    } catch {
      cancelCheckoutReturn();
      onError(t("Couldn't open your browser. Try again."));
    }
  }
  const button = (element: 'manage_subscription' | 'view_plans', primary = false, fallbackEntryId?: string, clickOptions?: SubscriptionClickOptions) => <Button size="sm" variant="ghost" className="om-button h-auto" data-primary={primary || undefined} onClick={() => void openSubscription(element, undefined, fallbackEntryId, clickOptions)}>
    {element === 'view_plans' && <RiSparklingLine size={16} />}{t(element === 'view_plans' ? 'Upgrade to Plus' : 'Manage subscription')}<RiExternalLinkLine size={15} /></Button>;
  const link = subscriptionUrl && <a className="om-button" data-primary href={subscriptionUrl} target="_blank" rel="noreferrer" onClick={() => { if (fallback.current) markCheckoutReturn(fallback.current); setSubscriptionUrl(undefined); }}>{t('Continue in browser')}<RiExternalLinkLine size={15} /></a>;
  return { button, link, openSubscription };
}
