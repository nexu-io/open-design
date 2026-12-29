import { campaignPricingHref, campaignPricingUrl, type CampaignEntrySource } from '../motion/campaignAttribution';
import type { CloudAccountSummary } from '../motion/cloudAccountTypes';
import type { EntitlementHookId } from '../../../tracking/events.ts';
import { isDesktopApp } from '../utils/platformHost';

export function pickerPricingHref({ locale, source, hookId, entryId, studioId, account, cloudWeb, persistAuthContext }: {
  locale: string;
  source: CampaignEntrySource;
  hookId?: EntitlementHookId;
  entryId: string;
  studioId: string;
  account: CloudAccountSummary | null;
  cloudWeb: boolean;
  persistAuthContext: boolean;
}) {
  const binding = account?.state === 'signed-in' ? {
    requireAuth: true,
    expectedAppUserId: account.appUserId,
    expectedExternalWorkspaceId: account.activeWorkspace?.externalWorkspaceId,
  } : undefined;
  const href = cloudWeb && !isDesktopApp() && account?.authMode !== 'dev'
    ? campaignPricingHref(locale, source, entryId, true, { ...binding, ...(hookId ? { hookId } : {}), studioId, persistAuthContext })
    : campaignPricingUrl(locale, source, entryId, { ...(hookId ? { hookId } : {}), studioId, modality: 'all', account, persistAuthContext });
  const url = new URL(href);
  url.searchParams.set('studio_id', studioId);
  return url.href;
}
