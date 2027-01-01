import { apiPath } from '../../../shared/public-base';
import { setObservabilityContext } from '@openmotion/observability/browser';
import { syncMotionTrackingIdentity } from './trackingIdentity';
import { setTrackingV2IdentityPending, trackV2ElementClicked, trackV2ElementViewed } from './trackingV2';
import { mapCreativePageToV2Page } from '../router/routeRegistry';
import { useV2RouteContext } from '../router/V2RouteContext';
import { sanitizeSnakeEnum } from '../../../tracking/v2/contract.ts';
import { usesHostedStudioAccount, useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { Button } from 'open-design-ui/button';
import { RemixIcon } from '../icons/RemixIcons';
import { Menu, MenuItem, MenuSeparator, MenuSubmenu, MenuRadioGroup, MenuRadioItem } from '../components/ui/Menu';
import { Skeleton } from '../components/ui/Skeleton';
import { Tooltip } from '../components/ui/Tooltip';
import { languages, useI18n, type Locale } from '../i18n/I18n';
import { setStudioTheme, useStudioThemePreference } from '../utils/studioTheme';
import { exportDesktopDiagnosticBundle, getDesktopBridge, isDesktopApp, openExternalUrl } from '../utils/platformHost';
import { useOdSilentSignInPending } from './odSilentSignIn';
import { signOutHostedAccount, syncHostedActiveWorkspace, useAccountSummary, type CloudWorkspaceSummary } from './AccountSettings';
import { buildTeamConsoleUrl } from './teamInvite';
import { startDirectAccountSignIn } from './directSignIn';
import { clickMethod, clickOption, trackStudioClick } from './editorTracking';
import type { CreativePage } from './exploreTracking';
import { send } from './reporting';
import { GitHubMark } from '../../../packages/design-system/react/GitHubMark';
import { OPENDESIGN_GITHUB_REPOSITORY, repositorySupportLinks } from './githubRepository';
import { openDesignLocalizedUrl, routerUrl, siteOrigin } from './navigationUrls';
import type { SettingsSection } from './workspacePageRouting';
import { useRequestSignout } from './unsentContent';
import type { MenuRootActions } from '@base-ui/react/menu';
import { useEffect, useRef } from 'react';
import { useToast } from '../hooks/useToast';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { isSigningOut, useSigningOut } from './hostedSignout';
import { mergedSignoutEnabled } from './odSessionChannel';
import { StartEntry } from './StartEntry';
import {
  AccountAvatar,
  BalanceMenuItem,
  UltraLowBalanceTopUpMenuItem,
  YearEndAccountMenuItem,
  planLabel,
  quotaShare,
  resolveHeaderBalanceStatus,
} from './BalanceEntry';
import { resolveWorkspaceBillingNotice } from './monetization/monetizationGateBus';
import balanceStyles from './BalanceEntry.module.css';
import { newCampaignEntryId, useBlackFridayActive } from './campaignAttribution';
import { useCheckoutReturnRefresh } from './entitlementAttribution';
import { markExternalCheckoutPending, useCloudWebMode } from './entitlementModalBus';
import { openPlansDialogWith } from './upgradeRouting';
import { isUltraPlanTier, normalizePlanTier } from './yearEndFlagships';
import { notifyProvidersChanged } from './useProviderDirectory';
import {
  configureWorkspaceSwitchDraftStorage,
  confirmWorkspaceSwitchIfDirty,
} from '../../../shared/workspace-switch-guard';

if (typeof window !== 'undefined') {
  configureWorkspaceSwitchDraftStorage({
    read: (key) => {
      try {
        return window.sessionStorage?.getItem(key) ?? null;
      } catch {
        return null;
      }
    },
    write: (key, value) => {
      try {
        if (value === null) window.sessionStorage?.removeItem(key);
        else window.sessionStorage?.setItem(key, value);
      } catch {
        // Best-effort persistence in standalone Studio.
      }
    },
  });
}
import { preloadWorkspacePage } from '../router/lazyPages';
import { useOptionalWorkspaceChrome } from './WorkspaceChromeContext';
import { canInviteWorkspaceMembers } from './workspaceInvite';
import { navigateWorkspaceHistory } from '../utils/workspaceHistory';
import { studioPathname } from '../utils/publicBase';
import { RiAddLine, RiArrowRightSLine, RiCodeSSlashLine, RiComputerLine, RiDownload2Line, RiGlobalLine, RiGroupLine, RiHistoryLine, RiLink, RiLoginBoxLine, RiMore2Line, RiPaletteLine, RiPlugLine, RiQuestionLine, RiRefreshLine, RiSettings3Line, RiShareForwardLine, RiSparklingLine, RiStackLine, RiSunLine, RiUser3Line, RiUserAddLine } from 'open-design-ui/icons';

/**
 * Resolve a safe workspace-level destination when switching workspaces from a
 * workspace-scoped entity route (e.g. `/agent/<chatId>`, `/design/projects/<id>`,
 * `/editor/<id>`) so the app exits the previous workspace's entity cleanly instead
 * of refetching it under the new workspace and showing a load failure (OPEND-8451).
 */
export function workspaceSwitchExitHref(href: string): string | null {
  try {
    const url = new URL(href, 'http://localhost');
    const path = studioPathname(url.pathname).replace(/\/+$/, '') || '/';
    if (/^\/agent\/.+/.test(path)) return '/agent';
    if (/^\/(?:studios\/)?design\/projects\/.+/.test(path)) return '/studios/design';
    if (/^\/editor\/.+/.test(path)) return '/studios/motion';
    if (/^\/assets\/.+/.test(path)) return '/assets';
    if (/^\/scenarios\/[^/]+\/.+/.test(path)) return '/studios/ads';
    if (/^\/studios\/tv\/.+/.test(path)) return '/studios/tv';
    if (path === '/studios/game' && (url.searchParams.has('game') || url.searchParams.has('project'))) {
      return '/studios/game';
    }
    if (url.searchParams.has('chat')) return '/agent';
    if (url.searchParams.has('designProject')) return '/studios/design';
    if (url.searchParams.has('project') || /^#project\/.+/.test(url.hash)) return '/explore';
    return null;
  } catch {
    return null;
  }
}

/**
 * Read and consume a one-shot `?workspaceId=<id>` handoff parameter on top-level
 * Studio entry routes (e.g. from AMR's workspace invite landing page, OPEND-8687)
 * so already-signed-in Studio sessions switch to the newly joined workspace cleanly.
 */
export function readWorkspaceHandoffTarget(
  href: string,
): { requestedWorkspaceId: string; cleanHref: string } | null {
  try {
    const url = new URL(href, 'http://localhost');
    const raw = url.searchParams.get('workspaceId')?.trim() ?? '';
    if (!raw || raw.length > 128) return null;
    const internalPath = (url.pathname.replace(/^\/studio(?=\/|$)/, '') || '/').replace(/\/+$/, '') || '/';
    const normalizedForExit = new URL(`${internalPath}${url.search}${url.hash}`, url.origin).href;
    const embed = url.searchParams.get('embed');
    if (
      internalPath === '/oauth' ||
      internalPath.startsWith('/oauth/') ||
      internalPath === '/opentv-app' ||
      internalPath.startsWith('/opentv-app/') ||
      embed === '1' ||
      embed === 'studio' ||
      workspaceSwitchExitHref(normalizedForExit) !== null
    ) {
      return null;
    }
    url.searchParams.delete('workspaceId');
    return {
      requestedWorkspaceId: raw,
      cleanHref: `${url.pathname}${url.search}${url.hash}`,
    };
  } catch {
    // fail-open: malformed URL cannot carry a valid workspace handoff parameter.
    return null;
  }
}

let activeWorkspaceHandoffKey: string | null = null;

async function workspaceAccessRevoked(workspaceId: string, signal: AbortSignal) {
  try {
    // An explicit selection checks membership without changing the session's active workspace.
    const response = await fetch(apiPath('/auth/me'), {
      headers: { 'X-OpenMotion-Workspace-Id': workspaceId },
      cache: 'no-store', redirect: 'error', signal,
    });
    if (response.status !== 403) return false;
    const failure = await response.json();
    // WORKSPACE_FORBIDDEN also covers an unverifiable upstream selection.
    return failure.code === 'WORKSPACE_FORBIDDEN' && (
      failure.error === 'Workspace membership not found.' ||
      failure.error === 'You do not have access to the requested workspace.'
    );
  } catch {
    // Keep the draft covered until a later refresh can verify access.
    return false;
  }
}

const themeLabels = { light: 'Light', dark: 'Dark', system: 'System' } as const;
/** Plans with nothing above them: the account menu shows no upgrade for these. Legacy `go max` / `go_max` count as Max. */
const TOP_PLANS = new Set(['max', 'ultra', 'team', 'enterprise']);

export function WorkspaceUtilityActions({ openSettings }: { openSettings: (section: SettingsSection) => void }) {
  const { t } = useI18n();
  const modelProvidersEnabled = useCloudFeatureEnabled('modelProviders');
  const item = (label: string, icon: string, action: () => void) => (
    <Tooltip label={t(label)} side="top">
      <Button size="xs" variant="ghost" className="motion-icon-button" aria-label={t(label)} onPointerEnter={() => preloadWorkspacePage('settings')} onFocus={() => preloadWorkspacePage('settings')} onClick={action} icon={<RemixIcon name={icon} size={18} />} />
    </Tooltip>
  );
  return <nav className="motion-sidebar-utilities" aria-label={t('Application navigation')}>
    {item('Settings', 'settings-3-line', () => openSettings('general'))}
    {modelProvidersEnabled && item('Model providers', 'brain-line', () => openSettings('providers'))}
    {item('Help', 'question-line', () => openSettings('help'))}
  </nav>;
}

export function ApplicationAccountMenu({
  settings,
  openSettings,
  trackingPage,
  sessionLinks = false,
  variant = 'header',
}: {
  settings: SettingsSection | null;
  openSettings: (section: SettingsSection) => void;
  trackingPage?: CreativePage;
  sessionLinks?: boolean;
  variant?: 'header' | 'sidebar';
}) {
  const { t, locale, setLocale } = useI18n();
  const routerHref = sessionLinks ? routerUrl(locale) : null;
  const brandKitEnabled = useCloudFeatureEnabled('brandKit');
  const desktopApp = isDesktopApp();
  const chrome = useOptionalWorkspaceChrome();
  const silentSignInPending = useOdSilentSignInPending();
  const { account, error, refresh } = useAccountSummary();
  const cloudWeb = useCloudWebMode();
  const showGuestAvatar = usesHostedStudioAccount(cloudWeb) && account?.state === 'signed-out';
  useEffect(() => {
    if (!account?.authMode) {
      setTrackingV2IdentityPending(true);
      return;
    }
    setObservabilityContext({
      userId: account.state === 'signed-in' ? (account.userId ?? null) : null,
      workspaceId: account.activeWorkspace?.id ?? null,
      workspaceRole: account.activeWorkspace?.role ?? null,
      authMode: account.authMode ?? null,
    });
    syncMotionTrackingIdentity({
      signedIn: account.state === 'signed-in',
      userId: account.state === 'signed-in' ? (account.appUserId ?? account.userId ?? null) : null,
      workspaceId: account.activeWorkspace?.externalWorkspaceId ?? account.activeWorkspace?.id ?? null,
      workspaceRole: account.activeWorkspace?.role ?? null,
      planTier: account.state === 'signed-in' && !account.billingUnavailable ? (account.plan ?? null) : null,
    });
  }, [account]);
  const theme = useStudioThemePreference();
  const accountState = account?.state, previousState = useRef<string | undefined>(undefined);
  // A header sign-in finishes in the browser: announce it here, since Settings > Account is not open to do so.
  useEffect(() => {
    if (previousState.current === 'authorizing' && accountState === 'signed-in') { notifyProvidersChanged(); window.dispatchEvent(new Event('motion:account-changed')); }
    // A header sign-in that fails in the background shows its reason and recovery on Settings > Account.
    if (previousState.current === 'authorizing' && accountState !== 'signed-in' && account?.errorCode && trackingPage) openSettings('account');
    previousState.current = accountState;
  }, [accountState, account?.errorCode, trackingPage, openSettings]);
  // Plan and balance load once per sign-in, not again on every SPA route.
  const showAccountBilling = Boolean(trackingPage);
  const pendingReturnRefreshRef = useRef(false);
  const lastForcedReturnAtRef = useRef(0);
  useEffect(() => { if (showAccountBilling && accountState === 'signed-in') void refresh(true, true); }, [showAccountBilling, accountState, refresh]);
  // Top-ups and AMR team/member changes happen in another browser tab: read a fresh account &
  // workspace directory when returning from blur/hidden or an AMR console handoff (ODC-48).
  useEffect(() => {
    if (!showAccountBilling || accountState !== 'signed-in') return;
    const onLeave = () => { pendingReturnRefreshRef.current = true; };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        pendingReturnRefreshRef.current = true;
        return;
      }
      onReturn();
    };
    const onReturn = () => {
      if (document.visibilityState !== 'visible') return;
      if (pendingReturnRefreshRef.current) {
        pendingReturnRefreshRef.current = false;
        const now = Date.now();
        if (now - lastForcedReturnAtRef.current >= 1_000) {
          lastForcedReturnAtRef.current = now;
          void refresh(true, false);
          return;
        }
      }
      void refresh(true, true);
    };
    window.addEventListener('blur', onLeave);
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('blur', onLeave);
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [showAccountBilling, accountState, refresh]);
  const userName = account?.user?.name?.trim() || account?.user?.email?.trim() || t('Account');
  const avatarSeed = account?.user?.name?.trim() || account?.user?.email?.trim() || account?.userId || t('Account');
  const avatarUrl = account?.user?.avatarUrl ?? null;
  const merged = mergedSignoutEnabled();
  const signingOut = useSigningOut();
  const toast = useToast();
  const requestSignout = useRequestSignout();
  const avatar = useRef<HTMLButtonElement>(null);
  const menu = useRef<MenuRootActions>(null);
  async function signOut() {
    if (isSigningOut()) return;
    try {
      await signOutHostedAccount({ account });
    } catch {
      if (merged) toast.showToast(t('Sign-out failed. Please try again.'), 'error');
      else openSettings('account');
    }
  }

  const signedIn = account?.state === 'signed-in';
  const activeWorkspace = signedIn ? account?.activeWorkspace ?? null : null;
  const workspaces = signedIn ? (account?.workspaces ?? (activeWorkspace ? [activeWorkspace] : [])) : [];
  const canInviteMembers = Boolean(activeWorkspace) && canInviteWorkspaceMembers(signedIn, activeWorkspace);
  const lastWorkspace = useRef<{
    id: string; userId?: string; retained?: { href: string; id: string };
  } | null>(null);
  const manualSwitchInFlightRef = useRef(false);
  useEffect(() => {
    const currentId = activeWorkspace?.id ?? null;
    if (!signedIn || !currentId) {
      lastWorkspace.current = null;
      return;
    }
    const previous = lastWorkspace.current;
    lastWorkspace.current = { id: currentId, userId: account?.userId };
    if (!previous || manualSwitchInFlightRef.current) return;
    const href = window.location.href;
    const ownerId = previous.retained?.href === href ? previous.retained.id : previous.id;
    if (ownerId === currentId) return;
    const exitHref = workspaceSwitchExitHref(href);
    const sameUser = account?.userId === previous.userId;
    if (sameUser) {
      if (!exitHref) return;
      lastWorkspace.current.retained = { href, id: ownerId };
      if (account?.workspaces?.some(ws => ws.id === ownerId)) return;
    }
    const controller = new AbortController();
    void (async () => {
      if (sameUser && !await workspaceAccessRevoked(ownerId, controller.signal)) return;
      if (controller.signal.aborted || window.location.href !== href || manualSwitchInFlightRef.current) return;
      if (exitHref) {
        await navigateWorkspaceHistory(exitHref, true);
      }
      window.dispatchEvent(new Event('motion:account-changed'));
      notifyProvidersChanged();
    })();
    return () => controller.abort();
  }, [signedIn, activeWorkspace?.id, account?.userId, account?.workspaces]);
  const performWorkspaceSwitch = async (
    workspaceId: string,
    options: { expectedWorkspaceId?: string; isHandoff?: boolean } = {},
  ) => {
    manualSwitchInFlightRef.current = true;
    try {
      // Single authoritative session write with CAS guard against concurrent cross-tab switches
      // (OPEND-8266 review #01, decoupled at `/api/account/*` per architecture review 2/3).
      // Design resolves the same om_session via Contract 1 automatically.
      const res = await fetch(apiPath('/api/account/workspaces/switch'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspaceId,
          ...(options.expectedWorkspaceId ? { expectedWorkspaceId: options.expectedWorkspaceId } : {}),
        }),
      });
      if (res.status === 409) {
        // Another tab won the race (0 rows updated): exit any stale workspace-scoped entity route
        // first, then re-read the real active workspace without broadcasting a false switch success.
        const conflict = (await res.json().catch(() => null)) as { activeWorkspace?: CloudWorkspaceSummary | null } | null;
        const exitHref = typeof window !== 'undefined' ? workspaceSwitchExitHref(window.location.href) : null;
        if (exitHref) {
          await navigateWorkspaceHistory(exitHref, true);
        }
        if (conflict?.activeWorkspace?.id) {
          lastWorkspace.current = { id: conflict.activeWorkspace.id, userId: account?.userId };
          syncHostedActiveWorkspace(conflict.activeWorkspace);
        }
        window.dispatchEvent(new Event('motion:account-resync'));
        return;
      }
      if (!res.ok) {
        // Stale/removed team clicked (403/404): refresh account state so removed team disappears and UI recovers.
        // For URL handoff (?workspaceId=...), fail open quietly without looping.
        manualSwitchInFlightRef.current = false;
        if (!options.isHandoff) void refresh(true, true);
        return;
      }
      const payload = (await res.json().catch(() => null)) as { activeWorkspace?: CloudWorkspaceSummary | null } | null;
      const nextWorkspace = payload?.activeWorkspace?.id
        ? payload.activeWorkspace
        : workspaces.find(w => w.id === workspaceId) ?? null;
      // Leave any workspace-scoped entity route (/agent/<id>, /design/projects/<id>, etc.) BEFORE
      // updating the hosted workspace identity so mounted pages never refetch old-workspace IDs
      // and return 404 under the new workspace (OPEND-8451).
      const exitHref = typeof window !== 'undefined' ? workspaceSwitchExitHref(window.location.href) : null;
      if (exitHref) {
        await navigateWorkspaceHistory(exitHref, true);
      }
      if (nextWorkspace) {
        lastWorkspace.current = { id: nextWorkspace.id, userId: account?.userId };
        syncHostedActiveWorkspace(nextWorkspace);
        if (options.isHandoff && !workspaces.some(w => w.id === nextWorkspace.id)) {
          void refresh(true, true);
        }
      }
      window.dispatchEvent(new Event('motion:account-changed'));
      notifyProvidersChanged();
    } catch {
      // Keep menu resilient on transient network errors.
    } finally {
      manualSwitchInFlightRef.current = false;
    }
  };
  const performWorkspaceSwitchRef = useRef(performWorkspaceSwitch);
  performWorkspaceSwitchRef.current = performWorkspaceSwitch;
  useEffect(() => {
    if (!signedIn || !activeWorkspace?.id || typeof window === 'undefined') return;
    const handoff = readWorkspaceHandoffTarget(window.location.href);
    if (!handoff) return;
    const { requestedWorkspaceId, cleanHref } = handoff;
    // Strip ?workspaceId immediately so reloads never re-trigger and sibling chrome mounts see it consumed.
    window.history.replaceState(window.history.state, '', cleanHref);
    if (
      activeWorkspace.id === requestedWorkspaceId ||
      activeWorkspace.externalWorkspaceId === requestedWorkspaceId
    ) {
      return;
    }
    const handoffKey = `${account?.userId ?? ''}:${requestedWorkspaceId}`;
    if (activeWorkspaceHandoffKey === handoffKey) return;
    activeWorkspaceHandoffKey = handoffKey;
    void performWorkspaceSwitchRef.current(requestedWorkspaceId, {
      expectedWorkspaceId: activeWorkspace.id,
      isHandoff: true,
    }).finally(() => {
      if (activeWorkspaceHandoffKey === handoffKey) activeWorkspaceHandoffKey = null;
    });
  }, [signedIn, account?.userId, activeWorkspace?.id, activeWorkspace?.externalWorkspaceId]);
  const switchWorkspace = async (workspaceId: string, _externalWorkspaceId?: string | null) => {
    if (!workspaceId || workspaceId === activeWorkspace?.id) return;
    if (!confirmWorkspaceSwitchIfDirty(locale.toLowerCase().startsWith('zh'))) return;
    trackV2ElementClicked({ ...v2RouteFields, area: 'user_menu', element: 'section_select', option_value: 'other' });
    await performWorkspaceSwitch(workspaceId, { expectedWorkspaceId: activeWorkspace?.id });
  };
  const openTeamConsole = (intent: 'members' | 'invite' | 'create') => {
    const element =
      intent === 'create'
        ? 'create_workspace'
        : intent === 'members'
          ? 'manage_members'
          : 'invite_teammates';
    trackV2ElementClicked({
      ...v2RouteFields,
      area: 'user_menu',
      element,
      nav_target: 'external',
      option_value: element,
    });
    const href = buildTeamConsoleUrl(account, intent, { source: 'user_menu' });
    if (href) {
      pendingReturnRefreshRef.current = true;
      window.open(href, '_blank', 'noopener,noreferrer');
      return;
    }
    openSettings('account');
  };
  const onAccountMenuOpenChange = (isOpen: boolean) => {
    if (!isOpen || !signedIn) return;
    if (cloudWeb && showAccountBilling) void refresh(true, false);
    if (workspaces.length > 0) {
      trackV2ElementViewed(
        { ...v2RouteFields, area: 'user_menu', element: 'create_workspace' },
        { viewKey: `user_menu:create_workspace:${v2RouteFields.page}` },
      );
    }
    if (canInviteMembers) {
      trackV2ElementViewed(
        { ...v2RouteFields, area: 'user_menu', element: 'manage_members' },
        { viewKey: `user_menu:manage_members:${v2RouteFields.page}` },
      );
      trackV2ElementViewed(
        { ...v2RouteFields, area: 'user_menu', element: 'invite_teammates' },
        { viewKey: `user_menu:invite_teammates:${v2RouteFields.page}` },
      );
    }
  };
  const balance = signedIn && !account.billingUnavailable && account.balance != null ? account.balance : null;
  const quota = signedIn ? account.quota : undefined, share = quotaShare(quota);
  const balanceStatus = signedIn && !account.billingUnavailable
    ? resolveHeaderBalanceStatus({ balance, quota, plan: account.plan })
    : null;
  const planText = signedIn && account.plan && !account.billingUnavailable ? planLabel(account.plan, t) : null;
  const campaignActive = useBlackFridayActive();
  const billingAvailable = signedIn && !account.billingUnavailable;
  const isTeamNonOwner = signedIn && resolveWorkspaceBillingNotice(account).isTeamNonOwner;
  const isUltra = billingAvailable && isUltraPlanTier(account.plan);
  const lowBalanceUrgency = Boolean(balanceStatus?.low);
  const showYearEndMenuItem = !isTeamNonOwner && billingAvailable && !isUltra && (campaignActive || lowBalanceUrgency);
  const showUltraLowTopUp = !isTeamNonOwner && isUltra && lowBalanceUrgency;
  // Touchpoint 06 outcome: the menu row is gone by the time the visitor returns from checkout, so the chrome listens.
  // Cloud Web has no local account refresh: the hosted checkout return is followed through markExternalCheckoutPending.
  const markYearEndCheckoutReturn = useCheckoutReturnRefresh(trackingPage ?? 'explore', 'header_pricing',
    { modality: 'all' }, { enabled: Boolean(trackingPage) && showYearEndMenuItem && !cloudWeb });
  // A known plan below the top tier gets a plain Upgrade row outside campaigns; during campaigns YearEndAccountMenuItem owns the offer.
  const normalizedPlanTier = planText !== null ? normalizePlanTier(account!.plan) : undefined;
  const normalizedPlanRaw = planText !== null ? account!.plan!.trim().toLowerCase().replace(/^go[ _]/, '') : '';
  const canUpgrade = !isTeamNonOwner && !showYearEndMenuItem && planText !== null && !TOP_PLANS.has(normalizedPlanRaw) && !(normalizedPlanTier && TOP_PLANS.has(normalizedPlanTier));

  const routeCtx = useV2RouteContext({ page: mapCreativePageToV2Page(trackingPage) });
  if (variant === 'header' && trackingPage && !signedIn) {
    // A guest hint can arrive before silent sign-in finishes checking the session.
    if (silentSignInPending || (!account && !error)) {
      return <Skeleton className="shrink-0 rounded-full" style={{ width: 'var(--motion-space-64)', height: 'var(--motion-control-sm)' }} />;
    }
    if (!account) {
      return <Button variant="plain" type="button" className="om-header-action" onClick={() => void refresh()}>{t('Retry')}</Button>;
    }
    return <StartEntry account={account} trackingPage={trackingPage} openAccount={() => openSettings('account')} />;
  }
  const v2RouteFields = {
    page: routeCtx.page,
    ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
  };
  const menuBody = (
    <>
      <MenuItem onClick={() => {
        trackV2ElementClicked({ ...v2RouteFields, area: 'user_menu', element: 'manage_subscription', nav_target: 'account' });
        if (trackingPage) send('ui_click', { page_name: trackingPage, area: 'header', element: 'open_subscription' });
        openSettings('subscription');
      }}><span className="om-menu-label"><RiUser3Line size={16} /><span className={balanceStyles.identity}><strong data-clarity-mask="true">{userName}</strong>{planText && <span className={balanceStyles.plan}>{planText}</span>}</span><RiArrowRightSLine className="om-menu-external" size={14} /></span></MenuItem>
      {chrome?.openProfile && (
        <MenuItem onClick={() => { chrome.openProfile?.('links'); }}>
          <span className="om-menu-label"><RiLink size={16} />{t('My Profile & Links')}</span>
        </MenuItem>
      )}
      {canUpgrade && <MenuItem className="om-account-upgrade" onClick={() => {
        const entryId = newCampaignEntryId();
        trackV2ElementClicked({ ...v2RouteFields, area: 'user_menu', element: 'upgrade', hook_id: 'plan_tier_gate', nav_target: 'pricing', entry_id: entryId });
        if (trackingPage) send('ui_click', { page_name: trackingPage, area: 'header', element: 'open_upgrade', entry_id: entryId });
        if (cloudWeb) markExternalCheckoutPending('header_pricing', entryId, { studioId: 'account_menu' });
        void openPlansDialogWith({ hookId: 'header_pricing', entryId, studioId: 'account_menu', modality: 'all', billing: 'plan' })
          .catch(() => openSettings('subscription'));
      }}><span className="om-menu-label"><RiSparklingLine size={16} />{t('Upgrade')}</span></MenuItem>}
      {(balance !== null || share !== null) && <BalanceMenuItem balance={balance} quota={quota} plan={account?.plan} trackingPage={trackingPage} openUsage={() => openSettings('subscription')} />}
      {showYearEndMenuItem && <YearEndAccountMenuItem plan={account.plan} billingInterval={account.billingInterval} share={share} balance={balance} trackingPage={trackingPage} onCheckout={markYearEndCheckoutReturn} />}
      {showUltraLowTopUp && <UltraLowBalanceTopUpMenuItem trackingPage={trackingPage} />}
      <MenuSeparator />
      <MenuItem
        render={<a href={`${siteOrigin()}/cloud/api-keys`} target="_blank" rel="noopener noreferrer" />}
        onClick={() => trackV2ElementClicked({ ...v2RouteFields, area: 'user_menu', element: 'nav_item', nav_target: 'api_keys' })}
      ><span className="om-menu-label"><RiCodeSSlashLine size={16} />{t('Get API')}</span></MenuItem>
      <MenuItem
        render={<a href={`${siteOrigin()}/cloud/dashboard`} target="_blank" rel="noopener noreferrer" />}
        onClick={() => trackV2ElementClicked({ ...v2RouteFields, area: 'user_menu', element: 'nav_item', nav_target: 'console' })}
      ><span className="om-menu-label"><RiComputerLine size={16} />{t('Console')}</span></MenuItem>
      <MenuItem
        render={<a href={openDesignLocalizedUrl(locale, '/affiliates/')} target="_blank" rel="noopener noreferrer" />}
        onClick={() => trackV2ElementClicked({ ...v2RouteFields, area: 'user_menu', element: 'nav_item', nav_target: 'affiliates' })}
      ><span className="om-menu-label"><RiShareForwardLine size={16} />{t('Affiliate Program')}</span></MenuItem>
      {brandKitEnabled && <MenuItem onClick={() => openSettings('brand-kit')}><span className="om-menu-label"><RiPaletteLine size={16} />{t('Brand Kit')}</span></MenuItem>}
      {signedIn && (workspaces.length > 0 || canInviteMembers) && (
        <>
          <MenuSeparator />
          {workspaces.length > 0 && (
            <MenuSubmenu
              aria-label={t('Workspace')}
              className="om-account-submenu om-selection-panel om-menu-panel"
              label={<span className="om-menu-label"><RiStackLine size={16} />{t('Workspace')}</span>}
              detail={activeWorkspace?.name ?? workspaces[0]?.name}
            >
              <MenuRadioGroup value={activeWorkspace?.id ?? workspaces[0]?.id ?? ''}>
                {workspaces.map(ws => {
                  const typeLabel = ws.workspaceType === 'team' ? t('Team') : ws.workspaceType === 'personal' ? t('Personal') : null;
                  const roleLabel = ws.role === 'owner'
                    ? t('Owner')
                    : ws.role === 'admin'
                      ? t('Admin')
                      : ws.role === 'viewer'
                        ? t('Viewer')
                        : ws.role === 'editor'
                          ? t('Member')
                          : null;
                  const meta = [typeLabel, roleLabel].filter(Boolean).join(' · ');
                  return (
                    <MenuRadioItem
                      key={ws.id}
                      value={ws.id}
                      closeOnClick
                      onClick={() => void switchWorkspace(ws.id)}
                    >
                      <span className={balanceStyles.workspaceMenuRow}>
                        <span className={balanceStyles.workspaceMenuName}>{ws.name}</span>
                        {meta && (
                          <span
                            data-testid={`workspace-menu-meta-${ws.id}`}
                            className={balanceStyles.workspaceMenuMeta}
                          >
                            {meta}
                          </span>
                        )}
                      </span>
                    </MenuRadioItem>
                  );
                })}
              </MenuRadioGroup>
              <MenuSeparator />
              <MenuItem onClick={() => openTeamConsole('create')}>
                <span className="om-menu-label">
                  <RiAddLine size={16} />
                  {t('Create workspace')}
                </span>
              </MenuItem>
            </MenuSubmenu>
          )}
          {canInviteMembers && (
            <>
              <MenuItem onClick={() => openTeamConsole('members')}>
                <span className="om-menu-label">
                  <RiGroupLine size={16} />
                  {t('Members')}
                </span>
              </MenuItem>
              <MenuItem onClick={() => openTeamConsole('invite')}>
                <span className="om-menu-label">
                  <RiUserAddLine size={16} />
                  {t('Invite members')}
                </span>
              </MenuItem>
            </>
          )}
        </>
      )}
      <MenuSeparator />
      <MenuItem onClick={() => openSettings('mcp')}>
        <span className="om-menu-label">
          <RiPlugLine size={16} />
          {t('MCP · Connect Agent')}
        </span>
      </MenuItem>
      <MenuItem onClick={() => openSettings('general')}><span className="om-menu-label"><RiSettings3Line size={16} />{t('Settings')}</span></MenuItem>
      <MenuSubmenu aria-label={t('Appearance')} className="om-account-submenu om-selection-panel om-menu-panel" label={<span className="om-menu-label"><RiSunLine size={16} />{t('Appearance')}</span>} detail={t(themeLabels[theme])}>
        <MenuRadioGroup value={theme}>
          {(['light', 'dark', 'system'] as const).map(value => (
            <MenuRadioItem key={value} value={value} closeOnClick onClick={event => {
              if (theme === value) return;
              trackV2ElementClicked({ ...v2RouteFields, area: 'user_menu', element: 'toggle_theme', option_value: sanitizeSnakeEnum(value) });
              trackStudioClick('settings', 'theme_toggle', undefined, clickMethod(event), clickOption(value));
              setStudioTheme(value);
            }}>
              {t(themeLabels[value])}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuSubmenu>
      <MenuSubmenu aria-label={t('Language')} className="om-account-submenu om-selection-panel om-menu-panel" label={<span className="om-menu-label"><RiGlobalLine size={16} />{t('Language')}</span>} detail={languages.find(language => language.locale === locale)?.label}>
        <MenuRadioGroup value={locale} onValueChange={value => setLocale(value as Locale)}>{languages.map(language => <MenuRadioItem key={language.locale} value={language.locale} closeOnClick>{language.label}</MenuRadioItem>)}</MenuRadioGroup>
      </MenuSubmenu>
      <MenuSeparator />
      {routerHref && <MenuItem
        render={<a href={routerHref} target="_blank" rel="noopener noreferrer" />}
        onClick={event => {
          trackV2ElementClicked({ ...v2RouteFields, area: 'user_menu', element: 'nav_item', nav_target: 'router' });
          if (desktopApp) {
            event.preventDefault();
            void openExternalUrl(routerHref);
          }
        }}
      ><span className="om-menu-label">{t('Router')}</span></MenuItem>}
      {sessionLinks && <MenuItem
        render={<a href={OPENDESIGN_GITHUB_REPOSITORY} target="_blank" rel="noopener noreferrer" />}
        onClick={() => trackV2ElementClicked({ ...v2RouteFields, area: 'user_menu', element: 'github_link', nav_target: 'external' })}
      ><span className="om-menu-label"><GitHubMark />GitHub</span></MenuItem>}
      <MenuItem
        render={<a href={openDesignLocalizedUrl(locale, '/updates/')} target="_blank" rel="noopener noreferrer" />}
      ><span className="om-menu-label"><RiHistoryLine size={16} />{t("What's new")}</span></MenuItem>
      {repositorySupportLinks.map(link => <MenuItem key={link.href} render={<a href={link.href} target="_blank" rel="noopener noreferrer" />}><span className="om-menu-label"><RemixIcon name={link.icon} size={16} />{t(link.label)}</span></MenuItem>)}
      <MenuItem
        render={<a href={openDesignLocalizedUrl(locale, '/help/')} target="_blank" rel="noopener noreferrer" />}
        onClick={() => trackV2ElementClicked({ ...v2RouteFields, area: 'user_menu', element: 'nav_item', nav_target: 'help' })}
      ><span className="om-menu-label"><RiQuestionLine size={16} />{t('Help')}</span></MenuItem>
      {desktopApp && (
        <>
          <MenuItem onClick={() => { void getDesktopBridge()?.checkForUpdates(); openSettings('about'); }}>
            <span className="om-menu-label"><RiRefreshLine size={16} />{t('Check for updates')}</span>
          </MenuItem>
          <MenuItem onClick={() => { void exportDesktopDiagnosticBundle(); }}>
            <span className="om-menu-label"><RiDownload2Line size={16} />{t('Export diagnostic logs')}</span>
          </MenuItem>
        </>
      )}
      {account?.authMode === 'oidc' && signedIn && (
        <>
          <MenuSeparator />
          <MenuItem closeOnClick={!merged} disabled={signingOut} aria-busy={signingOut} onClick={() => requestSignout(avatar.current, signOut, () => menu.current?.close())}>
            <span className="om-menu-label"><RiLoginBoxLine size={16} style={{ transform: 'scaleX(-1)' }} />{signingOut ? t('Signing out…') : t('Sign out')}</span>
          </MenuItem>
        </>
      )}
    </>
  );

  const avatarGlyph = signedIn ? (
    <AccountAvatar
      initial={userName}
      seed={avatarSeed}
      avatarUrl={avatarUrl}
      share={balanceStatus ? balanceStatus.ringShare : share}
      low={balanceStatus?.low}
      depleted={balanceStatus?.depleted}
    />
  ) : silentSignInPending ? (
    <span className="ui-skeleton om-avatar-skeleton" data-testid="od-silent-signin-avatar" />
  ) : (
    <>
      <RiUser3Line className="om-default-avatar-icon om-default-avatar-icon-outline" size={14} />
      <svg className="om-default-avatar-icon om-default-avatar-icon-solid" width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20 22H4V20C4 17.2386 6.23858 15 9 15H15C17.7614 15 20 17.2386 20 20V22ZM12 13C8.68629 13 6 10.3137 6 7C6 3.68629 8.68629 1 12 1C15.3137 1 18 3.68629 18 7C18 10.3137 15.3137 13 12 13Z" /></svg>
    </>
  );

  if (variant === 'sidebar') {
    if (trackingPage && account && account.state !== 'signed-in' && !silentSignInPending && !showGuestAvatar) {
      return (
        <div className="om-app-sidebar-auth-row">
          <div className="om-app-sidebar-start-wrap">
            <StartEntry account={account} trackingPage={trackingPage} openAccount={() => openSettings('account')} />
          </div>
          <Menu
            tooltip={t('Account menu')}
            modal={false}
            side="top"
            align="end"
            aria-label={t('Account menu')}
            className="om-account-menu om-selection-panel om-menu-panel"
            trigger={
              <Button size="xs"
                variant="ghost"
                type="button"
                className="om-app-sidebar-account-more"
                aria-label={t('Account menu')}
                onPointerEnter={() => preloadWorkspacePage('settings')}
                onFocus={() => preloadWorkspacePage('settings')}
                icon={<RiSettings3Line size={16} />}
              />
            }
          >
            {menuBody}
          </Menu>
        </div>
      );
    }

    if (showGuestAvatar) {
      return (
        <>
          <StudioToastViewport {...toast} />
          <Button
            variant="plain"
            type="button"
            className="om-nav-item om-account-trigger om-app-sidebar-guest-btn"
            aria-label={t('Sign in')}
            title={t('Sign in')}
            onClick={() => {
              trackV2ElementClicked({
                ...v2RouteFields,
                area: 'sidebar',
                element: 'sign_in',
                hook_id: 'header_signin',
                nav_target: 'account',
              });
              if (trackingPage) send('ui_click', { page_name: trackingPage, area: 'sidebar', element: 'sign_in' });
              void startDirectAccountSignIn('header_signin', () => openSettings('account'));
            }}
          >
            <span className="om-avatar" aria-hidden="true">
              {avatarGlyph}
            </span>
          </Button>
        </>
      );
    }

    return (<>
      <StudioToastViewport {...toast} />
      <Menu
        actionsRef={menu}
        modal={false}
        side="top"
        align="start"
        onOpenChange={onAccountMenuOpenChange}
        aria-label={t('Account menu')}
        className="om-account-menu om-selection-panel om-menu-panel"
        trigger={
          <Button
            ref={avatar}
            variant="plain"
            type="button"
            className="om-nav-item om-account-trigger om-app-sidebar-account-btn"
            aria-current={settings === 'account' || settings === 'subscription' ? 'page' : undefined}
            aria-label={t('Account menu')}
            onPointerEnter={() => preloadWorkspacePage('settings')}
            onFocus={() => preloadWorkspacePage('settings')}
          >
            <span className="om-avatar" aria-hidden="true" data-round={signedIn || silentSignInPending || undefined}>
              {avatarGlyph}
            </span>
            <span className="om-app-sidebar-account-copy">
              <strong data-clarity-mask="true">{userName}</strong>
              {planText && <small>{planText}</small>}
            </span>
            <RiMore2Line size={14} className="om-app-sidebar-account-chevron" />
          </Button>
        }
      >
        {menuBody}
      </Menu>
    </>);
  }

  const headerTooltip = signedIn && share !== null
    ? `${t('Plan quota')} · ${t('Remaining')} ${Math.round(share * 100)}%`
    : t('Account menu');
  return <>
    <StudioToastViewport {...toast} />
    <Menu actionsRef={menu} tooltip={headerTooltip} modal={false} side="bottom" align="end" onOpenChange={onAccountMenuOpenChange} aria-label={t('Account menu')} className="om-account-menu om-selection-panel om-menu-panel" trigger={<Button ref={avatar} variant="plain" type="button" className="om-nav-item om-account-trigger" data-low={balanceStatus?.low ? 'true' : undefined} aria-current={settings === 'account' || settings === 'subscription' ? 'page' : undefined} aria-label={t('Account menu')} onPointerEnter={() => preloadWorkspacePage('settings')} onFocus={() => preloadWorkspacePage('settings')}><span className="om-avatar" aria-hidden="true" data-round={signedIn || silentSignInPending || undefined}>{avatarGlyph}</span></Button>}>
      {menuBody}
    </Menu>
  </>;
}
