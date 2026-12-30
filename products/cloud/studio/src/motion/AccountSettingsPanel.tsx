import type { CloudAccountSummary } from './cloudAccountTypes';
import { formatPlanDisplayName, isUltraPlanTier } from './yearEndFlagships';
import { openExternalUrl } from '../utils/platformHost';
import { newTrackingId } from './reporting';
import { activeSignupGrant, defaultSignupGrantImageModel } from '../../../shared/signup-grant';
import { getCachedCloudDisklessMode, resolvePendingCloudDisklessMode, useCloudDisklessMode } from '../utils/cloudRuntime';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import type { V2Area, V2Page } from '../../../tracking/v2/enums.ts';
import { trackV2ElementClicked, trackV2ElementViewedWithEntryId } from './trackingV2';
import { usePendingAction } from './usePendingAction';
import { startAccountLogin } from './accountLogin';
import { isSigningOut, useSigningOut } from './hostedSignout';
import { mergedSignoutEnabled } from './odSessionChannel';
import { AccountSignoutButton } from './SignoutConfirmation';
import { Avatar } from 'open-design-ui/avatar';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import * as tracking from './pageTracking';
import type { StudioDestination } from './creativeStudios';
import { destinationTarget, reportCreativeClick } from './exploreTracking';
import { Tooltip } from "../components/ui/Tooltip";
import { Select } from '../components/ui/Select';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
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
import { activeAccountOffer, buildAccountSettingsBillingUrl, MULTIMODAL_CAPABILITIES } from './accountOffer';
import { ModelAvatar, SettingsError, SettingsLoading } from './settingsPrimitives';
import { UserAvatar } from './UserAvatar';
import offerStyles from './GenerationOffer.module.css';
import { consumePendingAttribution, evaluateEntitlementRefresh, peekPendingAttribution, readAccountPlan, resolveSettingsAttribution, type EntryAttribution } from './entitlementAttribution';
import { McpAccountRecoveryBanner } from './McpAccountRecoveryBanner';
import { AccountTierUpgradeBar } from './monetization/AccountTierUpgradeBar';
import { copyTextToClipboard } from '../utils/clipboard';
import { saveUpgradeIntent } from './upgradeIntent';
import { formatBalance } from './balanceFormat';
import { resolveWorkspaceBillingNotice } from './monetization/monetizationGateBus';
import { RiArrowLeftLine, RiArrowRightLine, RiArrowRightUpLine, RiCheckLine, RiCloseLine, RiExternalLinkLine, RiFileCopyLine, RiInformationLine, RiLoader4Line, RiLockLine, RiLoginBoxLine, RiRefreshLine, RiSparklingFill, RiUser3Line } from "open-design-ui/icons";
import { dispatchPrivateAccountChanged } from './swrCache';
import { hasPendingCloudBillingSummary, signOutHostedAccount, upgradePlan, useAccountSummary } from './AccountSettings';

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

type AccountAction = 'login' | 'logout' | 'cancel';
/**
 * Sign-in state and actions shared by the account page and the OpenDesign provider, so either can sign in in place.
 * A finished sign-in reloads the provider directory and announces itself; plan details load with a billing refresh.
 */
export function useAccountSignIn(area: GuideArea, showToast: ShowToast, provider?: { id: string; custom?: boolean; protocol?: string }) {
  const { t } = useI18n(), state = useAccountSummary(), previous = useRef<string | undefined>(undefined);
  const { pending, run } = usePendingAction();
  const [redirecting, setRedirecting] = useState(false);
  const busy = pending !== null || redirecting;
  // A location assignment returns before navigation. Release on departure (including
  // BFCache) or let the user retry a stalled/cancelled handoff.
  useEffect(() => {
    if (!redirecting) return;
    const reset = () => setRedirecting(false);
    const timer = window.setTimeout(() => {
      reset();
      showToast(t('Could not start sign-in'), 'error');
    }, 8000);
    window.addEventListener('pagehide', reset);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pagehide', reset);
    };
  }, [redirecting, showToast, t]);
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
    if (planChanged || (updated && updated.balance !== account?.balance)) dispatchPrivateAccountChanged(false);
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
    return billingOk;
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
      dispatchPrivateAccountChanged(false); showToast(t('Signed in to OpenDesign'), 'info');
    }
    previous.current = accountState;
  }, [accountState, inGenerator, t, showToast]);
  const activeWorkspaceId = (account as CloudAccountSummary | null)?.activeWorkspace?.id ?? '';
  useEffect(() => {
    if (accountState !== 'signed-in') return;
    if (hostedAccountPage) {
      // Let a transient mount retire before reading. Join a pending read, never a settled balance.
      let cancelled = false;
      queueMicrotask(() => { if (!cancelled) void refresh(true, hasPendingCloudBillingSummary()); });
      return () => { cancelled = true; };
    }
    const billing = refresh(true);
    // The composer replaces its sign-in card when the catalog reloads. Resolve the plan first.
    if (inGenerator) void billing.then(notifyProvidersChanged);
  }, [accountState, activeWorkspaceId, hostedAccountPage, inGenerator, refresh]);
  function action(...args: Parameters<typeof performAction>) {
    if (redirecting || isSigningOut()) return;
    // Merged sign-out already owns a session-scoped lock that a new login can retire.
    if (args[0] === 'logout' && mergedSignoutEnabled()) return performAction(...args);
    return run(args[0], () => performAction(...args));
  }
  async function performAction(name: AccountAction, cardAttribution?: EntryAttribution, fallbackEntryId?: string, options?: { v2Area?: V2Area }) {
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
    try {
      if (shared || (name === 'logout' && await resolvePendingCloudDisklessMode())) {
        await signOutHostedAccount({ skipProviderRefresh: inGenerator, account: state.account }).catch(() =>
          showToast(shared ? t('Sign-out failed. Please try again.') : t('Could not sign out'), 'error'));
        return;
      }
      const updated = attribution ? await startAccountLogin(attribution, undefined, () => setRedirecting(true))
        : await gatewayRequest<AccountSummary>('settings/account/' + name, 'POST', {});
      if (!updated) return;
      state.setAccount(updated);
      if (!inGenerator) notifyProvidersChanged();
      dispatchPrivateAccountChanged(false);
    }
    catch { showToast(t(name === 'login' ? 'Could not start sign-in' : 'Could not update account'), 'error'); }
  }
  const trackBrowserSignIn = () => trackAction('open_browser_signin', false, lastSignInAttributionRef.current);
  return { state, busy, loggingOut: pending === 'logout', action, subscription, refreshBilling, trackBrowserSignIn };
}

/** Signed out: the multimodal sign-in guide. Otherwise the sign-in status card: browser authorization, expiry, failure, connected. */
export function AccountStatus({ account, busy: localBusy, loggingOut = false, action, showToast, renderSignIn, onOpenBrowserSignIn, v2Page = 'account' }: {
  account: AccountSummary; busy: boolean; loggingOut?: boolean; action: (name: AccountAction, cardAttribution?: EntryAttribution, fallbackEntryId?: string, options?: { v2Area?: V2Area }) => void | Promise<void>; showToast: ShowToast;
  renderSignIn?: () => ReactNode; onOpenBrowserSignIn?: () => void; v2Page?: V2Page;
}) {
  const { t } = useI18n();
  const signingOut = useSigningOut(), busy = localBusy || signingOut;
  const copy = usePendingAction();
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
  const signOut = <AccountSignoutButton busy={busy} signingOut={signingOut || loggingOut} onSignOut={() => void action('logout')} />;
  const signIn = <Button size="sm" variant="ghost" className="om-button h-auto" data-primary disabled={busy} icon={signInIcon} loading={busy && !signingOut && !loggingOut} onClick={() => void action('login', undefined, signInGuideEntryIdRef.current ?? signInGuideEntryId, showSignInGuide ? { v2Area: 'entitlement_gate' } : undefined)}>{t(retry ? 'Retry' : expired || failure ? 'Sign in again' : 'Sign in with OpenDesign')}</Button>;
  // When the service cannot install the sign-in component itself, this command installs it where the service looks,
  // independent of the terminal's PATH; Retry then finds it without a restart.
  const command = failure === 'connector_unavailable' ? account.connectorInstall?.command : undefined;
  async function copyCommand() {
    try { await navigator.clipboard.writeText(command!); showToast(t('Command copied'), 'info'); }
    catch { showToast(t('Copy failed. Check clipboard permissions and try again.'), 'error'); }
  }
  async function copyAuthorizationUrl() {
    if (!authUrl) return;
    let copied: boolean;
    try {
      copied = await copyTextToClipboard(authUrl);
    } catch {
      copied = false;
    }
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
  const copyAuthLinkButton = authUrl && <Button size="sm" variant="ghost" className="om-button h-auto" icon={linkCopied ? <RiCheckLine size={15} /> : <RiFileCopyLine size={15} />} loading={copy.pending === 'link'} onClick={() => void copy.run('link', copyAuthorizationUrl)}>{t(linkCopied ? 'Sign-in link copied' : 'Copy sign-in link')}</Button>;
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
    <div className="om-settings-actions">{signedIn ? signOut : pending ? <>{browserLink}{copyAuthLinkButton}<Button size="sm" variant="ghost" className="om-button h-auto" loading={localBusy && !loggingOut} disabled={busy || syncing} onClick={() => void action('cancel')}>{t('Cancel')}</Button></> : expired ? <>{signIn}{signOut}</> : <>{signIn}{command && <Button size="sm" variant="ghost" className="om-button h-auto" loading={copy.pending === 'command'} onClick={() => void copy.run('command', copyCommand)}>{t('Copy command')}</Button>}{failure === 'credentials_rejected' && <a className="om-button" href={`${GITHUB_REPOSITORY}/issues/new/choose`} target="_blank" rel="noreferrer">{t('Report an issue')}<RiExternalLinkLine size={15} /></a>}</>}</div>
  </section>;
}

export function AccountSettings({ subscription = false, openProviders, openFreeImages, onHome }: { openFreeImages?: (modelId: string) => void; subscription?: boolean; openProviders: () => void; onHome?: () => void }) {
  const { t } = useI18n(), toast = useToast(), { state, busy, loggingOut, action, subscription: subscriptionOpener, refreshBilling, trackBrowserSignIn } = useAccountSignIn('account', toast.showToast);
  const cloud = useCloudDisklessMode(), modelProvidersEnabled = useCloudFeatureEnabled('modelProviders');
  const visit = useMemo(() => createOfferVisit({ settingsSection: subscription ? 'subscription' : 'account' }), [subscription]);
  const refresh = usePendingAction();
  const refreshing = refresh.pending === 'usage';
  const signedIn = state.account?.state === 'signed-in';
  async function refreshUsage() {
    tracking.reportSettingsClick('account', 'refresh_billing');
    const ok = await refreshBilling();
    toast.showToast(ok ? t('Account refreshed') : t('Could not update account'), ok ? 'info' : 'error');
  }
  async function retryAccount() {
    const updated = await state.refresh(true);
    toast.showToast(updated ? t('Account refreshed') : t('Could not load settings'), updated ? 'info' : 'error');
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
    {state.error ? <SettingsError loading={refresh.pending !== null} retry={() => void refresh.run('retry', retryAccount)} /> : !account ? <SettingsLoading /> : <>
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
      {(!subscription || !signedIn) && <AccountStatus account={account} busy={busy} loggingOut={loggingOut} action={action} showToast={toast.showToast} onOpenBrowserSignIn={trackBrowserSignIn}
        renderSignIn={() => <SubscriptionGuide kind="sign-in" visit={visit}>
          <Button variant="plain" title={t('Sign in with OpenDesign')} loading={busy} onClick={() => void action('login', reportOfferClick(visit, 'sign_in'))}>
            {t('Sign in now')}{!busy && <RiArrowRightUpLine size={12} />}
          </Button>
        </SubscriptionGuide>} />}
      {subscription ? <>
        <section className="om-settings-section"><div className="om-settings-row"><h2 className="om-subtitle">{t('Subscription & usage')}</h2>{signedIn && <Tooltip label={t('Refresh account')} wrap><Button size="xs" variant="ghost" className="motion-icon-button" aria-label={t('Refresh account')} disabled={refreshing} aria-busy={refreshing} onClick={() => void refresh.run('usage', refreshUsage)} icon={(refreshing ? <RiLoader4Line size={17} className={refreshing ? 'animate-spin motion-reduce:animate-none' : undefined} /> : <RiRefreshLine size={17} className={refreshing ? 'animate-spin motion-reduce:animate-none' : undefined} />)} /></Tooltip>}</div>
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
          {signedIn && account.billingUnavailable && <div className="om-settings-row"><p className="om-muted">{t(account.billingError?.status === 403 ? "The billing service declined this request. Open Manage subscription to check your plan in OpenDesign." : "Couldn't load your plan and balance. Account models are unaffected and can be used as usual.")}</p><Button size="sm" variant="ghost" className="om-button h-auto" disabled={refreshing} aria-busy={refreshing} onClick={() => void refresh.run('usage', refreshUsage)}>{refreshing ? <RiLoader4Line size={15} className={refreshing ? 'animate-spin motion-reduce:animate-none' : undefined} /> : <RiRefreshLine size={15} className={refreshing ? 'animate-spin motion-reduce:animate-none' : undefined} />}{t('Refresh')}</Button></div>}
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
  const { pending, run } = usePendingAction();
  const copy = usePendingAction();
  const creatingToken = pending === 'create';
  const [createdToken, setCreatedToken] = useState<{ token: string; name: string } | null>(null);

  async function loadTokens(manual = false) {
    if (!mounted.current) return;
    const request = ++latestRead.current;
    try {
      const response = await gatewayRequest<{ tokens: PersonalAccessTokenRecord[] }>('tokens');
      if (request !== latestRead.current) return;
      if (!Array.isArray(response.tokens)) throw new Error('Invalid token list');
      setTokens(response.tokens);
      setTokensError(false);
      if (manual) notify(t('Tokens refreshed'), 'info');
    } catch {
      if (request !== latestRead.current) return;
      setTokensError(true);
      if (manual) notify(t('Could not load personal access tokens.'), 'error');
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

  function submitToken(event: FormEvent) {
    event.preventDefault();
    void run('create', createToken);
  }

  async function createToken() {
    const trimmed = tokenName.trim();
    if (!trimmed) {
      notify(t('Enter a name for this token'), 'error');
      return;
    }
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
      if (!response.token) throw new Error('Missing token');
      setCreatedToken({ token: response.token, name: response.name ?? response.record?.name ?? trimmed });
      setTokenName('');
      await loadTokens();
      notify(t('Personal access token created'), 'info');
    } catch {
      notify(t('Could not create token'), 'error');
    }
  }

  async function revokeToken(id: string) {
    try {
      await gatewayRequest(`tokens/${encodeURIComponent(id)}`, 'DELETE');
      await loadTokens();
      notify(t('Token revoked'), 'info');
    } catch {
      notify(t('Could not revoke token'), 'error');
    }
  }

  async function copyCreatedToken() {
    if (!createdToken) return;
    try {
      if (!await copyTextToClipboard(createdToken.token)) throw new Error('Clipboard unavailable');
      notify(t('Token copied'), 'info');
    } catch {
      notify(t('Could not copy token'), 'error');
    }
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
            loading={pending === 'refresh' || (tokens === null && !tokensError)}
            disabled={pending !== null}
            onClick={() => void run('refresh', () => loadTokens(true))}
            icon={<RiRefreshLine size={17} />}
          />
        </Tooltip>
      </div>

      {createdToken && (
        <div className="om-card om-card-stack" role="status" data-pat-created="true">
          <div className="om-settings-row">
            <strong>{t('Copy your new token now')} · {createdToken.name}</strong>
            <div className="om-settings-actions">
              <Button size="sm" variant="ghost" className="om-button h-auto" data-primary icon={<RiFileCopyLine size={15} />} loading={copy.pending !== null} disabled={pending?.startsWith('revoke:')} onClick={() => void copy.run('copy', copyCreatedToken)}>
                {t('Copy token')}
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

      <form className="om-card om-card-stack" onSubmit={submitToken}>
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
          <Button size="sm" variant="ghost" className="om-button h-auto" data-primary type="submit" icon={<RiLockLine size={15} />} loading={creatingToken} disabled={pending !== null || copy.pending !== null || !tokenName.trim()}>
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
                loading={pending === `revoke:${item.id}`}
                disabled={pending !== null || copy.pending !== null}
                onClick={() => void run(`revoke:${item.id}`, () => revokeToken(item.id))}
              >
                {t(pending === `revoke:${item.id}` ? 'Revoking…' : 'Revoke')}
              </Button>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
