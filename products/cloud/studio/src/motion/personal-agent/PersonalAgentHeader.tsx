import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import type { ChannelPlatform } from '../../../../shared/channels';
import { Popover } from '../../components/ui/Popover';
import { Tooltip } from '../../components/ui/Tooltip';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { ChannelPlatformIcon, ChannelsHubIcon } from '../ChannelPlatformIcon';
import { HelpMenu } from '../AppsCornerEntries';
import { PersonalAgentAvatar, type AgentExpression } from '../PersonalAgentAvatar';
import { navigateInternal, type AlertItem } from './personalAgentHelpers';

type PersonalAgentHeaderProps = {
  displayName: string;
  avatarExpression: AgentExpression;
  statusText: string;
  statusDot: string;
  hideIdentity?: boolean;
  drawerOpen: boolean;
  hasDrawerAttention: boolean;
  enabledChannelCount: number;
  uniqueActivePlatforms: ChannelPlatform[];
  hideConnectChannel?: boolean;
  alertsOpen: boolean;
  alertItems: AlertItem[];
  pendingApprovalTotal: number;
  error: string | null;
  onAvatarActivate: () => void;
  onToggleDrawer: () => void;
  onManageChannels: () => void;
  onAlertsOpenChange: (open: boolean) => void;
  onRefresh: () => void;
  authRequired?: boolean;
  onSignIn?: () => void;
};

export function PersonalAgentHeader({
  displayName,
  avatarExpression,
  statusText,
  statusDot,
  hideIdentity = false,
  drawerOpen,
  hasDrawerAttention,
  enabledChannelCount,
  uniqueActivePlatforms,
  hideConnectChannel = false,
  alertsOpen,
  alertItems,
  pendingApprovalTotal,
  error,
  onAvatarActivate,
  onToggleDrawer,
  onManageChannels,
  onAlertsOpenChange,
  onRefresh,
  authRequired = false,
  onSignIn,
}: PersonalAgentHeaderProps) {
  const { t } = useI18n();

  return (
    <>
      <header className="om-pa-topbar" data-compact={hideIdentity ? 'true' : undefined}>
        {!hideIdentity && (
          <div className="om-pa-identity-stack">
            <PersonalAgentAvatar
              name={displayName}
              expression={avatarExpression}
              onActivate={onAvatarActivate}
            />
            <div className="om-pa-identity-info">
              <span className="om-pa-state-dot" data-state={statusDot} aria-hidden="true" />
              <span className="om-subtitle om-pa-identity-title-row">
                <span>{displayName}</span>
              </span>
              <span className="om-eyebrow om-pa-identity-meta" role="status" aria-live="polite">
                <span>{statusText}</span>
              </span>
            </div>
          </div>
        )}

        <div className="om-pa-topbar-actions">
          {!hideConnectChannel && (
            <Tooltip
              label={t('Connect messaging apps')}
              description={t('Chat with {name} from Feishu, Discord, or Slack', { name: displayName })}
              side="bottom"
            >
              <Button
                variant="plain"
                type="button"
                className="om-pa-top-ch-btn"
                onClick={onManageChannels}
              >
                {uniqueActivePlatforms.length > 0 ? (
                  <span className="om-pa-mini-icons">
                    {uniqueActivePlatforms.map((platform) => (
                      <ChannelPlatformIcon key={platform} platform={platform} size={14} />
                    ))}
                  </span>
                ) : (
                  <ChannelsHubIcon size={15} />
                )}
                <span>
                  {enabledChannelCount > 0
                    ? t('{count} connected', { count: enabledChannelCount })
                    : t('Connect channels')}
                </span>
              </Button>
            </Tooltip>
          )}

          <Popover
            open={alertsOpen}
            onOpenChange={onAlertsOpenChange}
            side="bottom"
            align="end"
            className="p-0"
            initialFocus={false}
            aria-label={t('Alerts & notices')}
            tooltip={t('Alerts & notices')}
            data-tooltip-description={t('Check pending approvals and recent proactive updates')}
            trigger={
              <IconButton
                className="om-pa-alerts-trigger"
                data-has-alert={pendingApprovalTotal > 0 ? 'true' : undefined}
                icon={<RemixIcon name="time-line" size={15} />}
                aria-label={t('Alerts & notices')}
              />
            }
          >
            <div className="om-pa-alerts-popover">
              <div className="om-pa-ch-popover-title">{t('Alerts & notices')}</div>
              {alertItems.length === 0 ? (
                <p className="om-pa-muted-empty">{t('No alerts yet')}</p>
              ) : (
                alertItems.map((item) => (
                  <Button
                    key={item.id}
                    variant="plain"
                    type="button"
                    className="om-pa-alert-row"
                    onClick={() => {
                      onAlertsOpenChange(false);
                      if (item.chatId) navigateInternal(`/agent/${encodeURIComponent(item.chatId)}`);
                    }}
                  >
                    <span className="om-pa-state-dot" data-state={item.isWaiting ? 'waiting' : 'connected'} aria-hidden="true" />
                    <span className="om-pa-alert-copy">
                      <span className="om-pa-alert-title">{item.title}</span>
                      <span className="om-pa-alert-sub">{item.summary}</span>
                    </span>
                  </Button>
                ))
              )}
            </div>
          </Popover>

          <span className="om-pa-drawer-trigger-wrap">
            <Tooltip
              label={drawerOpen ? t('Hide side panel') : t('Show side panel')}
              description={t('Activity, sessions, memory, and assistant settings')}
              side="bottom"
            >
              <IconButton
                icon={<RemixIcon name="settings-3-line" size={15} />}
                aria-label={t('Toggle sidebar')}
                aria-pressed={drawerOpen}
                onClick={onToggleDrawer}
              />
            </Tooltip>
            {hasDrawerAttention && !drawerOpen && (
              <span className="om-pa-corner-dot" aria-hidden="true" />
            )}
          </span>

          <HelpMenu inline />
        </div>
      </header>

      {authRequired && (
        <div className="om-pa-error-bar" role="alert">
          <span className="om-pa-error-copy">
            <RemixIcon name="lock-line" size={15} />
            <span>{t('Sign in to use your Personal Agent.')}</span>
          </span>
          {onSignIn && (
            <Button variant="plain" type="button" className="om-pa-action-btn" onClick={onSignIn}>
              {t('Sign in')}
            </Button>
          )}
        </div>
      )}

      {error && (
        <div className="om-pa-error-bar" role="alert">
          <span className="om-pa-error-copy">
            <RemixIcon name="error-warning-line" size={15} />
            <span>{error}</span>
          </span>
          <Button variant="plain" type="button" className="om-pa-action-btn" onClick={onRefresh}>
            {t('Retry')}
          </Button>
        </div>
      )}
    </>
  );
}
