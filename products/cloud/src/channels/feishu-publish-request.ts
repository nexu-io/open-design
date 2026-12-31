import { createHash, randomUUID } from 'node:crypto';
import type { PublishApproval } from '../../shared/publish-approval.ts';
import { channelMessages } from './i18n.ts';
import { rewriteOutboundChannelMessageForMergedSite } from './merged-site-urls.ts';
import { emitChannelReplies, type ChannelRouterDeps } from './router-helpers.ts';
import type { ChannelCoordinatorPort, ChannelDeployPort, ChannelStorePort } from './types.ts';
import { isBoundChannelOwner, type ChannelAdapter, type DecryptedChannel, type InboundChannelEvent } from './types.ts';

// This path only requests review. The owner must initiate publication in
// their DM, where the usual deployment and browser approval checks apply.
export async function requestFeishuPublication(
  deps: ChannelRouterDeps, channel: DecryptedChannel, event: InboundChannelEvent,
  adapter: ChannelAdapter, fetchImpl: typeof fetch, dryRun: boolean,
) {
  const session = event.interactionAction?.sessionId;
  const sender = event.senderId;
  if (!session || !/^ou_[A-Za-z0-9_-]+$/.test(sender)) return [];
  const zh = event.contextMeta?.locale ? String(event.contextMeta.locale).startsWith('zh') : channel.config.domain !== 'lark';
  const copy = channelMessages(zh);
  const isOwner = isBoundChannelOwner(channel.config, sender);
  const owners = isOwner ? [sender] : channel.config.allowedSenders.filter((id) => isBoundChannelOwner(channel.config, id));
  let notified = false;
  for (const id of owners) {
    if (!channel.config.allowWebDeploy || dryRun) break;
    const key = `publish-request:${session}:${sender}:${id}`;
    const claimed = await deps.coordinator.claimEventDedup(channel.id, key, 300).catch(() => false);
    if (!claimed) continue;
    try {
      const review = randomUUID();
      // Keep the recipient server-side. The card and approval URL carry no recipient address.
      const saved = await deps.coordinator.saveRequest?.(`publish:${reviewKey(review, channel.id, session, id)}`, {
        eventId: review, channelId: channel.id, platform: 'feishu', senderId: sender, chatType: 'dm',
        chatId: sender, threadKey: session, isMentioned: false, text: '',
        contextMeta: { reviewer: id, zh, botId: channel.botIdentity?.botId },
      }, 86400);
      if (!saved) throw new Error('Publication review storage unavailable');
      const person = `<person id='${sender}' show_name=true show_avatar=true></person>`;
      await adapter.sendMessage(channel, rewriteOutboundChannelMessageForMergedSite({
        chatId: id, contextMeta: { receiveIdType: 'open_id' }, forceCard: true,
        title: zh ? '确认发布作品' : 'Review publication',
        text: isOwner
          ? (zh ? '请先查看任务，确认作品和版本后再发布。' : 'Check the task and version before publishing.')
          : (zh ? `${person} 想发布这份作品。请先查看任务，确认版本后再决定是否发布。`
            : `${person} requested publication. Review the task and version before publishing.`),
        actions: [{ kind: 'deploy', id: `review:${review}`, sessionId: session, label: copy.btnPublishLive }],
        links: [{ label: copy.linkViewTask, url: `${deps.publicOrigin.replace(/\/$/, '')}/agent/${encodeURIComponent(session)}` }],
      }, deps.mergedSiteBase, deps.publicOrigin), fetchImpl);
      notified = true;
    } catch {
      await deps.coordinator.releaseEventDedup?.(channel.id, key).catch(() => undefined);
    }
  }
  if (isOwner && notified) return [];
  return emitChannelReplies(deps, fetchImpl, channel, { ...event, chatId: sender }, [{
    chatId: sender, contextMeta: { receiveIdType: 'open_id' }, forceCard: true, cardTone: 'info',
    title: zh ? '作品尚未发布' : 'Work not published',
    text: notified
      ? (zh ? '已通知 Odi 拥有者。发布成功后，我会在这里把作品链接发给你。'
        : 'The Odi owner was notified. I’ll send you the public link here once the work is live.')
      : (zh ? '本次未发送新通知。请联系 Odi 拥有者确认发布。' : 'No new notification was sent. Contact the Odi owner to confirm publication.'),
  }], dryRun, adapter);
}

export function reviewKey(review: string, channel: string, session: string, reviewer: string) {
  return createHash('sha256').update(JSON.stringify([review, channel, session, reviewer])).digest('hex');
}

export async function completeFeishuPublication(
  approvalId: string, record: PublishApproval,
  deps: {
    coordinator: ChannelCoordinatorPort;
    store: Pick<ChannelStorePort, 'getByOwner'>;
    deploy: Pick<ChannelDeployPort, 'publishProject'>;
    adapter: Pick<ChannelAdapter, 'sendMessage'>;
    fetchImpl?: typeof fetch;
  },
): Promise<'published' | 'undelivered' | 'unavailable'> {
  if (record.action !== 'deploy' || record.parameters.channel !== 'feishu'
    || !record.parameters.feishuReview || record.parameters.mode !== 'publish'
    || (record.kind !== 'game' && record.kind !== 'design' && record.kind !== 'motion')) return 'unavailable';
  const review = record.parameters.feishuReview;
  const request = await deps.coordinator.takeRequest?.(`publish:${review}`);
  const reviewer = request?.contextMeta?.reviewer;
  if (!request || typeof reviewer !== 'string' || !/^ou_[A-Za-z0-9_-]+$/.test(request.senderId)) return 'unavailable';
  const owner = { workspaceId: record.workspace, ownerId: record.user };
  const channel = await deps.store.getByOwner(owner, request.channelId);
  if (!channel?.enabled || channel.platform !== 'feishu' || !channel.config.allowWebDeploy
    || channel.botIdentity?.botId !== request.contextMeta?.botId
    || !isBoundChannelOwner(channel.config, reviewer)) return 'unavailable';

  // The deploy adapter rechecks membership and consumes the exact approved intent.
  const result = await deps.deploy.publishProject(owner, {
    projectId: record.project, targetKind: record.kind, requireApproval: true,
    channelPlatform: 'feishu', approvalId, feishuReview: review,
  });
  if (result.status !== 'published' || result.projectId !== record.project || result.targetKind !== record.kind) {
    return 'unavailable';
  }
  const url = result.url && URL.canParse(result.url) ? new URL(result.url) : null;
  if (!url || url.protocol !== 'https:' || url.username || url.password) return 'undelivered';
  const zh = request.contextMeta?.zh !== false;
  try {
    await deps.adapter.sendMessage(channel, {
      chatId: request.senderId, contextMeta: { receiveIdType: 'open_id' },
      cardTone: 'done', forceCard: true,
      title: zh ? '作品已上线' : 'Your work is live',
      text: zh ? `你申请发布的作品已上线，复制链接就能分享给大家。\n\n${url.href}`
        : `The work you requested is live. Copy the link to share it.\n\n${url.href}`,
      links: [{ label: zh ? '打开作品' : 'Open work', url: url.href }],
    }, deps.fetchImpl);
    return 'published';
  } catch {
    // Delivery failure must not cause a second publication.
    return 'undelivered';
  }
}
