import { createFeishuClient } from './feishu-client.ts';
import type { userFeedback } from '../db/schema/user-feedback.ts';
import type { AppConfig } from '../infra/config.ts';

type Config = Pick<AppConfig,
  'FEISHU_APP_ID' | 'FEISHU_APP_SECRET' | 'FEISHU_FEEDBACK_APP_TOKEN' | 'FEISHU_FEEDBACK_TABLE_ID'>;
export type FeedbackForSync = Pick<typeof userFeedback.$inferSelect,
  'id' | 'message' | 'contact' | 'source' | 'sourceDetail' | 'createdAt' | 'userId' | 'distinctId' |
  'userEmail' | 'userName' | 'plan' | 'pagePath' | 'locale' | 'regionProfile'>;

const channels: Readonly<Record<string, string>> = {
  x: 'X / Twitter', wechat_article: '公众号', xiaohongshu: '小红书', bilibili: 'B站', douyin: '抖音',
  youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', github: 'GitHub', ai_assistant: 'Google / AI',
  search: 'Google / AI', friend: '朋友推荐', other: '其他',
};

export function feedbackFields(row: FeedbackForSync) {
  const plan = row.userId ? row.plan?.toLowerCase() : undefined;
  return {
    '反馈内容': row.message,
    '联系方式': row.contact ?? '',
    '了解渠道': row.source ? channels[row.source] ?? '其他' : undefined,
    '其他渠道补充': row.sourceDetail ?? '',
    '用户身份': row.userId ? '已登录用户' : '游客',
    '用户 ID / 埋点 ID': [...new Set([row.userId, row.distinctId].filter(Boolean))].join(' / '),
    '账号邮箱': row.userId ? row.userEmail ?? '' : '',
    '用户名': row.userId ? row.userName ?? '' : '',
    '当前套餐': plan && (['free', 'go', 'plus', 'pro', 'max'].includes(plan) ? plan : '其他'),
    '来源页面': row.pagePath ?? '',
    '界面语言': row.locale ?? '',
    '区域画像': row.regionProfile === 'cn' ? '国内 (cn)' : '海外 (global)',
    '提交时间': row.createdAt.getTime(),
    '跟进状态': '待查看',
    // Follow-up notes belong to the operator. We never patch an existing record.
  };
}

export type FeedbackDelivery =
  | { recordId: string }
  | { error: string; ambiguous: boolean };

export function createFeedbackSender(config: Config, fetchImpl: typeof fetch = fetch) {
  const { FEISHU_APP_ID: appId, FEISHU_APP_SECRET: secret,
    FEISHU_FEEDBACK_APP_TOKEN: base, FEISHU_FEEDBACK_TABLE_ID: table } = config;
  if (!appId || !secret || !base || !table) return undefined;
  const records = `/bitable/v1/apps/${encodeURIComponent(base)}/tables/${encodeURIComponent(table)}/records`;
  const send = createFeishuClient(appId, secret, fetchImpl);
  return async (row: FeedbackForSync): Promise<FeedbackDelivery> => {
    const result = await send(`${records}?client_token=${row.id}`, { fields: feedbackFields(row) });
    if (result.error) return { error: result.error, ambiguous: result.ambiguous };
    const recordId = result.data?.record?.record_id;
    return typeof recordId === 'string' && recordId
      ? { recordId }
      : { error: 'missing_record_id', ambiguous: true };
  };
}
