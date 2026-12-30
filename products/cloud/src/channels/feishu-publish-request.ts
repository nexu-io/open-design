import { channelMessages } from './i18n.ts';
import { rewriteOutboundChannelMessageForMergedSite } from './merged-site-urls.ts';
import { emitChannelReplies, type ChannelRouterDeps } from './router-helpers.ts';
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
      const person = `<person id='${sender}' show_name=true show_avatar=true></person>`;
      await adapter.sendMessage(channel, rewriteOutboundChannelMessageForMergedSite({
        chatId: id, contextMeta: { receiveIdType: 'open_id' }, forceCard: true,
        title: zh ? '确认发布作品' : 'Review publication',
        text: isOwner
          ? (zh ? '请先查看任务，确认作品和版本后再发布。' : 'Check the task and version before publishing.')
          : (zh ? `${person} 想发布这份作品。请先查看任务，确认版本后再决定是否发布。`
            : `${person} requested publication. Review the task and version before publishing.`),
        actions: [{ kind: 'deploy', id: session, sessionId: session, label: copy.btnPublishLive }],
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
      ? (zh ? '已通知 Odi 拥有者。只有拥有者可以确认发布，你可以继续在群里预览作品。'
        : 'The Odi owner was notified. Only they can publish. You can still preview the work in the group.')
      : (zh ? '本次未发送新通知。请联系 Odi 拥有者确认发布。' : 'No new notification was sent. Contact the Odi owner to confirm publication.'),
  }], dryRun, adapter);
}
