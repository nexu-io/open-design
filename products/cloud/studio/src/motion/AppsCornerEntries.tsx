import { useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Button } from 'open-design-ui/button';
import { Menu, MenuItem } from '../components/ui/Menu';
import { useI18n } from '../i18n/I18n';
import { isDesktopApp, openExternalUrl } from '../utils/platformHost';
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
import { RiBookOpenLine, RiChat1Line, RiExternalLinkLine, RiQuestionLine, RiBuildingLine } from 'open-design-ui/icons';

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
      <RiBuildingLine size={14} aria-hidden="true" />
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

/** Top-right stage cluster combining Router, GitHub, Pricing and the account trigger. */
export function StageTopRightBar({
  mediaTabs,
  trackingPage,
  children,
}: {
  trackingPage: CreativePage;
  mediaTabs?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className={`${styles.stageTopRightBar} om-stage-top-right-bar`} data-testid="stage-topbar-monetization">
      {mediaTabs}
      <TopBarRouterLink trackingPage={trackingPage} />
      <TopBarGitHubLink trackingPage={trackingPage} />
      <PricingEntry trackingPage={trackingPage} layout="header" />
      {children}
    </div>
  );
}

function helpOffset(value: number, size: number) {
  return `clamp(var(--motion-space-8), ${Math.round(value)}px, calc(100% - ${size}px - var(--motion-space-8)))`;
}

/** Bottom-left permanent sidebar utility button, inline header trigger, or floating corner menu. */
export function HelpMenu({ inDrawer = false, inline = false }: { inDrawer?: boolean; inline?: boolean }) {
  const { locale, t } = useI18n();
  const community = useCommunityLink();
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [floatingOpen, setFloatingOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [position, setPosition] = useState<CSSProperties>();
  const drag = useRef<{ id: number; x: number; y: number; rect: DOMRect } | null>(null);
  const moved = useRef(false);

  const helpHref = openDesignLocalizedUrl(locale, '/help/');
  const hasLiveChat = typeof window !== 'undefined'
    && Boolean((window as unknown as { $chatwoot?: { toggle?: (state?: 'open' | 'close') => void } }).$chatwoot?.toggle);
  const supportLabel = hasLiveChat ? t('Contact Support') : t('Send feedback');
  const communityLabel = community.platform === 'Discord' ? t('Join Discord') : t('Join Feishu group');

  const menu = (
    <>
      <Menu
        {...(!inDrawer && !inline && { open: floatingOpen, onOpenChange: setFloatingOpen })}
        tooltip={inDrawer ? undefined : dragging ? '' : t('Help')}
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
            onPointerDownCapture={event => {
              if (!event.isPrimary || event.button !== 0) return;
              // Let the menu handle click instead of opening on the initial mouse press.
              event.stopPropagation();
              event.preventDefault();
              moved.current = false;
              const rect = event.currentTarget.getBoundingClientRect();
              drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, rect };
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={event => {
              const start = drag.current;
              if (!start || start.id !== event.pointerId) return;
              const dx = event.clientX - start.x;
              const dy = event.clientY - start.y;
              if (!moved.current) {
                if (Math.hypot(dx, dy) < 5) return;
                moved.current = true;
                setDragging(true);
                setFloatingOpen(false);
              }
              setPosition({
                right: 'auto', bottom: 'auto',
                left: helpOffset(start.rect.left + dx, start.rect.width),
                top: helpOffset(start.rect.top + dy, start.rect.height),
              });
            }}
            onLostPointerCapture={event => {
              if (drag.current?.id !== event.pointerId) return;
              drag.current = null;
              setDragging(false);
            }}
            onClickCapture={event => {
              if (!moved.current || event.detail === 0) return;
              event.preventDefault();
              event.stopPropagation();
            }}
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
    <div className={styles.floatingHelpRoot} style={position} data-testid="floating-help-widget">{menu}</div>
  );
}
