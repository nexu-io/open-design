import { withLocaleFallback } from './locale.ts';

const copy = {
  'zh-CN': {
    current: (plan: string) => `当前 · ${plan}`,
    local: '本地创作版',
    manage: '管理订阅',
    upgrade: '升级 Plus',
    description: '登录后免配密钥。Plus 及以上套餐支持托管生图、生视频、生音频和高并发批量生成。Go 仅含文本和代码模型。',
    perk: 'Plus 起解锁托管图像、视频和音频模型',
    estimate: (rate: number) => `仅视频，12 镜 × 5 秒 = 60 秒，按 $${rate}/秒估算`,
    tierFailure: '上次生成因套餐限制失败，未扣费',
    updated: '已同步最新 OpenDesign 套餐',
    pending: '套餐到账可能延迟，将自动复查。也可点击「刷新余额」。',
  },
  'en-US': {
    current: (plan: string) => `Current · ${plan}`,
    local: 'Local Studio',
    manage: 'Manage subscription',
    upgrade: 'Upgrade to Plus',
    description: 'Sign in without API keys. Plus and higher plans include hosted image, video and audio generation and higher batch concurrency. Go covers text and code only.',
    perk: 'Plus unlocks hosted image, video and audio models',
    estimate: (rate: number) => `Video only, 12 shots × 5s = 60s at $${rate}/s`,
    tierFailure: 'Last generation failed due to a plan limit. No charge.',
    updated: 'OpenDesign plan updated.',
    pending: 'Plan updates may take time. We’ll check again, or you can select Refresh balance.',
  },
};

export const membership = withLocaleFallback({ ...copy, 'ja-JP': copy['en-US'], 'ko-KR': copy['en-US'] });
