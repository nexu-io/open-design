import { openBalanceGate } from '../motion/monetization/monetizationGateBus';
import { trackV2ElementClicked } from '../motion/trackingV2';
import { useV2RouteContext } from '../router/V2RouteContext';
import { newCampaignEntryId } from '../motion/campaignAttribution';
import { openModelPickerPricing } from '../motion/ModelPickerMenu';

export function useCloudModelGate({
  studioId, onGuestPick, onOpenChange, onRefreshRuntimes, emptyModelGrant, locale, account, cloudWeb,
}: {
  studioId: 'super_agent' | 'game' | 'motion' | 'design' | 'odi' | 'tv';
  onGuestPick?: (entryId: string) => void;
  onOpenChange: (open: boolean) => void;
  onRefreshRuntimes?: () => void;
  emptyModelGrant?: boolean;
  locale: string;
  account: Parameters<typeof openModelPickerPricing>[0]['account'];
  cloudWeb: boolean;
}) {
  const route = useV2RouteContext({ page: 'chat', studio: studioId === 'tv' ? 'super_agent' : studioId });
  const trackGate = (entryId: string) => {
    trackV2ElementClicked({
      page: route.page, scene: route.scene, area: 'entitlement_gate',
      element: onGuestPick ? 'sign_in' : 'upgrade', hook_id: 'model_switcher_gate', entry_id: entryId,
    }, { studio: studioId });
  };
  const openGate = (plan?: 'go' | 'plus' | 'pro') => {
    const entryId = newCampaignEntryId();
    trackGate(entryId);
    onOpenChange(false);
    if (onGuestPick) return onGuestPick(entryId);
    if (emptyModelGrant) {
      return openBalanceGate({
        reason: 'plan_not_included', requiredPlan: plan, hookId: 'model_picker_upgrade',
        studioId, entryId, modality: 'all', onRecovered: onRefreshRuntimes,
      });
    }
    if (!plan) return;
    openModelPickerPricing({
      locale,
      entryId,
      studioId,
      modality: 'all',
      recommendedPlan: plan === 'pro' ? 'pro' : 'plus',
      account,
      cloudWeb,
    });
  };
  return { openGate, trackGate };
}
