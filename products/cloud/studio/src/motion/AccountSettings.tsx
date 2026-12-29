import { hasOneTapGuestEvidence, pauseAutomaticOneTap, probeBrowserSession, publishOneTapAccount } from './oneTapAccountCheck';
import { type ResolutionTier } from '../../../shared/image-resolution-cap';
import { normalizeAccountSummary, privateAccountIdentity } from './normalizeAccountSummary';
import { takeBillingAccountRefresh } from './billingReturn';
import { deferLogoutNavigation, motionLaneEnabled, redirectAfterLogout } from '../utils/motionLane';
import type { CloudAccountSummary, CloudSummaryApiResponse, CloudWorkspaceSummary, CloudSummaryEpochStamp, PendingCloudSummaryEntry } from './cloudAccountTypes';
import { formatPlanDisplayName, isUltraPlanTier } from './yearEndFlagships';
import { openExternalUrl } from '../utils/platformHost';
import { newTrackingId } from './reporting';
import { activeSignupGrant, defaultSignupGrantImageModel } from '../../../shared/signup-grant';
import {
  dispatchCloudSignOutAccountChanged, getCachedCloudDisklessMode, hasDocumentCloudAuthMeta, isCloudSignOutDispatch, isKnownCloudGuest, markInitialAccountHydrationEvent,
  resolvePendingCloudDisklessMode, setCloudAuthHint, subscribeStudioWindowEvent, useCloudDisklessMode, useIsKnownCloudGuest,
} from '../utils/cloudRuntime';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { finishLaneLogout, markOdSilentSignInResolved, pendingGameLogout, resetOdSilentSignInAfterSignIn, startOdSilentSignInIfEligible } from './odSilentSignIn';
import { suppressOneTapAfterConfirmedLogout } from './googleOneTap';
import { hadAuthenticatedSession, markAuthenticatedSession } from './authRecoveryStore';
import { cancelHostedPopup, hostedPopupPending } from '../utils/hostedPopup';
import { clearPrivateSwrCache, dispatchPrivateAccountChanged, getPrivateSwrIdentity, setPrivateSwrIdentity, subscribeRemoteAccountChange } from './swrCache';
import { resetMotionTrackingIdentity } from './trackingIdentity';
import type { V2Area, V2Page } from '../../../tracking/v2/enums.ts';
import { trackV2ElementClicked, trackV2ElementViewedWithEntryId } from './trackingV2';
import { startAccountLogin } from './accountLogin';
import { finishHostedSignoutNavigation, isSigningOut, releaseHostedSignout, requestStudioLogout, shareHostedSignout, useSigningOut } from './hostedSignout';
import { mergedSignoutEnabled, bindStudioSignoutOwner, noteOdSessionAccount, signOutMergedSiteAmrSessionBeforeNavigation, subscribeMergedSessionChanges, type MergedSessionSource, type MergedSessionState } from './odSessionChannel';
import { isDesktopApp } from '../utils/platformHost';
export { buildLoginUrl } from './accountLogin';
import { AccountSignoutButton } from './SignoutConfirmation';
import { Avatar } from 'open-design-ui/avatar';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import * as tracking from './pageTracking';
import type { StudioDestination } from './creativeStudios';
import { destinationTarget, reportCreativeClick } from './exploreTracking';
import { Tooltip } from "../components/ui/Tooltip";
import { Select } from '../components/ui/Select';
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react';
import type { AccountSummary } from '../../../shared/provider-directory';
import { RemixIcon } from '../icons/RemixIcons';
import { useI18n } from '../i18n/I18n';
import { useMountEffect } from '../hooks/useMountEffect';
import { useToast } from '../hooks/useToast';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { useSubscriptionOpener } from './useSubscriptionOpener';
import { gatewayRequest } from './gatewayClient';
import { GITHUB_REPOSITORY } from './githubRepository';
import { notifyProvidersChanged } from './useProviderDirectory';
import { createOfferVisit, reportOfferClick, useOfferImpression, type OfferVisit } from './offerTracking';
import { AccountOfferBadge } from './AccountOfferBadge';
import { activeAccountOffer, buildAccountSettingsBillingUrl, DEFAULT_CONSOLE_URL, MULTIMODAL_CAPABILITIES, setHostedSubscriptionAccount } from './accountOffer';
import { ModelAvatar, SettingsError, SettingsLoading } from './settingsPrimitives';
import { UserAvatar } from './UserAvatar';
import offerStyles from './GenerationOffer.module.css';
import { clearActiveTemplateAttribution, consumePendingAttribution, evaluateEntitlementRefresh, peekPendingAttribution, readAccountPlan, resolveSettingsAttribution, type EntryAttribution } from './entitlementAttribution';
import { McpAccountRecoveryBanner } from './McpAccountRecoveryBanner';
import { AccountTierUpgradeBar } from './monetization/AccountTierUpgradeBar';
import { setMotionSignedIn } from './trackingContext';
import { copyTextToClipboard } from '../utils/clipboard';
import { saveUpgradeIntent } from './upgradeIntent';
import { formatBalance } from './balanceFormat';
import { resolveWorkspaceBillingNotice } from './monetization/monetizationGateBus';
import { RiArrowLeftLine, RiArrowRightLine, RiArrowRightUpLine, RiCheckLine, RiCloseLine, RiExternalLinkLine, RiFileCopyLine, RiInformationLine, RiLoader4Line, RiLockLine, RiLoginBoxLine, RiRefreshLine, RiSparklingFill, RiUser3Line } from "open-design-ui/icons";

type GuideArea = 'account' | 'provider_detail' | StudioDestination;
type ShowToast = ReturnType<typeof useToast>['showToast'];
export interface PersonalAccessTokenRecord {
  id: string;
  name: string;
  tokenPrefix: string;
  scopes: string[];
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

const DEFAULT_PAT_SCOPES = [
  'projects:read',
  'projects:write',
  'assets:read',
  'assets:write',
  'exports:write',
  'media:generate',
  'mcp:tools',
] as const;

function formatTokenDate(value: string | null): string {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toISOString().slice(0, 10);
}

export type { CloudAccountSummary, CloudWorkspaceSummary } from './cloudAccountTypes';

export type { ResolutionTier };

export function parseResolutionTier(value: unknown): ResolutionTier | undefined {
  if (typeof value !== 'string') return undefined;
  const upper = value.trim().toUpperCase();
  if (upper === '1K' || upper === '2K' || upper === '4K') return upper;
  return undefined;
}

export function isInsufficientBalanceError(error: string | null | undefined): boolean {
  if (!error) return false;
  // Never show top-up CTA for rate limits, concurrency limits, timeouts, or 503/5xx outages.
  if (/\b(429|503|502|504)\b|rate[\s_-]?limit|too many requests|concurrent|service unavailable|timed?\s?out/i.test(error)) {
    return false;
  }
  return /\b402\b|insufficient[\s_-]?(balance|credit|credits|funds|quota)|balance is too low|low[\s_-]?balance|out of credits|not enough credits|余额不足|额度不足/i.test(error);
}


export function upgradePlan(account: AccountSummary | null | undefined): 'free' | 'go' | undefined {
  const plan = account?.state === 'signed-in' && !account.billingUnavailable ? account.plan?.trim().toLowerCase() : undefined;
  return plan === 'free' || plan === 'go' ? plan : undefined;
}

function GuideCapabilities() {
  const { t } = useI18n();
  return <ul className="om-account-capabilities" aria-label={t('Multimodal')}>{MULTIMODAL_CAPABILITIES.map(item => <li key={item.label}><RemixIcon name={item.icon} size={16} />{t(item.label)}</li>)}</ul>;
}

function GuideOffer({ callout = false }: { callout?: boolean }) {
  const { t } = useI18n(), offer = activeAccountOffer();
  return offer && <AccountOfferBadge appearance={callout ? 'callout' : 'inline'} label={t(offer.title)} detail={offer.detail && t(offer.detail)} />;
}

/** Sign-in benefits shown in the OpenDesign provider settings. */
export function SignInGuide({ action, entryId, viewKey, onEntryIdResolved, v2Page = 'account' }: { action: ReactNode; entryId?: string; viewKey?: string; onEntryIdResolved?: (resolved: string) => void; v2Page?: V2Page }) {
  const { t } = useI18n();
  const fallbackEntryIdRef = useRef<string | undefined>(undefined);
  const resolvedEntryId = entryId ?? (fallbackEntryIdRef.current ??= tracking.newTrackingId());
  useEffect(() => {
    const result = trackV2ElementViewedWithEntryId(
      { page: v2Page, area: 'entitlement_gate', element: 'gate', hook_id: 'settings_signin', entry_id: resolvedEntryId },
      viewKey ? { viewKey } : undefined,
    );
    if (result.status === 'duplicate' && result.entryId && result.entryId !== resolvedEntryId) {
      onEntryIdResolved?.(result.entryId);
    }
    tracking.reportEntitlementGateView('settings', 'settings_signin');
  }, [resolvedEntryId, viewKey, onEntryIdResolved, v2Page]);
  return <section className="om-card om-plan-guide" data-guide="sign-in">
    <div className="om-plan-guide-head"><h2 className="om-title">{t('Sign in to start multimodal generation')}</h2><span className="om-badge">{t('Plus and above')}</span></div>
    <p className="om-muted" data-quiet>{t('Sign in, then upgrade to Plus to generate 3D assets, game art, SFX, voiceovers, and video right in OpenGame. No API keys to set up.')}</p>
    <GuideCapabilities />
    <div className="om-settings-actions">{action}<GuideOffer callout /></div>
  </section>;
}

type UpgradeGuideProps = { plan: 'free' | 'go'; subscription: ReturnType<typeof useSubscriptionOpener>; v2Page?: V2Page };

const subscriptionImageModels = [
  { id: 'nano-banana-3', name: 'Nano Banana 3' },
  { id: 'magi-2', name: 'Magi-2' },
  { id: 'seedream-5.5', name: 'Seedream 5.5' },
  { id: 'seedream-5.0', name: 'Seedream 5.0' },
] as const;

function SubscriptionGuide({ kind, visit, children }: { kind: 'sign-in' | 'upgrade'; visit: OfferVisit; children: ReactNode }) {
  const { t } = useI18n();
  const headingId = useId();
  const signedOut = kind === 'sign-in';
  const offerKind = signedOut ? 'sign_in' : 'upgrade';
  const card = useOfferImpression(visit, offerKind);
  const title = signedOut ? t('Sign in for {offer} on 10 flagships') : t('{offer} on 10 flagships');
  const [before, after] = title.split('{offer}');
  return <section ref={card} data-generation-offer={offerKind} className={offerStyles.subscriptionCard} data-guide={kind} aria-labelledby={headingId}>
    <div className={offerStyles.subscriptionHeading}>
      <h2 id={headingId}>{before}<span className={offerStyles.unlimitedText}>{t('up to 365 days unlimited')}</span>{after}</h2>
      <span className={offerStyles.dealTag}>
        {t('Year-End · Up to 60% Off')}
      </span>
    </div>
    <div className={offerStyles.benefits}>
      <p className={offerStyles.modelSummary}>
        {subscriptionImageModels.map(({ id, name }, index) => (
          <span className={offerStyles.modelItem} key={id}>
            <ModelAvatar modelId={id} name={name} />{name}
            {index < subscriptionImageModels.length - 1 && <span className={offerStyles.modelSeparator} aria-hidden="true">｜</span>}
          </span>
        ))}
      </p>
      {kind === 'upgrade' && <ul className={offerStyles.dealTags} aria-label={t('Subscription offers')}>
        <li className={offerStyles.dealTag}>{t('Go from')} <strong>{t('$7/mo')}</strong></li>
        <li className={offerStyles.dealTag}>{t('Pro / Max / Ultra')} <strong>{t('up to 60% off')}</strong></li>
      </ul>}
    </div>
    <div className={`om-settings-actions ${offerStyles.upgradeAction}`}>
      {children}
    </div>
  </section>;
}

/** Free / Go guide shared by the account page and the OpenDesign provider: what upgrading to Plus unlocks. */
export function UpgradeGuide({ plan, subscription, v2Page = 'account' }: UpgradeGuideProps) {
  const { t } = useI18n();
  const pendingEntryId = peekPendingAttribution('subscription')?.entryId;
  const [resolvedEntryId, setResolvedEntryId] = useState<string>(() => pendingEntryId ?? tracking.newTrackingId());
  const v1GateReportedRef = useRef(false);
  useEffect(() => {
    const result = trackV2ElementViewedWithEntryId(
      { page: v2Page, area: 'entitlement_gate', element: 'gate', hook_id: 'workspace_upgrade', entry_id: resolvedEntryId },
      pendingEntryId ? { viewKey: pendingEntryId } : undefined,
    );
    if (!pendingEntryId && result.status === 'duplicate' && result.entryId && result.entryId !== resolvedEntryId) {
      setResolvedEntryId(result.entryId);
    }
    if (!v1GateReportedRef.current) {
      v1GateReportedRef.current = true;
      tracking.reportEntitlementGateView('settings', 'settings_subscription');
    }
  }, [resolvedEntryId, pendingEntryId, v2Page]);
  return <section className="om-card om-plan-guide" data-guide="upgrade">
    <div className="om-plan-guide-head"><h2 className="om-title om-plan-name">{plan === 'free' ? t('Free plan') : 'Go'}</h2><span className="om-badge">{t('Current plan')}</span></div>
    <p className="om-muted">{t('Upgrade to Plus to generate 3D assets, game art, SFX, music, and video. Pro and Max include them too.')}</p>
    <GuideCapabilities />
    <GuideOffer />
    <div className="om-settings-actions">{subscription.button('view_plans', true, resolvedEntryId, { v2Area: 'entitlement_gate' })}{subscription.button('manage_subscription', false, resolvedEntryId, { v2Area: 'entitlement_gate' })}{subscription.link}</div>
  </section>;
}

const DEFAULT_CLOUD_GUEST_ACCOUNT: CloudAccountSummary = Object.freeze({
  state: 'signed-out',
  consoleUrl: DEFAULT_CONSOLE_URL,
  authMode: 'oidc',
});

let hostedAccountSummary: CloudAccountSummary | null = null;
let hostedAccountChange = 0;
function advanceHostedAccount(login = false) { releaseHostedSignout(login); return ++hostedAccountChange; }
let pendingMergedSessionSignOut: { source: MergedSessionSource | null; consumed: boolean } | null = null;
type HostedAccountListener = (outcome?: 'applied' | 'failed') => void;
const hostedAccountListeners = new Set<HostedAccountListener>();
function publishHostedAccount(value: CloudAccountSummary | null, guest?: boolean, refreshed = true) {
  if (value !== null) pendingMergedSessionSignOut = null;
  if (value !== null) bindStudioSignoutOwner(value.state === 'signed-in' ? value.appUserId : null);
  if (value?.state === 'signed-in') {
    markOdSilentSignInResolved();
    if (!motionLaneEnabled()) resetOdSilentSignInAfterSignIn();
    noteOdSessionAccount(value.userId);
  }
  hostedAccountSummary = value;
  publishOneTapAccount(value?.state !== 'signed-out' || guest === undefined ? 'unknown' : guest ? 'guest' : 'invalid');
  setHostedSubscriptionAccount(value);
  for (const listener of hostedAccountListeners) listener(value && refreshed ? 'applied' : undefined);
}
function subscribeHostedAccount(listener: HostedAccountListener) {
  hostedAccountListeners.add(listener);
  return () => {
    hostedAccountListeners.delete(listener);
    if (hostedAccountListeners.size === 0) {
      invalidateCloudAccountSummary();
      invalidateCloudBillingSummary();
    }
  };
}
const CLOUD_ACCOUNT_SUMMARY_FRESH_MS = 5_000;
const CLOUD_BILLING_SUMMARY_FRESH_MS = 10_000;
let pendingCloudAccountSummary: PendingCloudSummaryEntry | null = null;
let pendingCloudBillingSummary: PendingCloudSummaryEntry | null = null;
let recentCloudAccountSummary: { value: CloudSummaryApiResponse; at: number } | null = null;
let recentCloudBillingSummary: { value: CloudSummaryApiResponse; at: number } | null = null;
// An identity change discovered by a successful summary read is announced to
// other account-scoped consumers, but the shared account store is already fresh.
const verifiedSummaryEvents = new WeakSet<Event>();
// Deduplicate cache invalidation per external `motion:account-changed` event so
// multiple mounted `useAccountSummary()` subscribers coalesce onto one refetch.
const invalidatedAccountEvents = new WeakSet<Event>();
// Deduplicate post-silent-sign-in invalidation per `startOdSilentSignInIfEligible()`
// promise so multiple cold-mounted hooks coalesce onto one fresh summary fetch.
const invalidatedSilentSignInPromises = new WeakSet<Promise<boolean>>();
let cloudAccountEpoch = 0;
let cloudBillingEpoch = 0;
function invalidateCloudAccountSummary(): void {
  pendingCloudAccountSummary = null;
  recentCloudAccountSummary = null;
  cloudAccountEpoch++;
}
function invalidateCloudBillingSummary(): void {
  pendingCloudBillingSummary = null;
  recentCloudBillingSummary = null;
  cloudBillingEpoch++;
}
function recordFreshCloudSummary(raw: CloudSummaryApiResponse, billing: boolean): void {
  if (raw.authenticated !== true) return;
  const at = Date.now();
  recentCloudAccountSummary = { value: raw, at };
  if (billing) {
    recentCloudBillingSummary = { value: raw, at };
  }
}
function readFreshCloudSummary(billing: boolean): { value: CloudSummaryApiResponse; isBilling: boolean } | null {
  const now = Date.now();
  const billingFresh = recentCloudBillingSummary && now - recentCloudBillingSummary.at < CLOUD_BILLING_SUMMARY_FRESH_MS
    ? recentCloudBillingSummary
    : null;
  if (billing) {
    return billingFresh ? { value: billingFresh.value, isBilling: true } : null;
  }
  const accountFresh = recentCloudAccountSummary && now - recentCloudAccountSummary.at < CLOUD_ACCOUNT_SUMMARY_FRESH_MS
    ? recentCloudAccountSummary
    : null;
  if (billingFresh && (!accountFresh || billingFresh.at >= accountFresh.at)) {
    return { value: billingFresh.value, isBilling: true };
  }
  if (accountFresh) {
    return { value: accountFresh.value, isBilling: false };
  }
  return null;
}
export function resetAccountSummaryCacheForTest() {
  invalidateCloudAccountSummary();
  invalidateCloudBillingSummary();
  pendingMergedSessionSignOut = null;
  setCloudAuthHint(null);
  publishHostedAccount(null);
  publishOneTapAccount('document');
}
let pendingAccountSummary: Promise<AccountSummary> | null = null;
let lastSignedInIdentity: string | null = null;

function syncAccountAttributionBoundary(value: AccountSummary) {
  const next = value.state === 'signed-in'
    ? (value.user?.email?.trim().toLowerCase() || value.user?.name?.trim() || '__signed_in__')
    : null;
  if (lastSignedInIdentity !== null && next !== lastSignedInIdentity) {
    clearActiveTemplateAttribution();
  }
  lastSignedInIdentity = next;
}

function fetchCloudAccountSummary(
  options?: { billing?: boolean; coalesce?: boolean },
  stamp?: CloudSummaryEpochStamp,
): Promise<CloudSummaryApiResponse> {
  const applyStamp = (accountEpoch: number, billingEpoch: number, isBilling: boolean) => {
    if (!stamp) return;
    stamp.accountEpoch = accountEpoch;
    stamp.billingEpoch = billingEpoch;
    stamp.isBilling = isBilling;
  };
  if (options?.billing) {
    if (!options.coalesce) invalidateCloudBillingSummary();
    const fresh = options.coalesce && readFreshCloudSummary(true);
    if (fresh) {
      applyStamp(cloudAccountEpoch, cloudBillingEpoch, true);
      return Promise.resolve(fresh.value);
    }
    // Background chrome refreshes (mount, focus, visibilitychange, lazy routes) can overlap
    // or fire back-to-back. Coalesce in-flight and short-window settled reads; explicit reads bypass.
    if (!pendingCloudBillingSummary) {
      invalidateCloudAccountSummary();
      const change = hostedAccountChange;
      const accountEpoch = cloudAccountEpoch;
      const billingEpoch = cloudBillingEpoch;
      let entry!: PendingCloudSummaryEntry;
      const promise = gatewayRequest<CloudSummaryApiResponse>('account/summary?refresh=true')
        .then(raw => {
          if (change === hostedAccountChange && billingEpoch === cloudBillingEpoch && raw.authenticated === true) {
            const at = Date.now();
            recentCloudBillingSummary = { value: raw, at };
            if (accountEpoch === cloudAccountEpoch) recentCloudAccountSummary = { value: raw, at };
          }
          return raw;
        })
        .finally(() => {
          if (pendingCloudBillingSummary === entry) pendingCloudBillingSummary = null;
        });
      entry = { promise, accountEpoch, billingEpoch };
      pendingCloudBillingSummary = entry;
    }
    applyStamp(pendingCloudBillingSummary.accountEpoch, pendingCloudBillingSummary.billingEpoch, true);
    return pendingCloudBillingSummary.promise;
  }
  if (!options?.coalesce) {
    invalidateCloudAccountSummary();
    invalidateCloudBillingSummary();
    const change = hostedAccountChange;
    const accountEpoch = cloudAccountEpoch;
    const billingEpoch = cloudBillingEpoch;
    let entry!: PendingCloudSummaryEntry;
    const promise = gatewayRequest<CloudSummaryApiResponse>('account/summary')
      .then(raw => {
        if (change === hostedAccountChange && accountEpoch === cloudAccountEpoch && raw.authenticated === true) {
          recentCloudAccountSummary = { value: raw, at: Date.now() };
        }
        return raw;
      })
      .finally(() => {
        if (pendingCloudAccountSummary === entry) pendingCloudAccountSummary = null;
      });
    entry = { promise, accountEpoch, billingEpoch };
    pendingCloudAccountSummary = entry;
    applyStamp(accountEpoch, billingEpoch, false);
    return promise;
  }
  const fresh = readFreshCloudSummary(false);
  if (fresh) {
    applyStamp(cloudAccountEpoch, cloudBillingEpoch, fresh.isBilling);
    return Promise.resolve(fresh.value);
  }
  // A fresh billing read also contains the account identity and workspace.
  // Never issue a second read merely because another automatic consumer needs it.
  if (pendingCloudBillingSummary) {
    applyStamp(pendingCloudBillingSummary.accountEpoch, pendingCloudBillingSummary.billingEpoch, true);
    return pendingCloudBillingSummary.promise;
  }
  if (!pendingCloudAccountSummary) {
    const change = hostedAccountChange;
    const accountEpoch = cloudAccountEpoch;
    const billingEpoch = cloudBillingEpoch;
    let entry!: PendingCloudSummaryEntry;
    const promise = gatewayRequest<CloudSummaryApiResponse>('account/summary')
      .then(raw => {
        if (change === hostedAccountChange && accountEpoch === cloudAccountEpoch && raw.authenticated === true) {
          recentCloudAccountSummary = { value: raw, at: Date.now() };
        }
        return raw;
      })
      .finally(() => {
        if (pendingCloudAccountSummary === entry) pendingCloudAccountSummary = null;
      });
    entry = { promise, accountEpoch, billingEpoch };
    pendingCloudAccountSummary = entry;
  }
  applyStamp(pendingCloudAccountSummary.accountEpoch, pendingCloudAccountSummary.billingEpoch, false);
  return pendingCloudAccountSummary.promise;
}

async function readHostedAccountSummaryWithRaw(
  billing: boolean,
  coalesce: boolean,
  knownGuest = false,
  stamp?: CloudSummaryEpochStamp,
  pending = pendingGameLogout(),
): Promise<{ account: CloudAccountSummary; raw: CloudSummaryApiResponse | null; isBilling: boolean; silentSignedIn: boolean; confirmedGuest?: boolean }> {
  const checkingLogout = pendingMergedSessionSignOut, change = hostedAccountChange;
  let signedOut = DEFAULT_CLOUD_GUEST_ACCOUNT;
  let confirmedGuest = knownGuest && hasOneTapGuestEvidence();
  if (!knownGuest) {
    try {
      const fromBilling = billing || (coalesce && Boolean(pendingCloudBillingSummary || readFreshCloudSummary(true)));
      const raw = await fetchCloudAccountSummary({ billing, coalesce }, stamp);
      const account = normalizeAccountSummary(raw);
      if (account.state !== 'signed-out' || account.authMode === 'dev') {
        return { account, raw, isBilling: fromBilling, silentSignedIn: false };
      }
      if (change !== hostedAccountChange) return { account, raw: null, isBilling: false, silentSignedIn: false };
      if (pending && raw.authenticated === false) finishLaneLogout(pending.raw);
      // Clear cached settled summaries without bumping epochs so the caller's own
      // `superseded()` check does not discard this `signed-out` result.
      recentCloudAccountSummary = null;
      recentCloudBillingSummary = null;
      signedOut = account;
      confirmedGuest = raw.authenticated === false || (!!checkingLogout && raw.authenticated == null && raw.state === 'signed-out');
    } catch (error) {
      if (!(error instanceof Error && 'status' in error && error.status === 401)) throw error;
      if (change !== hostedAccountChange) throw error;
      confirmedGuest = true;
      if (pending) finishLaneLogout(pending.raw);
      recentCloudAccountSummary = null;
      recentCloudBillingSummary = null;
    }
  }
  const silentAttempt = !checkingLogout && startOdSilentSignInIfEligible();
  if (silentAttempt && stamp) stamp.resumeOneTap = pauseAutomaticOneTap();
  if (silentAttempt && await silentAttempt) {
    if (!invalidatedSilentSignInPromises.has(silentAttempt)) {
      invalidatedSilentSignInPromises.add(silentAttempt);
      invalidateCloudAccountSummary();
      invalidateCloudBillingSummary();
    }
    if (change === hostedAccountChange) publishOneTapAccount();
    const raw = await fetchCloudAccountSummary({ coalesce: true }, stamp);
    const account = normalizeAccountSummary(raw);
    if (account.state === 'signed-out' && raw.authenticated !== false) throw new Error('Unconfirmed guest after silent sign-in');
    return { account, raw, isBilling: false, silentSignedIn: true, confirmedGuest: raw.authenticated === false };
  }
  return { account: signedOut, raw: null, isBilling: false, silentSignedIn: false, confirmedGuest };
}

export async function readHostedAccountSummary(billing: boolean, coalesce: boolean, knownGuest = false): Promise<CloudAccountSummary> {
  return (await readHostedAccountSummaryWithRaw(billing, coalesce, knownGuest)).account;
}

/** Coalesces simultaneous cold-start `settings/account` reads without caching settled responses. */
export function fetchAccountSummary(options?: { billing?: boolean; coalesce?: boolean }): Promise<AccountSummary> {
  if (options?.billing) {
    pendingAccountSummary = null;
    return gatewayRequest<AccountSummary>('settings/account?refresh=true');
  }
  if (!options?.coalesce) {
    pendingAccountSummary = null;
    return gatewayRequest<AccountSummary>('settings/account');
  }
  if (!pendingAccountSummary) {
    const request = gatewayRequest<AccountSummary>('settings/account').finally(() => {
      if (pendingAccountSummary === request) pendingAccountSummary = null;
    });
    pendingAccountSummary = request;
  }
  return pendingAccountSummary;
}

export function getHostedAccountState(): CloudAccountSummary['state'] | null {
  return hostedAccountSummary?.state ?? (isKnownCloudGuest() ? 'signed-out' : null);
}

function confirmHostedLogout() {
  suppressOneTapAfterConfirmedLogout();
  markAuthenticatedSession(false);
  markHostedAccountSignedOut();
  resetMotionTrackingIdentity();
}

export function markHostedAccountSignedOut(): void {
  advanceHostedAccount();
  syncAccountAttributionBoundary(DEFAULT_CLOUD_GUEST_ACCOUNT);
  invalidateCloudAccountSummary();
  invalidateCloudBillingSummary();
  if (hasDocumentCloudAuthMeta()) setCloudAuthHint('guest');
  setMotionSignedIn(false);
  setPrivateSwrIdentity(null);
  publishHostedAccount(DEFAULT_CLOUD_GUEST_ACCOUNT);
}

/**
 * Synchronizes the client-side hosted account summary immediately after a workspace switch
 * so billing handoff links (e.g. Manage subscription) never read a stale previous workspace
 * while the fresh summary request is in flight.
 */
export function syncHostedActiveWorkspace(activeWorkspace: CloudWorkspaceSummary): void {
  hostedAccountChange++;
  invalidateCloudAccountSummary();
  invalidateCloudBillingSummary();
  if (!hostedAccountSummary || hostedAccountSummary.state !== 'signed-in') return;
  const nextWorkspaces = hostedAccountSummary.workspaces?.some(ws => ws.id === activeWorkspace.id)
    ? hostedAccountSummary.workspaces.map(ws => (ws.id === activeWorkspace.id ? activeWorkspace : ws))
    : hostedAccountSummary.workspaces;
  const workspaceChanged = hostedAccountSummary.activeWorkspace?.id !== activeWorkspace.id;
  const updated: CloudAccountSummary = {
    ...hostedAccountSummary,
    activeWorkspace,
    ...(nextWorkspaces ? { workspaces: nextWorkspaces } : {}),
    ...(workspaceChanged
      ? {
          plan: undefined,
          balance: undefined,
          billingInterval: undefined,
          walletBalanceUsd: undefined,
          hasBalance: undefined,
          hasWalletBalance: undefined,
          mediaEntitlement: undefined,
          billingUnavailable: undefined,
          billingError: undefined,
          signupGrant: undefined,
          signupGrantUsage: undefined,
        }
      : {}),
  };
  const identity = privateAccountIdentity(updated);
  if (identity) setPrivateSwrIdentity(identity);
  // The workspace is current but its billing summary is still in flight.
  publishHostedAccount(updated, undefined, false);
}

/** Rejects summary reads from the previous account generation and makes the mounted hooks read the session again. */
function rereadHostedAccount(login = false): void {
  advanceHostedAccount(login);
  invalidateCloudAccountSummary();
  invalidateCloudBillingSummary();
  publishHostedAccount(null);
}
function checkMergedSession(state: MergedSessionState, source: MergedSessionSource) {
  if (hostedPopupPending() && state !== 'signed_out' && getHostedAccountState() !== 'signed-in') return;
  const pending = pendingMergedSessionSignOut;
  if (state === 'signed_out' && pending?.source && pending.source !== source && !pending.consumed) {
    pending.consumed = true;
    return;
  }
  const rechecking = state === 'changed' && (pending || hostedAccountSummary?.state === 'signed-in' || hadAuthenticatedSession());
  pendingMergedSessionSignOut = state === 'signed_out' || rechecking
    ? { source: state === 'signed_out' ? source : null, consumed: false } : null;
  rereadHostedAccount(state === 'signed_in');
  dispatchPrivateAccountChanged(false, true);
}
subscribeMergedSessionChanges(checkMergedSession, {
  isSignedOut: () => !hostedPopupPending() && getHostedAccountState() === 'signed-out' && !hadAuthenticatedSession(),
});

subscribeRemoteAccountChange(change => {
  if (change === 'signed-out') {
    confirmHostedLogout();
    // Leave private routes after the originating tab purges storage.
    if (!isDesktopApp()) queueMicrotask(() => {
      if (getPrivateSwrIdentity() === null) redirectAfterLogout();
    });
  } else if (change === 'scope-cleared') {
    // A scope transition alone cannot confirm logout.
    markHostedAccountSignedOut();
  } else {
    // Reject summary reads from the previous generation.
    rereadHostedAccount();
  }
});

type SignoutOptions = { skipProviderRefresh?: boolean; account?: CloudAccountSummary | null };
export function signOutHostedAccount(options?: SignoutOptions) {
  cancelHostedPopup();
  return shareHostedSignout(() => performHostedSignout(options));
}
async function performHostedSignout(options?: SignoutOptions): Promise<CloudAccountSummary> {
  const account = options?.account ?? hostedAccountSummary, merged = mergedSignoutEnabled();
  let change = hostedAccountChange;
  const current = () => !merged || change === hostedAccountChange;
  const { owner, pending, outcome, remaining, mode } = await requestStudioLogout(account, hostedAccountSummary?.appUserId, current);
  if (!current() || outcome === 'superseded') return hostedAccountSummary ?? account ?? DEFAULT_CLOUD_GUEST_ACCOUNT;
  if (outcome === 'conflict') {
    finishLaneLogout(pending);
    rereadHostedAccount();
    dispatchPrivateAccountChanged(false, true);
    return readHostedAccountSummary(false, true);
  }
  const notice = await deferLogoutNavigation(async () => {
    finishLaneLogout(pending);
    confirmHostedLogout();
    change = hostedAccountChange;
    if (!options?.skipProviderRefresh) notifyProvidersChanged();
    dispatchCloudSignOutAccountChanged();
    return signOutMergedSiteAmrSessionBeforeNavigation(owner, fetch, remaining(), mode, current).catch(error => console.warn('[auth] Merged-site AMR sign-out failed', error));
  });
  if (current()) finishHostedSignoutNavigation(notice);
  return hostedAccountSummary ?? DEFAULT_CLOUD_GUEST_ACCOUNT;
}

/** Refresh account state after popup sign-in, preserving caches on transient failure. */
export async function syncHostedAccountAfterSignIn(accept?: (account: CloudAccountSummary) => boolean): Promise<CloudAccountSummary | null> {
  const change = advanceHostedAccount(true), pending = pendingGameLogout();
  invalidateCloudBillingSummary();
  const resumeOneTap = pauseAutomaticOneTap();
  publishOneTapAccount();
  try {
    const raw = await gatewayRequest<CloudSummaryApiResponse>('account/summary?refresh=true', 'GET', undefined, { suppressAuthRecovery: true, ...(accept && { rejectRedirects: true }) });
    const value = normalizeAccountSummary(raw);
    const identity = privateAccountIdentity(value);
    if (change !== hostedAccountChange || value.state !== 'signed-in' || (accept && (!identity || !accept(value)))) return null;
    clearPrivateSwrCache();
    invalidateCloudAccountSummary();
    invalidateCloudBillingSummary();
    recordFreshCloudSummary(raw, true);
    setCloudAuthHint('authenticated');
    setMotionSignedIn(true);
    markAuthenticatedSession(true);
    setPrivateSwrIdentity(identity);
    if (motionLaneEnabled()) resetOdSilentSignInAfterSignIn(pending, value.userId);
    publishHostedAccount(value);
    notifyProvidersChanged();
    return value;
  } catch {
    return null;
  } finally {
    resumeOneTap();
  }
}

/** Probe the guest-safe session endpoint first so canceling a popup avoids an unnecessary 401. */
export async function probeHostedAccountAfterSignIn(): Promise<CloudAccountSummary | null> {
  const change = hostedAccountChange;
  const pending = pendingGameLogout();
  try {
    const state = await probeBrowserSession();
    if (change !== hostedAccountChange) return null;
    if (state === 'guest' || (pending && state === 'unauthorized')) {
      if (pending) finishLaneLogout(pending.raw);
      return null;
    }
  } catch {
    if (change !== hostedAccountChange) return null;
    // Fall back to direct summary sync when the lightweight probe cannot be reached.
  }
  return syncHostedAccountAfterSignIn();
}

export function useAccountSummary(options?: {
  eager?: boolean;
  enabled?: boolean;
  /** Includes a newer read that superseded this hook's own request. */
  onRefreshSettled?: (summary: AccountSummary | null) => void;
}) {
  const onRefreshSettled = options?.onRefreshSettled;
  const cloud = useCloudDisklessMode();
  const cloudGuest = useIsKnownCloudGuest();
  const enabled = options?.enabled ?? true;
  const eager = options?.eager ?? true;
  const [localAccount, setLocalAccount] = useState<CloudAccountSummary | null>(null), [error, setError] = useState(false);
  const hostedAccount = useSyncExternalStore(
    useCallback((notify: () => void) => subscribeHostedAccount(outcome => {
      if (cloud && outcome === 'failed') {
        if (!hostedAccountSummary) setError(true);
        onRefreshSettled?.(null);
      } else if (cloud && hostedAccountSummary) {
        setError(false);
        if (outcome === 'applied') onRefreshSettled?.(hostedAccountSummary);
      }
      notify();
    }), [cloud, onRefreshSettled]),
    () => hostedAccountSummary ?? (cloud && cloudGuest ? DEFAULT_CLOUD_GUEST_ACCOUNT : null),
    () => null,
  );
  const account = cloud ? hostedAccount : localAccount;
  const updateAccount = cloud ? publishHostedAccount : setLocalAccount;
  const request = useRef(0);
  const setAccount = useCallback((value: AccountSummary, guest?: boolean) => { request.current++; syncAccountAttributionBoundary(value); setMotionSignedIn(value.state === 'signed-in'); updateAccount(value, guest); setError(false); }, [updateAccount]);
  const refresh = useCallback(async (billing = false, coalesce = false, knownGuest = false) => {
    const current = ++request.current;
    const checkingLogout = pendingMergedSessionSignOut;
    const pending = cloud ? pendingGameLogout() : null;
    const change = hostedAccountChange;
    const stamp: CloudSummaryEpochStamp = {
      accountEpoch: cloudAccountEpoch,
      billingEpoch: cloudBillingEpoch,
      isBilling: cloud && (billing || (coalesce && Boolean(pendingCloudBillingSummary))),
    };
    const superseded = () => current !== request.current || (cloud && (
      hostedPopupPending() || change !== hostedAccountChange
      || stamp.accountEpoch !== cloudAccountEpoch
      || (stamp.isBilling && stamp.billingEpoch !== cloudBillingEpoch)
    ));
    try {
      let value: CloudAccountSummary;
      let rawForCache: CloudSummaryApiResponse | null = null;
      let cacheAsBilling = false;
      let silentSignedIn = false;
      const result = cloud ? await readHostedAccountSummaryWithRaw(billing, coalesce, knownGuest, stamp, pending) : null;
      if (result) {
        if (superseded()) return;
        if (checkingLogout && result.account.state === 'signed-out') {
          if (!result.confirmedGuest) { setError(true); onRefreshSettled?.(null); return; }
          confirmHostedLogout();
          setError(false);
          return result.account;
        }
        value = result.account;
        rawForCache = result.raw;
        cacheAsBilling = result.isBilling;
        silentSignedIn = result.silentSignedIn;
      } else {
        value = await fetchAccountSummary({ billing, coalesce });
      }
      if (superseded()) return;
      syncAccountAttributionBoundary(value);
      setMotionSignedIn(value.state === 'signed-in');
      let identityChanged = false;
      const previousHostedState = hostedAccountSummary?.state ?? null;
      const previousPrivateIdentity = getPrivateSwrIdentity();
      if (cloud) {
        if (value.state === 'signed-in') {
          setCloudAuthHint('authenticated');
          markAuthenticatedSession(true);
        } else {
          invalidateCloudAccountSummary();
          invalidateCloudBillingSummary();
          if (hasDocumentCloudAuthMeta()) setCloudAuthHint('guest');
        }
        identityChanged = setPrivateSwrIdentity(privateAccountIdentity(value));
      }
      if (cloud) publishHostedAccount(value, result?.confirmedGuest);
      else {
        setLocalAccount(value);
        onRefreshSettled?.(value);
      }
      setError(false);
      if (identityChanged) {
        if (motionLaneEnabled() && value.state === 'signed-in' && rawForCache?.authenticated === true) {
          resetOdSilentSignInAfterSignIn(pending, value.userId);
        }
        advanceHostedAccount();
        invalidateCloudAccountSummary();
        invalidateCloudBillingSummary();
        if (rawForCache && value.state === 'signed-in') {
          recordFreshCloudSummary(rawForCache, cacheAsBilling);
        }
        const event = new Event('motion:account-changed');
        verifiedSummaryEvents.add(event);
        if (!silentSignedIn && previousHostedState === null && previousPrivateIdentity === null && !knownGuest && value.state === 'signed-in') {
          markInitialAccountHydrationEvent(event);
        }
        window.dispatchEvent(event);
      }
      return value;
    } catch (error) {
      if (superseded()) return;
      if (cloud && error instanceof Error && 'status' in error && error.status === 401) {
        invalidateCloudAccountSummary();
        invalidateCloudBillingSummary();
        if (hasDocumentCloudAuthMeta()) setCloudAuthHint('guest');
        setPrivateSwrIdentity(null);
        setAccount(DEFAULT_CLOUD_GUEST_ACCOUNT, true);
        return DEFAULT_CLOUD_GUEST_ACCOUNT;
      }
      if (cloud) publishOneTapAccount('invalid');
      // A billing read can replace another subscriber's in-flight request.
      if (cloud && stamp.isBilling) {
        for (const listener of hostedAccountListeners) listener('failed');
      } else {
        onRefreshSettled?.(null);
      }
      setError(true);
    } finally {
      stamp.resumeOneTap?.();
      if (cloud && checkingLogout === pendingMergedSessionSignOut && !superseded()) pendingMergedSessionSignOut = null;
    }
  }, [cloud, setAccount, onRefreshSettled]);
  useEffect(() => {
    if (!enabled) return;
    if (eager) {
      const returning = cloud && takeBillingAccountRefresh();
      // A successful silent sign-in can have a summary in flight while the shell still says guest.
      void refresh(returning, true, !returning && cloud && isKnownCloudGuest() && !pendingCloudAccountSummary && !pendingCloudBillingSummary && !readFreshCloudSummary(false));
    }
    const update = (event: Event) => {
      if (cloud && isCloudSignOutDispatch()) return;
      if (cloud && verifiedSummaryEvents.has(event)) {
        request.current++;
        setError(false);
        return;
      }
      // Identity/workspace and checkout events must never reuse an older
      // background summary or billing read, even when the new account is signed in.
      // Invalidate once per event instance so all mounted hooks coalesce onto one refetch.
      if (cloud && !invalidatedAccountEvents.has(event)) {
        invalidatedAccountEvents.add(event);
        invalidateCloudAccountSummary();
        invalidateCloudBillingSummary();
        if (isKnownCloudGuest()) {
          setCloudAuthHint('unknown');
        }
      }
      const resumeOneTap = cloud && hostedAccountSummary?.state === 'signed-out' ? pauseAutomaticOneTap() : undefined;
      void refresh(false, true).finally(resumeOneTap);
    };
    const resync = () => {
      if (cloud && isCloudSignOutDispatch()) return;
      if (cloud) {
        invalidateCloudAccountSummary();
        invalidateCloudBillingSummary();
      }
      void refresh(false, true);
    };
    const unsubChanged = subscribeStudioWindowEvent('motion:account-changed', update);
    const unsubResync = subscribeStudioWindowEvent('motion:account-resync', resync);
    return () => { request.current++; unsubChanged(); unsubResync(); };
  }, [enabled, eager, cloud, refresh]);
  useEffect(() => {
    if (!enabled || account?.state !== 'authorizing') return;
    let reading = false;
    const readStatus = async () => {
      if (reading) return;
      reading = true;
      try { await refresh(); } finally { reading = false; }
    };
    const onReturn = () => {
      if (document.visibilityState === 'visible') void readStatus();
    };
    const timer = setInterval(readStatus, 1500);
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [enabled, account?.state, refresh]);
  return { account, error, refresh, setAccount };
}
type AccountAction = 'login' | 'logout' | 'cancel';
/**
 * Sign-in state and actions shared by the account page and the OpenDesign provider, so either can sign in in place.
 * A finished sign-in reloads the provider directory and announces itself; plan details load with a billing refresh.
 */
export function useAccountSignIn(area: GuideArea, showToast: ShowToast, provider?: { id: string; custom?: boolean; protocol?: string }) {
  const { t } = useI18n(), state = useAccountSummary(), [busy, setBusy] = useState(false), previous = useRef<string | undefined>(undefined);
  const lastSignInAttributionRef = useRef<EntryAttribution | undefined>(undefined);
  const { account, refresh } = state;
  const accountState = account?.state;
  const inGenerator = typeof area !== 'string';
  const hostedAccountPage = area === 'account' && getCachedCloudDisklessMode();
  const refreshBilling = useCallback(async (checkout?: EntryAttribution) => {
    const prevPlan = readAccountPlan(account);
    const updated = await refresh(true);
    const { billingOk, planChanged } = evaluateEntitlementRefresh(prevPlan, updated);
    const stateOrBillingChanged = Boolean(updated && (updated.state !== account?.state || updated.plan?.trim().toLowerCase() !== account?.plan?.trim().toLowerCase()
      || Boolean(updated.billingUnavailable) !== Boolean(account?.billingUnavailable)
      || JSON.stringify(updated.imageResolutionLimits) !== JSON.stringify(account?.imageResolutionLimits)
      || JSON.stringify(updated.signupGrantUsage) !== JSON.stringify(account?.signupGrantUsage)
      || JSON.stringify(updated.signupGrant) !== JSON.stringify(account?.signupGrant)));
    if (stateOrBillingChanged) notifyProvidersChanged();
    // A plan upgrade can change model access without changing the balance.
    if (planChanged || (updated && updated.balance !== account?.balance)) window.dispatchEvent(new Event('motion:account-changed'));
    if (checkout) {
      tracking.reportEntitlementRefresh(
        inGenerator ? 'creative_studio' : 'settings',
        checkout.hookId,
        checkout.entryId,
        billingOk ? 'success' : 'failure',
        planChanged,
        {
          ...(checkout.studioId ? { studio_id: checkout.studioId } : {}),
          ...(checkout.modality ? { modality: checkout.modality } : {}),
          ...(checkout.entryFrom ? { entry_from: checkout.entryFrom } : {}),
        },
      );
    }
  }, [account, refresh, inGenerator]);
  const trackAction = (
    element: Parameters<typeof tracking.reportSettingsClick>[1],
    includeProvider = false,
    attribution?: EntryAttribution,
    v2Only = false,
    v2Area?: V2Area,
  ) => {
    if (inGenerator) reportCreativeClick('creative_studio', 'asset_create', element, destinationTarget(area), attribution, { v2Only });
    else tracking.reportSettingsClick(area, element, {
      ...(includeProvider && provider ? { provider } : {}),
      ...(attribution ? {
        hook_id: attribution.hookId,
        entry_id: attribution.entryId,
        ...(attribution.studioId ? { studio_id: attribution.studioId } : {}),
        ...(attribution.modality ? { modality: attribution.modality } : {}),
        ...(attribution.gameId ? { game_id: attribution.gameId } : {}),
        ...(attribution.templateId ? { template_id: attribution.templateId } : {}),
      } : {}),
    }, { v2Only, v2Page: area === 'account' ? 'account' : 'settings', ...(v2Area ? { v2Area } : {}) });
  };
  const subscription = useSubscriptionOpener(
    (element, attribution, cardAttributed, clickOptions) => trackAction(element, false, attribution, cardAttributed, clickOptions?.v2Area),
    message => showToast(message, 'error'),
    refreshBilling,
    { account: account as CloudAccountSummary | null },
  );
  // Order matters: the event below triggers a plain refresh, so the billing refresh must be issued after it to win.
  useEffect(() => {
    if (previous.current === 'authorizing' && accountState === 'signed-in') {
      if (!inGenerator) notifyProvidersChanged();
      window.dispatchEvent(new Event('motion:account-changed')); showToast(t('Signed in to OpenDesign'), 'info');
    }
    previous.current = accountState;
  }, [accountState, inGenerator, t, showToast]);
  const activeWorkspaceId = (account as CloudAccountSummary | null)?.activeWorkspace?.id ?? '';
  useEffect(() => {
    if (accountState !== 'signed-in') return;
    if (hostedAccountPage) {
      // Let a transient mount retire before reading. Join a pending read, never a settled balance.
      let cancelled = false;
      queueMicrotask(() => { if (!cancelled) void refresh(true, Boolean(pendingCloudBillingSummary)); });
      return () => { cancelled = true; };
    }
    const billing = refresh(true);
    // The composer replaces its sign-in card when the catalog reloads. Resolve the plan first.
    if (inGenerator) void billing.then(notifyProvidersChanged);
  }, [accountState, activeWorkspaceId, hostedAccountPage, inGenerator, refresh]);
  async function action(name: AccountAction, cardAttribution?: EntryAttribution, fallbackEntryId?: string, options?: { v2Area?: V2Area }) {
    if (name === 'logout' && isSigningOut()) return;
    const fallbackSignInHook = accountState === 'reauth-required'
      ? 'session_expired_401'
      : inGenerator
        ? 'studio_generate'
        : 'settings_signin';
    const attribution = name === 'login'
      ? resolveSettingsAttribution(cardAttribution ?? consumePendingAttribution('sign_in', fallbackSignInHook, fallbackEntryId))
      : undefined;
    if (name === 'login') lastSignInAttributionRef.current = attribution;
    // Model providers opened by an Agent media request while signed out: the visitor signs in to generate media, which
    // Free and Go cannot do, so a Free/Go sign-in continues to the plans dialog (upgradeIntent.ts).
    if (name === 'login' && attribution?.entryFrom === 'agent_media_signed_out') {
      saveUpgradeIntent({ hookId: 'agent_media_gate', entryId: attribution.entryId,
        ...(attribution.studioId ? { studioId: attribution.studioId } : {}),
        ...(attribution.modality ? { modality: attribution.modality } : {}),
        ...(attribution.gameId ? { gameId: attribution.gameId } : {}) }, 'agent_media_sign_in');
    }
    if (!cardAttribution) trackAction(name === 'login' ? 'sign_in' : name === 'logout' ? 'sign_out' : 'cancel_sign_in', true, attribution, false, options?.v2Area);
    const shared = name === 'logout' && mergedSignoutEnabled();
    if (!shared) setBusy(true);
    try {
      if (shared || (name === 'logout' && await resolvePendingCloudDisklessMode())) {
        await signOutHostedAccount({ skipProviderRefresh: inGenerator, account: state.account }).catch(() =>
          showToast(shared ? t('Sign-out failed. Please try again.') : t('Could not sign out'), 'error'));
        return;
      }
      const updated = attribution ? await startAccountLogin(attribution)
        : await gatewayRequest<AccountSummary>('settings/account/' + name, 'POST', {});
      if (!updated) return;
      state.setAccount(updated);
      if (!inGenerator) notifyProvidersChanged();
      window.dispatchEvent(new Event('motion:account-changed'));
    }
    catch (error) { showToast(error instanceof Error ? error.message : t('Could not update account'), 'error'); }
    finally { if (!shared) setBusy(false); }
  }
  const trackBrowserSignIn = () => trackAction('open_browser_signin', false, lastSignInAttributionRef.current);
  return { state, busy, action, subscription, refreshBilling, trackBrowserSignIn };
}

/** Signed out: the multimodal sign-in guide. Otherwise the sign-in status card: browser authorization, expiry, failure, connected. */
export function AccountStatus({ account, busy: localBusy, action, showToast, renderSignIn, onOpenBrowserSignIn, v2Page = 'account' }: {
  account: AccountSummary; busy: boolean; action: (name: AccountAction, cardAttribution?: EntryAttribution, fallbackEntryId?: string, options?: { v2Area?: V2Area }) => void | Promise<void>; showToast: ShowToast;
  renderSignIn?: () => ReactNode; onOpenBrowserSignIn?: () => void; v2Page?: V2Page;
}) {
  const { t } = useI18n();
  const signingOut = useSigningOut(), busy = localBusy || signingOut;
  const [linkCopied, setLinkCopied] = useState(false);
  const copyTimerRef = useRef<number | undefined>(undefined);
  const signInGuideEntryIdRef = useRef<string | undefined>(undefined);
  const signedIn = account.state === 'signed-in', pending = account.state === 'authorizing', expired = account.state === 'reauth-required';
  const syncing = pending && account.syncing, failure = !pending && !signedIn ? account.errorCode : undefined;
  const authUrl = pending && !syncing ? account.authorizationUrl : undefined;
  const showSignInGuide = !signedIn && !pending && !expired && !failure;
  const pendingSignInEntryId = showSignInGuide ? peekPendingAttribution('sign_in')?.entryId : undefined;
  if (!showSignInGuide) signInGuideEntryIdRef.current = undefined;
  const signInGuideEntryId = showSignInGuide
    ? (signInGuideEntryIdRef.current ??= pendingSignInEntryId ?? tracking.newTrackingId())
    : undefined;
  const handleSignInGuideEntryIdResolved = useCallback((resolved: string) => {
    if (!pendingSignInEntryId) signInGuideEntryIdRef.current = resolved;
  }, [pendingSignInEntryId]);
  useEffect(() => {
    setLinkCopied(false);
    if (copyTimerRef.current !== undefined) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = undefined;
    }
  }, [authUrl]);
  useEffect(() => () => {
    if (copyTimerRef.current !== undefined) window.clearTimeout(copyTimerRef.current);
  }, []);
  const retry = failure === 'setup_failed' || failure === 'connector_unavailable';
  const signInIcon = expired || failure
    ? (retry ? <RiRefreshLine size={17} /> : <RiLoginBoxLine size={17} />)
    : <span className="om-opendesign-mark" aria-hidden="true" />;
  const signOut = <AccountSignoutButton busy={busy} signingOut={signingOut} onSignOut={() => void action('logout')} />;
  const signIn = <Button size="sm" variant="ghost" className="om-button h-auto" data-primary disabled={busy} onClick={() => void action('login', undefined, signInGuideEntryIdRef.current ?? signInGuideEntryId, showSignInGuide ? { v2Area: 'entitlement_gate' } : undefined)}>{signInIcon}{t(retry ? 'Retry' : expired || failure ? 'Sign in again' : 'Sign in with OpenDesign')}</Button>;
  // When the service cannot install the sign-in component itself, this command installs it where the service looks,
  // independent of the terminal's PATH; Retry then finds it without a restart.
  const command = failure === 'connector_unavailable' ? account.connectorInstall?.command : undefined;
  async function copyCommand() {
    try { await navigator.clipboard.writeText(command!); showToast(t('Command copied'), 'info'); }
    catch { showToast(t('Copy failed. Check clipboard permissions and try again.'), 'error'); }
  }
  async function copyAuthorizationUrl() {
    if (!authUrl) return;
    const copied = await copyTextToClipboard(authUrl);
    if (copied) {
      setLinkCopied(true);
      if (copyTimerRef.current !== undefined) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        setLinkCopied(false);
        copyTimerRef.current = undefined;
      }, 2500);
      showToast(t('Sign-in link copied'), 'info');
      return;
    }
    setLinkCopied(false);
    showToast(t('Could not copy. Select and copy the text manually.'), 'error');
  }
  // The connector opens the activation page itself; the link is the fallback, and leads only when opening failed.
  const browserLink = authUrl && <a className="om-button" data-primary={account.browserOpened === false || undefined} href={authUrl} target="_blank" rel="noreferrer" onClick={() => (onOpenBrowserSignIn ? onOpenBrowserSignIn() : tracking.reportSettingsClick('account', 'open_browser_signin', {}, { v2Page }))}>{t('Continue in browser')}<RiExternalLinkLine size={15} /></a>;
  const copyAuthLinkButton = authUrl && <Button size="sm" variant="ghost" className="om-button h-auto" onClick={() => void copyAuthorizationUrl()}>{linkCopied ? <RiCheckLine size={15} /> : <RiFileCopyLine size={15} />}{t(linkCopied ? 'Sign-in link copied' : 'Copy sign-in link')}</Button>;
  const modelProvidersEnabled = useCloudFeatureEnabled('modelProviders');
  if (showSignInGuide) return renderSignIn ? renderSignIn() : <SignInGuide action={signIn} entryId={signInGuideEntryId} viewKey={pendingSignInEntryId} onEntryIdResolved={handleSignInGuideEntryIdResolved} v2Page={v2Page} />;
  const signedInSubtitle = modelProvidersEnabled
    ? 'Account models and your own providers can be selected side by side.'
    : 'One account. Your models, together.';
  return <section className="om-card om-account-summary"><div><h2 className="om-subtitle">{t(signedIn ? 'Connected to OpenDesign' : syncing ? 'Finishing sign-in' : pending ? 'Complete sign-in in your browser' : expired ? 'OpenDesign sign-in expired' : 'Sign in to OpenDesign')}</h2><p className="om-muted">{t(signedIn ? signedInSubtitle : expired ? 'Sign in again to keep using your account models, subscription and usage.' : 'Sign in with OpenDesign to sync your models, subscription and usage.')}</p>
    {pending && <p className="om-muted" role="status">{t(syncing ? 'Authorized. Syncing your account…' : account.authorizationUrl ? 'Waiting for browser authorization…' : 'Connecting to OpenDesign. Please wait…')}{account.userCode && !syncing && <strong className="om-account-code">{account.userCode}</strong>}</p>}
    {authUrl && <><p className="om-muted">{t('Or copy this link to open it in another browser:')}</p><pre className="om-code-block" data-account-auth-url>{authUrl}</pre></>}
    {account.error && <p className="om-muted" role="alert">{t(account.error)}</p>}
    {command && <pre className="om-code-block">{command}</pre>}</div>
    <div className="om-settings-actions">{signedIn ? signOut : pending ? <>{browserLink}{copyAuthLinkButton}<Button size="sm" variant="ghost" className="om-button h-auto" disabled={busy || syncing} onClick={() => void action('cancel')}>{t('Cancel')}</Button></> : expired ? <>{signIn}{signOut}</> : <>{signIn}{command && <Button size="sm" variant="ghost" className="om-button h-auto" onClick={() => void copyCommand()}>{t('Copy command')}</Button>}{failure === 'credentials_rejected' && <a className="om-button" href={`${GITHUB_REPOSITORY}/issues/new/choose`} target="_blank" rel="noreferrer">{t('Report an issue')}<RiExternalLinkLine size={15} /></a>}</>}</div>
  </section>;
}

export function AccountSettings({ subscription = false, openProviders, openFreeImages, onHome }: { openFreeImages?: (modelId: string) => void; subscription?: boolean; openProviders: () => void; onHome?: () => void }) {
  const { t } = useI18n(), toast = useToast(), { state, busy, action, subscription: subscriptionOpener, refreshBilling, trackBrowserSignIn } = useAccountSignIn('account', toast.showToast);
  const cloud = useCloudDisklessMode(), modelProvidersEnabled = useCloudFeatureEnabled('modelProviders');
  const visit = useMemo(() => createOfferVisit({ settingsSection: subscription ? 'subscription' : 'account' }), [subscription]);
  const [refreshing, setRefreshing] = useState(false);
  const signedIn = state.account?.state === 'signed-in';
  async function refreshUsage() {
    tracking.reportSettingsClick('account', 'refresh_billing'); setRefreshing(true);
    try { await refreshBilling(); } finally { setRefreshing(false); }
  }
  const account = state.account as CloudAccountSummary | null;
  const billingNotice = resolveWorkspaceBillingNotice(account);
  const billingRestricted = signedIn && billingNotice.isTeamNonOwner;
  const billingRestrictedHint = t('Only the workspace owner can top up credits or update billing.');
  const plan = upgradePlan(account);
  const name = account?.user?.name?.trim(), email = account?.user?.email, named = Boolean(name) && name!.toLowerCase() !== email?.toLowerCase();
  const showGuestAvatar = !signedIn;
  const signupGrant = activeSignupGrant(account?.signupGrantUsage);
  const grantImageModel = defaultSignupGrantImageModel(signupGrant);
  function openBilling(billing: 'plan' | 'recharge') {
    if (billingRestricted) return;
    const entryId = newTrackingId();
    trackV2ElementClicked(
      {
        page: 'account',
        area: 'account',
        element: billing === 'plan' ? 'upgrade' : 'recharge',
        option_value: billing === 'plan' ? 'subscription_card_upgrade' : 'subscription_card_topup',
        ...(billing === 'plan' ? { nav_target: 'pricing' as const } : {}),
        hook_id: billing === 'plan' ? 'workspace_upgrade' : 'insufficient_balance_gate',
        entry_id: entryId,
      },
      { studio: 'none', workType: 'none' },
    );
    const url = buildAccountSettingsBillingUrl(billing, plan, account, entryId);
    void openExternalUrl(url).catch(() => toast.showToast(t('Unable to open billing'), 'error'));
  }
  const accountKey = `${account?.userId ?? email ?? ''}:${account?.activeWorkspace?.id ?? ''}`;
  return <div className="om-settings-page">
    {onHome && (
      <header className="om-settings-actions">
        <Button size="sm" type="button" variant="secondary" onClick={onHome} icon={<RiArrowLeftLine size={16} />}>
          {t('Back to home')}
        </Button>
      </header>
    )}
    {state.error ? <SettingsError retry={() => void state.refresh(true)} /> : !account ? <SettingsLoading /> : <>
      <div className="om-account-identity" data-clarity-mask="true">
        {signedIn ? (
          <UserAvatar
            size={56}
            tone="self"
            seed={name || email || account.userId}
            label={name || email}
            src={account.user?.avatarUrl ?? null}
            className="om-avatar"
            aria-hidden="true"
          />
        ) : (
          <Avatar
            size="xl"
            variant="neutral"
            className={showGuestAvatar ? 'om-avatar om-account-guest-avatar' : 'om-avatar'}
            icon={<RiUser3Line size={showGuestAvatar ? 26 : 36} />}
          />
        )}
        <h1 className="om-title">{subscription ? t('Subscription & usage') : named ? name : email || t('Your OpenDesign account')}</h1>
        <p className="om-muted">{(subscription || named) && email ? email : t('Your creative workspace, connected.')}</p>
      </div>
      <McpAccountRecoveryBanner account={account} signedIn={signedIn} busy={busy} subscription={subscription} fallbackLink={subscriptionOpener.link}
        onOpenBilling={(attr, billing) => { void subscriptionOpener.openSubscription('view_plans', attr, attr.entryId, { v2Area: 'entitlement_gate', billing }); }}
        onStartSignIn={(attr, opts) => { void action('login', attr, attr.entryId, opts); }} />
      {(!subscription || !signedIn) && <AccountStatus account={account} busy={busy} action={action} showToast={toast.showToast} onOpenBrowserSignIn={trackBrowserSignIn}
        renderSignIn={() => <SubscriptionGuide kind="sign-in" visit={visit}>
          <Button variant="plain" title={t('Sign in with OpenDesign')} disabled={busy} onClick={() => void action('login', reportOfferClick(visit, 'sign_in'))}>
            {t('Sign in now')}<RiArrowRightUpLine size={12} />
          </Button>
        </SubscriptionGuide>} />}
      {subscription ? <>
        <section className="om-settings-section"><div className="om-settings-row"><h2 className="om-subtitle">{t('Subscription & usage')}</h2>{signedIn && <Tooltip label={t('Refresh account')} wrap><Button size="xs" variant="ghost" className="motion-icon-button" aria-label={t('Refresh account')} disabled={refreshing} aria-busy={refreshing} onClick={() => void refreshUsage()} icon={(refreshing ? <RiLoader4Line size={17} className={refreshing ? 'animate-spin motion-reduce:animate-none' : undefined} /> : <RiRefreshLine size={17} className={refreshing ? 'animate-spin motion-reduce:animate-none' : undefined} />)} /></Tooltip>}</div>
          {billingRestricted && (
            <div className="om-card om-settings-row" role="status" data-testid="subscription-billing-permission-notice">
              <p className="om-muted" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <RiInformationLine size={16} />
                <span>{billingRestrictedHint}</span>
              </p>
            </div>
          )}
          {!(signedIn && account.billingUnavailable) && <div className="om-account-metrics" data-stacked={cloud || undefined}>
            <div className={cloud ? "om-card om-account-plan-card" : "om-card"} data-testid="subscription-current-plan">
              <div className={cloud ? "om-account-balance-main" : "om-account-metric-summary"}>
                <div className={cloud ? "om-account-balance-meta" : undefined}>
                  <span className="om-muted">{t('Current plan')}</span>
                  <h3 className="om-title">{signedIn && account.plan ? account.plan.trim().toLowerCase() === 'free' ? t('Free plan') : formatPlanDisplayName(account.plan) : '—'}</h3>
                  <p className="om-muted">{t(signedIn ? 'Managed by OpenDesign' : 'Sign in to view your plan')}</p>
                </div>
                {cloud && signedIn && (account.signupGrantUsage?.enabled || (!billingRestricted && Boolean(plan))) && !isUltraPlanTier(account.plan) && <Button variant="plain" type="button" className="om-button om-account-topup-btn"
                  data-testid="subscription-plan-upgrade-cta"
                  disabled={billingRestricted} title={billingRestricted ? billingRestrictedHint : undefined}
                  onClick={() => openBilling('plan')}>{t('Go to upgrade')}<RiExternalLinkLine size={14} /></Button>}
              </div>
            </div>
            <div className={cloud ? "om-card om-account-balance-card" : "om-card"} data-testid="subscription-available-balance">
              <div className={cloud ? "om-account-balance-main" : "om-account-metric-summary"}>
                <div className={cloud ? "om-account-balance-meta" : undefined}>
                  <span className="om-muted">{t('Available balance')}</span>
                  <h3 className="om-title om-account-balance-value">{signedIn && account.balance != null ? formatBalance(account.balance) : '—'}</h3>
                  <p className="om-muted">{t(signedIn ? 'Account credits in USD' : 'Sign in to view usage')}</p>
                </div>
                {cloud && signedIn && account.signupGrantUsage?.enabled && <Button variant="plain" type="button"
                  className="om-button om-account-topup-btn" disabled={billingRestricted} title={billingRestricted ? billingRestrictedHint : undefined}
                  onClick={() => openBilling('recharge')}>{t('Go to top up')}<RiExternalLinkLine size={14} /></Button>}
              </div>
              {signedIn && signupGrant && grantImageModel && openFreeImages && <Button type="button" variant="plain"
                className="om-account-bonus-strip" data-testid="subscription-login-bonus-cta"
                onClick={() => openFreeImages(grantImageModel.modelId ?? grantImageModel.publicModelId)}>
                <RiSparklingFill size={14} className="om-account-bonus-icon" />
                <span className="om-account-bonus-copy">{t('Sign-in trial credit granted,')} {formatBalance(signupGrant.balanceUsd)}</span>
                <span className="om-account-bonus-link">{t('Generate images for free')}
                  <RiArrowRightLine size={14} className="om-account-bonus-arrow" />
                </span>
              </Button>}
            </div>
          </div>}
          {signedIn && account.billingUnavailable && <div className="om-settings-row"><p className="om-muted">{t(account.billingError?.status === 403 ? "The billing service declined this request. Open Manage subscription to check your plan in OpenDesign." : "Couldn't load your plan and balance. Account models are unaffected and can be used as usual.")}</p><Button size="sm" variant="ghost" className="om-button h-auto" disabled={refreshing} aria-busy={refreshing} onClick={() => void refreshUsage()}>{refreshing ? <RiLoader4Line size={15} className={refreshing ? 'animate-spin motion-reduce:animate-none' : undefined} /> : <RiRefreshLine size={15} className={refreshing ? 'animate-spin motion-reduce:animate-none' : undefined} />}{t('Refresh')}</Button></div>}
          {signedIn && !billingRestricted && plan !== 'free' && <>{subscriptionOpener.button('manage_subscription')}{!plan && subscriptionOpener.link}</>}
        </section><AccountTierUpgradeBar account={account} />
      </> : <>
        {modelProvidersEnabled && (
          <section className="om-card om-settings-row">
            <div className="om-account-models-copy">
              <h2 className="om-subtitle">{t('Your models, your choice')}</h2>
              <p className="om-muted" data-quiet>{t('Use account models or connect your own API keys. Choose a default for each capability.')}</p>
            </div>
            <Button size="sm" variant="ghost" className="om-button h-auto" onClick={openProviders}>{t('Model providers')}<RiArrowRightLine size={15} /></Button>
          </section>
        )}
        {cloud && signedIn && Boolean(account?.patAuthEnabled) && <WorkspaceTokens key={accountKey} showToast={toast.showToast} />}
      </>}
    </>}
    <StudioToastViewport {...toast} />
  </div>;
}

function WorkspaceTokens({ showToast }: { showToast: ShowToast }) {
  const { t } = useI18n();
  const mounted = useRef(true);
  const latestRead = useRef(0);
  const [tokens, setTokens] = useState<PersonalAccessTokenRecord[] | null>(null);
  const [tokensError, setTokensError] = useState(false);
  const [tokenName, setTokenName] = useState('');
  const [tokenExpiryDays, setTokenExpiryDays] = useState('90');
  const [creatingToken, setCreatingToken] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [createdToken, setCreatedToken] = useState<{ token: string; name: string } | null>(null);

  async function loadTokens() {
    if (!mounted.current) return;
    const request = ++latestRead.current;
    try {
      const response = await gatewayRequest<{ tokens: PersonalAccessTokenRecord[] }>('tokens');
      if (request !== latestRead.current) return;
      setTokens(Array.isArray(response.tokens) ? response.tokens : []);
      setTokensError(false);
    } catch {
      if (request === latestRead.current) setTokensError(true);
    }
  }

  useMountEffect(() => {
    mounted.current = true;
    void loadTokens();
    return () => {
      mounted.current = false;
      latestRead.current++;
    };
  });

  function notify(message: string, tone: 'info' | 'error') {
    if (mounted.current) showToast(message, tone);
  }

  async function createToken(event: FormEvent) {
    event.preventDefault();
    const trimmed = tokenName.trim();
    if (!trimmed) {
      notify(t('Enter a name for this token'), 'error');
      return;
    }
    setCreatingToken(true);
    try {
      const expiresInDays = tokenExpiryDays === 'never' ? null : Number(tokenExpiryDays);
      // Omit explicit `scopes` so `createPat()` intersects DEFAULT_PAT_SCOPES with the user's live workspace role.
      const response = await gatewayRequest<{
        id?: string;
        name?: string;
        token: string;
        scopes?: string[];
        record?: PersonalAccessTokenRecord;
      }>('tokens', 'POST', {
        name: trimmed,
        expiresInDays,
      });
      if (!mounted.current) return;
      setCreatedToken({ token: response.token, name: response.name ?? response.record?.name ?? trimmed });
      setTokenName('');
      await loadTokens();
      notify(t('Personal access token created'), 'info');
    } catch (error) {
      notify(error instanceof Error ? error.message : t('Could not create token'), 'error');
    } finally {
      setCreatingToken(false);
    }
  }

  async function revokeToken(id: string) {
    setRevokingId(id);
    try {
      await gatewayRequest(`tokens/${encodeURIComponent(id)}`, 'DELETE');
      await loadTokens();
      notify(t('Token revoked'), 'info');
    } catch (error) {
      notify(error instanceof Error ? error.message : t('Could not revoke token'), 'error');
    } finally {
      setRevokingId(null);
    }
  }

  async function copyCreatedToken() {
    if (!createdToken) return;
    const copied = await copyTextToClipboard(createdToken.token);
    if (copied) notify(t('Token copied'), 'info');
    else notify(t('Could not copy token'), 'error');
  }

  const activeTokens = (tokens ?? []).filter(item => !item.revokedAt);

  return (
    <section id="account-tokens" className="om-settings-section" aria-label={t('Personal access tokens')}>
      <div className="om-settings-row">
        <div>
          <h2 className="om-subtitle">{t('Personal access tokens')}</h2>
          <p className="om-muted">{t('Use a Bearer token to connect external MCP Agents or evaluation runners when OAuth 2.1 is unavailable.')}</p>
        </div>
        <Tooltip label={t('Refresh tokens')} wrap>
          <Button size="xs"
            variant="ghost"
            className="motion-icon-button"
            aria-label={t('Refresh tokens')}
            onClick={() => void loadTokens()}
            icon={<RiRefreshLine size={17} />}
          />
        </Tooltip>
      </div>

      {createdToken && (
        <div className="om-card om-card-stack" role="status" data-pat-created="true">
          <div className="om-settings-row">
            <strong>{t('Copy your new token now')} · {createdToken.name}</strong>
            <div className="om-settings-actions">
              <Button size="sm" variant="ghost" className="om-button h-auto" data-primary onClick={() => void copyCreatedToken()}>
                <RiFileCopyLine size={15} />{t('Copy token')}
              </Button>
              <Button size="xs"
                variant="ghost"
                className="motion-icon-button"
                aria-label={t('Dismiss')}
                onClick={() => setCreatedToken(null)}
                icon={<RiCloseLine size={16} />}
              />
            </div>
          </div>
          <p className="om-muted">{t('For security, this token is shown once and cannot be retrieved later.')}</p>
          <code className="om-inset">{createdToken.token}</code>
        </div>
      )}

      <form className="om-card om-card-stack" onSubmit={event => void createToken(event)}>
        <div className="om-settings-row">
          <label className="om-label" style={{ flex: 1 }}>
            {t('Token name')}
            <Input
              type="text"
              value={tokenName}
              onChange={event => setTokenName(event.target.value)}
              placeholder={t('e.g. Cursor laptop or CI runner')}
              aria-label={t('Token name')}
              maxLength={80}
            />
          </label>
          <div className="om-label">
            {t('Expiration')}
            <Select
              label={t('Expiration')}
              value={tokenExpiryDays}
              onCommit={setTokenExpiryDays}
              options={[
                { value: '30', label: t('30 days') },
                { value: '90', label: t('90 days') },
                { value: '365', label: t('1 year') },
                { value: 'never', label: t('No expiration') },
              ]}
            />
          </div>
        </div>
        <div className="om-settings-row">
          <span className="om-muted">{t('Scopes')}: {DEFAULT_PAT_SCOPES.join(', ')}</span>
          <Button size="sm" variant="ghost" className="om-button h-auto" data-primary type="submit" disabled={creatingToken || !tokenName.trim()}>
            <RiLockLine size={15} />
            {t(creatingToken ? 'Creating token…' : 'Create token')}
          </Button>
        </div>
      </form>

      <div className="om-card om-card-stack">
        {tokensError ? (
          <p className="om-muted">{t('Could not load personal access tokens.')}</p>
        ) : tokens === null ? (
          <p className="om-muted">{t('Loading tokens…')}</p>
        ) : activeTokens.length === 0 ? (
          <p className="om-muted">{t('No active personal access tokens yet.')}</p>
        ) : (
          activeTokens.map(item => (
            <div className="om-preference-row" key={item.id}>
              <div>
                <strong>{item.name}</strong>
                <p className="om-muted">
                  <code>{item.tokenPrefix}…</code> · {t('Created')} {formatTokenDate(item.createdAt)} · {t('Expires')} {item.expiresAt ? formatTokenDate(item.expiresAt) : t('Never')}
                  {item.lastUsedAt ? ` · ${t('Last used')} ${formatTokenDate(item.lastUsedAt)}` : ''}
                </p>
              </div>
              <Button size="sm"
                variant="ghost"
                className="om-button h-auto"
                disabled={revokingId === item.id}
                onClick={() => void revokeToken(item.id)}
              >
                {t(revokingId === item.id ? 'Revoking…' : 'Revoke')}
              </Button>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
