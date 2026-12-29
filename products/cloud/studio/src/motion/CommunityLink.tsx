import { useI18n } from '../i18n/I18n';
import discordLogo from './community-discord.svg';
import feishuLogo from '../../../packages/design-system/brand/community-feishu.svg';

export const discord = { platform: 'Discord', href: 'https://discord.com/invite/M7NnHS9gNa', icon: discordLogo };
export const feishu = { platform: '飞书', href: 'https://applink.feishu.cn/client/chat/chatter/add_by_link?link_token=693u7bdb-f9f2-42b3-8622-03c0ce94e9c2', icon: feishuLogo };

export function useCommunityLink() {
  const { t, locale } = useI18n();
  const { platform, href, icon } = locale === 'zh-CN' ? feishu : discord;
  return { href, icon, platform, label: t('Join OpenDesign on {platform}', { platform }) };
}
