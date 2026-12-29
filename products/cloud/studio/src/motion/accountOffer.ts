import type { AccountSummary } from '../../../shared/provider-directory';
import { appendStudioReturnPage } from './billingReturn';
import { appendLandingAttribution, appendPricingAttribution } from '../../../tracking/browser-attribution';
import { attributedEntryId, buildPlacementId, currentProductId } from '../../../shared/product-identity';
import { toPlacementContext } from '../../../shared/template-attribution';
import { isDesktopApp } from '../utils/platformHost';
import { appendV2CheckoutParams } from './trackingV2';
import type { EntryAttribution } from './entitlementAttribution';
import { buildLoginUrl } from './accountLogin';
import { isOdSilentSignInOptedOut } from './odSilentSignIn';

/** What the account page promises about multimodal generation, and the optional campaign shown beside it. */
export const MULTIMODAL_CAPABILITIES = [
  { icon: 'image-line', label: 'Images' },
  { icon: 'film-line', label: 'Video' },
  { icon: 'voiceprint-line', label: 'Voiceover' },
  { icon: 'music-2-line', label: 'Music' },
] as const;

export type AccountOffer = { title: string; detail?: string; startsAt: string; endsAt?: string };

/**
 * The note beside the sign-in and upgrade guides: the lowest price that includes multimodal generation. Plus is the
 * lowest plan with image, video and audio models (Free and Go have none), and its standing annual price is $168 a
 * year, $14 a month billed yearly (open-design.ai/pricing, read 2026-11-21; Pro $840, Max $1,680 a year). No price is delivered to
 * Studio by Prism or AMR, so update this copy in settings-ui.json for every locale when that price changes. A
 * time-limited campaign sets `endsAt`.
 */
export const ACCOUNT_OFFER: AccountOffer | null = {
  title: 'Multimodal from $14/mo',
  startsAt: '2026-11-19T00:00:00Z',
};

export const DEFAULT_CONSOLE_URL = 'https://open-design.ai/cloud';

function subscriptionHandoff(baseOrigin: string): URL {
  const handoff = new URL('/auth/upgrade-handoff', baseOrigin);
  appendStudioReturnPage(handoff.searchParams);
  return handoff;
}

export function buildSubscriptionUrl(
  consoleUrl?: string | null,
  entrySource = 'openmotion_manage_subscription',
  options?: {
    useUpgradeHandoff?: boolean;
    targetPath?: string;
    requireAuth?: boolean;
    expectedAppUserId?: string | null;
    expectedExternalWorkspaceId?: string | null;
    persistAuthContext?: boolean;
  },
): string {
  const entryId = crypto.randomUUID();
  const params = new URLSearchParams({
    billing: 'plan',
    od_origin: 'openmotion',
    od_entry_source: entrySource,
    od_entry_id: entryId,
    od_entry_at: new Date().toISOString(),
  });
  appendLandingAttribution(params);
  appendV2CheckoutParams(params, {
    hookId: entrySource,
    entryId,
    persistAuthContext: options?.persistAuthContext,
  });
  if (options?.useUpgradeHandoff) {
    const baseOrigin =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : DEFAULT_CONSOLE_URL;
    const handoff = subscriptionHandoff(baseOrigin);
    if (options.targetPath) {
      handoff.searchParams.set('targetPath', options.targetPath);
    }
    if (options.requireAuth) {
      handoff.searchParams.set('requireAuth', '1');
      if (options.expectedAppUserId) {
        handoff.searchParams.set('expectedAppUserId', options.expectedAppUserId);
      }
      if (options.expectedExternalWorkspaceId) {
        handoff.searchParams.set('expectedExternalWorkspaceId', options.expectedExternalWorkspaceId);
      }
    }
    for (const [key, value] of params.entries()) {
      handoff.searchParams.set(key, value);
    }
    return handoff.href;
  }
  const url = new URL((consoleUrl || DEFAULT_CONSOLE_URL).replace(/\/+$/, '') + '/dashboard');
  url.search = params.toString();
  return url.href;
}

export interface HostedSubscriptionAccount {
  state?: 'signed-in' | 'signed-out' | 'authorizing' | 'reauth-required' | 'unavailable';
  authMode?: 'oidc' | 'dev';
  appUserId?: string | null;
  consoleUrl?: string | null;
  billingInterval?: 'month' | 'year';
  activeWorkspace?: {
    id?: string;
    name?: string;
    role?: 'owner' | 'admin' | 'editor' | 'viewer';
    workspaceType?: string | null;
    externalWorkspaceId?: string | null;
  } | null;
  workspaces?: Array<{
    id?: string;
    name?: string;
    role?: 'owner' | 'admin' | 'editor' | 'viewer';
    workspaceType?: string | null;
    externalWorkspaceId?: string | null;
  }>;
}

// The published snapshot also carries the billing fields used to decide whether an offer is safe to show.
export type HostedAccountSummary = HostedSubscriptionAccount & Pick<AccountSummary, 'state' | 'plan' | 'billingUnavailable' | 'balance' | 'quota'>;

let hostedSubscriptionAccount: HostedAccountSummary | null = null;

export function setHostedSubscriptionAccount(account: HostedAccountSummary | null): void {
  hostedSubscriptionAccount = account;
}

export function getHostedSubscriptionAccount(): HostedAccountSummary | null {
  return hostedSubscriptionAccount;
}

/** Model-catalog upgrade links share the hosted billing handoff, rather than opening an unbound console tab. */
export function buildModelSubscriptionUrl(consoleUrl: string | undefined, cloudWeb: boolean, persistAuthContext = false): string {
  const account = getHostedSubscriptionAccount();
  const handoff = cloudWeb && !isDesktopApp() && account?.authMode !== 'dev';
  return buildSubscriptionUrl(consoleUrl, 'openmotion_manage_subscription', {
    useUpgradeHandoff: handoff,
    requireAuth: handoff,
    targetPath: '/dashboard',
    expectedAppUserId: account?.state === 'signed-in' ? account.appUserId : undefined,
    expectedExternalWorkspaceId: account?.state === 'signed-in' ? account.activeWorkspace?.externalWorkspaceId : undefined,
    persistAuthContext,
  });
}

/**
 * Builds the hosted Web/Desktop subscription management URL for cloud mode without
 * calling the local-only `settings/account/subscription` desktop gateway endpoint.
 * Browser OIDC sessions route through same-origin `/auth/upgrade-handoff` so AMR
 * binds the target OpenDesign Console session to the signed-in account.
 *
 * `requireAuth` marks a link that must end in the visitor's own console session: the handoff then signs a guest in
 * before it lands the plans page, so one click works whether the browser already holds a session or not.
 */
export function buildCloudSubscriptionUrl(
  attribution: Pick<
    EntryAttribution,
    'hookId' | 'entryId' | 'studioId' | 'modality' | 'gameId' | 'templateId' | 'hubId' | 'skillId' | 'subGate' | 'placementId' | 'campaignId'
  >,
  account: HostedSubscriptionAccount | null = hostedSubscriptionAccount,
  options?: {
    requireAuth?: boolean;
    loginForGuest?: boolean;
    persistAuthContext?: boolean;
    billing?: 'plan' | 'recharge';
    campaign?: boolean;
    recommendedPlan?: 'plus' | 'pro' | 'max' | 'ultra';
    billingCycle?: 'monthly' | 'yearly';
    placementId?: string;
    plan?: 'plus' | 'pro' | 'max';
    interval?: 'month' | 'year';
    rechargeAmount?: number;
    placementOverride?: string;
    mcpClient?: string;
  },
): string {
  const rawCustomPlacement = options?.placementOverride?.trim() || options?.placementId?.trim() || attribution.placementId?.trim();
  const placementId =
    rawCustomPlacement && /^[A-Za-z0-9_-]{1,128}$/.test(rawCustomPlacement)
      ? rawCustomPlacement
      : buildPlacementId(
          'gui',
          'studio',
          attribution.studioId ?? 'settings',
          attribution.modality ?? 'all',
          toPlacementContext({
            gameId: attribution.gameId,
            templateId: attribution.templateId,
            hubId: attribution.hubId,
            skillId: attribution.skillId,
            subGate: attribution.subGate,
          }),
        );
  const params = new URLSearchParams({
    billing: options?.billing ?? 'plan',
    ...(options?.billing === 'plan' && options.plan
      ? { plan: options.plan, interval: options.interval ?? 'month' }
      : {}),
    ...(options?.billing === 'recharge' && options.rechargeAmount
      ? { rechargeAmount: String(options.rechargeAmount) }
      : {}),
    od_origin: currentProductId(),
    od_entry_source: attribution.hookId,
    od_entry_id: attributedEntryId(attribution.entryId),
    od_entry_at: new Date().toISOString(),
    od_placement_id: placementId,
    ...(options?.recommendedPlan ? { plan: options.recommendedPlan, plan_id: options.recommendedPlan } : {}),
    ...(options?.billingCycle ? { interval: options.billingCycle, billing_interval: options.billingCycle, billing_cycle: options.billingCycle } : {}),
    ...(attribution.campaignId ? { od_campaign_id: attribution.campaignId } : {}),
    ...(options?.mcpClient ? { od_mcp_client: options.mcpClient } : {}),
    ...(attribution.gameId ? { game_id: attribution.gameId } : {}),
    ...(attribution.templateId ? { template_id: attribution.templateId } : {}),
    ...(attribution.hubId ? { hub_id: attribution.hubId } : {}),
  });
  appendPricingAttribution(params, options?.campaign);
  appendV2CheckoutParams(params, {
    hookId: attribution.hookId,
    entryId: attribution.entryId,
    studio: attribution.studioId,
    workType: attribution.gameId ? 'game' : attribution.templateId || attribution.modality === 'video' ? 'motion' : attribution.studioId === 'game' ? 'game' : undefined,
    persistAuthContext: options?.persistAuthContext ?? true,
  });
  const resolvedAccount = account ?? hostedSubscriptionAccount;
  const useUpgradeHandoff = !isDesktopApp() && resolvedAccount?.authMode !== 'dev';
  if (useUpgradeHandoff) {
    const baseOrigin =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : DEFAULT_CONSOLE_URL;
    const handoff = subscriptionHandoff(baseOrigin);
    handoff.searchParams.set('targetPath', '/dashboard');
    const freshSignIn = resolvedAccount?.state !== 'signed-in' && isOdSilentSignInOptedOut();
    if (options?.requireAuth || resolvedAccount?.state === 'signed-in' || freshSignIn) {
      handoff.searchParams.set('requireAuth', '1');
      if (resolvedAccount?.appUserId && !freshSignIn) {
        handoff.searchParams.set('expectedAppUserId', resolvedAccount.appUserId);
      }
      if (resolvedAccount?.state === 'signed-in' && resolvedAccount.activeWorkspace?.externalWorkspaceId) {
        handoff.searchParams.set('expectedExternalWorkspaceId', resolvedAccount.activeWorkspace.externalWorkspaceId);
      }
    }
    for (const [key, value] of params.entries()) {
      handoff.searchParams.set(key, value);
    }
    // Known guests must authenticate before a workspace-bound recharge/subscription handoff instead of hitting 401.
    // While account summary is still loading (`resolvedAccount === null`), route through `/auth/upgrade-handoff?requireAuth=1`
    // so an active browser session cookie binds directly without forcing an unnecessary `/auth/login` hop.
    if (freshSignIn || (resolvedAccount?.state === 'signed-out' && options?.loginForGuest)) {
      if (freshSignIn) handoff.searchParams.set('prompt', 'login');
      return new URL(buildLoginUrl(handoff.pathname + handoff.search, attribution), baseOrigin).href;
    }
    return handoff.href;
  }
  const consoleBase = (resolvedAccount?.consoleUrl || DEFAULT_CONSOLE_URL).replace(/\/+$/, '');
  const url = new URL(`${consoleBase}/dashboard`);
  if (options?.mcpClient && account?.activeWorkspace?.externalWorkspaceId) {
    params.set('workspaceId', account.activeWorkspace.externalWorkspaceId);
  }
  url.search = params.toString();
  return url.href;
}

export function activeAccountOffer(now = Date.now(), offer = ACCOUNT_OFFER) {
  if (!offer || now < Date.parse(offer.startsAt)) return null;
  return offer.endsAt === undefined || now <= Date.parse(offer.endsAt) ? offer : null;
}

export function buildAccountSettingsBillingUrl(
  billing: 'plan' | 'recharge',
  plan: string | undefined,
  account: HostedSubscriptionAccount | null | undefined,
  entryId: string,
): string {
  const hookId = billing === 'plan' ? 'settings_subscription' : 'balance_gate_topup';
  const liveAccount = account ?? getHostedSubscriptionAccount();
  const recommendPlus = billing === 'plan' && (plan === 'free' || plan === 'go');
  const billingCycle = recommendPlus ? (liveAccount?.billingInterval === 'month' ? 'monthly' : 'yearly') : undefined;
  return buildCloudSubscriptionUrl({ hookId, entryId, studioId: 'account' }, liveAccount, {
    requireAuth: true, loginForGuest: true, billing, ...(recommendPlus ? { recommendedPlan: 'plus', billingCycle } : {}),
  });
}
