import { guardOwnerDelivery } from './owner-delivery.ts';
import { UnrecoverableError } from 'bullmq';
import { createHash } from 'node:crypto';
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
  return async (owner: ChannelOwner, ids: string[], startedAt?: number): Promise<Map<string, string>> => {
    const charges = new Map<string, string>();
    if (!options.apiUrl || !options.internalToken || !options.resolveIdentity || !ids.length) return charges;
    const identity = await options.resolveIdentity(owner);
    if (!identity) return charges;
    const { appUserId, externalWorkspaceId, amrWorkspaceMemberId } = identity;
    const url = new URL('/api/internal/admin/users/' + encodeURIComponent(appUserId)
      + '/workspaces/' + encodeURIComponent(externalWorkspaceId) + '/usage', options.apiUrl);
    // AMR filters on consumption time. Keep a stable window across cursor pages.
    const now = Date.now();
    const start = startedAt && Number.isFinite(startedAt) && startedAt > 0 && startedAt <= now
      ? startedAt : now - 60 * 60_000;
    const from = start - 5 * 60_000;
    url.searchParams.set('from', new Date(from).toISOString());
    url.searchParams.set('to', new Date(now).toISOString());
    url.searchParams.set('sortBy', 'createdAt');
    url.searchParams.set('sortDir', 'desc');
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
      if (response.status === 401 || response.status === 403) {
        throw new UnrecoverableError(`AMR usage access denied (${response.status})`);
      }
      if (!response.ok) return charges;
      const data = await response.json() as {
        workspaceId?: string; entries?: Record<string, unknown>[]; nextCursor?: string;
      };
      if (data.workspaceId !== externalWorkspaceId || !Array.isArray(data.entries)) return charges;
      let outsideWindow = false;
      for (const row of data.entries) {
        const time = Date.parse(String(row.consumedAt ?? row.createdAt ?? ''));
        if (time < from) {
          outsideWindow = true;
          continue;
        }
        if (typeof row.id !== 'string') continue;
        const id = row.id.replace(/^workspace-usage:/, '');
        if (!targets.has(id)) continue;
        const matches = rows.get(id) ?? [];
        matches.push(row);
        rows.set(id, matches);
      }
      const cursor = data.nextCursor;
      if (outsideWindow || cursor == null || cursor === '') break;
      if (typeof cursor !== 'string' || cursors.has(cursor) || page === 9) {
        // Never certify a partial scan or repeat an overfull window five times.
        console.warn('Feishu usage window incomplete', { pages: page + 1, requestCount: targets.size });
        throw new UnrecoverableError('Incomplete usage window');
      }
      cursors.add(cursor);
      url.searchParams.set('cursor', cursor);
    }
    for (const [id, matches] of rows) {
      const row = matches[0];
      if (matches.length !== 1 || !row || row.actorMemberId !== amrWorkspaceMemberId
        || row.type !== 'model_usage' || row.balanceImpact !== 'debit' || row.usageType !== 'payg'
        || row.settlementWaived !== false) continue;
      const amount = typeof row.amountUsd === 'string' && /^-(\d+)(?:\.(\d{1,4})0*)?$/.exec(row.amountUsd);
      if (!amount || typeof row.chargeCredits !== 'string' || !/^[1-9][0-9]*$/.test(row.chargeCredits)
        || BigInt(amount[1]! + (amount[2] ?? '').padEnd(4, '0')) !== BigInt(row.chargeCredits)) {
        console.warn('Feishu usage debit skipped', { reason: 'invalid_or_inconsistent_amount' });
        continue;
      }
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
  if (channel.config.ownerSenderId !== undefined) {
    const id = channel.config.ownerSenderId;
    return id && /^ou_[A-Za-z0-9_-]+$/.test(id) ? id : undefined;
  }
  if (channel.config.accessPolicy === 'open') return undefined;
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
    const latest = await deps.store.getByOwner(owner, event.channelId);
    if (!latest?.enabled || latest.botUniqueKey !== channel.botUniqueKey
      || latest.config.ownerBindingId !== channel.config.ownerBindingId || uniqueRecipient(latest) !== recipient) {
      await deps.coordinator.releaseEventDedup?.(event.channelId, key);
      return;
    }
    if (member) {
      card.contextMeta.billingOwner = recipient;
      card.contextMeta.billingBindingId = channel.config.ownerBindingId;
      card.contextMeta.billingAction = action;
      return;
    }
    const bindingId = latest.config.ownerBindingId;
    const guard = guardOwnerDelivery(request, async () => {
      const live = await deps.store.getByOwner(owner, event.channelId);
      return !!live?.enabled && live.botUniqueKey === latest.botUniqueKey
        && live.config.ownerBindingId === bindingId && uniqueRecipient(live) === recipient;
    });
    await adapter.sendMessage(latest, {
      chatId: recipient, contextMeta: { receiveIdType: 'open_id', billingAlert: true },
      forceCard: true, cardTone: 'info',
      title: (zh ? '群聊创作未完成' : 'Group creation could not finish') + (group ? ' · ' + group : ''),
      text: (daily ? (zh ? '今天的创作额度已用完。' : 'The daily creation limit has been reached.')
        : (zh ? '当前积分不足，群成员暂时无法继续创作。' : 'Group members cannot continue due to insufficient credits.'))
        + '\n' + action,
    }, guard.request);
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

export type ReceiptJob = {
  owner: ChannelOwner;
  channelId: string;
  botKey: DecryptedChannel['botUniqueKey'];
  recipient: string;
  bindingId?: string;
  chatId: string;
  senderId: string;
  senderName?: string;
  startedAt?: number;
  receiptId: string;
  ids: string[];
  work?: NonNullable<ChannelSuperAgentTurnResult['mediaDebits']>[number];
};

export async function deliverReceipt(
  deps: ChannelRouterDeps, job: ReceiptJob, adapter: Pick<ChannelAdapter, 'sendMessage'> = feishuAdapter,
): Promise<void> {
  const { owner, channelId, recipient, ids, receiptId } = job;
  const active = async () => {
    const current = await deps.store.getByOwner(owner, channelId);
    return current?.enabled && current.platform === 'feishu' && current.botUniqueKey === job.botKey
      && current.config.ownerBindingId === job.bindingId && uniqueRecipient(current) === recipient ? current : null;
  };
  const initial = await active();
  if (!initial) return;
  const charges = await deps.readUsage?.(owner, ids, job.startedAt);
  if (!charges || !ids.every(id => charges.has(id))) throw new Error('Unverified usage');
  const total = ids.reduce((sum, id) => sum + BigInt(charges.get(id)!), 0n);
  if (total <= 0n) return;
  const self = recipient === job.senderId;
  const known = label(job.senderName, 40);
  const { group, member } = await groupDetails(initial, job.chatId, known || self ? '' : job.senderId, deps.fetchImpl ?? fetch)
    .catch(() => ({ group: '', member: null }));
  if (!await active()) return;
  // Reserve before sending. Never replay an uncertain POST, even if its response was lost.
  if (!await deps.coordinator.claimEventDedup(channelId, 'receipt:' + receiptId, 7 * 86400)) return;
  const channel = await active();
  if (!channel) return;
  const zh = channel.config.domain !== 'lark';
  const guard = guardOwnerDelivery(deps.fetchImpl ?? fetch, async () => !!await active());
  try {
    await adapter.sendMessage(channel, {
      chatId: recipient, contextMeta: { receiveIdType: 'open_id', receiptId }, forceCard: true, cardTone: 'info',
      title: (zh ? '群聊创作积分明细' : 'Group creation charge') + (group ? ' · ' + group : ''),
      text: receiptText(zh, known || member?.name || '', self, total.toString(), job.work),
    }, guard.request);
  } catch {
    if (guard.revoked) return;
    // An accepted POST may have lost its response. A retry could duplicate the private notice.
    console.warn('Feishu receipt delivery unconfirmed', { channelId, receiptId });
  }
}

export async function approvalSource(
  deps: ChannelRouterDeps, event: InboundChannelEvent, chatId: string, approvalId: string,
): Promise<InboundChannelEvent> {
  if (event.platform !== 'feishu' || event.chatType !== 'group') return event;
  const original = await deps.coordinator.takeRequest?.(usageOriginKey(event, chatId, approvalId)).catch(() => null);
  return { ...event, senderId: original?.senderId ?? 'unknown', senderName: undefined };
}

export async function notifyFeishuUsage(
  deps: ChannelRouterDeps, owner: ChannelOwner, event: InboundChannelEvent,
  result: ChannelSuperAgentTurnResult, adapter: Pick<ChannelAdapter, 'sendMessage'> = feishuAdapter,
  approval?: { senderId: string; bindingId: unknown },
): Promise<void> {
  if (event.platform !== 'feishu' || event.chatType !== 'group' || result.state !== 'idle'
    || !result.mediaRequestIds?.length || (!deps.readUsage && !deps.queueUsage)) return;
  const ids = [...new Set(result.mediaRequestIds)].sort();
  try {
    const channel = await deps.store.getByOwner(owner, event.channelId);
    if (!channel?.enabled || channel.platform !== 'feishu') return;
    const recipient = uniqueRecipient(channel);
    if (!recipient || (approval && (approval.senderId !== recipient
      || approval.bindingId !== channel.config.ownerBindingId))) return;
    const receiptId = createHash('sha256').update(JSON.stringify([event.channelId, result.chatId,
      result.mediaTurnId || ids])).digest('hex').slice(0, 32);
    const job: ReceiptJob = {
      owner: { ownerId: owner.ownerId, workspaceId: owner.workspaceId },
      startedAt: result.mediaTurnStartedAt,
      channelId: channel.id, botKey: channel.botUniqueKey, bindingId: channel.config.ownerBindingId, recipient, chatId: event.chatId,
      senderId: event.senderId, senderName: event.senderName, receiptId, ids,
      work: ids.length === 1 ? result.mediaDebits?.find(item => item.requestId === ids[0]) : undefined,
    };
    if (!deps.queueUsage) return await deliverReceipt(deps, job, adapter);
    // A timed-out add may still succeed. Never enqueue a second job or send inline.
    let deadline: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        deps.queueUsage(job),
        new Promise<never>((_, reject) => {
          deadline = setTimeout(() => reject(new Error('Receipt enqueue timeout')), 1000);
        }),
      ]);
    } finally {
      clearTimeout(deadline);
    }
  } catch (error) {
    deps.logger?.warn('Could not schedule Feishu usage notice', {
      channelId: event.channelId, reason: error instanceof UnrecoverableError ? 'terminal' : 'enqueue_failed',
    });
  }
}
