import { withLocaleFallback, type Locale } from './locale.ts';

const discord = {
  platform: 'discord',
  label: 'Discord',
  title: 'OpenTV on Discord',
  tooltip: 'Share your work and ask questions in #opentv',
  description: 'Join the OpenDesign server, then open #opentv to chat with other creators.',
  join: 'Join server',
  open: 'Open #opentv',
} as const;

type CommunityChatEntry =
  | {
      readonly platform: 'feishu';
      readonly label: string;
      readonly title: string;
      readonly description: string;
      readonly open: string;
    }
  | {
      readonly platform: 'discord';
      readonly label: string;
      readonly title: string;
      readonly tooltip: string;
      readonly description: string;
      readonly join: string;
      readonly open: string;
    };

export const communityChat: Record<Locale, CommunityChatEntry> = withLocaleFallback<CommunityChatEntry>({
  'zh-CN': {
    platform: 'feishu',
    label: '飞书交流群',
    title: 'OpenTV 官方交流群',
    description: '用飞书扫码，和其他创作者分享作品、交流技巧。',
    open: '打开飞书入群',
  },
  'en-US': discord,
  'ja-JP': {
    ...discord,
    title: 'OpenTV の Discord',
    tooltip: '#opentv で作品を共有したり質問したりできます',
    description: 'OpenDesign サーバーに参加して、#opentv でクリエイターと交流しましょう。',
    join: 'サーバーに参加',
    open: '#opentv を開く',
  },
  'ko-KR': {
    ...discord,
    title: 'OpenTV Discord',
    tooltip: '#opentv에서 작품을 공유하고 질문해 보세요',
    description: 'OpenDesign 서버에 가입한 후 #opentv에서 다른 크리에이터와 이야기해 보세요.',
    join: '서버 가입',
    open: '#opentv 열기',
  },
});
