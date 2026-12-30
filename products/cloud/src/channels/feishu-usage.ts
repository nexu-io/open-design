import { feishuAdapter, feishuBaseUrl, getFeishuTenantToken } from './adapters/feishu.ts';
import type { OwnerAmrIdentityResolver } from './cloud-runtime-helpers.ts';
import type { ChannelRouterDeps } from './router-helpers.ts';
import {
  isBoundChannelOwner, type ChannelAdapter, type DecryptedChannel, type OutboundChannelMessage, type ChannelOwner, type ChannelSuperAgentTurnResult, type InboundChannelEvent,
} from './types.ts';

type UsageOptions = {
  apiUrl?: string;
  internalToken?: string;
  resolveIdentity?: OwnerAmrIdentityResolver;
  fetchImpl?: typeof fetch;
};

// The console uses this same workspace usage projection. Match only a posted PAYG
// debit for the exact upstream request. List prices and plan contributions are not debits.
export function createUsageReader(options: UsageOptions) {
  return async (owner: ChannelOwner, ids: string[]): Promise<Map<string, string>> => {
    const charges = new Map<string, string>();
    if (!options.apiUrl || !options.internalToken || !options.resolveIdentity || !ids.length) return charges;
    const identity = await options.resolveIdentity(owner);
    if (!identity) return charges;
    const { appUserId, externalWorkspaceId, amrWorkspaceMemberId } = identity;
    const url = new URL('/api/internal/admin/users/' + encodeURIComponent(appUserId)
      + '/workspaces/' + encodeURIComponent(externalWorkspaceId) + '/usage', options.apiUrl);
    url.searchParams.set('limit', '100');
    url.searchParams.set('actorMemberId', amrWorkspaceMemberId);
    url.searchParams.set('skipTotal', '1');
    const targets = new Set(ids);
    const rows = new Map<string, Record<string, unknown>[]>();
    const cursors = new Set<string>();
    const signal = AbortSignal.timeout(12000);
    // Follow the event-time cursor, bounded even on a busy workspace or a broken cursor.
    for (let page = 0; page < 10; page++) {
      const response = await (options.fetchImpl ?? fetch)(url.toString(), {
        headers: { 'x-internal-token': options.internalToken }, redirect: 'error', signal,
      });
      if (!response.ok) break;
      const data = await response.json() as {
        workspaceId?: string; entries?: Record<string, unknown>[]; nextCursor?: string;
      };
      if (data.workspaceId !== externalWorkspaceId || !Array.isArray(data.entries)) return charges;
      for (const row of data.entries) {
        if (typeof row.id !== 'string') continue;
        const id = row.id.replace(/^workspace-usage:/, '');
        if (!targets.has(id)) continue;
        const matches = rows.get(id) ?? [];
        matches.push(row);
        rows.set(id, matches);
      }
      const cursor = data.nextCursor;
      if (rows.size === targets.size || typeof cursor !== 'string' || !cursor || cursors.has(cursor)) break;
      cursors.add(cursor);
      url.searchParams.set('cursor', cursor);
    }
    for (const [id, matches] of rows) {
      const row = matches[0];
      if (matches.length !== 1 || !row || row.actorMemberId !== amrWorkspaceMemberId
        || row.type !== 'model_usage' || row.balanceImpact !== 'debit' || row.usageType !== 'payg'
        || row.settlementWaived !== false || typeof row.amountUsd !== 'string' || !/^-\d+\.\d{4}$/.test(row.amountUsd)
        || typeof row.chargeCredits !== 'string' || !/^[1-9][0-9]*$/.test(row.chargeCredits)) continue;
      // AMR uses 10,000 credits per USD. Compare decimal strings without rounding.
      if (BigInt(row.amountUsd.slice(1).replace('.', '')) !== BigInt(row.chargeCredits)) continue;
      charges.set(id, row.chargeCredits);
    }
    return charges;
  };
}

function label(value: unknown, limit: number): string {
  if (typeof value !== 'string' || /(?:https?:|www\.|ou_|<at\b|[\r\n])/i.test(value)) return '';
  const clean = value.replace(/[^\p{L}\p{N}\p{M} ·，、。！？：—-]/gu, '').trim();
  return clean.length > limit ? clean.slice(0, limit) + '…' : clean;
}

async function findGroupMember(
  request: typeof fetch, chatUrl: string, headers: Record<string, string>, senderId: string,
): Promise<{ name: string } | null> {
  if (!/^ou_[A-Za-z0-9_-]+$/.test(senderId)) return null;
  const signal = AbortSignal.timeout(3000);
  const query = new URLSearchParams({ member_id_type: 'open_id', page_size: '100' });
  for (let page = 0; page < 5; page++) {
    const response = await request(chatUrl + '/members?' + query, { headers, redirect: 'error', signal });
    if (!response.ok) break;
    const body = await response.json() as {
      code?: number;
      data?: { items?: Array<{ member_id?: string; name?: string }>; has_more?: boolean; page_token?: string };
    };
    if (body.code !== 0 || !Array.isArray(body.data?.items)) break;
    const match = body.data.items.find(item => item.member_id === senderId);
    if (match) return { name: label(match.name, 40) };
    if (!body.data.has_more || !body.data.page_token) break;
    query.set('page_token', body.data.page_token);
  }
  return null;
}

async function groupDetails(
  channel: DecryptedChannel, chatId: string, memberId: string, request: typeof fetch,
) {
  if (!/^oc_[A-Za-z0-9_-]+$/.test(chatId)) return { group: '', member: null };
  const token = await getFeishuTenantToken(channel, request);
  const headers = { Authorization: 'Bearer ' + token };
  const url = feishuBaseUrl(channel.config.domain) + '/open-apis/im/v1/chats/' + chatId;
  const [group, member] = await Promise.all([
    request(url, { headers, redirect: 'error', signal: AbortSignal.timeout(2500) }).then(async response => {
      if (!response.ok) return '';
      const body = await response.json() as { code?: number; data?: { name?: string } };
      return body.code === 0 ? label(body.data?.name, 64) : '';
    }).catch(() => ''),
    findGroupMember(request, url, headers, memberId).catch(() => null),
  ]);
  return { group, member };
}

function uniqueRecipient(channel: DecryptedChannel): string | undefined {
  const recipients = channel.config.allowedSenders.filter(id =>
    /^ou_[A-Za-z0-9_-]+$/.test(id) && isBoundChannelOwner(channel.config, id));
  return recipients.length === 1 ? recipients[0] : undefined;
}

// The throttle covers both delivery paths. A membership lookup failure must never
// expose a private account in the group or suppress the original sender's error.
export async function prepareFeishuBillingAlert(
  deps: ChannelRouterDeps, owner: ChannelOwner, event: InboundChannelEvent,
  card: OutboundChannelMessage, adapter: Pick<ChannelAdapter, 'sendMessage'> = feishuAdapter,
): Promise<void> {
  const code = card.contextMeta?.errorCode;
  if (event.platform !== 'feishu' || event.chatType !== 'group' || card.chatId !== event.chatId
    || (code !== 'BILLING_INSUFFICIENT_CREDITS' && code !== 'BILLING_DAILY_LIMIT_EXCEEDED')) return;
  const daily = code === 'BILLING_DAILY_LIMIT_EXCEEDED';
  const key = 'billing-alert:' + event.chatId + ':' + code;
  let claimed = false;
  try {
    const channel = await deps.store.getByOwner(owner, event.channelId);
    if (!channel?.enabled || channel.platform !== 'feishu') return;
    const zh = channel.config.domain !== 'lark';
    const reason = zh
      ? (daily ? '今天的创作额度已用完，明天再试试吧。' : '当前积分不足，暂时无法继续创作。')
      : (daily ? 'The daily creation limit has been reached. Try again tomorrow.' : 'There are not enough credits to continue.');
    const action = zh
      ? (daily ? '如需继续创作，请调整使用额度。' : '请帮忙补充积分。')
      : (daily ? 'Please adjust the daily limit to continue.' : 'Please add credits to continue.');
    card.title = zh ? '这次创作未完成' : 'Creation could not finish';
    card.text = reason;
    card.contextMeta = { ...card.contextMeta, feishuAuthor: event.senderId, billingAlert: true };
    const recipient = uniqueRecipient(channel);
    if (!recipient) {
      card.text += zh ? '请联系 Odi 拥有者。' : ' Contact the Odi owner.';
      return;
    }
    if (recipient === event.senderId) {
      card.text += '\n' + action;
      return;
    }
    claimed = await deps.coordinator.claimEventDedup(event.channelId, key, 30 * 60);
    if (!claimed) return;
    const request = deps.fetchImpl ?? fetch;
    const { group, member } = await groupDetails(channel, event.chatId, recipient, request)
      .catch(() => ({ group: '', member: null }));
    if (member) {
      card.contextMeta.billingOwner = recipient;
      card.contextMeta.billingAction = action;
      return;
    }
    await adapter.sendMessage(channel, {
      chatId: recipient, contextMeta: { receiveIdType: 'open_id', billingAlert: true },
      forceCard: true, cardTone: 'info',
      title: (zh ? '群聊创作未完成' : 'Group creation could not finish') + (group ? ' · ' + group : ''),
      text: (daily ? (zh ? '今天的创作额度已用完。' : 'The daily creation limit has been reached.')
        : (zh ? '当前积分不足，群成员暂时无法继续创作。' : 'Group members cannot continue due to insufficient credits.'))
        + '\n' + action,
    }, request);
  } catch {
    if (claimed) await deps.coordinator.releaseEventDedup?.(event.channelId, key).catch(() => {});
    deps.logger?.warn('Feishu owner alert unavailable', { channelId: event.channelId });
    card.text += /[\u4e00-\u9fff]/.test(card.text) ? '请联系 Odi 拥有者。' : ' Contact the Odi owner.';
  }
}

function receiptText(
  zh: boolean, author: string, self: boolean, credits: string,
  work?: NonNullable<ChannelSuperAgentTurnResult['mediaDebits']>[number],
): string {
  const types = { image: ['图片', 'image'], video: ['视频', 'video'], audio: ['音频', 'audio'], '3d': ['3D 模型', '3D model'] };
  const kind = work && types[work.modality];
  const title = label(work?.title, 48);
  if (zh) {
    const who = self ? '你用 Odi' : (author || '一位群成员') + '用你的 Odi';
    const what = (kind?.[0] ?? '作品') + (title ? '《' + title + '》' : '');
    return who + ' 生成了' + what + '。\n本次扣除 ' + credits + ' 积分。\n\n如需停止群内创作，可将 Odi 移出该群。';
  }
  const who = self ? 'You used Odi' : (author || 'A group member') + ' used your Odi';
  return who + ' to generate ' + (kind?.[1] ?? 'media') + (title ? ' “' + title + '”' : '')
    + '.\nCredits charged: ' + credits + '.\n\nRemove Odi from the group to stop further use there.';
}

export function usageOriginKey(event: InboundChannelEvent, session: string, approval: string): string {
  return 'usage-origin:' + JSON.stringify([event.channelId, event.chatId, session, approval]);
}

// Check immediately and again about 15s, 1m, 3m and 10m after generation.
const retryDelaysMs = [15_000, 45_000, 120_000, 420_000];

export async function notifyFeishuUsage(
  deps: ChannelRouterDeps, owner: ChannelOwner, event: InboundChannelEvent,
  result: ChannelSuperAgentTurnResult, adapter: Pick<ChannelAdapter, 'sendMessage'> = feishuAdapter,
  retries = retryDelaysMs.length,
): Promise<void> {
  if (event.platform !== 'feishu' || event.chatType !== 'group' || result.state !== 'idle'
    || !result.mediaRequestIds?.length || !deps.readUsage) return;
  const ids = [...new Set(result.mediaRequestIds)];
  const pending = new Set(ids);
  try {
    const charges = await deps.readUsage(owner, ids);
    const channel = await deps.store.getByOwner(owner, event.channelId);
    if (!channel?.enabled || channel.platform !== 'feishu') return;
    const recipient = uniqueRecipient(channel);
    if (!recipient) return;
    const self = recipient === event.senderId;
    const known = label(event.senderName, 40);
    const { group, member } = charges.size
      ? await groupDetails(channel, event.chatId, known || self ? '' : event.senderId, deps.fetchImpl ?? fetch)
        .catch(() => ({ group: '', member: null }))
      : { group: '', member: null };
    const author = known || member?.name || '';
    for (const [id, credits] of charges) {
      if (!pending.has(id)) continue;
      const key = 'media-debit:' + id;
      if (await deps.coordinator.claimEventDedup(channel.id, key, 86400)) {
        try {
          const zh = channel.config.domain !== 'lark';
          await adapter.sendMessage(channel, {
            chatId: recipient, contextMeta: { receiveIdType: 'open_id' }, forceCard: true, cardTone: 'info',
            title: (zh ? '群聊创作积分明细' : 'Group creation charge') + (group ? ' · ' + group : ''),
            text: receiptText(zh, author, self, credits, result.mediaDebits?.find(item => item.requestId === id)),
          }, deps.fetchImpl ?? fetch);
        } catch (error) {
          await deps.coordinator.releaseEventDedup?.(channel.id, key);
          throw error;
        }
      }
      pending.delete(id);
    }
  } catch {
    deps.logger?.warn('Could not deliver Feishu usage notice', { channelId: event.channelId });
  }
  // Allow for delayed usage ingestion without holding the group response or replaying the turn.
  if (pending.size && retries > 0) {
    const delay = retryDelaysMs[retryDelaysMs.length - retries];
    const next = { ...result, mediaRequestIds: [...pending], assistantText: '', approvals: [], artifacts: [] };
    const source = { ...event, text: '', attachments: undefined, contextMeta: undefined };
    setTimeout(() => void notifyFeishuUsage(deps, owner, source, next, adapter, retries - 1), delay).unref();
  }
}
