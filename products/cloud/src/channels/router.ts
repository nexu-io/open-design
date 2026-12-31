import { notifyFeishuUsage, prepareFeishuBillingAlert } from './feishu-usage.ts';
import { createHash, randomUUID } from 'node:crypto';
import type { ChannelPairingRecord, ChannelSimulateResult } from '../../shared/channels.ts';
import { DEFAULT_PERSONAL_AGENT_NAME } from '../../shared/personal-agent.ts';
import { sanitizeV2EntityId } from '../../tracking/v2/contract.ts';
import type { V2AttachmentKind } from '../../tracking/v2/enums.ts';
import type { V2ServerActorContext } from '../cloud-tracking.ts';
import { recordChannelInbound } from '../observability/metrics.ts';
import { getChannelAdapter } from './adapters/index.ts';
import { downloadInboundAttachment } from './attachment-downloader.ts';
import { OPENDESIGN_BRAND } from './brand.ts';
import { runWithChannelTurnTracking } from './channel-turn-tracking.ts';
import { runWithChannelInboundContext } from './cloud-turn-job-bridge.ts';
import { buildChannelErrorOutbound, toChannelErrorSimulateReply } from './error-presenter.ts';
import { requestFeishuPublication } from './feishu-publish-request.ts';
import { channelMessages, formatChannelTemplate } from './i18n.ts';
import { createChannelInteraction, isChinesePrompt } from './interaction.ts';
import { rewriteOutboundChannelMessageForMergedSite } from './merged-site-urls.ts';
import { handlePairingApprovalInteraction, isPairingApprovalAction } from './pairing-approval.ts';
import {
  classifyOdiOrChannelTurnFailure,
  isExpectedPreTurnRejectionError,
  logChannelStructured,
} from './observability.ts';
import {
  enforceChannelAccessPolicy,
  handleChannelSlashCommand,
  handleJoinOrClaimCommand,
} from './router-commands.ts';
import {
  buildHiddenInstructions,
  buildPersonalAgentOutboundMessage,
  type ChannelActorAction,
  type ChannelRouterDeps,
  emitChannelReplies,
  formatDirectTurnResult,
  ownerOf,
  parseSlashCommand,
  parseUnpairedDmClaimCommand,
  resetChannelSessionKeys,
  resolveExistingChannelSession,
  sanitizeSessionContextMeta,
  upsertSessionWithGroupAlias,
} from './router-helpers.ts';
import {
  isBoundChannelOwner,
  PERSONAL_AGENT_SESSION_ID,
  type ChannelAdapter,
  type ChannelOwner,
  type ChannelUploadedAttachment,
  type DecryptedChannel,
  type InboundChannelEvent,
  type OutboundChannelMessage,
} from './types.ts';
export type { ChannelActorAction, ChannelRouterDeps };
type ActiveTurnRecord = {
  controller: AbortController;
  workspaceId: string;
  ownerId: string;
  senderId: string;
};

function resolveRequiredActorAction(
  cmd: string | undefined,
  cmdArgs: string,
  actionKind: InboundChannelEvent['interactionAction'] extends infer T
    ? T extends { kind: infer K }
      ? K | undefined
      : undefined
    : undefined,
  shouldRoutePersonalAgent: boolean,
): ChannelActorAction {
  if (actionKind === 'deploy') return 'deploy_write';
  if (cmd === 'publish') return 'deploy_write';
  if (cmd === 'deploy') {
    return /^status(?:\s|$)/i.test(cmdArgs.trim()) ? 'deploy_read' : 'deploy_write';
  }
  if (shouldRoutePersonalAgent) return 'write';
  if (actionKind === 'approve' || actionKind === 'reject') return 'write';
  if (cmd === 'invite') return 'invite';
  if (cmd === 'help' || cmd === 'status') return 'read';
  return 'write';
}

function buildPersonalAgentBaseTurnInput(
  channel: DecryptedChannel,
  event: InboundChannelEvent,
  cmd: string | undefined,
  cmdArgs: string,
) {
  return {
    channelId: channel.id,
    channelName: channel.name,
    platform: channel.platform,
    senderId: event.senderId,
    senderName: event.senderName,
    text: event.text,
    command: cmd,
    commandArgs: cmdArgs,
    paidGenerationPolicy: channel.config.paidGenerationPolicy,
    allowWebDeploy: channel.config.allowWebDeploy,
    requireDeployApproval: channel.config.requireDeployApproval,
    defaultModel: channel.config.defaultModel,
  };
}

function toSimulateReply(outbound: OutboundChannelMessage) {
  return {
    ...(outbound.title ? { title: outbound.title } : {}),
    text: outbound.text,
    ...(outbound.links && outbound.links.length > 0 ? { links: outbound.links } : {}),
    ...(outbound.media && outbound.media.length > 0 ? { mediaCount: outbound.media.length } : {}),
    ...(outbound.actions && outbound.actions.length > 0 ? { actions: outbound.actions } : {}),
  };
}

export function createChannelRouter(deps: ChannelRouterDeps) {
  const { store, coordinator, runner, logger } = deps;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const chatTurnSeq = new Map<string, number>();
  const activeTurns = new Map<string, Set<ActiveTurnRecord>>();

  async function handleTurnError(params: {
    channel: DecryptedChannel;
    event: InboundChannelEvent;
    isZh: boolean;
    error: unknown;
    interaction: ReturnType<typeof createChannelInteraction>;
    logLabel: string;
    dryRun: boolean;
    adapter: ChannelAdapter;
  }): Promise<ChannelSimulateResult> {
    const { channel, event, isZh, error, interaction, logLabel } = params;
    const errOutbound = rewriteOutboundChannelMessageForMergedSite(
      buildChannelErrorOutbound({
        platform: channel.platform, chatType: event.chatType,
        chatId: event.chatId,
        threadId: event.threadId,
        replyToMessageId: event.messageId,
        isZh,
        publicOrigin: deps.publicOrigin,
        workspaceName: channel.workspaceName,
        error,
        contextMeta: event.contextMeta,
      }),
      deps.mergedSiteBase,
      deps.publicOrigin,
    );
    logger?.warn(logLabel, {
      channelId: channel.id,
      errorCode: errOutbound.contextMeta?.errorCode,
      error: error instanceof Error ? error.message : String(error),
    });
    if (!params.dryRun) await prepareFeishuBillingAlert(deps, ownerOf(channel), event, errOutbound, params.adapter);
    await addRetry(channel, event, errOutbound);
    await interaction.fail(errOutbound);
    return {
      handled: true,
      replies: [toChannelErrorSimulateReply(errOutbound)],
    };
  }

  async function handleConcurrencyLimited(channel: DecryptedChannel, event: InboundChannelEvent): Promise<void> {
    const outbound = buildChannelErrorOutbound({
      platform: channel.platform,
      chatId: event.chatId,
      threadId: event.threadId,
      replyToMessageId: event.messageId,
      isZh: isChinesePrompt(event.text),
      publicOrigin: deps.publicOrigin,
      workspaceName: channel.workspaceName,
      code: 'CONCURRENCY_LIMITED',
      contextMeta: event.contextMeta,
    });
    const adapter = getChannelAdapter(channel.platform);
    await addRetry(channel, event, outbound);
    await emitChannelReplies(deps, fetchImpl, channel, event, [outbound], false, adapter);
  }

  function registerActiveTurn(channelId: string, record: ActiveTurnRecord): () => void {
    let set = activeTurns.get(channelId);
    if (!set) {
      set = new Set();
      activeTurns.set(channelId, set);
    }
    set.add(record);
    return () => {
      set?.delete(record);
      if (set && set.size === 0) activeTurns.delete(channelId);
    };
  }

  function abortChannelTurns(
    channelId: string,
    filter?: { workspaceId?: string; principal?: string },
  ): number {
    let aborted = 0;
    const channelKeys = channelId === '*' ? Array.from(activeTurns.keys()) : [channelId];
    for (const key of channelKeys) {
      const set = activeTurns.get(key);
      if (!set) continue;
      for (const rec of set) {
        if (filter?.workspaceId && rec.workspaceId !== filter.workspaceId) continue;
        if (filter?.principal && rec.ownerId !== filter.principal && rec.senderId !== filter.principal) continue;
        if (!rec.controller.signal.aborted) {
          rec.controller.abort(new Error('Channel access revoked'));
          aborted += 1;
        }
      }
    }
    return aborted;
  }

  async function uploadInboundAttachments(
    owner: ChannelOwner,
    inbound: InboundChannelEvent,
    chatId?: string,
  ): Promise<ChannelUploadedAttachment[]> {
    const uploaded: ChannelUploadedAttachment[] = [];
    if (!runner.uploadAttachment || !inbound.attachments || inbound.attachments.length === 0) {
      return uploaded;
    }
    for (const att of inbound.attachments.slice(0, 4)) {
      try {
        let bytes = att.bytes;
        if (!bytes && att.url && /^https:\/\//i.test(att.url)) {
          // Never pass platform API fetchImpl here so downloads always use undici's pinned DNS dispatcher.
          bytes = await downloadInboundAttachment(att.url, { dnsLookup: deps.dnsLookup });
        }
        if (bytes) {
          const saved = await runner.uploadAttachment(owner, {
            chatId,
            filename: att.filename,
            mimeType: att.mimeType,
            bytes,
          });
          uploaded.push(saved);
        }
      } catch (error) {
        // fail-open: continue turn even if an attachment fails to download or upload
        logger?.warn('Inbound attachment download or upload failed', {
          filename: att.filename,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return uploaded;
  }

  async function finishRequest(channel: DecryptedChannel, pairing: ChannelPairingRecord, approved: boolean) {
    if (channel.platform !== 'feishu' || pairing.role !== 'collaborator') return;
    const original = await coordinator.takeRequest?.(`${channel.id}:${pairing.id}`);
    if (!original || original.senderId !== pairing.externalSenderId || original.channelId !== channel.id) return;
    const latest = await store.getByIdPublic(channel.id);
    if (!latest?.enabled || (approved && !latest.config.allowedSenders.includes(original.senderId))) return;
    const zh = isChinesePrompt(original.text);
    const adapter = getChannelAdapter('feishu');
    const receipt = await coordinator.takeRequest?.(`card:${channel.id}:${pairing.id}`).catch(() => null);
    const outcome: OutboundChannelMessage = {
      chatId: original.senderId, contextMeta: { receiveIdType: 'open_id' },
      forceCard: true, title: zh ? '一起创作申请' : 'Request to create together',
      statusLabel: approved ? (zh ? '已通过' : 'Approved') : (zh ? '已拒绝' : 'Declined'),
      text: approved ? (zh ? '现在可以和 Odi 一起创作了。' : 'You can now create with Odi.')
        : (zh ? '拥有者未通过本次申请。' : 'The owner declined your request.'),
    };
    const updated = receipt?.messageId && adapter.updateMessage
      && await adapter.updateMessage(latest, receipt.messageId, outcome, fetchImpl).then(() => true, () => false);
    if (!updated) await adapter.sendMessage(latest, outcome, fetchImpl)
      .catch(() => logger?.warn('Applicant notification failed', { channelId: channel.id }));
    if (approved && !original.interactionAction && !original.contextMeta?.nonTextAttachment
      && /^(?:请)?(?:帮我|给我|我想)?(?:做|画|生成|设计|制作|创建|create\b|make\b|draw\b|design\b|generate\b).+/i.test(original.text.trim())) {
      await handleInbound(latest, { ...original, eventId: `approved-${pairing.id}` });
    }
  }

  async function addRetry(channel: DecryptedChannel, event: InboundChannelEvent, card: OutboundChannelMessage) {
    if (channel.platform !== 'feishu' || card.contextMeta?.errorCode !== 'CONCURRENCY_LIMITED'
      || !event.text.trim() || event.interactionAction || event.contextMeta?.nonTextAttachment
      || event.text.trim().startsWith('/') || !/^ou_[A-Za-z0-9_-]+$/.test(event.senderId)) return;
    const id = randomUUID();
    const key = JSON.stringify([channel.id, event.chatId, event.senderId, id]);
    if (await coordinator.saveRequest?.(key, event, 600).catch(() => false)) {
      card.actions = [{ id, kind: 'retry', label: isChinesePrompt(event.text) ? '重试' : 'Retry' }];
    }
  }

  async function handleInbound(
    channel: DecryptedChannel,
    event: InboundChannelEvent,
    options?: { dryRun?: boolean; adapter?: ChannelAdapter },
  ): Promise<ChannelSimulateResult> {
    const dryRun = Boolean(options?.dryRun);
    const adapter = options?.adapter ?? getChannelAdapter(channel.platform);
    const owner = ownerOf(channel);

    if (
      event.contextMeta?.isBot === true
      || event.contextMeta?.botMessage === true
      || (channel.botIdentity?.botId && event.senderId === channel.botIdentity.botId)
    ) {
      return { handled: false, ignoredReason: 'bot_echo', replies: [] };
    }

    if (!dryRun && event.eventId) {
      const claimed = await coordinator.claimEventDedup(channel.id, event.eventId, 300);
      if (!claimed) {
        recordChannelInbound({ platform: channel.platform, outcome: 'deduped', reason: 'none' });
        return { handled: false, ignoredReason: 'duplicate_event', replies: [] };
      }
      void store.updateRuntimeState(channel.id, { lastEventAt: new Date().toISOString() }).catch(() => {
        /* fail-open: runtime timestamp heartbeat is non-critical */
      });
    }

    if (channel.platform === 'feishu' && event.chatType === 'group' && event.contextMeta?.botAdded === true) {
      const zh = channel.config.domain !== 'lark';
      const open = channel.config.accessPolicy === 'open';
      const restricted = channel.config.accessPolicy === 'allowlist';
      const replies = await emitChannelReplies(deps, fetchImpl, channel, event, [{
        chatId: event.chatId, forceCard: true,
        title: zh ? '大家好，我是 Odi 创意助手！' : 'Hi, I’m Odi!',
        text: restricted
          ? (zh ? '已获授权的成员可以在群里 @我一起创作。' : 'Selected members can mention me to create together.')
          : open
            ? channelMessages(zh).groupWelcome
            : (zh ? '在群里 @我，申请通过后就能一起创作。' : 'Mention me to request access and start creating after approval.'),
      }], dryRun, adapter);
      if (!dryRun && open) {
        for (const id of channel.config.allowedSenders.filter((id) => isBoundChannelOwner(channel.config, id))) {
          await adapter.sendMessage(channel, {
            chatId: id, contextMeta: { receiveIdType: 'open_id' },
            text: zh ? '我已加入新群。群成员可以直接 @我一起创作，任务会消耗当前工作区的额度。'
              : 'I joined a group. Members can mention me to create using this workspace’s credits.',
          }, fetchImpl).catch(() => logger?.warn('Could not notify channel owner', { channelId: channel.id }));
        }
      }
      return { handled: true, replies };
    }

    if (isPairingApprovalAction(event.interactionAction)) {
      return handlePairingApprovalInteraction({
        deps, fetchImpl, channel, event, dryRun, adapter,
        onDecision: (pairing, approved) => finishRequest(channel, pairing, approved)
          .catch(() => logger?.warn('Collaboration follow-up failed', { channelId: channel.id })),
      });
    }

    if (event.interactionAction?.kind === 'retry') {
      const id = event.interactionAction.targetId;
      const key = JSON.stringify([channel.id, event.chatId, event.senderId, id]);
      const original = !dryRun && channel.platform === 'feishu' && id && await coordinator.takeRequest?.(key);
      if (!original) return { handled: false, ignoredReason: 'forbidden', replies: [] };
      return handleInbound(channel, { ...original, eventId: `retry-${id}` }, options);
    }

    if (event.interactionAction?.kind === 'remix') {
      if (channel.platform !== 'feishu' || event.senderId !== event.interactionAction.targetId || !/^ou_[A-Za-z0-9_-]+$/.test(event.senderId)) {
        return { handled: false, ignoredReason: 'forbidden', replies: [] };
      }
      const zh = channel.config.domain !== 'lark';
      const replies = await emitChannelReplies(deps, fetchImpl, channel, { ...event, chatId: event.senderId }, [{
        chatId: event.senderId, contextMeta: { receiveIdType: 'open_id' },
        text: zh ? '请回到原话题 @Odi，告诉我你的主题或想改的地方，我会为你另做一版。'
          : 'Mention Odi in the original thread with your idea or changes to create your own version.',
      }], dryRun, adapter);
      return { handled: true, replies };
    }

    const parsed = parseSlashCommand(event.text);
    const isAllowedSender = channel.config.accessPolicy === 'open'
      || channel.config.allowedSenders.includes(event.senderId);

    if (channel.platform === 'feishu' && !dryRun && !parsed && !event.interactionAction) {
      // The owner code is independent of the use policy. Never pass a known
      // owner code into a model turn, including a code pasted into a group.
      const candidate = parseUnpairedDmClaimCommand(event.text);
      const code = candidate?.kind === 'bare_code' ? candidate.code : candidate?.parsed.args;
      if (code) {
        const match = await store.findPairingByCode(channel.id, code);
        if (match?.kind === 'pairing_request' && match.role === 'owner' && !match.externalSenderId) {
          return handleJoinOrClaimCommand({
            deps, fetchImpl, owner, channel, event, parsed: { command: 'claim', args: code }, dryRun, adapter,
          });
        }
      }
    }

    if (event.chatType === 'group' && channel.config.groupRequireMention && !event.isMentioned && !parsed && !event.interactionAction) {
      const followUp = channel.platform === 'feishu' && event.threadId && !event.contextMeta?.hasMentions
        && /^(?:请)?(?:改成|换成|把.+改|再做|再来|继续生成|帮我改|make it |change the |try again)/i.test(event.text.trim());
      const fallback = event.contextMeta?.fallbackThreadKey;
      const session = followUp && (await store.getSession(channel.id, event.threadKey)
        || (typeof fallback === 'string' && fallback.startsWith(`${event.chatId}:`) && await store.getSession(channel.id, fallback)));
      if (!session || session.externalSenderId !== event.senderId) {
        return { handled: false, ignoredReason: 'mention_required', replies: [] };
      }
    }

    // Handle bare `/claim` gracefully instead of replying with `/join` usage.
    if (parsed?.command === 'claim' && !parsed.args.trim()) {
      const needsOwner = channel.platform === 'feishu' && !isBoundChannelOwner(channel.config, event.senderId);
      if (dryRun || isAllowedSender) {
        const copy = channelMessages(isChinesePrompt(event.text));
        const replies = await emitChannelReplies(deps, fetchImpl, channel, event, [{
          chatId: event.chatId,
          threadId: event.threadId,
          replyToMessageId: event.messageId,
          text: needsOwner
            ? (channel.config.domain === 'lark'
              ? 'The creator can find the owner code in channel settings and send it here in a private chat.'
              : '请创建者在聊天软件设置中复制拥有者认领码，私聊发送给 Odi。')
            : copy.claimAlreadyBound,
          contextMeta: event.contextMeta,
        }], dryRun, adapter);
        return { handled: true, command: 'claim', replies };
      }
      if (channel.config.accessPolicy === 'allowlist') {
        const copy = channelMessages(isChinesePrompt(event.text));
        const replies = await emitChannelReplies(deps, fetchImpl, channel, event, [{
          chatId: event.chatId,
          threadId: event.threadId,
          replyToMessageId: event.messageId,
          text: copy.claimUsage,
          contextMeta: event.contextMeta,
        }], dryRun, adapter);
        return { handled: true, command: 'claim', replies };
      }
      // In pairing mode for an unpaired sender, fall through to enforceChannelAccessPolicy
      // so the bot issues or repeats their pairing code cleanly.
    } else if (parsed?.command === 'join' || parsed?.command === 'claim') {
      return handleJoinOrClaimCommand({
        deps,
        fetchImpl,
        owner,
        channel,
        event,
        parsed,
        dryRun,
        adapter,
      });
    } else if (!parsed && !dryRun && !isAllowedSender && (event.chatType === 'dm' || (event.chatType === 'group' && event.isMentioned))) {
      // Strictly scoped to unpaired senders (in DM, or explicitly @mentioned in group for collaborator invites)
      // so normal chats for paired users are unaffected and owner claim codes remain DM-only.
      const claimCandidate = parseUnpairedDmClaimCommand(event.text);
      if (claimCandidate?.kind === 'explicit') {
        const allowExplicit = event.chatType === 'dm'
          || (await store.findPairingByCode(channel.id, claimCandidate.parsed.args))?.kind === 'collaborator_invite';
        if (allowExplicit) {
          return handleJoinOrClaimCommand({
            deps,
            fetchImpl,
            owner,
            channel,
            event,
            parsed: claimCandidate.parsed,
            dryRun,
            adapter,
          });
        }
      }
      if (claimCandidate?.kind === 'bare_code') {
        const matchingPairing = await store.findPairingByCode(channel.id, claimCandidate.code);
        const allowBare = matchingPairing
          && (event.chatType === 'dm' || matchingPairing.kind === 'collaborator_invite'
            || (channel.platform === 'feishu' && matchingPairing.role === 'owner' && !matchingPairing.externalSenderId));
        if (allowBare) {
          return handleJoinOrClaimCommand({
            deps,
            fetchImpl,
            owner,
            channel,
            event,
            parsed: { command: 'claim', args: claimCandidate.code },
            dryRun,
            adapter,
          });
        }
      }
    }

    const policyBlock = await enforceChannelAccessPolicy({
      deps,
      fetchImpl,
      channel,
      event,
      dryRun,
      adapter,
    });
    if (policyBlock) return policyBlock;

    const action = event.interactionAction;
    if (channel.platform === 'feishu' && (action?.kind === 'request_publish'
      || (action?.kind === 'deploy' && action.sessionId && !isBoundChannelOwner(channel.config, event.senderId)))) {
      const replies = await requestFeishuPublication(deps, channel, event, adapter, fetchImpl, dryRun);
      return { handled: true, replies };
    }

    if (event.contextMeta?.nonTextAttachment === true) {
      if (!dryRun) {
        recordChannelInbound({
          platform: channel.platform,
          outcome: 'rejected',
          reason: 'attachment_unsupported',
        });
        logChannelStructured('warn', {
          component: 'channels-router',
          event: 'channel_inbound_attachment_unsupported',
          platform: channel.platform,
          channel_id: channel.id,
          workspace_id: channel.workspaceId,
          error_code: 'ATTACHMENT_UNSUPPORTED_IN_PHASE1',
          reason: 'attachment_unsupported',
        });
      }
      const hasUserText = event.contextMeta?.syntheticAttachmentPlaceholder !== true && Boolean(event.text.trim());
      const isZhAttachment = hasUserText
        ? isChinesePrompt(event.text)
        : (channel.platform === 'feishu' && channel.config.domain !== 'lark');
      const outbound = buildChannelErrorOutbound({
        platform: channel.platform,
        chatId: event.chatId,
        threadId: event.threadId,
        replyToMessageId: event.messageId,
        isZh: isZhAttachment,
        publicOrigin: deps.publicOrigin,
        workspaceName: channel.workspaceName,
        code: 'ATTACHMENT_UNSUPPORTED_IN_PHASE1',
        contextMeta: event.contextMeta,
      });
      const replies = await emitChannelReplies(deps, fetchImpl, channel, event, [outbound], dryRun, adapter);
      return { handled: true, replies };
    }

    if (!dryRun) {
      await store.recordMessage({
        channelId: channel.id,
        externalEventId: event.eventId,
        direction: 'inbound',
        externalChatId: event.chatId,
        externalSenderId: event.senderId,
        summary: event.text.slice(0, 400),
        status: 'received',
      });
    }

    const actionKind = event.interactionAction?.kind;
    const cmd = actionKind ?? parsed?.command;
    const cmdArgs = event.interactionAction?.targetId ?? parsed?.args ?? '';
    const { session: existingSession, fallbackThreadKey, resolvedViaChatAlias } =
      await resolveExistingChannelSession(store, channel.id, event, cmd);

    const isCollaborator = (channel.config.collaboratorSenders ?? []).includes(event.senderId);
    const shouldRoutePersonalAgent = Boolean(deps.personalAgent)
      && channel.config.routingMode !== 'direct_session'
      && event.chatType === 'dm'
      && cmd !== 'invite'
      && !isCollaborator
      && (dryRun || channel.config.accessPolicy !== 'open');

    if (deps.authorizeActor) {
      const requiredAction = resolveRequiredActorAction(cmd, cmdArgs, actionKind, shouldRoutePersonalAgent);
      const authz = await deps.authorizeActor(owner, event, requiredAction);
      if (!authz.allowed) {
        if (!dryRun) {
          recordChannelInbound({
            platform: channel.platform,
            outcome: 'unauthorized',
            reason: 'access_denied',
          });
          logChannelStructured('warn', {
            component: 'channels-router',
            event: 'channel_inbound_actor_unauthorized',
            platform: channel.platform,
            channel_id: channel.id,
            workspace_id: channel.workspaceId,
            error_code: 'WORKSPACE_WRITE_FORBIDDEN',
            reason: authz.reason ?? 'access_denied',
          });
        }
        const authCopy = channelMessages(isChinesePrompt(event.text));
        const replies = await emitChannelReplies(deps, fetchImpl, channel, event, [{
          chatId: event.chatId,
          threadId: event.threadId,
          replyToMessageId: event.messageId,
          text: authCopy.directAuthzForbidden,
          contextMeta: event.contextMeta,
        }], dryRun, adapter, existingSession?.superAgentChatId);
        return { handled: false, ignoredReason: 'forbidden', replies };
      }
    }

    if (!dryRun) {
      recordChannelInbound({ platform: channel.platform, outcome: 'accepted', reason: 'none' });
    }

    const activeWorkerSessionId = typeof existingSession?.contextMeta?.activeWorkerChatId === 'string'
      ? existingSession.contextMeta.activeWorkerChatId
      : undefined;
    const paActionSessionId = event.interactionAction?.sessionId || activeWorkerSessionId;
    const paCmdArgs = (actionKind === 'approve' || actionKind === 'reject') && paActionSessionId && event.interactionAction?.targetId
      ? `${paActionSessionId} ${event.interactionAction.targetId}`
      : cmdArgs;

    if (shouldRoutePersonalAgent && deps.personalAgent) {
      const seqKey = `${channel.id}:${event.chatId}`;
      const mySeq = (chatTurnSeq.get(seqKey) ?? 0) + 1;
      chatTurnSeq.set(seqKey, mySeq);

      const recordOutbound = async (
        msg: OutboundChannelMessage,
        status: 'accepted' | 'sent' | 'failed',
        error?: string,
        chatId?: string | null,
      ) => {
        await store.recordMessage({
          channelId: channel.id,
          direction: 'outbound',
          externalChatId: event.chatId,
          externalSenderId: event.senderId,
          superAgentChatId: chatId ?? null,
          summary: msg.text.slice(0, 400),
          status,
          ...(error ? { error } : {}),
        });
      };

      const upsertPersonalAgentSession = async (workerChatId?: string | null) => {
        const sanitized = sanitizeSessionContextMeta(event.contextMeta);
        const contextMeta: Record<string, unknown> = {};
        if (sanitized) {
          Object.assign(contextMeta, sanitized);
        }
        contextMeta.routingMode = 'personal_agent';
        contextMeta.chatType = event.chatType;
        if (workerChatId) {
          contextMeta.activeWorkerChatId = workerChatId;
        }
        await store.upsertSession({
          channelId: channel.id,
          externalThreadKey: event.threadKey,
          externalChatId: event.chatId,
          externalSenderId: event.senderId,
          externalSenderName: event.senderName ?? null,
          superAgentChatId: PERSONAL_AGENT_SESSION_ID,
          contextMeta,
        }).catch(() => {
          /* fail-open: session pointer cache update is non-fatal */
        });
      };

      const baseTurnInput = buildPersonalAgentBaseTurnInput(channel, event, cmd, paCmdArgs);

      if (dryRun) {
        const dryAssistantName = (await deps.personalAgent.getAssistantName?.(owner).catch(() => {
          /* fail-open: fall back to default assistant name */
          return undefined;
        })) || DEFAULT_PERSONAL_AGENT_NAME;
        const paRes = await deps.personalAgent.handleChannelTurn(owner, {
          ...baseTurnInput,
          dryRun: true,
          waitForResult: true,
        });
        const outbound = await buildPersonalAgentOutboundMessage({
          deps,
          owner,
          channel,
          event,
          cmd,
          dryRun: true,
          paRes,
          assistantName: dryAssistantName,
        });
        const replies = await emitChannelReplies(
          deps,
          fetchImpl,
          channel,
          event,
          [outbound],
          true,
          adapter,
          paRes.activeWorkerChatId ?? undefined,
        );
        return {
          handled: true,
          command: paRes.command ?? cmd,
          superAgentChatId: paRes.activeWorkerChatId ?? undefined,
          replies,
        };
      }

      let trackedChatId: string | null = null;
      const assistantName = (await deps.personalAgent.getAssistantName?.(owner).catch(() => {
        /* fail-open: fall back to default assistant name */
        return undefined;
      })) || DEFAULT_PERSONAL_AGENT_NAME;
      const interaction = createChannelInteraction({
        channel,
        event,
        adapter,
        fetchImpl,
        dryRun: false,
        assistantName,
        transformOutbound: (msg) =>
          rewriteOutboundChannelMessageForMergedSite(msg, deps.mergedSiteBase, deps.publicOrigin),
        onOutboundRecorded: (msg, status, error) => recordOutbound(msg, status, error, trackedChatId),
      });
      await interaction.start();

      const turnAbort = new AbortController();
      const unregisterTurn = registerActiveTurn(channel.id, {
        controller: turnAbort,
        workspaceId: channel.workspaceId,
        ownerId: channel.ownerId,
        senderId: event.senderId,
      });

      try {
        const uploadedAttachments = await uploadInboundAttachments(owner, event);
        const inboundCtx: {
          platform: typeof channel.platform;
          chatId: string;
          threadKey: string;
          threadId?: string;
          messageId?: string;
          senderId: string;
          senderName?: string;
          chatType: 'dm' | 'group';
          contextMeta?: Record<string, unknown>;
          durableCallbackHandled: boolean;
          awaitInitialAck: () => ReturnType<typeof interaction.awaitInitialAck>;
          isSubmittedJobStillRunning?: () => Promise<boolean>;
        } = {
          platform: channel.platform, chatId: event.chatId, threadKey: event.threadKey, threadId: event.threadId,
          messageId: event.messageId, senderId: event.senderId, senderName: event.senderName,
          chatType: event.chatType, contextMeta: event.contextMeta, durableCallbackHandled: false,
          awaitInitialAck: () => interaction.awaitInitialAck(1500),
        };
        const paRes = await runWithChannelInboundContext(inboundCtx, () =>
          deps.personalAgent!.handleChannelTurn(owner, {
            ...baseTurnInput,
            ...(uploadedAttachments.length > 0 ? { attachments: uploadedAttachments } : {}),
            waitForResult: false,
            signal: turnAbort.signal,
            onProgress: (ev) => interaction.reportProgress(ev.step, ev.note),
            onAsyncResult: async (asyncRes) => {
              trackedChatId = asyncRes.activeWorkerChatId ?? trackedChatId;
              await upsertPersonalAgentSession(trackedChatId);
              if (inboundCtx.durableCallbackHandled) {
                return;
              }
              const outbound = await buildPersonalAgentOutboundMessage({
                deps,
                owner,
                channel,
                event,
                cmd,
                dryRun: false,
                paRes: asyncRes,
                assistantName,
              });
              const superseded = (chatTurnSeq.get(seqKey) ?? mySeq) > mySeq;
              const tone = asyncRes.workerResult?.state === 'failed'
                ? 'error'
                : asyncRes.workerResult?.state === 'waiting'
                  ? 'approval'
                  : 'done';
              await interaction.finish(outbound, { tone, superseded });
            },
          }),
        );
        trackedChatId = paRes.activeWorkerChatId ?? trackedChatId;
        await upsertPersonalAgentSession(trackedChatId);
        const outbound = await buildPersonalAgentOutboundMessage({
          deps,
          owner,
          channel,
          event,
          cmd,
          dryRun: false,
          paRes,
          assistantName,
        });
        if (paRes.dispatchedBackground) {
          await interaction.handOffBackground(
            outbound,
            inboundCtx.durableCallbackHandled
              ? { releaseTimers: true, checkStillRunning: inboundCtx.isSubmittedJobStillRunning }
              : undefined,
          );
        } else {
          await interaction.finish(outbound, { tone: 'done' });
        }
        return {
          handled: true,
          command: paRes.command ?? cmd,
          superAgentChatId: paRes.activeWorkerChatId ?? undefined,
          replies: [toSimulateReply(outbound)],
        };
      } catch (error) {
        return handleTurnError({
          dryRun, adapter,
          channel,
          event,
          isZh: isChinesePrompt(event.text),
          error,
          interaction,
          logLabel: 'Personal Agent channel turn failed',
        });
      } finally {
        unregisterTurn();
      }
    }

    const commandResult = await handleChannelSlashCommand({
      deps,
      fetchImpl,
      owner,
      channel,
      event,
      cmd,
      cmdArgs,
      existingSession,
      isCollaborator,
      dryRun,
      adapter,
    });
    if (commandResult) return commandResult;

    let activeChatId = existingSession?.superAgentChatId === PERSONAL_AGENT_SESSION_ID
      ? undefined
      : existingSession?.superAgentChatId;
    let promptText = event.text.trim();
    if (cmd === 'new') {
      if (!dryRun) {
        await resetChannelSessionKeys(store, channel.id, event, fallbackThreadKey, existingSession, resolvedViaChatAlias);
      }
      activeChatId = undefined;
      promptText = cmdArgs.trim();
      if (!promptText) {
        const isZh = isChinesePrompt(event.text);
        const copy = channelMessages(isZh);
        const replies = await emitChannelReplies(deps, fetchImpl, channel, event, [{
          chatId: event.chatId,
          threadId: event.threadId,
          replyToMessageId: event.messageId,
          text: copy.newTaskStarted,
          contextMeta: event.contextMeta,
        }], dryRun, adapter);
        return { handled: true, command: 'new', replies };
      }
    }

    const isZhPrompt = isChinesePrompt(promptText);
    const promptCopy = channelMessages(isZhPrompt);

    if (dryRun) {
      const replies = await emitChannelReplies(deps, fetchImpl, channel, event, [{
        chatId: event.chatId,
        threadId: event.threadId,
        replyToMessageId: event.messageId,
        title: `${OPENDESIGN_BRAND.name} · Dry Run`,
        subtitle: `${channel.name} · ${channel.platform}`,
        statusLabel: promptCopy.directDryRunStatus,
        cardTone: 'info',
        text: formatChannelTemplate(promptCopy.directDryRunText, {
          channelName: channel.name,
          platform: channel.platform,
          senderId: event.senderId,
          prompt: promptText.slice(0, 300),
        }),
        contextMeta: event.contextMeta,
      }], true, adapter, activeChatId);
      return {
        handled: true,
        superAgentChatId: activeChatId,
        replies,
      };
    }

    let directTrackedChatId: string | null = activeChatId ?? null;
    const directInteraction = createChannelInteraction({
      channel,
      event,
      adapter,
      fetchImpl,
      dryRun: false,
      assistantName: DEFAULT_PERSONAL_AGENT_NAME,
      transformOutbound: (msg) =>
        rewriteOutboundChannelMessageForMergedSite(msg, deps.mergedSiteBase, deps.publicOrigin),
      onOutboundRecorded: async (msg, status, error) => {
        await store.recordMessage({
          channelId: channel.id,
          direction: 'outbound',
          externalChatId: event.chatId,
          externalSenderId: event.senderId,
          superAgentChatId: directTrackedChatId,
          summary: msg.text.slice(0, 400),
          status,
          ...(error ? { error } : {}),
        });
      },
    });
    await directInteraction.start();

    const directAbort = new AbortController();
    const unregisterDirect = registerActiveTurn(channel.id, {
      controller: directAbort,
      workspaceId: channel.workspaceId,
      ownerId: channel.ownerId,
      senderId: event.senderId,
    });

    const uploadedAttachments = await uploadInboundAttachments(owner, event, activeChatId);
    const directTurnStartedMs = Date.now();
    const directRequestId = `ch-${channel.id.slice(0, 8)}-${event.eventId ? event.eventId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) : randomUUID().slice(0, 16)}`;
    const directTurnId = sanitizeV2EntityId(directRequestId) ?? randomUUID();
    const directModelId = (() => {
      const raw = (channel.config.defaultModel ?? '').trim().slice(0, 128);
      return raw && !/https?:\/\/|@/i.test(raw) ? raw : 'odi-default';
    })();
    const directAttachmentKinds: V2AttachmentKind[] | undefined = uploadedAttachments.length > 0
      ? [...new Set(uploadedAttachments.map((att): V2AttachmentKind => (att.assetId ? 'asset' : 'file')))].slice(0, 6)
      : undefined;

    const resolveDirectActor = async (): Promise<V2ServerActorContext> => {
      const resolved = deps.resolveTrackingActor
        ? await deps.resolveTrackingActor(owner).catch(() => {
            // fail-open: tracking actor enrichment falls back to owner fields on lookup error.
            return null;
          })
        : null;
      return {
        accountId: resolved?.accountId ?? owner.appUserId ?? owner.ownerId,
        workspaceId: resolved?.workspaceId ?? owner.externalWorkspaceId ?? null,
        workspaceType: resolved?.workspaceType ?? 'personal',
        email: resolved?.email ?? null,
        studio: 'odi',
        workType: 'none',
        surface: 'cloud_web',
        traceId: directTurnId,
        ...(resolved?.isInternal ? { isInternal: true } : {}),
        ...(resolved?.isSynthetic ? { isSynthetic: true } : {}),
      };
    };

    try {
      const directInboundCtx = {
        platform: channel.platform, chatId: event.chatId, threadKey: event.threadKey, threadId: event.threadId,
        messageId: event.messageId, senderId: event.senderId, senderName: event.senderName,
        chatType: event.chatType, contextMeta: event.contextMeta,
      };
      const result = await runWithChannelTurnTracking('channel_router', () =>
        runWithChannelInboundContext(
          { ...directInboundCtx, awaitInitialAck: () => directInteraction.awaitInitialAck(1500) },
          () => runner.runTurn(owner, {
            channelId: channel.id,
            chatId: activeChatId,
            title: `[${channel.name}] ${promptText.slice(0, 48)}`,
            text: promptText,
            hiddenInstructions: channel.platform === 'feishu' && event.chatType === 'group'
              ? [buildHiddenInstructions(channel),
                `Current group speaker: ${createHash('sha256').update(JSON.stringify([channel.id, event.chatId, event.senderId])).digest('hex').slice(0, 16)}.`,
                'Never display speaker identifiers. Resolve “my” against this speaker only. Create a separate version for another speaker and preserve earlier work.',
              ].join('\n')
              : buildHiddenInstructions(channel),
            requestId: directRequestId,
            model: channel.config.defaultModel,
            paidGenerationPolicy: channel.config.paidGenerationPolicy,
            ...(uploadedAttachments.length > 0 ? { attachments: uploadedAttachments } : {}),
            inboundContext: directInboundCtx,
            onProgress: (label: string) => directInteraction.reportProgress(label),
            signal: directAbort.signal,
          }),
        ),
      );
      directTrackedChatId = result.chatId;

      await upsertSessionWithGroupAlias(store, {
        channelId: channel.id,
        externalThreadKey: event.threadKey,
        externalChatId: event.chatId,
        externalSenderId: event.senderId,
        externalSenderName: event.senderName ?? null,
        superAgentChatId: result.chatId,
        contextMeta: { ...sanitizeSessionContextMeta(event.contextMeta), chatType: event.chatType },
      }, event, fallbackThreadKey);

      const isAsyncTurnHandoff = result.state === 'running'
        && !result.assistantText.trim()
        && result.artifacts.length === 0
        && result.approvals.length === 0;
      if (isAsyncTurnHandoff) {
        await directInteraction.handOffBackground(
          {
            chatId: event.chatId, threadId: event.threadId, replyToMessageId: event.messageId,
            title: formatChannelTemplate(promptCopy.progressTitle, { assistantName: DEFAULT_PERSONAL_AGENT_NAME }),
            statusLabel: promptCopy.statusWorking, cardTone: 'working', text: promptCopy.progressReading,
            contextMeta: event.contextMeta,
          },
          { releaseTimers: true, skipPatch: true },
        );
        return { handled: true, superAgentChatId: result.chatId, replies: [] };
      }

      // Synchronous direct turns run under the `channel_router` tracking scope, which suppresses
      // nested Super Agent `turn_finished`; the router emits the single terminal event here.
      if (deps.cloudTracking) {
        const actor = await resolveDirectActor();
        const durationMs = Math.max(0, Date.now() - directTurnStartedMs);
        const trackedChatIdForV2 = sanitizeV2EntityId(result.chatId) ?? `ch:${channel.id}`;
        if (result.state === 'failed') {
          const failure = classifyOdiOrChannelTurnFailure(result.error ?? 'Direct channel turn failed', {
            platform: channel.platform,
          });
          deps.cloudTracking.trackTurnFinished(actor, {
            turn_id: directTurnId,
            chat_id: trackedChatIdForV2,
            turn_index: 1,
            outcome: 'failure',
            failure_stage: failure.stage,
            failure_code: failure.code,
            failure_category: failure.category,
            is_work_modified: false,
            is_usable_after_turn: false,
            is_work_usable_before_turn: false,
            duration_ms: durationMs,
            tool_call_count: 0,
            tool_failure_count: 0,
            attachment_count: uploadedAttachments.length,
            ...(directAttachmentKinds ? { attachment_kinds: directAttachmentKinds } : {}),
            model_id: directModelId,
          });
        } else if (result.state === 'cancelled') {
          deps.cloudTracking.trackTurnFinished(actor, {
            turn_id: directTurnId,
            chat_id: trackedChatIdForV2,
            turn_index: 1,
            outcome: 'cancelled',
            is_work_modified: false,
            is_usable_after_turn: false,
            is_work_usable_before_turn: false,
            duration_ms: durationMs,
            tool_call_count: 0,
            tool_failure_count: 0,
            attachment_count: uploadedAttachments.length,
            ...(directAttachmentKinds ? { attachment_kinds: directAttachmentKinds } : {}),
            model_id: directModelId,
          });
        } else {
          deps.cloudTracking.trackTurnFinished(actor, {
            turn_id: directTurnId,
            chat_id: trackedChatIdForV2,
            turn_index: 1,
            outcome: 'success',
            is_work_modified: result.artifacts.length > 0,
            is_usable_after_turn: result.artifacts.length > 0,
            is_work_usable_before_turn: false,
            duration_ms: durationMs,
            tool_call_count: 0,
            tool_failure_count: 0,
            attachment_count: uploadedAttachments.length,
            ...(directAttachmentKinds ? { attachment_kinds: directAttachmentKinds } : {}),
            model_id: directModelId,
          });
        }
      }

      const outbound = await formatDirectTurnResult(deps, owner, event, result, dryRun);
      const tone = result.state === 'failed' ? 'error' : result.state === 'waiting' ? 'approval' : 'done';
      await directInteraction.finish(outbound, { tone });
      if (!dryRun) void notifyFeishuUsage(deps, owner, event, result, adapter);
      return { handled: true, superAgentChatId: result.chatId, replies: [toSimulateReply(outbound)] };
    } catch (error) {
      if (
        deps.cloudTracking
        && !isExpectedPreTurnRejectionError(error, { platform: channel.platform })
      ) {
        const actor = await resolveDirectActor();
        const durationMs = Math.max(0, Date.now() - directTurnStartedMs);
        const failure = classifyOdiOrChannelTurnFailure(error, { platform: channel.platform });
        deps.cloudTracking.trackTurnFinished(actor, {
          turn_id: directTurnId,
          chat_id: sanitizeV2EntityId(directTrackedChatId ?? activeChatId ?? `ch:${channel.id}`) ?? 'ch-chat',
          turn_index: 1,
          outcome: directAbort.signal.aborted ? 'cancelled' : 'failure',
          ...(directAbort.signal.aborted
            ? {}
            : {
                failure_stage: failure.stage,
                failure_code: failure.code,
                failure_category: failure.category,
              }),
          is_work_modified: false,
          is_usable_after_turn: false,
          is_work_usable_before_turn: false,
          duration_ms: durationMs,
          tool_call_count: 0,
          tool_failure_count: 0,
          attachment_count: uploadedAttachments.length,
          ...(directAttachmentKinds ? { attachment_kinds: directAttachmentKinds } : {}),
          model_id: directModelId,
        });
      }
      return handleTurnError({
        dryRun, adapter,
        channel, event, isZh: isZhPrompt, error, interaction: directInteraction, logLabel: 'Direct channel turn failed',
      });
    } finally {
      unregisterDirect();
    }
  }

  return {
    handleInbound,
    finishRequest,
    handleConcurrencyLimited,
    abortChannelTurns,
  };
}
type Router = ReturnType<typeof createChannelRouter>;
export type ChannelRouter = Omit<Router, 'finishRequest'> & Partial<Pick<Router, 'finishRequest'>>;
