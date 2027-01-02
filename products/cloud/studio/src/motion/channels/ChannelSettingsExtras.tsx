import { Button } from 'open-design-ui/button';
import type { ChannelPlatform, ChannelSummary } from '../../../../shared/channels';
import { RiAddLine, RiCheckLine, RiInformationLine, RiShieldCheckLine } from 'open-design-ui/icons';
import { ChannelPlatformIcon } from '../ChannelPlatformIcon';
import { CLOUD_PLATFORM_SPECS } from './channelSettingsConfig';
import type { PairingDeepLink } from './useChannelPairingDeepLink';

type TranslateFn = (message: string, vars?: Record<string, string | number>, context?: string) => string;

export function ChannelPlatformCatalogGrid({
  t,
  mode,
  channels,
  selectedPlatform,
  formOpen,
  editingId,
  formPlatform,
  disabled,
  onSelectPlatform,
}: {
  t: TranslateFn;
  mode: 'modal' | 'page';
  channels: readonly ChannelSummary[];
  selectedPlatform: ChannelPlatform;
  formOpen: boolean;
  editingId?: string | null;
  formPlatform: ChannelPlatform;
  disabled: boolean;
  onSelectPlatform: (platform: ChannelPlatform) => void;
}) {
  return (
    <div className="om-channel-catalog-list">
      {CLOUD_PLATFORM_SPECS.map((spec) => {
        const existingCount = channels.filter((item) => item.platform === spec.id).length;
        const isConnected = existingCount > 0;
        const isSelected = mode === 'modal'
          ? selectedPlatform === spec.id
          : formOpen && !editingId && formPlatform === spec.id;
        return (
          <article key={spec.id} className="om-channel-catalog-card" data-platform={spec.id}>
            <Button
              variant="plain"
              type="button"
              className="om-card om-channel-catalog-tile"
              data-interactive=""
              data-selected={isSelected ? 'true' : undefined}
              data-connected={isConnected ? 'true' : undefined}
              disabled={disabled}
              aria-label={t('Connect {name}', { name: t(spec.name) })}
              onClick={() => onSelectPlatform(spec.id)}
            >
              <span className="om-channel-catalog-head">
                <ChannelPlatformIcon platform={spec.id} size={18} badge badgeSize={32} />
                <span className="om-channel-catalog-title">
                  <span className="om-channel-catalog-name">{t(spec.name)}</span>
                </span>
              </span>
              {isConnected ? (
                <span className="om-channel-catalog-status" data-connected="true" aria-label={t('{count} connected', { count: existingCount })}>
                  <RiCheckLine size={14} />
                  {existingCount > 1 && <span>{existingCount}</span>}
                </span>
              ) : (
                <RiAddLine size={16} className="om-channel-catalog-plus" />
              )}
            </Button>
          </article>
        );
      })}
    </div>
  );
}

export function ChannelPairingHandoffBanner({
  t,
  deepLink,
  matchedChannel,
  onDismiss,
}: {
  t: TranslateFn;
  deepLink: PairingDeepLink;
  matchedChannel: ChannelSummary | null;
  onDismiss: () => void;
}) {
  return (
    <div
      className="om-channels-pairing-handoff"
      role="status"
      data-matched={matchedChannel ? 'true' : 'false'}
    >
      <div className="om-channel-feedback-lead">
        {matchedChannel ? <RiShieldCheckLine size={16} /> : <RiInformationLine size={16} />}
        <p>
          {matchedChannel
            ? (deepLink.pairingCode
                ? t('Review pairing code {code} under "{name}" below and click Approve or Reject.', {
                    code: deepLink.pairingCode,
                    name: matchedChannel.name,
                  })
                : t('Review pending pairing requests under "{name}" below.', {
                    name: matchedChannel.name,
                  }))
            : (deepLink.pairingCode
                ? t('Pairing code {code} belongs to a bot in another workspace or owned by an admin. Ask that bot owner to approve it, or connect your own bot below.', {
                    code: deepLink.pairingCode,
                  })
                : t('This bot is not connected in your current workspace. Switch workspaces or connect your own bot below.'))}
        </p>
      </div>
      <Button
        variant="ghost"
        type="button"
        className="om-button om-channels-handoff-dismiss"
        onClick={onDismiss}
      >
        {t('Dismiss')}
      </Button>
    </div>
  );
}
