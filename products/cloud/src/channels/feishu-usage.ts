import { feishuAdapter, feishuBaseUrl, getFeishuTenantToken } from './adapters/feishu.ts';
import type { OwnerAmrIdentityResolver } from './cloud-runtime-helpers.ts';
import type { ChannelRouterDeps } from './router-helpers.ts';
import {
  isBoundChannelOwner, type ChannelAdapter, type ChannelOwner, type ChannelSuperAgentTurnResult, type InboundChannelEvent,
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
    const recipients = channel.config.allowedSenders.filter(id =>
      /^ou_[A-Za-z0-9_-]+$/.test(id) && isBoundChannelOwner(channel.config, id));
    if (recipients.length !== 1) return;
    const recipient = recipients[0]!;
    let group = '';
    if (charges.size && /^oc_[A-Za-z0-9_-]+$/.test(event.chatId)) {
      try {
        const request = deps.fetchImpl ?? fetch;
        const token = await getFeishuTenantToken(channel, request);
        const response = await request(feishuBaseUrl(channel.config.domain) + '/open-apis/im/v1/chats/' + event.chatId, {
          headers: { Authorization: 'Bearer ' + token }, redirect: 'error', signal: AbortSignal.timeout(2500),
        });
        const body = await response.json() as { code?: number; data?: { name?: string } };
        if (response.ok && body.code === 0 && typeof body.data?.name === 'string') {
          group = body.data.name.replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 64);
        }
      } catch {
        // Group details are optional and may require an additional Feishu scope.
      }
    }
    for (const [id, credits] of charges) {
      if (!pending.has(id)) continue;
      const key = 'media-debit:' + id;
      if (await deps.coordinator.claimEventDedup(channel.id, key, 86400)) {
        try {
          const zh = channel.config.domain !== 'lark';
          await adapter.sendMessage(channel, {
            chatId: recipient, contextMeta: { receiveIdType: 'open_id' }, forceCard: true, cardTone: 'info',
            title: (zh ? '群聊创作积分明细' : 'Group creation charge') + (group ? ' · ' + group : ''),
            text: zh ? '本次媒体生成实际扣除 ' + credits + ' 积分。\n\n如需停止该群使用，请将 Odi 移出该群聊。'
              : 'This media generation used ' + credits + ' credits.\n\nRemove Odi from the group to stop further use there.',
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
