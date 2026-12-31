import type { ChannelPairingRecord, ChannelSimulateResult } from '../../shared/channels.ts';
import {
  recordChannelInbound,
  recordChannelPairing,
} from '../observability/metrics.ts';
import { generatePairingCode } from './crypto.ts';
import { channelMessages, formatChannelTemplate } from './i18n.ts';
import { isChinesePrompt } from './interaction.ts';
import { rewriteOutboundChannelMessageForMergedSite } from './merged-site-urls.ts';
import { logChannelStructured } from './observability.ts';
import { type ChannelRouterDeps, emitChannelReplies, ownerOf } from './router-helpers.ts';
import {
  hasBoundChannelOwner,
  isBoundChannelOwner,
  type ChannelAdapter,
  type DecryptedChannel,
  type InboundChannelEvent,
  type OutboundChannelMessage,
  type OutboundLinkItem,
} from './types.ts';

const PAIRING_TTL_MS = 24 * 60 * 60 * 1000;
const PAIRING_NOTIFY_DEDUP_TTL_SEC = 300;
const PAIRING_DECIDE_DEDUP_TTL_SEC = 300;
const DISCORD_API = 'https://discord.com/api/v10';
const SLACK_API = 'https://slack.com/api';

function safePublicOrigin(rawOrigin: string): string {
  const trimmed = (rawOrigin || '').trim().replace(/\/+$/, '');
  return /^https?:\/\/[^/\s]+/i.test(trimmed) ? trimmed : '';
}

export function buildChannelsPairingDeepLinks(
  publicOrigin: string,
  channelId: string,
  pairingCode: string,
): { channelsUrl?: string; pairingUrl?: string } {
  const origin = safePublicOrigin(publicOrigin);
  if (!origin) return {};
  const channelsUrl = `${origin}/settings/channels`;
  const pairingUrl = `${channelsUrl}?channelId=${encodeURIComponent(channelId)}&pairingCode=${encodeURIComponent(pairingCode)}`;
  return { channelsUrl, pairingUrl };
}

function resolveCallbackIsZh(channel: DecryptedChannel, event: InboundChannelEvent): boolean {
  const metaLocale = typeof event.contextMeta?.locale === 'string' ? event.contextMeta.locale.trim().toLowerCase() : '';
  if (metaLocale) return metaLocale.startsWith('zh');
  if (event.interactionAction?.sessionId === 'zh') return true;
  if (event.interactionAction?.sessionId === 'en') return false;
  if (event.text.trim()) return isChinesePrompt(event.text);
  return channel.platform === 'feishu' && channel.config.domain !== 'lark';
}

function formatChannelSubtitle(channel: DecryptedChannel, isZh: boolean): string {
  const wsName = channel.workspaceName?.trim();
  if (!wsName) return channel.name;
  return formatChannelTemplate(channelMessages(isZh).channelWithWorkspaceSubtitle, {
    channelName: channel.name,
    workspaceName: wsName,
  });
}

function formatRequesterLabel(pairing: Pick<ChannelPairingRecord, 'externalSenderName' | 'externalSenderId'>, isZh: boolean): string {
  const name = pairing.externalSenderName?.trim();
  const id = pairing.externalSenderId?.trim();
  if (id && /^ou_[A-Za-z0-9_-]+$/.test(id)) return `<person id='${id}' show_name=true show_avatar=true></person>`;
  if (name && id && name !== id) return `${name} (${id})`;
  return name || id || channelMessages(isZh).unknownRequester;
}

export function isPairingApprovalAction(
  action: InboundChannelEvent['interactionAction'],
): boolean {
  return action?.kind === 'pairing_approve' || action?.kind === 'pairing_reject';
}

async function resolveOwnerDmTarget(
  deps: ChannelRouterDeps,
  channel: DecryptedChannel,
  ownerSenderId: string,
  fetchImpl: typeof fetch,
): Promise<{ chatId: string; contextMeta?: Record<string, unknown> } | null> {
  const sessions = await deps.store.listSessions(channel.id, 100).catch(() => {
    // fail-open: fall back to platform-native DM lookup if session cache lookup fails.
    return [];
  });
  const dmSession = sessions.find((session) => {
    if (session.externalSenderId !== ownerSenderId) return false;
    if (channel.platform === 'slack') {
      return session.externalChatId.startsWith('D');
    }
    // Only trust an explicitly recorded DM session; Discord guild channels and non-threaded
    // Feishu groups also have externalThreadKey === externalChatId and must never receive
    // owner pairing approval cards.
    return session.contextMeta?.chatType === 'dm';
  });
  if (dmSession?.externalChatId) {
    return { chatId: dmSession.externalChatId };
  }

  if (channel.platform === 'feishu') {
    if (!ownerSenderId || ownerSenderId === 'unknown') return null;
    return {
      chatId: ownerSenderId,
      contextMeta: { receiveIdType: 'open_id' },
    };
  }

  if (channel.platform === 'discord') {
    const botToken = channel.credentials.botToken?.trim();
    if (!botToken || !/^\d{15,25}$/.test(ownerSenderId)) return null;
    try {
      const res = await fetchImpl(`${DISCORD_API}/users/@me/channels`, {
        method: 'POST',
        headers: {
          Authorization: `Bot ${botToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ recipient_id: ownerSenderId }),
      });
      if (!res.ok) return null;
      const data = (await res.json().catch(() => {
        // fail-open: malformed Discord DM response falls back to Web approval link.
        return {};
      })) as { id?: string };
      return data.id ? { chatId: data.id } : null;
    } catch {
      // fail-open: proactive DM lookup failure falls back to Web approval link.
      return null;
    }
  }

  if (channel.platform === 'slack') {
    const botToken = channel.credentials.botToken?.trim();
    if (!botToken || !ownerSenderId || ownerSenderId === 'unknown') return null;
    try {
      const res = await fetchImpl(`${SLACK_API}/conversations.open`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${botToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ users: ownerSenderId }),
      });
      if (!res.ok) return null;
      const data = (await res.json().catch(() => {
        // fail-open: malformed Slack conversations.open response falls back to Web approval link.
        return {};
      })) as { ok?: boolean; channel?: { id?: string } };
      return data.ok && data.channel?.id ? { chatId: data.channel.id } : null;
    } catch {
      // fail-open: proactive DM lookup failure falls back to Web approval link.
      return null;
    }
  }

  return null;
}

async function notifyOwnersOfPairingRequest(params: {
  deps: ChannelRouterDeps;
  fetchImpl: typeof fetch;
  channel: DecryptedChannel;
  event: InboundChannelEvent;
  pairing: ChannelPairingRecord;
  adapter: ChannelAdapter;
  isZh: boolean;
  pairingUrl?: string;
}): Promise<boolean> {
  const { deps, fetchImpl, channel, event, pairing, adapter, isZh, pairingUrl } = params;
  const ownerSenderIds = channel.config.allowedSenders
    .filter((senderId) => isBoundChannelOwner(channel.config, senderId))
    .slice(0, 3);
  if (ownerSenderIds.length === 0) return false;

  const notifyDedupEventId = `pairing_notify:${pairing.id}`;
  const shouldNotify = await deps.coordinator
    .claimEventDedup(channel.id, notifyDedupEventId, PAIRING_NOTIFY_DEDUP_TTL_SEC)
    .catch(() => {
      // fail-open: allow notification if coordinator dedup is temporarily unavailable.
      return true;
    });
  if (!shouldNotify) return true;

  const copy = channelMessages(isZh);
  const requester = formatRequesterLabel(pairing, isZh);
  const chatSource = event.chatType === 'group' ? copy.pairingSourceGroup : copy.pairingSourceDm;
  const text = formatChannelTemplate(copy.pairingOwnerNotifyText, {
    requester,
    code: pairing.code,
    source: chatSource,
    channelName: channel.name,
  });
  const links: OutboundLinkItem[] = pairingUrl
    ? [{ label: copy.pairingWebFallbackBtn, url: pairingUrl }]
    : [];

  let delivered = false;
  for (const ownerSenderId of ownerSenderIds) {
    const target = await resolveOwnerDmTarget(deps, channel, ownerSenderId, fetchImpl);
    if (!target) continue;
    const approvalCard: OutboundChannelMessage = rewriteOutboundChannelMessageForMergedSite({
      chatId: target.chatId,
      title: channel.platform === 'feishu' ? (isZh ? '一起创作申请' : 'Request to create together') : copy.pairingOwnerNotifyTitle,
      subtitle: formatChannelSubtitle(channel, isZh),
      statusLabel: channel.platform === 'feishu' ? (isZh ? '待审核' : 'Pending') : copy.pairingRequiredStatus,
      cardTone: 'approval',
      forceCard: true,
      text: channel.platform === 'feishu'
        ? (isZh ? `${requester} 想和你一起创作。通过后，对方使用 Odi 会消耗当前工作区的额度。`
          : `${requester} wants to create with you. Their tasks will use this workspace’s credits.`)
        : text,
      footer: channel.platform === 'feishu' ? undefined : copy.pairingOwnerNotifyFooter,
      actions: [
        {
          id: pairing.id,
          label: channel.platform === 'feishu' && isZh ? '同意' : copy.pairingBtnApprove,
          kind: 'pairing_approve',
          sessionId: copy.shortLocaleCode,
        },
        {
          id: pairing.id,
          label: copy.pairingBtnReject,
          kind: 'pairing_reject',
          sessionId: copy.shortLocaleCode,
        },
      ],
      ...(channel.platform !== 'feishu' && links.length > 0 ? { links } : {}),
      contextMeta: {
        locale: copy.localeCode,
        ...target.contextMeta,
      },
    }, deps.mergedSiteBase, deps.publicOrigin);
    try {
      const sendRes = await adapter.sendMessage(channel, approvalCard, fetchImpl);
      delivered = true;
      await deps.store.recordMessage({
        channelId: channel.id,
        direction: 'outbound',
        externalChatId: target.chatId,
        externalSenderId: ownerSenderId,
        summary: approvalCard.text.slice(0, 400),
        status: sendRes?.deliveryStage === 'provider_accepted' ? 'accepted' : 'sent',
      }).catch(() => {
        // fail-open: audit record is non-blocking.
      });
    } catch (error) {
      deps.logger?.warn('Failed to push interactive pairing approval card to owner', {
        channelId: channel.id,
        platform: channel.platform,
        ownerSenderId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  if (!delivered) {
    await deps.coordinator.releaseEventDedup?.(channel.id, notifyDedupEventId).catch(() => {
      // fail-open: dedup expires via TTL if explicit release fails.
    });
  }
  return delivered;
}

export async function handlePairingRequiredPolicy(params: {
  deps: ChannelRouterDeps;
  fetchImpl: typeof fetch;
  channel: DecryptedChannel;
  event: InboundChannelEvent;
  dryRun: boolean;
  adapter: ChannelAdapter;
}): Promise<ChannelSimulateResult> {
  const { deps, fetchImpl, channel, event, dryRun, adapter } = params;
  const { store, publicOrigin } = deps;
  const hasExistingOwner = hasBoundChannelOwner(channel.config);
  let pairing = await store.findPendingPairingBySender(channel.id, event.senderId);
  if (!pairing || Date.parse(pairing.expiresAt) < Date.now()) {
    pairing = await store.createPairing({
      channelId: channel.id,
      kind: 'pairing_request',
      code: generatePairingCode(8),
      externalSenderId: event.senderId,
      externalSenderName: event.senderName ?? null,
      role: hasExistingOwner ? 'collaborator' : 'owner',
      expiresAt: new Date(Date.now() + PAIRING_TTL_MS).toISOString(),
    });
    if (!dryRun) {
      recordChannelPairing({ platform: channel.platform, outcome: 'requested' });
    }
  }
  if (!dryRun) {
    recordChannelInbound({ platform: channel.platform, outcome: 'rejected', reason: 'pairing_required' });
    logChannelStructured('info', {
      component: 'channels-router',
      event: 'channel_inbound_pairing_required',
      platform: channel.platform,
      channel_id: channel.id,
      workspace_id: channel.workspaceId,
      error_code: 'PAIRING_REQUIRED',
      reason: 'pairing_required',
    });
  }

  const isZh = isChinesePrompt(event.text);
  const copy = channelMessages(isZh);
  const { channelsUrl, pairingUrl } = buildChannelsPairingDeepLinks(publicOrigin, channel.id, pairing.code);

  const privateRequest = channel.platform === 'feishu' && hasExistingOwner;
  const ttl = Math.ceil((Date.parse(pairing.expiresAt) - Date.now()) / 1000);
  let retained = false;
  if (privateRequest && !dryRun && pairing.role === 'collaborator' && ttl > 0) {
    retained = await deps.coordinator.saveRequest?.(`${channel.id}:${pairing.id}`, event, ttl)
      .catch(() => false) ?? false;
  }
  let ownerNotified = false;
  if (!dryRun && hasExistingOwner) {
    ownerNotified = await notifyOwnersOfPairingRequest({
      deps,
      fetchImpl,
      channel,
      event,
      pairing,
      adapter,
      isZh,
      pairingUrl,
    });
  }

  if (privateRequest) {
    const dm = event.chatType === 'dm';
    const target = dm ? event.chatId : event.senderId;
    if (!dm && !/^ou_[A-Za-z0-9_-]+$/.test(target)) {
      return { handled: false, ignoredReason: 'pairing_required', replies: [] };
    }
    const pending: OutboundChannelMessage = {
      chatId: target,
      title: isZh ? '申请一起创作' : 'Request to create together',
      statusLabel: isZh ? '审核中' : 'Pending',
      cardTone: 'approval', forceCard: true,
      text: ownerNotified
        ? (isZh ? '已向拥有者发送申请，结果会在这里通知你。创建自己的 Odi 不会影响这次申请。'
          : 'The owner has received your request. We’ll notify you here. Creating your own Odi won’t affect this request.')
        : (isZh ? `未能通知拥有者，请将申请码 ${pairing.code} 私发给对方。请在 24 小时内完成审核。`
          : `Couldn’t notify the owner. Share code ${pairing.code} privately with them for review within 24 hours.`),
      links: channelsUrl ? [{ label: isZh ? '去创建我的 Odi' : 'Create my Odi', url: channelsUrl }] : [],
      contextMeta: { locale: copy.localeCode, ...(!dm ? { receiveIdType: 'open_id' } : {}) },
    };
    if (retained && event.text.trim() && !event.contextMeta?.nonTextAttachment && !event.interactionAction) {
      const quote = event.text.trim().slice(0, 180).replace(/[\r\n]+/g, ' ')
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/([\[\]*_`])/g, '\\$1');
      pending.text += `\n\n> ${quote}`;
    }
    const replies = await emitChannelReplies(deps, fetchImpl, channel, { ...event, chatId: target },
      [pending], dryRun, adapter, undefined, async (messageId) => {
        if (!retained) return;
        await deps.coordinator.saveRequest?.(`card:${channel.id}:${pairing.id}`, {
          ...event, messageId, text: '', contextMeta: undefined,
        }, ttl);
      });
    return { handled: false, ignoredReason: 'pairing_required', replies };
  }

  const links: OutboundLinkItem[] = [];
  if (!hasExistingOwner) {
    if (pairingUrl) links.push({ label: copy.pairingOpenChannelsBtn, url: pairingUrl });
  } else {
    if (pairingUrl) links.push({ label: copy.pairingApproveBtn, url: pairingUrl });
    if (channelsUrl) links.push({ label: copy.pairingSetupOwnBtn, url: channelsUrl });
  }

  const outbound: OutboundChannelMessage = !hasExistingOwner
    ? {
        chatId: event.chatId,
        threadId: event.threadId,
        replyToMessageId: event.messageId,
        title: copy.pairingRequiredTitle,
        subtitle: copy.pairingRequiredSubtitle,
        statusLabel: copy.pairingRequiredStatus,
        cardTone: 'approval',
        forceCard: true,
        text: formatChannelTemplate(copy.pairingRequiredOwnerText, {
          code: pairing.code,
          channelName: channel.name,
        }),
        footer: copy.pairingRequiredOwnerFooter,
        ...(links.length > 0 ? { links } : {}),
        contextMeta: event.contextMeta,
      }
    : {
        chatId: event.chatId,
        threadId: event.threadId,
        replyToMessageId: event.messageId,
        title: copy.pairingRequiredCollabTitle,
        subtitle: copy.pairingRequiredCollabSubtitle,
        statusLabel: copy.pairingRequiredStatus,
        cardTone: 'approval',
        forceCard: true,
        text: formatChannelTemplate(
          ownerNotified ? copy.pairingRequiredCollabNotifiedText : copy.pairingRequiredText,
          { code: pairing.code, channelName: channel.name },
        ),
        footer: copy.pairingRequiredFooter,
        ...(links.length > 0 ? { links } : {}),
        contextMeta: event.contextMeta,
      };

  const replies = await emitChannelReplies(deps, fetchImpl, channel, event, [outbound], dryRun, adapter);
  return { handled: false, ignoredReason: 'pairing_required', replies };
}

function buildTerminalPairingCard(params: {
  channel: DecryptedChannel;
  event: InboundChannelEvent;
  pairing: ChannelPairingRecord;
  outcome: 'approved' | 'rejected' | 'expired';
  isZh: boolean;
  pairingUrl?: string;
}): OutboundChannelMessage {
  const { channel, event, pairing, outcome, isZh, pairingUrl } = params;
  const copy = channelMessages(isZh);
  const requester = formatRequesterLabel(pairing, isZh);
  const statusLabel = outcome === 'approved'
    ? copy.pairingStatusApproved
    : outcome === 'rejected'
      ? copy.pairingStatusRejected
      : copy.pairingStatusExpired;
  if (channel.platform === 'feishu') {
    return {
      chatId: event.chatId, threadId: event.threadId,
      title: isZh ? '一起创作申请' : 'Request to create together',
      statusLabel, cardTone: outcome === 'approved' ? 'done' : 'info', forceCard: true,
      text: isZh ? `${requester} 的申请${statusLabel}。` : `${requester} · ${statusLabel}`,
      contextMeta: { ...event.contextMeta, locale: copy.localeCode },
    };
  }
  const title = outcome === 'approved'
    ? copy.pairingDecidedApprovedTitle
    : outcome === 'rejected'
      ? copy.pairingDecidedRejectedTitle
      : copy.pairingDecidedExpiredTitle;
  const template = outcome === 'approved'
    ? copy.pairingDecidedApprovedText
    : outcome === 'rejected'
      ? copy.pairingDecidedRejectedText
      : copy.pairingDecidedExpiredText;
  const links: OutboundLinkItem[] = pairingUrl
    ? [{ label: copy.pairingWebFallbackBtn, url: pairingUrl }]
    : [];
  return {
    chatId: event.chatId,
    threadId: event.threadId,
    title,
    subtitle: formatChannelSubtitle(channel, isZh),
    statusLabel,
    cardTone: outcome === 'approved' ? 'done' : 'info',
    forceCard: true,
    text: formatChannelTemplate(template, {
      requester,
      code: pairing.code,
      channelName: channel.name,
    }),
    footer: copy.pairingDecidedFooter,
    ...(links.length > 0 ? { links } : {}),
    contextMeta: {
      ...event.contextMeta,
      locale: copy.localeCode,
    },
  };
}

function resolveEditableCardMessageId(event: InboundChannelEvent): string | undefined {
  if (event.platform === 'discord') {
    const sourceId = typeof event.contextMeta?.sourceMessageId === 'string'
      ? event.contextMeta.sourceMessageId.trim()
      : '';
    return sourceId || undefined;
  }
  const msgId = typeof event.messageId === 'string' ? event.messageId.trim() : '';
  return msgId || undefined;
}

export async function handlePairingApprovalInteraction(params: {
  onDecision?: (pairing: ChannelPairingRecord, approved: boolean) => Promise<void>;
  deps: ChannelRouterDeps;
  fetchImpl: typeof fetch;
  channel: DecryptedChannel;
  event: InboundChannelEvent;
  dryRun: boolean;
  adapter: ChannelAdapter;
}): Promise<ChannelSimulateResult> {
  const { deps, fetchImpl, channel, event, dryRun, adapter } = params;
  const action = event.interactionAction!;
  const isZh = resolveCallbackIsZh(channel, event);
  const copy = channelMessages(isZh);
  const latestChannel = (await deps.store.getByIdPublic(channel.id).catch(() => {
    // fail-open: fall back to incoming channel snapshot when store refresh fails.
    return null;
  })) ?? channel;
  const owner = ownerOf(latestChannel);

  if (!isBoundChannelOwner(latestChannel.config, event.senderId)) {
    const replies = await emitChannelReplies(deps, fetchImpl, latestChannel, event, [{
      chatId: event.chatId,
      threadId: event.threadId,
      replyToMessageId: event.messageId,
      text: copy.pairingOwnerOnlyAction,
      contextMeta: event.contextMeta,
    }], dryRun, adapter);
    return { handled: false, command: action.kind, ignoredReason: 'forbidden', replies };
  }

  if (deps.authorizeActor) {
    const authz = await deps.authorizeActor(owner, event, 'write');
    if (!authz.allowed) {
      const replies = await emitChannelReplies(deps, fetchImpl, latestChannel, event, [{
        chatId: event.chatId,
        threadId: event.threadId,
        replyToMessageId: event.messageId,
        text: copy.approveForbidden,
        contextMeta: event.contextMeta,
      }], dryRun, adapter);
      return { handled: false, command: action.kind, ignoredReason: 'forbidden', replies };
    }
  }

  const pairingId = action.targetId?.trim() || '';
  const pairing = pairingId ? await deps.store.findPairingById(latestChannel.id, pairingId) : null;
  if (!pairing) {
    const replies = await emitChannelReplies(deps, fetchImpl, latestChannel, event, [{
      chatId: event.chatId,
      threadId: event.threadId,
      replyToMessageId: event.messageId,
      text: copy.pairingNotFound,
      contextMeta: event.contextMeta,
    }], dryRun, adapter);
    return { handled: true, command: action.kind, replies };
  }

  const { pairingUrl } = buildChannelsPairingDeepLinks(deps.publicOrigin, latestChannel.id, pairing.code);
  const publishTerminalCard = async (outcome: 'approved' | 'rejected' | 'expired') => {
    const terminalCard = rewriteOutboundChannelMessageForMergedSite(
      buildTerminalPairingCard({
        channel: latestChannel,
        event,
        pairing,
        outcome,
        isZh,
        pairingUrl,
      }),
      deps.mergedSiteBase,
      deps.publicOrigin,
    );
    const editableId = resolveEditableCardMessageId(event);
    if (!dryRun && editableId && typeof adapter.updateMessage === 'function') {
      try {
        await adapter.updateMessage(latestChannel, editableId, terminalCard, fetchImpl);
        await deps.store.recordMessage({
          channelId: latestChannel.id,
          direction: 'outbound',
          externalChatId: event.chatId,
          externalSenderId: event.senderId,
          summary: terminalCard.text.slice(0, 400),
          status: 'sent',
        }).catch(() => {
          // fail-open: audit record is non-blocking.
        });
        return [{
          ...(terminalCard.title ? { title: terminalCard.title } : {}),
          text: terminalCard.text,
          ...(terminalCard.links && terminalCard.links.length > 0 ? { links: terminalCard.links } : {}),
        }];
      } catch {
        // fail-open: fall back to posting a fresh confirmation message if in-place card edit fails.
      }
    }
    return emitChannelReplies(deps, fetchImpl, latestChannel, event, [terminalCard], dryRun, adapter);
  };

  const outcomeForStatus = (status: ChannelPairingRecord['status']): 'approved' | 'rejected' | 'expired' =>
    status === 'approved' || status === 'used'
      ? 'approved'
      : status === 'rejected'
        ? 'rejected'
        : 'expired';

  if (pairing.status !== 'pending') {
    const replies = await publishTerminalCard(outcomeForStatus(pairing.status));
    return { handled: true, command: action.kind, replies };
  }

  const isExpired = Date.parse(pairing.expiresAt) <= Date.now();
  if (dryRun) {
    const replies = await publishTerminalCard(
      isExpired ? 'expired' : (action.kind === 'pairing_approve' ? 'approved' : 'rejected'),
    );
    return { handled: true, command: action.kind, replies };
  }

  const claimed = await deps.coordinator.claimEventDedup(
    latestChannel.id,
    `pairing_decide:${pairing.id}`,
    PAIRING_DECIDE_DEDUP_TTL_SEC,
  );
  if (!claimed) {
    const replies = await emitChannelReplies(deps, fetchImpl, latestChannel, event, [{
      chatId: event.chatId,
      threadId: event.threadId,
      replyToMessageId: event.messageId,
      text: copy.pairingAlreadyProcessed,
      contextMeta: event.contextMeta,
    }], dryRun, adapter);
    return { handled: true, command: action.kind, replies };
  }

  if (isExpired) {
    const expiredRow = await deps.store.updatePairingStatus(latestChannel.id, pairing.id, 'expired').catch(() => {
      // fail-open: terminal expiry state still displayed below.
      return null;
    });
    if (!expiredRow) {
      const latest = await deps.store.findPairingById(latestChannel.id, pairing.id).catch(() => {
        // fail-open: fall back to expired display when reload fails.
        return null;
      });
      const replies = await publishTerminalCard(latest ? outcomeForStatus(latest.status) : 'expired');
      return { handled: true, command: action.kind, replies };
    }
    recordChannelPairing({ platform: latestChannel.platform, outcome: 'expired' });
    const replies = await publishTerminalCard('expired');
    return { handled: true, command: action.kind, replies };
  }

  const approved = action.kind === 'pairing_approve';
  const transitioned = await deps.store.updatePairingStatus(
    latestChannel.id,
    pairing.id,
    approved ? 'approved' : 'rejected',
  );
  if (!transitioned) {
    const latest = await deps.store.findPairingById(latestChannel.id, pairing.id).catch(() => {
      // fail-open: render already-processed state when concurrent transition won.
      return null;
    });
    const replies = await publishTerminalCard(latest ? outcomeForStatus(latest.status) : (approved ? 'approved' : 'rejected'));
    return { handled: true, command: action.kind, replies };
  }
  recordChannelPairing({ platform: latestChannel.platform, outcome: approved ? 'confirmed' : 'rejected' });
  if (approved && pairing.externalSenderId) {
    const refreshed = (await deps.store.getByIdPublic(latestChannel.id).catch(() => {
      // fail-open: fall back to latestChannel snapshot if reload fails before merge.
      return null;
    })) ?? latestChannel;
    const currentCollaborators = refreshed.config.collaboratorSenders ?? [];
    const isExistingOwner = isBoundChannelOwner(refreshed.config, pairing.externalSenderId);
    const nextAllowed = [...new Set([...refreshed.config.allowedSenders, pairing.externalSenderId])];
    const nextCollaborators = isExistingOwner
      ? currentCollaborators.filter((senderId) => senderId !== pairing.externalSenderId)
      : [...new Set([...currentCollaborators, pairing.externalSenderId])];
    await deps.store.update(owner, latestChannel.id, {
      config: {
        ...refreshed.config,
        allowedSenders: nextAllowed,
        collaboratorSenders: nextCollaborators,
      },
    });
  }

  if (!dryRun) await params.onDecision?.(pairing, approved);
  const replies = await publishTerminalCard(approved ? 'approved' : 'rejected');
  return { handled: true, command: action.kind, replies };
}
