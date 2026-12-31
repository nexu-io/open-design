import { notifyFeishuUsage, usageOriginKey } from './feishu-usage.ts';
import type { ChannelSessionRecord, ChannelSimulateResult } from '../../shared/channels.ts';
import {
  recordChannelInbound,
  recordChannelPairing,
} from '../observability/metrics.ts';
import {
  buildOpenDesignMinimalPortals,
  buildOpenDesignStudioPortals,
  OPENDESIGN_BRAND,
} from './brand.ts';
import { runWithChannelInboundContext } from './cloud-turn-job-bridge.ts';
import { guardOwnerDelivery } from './owner-delivery.ts';
import { generatePairingCode } from './crypto.ts';
import { channelMessages, formatChannelTemplate } from './i18n.ts';
import { isChinesePrompt } from './interaction.ts';
import { logChannelStructured } from './observability.ts';
import { handlePairingRequiredPolicy } from './pairing-approval.ts';
import {
  type ChannelActorAction,
  type ChannelRouterDeps,
  emitChannelReplies,
  formatArtifactsLinks,
  formatDirectTurnResult,
  type ParsedCommand,
  resolveProjectTargetFromArtifacts,
} from './router-helpers.ts';
import {
  CHANNEL_SLASH_COMMANDS,
  hasBoundChannelOwner,
  isBoundChannelOwner,
  matchesPrivateBinding,
  PERSONAL_AGENT_SESSION_ID,
  type ChannelAdapter,
  type ChannelDeployTargetKind,
  type ChannelOwner,
  type DecryptedChannel,
  type InboundChannelEvent,
  type OutboundChannelMessage,
  type OutboundLinkItem,
} from './types.ts';

const PAIRING_TTL_MS = 24 * 60 * 60 * 1000;

export async function handleJoinOrClaimCommand(params: {
  deps: ChannelRouterDeps;
  fetchImpl: typeof fetch;
  owner: ChannelOwner;
  channel: DecryptedChannel;
  event: InboundChannelEvent;
  parsed: ParsedCommand;
  dryRun: boolean;
  adapter: ChannelAdapter;
}): Promise<ChannelSimulateResult> {
  const { deps, fetchImpl, owner, channel, event, parsed, dryRun, adapter } = params;
  const { store, publicOrigin } = deps;
  const isZh = channel.platform === 'feishu' ? channel.config.domain !== 'lark' : isChinesePrompt(event.text);
  const copy = channelMessages(isZh);
  const code = parsed.args.trim().toUpperCase();

  if (!code) {
    const replies = await emitChannelReplies(deps, fetchImpl, channel, event, [{
      chatId: event.chatId,
      threadId: event.threadId,
      replyToMessageId: event.messageId,
      text: parsed.command === 'claim' ? copy.claimUsage : copy.joinUsage,
      contextMeta: event.contextMeta,
    }], dryRun, adapter);
    return { handled: true, command: parsed.command, replies };
  }

  const pairing = await store.findPairingByCode(channel.id, code);
  const latestBeforeClaim = (await store.getByIdPublic(channel.id)) ?? channel;
  const hasExistingOwner = hasBoundChannelOwner(latestBeforeClaim.config);
  // Only owner-issued one-time claim codes (no externalSenderId, DM-only, and no owner bound yet)
  // or collaborator invites can be redeemed in chat. Inbound sender-initiated pairing_requests
  // (externalSenderId set) always require approval in Studio.
  const isClaimableOwnerCode = event.chatType === 'dm'
    && pairing?.kind === 'pairing_request'
    && pairing.role === 'owner'
    && !pairing.externalSenderId
    && (channel.platform !== 'feishu' || (
      latestBeforeClaim.enabled && /^ou_[A-Za-z0-9_-]+$/.test(event.senderId)
      && !latestBeforeClaim.config.collaboratorSenders?.includes(event.senderId)
    ))
    && !hasExistingOwner;
  const allowedKind = isClaimableOwnerCode || pairing?.kind === 'collaborator_invite';
  if (!pairing || !allowedKind || pairing.status !== 'pending' || Date.parse(pairing.expiresAt) <= Date.now()) {
    const isExpired = Boolean(pairing && Date.parse(pairing.expiresAt) <= Date.now());
    const isSupersededOwnerCode = Boolean(
      pairing?.kind === 'pairing_request' && !pairing.externalSenderId && hasExistingOwner,
    );
    const exposed = channel.platform === 'feishu' && event.chatType === 'group'
      && pairing?.kind === 'pairing_request' && pairing.role === 'owner' && !pairing.externalSenderId;
    if (!dryRun && pairing && pairing.status === 'pending' && (isExpired || isSupersededOwnerCode || exposed)) {
      await store.updatePairingStatus(channel.id, pairing.id, 'expired');
    }
    if (!dryRun) {
      recordChannelPairing({ platform: channel.platform, outcome: isExpired ? 'expired' : 'failed' });
      recordChannelInbound({ platform: channel.platform, outcome: 'rejected', reason: 'pairing_required' });
      logChannelStructured('warn', {
        component: 'channels-router',
        event: isExpired ? 'channel_pairing_expired' : 'channel_pairing_failed',
        platform: channel.platform,
        channel_id: channel.id,
        workspace_id: channel.workspaceId,
        error_code: isExpired ? 'PAIRING_EXPIRED' : 'PAIRING_INVALID',
        reason: isExpired ? 'pairing_expired' : 'pairing_invalid',
      });
    }
    const replies = await emitChannelReplies(deps, fetchImpl, channel, event, [{
      chatId: event.chatId,
      threadId: event.threadId,
      replyToMessageId: event.messageId,
      text: exposed
        ? (isZh ? '认领码已失效。请创建者在设置中获取新码，仅私聊发送给 Odi。'
          : 'This code is no longer valid. Get a new code from settings and send it privately.')
        : copy.joinInvalidOrExpired,
      contextMeta: event.contextMeta,
    }], dryRun, adapter);
    return {
      handled: false,
      command: parsed.command,
      ignoredReason: isExpired ? 'pairing_expired' : 'pairing_invalid',
      replies,
    };
  }

  if (dryRun) {
    return { handled: false, command: parsed.command, ignoredReason: 'dry_run', replies: [] };
  }

  const ownerClaim = isClaimableOwnerCode && channel.platform === 'feishu';
  const atomicBind = ownerClaim && store.bindFeishuOwner;
  const grant = channel.platform === 'feishu' && pairing.kind === 'collaborator_invite' && store.grantFeishuMember;
  const claimed = grant
    ? await grant(channel, pairing.id, 'used', event.senderId)
    : atomicBind
    ? await atomicBind(channel, pairing.id, event.senderId)
    : store.claimPairing
    ? await store.claimPairing(channel.id, pairing.id, { platform: channel.platform, chatId: event.chatId })
    : await store.updatePairingStatus(channel.id, pairing.id, 'used');
  if (!claimed) {
    recordChannelPairing({ platform: channel.platform, outcome: 'failed' });
    recordChannelInbound({ platform: channel.platform, outcome: 'rejected', reason: 'pairing_required' });
    logChannelStructured('warn', {
      component: 'channels-router',
      event: 'channel_pairing_already_claimed',
      platform: channel.platform,
      channel_id: channel.id,
      workspace_id: channel.workspaceId,
      error_code: 'PAIRING_EXPIRED',
      reason: 'pairing_already_claimed',
    });
    const replies = await emitChannelReplies(deps, fetchImpl, channel, event, [{
      chatId: event.chatId,
      threadId: event.threadId,
      replyToMessageId: event.messageId,
      text: copy.joinAlreadyClaimed,
      contextMeta: event.contextMeta,
    }], dryRun, adapter);
    return { handled: false, command: parsed.command, ignoredReason: 'pairing_already_claimed', replies };
  }

  if (!atomicBind && !grant) {
    const latestChannel = (await store.getByIdPublic(channel.id)) ?? channel;
    const nextAllowed = [...new Set([...latestChannel.config.allowedSenders, event.senderId])];
    const currentCollaborators = latestChannel.config.collaboratorSenders ?? [];
    const isExistingOwner = isBoundChannelOwner(latestChannel.config, event.senderId);
    const nextCollaborators = pairing.kind === 'collaborator_invite'
      ? (isExistingOwner
        ? latestChannel.config.collaboratorSenders
        : [...new Set([...currentCollaborators, event.senderId])])
      : pairing.role === 'owner'
        ? currentCollaborators.filter((senderId) => senderId !== event.senderId)
        : latestChannel.config.collaboratorSenders;
    const saved = await store.update(owner, channel.id, {
      expectedConfig: latestChannel.config,
      config: {
        ...latestChannel.config,
        ...(ownerClaim ? { ownerSenderId: event.senderId } : {}),
        allowedSenders: nextAllowed,
        ...(nextCollaborators !== undefined ? { collaboratorSenders: nextCollaborators } : {}),
      },
    });
    if (!saved) throw new Error('Channel changed during invite redemption');
  }
  if (ownerClaim) {
    await deps.coordinator.publishSync({ channelId: channel.id, action: 'reload' })
      .catch(() => deps.logger?.warn('Owner bound but channel refresh failed', { channelId: channel.id }));
  }
  recordChannelPairing({ platform: channel.platform, outcome: 'confirmed' });
  recordChannelInbound({ platform: channel.platform, outcome: 'accepted', reason: 'none' });

  const replies = await emitChannelReplies(deps, fetchImpl, channel, event, [{
    chatId: event.chatId,
    threadId: event.threadId,
    replyToMessageId: event.messageId,
    title: ownerClaim ? (isZh ? '飞书账号已绑定' : 'Feishu account linked') : copy.joinSuccessTitle,
    statusLabel: copy.joinSuccessStatus,
    cardTone: 'done',
    text: ownerClaim
      ? (isZh ? '你已成为这个 Odi 的拥有者。'
        : 'You are now the owner of this Odi.')
      : copy.joinSuccessText,
    footer: ownerClaim ? undefined : copy.joinSuccessFooter,
    brandPortals: buildOpenDesignStudioPortals(publicOrigin, isZh, deps.mergedSiteBase),
    contextMeta: event.contextMeta,
  }], dryRun, adapter);
  return { handled: true, command: parsed.command, replies };
}

export async function enforceChannelAccessPolicy(params: {
  deps: ChannelRouterDeps;
  fetchImpl: typeof fetch;
  channel: DecryptedChannel;
  event: InboundChannelEvent;
  dryRun: boolean;
  adapter: ChannelAdapter;
}): Promise<ChannelSimulateResult | null> {
  const { deps, fetchImpl, channel, event, dryRun, adapter } = params;
  const { store } = deps;
  if (dryRun || channel.config.accessPolicy === 'open') return null;

  const allowed = channel.config.allowedSenders.includes(event.senderId);
  if (allowed) return null;

  if (channel.config.accessPolicy === 'allowlist') {
    recordChannelInbound({ platform: channel.platform, outcome: 'unauthorized', reason: 'access_denied' });
    logChannelStructured('warn', {
      component: 'channels-router',
      event: 'channel_inbound_access_denied',
      platform: channel.platform,
      channel_id: channel.id,
      workspace_id: channel.workspaceId,
      error_code: 'WORKSPACE_WRITE_FORBIDDEN',
      reason: 'access_denied',
    });
    await store.recordMessage({
      channelId: channel.id,
      externalEventId: event.eventId,
      direction: 'inbound',
      externalChatId: event.chatId,
      externalSenderId: event.senderId,
      summary: event.text.slice(0, 400),
      status: 'ignored',
      error: 'Sender not in allowlist',
    });
    const replies = await emitChannelReplies(deps, fetchImpl, channel, event, [{
      chatId: event.chatId,
      threadId: event.threadId,
      replyToMessageId: event.messageId,
      text: 'You do not have access to this bot yet. Ask the owner to add your user ID or send you a /invite code.',
      contextMeta: event.contextMeta,
    }], dryRun, adapter);
    return { handled: false, ignoredReason: 'not_allowed', replies };
  }

  if (channel.config.accessPolicy === 'pairing') {
    return handlePairingRequiredPolicy({
      deps,
      fetchImpl,
      channel,
      event,
      dryRun,
      adapter,
    });
  }

  return null;
}

export async function handleChannelSlashCommand(params: {
  deps: ChannelRouterDeps;
  fetchImpl: typeof fetch;
  owner: ChannelOwner;
  channel: DecryptedChannel;
  event: InboundChannelEvent;
  cmd: string | undefined;
  cmdArgs: string;
  existingSession: ChannelSessionRecord | null;
  isCollaborator: boolean;
  dryRun: boolean;
  adapter: ChannelAdapter;
}): Promise<ChannelSimulateResult | null> {
  const {
    deps,
    fetchImpl,
    owner,
    channel,
    event,
    cmd,
    cmdArgs,
    existingSession,
    dryRun,
    adapter,
  } = params;
  const { store, coordinator, runner, deploy, collaboration, publicOrigin, previewOrigin } = deps;
  const isZh = isChinesePrompt(event.text);
  const copy = channelMessages(isZh);

  if (cmd === 'help') {
    const origin = publicOrigin.replace(/\/+$/, '');
    const lines = [
      formatChannelTemplate(copy.helpHeader, {
        brandName: OPENDESIGN_BRAND.name,
        slogan: OPENDESIGN_BRAND.slogan,
        ossPositioning: copy.ossPositioning,
      }),
      ...copy.helpIntroLines,
      ...CHANNEL_SLASH_COMMANDS.map((c) => `• \`${c.usage}\` — ${c.description}`),
    ];
    const replies = await emitChannelReplies(deps, fetchImpl, channel, event, [{
      chatId: event.chatId,
      threadId: event.threadId,
      replyToMessageId: event.messageId,
      title: copy.helpTitle,
      subtitle: formatChannelTemplate(copy.helpSubtitle, { platform: channel.platform }),
      statusLabel: copy.helpStatus,
      cardTone: 'info',
      text: lines.join('\n'),
      footer: copy.helpFooter,
      links: [
        { label: copy.linkViewOpenDesignTasks, url: `${origin}/agent` },
        {
          label: copy.portalCloudFull,
          url: deps.mergedSiteBase
            ? `${deps.mergedSiteBase.origin}${deps.mergedSiteBase.pagePrefix}/`
            : OPENDESIGN_BRAND.cloudAppUrl,
        },
        { label: copy.portalGithub, url: OPENDESIGN_BRAND.githubOpenDesignUrl },
      ],
      brandPortals: buildOpenDesignStudioPortals(publicOrigin, isZh, deps.mergedSiteBase),
      contextMeta: event.contextMeta,
    }], dryRun, adapter);
    return { handled: true, command: 'help', replies };
  }

  if (cmd === 'status') {
    if (!existingSession) {
      const replies = await emitChannelReplies(deps, fetchImpl, channel, event, [{
        chatId: event.chatId,
        threadId: event.threadId,
        replyToMessageId: event.messageId,
        title: copy.statusCardTitle,
        statusLabel: copy.statusIdle,
        cardTone: 'info',
        text: copy.statusIdleText,
        brandPortals: buildOpenDesignMinimalPortals(isZh, deps.mergedSiteBase),
        contextMeta: event.contextMeta,
      }], dryRun, adapter);
      return { handled: true, command: 'status', replies };
    }
    const chat = await runner.getChat(owner, existingSession.superAgentChatId);
    const text = chat
      ? formatChannelTemplate(copy.statusSummary, {
          state: chat.state,
          artifacts: chat.artifacts.length,
          approvals: chat.approvals.length,
        })
      : copy.statusUnavailable;
    const statusLabel = chat?.state === 'waiting'
      ? copy.statusConfirm
      : chat?.state === 'running'
        ? copy.statusWorking
        : copy.statusActive;
    const replies = await emitChannelReplies(deps, fetchImpl, channel, event, [{
      chatId: event.chatId,
      threadId: event.threadId,
      replyToMessageId: event.messageId,
      title: copy.statusCardTitle,
      statusLabel,
      cardTone: chat?.state === 'waiting' ? 'approval' : chat?.state === 'failed' ? 'error' : 'info',
      text,
      links: chat
        ? formatArtifactsLinks(chat, publicOrigin, previewOrigin, isZh, deps.mergedSiteBase)
          .filter(link => channel.platform !== 'feishu' || event.chatType !== 'group' || !link.url.includes('/agent/'))
        : undefined,
      brandPortals: buildOpenDesignMinimalPortals(isZh, deps.mergedSiteBase),
      contextMeta: event.contextMeta,
    }], dryRun, adapter, existingSession.superAgentChatId);
    return { handled: true, command: 'status', superAgentChatId: existingSession.superAgentChatId, replies };
  }

  if (cmd === 'stop') {
    if (dryRun) {
      const replies = await emitChannelReplies(deps, fetchImpl, channel, event, [{
        chatId: event.chatId,
        threadId: event.threadId,
        replyToMessageId: event.messageId,
        text: copy.stopDryRun,
        contextMeta: event.contextMeta,
      }], true, adapter, existingSession?.superAgentChatId);
      return { handled: true, command: 'stop', superAgentChatId: existingSession?.superAgentChatId, replies };
    }
    if (existingSession) {
      await runner.stopTurn(owner, existingSession.superAgentChatId).catch(() => {
        /* fail-open: session may have already finished */
      });
    }
    const replies = await emitChannelReplies(deps, fetchImpl, channel, event, [{
      chatId: event.chatId,
      threadId: event.threadId,
      replyToMessageId: event.messageId,
      text: existingSession ? copy.stopSuccess : copy.stopNoActive,
      contextMeta: event.contextMeta,
    }], dryRun, adapter, existingSession?.superAgentChatId);
    return { handled: true, command: 'stop', superAgentChatId: existingSession?.superAgentChatId, replies };
  }

  if (cmd === 'approve' || cmd === 'reject') {
    const blocked = channel.platform === 'feishu' && !isBoundChannelOwner(channel.config, event.senderId);
    if (blocked || deps.authorizeActor) {
      const authz = blocked ? { allowed: false } : await deps.authorizeActor!(owner, event, 'write');
      if (!authz.allowed) {
        const replies = await emitChannelReplies(deps, fetchImpl, channel, event, [{
          chatId: event.chatId,
          threadId: event.threadId,
          replyToMessageId: event.messageId,
          text: copy.approveForbidden,
          contextMeta: event.contextMeta,
        }], dryRun, adapter, existingSession?.superAgentChatId);
        return { handled: false, command: cmd, ignoredReason: 'forbidden', replies };
      }
    }
    if (dryRun) {
      const replies = await emitChannelReplies(deps, fetchImpl, channel, event, [{
        chatId: event.chatId,
        threadId: event.threadId,
        replyToMessageId: event.messageId,
        text: formatChannelTemplate(copy.approveDryRun, { cmd }),
        contextMeta: event.contextMeta,
      }], true, adapter, existingSession?.superAgentChatId);
      return { handled: true, command: cmd, superAgentChatId: existingSession?.superAgentChatId, replies };
    }
    const approvalSessionId = event.interactionAction?.sessionId || existingSession?.superAgentChatId;
    if (!approvalSessionId) {
      const replies = await emitChannelReplies(deps, fetchImpl, channel, event, [{
        chatId: event.chatId,
        threadId: event.threadId,
        replyToMessageId: event.messageId,
        text: copy.approveNoSession,
        contextMeta: event.contextMeta,
      }], dryRun, adapter);
      return { handled: true, command: cmd, replies };
    }
    const requestedApprovalId = cmdArgs.trim();
    const current = await runner.getChat(owner, approvalSessionId);
    const targetApproval = requestedApprovalId
      ? current?.approvals.find((a) => a.id === requestedApprovalId)
      : current?.approvals[0];
    if (!targetApproval) {
      const replies = await emitChannelReplies(deps, fetchImpl, channel, event, [{
        chatId: event.chatId,
        threadId: event.threadId,
        replyToMessageId: event.messageId,
        text: requestedApprovalId ? copy.approveAlreadyProcessed : copy.approveNonePending,
        contextMeta: event.contextMeta,
      }], dryRun, adapter, approvalSessionId);
      return { handled: true, command: cmd, superAgentChatId: approvalSessionId, replies };
    }
    const approvalKey = channel.platform === 'feishu'
      ? JSON.stringify([event.senderId, channel.config.ownerBindingId, approvalSessionId, targetApproval.id])
      : targetApproval.id;
    const approvalClaimed = await coordinator.claimEventDedup(channel.id, `approval:${approvalKey}`, 300);
    if (!approvalClaimed) {
      const replies = await emitChannelReplies(deps, fetchImpl, channel, event, [{
        chatId: event.chatId,
        threadId: event.threadId,
        replyToMessageId: event.messageId,
        text: copy.approveAlreadyProcessed,
        contextMeta: event.contextMeta,
      }], dryRun, adapter, approvalSessionId);
      return { handled: true, command: cmd, superAgentChatId: approvalSessionId, replies };
    }
    const bindingId = channel.config.ownerBindingId;
    const guard = channel.platform === 'feishu' ? guardOwnerDelivery(fetchImpl, async () => {
      const latest = await store.getByIdPublic(channel.id);
      return !!latest?.enabled && matchesPrivateBinding(latest, event.senderId, bindingId);
    }) : undefined;
    const revoked = { handled: false, command: cmd, ignoredReason: 'channel_access_revoked', replies: [] };
    if (guard && !await guard.check()) return revoked;
    const ctx = {
      channelId: channel.id, platform: channel.platform, chatId: event.chatId, threadKey: event.threadKey,
      threadId: event.threadId, messageId: event.messageId, senderId: event.senderId, senderName: event.senderName,
      chatType: event.chatType, contextMeta: { ...event.contextMeta, ownerBindingId: bindingId },
      durableCallbackHandled: false,
    };
    const updated = await runWithChannelInboundContext(ctx, () =>
      runner.answerApproval(owner, approvalSessionId, targetApproval.id, cmd === 'approve'));
    if (ctx.durableCallbackHandled) return { handled: true, command: cmd, superAgentChatId: approvalSessionId, replies: [] };
    if (guard && !await guard.check()) return revoked;
    let source = event;
    if (!dryRun && event.platform === 'feishu' && event.chatType === 'group') {
      const original = await coordinator.takeRequest?.(usageOriginKey(event, approvalSessionId, targetApproval.id))
        .catch(() => null);
      source = { ...event, senderId: original?.senderId ?? 'unknown', senderName: undefined };
      if (cmd === 'approve') await notifyFeishuUsage(deps, owner, source, updated, adapter);
    }
    const msg = await formatDirectTurnResult(deps, owner, source, updated, dryRun);
    if (guard && !await guard.check()) return revoked;
    const replies = await emitChannelReplies(deps, guard?.request ?? fetchImpl, channel, event, [msg], dryRun, adapter, updated.chatId);
    return { handled: true, command: cmd, superAgentChatId: updated.chatId, replies };
  }

  if (cmd === 'invite') {
    if (!dryRun && !isBoundChannelOwner(channel.config, event.senderId)) {
      const replies = await emitChannelReplies(deps, fetchImpl, channel, event, [{
        chatId: event.chatId,
        threadId: event.threadId,
        replyToMessageId: event.messageId,
        text: copy.inviteCollaboratorForbidden,
        contextMeta: event.contextMeta,
      }], dryRun, adapter, existingSession?.superAgentChatId);
      return { handled: false, command: 'invite', ignoredReason: 'forbidden', replies };
    }
    if (deps.authorizeActor) {
      const authz = await deps.authorizeActor(owner, event, 'invite');
      if (!authz.allowed) {
        const replies = await emitChannelReplies(deps, fetchImpl, channel, event, [{
          chatId: event.chatId,
          threadId: event.threadId,
          replyToMessageId: event.messageId,
          text: copy.invitePermissionDenied,
          contextMeta: event.contextMeta,
        }], dryRun, adapter, existingSession?.superAgentChatId);
        return { handled: false, command: 'invite', ignoredReason: 'forbidden', replies };
      }
    }
    if (dryRun) {
      const replies = await emitChannelReplies(deps, fetchImpl, channel, event, [{
        chatId: event.chatId,
        threadId: event.threadId,
        replyToMessageId: event.messageId,
        title: copy.inviteTitle,
        statusLabel: 'Dry Run',
        cardTone: 'info',
        text: copy.inviteDryRun,
        contextMeta: event.contextMeta,
      }], true, adapter, existingSession?.superAgentChatId);
      return { handled: true, command: 'invite', superAgentChatId: existingSession?.superAgentChatId, replies };
    }
    const code = generatePairingCode(8);
    await store.createPairing({
      channelId: channel.id,
      kind: 'collaborator_invite',
      code,
      externalSenderName: cmdArgs ? cmdArgs.slice(0, 80) : null,
      role: 'collaborator',
      expiresAt: new Date(Date.now() + PAIRING_TTL_MS).toISOString(),
    });
    recordChannelPairing({ platform: channel.platform, outcome: 'requested' });
    const wsInfo: { consoleUrl?: string; workspaceName?: string; workspaceSlug?: string; role?: string } = collaboration
      ? await collaboration.getWorkspaceInviteInfo(owner).catch(() => {
          /* fail-open: workspace metadata enrichment is optional */
          return {};
        })
      : {};
    const lines = copy.inviteLines.map((line) => formatChannelTemplate(line, { code }));
    if (wsInfo.workspaceName) {
      lines.push('', formatChannelTemplate(copy.inviteWorkspaceLine, { workspaceName: wsInfo.workspaceName }));
    }
    const links: OutboundLinkItem[] = [];
    const privateLinks = channel.platform !== 'feishu' || event.chatType !== 'group';
    if (privateLinks && wsInfo.consoleUrl && /^https?:\/\//i.test(wsInfo.consoleUrl)) {
      links.push({ label: copy.inviteManageMembers, url: wsInfo.consoleUrl });
    }
    if (privateLinks && existingSession) {
      const origin = publicOrigin.replace(/\/+$/, '');
      const isPersonal = existingSession.superAgentChatId === PERSONAL_AGENT_SESSION_ID;
      links.push({
        label: isPersonal ? copy.linkManageChannels : copy.linkViewOpenDesignTasks,
        url: isPersonal
          ? `${origin}/channels`
          : `${origin}/agent/${encodeURIComponent(existingSession.superAgentChatId)}`,
      });
    }
    const replies = await emitChannelReplies(deps, fetchImpl, channel, event, [{
      chatId: event.chatId,
      threadId: event.threadId,
      replyToMessageId: event.messageId,
      title: copy.inviteTitle,
      subtitle: wsInfo.workspaceName || undefined,
      statusLabel: copy.inviteStatusValid,
      cardTone: 'info',
      text: lines.join('\n'),
      footer: copy.inviteFooter,
      links,
      brandPortals: buildOpenDesignMinimalPortals(isZh, deps.mergedSiteBase),
      contextMeta: event.contextMeta,
    }], dryRun, adapter, existingSession?.superAgentChatId);
    return { handled: true, command: 'invite', superAgentChatId: existingSession?.superAgentChatId, replies };
  }

  if (cmd === 'deploy') {
    if (!channel.config.allowWebDeploy) {
      const replies = await emitChannelReplies(deps, fetchImpl, channel, event, [{
        chatId: event.chatId,
        threadId: event.threadId,
        replyToMessageId: event.messageId,
        text: copy.deployDisabled,
        contextMeta: event.contextMeta,
      }], dryRun, adapter);
      return { handled: true, command: 'deploy', replies };
    }
    if (!deploy) {
      const replies = await emitChannelReplies(deps, fetchImpl, channel, event, [{
        chatId: event.chatId,
        threadId: event.threadId,
        replyToMessageId: event.messageId,
        text: copy.deployNotConfigured,
        contextMeta: event.contextMeta,
      }], dryRun, adapter);
      return { handled: true, command: 'deploy', replies };
    }

    const tokens = cmdArgs.split(/\s+/).filter(Boolean);
    const firstLower = tokens[0]?.toLowerCase();
    const subAction = firstLower === 'status' || firstLower === 'stop' || firstLower === 'publish'
      ? (tokens.shift()!.toLowerCase() as 'status' | 'stop' | 'publish')
      : 'publish';
    const deployAction: ChannelActorAction = subAction === 'status' ? 'deploy_read' : 'deploy_write';
    if (!dryRun && subAction !== 'status' && !isBoundChannelOwner(channel.config, event.senderId)) {
      const replies = await emitChannelReplies(deps, fetchImpl, channel, event, [{
        chatId: event.chatId,
        threadId: event.threadId,
        replyToMessageId: event.messageId,
        text: copy.deployCollaboratorForbidden,
        contextMeta: event.contextMeta,
      }], dryRun, adapter, existingSession?.superAgentChatId);
      return { handled: false, command: 'deploy', ignoredReason: 'forbidden', replies };
    }
    if (deps.authorizeActor) {
      const authz = await deps.authorizeActor(owner, event, deployAction);
      if (!authz.allowed) {
        const replies = await emitChannelReplies(deps, fetchImpl, channel, event, [{
          chatId: event.chatId,
          threadId: event.threadId,
          replyToMessageId: event.messageId,
          text: copy.deployPermissionDenied,
          contextMeta: event.contextMeta,
        }], dryRun, adapter, existingSession?.superAgentChatId);
        return { handled: false, command: 'deploy', ignoredReason: 'forbidden', replies };
      }
    }
    const targetChatId = event.interactionAction?.sessionId || existingSession?.superAgentChatId;
    const kindLower = tokens[0]?.toLowerCase();
    const explicitKind = kindLower === 'game' || kindLower === 'design' || kindLower === 'motion'
      ? (tokens.shift()!.toLowerCase() as ChannelDeployTargetKind)
      : undefined;
    const explicitProjectId = tokens[0] && tokens[0] !== targetChatId ? tokens[0] : undefined;

    const chat = targetChatId ? await runner.getChat(owner, targetChatId) : null;
    const target = resolveProjectTargetFromArtifacts(chat?.artifacts ?? [], explicitKind, explicitProjectId);
    if (!target) {
      const replies = await emitChannelReplies(deps, fetchImpl, channel, event, [{
        chatId: event.chatId,
        threadId: event.threadId,
        replyToMessageId: event.messageId,
        text: copy.deployNoProject,
        contextMeta: event.contextMeta,
      }], dryRun, adapter, existingSession?.superAgentChatId);
      return { handled: true, command: 'deploy', replies };
    }

    if (dryRun && subAction !== 'status') {
      const replies = await emitChannelReplies(deps, fetchImpl, channel, event, [{
        chatId: event.chatId,
        threadId: event.threadId,
        replyToMessageId: event.messageId,
        title: copy.deployPreviewTitle,
        subtitle: `${target.targetKind} · ${target.projectId}`,
        statusLabel: 'Dry Run',
        cardTone: 'info',
        text: formatChannelTemplate(copy.deployDryRun, {
          targetKind: target.targetKind,
          projectId: target.projectId,
          subAction,
        }),
        contextMeta: event.contextMeta,
      }], true, adapter, existingSession?.superAgentChatId);
      return { handled: true, command: 'deploy', superAgentChatId: existingSession?.superAgentChatId, replies };
    }

    if (event.interactionAction?.kind === 'deploy' && subAction !== 'status') {
      const deployDedupKey = `deploy:${subAction}:${target.targetKind}:${target.projectId}`;
      const deployClaimed = await coordinator.claimEventDedup(channel.id, deployDedupKey, 300);
      if (!deployClaimed) {
        const replies = await emitChannelReplies(deps, fetchImpl, channel, event, [{
          chatId: event.chatId,
          threadId: event.threadId,
          replyToMessageId: event.messageId,
          text: copy.deployAlreadySubmitted,
          contextMeta: event.contextMeta,
        }], dryRun, adapter, existingSession?.superAgentChatId);
        return { handled: true, command: 'deploy', superAgentChatId: existingSession?.superAgentChatId, replies };
      }
    }

    const deployRes = subAction === 'status'
      ? await deploy.getPublicationStatus(owner, target)
      : subAction === 'stop'
        ? await deploy.stopPublication(owner, {
            ...target,
            requireApproval: channel.config.requireDeployApproval,
            channelPlatform: channel.platform,
          })
        : await deploy.publishProject(owner, {
            ...target,
            requireApproval: channel.config.requireDeployApproval,
            channelPlatform: channel.platform,
          });

    const isStopAction = subAction === 'stop';
    const links: OutboundLinkItem[] = [];
    if (deployRes.url) links.push({ label: copy.deployOpenLiveLink, url: deployRes.url });
    if (deployRes.approvalUrl) {
      links.push({
        label: isStopAction ? copy.deployConfirmStopBrowser : copy.deployConfirmPublishBrowser,
        url: deployRes.approvalUrl,
      });
    }

    const title = deployRes.status === 'published'
      ? copy.deployTitlePublished
      : deployRes.status === 'approval_required'
        ? (isStopAction ? copy.deployTitleStopApproval : copy.deployTitlePublishApproval)
        : deployRes.status === 'stopped'
          ? copy.deployTitleStopped
          : copy.deployTitleStatus;
    const statusLabel = deployRes.status === 'published'
      ? copy.deployStatusLive
      : deployRes.status === 'approval_required'
        ? copy.statusConfirm
        : deployRes.status === 'stopped'
          ? copy.deployStatusOffline
          : copy.deployStatusGeneric;
    const publishedTemplate = deployRes.url ? copy.deployTextPublishedWithUrl : copy.deployTextPublishedNoUrl;
    const approvalTemplate = isStopAction ? copy.deployTextStopApproval : copy.deployTextPublishApproval;
    const text = deployRes.status === 'published'
      ? formatChannelTemplate(publishedTemplate, {
          targetKind: target.targetKind,
          url: deployRes.url ?? '',
        })
      : deployRes.status === 'approval_required'
        ? formatChannelTemplate(approvalTemplate, { targetKind: target.targetKind })
        : deployRes.message || `Status: ${deployRes.status}`;
    const footer = deployRes.status === 'published'
      ? copy.deployFooterPublished
      : deployRes.status === 'approval_required'
        ? (isStopAction ? copy.deployFooterStopApproval : copy.deployFooterPublishApproval)
        : undefined;

    const cardTone: OutboundChannelMessage['cardTone'] = deployRes.status === 'published'
      ? 'done'
      : deployRes.status === 'approval_required'
        ? 'approval'
        : deployRes.status === 'stopped'
          ? 'info'
          : 'error';
    const replies = await emitChannelReplies(deps, fetchImpl, channel, event, [{
      chatId: event.chatId,
      threadId: event.threadId,
      replyToMessageId: event.messageId,
      title,
      subtitle: `${target.targetKind} · ${target.projectId}`,
      statusLabel,
      text,
      ...(footer ? { footer } : {}),
      links,
      ...(deployRes.status === 'published' ? { brandPortals: buildOpenDesignStudioPortals(publicOrigin, isZh, deps.mergedSiteBase) } : {}),
      cardTone,
      forceCard: true,
      contextMeta: event.contextMeta,
    }], dryRun, adapter, existingSession?.superAgentChatId);
    return { handled: true, command: 'deploy', superAgentChatId: existingSession?.superAgentChatId, replies };
  }

  return null;
}
