import { NavBadge } from '../../components/ui/NavBadge';
import { Button } from 'open-design-ui/button';
import { useState } from 'react';
import { OdiMark } from '../../../../packages/design-system/react/OdiMark';
import { DEFAULT_PERSONAL_AGENT_NAME } from '../../../../shared/personal-agent';
import { Tooltip } from '../../components/ui/Tooltip';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { preloadWorkspacePage } from '../../router/lazyPages';
import { useV2RouteContext } from '../../router/V2RouteContext';
import { useIsKnownCloudGuest } from '../../utils/cloudRuntime';
import { trackV2ElementClicked } from '../trackingV2';
import type { SettingsSection } from '../workspacePageRouting';
import { useOdiNewBadge } from './odiNewBadge';
import { usePersonalAgentPresence } from './personalAgentPresence';
import './sidebarOdi.css';

export type SidebarOdiNavProps = {
  odiActive: boolean;
  visible?: boolean;
  pathname?: string;
  conversations: readonly { state?: string }[];
  onOpenOdi?: () => void;
  openSettings: (section: SettingsSection) => void;
  navigateAndClose: (action: () => void) => void;
  scheduleCloseFlyout: (delayMs?: number) => void;
};

export function SidebarOdiNav({
  odiActive,
  visible = true,
  pathname,
  conversations,
  onOpenOdi,
  openSettings,
  navigateAndClose,
  scheduleCloseFlyout,
}: SidebarOdiNavProps) {
  const { t } = useI18n();
  const [hovered, setHovered] = useState(false);
  const routeCtx = useV2RouteContext();
  const odiPresence = usePersonalAgentPresence();
  const knownCloudGuest = useIsKnownCloudGuest();
  const odiSignedOut = odiPresence.authRequired || knownCloudGuest;

  const odiName = !odiSignedOut && odiPresence.loaded && odiPresence.name
    ? odiPresence.name
    : DEFAULT_PERSONAL_AGENT_NAME;
  const odiPaused = !odiSignedOut && odiPresence.paused;
  const odiRunningCount = odiSignedOut
    ? 0
    : Math.max(
        odiPresence.runningCount,
        conversations.filter(item => item.state === 'running').length,
      );
  const odiWaitingCount = odiSignedOut
    ? 0
    : Math.max(
        odiPresence.waitingCount,
        conversations.filter(item => item.state === 'waiting').length,
      );
  const odiUnreadBriefCount = odiSignedOut ? 0 : odiPresence.unreadBriefCount;
  const odiConnectedChannels = odiSignedOut ? 0 : odiPresence.connectedChannelCount;
  const odiStatus: 'signed_out' | 'paused' | 'waiting' | 'running' | 'updates' | 'ready' = odiSignedOut
    ? 'signed_out'
    : odiPaused
      ? 'paused'
      : odiWaitingCount > 0
        ? 'waiting'
        : odiRunningCount > 0
          ? 'running'
          : odiUnreadBriefCount > 0
            ? 'updates'
            : 'ready';
  const newBadgeKey = useOdiNewBadge();
  const showNewBadge = odiStatus === 'ready' && newBadgeKey !== null;
  const odiTooltipLabel = odiStatus === 'signed_out'
    ? `${odiName} · ${t('Sign in required')}`
    : odiStatus === 'paused'
      ? `${odiName} · ${t('Paused')}`
      : odiStatus === 'waiting'
        ? `${odiName} · ${t('Needs approval')}`
        : odiStatus === 'running'
          ? `${odiName} · ${t('Running')}`
          : odiStatus === 'updates'
            ? `${odiName} · ${t('New updates')}`
            : `${odiName} · ${t('Ready')}`;
  const odiTooltipDescription = odiStatus === 'signed_out'
    ? t('Sign in to use your Personal Agent.')
    : odiStatus === 'paused'
      ? t('Proactive updates are paused. Click to open or resume.')
      : odiStatus === 'waiting'
        ? t('{count} task waiting for your confirmation.', { count: odiWaitingCount })
        : odiStatus === 'running'
          ? t('{count} background task running.', { count: odiRunningCount })
          : odiStatus === 'updates'
            ? t('{count} proactive update waiting for you.', { count: odiUnreadBriefCount })
            : odiConnectedChannels > 0
              ? t('Personal companion · {count} messaging app(s) connected.', { count: odiConnectedChannels })
              : t('Your personal companion for tasks, memory, and messaging apps.');

  return (
    <Tooltip label={odiTooltipLabel} description={odiTooltipDescription} side="right">
      <Button
        variant="plain"
        type="button"
        className="om-app-sidebar-item om-app-sidebar-odi"
        data-active={odiActive || undefined}
        data-odi-status={odiStatus}
        aria-label={odiName}
        aria-current={odiActive ? 'page' : undefined}
        onPointerEnter={event => {
          setHovered(event.pointerType === 'mouse');
          scheduleCloseFlyout(70);
          preloadWorkspacePage('channels');
        }}
        onPointerLeave={() => setHovered(false)}
        onPointerCancel={() => setHovered(false)}
        onFocus={() => preloadWorkspacePage('channels')}
        onClick={() => {
          if (!routeCtx.suppressed) {
            trackV2ElementClicked(
              {
                page: routeCtx.page,
                ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
                area: 'sidebar',
                element: onOpenOdi ? 'nav_odi' : 'nav_channels',
                nav_target: onOpenOdi ? 'chat' : 'settings',
                option_value: onOpenOdi ? 'odi' : 'channels',
              },
              { studio: routeCtx.studio, workType: routeCtx.workType },
            );
          }
          navigateAndClose(() => {
            if (onOpenOdi) onOpenOdi();
            else openSettings('channels');
          });
        }}
      >
        <span className="om-app-sidebar-item-icon om-app-sidebar-odi-icon" aria-hidden="true">
          <OdiMark selected={odiActive} playing={hovered} paused={odiPaused} />
        </span>
        <span className="om-app-sidebar-item-label">{odiName}</span>
        {showNewBadge && <NavBadge key={pathname} label="New" sweep={visible} />}
        {odiStatus !== 'signed_out' && !showNewBadge && (
          <span className="om-app-sidebar-odi-status" data-status={odiStatus} aria-hidden="true">
            {odiStatus === 'paused' ? (
              <span className="om-app-sidebar-odi-pause">
                <RemixIcon name="pause-fill" size={9} />
              </span>
            ) : odiStatus === 'waiting' ? (
              <>
                <span className="om-app-sidebar-odi-dot" />
                <span className="om-app-sidebar-odi-count">{odiWaitingCount}</span>
              </>
            ) : odiStatus === 'running' ? (
              <>
                <span className="om-app-sidebar-odi-dot" />
                {odiRunningCount > 1 && (
                  <span className="om-app-sidebar-odi-count">{odiRunningCount}</span>
                )}
              </>
            ) : odiStatus === 'updates' ? (
              <span className="om-app-sidebar-odi-count">{odiUnreadBriefCount}</span>
            ) : (
              <span className="om-app-sidebar-odi-dot" />
            )}
          </span>
        )}
      </Button>
    </Tooltip>
  );
}
