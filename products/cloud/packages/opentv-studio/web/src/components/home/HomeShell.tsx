import { cloudEnabled, isCloud } from '@/api/cloud';
import { PortalContainer } from '../../productRoot';
import { use, useEffect, useLayoutEffect, useRef, useState } from 'react';
import RiKanbanView from 'open-design-ui/icons/kanban-view';
import RiAwardLine from 'open-design-ui/icons/award-line';
import RiBookOpenLine from 'open-design-ui/icons/book-open-line';
import RiChat3Line from 'open-design-ui/icons/chat-3-line';
import RiCloudLine from 'open-design-ui/icons/cloud-line';
import RiEditBoxLine from 'open-design-ui/icons/edit-box-line';
import RiKeyboardBoxLine from 'open-design-ui/icons/keyboard-box-line';
import RiLoginBoxLine from 'open-design-ui/icons/login-box-line';
import RiLogoutBoxRLine from 'open-design-ui/icons/logout-box-r-line';
import RiMultiImageLine from 'open-design-ui/icons/multi-image-line';
import RiPaletteLine from 'open-design-ui/icons/palette-line';
import RiPlugLine from 'open-design-ui/icons/plug-line';
import RiPriceTag3Line from 'open-design-ui/icons/price-tag-3-line';
import RiPuzzleLine from 'open-design-ui/icons/puzzle-line';
import RiQuestionLine from 'open-design-ui/icons/question-line';
import RiSettings3Line from 'open-design-ui/icons/settings-3-line';
import RiSparkling2Line from 'open-design-ui/icons/sparkling-2-line';
import RiStackLine from 'open-design-ui/icons/stack-line';
import RiTranslate2 from 'open-design-ui/icons/translate-2';
import RiUser3Line from 'open-design-ui/icons/user-3-line';
import RiVipDiamondLine from 'open-design-ui/icons/vip-diamond-line';
import RiGitBranchLine from 'open-design-ui/icons/git-branch-line';
import { Avatar } from 'open-design-ui/avatar';
import { Button } from 'open-design-ui/button';
import { DarkMode } from 'open-design-ui/dark-mode';
import { Divider } from 'open-design-ui/divider';
import { Popover, PopoverContent, PopoverTrigger } from 'open-design-ui/popover';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { preloadHomeTab } from '../../router/lazyPages';
import { homeTabToPath, pathToHomeTab } from '../../router/paths';
import { showAccountAction, planLabel, showPricing, useAppStore, type HomeTab } from '../../store/useAppStore';
import { pricingLabels } from '../../i18n/pricing';
import { useI18n } from '../../store/useI18n';
import { trackUiClick } from '../../tracking/tracert';
import { canOpenPricingPage, useDisplayedWallet } from '../billing/Billing';
import { isHostChromeMode } from '../../utils/hostChrome';
import { isStudioEmbed } from '../../utils/studioEmbed';
import { formatUsd, formatWorkspaceScope } from '../../utils/accountBilling';
import { CommunityChat } from '../common/CommunityChat';
import { LazyBoundary } from '../common/RouteBoundary';
import { LazyStyle } from '../common/LazyStyle';
import { TvUserAvatar } from '../chrome/TvUserAvatar';
import homeToastCss from '@/components/home/homeToastStyles';
import homeMotionCss from '@/components/home/homeMotionStyles';

function sidebarPlanLabel(plan: string | undefined, isZh: boolean) {
  const tier = plan?.trim();
  if (!tier) return null;
  if (tier.toLowerCase() === 'free') return isZh ? '免费版' : 'Free plan';
  const name = tier.charAt(0).toUpperCase() + tier.slice(1).toLowerCase();
  return isZh ? `${name} 套餐` : `${name} plan`;
}

function SidebarUsage({ balance }: { balance?: number }) {
  const standalone = useAppStore(s => s.standalone);
  const syncFailed = useAppStore(s => s.standalone && s.accountStatus?.signedIn && !!s.accountStatus.billingSyncWarning);
  const hostBalance = useAppStore(s => s.billing.available ? s.billing.balance : null);
  const t = useI18n();
  const locale = useAppStore(s => s.locale);
  const amount = !standalone ? hostBalance : balance == null ? null : '$' + balance.toLocaleString(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  });
  const value = amount ?? (syncFailed ? t.workspace.syncFailed : null);
  const label = standalone ? t.app.cloudBalanceLabel : t.app.sidebarBalance;
  const [firstWord, ...rest] = label.split(' ');

  return (
    <span
      className="otv-sidebar-usage"
      data-testid="account-usage"
    >
      {value ? <>
        <span data-overflow-tooltip={`${label} ${value}`}>
          {firstWord}{rest.length > 0 && <> <span>{rest.join(' ')}</span></>}{' '}
        </span>
        {value}
      </> : t.app.usageDetails}
    </span>
  );
}

export function HomeShell({ hostChrome: hostChromeProp }: { hostChrome?: boolean } = {}) {
  const portalContainer = use(PortalContainer);
  const cloud = isCloud();
  const studioEmbed = isStudioEmbed();
  const hostChrome = hostChromeProp ?? (!portalContainer && isHostChromeMode());
  const t = useI18n();
  const locale = useAppStore((s) => s.locale);
  const location = useLocation();
  const navigate = useNavigate();

  const syncHomeRoute = useAppStore((s) => s.syncHomeRoute);
  const setLocale = useAppStore((s) => s.setLocale);
  const theme = useAppStore((s) => s.theme);
  const setTheme = useAppStore((s) => s.setTheme);
  const accountStatus = useAppStore((s) => s.accountStatus);
  const providers = useAppStore((s) => s.providers);
  const accountAction = useAppStore(showAccountAction);
  const loginOpenDesign = useAppStore((s) => s.loginOpenDesign);
  const logoutOpenDesign = useAppStore((s) => s.logoutOpenDesign);
  const openModal = useAppStore((s) => s.openModal);
  const pricing = useAppStore(showPricing);
  const openPricingPage = useAppStore(s => s.openPricingPage);
  const plan = useAppStore(planLabel);
  const standalone = useAppStore(s => s.standalone);

  const wallet = useDisplayedWallet();
  const showWallet = pricing && canOpenPricingPage(standalone, hostChrome);
  const pricingLabel = showWallet ? pricingLabels[locale] : t.app.memberCenter;

  const [showUserMenu, setShowUserMenu] = useState(false);

  const matchedTab = pathToHomeTab(location.pathname);
  const mainRef = useRef<HTMLElement>(null);

  // The scroll container survives navigation. Reset it only when changing sections.
  useLayoutEffect(() => {
    if (mainRef.current) mainRef.current.scrollTop = 0;
  }, [matchedTab]);

  useEffect(() => {
    syncHomeRoute(matchedTab ?? 'home');
  }, [matchedTab, syncHomeRoute]);

  const mainNav: Array<{ id: HomeTab; label: string; icon: typeof RiEditBoxLine }> = [
    { id: 'home', label: t.app.home, icon: RiEditBoxLine },
    ...(!cloud || cloudEnabled('InteractiveStudio') ? [{ id: 'interactive' as const, label: t.app.interactiveFilm, icon: RiGitBranchLine }] : []),
    { id: 'projects', label: t.app.projects, icon: RiKanbanView },
    { id: 'assets', label: t.app.assets, icon: RiMultiImageLine },
    ...(!cloud || cloudEnabled('RemoteMcp') ? [{ id: 'mcp' as const, label: t.app.mcp, icon: RiPlugLine }] : []),
    ...(!cloud ? [{ id: 'plugins' as const, label: t.app.plugins, icon: RiPuzzleLine }] : []),
  ];

  const creationModes = mainNav.filter(({ id }) => id === 'home' || id === 'interactive');
  const studioLinks = mainNav.filter(item => !creationModes.includes(item) && item.id !== 'projects' && item.id !== 'assets');

  function studioLink(item: (typeof mainNav)[number]) {
    return (
      <NavLink
        key={item.id}
        to={homeTabToPath(item.id)}
        end={item.id === 'home'}
        data-current={item.id === 'home' && matchedTab === 'remake' ? 'page' : undefined}
        className="otv-studio-subnav-item"
        data-testid={`nav-${item.id}`}
        onMouseEnter={() => void preloadHomeTab(item.id)}
        onFocus={() => void preloadHomeTab(item.id)}
        onClick={() => trackUiClick('sidebar', 'nav_item', { option_value: item.id, nav_target: item.id })}
      >
        {item.label}
      </NavLink>
    );
  }

  const communityNav: Array<{ id: HomeTab; label: string; icon: typeof RiBookOpenLine }> = [
    { id: 'featured', label: t.app.featured, icon: RiSparkling2Line },
    ...(!cloud ? [
      { id: 'skills' as const, label: t.app.skills, icon: RiStackLine },
      { id: 'academy' as const, label: t.app.academy, icon: RiBookOpenLine },
      { id: 'challenge' as const, label: t.app.challenge, icon: RiAwardLine },
    ] : []),
  ];

  const isZh = locale === 'zh-CN';
  const hasLocalByokKey = providers.some(
    (p) => p.enabled && p.kind !== 'opendesign-account' && Boolean(p.hasApiKey || p.apiKey?.trim()),
  );
  const scope = formatWorkspaceScope(accountStatus, isZh);
  const accountPlan = accountStatus?.signedIn ? sidebarPlanLabel(plan, isZh) : null;
  const avatarSeed =
    accountStatus?.displayName ||
    accountStatus?.email ||
    accountStatus?.userId ||
    'opendesign-user';
  const avatarUrl =
    (accountStatus as { avatarUrl?: string | null } | null)?.avatarUrl ?? null;
  const userLabel = accountStatus?.signedIn
    ? accountStatus.displayName || accountStatus.email || 'OpenDesign'
    : standalone
      ? hasLocalByokKey
        ? t.app.byokMode
        : isZh
          ? '未登录 / 配置模型'
          : 'Not signed in · Connect models'
      : t.app.signIn;

  return (
    <div className={`otv-home-shell${studioEmbed ? ' otv-home-shell--embedded' : ''}`} data-testid="home-shell">
      {homeToastCss && <LazyStyle id="otv-home-toast" css={homeToastCss} />}
      {homeMotionCss && <LazyStyle id="otv-home-motion" css={homeMotionCss} />}
      {!hostChrome && !studioEmbed && (
      <aside className="otv-home-sidebar">
        <div className="otv-sidebar-scroll">
          {mainNav.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.id}
                to={homeTabToPath(item.id)}
                end={item.id === 'home'}
                className={({ isActive }) => `otv-nav-item ${isActive ? 'active' : ''}`}
                data-testid={`nav-${item.id}`}
                onMouseEnter={() => void preloadHomeTab(item.id)}
                onFocus={() => void preloadHomeTab(item.id)}
                onClick={() =>
                  trackUiClick('sidebar', 'nav_item', {
                    option_value: item.id,
                    nav_target: item.id,
                  })
                }
              >
                <Icon size={15} />
                <span>{item.label}</span>
              </NavLink>
            );
          })}

          <div className="otv-nav-section-label">{t.app.community}</div>
          {communityNav.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.id}
                to={homeTabToPath(item.id)}
                className={({ isActive }) => `otv-nav-item ${isActive ? 'active' : ''}`}
                data-testid={`nav-${item.id}`}
                onMouseEnter={() => void preloadHomeTab(item.id)}
                onFocus={() => void preloadHomeTab(item.id)}
                onClick={() =>
                  trackUiClick('sidebar', 'nav_item', {
                    option_value: item.id,
                    nav_target: item.id,
                  })
                }
              >
                <Icon size={15} />
                <span>{item.label}</span>
              </NavLink>
            );
          })}
        </div>

        {!cloud && <div className="otv-sidebar-footer" style={{ position: 'relative' }}>
          {(!standalone || pricing) && (showWallet ? (
            <NavLink
              to={homeTabToPath('pricing')}
              className={({ isActive }) => `otv-nav-item ${isActive ? 'active' : ''}`}
              data-testid="nav-pricing"
              onClick={() => openPricingPage('sidebar_pricing', true)}
            >
              <RiPriceTag3Line size={15} />
              <span>{pricingLabel}</span>
            </NavLink>
          ) : (
            <Button
              type="button"
              variant="plain"
              className="otv-nav-item otv-nav-item--member"
              disabled={!pricing}
              title={pricing ? undefined : t.app.hostBillingUnavailable}
              data-testid="sidebar-pricing-btn"
              onClick={() => {
                trackUiClick('sidebar', 'open_pricing', { hook_id: 'sidebar_pricing' });
                openModal('pricing', undefined, 'sidebar_pricing');
              }}
            >
              <span className="otv-nav-item--member-left">
                <RiVipDiamondLine size={15} />
                <span>{t.app.memberCenter}</span>
              </span>
              {!accountPlan && standalone && (
                <span className="otv-member-micro-pill">{accountStatus?.signedIn ? 'CLOUD' : '1/10'}</span>
              )}
            </Button>
          ))}

          {!accountStatus?.signedIn && (
            <Button
              type="button"
              variant="primary"
              size="md"
              style={{ width: '100%', justifyContent: 'center', marginTop: 'var(--od-space-4)' }}
              icon={<RiLoginBoxLine size={13} aria-hidden="true" />}
              disabled={!accountAction}
              title={accountAction ? undefined : t.app.hostSignInUnavailable}
              data-testid="sidebar-quick-signin-btn"
              onClick={() => void loginOpenDesign({ hookId: 'sidebar_signin' })}
            >
              <span>{t.app.signIn}</span>
            </Button>
          )}

          <Divider hairline="subtle" className="my-1.5 otv-sidebar-divider" />

          <Popover
            open={showUserMenu}
            onOpenChange={(nextOpen) => {
              if (nextOpen) trackUiClick('sidebar', 'open_account_menu');
              setShowUserMenu(nextOpen);
            }}
          >
            <div className="otv-sidebar-account">
              <PopoverTrigger
                render={
                  <Button
                    type="button"
                    variant="plain"
                    className="otv-nav-item otv-sidebar-user"
                    data-testid="sidebar-user-btn"
                  >
                    {accountStatus?.signedIn ? (
                      <TvUserAvatar className="otv-sidebar-avatar" size={28} tone="self" seed={avatarSeed} src={avatarUrl} alt="" />
                    ) : (
                      <Avatar className="otv-sidebar-avatar" size={28} variant="neutral" icon={<RiUser3Line size={15} />} alt="" />
                    )}
                    <span className="otv-sidebar-identity">
                      <span className="otv-sidebar-name" title={userLabel}>
                        {accountStatus?.signedIn
                          ? userLabel
                          : standalone
                            ? hasLocalByokKey
                              ? t.app.localKeys
                              : t.app.connectModels
                            : userLabel}
                      </span>
                      {accountPlan && <span className="otv-sidebar-plan" title={accountPlan}>{accountPlan}</span>}
                    </span>
                    <SidebarUsage balance={accountStatus?.signedIn ? accountStatus.billing?.balanceUsd : undefined} />
                  </Button>
                }
              />
            </div>

            <PopoverContent
              container={portalContainer}
              placement="top-start"
              arrow={false}
              sideOffset={6}
              positionerClassName="otv-od-positioner"
              className="otv-user-popover"
            >
              {accountStatus?.signedIn && (
                <>
                  <div className="otv-user-pref-row">
                    <span className="otv-user-pref-title">
                      <RiCloudLine size={14} aria-hidden="true" />
                      {scope.isTeam
                        ? <span className="otv-user-workspace" title={scope.displayName}>{isZh ? '团队' : 'Team'} · {scope.displayName}</span>
                        : 'OpenDesign Cloud'}
                    </span>
                  </div>
                  {showWallet && (
                    <dl className="otv-user-balances">
                      <dt>{t.app.cloudBalanceLabel}</dt>
                      <dd data-testid="account-cloud-balance">{formatUsd(accountStatus.billing?.balanceUsd)}</dd>
                      <dt>{t.app.apiBalanceLabel}</dt>
                      <dd data-testid="account-api-balance">{wallet ? formatUsd(wallet.balanceCents / 100, 2) : '—'}</dd>
                    </dl>
                  )}
                  <Divider hairline="subtle" />
                </>
              )}
              <div className="otv-user-pref-row">
                <span className="otv-user-pref-title">
                  <RiPaletteLine size={14} aria-hidden="true" />
                  <span>{isZh ? '外观' : 'Theme'}</span>
                </span>
                <DarkMode
                  size="sm"
                  value={theme}
                  onValueChange={(mode) => {
                    trackUiClick('sidebar', 'switch_theme', { option_value: mode });
                    setTheme(mode);
                  }}
                  aria-label={isZh ? '切换主题模式' : 'Switch theme mode'}
                  labels={
                    isZh
                      ? { system: '跟随系统', light: '浅色', dark: '深色' }
                      : { system: 'System', light: 'Light', dark: 'Dark' }
                  }
                />
              </div>

              <div className="otv-user-pref-row">
                <span className="otv-user-pref-title">
                  <RiTranslate2 size={14} aria-hidden="true" />
                  <span>{t.app.language}</span>
                </span>
                <div className="otv-locale-segment" role="group" aria-label={t.app.language}>
                  <Button
                    type="button"
                    variant="plain"
                    className={`otv-locale-segment-btn ${locale === 'zh-CN' ? 'active' : ''}`}
                    onClick={() => {
                      trackUiClick('sidebar', 'switch_locale', { option_value: 'zh-CN' });
                      setLocale('zh-CN');
                    }}
                    data-testid="locale-zh-btn"
                  >
                    中文
                  </Button>
                  <Button
                    type="button"
                    variant="plain"
                    className={`otv-locale-segment-btn ${locale === 'en-US' ? 'active' : ''}`}
                    onClick={() => {
                      trackUiClick('sidebar', 'switch_locale', { option_value: 'en-US' });
                      setLocale('en-US');
                    }}
                    data-testid="locale-en-btn"
                  >
                    EN
                  </Button>
                </div>
              </div>

              <Divider hairline="subtle" />

              {pricing && (
                <Button
                  type="button"
                  variant="plain"
                  className="otv-nav-item"
                  data-testid="sidebar-membership-btn"
                  onClick={() => {
                    setShowUserMenu(false);
                    if (showWallet) return openPricingPage('sidebar_pricing');
                    trackUiClick('sidebar', 'open_pricing', { hook_id: 'sidebar_pricing' });
                    openModal('pricing', undefined, 'sidebar_pricing');
                  }}
                >
                  <RiVipDiamondLine size={14} style={{ color: 'var(--otv-member-ink)' }} aria-hidden="true" />
                  <span>{pricingLabel}</span>
                </Button>
              )}
              <Button
                type="button"
                variant="plain"
                className="otv-nav-item"
                data-testid="sidebar-settings-btn"
                onClick={() => {
                  setShowUserMenu(false);
                  trackUiClick('sidebar', 'open_settings', { option_value: 'models' });
                  openModal('settings', 'models');
                }}
              >
                <RiSettings3Line size={14} aria-hidden="true" />
                <span>{t.app.settings}</span>
              </Button>
              <Button
                type="button"
                variant="plain"
                className="otv-nav-item"
                data-testid="sidebar-shortcuts-btn"
                onClick={() => {
                  setShowUserMenu(false);
                  trackUiClick('sidebar', 'open_shortcuts');
                  openModal('shortcuts');
                }}
              >
                <RiKeyboardBoxLine size={14} aria-hidden="true" />
                <span>{t.app.shortcuts}</span>
              </Button>
              <Button
                type="button"
                variant="plain"
                className="otv-nav-item"
                data-testid="sidebar-feedback-btn"
                onClick={() => {
                  setShowUserMenu(false);
                  trackUiClick('sidebar', 'open_feedback');
                  openModal('settings', 'feedback');
                }}
              >
                <RiChat3Line size={14} aria-hidden="true" />
                <span>{t.app.feedback}</span>
              </Button>
              <Divider hairline="subtle" />
              {accountAction && (accountStatus?.signedIn ? (
                <Button
                  type="button"
                  variant="plain"
                  className="otv-nav-item"
                  onClick={() => {
                    setShowUserMenu(false);
                    void logoutOpenDesign();
                  }}
                >
                  <RiLogoutBoxRLine size={14} aria-hidden="true" />
                  <span>{t.app.signOut}</span>
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="plain"
                  data-testid="sidebar-menu-signin-btn"
                  className="otv-nav-item"
                  onClick={() => {
                    setShowUserMenu(false);
                    void loginOpenDesign({ hookId: 'sidebar_signin' });
                  }}
                >
                  <RiLoginBoxLine size={14} aria-hidden="true" />
                  <span>{t.app.signIn}</span>
                </Button>
              ))}
            </PopoverContent>
          </Popover>
        </div>}
      </aside>
      )}

      <main
        ref={mainRef}
        className="otv-home-main"
        style={hostChrome ? { padding: 'var(--od-space-16) var(--od-space-20)' } : undefined}
      >
        {studioEmbed && (
          <nav className="otv-studio-subnav" aria-label={t.app.home}
            style={hostChrome ? { marginBlock: 'calc(-1 * var(--od-space-16)) var(--od-space-16)' } : undefined}
          >
            <div className="otv-studio-modes">{creationModes.map(studioLink)}</div>
            {studioLinks.length > 0 && <div className="otv-studio-links">{studioLinks.map(studioLink)}</div>}
          </nav>
        )}
        <div className="otv-home-container">
          {!isCloud() && hostChrome && matchedTab === 'home' && (
            <div style={{ alignSelf: 'flex-end' }}>
              <CommunityChat header />
            </div>
          )}
          {hostChrome && communityNav.length > 1 && (matchedTab === 'academy' || matchedTab === 'featured' || matchedTab === 'challenge') && (
            <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 'var(--od-space-6)', marginBottom: 'var(--od-space-14)' }}>
              {communityNav.map((item) => {
                const Icon = item.icon;
                return (
                  <Button
                    key={item.id}
                    type="button"
                    variant={matchedTab === item.id ? 'primary' : 'secondary'}
                    size="md"
                    onMouseEnter={() => void preloadHomeTab(item.id)}
                    onFocus={() => void preloadHomeTab(item.id)}
                    onClick={() => {
                      trackUiClick('sidebar', 'nav_item', {
                        option_value: item.id,
                        nav_target: item.id,
                        trigger: 'host_pills',
                      });
                      void navigate(homeTabToPath(item.id));
                    }}
                  >
                    <Icon size={13} aria-hidden="true" />
                    <span>{item.label}</span>
                  </Button>
                );
              })}
              <div style={{ marginInlineStart: 'auto' }}>
                <CommunityChat header />
              </div>
            </div>
          )}
          <LazyBoundary
            variant="content"
            resetKey={location.pathname}
            onGoHome={() => void navigate('/')}
          >
            <Outlet />
          </LazyBoundary>
        </div>
      </main>

      <Button
        type="button"
        variant="plain"
        className="otv-home-help-fab"
        title={t.app.help}
        aria-label={t.app.help}
        onClick={() => {
          trackUiClick('sidebar', 'open_help');
          openModal('help');
        }}
      >
        <RiQuestionLine size={16} aria-hidden="true" />
      </Button>
    </div>
  );
}
