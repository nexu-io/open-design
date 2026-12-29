import type { ChannelPlatform } from '../../../shared/channels';
import feishuLogo from '../../../packages/design-system/brand/community-feishu.svg';
import channelsHubLogo from './channel-icons/channels-hub.svg';
import discordLogo from './channel-icons/discord.svg';
import slackLogo from './channel-icons/slack.svg';

const PLATFORM_LOGOS: Record<ChannelPlatform, string> = {
  feishu: feishuLogo,
  discord: discordLogo,
  slack: slackLogo,
};

export function ChannelPlatformIcon({
  platform,
  size = 18,
  badge = false,
  badgeSize,
  className,
}: {
  platform: ChannelPlatform;
  size?: number;
  badge?: boolean;
  badgeSize?: number;
  className?: string;
}) {
  const src = PLATFORM_LOGOS[platform];
  const img = (
    <img
      src={src}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      draggable={false}
      className={badge ? 'om-channel-brand-img' : className ? `om-channel-brand-img ${className}` : 'om-channel-brand-img'}
    />
  );

  if (!badge) return img;
  const box = badgeSize ?? Math.max(size + 10, 28);
  return (
    <span
      className={className ? `om-channel-brand-badge ${className}` : 'om-channel-brand-badge'}
      data-platform={platform}
      style={{ width: box, height: box }}
      aria-hidden="true"
    >
      {img}
    </span>
  );
}

export function ChannelsHubIcon({
  size = 16,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    <img
      src={channelsHubLogo}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      draggable={false}
      className={className ? `om-channel-brand-img ${className}` : 'om-channel-brand-img'}
    />
  );
}
