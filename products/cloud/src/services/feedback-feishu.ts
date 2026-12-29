import { format } from 'node:url';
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

// Pin the public API host and transport independently of operator-supplied table IDs.
const origin = format({ protocol: 'https:', hostname: 'open.feishu.cn', pathname: '/open-apis' });
type Reply = {
  code?: number;
  tenant_access_token?: string;
  expire?: number;
  data?: { record?: { record_id?: string } };
};

export function createFeedbackSender(config: Config, fetchImpl: typeof fetch = fetch) {
  const { FEISHU_APP_ID: appId, FEISHU_APP_SECRET: secret,
    FEISHU_FEEDBACK_APP_TOKEN: base, FEISHU_FEEDBACK_TABLE_ID: table } = config;
  if (!appId || !secret || !base || !table) return undefined;
  const records = `${origin}/bitable/v1/apps/${encodeURIComponent(base)}/tables/${encodeURIComponent(table)}/records`;
  // One sequential sender per worker. Never persist bearer credentials with feedback.
  let token = '';
  let expiresAt = 0;

  async function post(url: string, body: unknown, bearer?: string) {
    const response = await fetchImpl(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8_000),
      headers: { 'Content-Type': 'application/json; charset=utf-8', ...(bearer && { Authorization: `Bearer ${bearer}` }) },
      body: JSON.stringify(body),
    });
    const reply = await response.json() as Reply;
    const code = Number.isInteger(reply?.code) ? reply.code : undefined;
    const error = response.ok && code === 0 ? undefined : `http_${response.status}_code_${code ?? 'invalid'}`;
    return { reply, error, ambiguous: response.status >= 500 || code === undefined };
  }

  return async (row: FeedbackForSync): Promise<FeedbackDelivery> => {
    let creating = false;
    try {
      if (!token || Date.now() >= expiresAt) {
        const { reply, error } = await post(`${origin}/auth/v3/tenant_access_token/internal`, {
          app_id: appId, app_secret: secret,
        });
        if (error || !reply.tenant_access_token) return { error: error ?? 'missing_token', ambiguous: false };
        token = reply.tenant_access_token;
        expiresAt = Date.now() + Math.max(0, Math.min(reply.expire ?? 0, 7200) - 120) * 1000;
      }
      // The database generates a v4 UUID. All attempts, including expired leases,
      // use the same Bitable client_token so a lost response cannot trigger a fresh create.
      creating = true;
      const { reply, error, ambiguous } = await post(`${records}?client_token=${row.id}`, { fields: feedbackFields(row) }, token);
      if (error) {
        token = '';
        return { error, ambiguous };
      }
      const recordId = reply.data?.record?.record_id;
      return typeof recordId === 'string' && recordId
        ? { recordId }
        : { error: 'missing_record_id', ambiguous: true };
    } catch {
      // Both request URLs and response bodies can contain sensitive data.
      return { error: creating ? 'create_unavailable' : 'auth_unavailable', ambiguous: creating };
    }
  };
}
