import { usePricingSurface } from '../../store/usePricingSurface';
import { BRAND } from '@shared/brand';
import { visibleInterval } from '@/utils/visibleInterval';
import { API_ENV } from '@shared/api-environment';
import { Badge } from 'open-design-ui/badge';
import { PortalContainer } from "../../productRoot";
import { useWindowInsets } from './useWindowInsets';
import { use, useEffect, useState } from 'react';
import RiArrowDownSLine from 'open-design-ui/icons/arrow-down-s-line';
import RiArrowRightLine from 'open-design-ui/icons/arrow-right-line';
import RiChat3Line from 'open-design-ui/icons/chat-3-line';
import RiCloseLine from 'open-design-ui/icons/close-line';
import RiKanbanView from 'open-design-ui/icons/kanban-view';
import RiHome4Line from 'open-design-ui/icons/home-4-line';
import { Button } from 'open-design-ui/button';
import { Divider } from 'open-design-ui/divider';
import { ProjectSwitcher } from '@/components/chrome/ProjectSwitcherEntry';
import { Input } from 'open-design-ui/input';
import { LazyStyle } from '../common/LazyStyle';
import projectTabBarCss from './project-tab-bar.css?inline';
import GitHubIcon from 'open-design-ui/icons/github-fill';
import { Link, useLocation, useNavigate } from 'react-router';
import { buildWorkspacePath, parseWorkspacePath, pathToHomeTab } from '../../router/paths';
import { confirmCanvasLeave, showPricing, useAppStore } from '../../store/useAppStore';
import { useI18n } from '../../store/useI18n';
import { trackUiClick } from '../../tracking/tracert';
import { useElementViewed } from '../../tracking/useElementViewed';
import {
  OPENTV_GITHUB_REPOSITORY,
  peekRepositoryStars,
  readRepositoryStars,
  STARS_REFRESH_MS,
} from '../../utils/githubRepository';
import { canOpenPricingPage } from '../billing/Billing';
import { CommunityChat } from '../common/CommunityChat';
import { OpenTvMark } from '../common/OpenTvMark';
import { GlobalAccountMenu } from './GlobalAccountMenu';
import { HomeCampaignBanner, HomeCampaignDialog } from './HomeCampaignDialog';
import { useHomePlacements } from './useHomePlacements';
import { useProjectActions } from './ProjectActions';

const compactStars = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

function GitHubStarLink() {
  const mounted = use(PortalContainer) !== undefined;
  const locale = useAppStore((s) => s.locale);
  const [stars, setStars] = useState(peekRepositoryStars);

  useEffect(() => {
    if (mounted) return;
    let cancelled = false;
    const refresh = () => {
      if (document.visibilityState === 'hidden') return;
      void readRepositoryStars().then((value) => {
        if (!cancelled) setStars(value);
      });
    };
    const stop = visibleInterval(refresh, STARS_REFRESH_MS);
    return () => {
      cancelled = true;
      stop();
    };
  }, [mounted]);

  const action = locale === 'zh-CN' ? `在 GitHub 上为 ${BRAND.displayName} 点 Star` : `Star ${BRAND.displayName} on GitHub`;
  const label = stars === undefined ? action : `${action} · ${stars.toLocaleString(locale)}`;
  return (
    <a
      className="otv-header-pill otv-github-stars"
      data-odui-component="link-button"
      data-icon-tooltip-side="bottom"
      data-testid="github-stars-link"
      href={OPENTV_GITHUB_REPOSITORY}
      target="_blank"
      rel="noopener noreferrer"
      title={label}
      aria-label={label}
      onClick={() => trackUiClick('project_tab_bar', 'open_github')}
    >
      <GitHubIcon size={15} aria-hidden="true" />
      {stars !== undefined && (
        <span className="otv-github-stars-count" aria-hidden="true">
          {compactStars.format(stars)}
        </span>
      )}
    </a>
  );
}

// Wrapped notices can take more than one title row. Keep the sibling toast stack
// aligned across window resizing, language changes and live config updates.
function observeNoticeHeight(banner: HTMLElement | null) {
  const app = banner?.parentElement;
  if (!banner || !app) return;
  const measure = () => app.style.setProperty('--otv-notice-height', banner.getBoundingClientRect().height + 'px');
  measure();
  const observer = new ResizeObserver(measure);
  observer.observe(banner, { box: 'border-box' });
  return () => {
    observer.disconnect();
    app.style.removeProperty('--otv-notice-height');
  };
}

export function ProjectTabBar() {
  const t = useI18n();
  const location = useLocation();
  const navigate = useNavigate();

  const notices = useAppStore(s => s.runtimeConfig.notices);
  const surface = usePricingSurface();
  const homeTab = pathToHomeTab(location.pathname);
  const viewingMembership = homeTab === 'pricing' && surface !== 'wallet';
  const pricingEnabled = useAppStore(s => s.runtimeConfig.featureFlags.pricingPageEnabled);
  const promotionEnabled = pricingEnabled && !viewingMembership && !notices.length;
  const announcementDismissed = useAppStore(s => s.announcementDismissed);
  const dismissAnnouncement = useAppStore((s) => s.dismissAnnouncement);
  const isHome = homeTab === 'home';

  const { projects, navigateToProject, busy, handleQuickNew } = useProjectActions();
  const openProjectIds = useAppStore((s) => s.openProjectIds);
  const updateProject = useAppStore((s) => s.updateProject);
  const locale = useAppStore((s) => s.locale);
  const closeProjectTab = useAppStore((s) => s.closeProjectTab);
  const openModal = useAppStore((s) => s.openModal);
  const pricing = useAppStore(showPricing);
  const openPricingPage = useAppStore(s => s.openPricingPage);
  const inPortal = use(PortalContainer) !== undefined;
  const standalone = useAppStore(s => s.standalone);
  const hasPricingPage = pricing && !inPortal && canOpenPricingPage(standalone);

  const busyWithModal = useAppStore(s => Boolean(s.modal));
  const campaign = useHomePlacements(isHome && promotionEnabled && hasPricingPage, locale, !busyWithModal);
  const showAnnouncement = promotionEnabled && (Boolean(campaign.banner) || !announcementDismissed);
  const hasBanner = showAnnouncement || notices.length > 0;
  const parsedWorkspace = parseWorkspacePath(location.pathname);
  const windowInsets = useWindowInsets();
  useElementViewed(
    showAnnouncement,
    showAnnouncement ? campaign.banner?.id ?? 'home_banner:promo' : null,
    'home_banner',
    'promo_banner',
    { hook_id: 'home_banner_pricing', ...campaign.banner?.tracking },
  );

  const handleCloseTab = async (pid: string) => {
    if (useAppStore.getState().activeProjectId === pid && !await confirmCanvasLeave()) return;
    const result = closeProjectTab(pid);
    if (!result.wasActive) return;
    if (result.nextProjectId) {
      void navigate(buildWorkspacePath(result.nextProjectId, 'canvas', result.nextCanvasId));
    } else {
      void navigate('/');
    }
  };

  // Keep space for window controls when the desktop title bar has no announcement.
  const sidebarOnly = homeTab && !isHome && (!windowInsets || hasBanner)
    && !projects.some(project => openProjectIds.includes(project.id));

  const tabBar = (
    <header
      className={homeTab ? 'otv-row1 otv-row1-with-sidebar' : 'otv-row1'}
      data-sidebar-only={(sidebarOnly && API_ENV !== 'test') || undefined}
      style={hasBanner ? undefined : { paddingRight: windowInsets?.paddingRight, minHeight: windowInsets?.minHeight }}
      data-testid="project-tab-bar"
    >
      <div className="otv-row1-left">
        <div
          className="otv-row1-start"
          style={hasBanner ? undefined : { paddingLeft: windowInsets?.paddingLeft }}
          // Window controls share this row when the announcement is closed; the full
          // product wordmark no longer fits, so only the mark is shown.
          data-window-inset={(!hasBanner && Boolean(windowInsets?.paddingLeft)) || undefined}
        >
          {homeTab ? (
            <Link
              to="/"
              className="otv-brand-lockup"
              aria-label={BRAND.displayName}
              data-testid="sidebar-brand-link"
              onClick={() => trackUiClick('sidebar', 'brand_logo')}
            >
              <OpenTvMark size={20} className="otv-brand-lockup-mark" />
              <span className="otv-wordmark">{BRAND.displayName}</span>
            </Link>
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => {
                trackUiClick('project_tab_bar', 'back_home');
                void navigate('/');
              }}
              title={t.app.backToCreate}
              aria-label={t.app.backToCreate}
              icon={<RiHome4Line size={14} aria-hidden="true" />}
              data-testid="tab-home-btn"
            />
          )}
        </div>
        {API_ENV === 'test' && <Badge variant="warning" size="sm" data-testid="api-environment-badge">
          {locale === 'zh-CN' ? 'TEST 环境' : 'TEST'}
        </Badge>}

        <div className="otv-row1-tabs" role="tablist" aria-label={t.desktopControls.projects}>
          {openProjectIds.map((pid) => {
            const proj = projects.find((p) => p.id === pid);
            if (!proj) return null;
            const isActive = parsedWorkspace?.projectId === pid;
            return (
              <div
                key={pid}
                role="tab"
                aria-selected={isActive}
                aria-label={proj.name}
                tabIndex={0}
                onKeyDown={event => {
                  if (event.currentTarget !== event.target) return;
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    event.stopPropagation();
                    event.currentTarget.click();
                  }
                }}
                className={`otv-tab-pill ${isActive ? 'active' : ''}`}
                onClick={() => {
                  trackUiClick('project_tab_bar', 'switch_project_tab', {
                    work_id: pid,
                    trigger: 'tab',
                  });
                  navigateToProject(pid);
                }}
                style={{ cursor: 'pointer' }}
                title={proj.name}
              >
                <RiKanbanView size={12} aria-hidden="true" />
                {isActive ? (
                  <Input
                    key={proj.name}
                    className="otv-project-title-wrap"
                    inputClassName="otv-tab-label otv-project-title"
                    defaultValue={proj.name}
                    aria-label={locale === 'zh-CN' ? '项目名称' : 'Project title'}
                    data-testid="project-title-input"
                    onClick={(event) => event.stopPropagation()}
                    onBlur={(event) => {
                      const name = event.currentTarget.value.trim() || proj.name;
                      event.currentTarget.value = name;
                      if (name !== proj.name) {
                        trackUiClick('canvas_header', 'rename_project', { work_id: pid });
                        void updateProject(pid, { name });
                      }
                    }}
                    onKeyDown={(event) => {
                      if (event.nativeEvent.isComposing) return;
                      if (event.key === 'Escape') event.currentTarget.value = proj.name;
                      if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.blur();
                    }}
                  />
                ) : (
                  <span className="otv-tab-label">{proj.name}</span>
                )}
                <Button
                  type="button"
                  variant="plain"
                  className="otv-tab-close"
                  aria-label={`${t.app.close} ${proj.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    trackUiClick('project_tab_bar', 'close_project_tab', { work_id: pid });
                    handleCloseTab(pid);
                  }}
                >
                  <RiCloseLine size={11} aria-hidden="true" />
                </Button>
              </div>
            );
          })}
        </div>

        {!homeTab && (
          <ProjectSwitcher
            creating={busy}
            handleQuickNew={handleQuickNew}
            navigateToProject={navigateToProject}
            trigger={
              <Button
                type="button"
                variant="ghost"
                size="xs"
                title={t.app.projectSwitcher}
                aria-label={t.app.projectSwitcher}
                icon={<RiArrowDownSLine size={14} aria-hidden="true" />}
                data-testid="tab-switcher-btn"
              />
            }
          />
        )}
      </div>

      <div className="otv-row1-right">
        {isHome && (
          <>
            <CommunityChat header />
            <GitHubStarLink />
          </>
        )}

        {parsedWorkspace && (
          <>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => {
                trackUiClick('project_tab_bar', 'open_feedback');
                openModal('settings', 'feedback');
              }}
              title={t.app.feedback}
              aria-label={t.app.feedback}
              icon={<RiChat3Line size={14} aria-hidden="true" />}
            />
            <Divider orientation="vertical" style={{ height: 14, margin: '0 var(--od-space-2)' }} />
            <GlobalAccountMenu />
          </>
        )}
      </div>
    </header>
  );

  return (
    <>
      <LazyStyle id="project-tab-bar" css={projectTabBarCss} />
      {notices.length > 0 && (
        <aside ref={observeNoticeHeight} className="otv-announcement" style={windowInsets} data-testid="runtime-notices">
          <div className="otv-announcement-content" role="status" style={{ flexDirection: 'column', overflowWrap: 'anywhere' }}>
            {notices.map((notice, index) => (
              <span key={index}>{locale === 'zh-CN' && notice.zh ? notice.zh : notice.en}</span>
            ))}
          </div>
        </aside>
      )}
      {campaign.modal && (
        <HomeCampaignDialog locale={locale} item={campaign.modal} onClose={campaign.close}
          onPricing={() => openPricingPage('home_campaign_pricing', false, campaign.modal?.tracking)} />
      )}
      {campaign.banner ? (
        <aside className="otv-announcement" data-campaign={campaign.banner.id} aria-label={campaign.banner.label}
          ref={observeNoticeHeight} style={windowInsets}>
          <HomeCampaignBanner locale={locale} item={campaign.banner} onClose={campaign.dismiss}
            onPricing={() => openPricingPage('home_banner_pricing', false, campaign.banner?.tracking)} />
        </aside>
      ) : showAnnouncement && (
        <aside className="otv-announcement" style={windowInsets}>
          <div className="otv-announcement-content">
            <span className="otv-announcement-copy">{t.home.announcement}</span>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={!pricing}
              title={pricing ? undefined : t.app.hostBillingUnavailable}
              onClick={() => {
                if (hasPricingPage) return openPricingPage('home_banner_pricing');
                trackUiClick('home_banner', 'open_pricing', { hook_id: 'home_banner_pricing' });
                openModal('pricing', undefined, 'home_banner_pricing');
              }}
            >
              {t.home.viewModels}
              <RiArrowRightLine size={13} aria-hidden="true" />
            </Button>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => {
              trackUiClick('home_banner', 'dismiss');
              dismissAnnouncement();
            }}
            aria-label={t.home.dismissBanner}
            data-testid="dismiss-banner"
            icon={<RiCloseLine size={14} aria-hidden="true" />}
          />
        </aside>
      )}
      {tabBar}
    </>
  );
}
