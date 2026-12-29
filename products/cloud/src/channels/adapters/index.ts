import type { ChannelPlatform } from '../../../shared/channels.ts';
import type { ChannelAdapter } from '../types.ts';
import { discordAdapter } from './discord.ts';
import { feishuAdapter } from './feishu.ts';
import { slackAdapter } from './slack.ts';

const ADAPTER_MAP: Readonly<Record<ChannelPlatform, ChannelAdapter>> = {
  feishu: feishuAdapter,
  discord: discordAdapter,
  slack: slackAdapter,
};

export function getChannelAdapter(platform: ChannelPlatform): ChannelAdapter {
  return ADAPTER_MAP[platform];
}

export { feishuAdapter, discordAdapter, slackAdapter };
