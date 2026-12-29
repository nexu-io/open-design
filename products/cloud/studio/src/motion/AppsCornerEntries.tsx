import { useState, type ReactNode } from 'react';
import { Button } from 'open-design-ui/button';
import { Menu, MenuItem } from '../components/ui/Menu';
import { useI18n } from '../i18n/I18n';
import { isDesktopApp, openExternalUrl } from '../utils/platformHost';
import { prefetchStudioTarget } from '../router/routePrefetch';
import { mapCreativePageToV2Page } from '../router/routeRegistry';
import { useV2RouteContext } from '../router/V2RouteContext';
import { useCommunityLink } from './CommunityLink';
import type { CreativePage } from './exploreTracking';
import { FeedbackPopover } from './FeedbackPopover';
import { useNavigationViews } from './navigationTracking';
import { GitHubLink } from './GitHubLink';
import { PricingEntry } from './PricingEntry';
import { trackV2ElementClicked } from './trackingV2';
import { openDesignLocalizedUrl, routerUrl } from './navigationUrls';
import styles from './AppsCornerEntries.module.css';
import { RiBookOpenLine, RiChat1Line, RiExternalLinkLine, RiQuestionLine } from 'open-design-ui/icons';

export function TopBarRouterLink({ trackingPage }: { trackingPage: CreativePage }) {
  const { locale, t } = useI18n();
  const routeCtx = useV2RouteContext({ page: mapCreativePageToV2Page(trackingPage) });
  const navView = useNavigationViews(routeCtx, 'header');
  const href = routerUrl(locale);
  if (!href) return null;

  return (
    <a
      ref={navView('nav_item')}
      className="om-header-action"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      data-testid="topbar-router-link"
      aria-label={t('Router')}
      onClick={event => {
        if (!routeCtx.suppressed) trackV2ElementClicked({
          page: routeCtx.page,
          ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
          area: 'header',
          element: 'nav_item',
          nav_target: 'router',
        });
        if (isDesktopApp()) {
          event.preventDefault();
          void openExternalUrl(href);
        }
      }}
    >
      <span>{t('Router')}</span>
    </a>
  );
}

export function TopBarGitHubLink({ trackingPage }: { trackingPage: CreativePage }) {
  const route = useV2RouteContext({ page: mapCreativePageToV2Page(trackingPage) });
  const navView = useNavigationViews(route, 'header');
  return <GitHubLink showMilestone className="om-header-action" linkRef={navView('github_link')} onClick={() => {
    if (!route.suppressed) trackV2ElementClicked({
      page: route.page, scene: route.scene, area: 'header', element: 'github_link', nav_target: 'external',
    });
  }} />;
}

export function TopBarMcpButton({ trackingPage, active, onOpen }: {
  trackingPage: CreativePage;
  active?: boolean;
  onOpen: () => void;
}) {
  const route = useV2RouteContext({ page: mapCreativePageToV2Page(trackingPage) });
  const navView = useNavigationViews(route, 'header');
  return (
    <Button variant="plain" type="button" className="om-header-action om-header-mcp" ref={navView('nav_mcp')}
      aria-current={active ? 'page' : undefined}
      onPointerEnter={() => prefetchStudioTarget('mcp')}
      onFocus={() => prefetchStudioTarget('mcp')}
      onClick={() => {
        if (!route.suppressed) trackV2ElementClicked({
          page: route.page, ...(route.scene ? { scene: route.scene } : {}),
          area: 'header', element: 'nav_mcp', nav_target: 'mcp',
        });
        onOpen();
      }}>
      MCP
    </Button>
  );
}

export function StageTopRightBar({
  onOpenMcp,
  mcpActive,
  mediaTabs,
  trackingPage,
  children,
}: {
  trackingPage: CreativePage;
  onOpenMcp: () => void;
  mcpActive?: boolean;
  mediaTabs?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className={`${styles.stageTopRightBar} om-stage-top-right-bar`} data-testid="stage-topbar-monetization">
      {mediaTabs}
      <div className={styles.stageActions}>
        <TopBarGitHubLink trackingPage={trackingPage} />
        <TopBarRouterLink trackingPage={trackingPage} />
        <TopBarMcpButton trackingPage={trackingPage} active={mcpActive} onOpen={onOpenMcp} />
        <PricingEntry trackingPage={trackingPage} layout="header" />
        {children}
      </div>
    </div>
  );
}

/** Bottom-left permanent sidebar utility button, inline header trigger, or floating corner menu. */
export function HelpMenu({ inDrawer = false, inline = false }: { inDrawer?: boolean; inline?: boolean }) {
  const { locale, t } = useI18n();
  const community = useCommunityLink();
  const [feedbackOpen, setFeedbackOpen] = useState(false);

  const helpHref = openDesignLocalizedUrl(locale, '/help/');
  const hasLiveChat = typeof window !== 'undefined'
    && Boolean((window as unknown as { $chatwoot?: { toggle?: (state?: 'open' | 'close') => void } }).$chatwoot?.toggle);
  const supportLabel = hasLiveChat ? t('Contact Support') : t('Send feedback');
  const communityLabel = community.platform === 'Discord' ? t('Join Discord') : t('Join Feishu group');

  const menu = (
    <>
      <Menu
        tooltip={inDrawer ? undefined : t('Help')}
        modal={false}
        side={inline ? 'bottom' : 'top'}
        align={inDrawer ? 'start' : 'end'}
        aria-label={t('Help')}
        className="om-selection-panel om-menu-panel"
        trigger={inDrawer ? (
          <Button variant="plain" type="button" className="om-app-sidebar-item">
            <RiQuestionLine size={18} />
            <span className="om-app-sidebar-item-label">{t('Help')}</span>
          </Button>
        ) : inline ? (
          <Button
            size="xs"
            variant="ghost"
            type="button"
            icon={<RiQuestionLine size={15} />}
            aria-label={t('Help')}
          />
        ) : (
          <Button size="xs"
            variant="ghost"
            type="button"
            className={styles.floatingHelpFab}
            aria-label={t('Help')}
            icon={<RiQuestionLine size={18} />}
          />
        )}
      >
        <MenuItem
          render={<a href={helpHref} target="_blank" rel="noopener noreferrer" />}
          onClick={event => {
            if (isDesktopApp()) {
              event.preventDefault();
              void openExternalUrl(helpHref);
            }
          }}
        >
          <span className="om-menu-label">
            <RiBookOpenLine size={15} />
            {t('Help Center')}
            <RiExternalLinkLine className="om-menu-external" size={13} />
          </span>
        </MenuItem>
        <MenuItem
          render={<a href={community.href} target="_blank" rel="noopener noreferrer" />}
          onClick={event => {
            if (isDesktopApp()) {
              event.preventDefault();
              void openExternalUrl(community.href);
            }
          }}
        >
          <span className="om-menu-label">
            <img src={community.icon} width={15} height={15} alt="" />
            {communityLabel}
            <RiExternalLinkLine className="om-menu-external" size={13} />
          </span>
        </MenuItem>
        <MenuItem
          onClick={() => {
            const chatwoot = (window as unknown as { $chatwoot?: { toggle?: (state?: 'open' | 'close') => void } }).$chatwoot;
            if (chatwoot?.toggle) {
              chatwoot.toggle('open');
            } else {
              setFeedbackOpen(true);
            }
          }}
        >
          <span className="om-menu-label">
            <RiChat1Line size={15} />
            {supportLabel}
          </span>
        </MenuItem>
      </Menu>
      <FeedbackPopover open={feedbackOpen} onOpenChange={setFeedbackOpen} hideTrigger />
    </>
  );
  return inDrawer || inline ? menu : (
    <div className={styles.floatingHelpRoot} data-testid="floating-help-widget">{menu}</div>
  );
}
