import { notifyFeishuUsage, prepareFeishuBillingAlert } from './feishu-usage.ts';
import { isBoundChannelOwner, matchesPrivateBinding } from './types.ts';
import { randomUUID } from 'node:crypto';
import type { ChannelSimulateResult } from '../../shared/channels.ts';
import { DEFAULT_PERSONAL_AGENT_NAME } from '../../shared/personal-agent.ts';
import { sanitizeV2EntityId } from '../../tracking/v2/contract.ts';
import type { V2AttachmentKind } from '../../tracking/v2/enums.ts';
import type { V2ServerActorContext } from '../cloud-tracking.ts';
import { recordChannelInbound } from '../observability/metrics.ts';
import { getChannelAdapter } from './adapters/index.ts';
import { downloadInboundAttachment } from './attachment-downloader.ts';
import { OPENDESIGN_BRAND } from './brand.ts';
import { runWithChannelTurnTracking } from './channel-turn-tracking.ts';
import { guardOwnerDelivery } from './owner-delivery.ts';
import { runWithChannelInboundContext } from './cloud-turn-job-bridge.ts';
import { buildChannelErrorOutbound, toChannelErrorSimulateReply } from './error-presenter.ts';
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

export async function isLegacyOwnerCode(store: ChannelRouterDeps['store'], channel: DecryptedChannel, event: InboundChannelEvent) {
  const parsed = parseSlashCommand(event.text);
  const candidate = parseUnpairedDmClaimCommand(event.text);
  const code = parsed && ['claim', 'join'].includes(parsed.command)
    ? parsed.args.trim().toUpperCase()
    : candidate?.kind === 'bare_code' ? candidate.code : candidate?.parsed.args;
  if (!code || !/^[A-Z0-9]{8}$/.test(code)) return null;
  const record = await store.findPairingByCode(channel.id, code);
  if (record?.kind !== 'pairing_request' || record.role !== 'owner' || record.externalSenderId) return null;
  return code;
}

export async function interceptOwnerCode(store: ChannelRouterDeps['store'], channel: DecryptedChannel, event: InboundChannelEvent) {
  if (channel.platform !== 'feishu' || event.interactionAction) return null;
  const text = event.text.toUpperCase();
  const codes = new Set(text.match(/ODI-[A-Z0-9]{4}-[A-Z0-9]{4}/g));
  if (!codes.size) {
    const code = await isLegacyOwnerCode(store, channel, event);
    if (!code) return null;
    codes.add(code);
  }
  const code = [...codes][0]!;
  if (event.chatType !== 'group') {
    // Intercept pasted codes but only redeem a standalone code or explicit command.
    const standalone = text.trim().replace(/^(?:\/?(?:CLAIM|JOIN)\s+)/, '').replace(/^[（(「“]+|[）)」”。！!.,，]+$/g, '');
    return { code: standalone === code ? code : '', expired: false };
  }
  let expired = true;
  for (const item of codes) {
    const row = await store.findPairingByCode(channel.id, item);
    if (row?.kind !== 'pairing_request' || row.role !== 'owner' || row.externalSenderId
      || row.status !== 'pending' || !(await store.updatePairingStatus(channel.id, row.id, 'expired'))) {
      expired = false;
    }
  }
  return { code, expired };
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
    dryRun?: boolean;
    logLabel: string;
  }): Promise<ChannelSimulateResult> {
    const { channel, event, isZh, error, interaction, logLabel } = params;
    const errOutbound = rewriteOutboundChannelMessageForMergedSite(
      buildChannelErrorOutbound({
        platform: channel.platform,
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
    if (!params.dryRun) await prepareFeishuBillingAlert(deps, ownerOf(channel), event, errOutbound);
    await interaction.fail(errOutbound);
    return {
      handled: true,
      replies: [toChannelErrorSimulateReply(errOutbound)],
    };
  }

  async function warnLeakedCode(channel: DecryptedChannel, event: InboundChannelEvent, adapter: ChannelAdapter, expired: boolean) {
    if (event.eventId && !await coordinator.claimEventDedup(channel.id, 'leaked:' + event.eventId, 300)) return [];
    return emitChannelReplies(deps, fetchImpl, channel, event, [{
      chatId: event.chatId, threadId: event.threadId, replyToMessageId: event.messageId,
      text: !expired
        ? (channel.config.domain === 'lark'
          ? 'This code may already have been used. Check the owner in settings.'
          : '认领码可能已被使用，请创建者在设置中核对当前拥有者。')
        : channel.config.domain === 'lark'
        ? 'This code is invalid. Get a new code in settings and send it privately to Odi.'
        : '认领码已失效。请创建者在设置中获取新码，仅私聊发送给 Odi。',
    }], false, adapter);
  }

  async function handleConcurrencyLimited(channel: DecryptedChannel, event: InboundChannelEvent): Promise<void> {
    const intercepted = await interceptOwnerCode(store, channel, event);
    if (intercepted) {
      if (event.chatType === 'group') await warnLeakedCode(channel, event, getChannelAdapter(channel.platform), intercepted.expired);
      return;
    }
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

    if (!dryRun && channel.platform === 'feishu' && event.chatType === 'dm'
      && /ODI-[A-Z0-9]{4}-[A-Z0-9]{4}/i.test(event.text.trim())) {
      let allowed = false;
      for (let i = 0; i < 6 && !allowed; i++) {
        allowed = await coordinator.claimEventDedup(channel.id, `owner-attempt:${event.senderId}:${i}`, 60);
      }
      if (!allowed) return { handled: false, ignoredReason: 'rate_limited', replies: [] };
    }
    const ownerCode = !dryRun && await interceptOwnerCode(store, channel, event);
    if (ownerCode && event.chatType === 'group') {
      return { handled: false, ignoredReason: ownerCode.expired ? 'pairing_expired' : 'pairing_unconfirmed', replies: await warnLeakedCode(channel, event, adapter, ownerCode.expired) };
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

    if (isPairingApprovalAction(event.interactionAction)) {
      return handlePairingApprovalInteraction({ deps, fetchImpl, channel, event, dryRun, adapter });
    }

    const parsed = ownerCode ? { command: 'claim', args: ownerCode.code } : parseSlashCommand(event.text);
    const isAllowedSender = channel.config.accessPolicy === 'open'
      || channel.config.allowedSenders.includes(event.senderId);

    if (event.chatType === 'group' && channel.config.groupRequireMention && !event.isMentioned && !parsed && !event.interactionAction) {
      return { handled: false, ignoredReason: 'mention_required', replies: [] };
    }

    // Handle bare `/claim` gracefully instead of replying with `/join` usage.
    if (parsed?.command === 'claim' && !parsed.args.trim()) {
      if (dryRun || (channel.platform === 'feishu' ? isBoundChannelOwner(channel.config, event.senderId) : isAllowedSender)) {
        const copy = channelMessages(isChinesePrompt(event.text));
        const replies = await emitChannelReplies(deps, fetchImpl, channel, event, [{
          chatId: event.chatId,
          threadId: event.threadId,
          replyToMessageId: event.messageId,
          text: copy.claimAlreadyBound,
          contextMeta: event.contextMeta,
        }], dryRun, adapter);
        return { handled: true, command: 'claim', replies };
      }
      if (channel.platform === 'feishu' || channel.config.accessPolicy === 'allowlist') {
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
          && (event.chatType === 'dm' || matchingPairing.kind === 'collaborator_invite');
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
      && (channel.platform === 'feishu'
        ? isBoundChannelOwner(channel.config, event.senderId)
        : !isCollaborator && (dryRun || channel.config.accessPolicy !== 'open'));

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

      const stillBound = async () => {
        if (channel.platform !== 'feishu') return true;
        const live = await store.getByIdPublic(channel.id).catch(() => null);
        return !!live?.enabled && matchesPrivateBinding(live, event.senderId, channel.config.ownerBindingId);
      };
      let trackedChatId: string | null = null;
      const assistantName = (await deps.personalAgent.getAssistantName?.(owner).catch(() => {
        /* fail-open: fall back to default assistant name */
        return undefined;
      })) || DEFAULT_PERSONAL_AGENT_NAME;
      const interaction = createChannelInteraction({
        channel,
        event,
        adapter,
        fetchImpl: channel.platform === 'feishu' ? guardOwnerDelivery(fetchImpl, stillBound).request : fetchImpl,
        dryRun: false,
        assistantName,
        transformOutbound: (msg) =>
          rewriteOutboundChannelMessageForMergedSite(msg, deps.mergedSiteBase, deps.publicOrigin),
        onOutboundRecorded: (msg, status, error) => recordOutbound(msg, status, error, trackedChatId),
      });
      await interaction.start();

      const discard = () => {
        interaction.discard();
        return { handled: false, ignoredReason: 'channel_access_revoked', replies: [] };
      };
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
          channelId: string;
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
          channelId: channel.id, platform: channel.platform, chatId: event.chatId, threadKey: event.threadKey, threadId: event.threadId,
          messageId: event.messageId, senderId: event.senderId, senderName: event.senderName,
          chatType: event.chatType, durableCallbackHandled: false,
          contextMeta: { ...event.contextMeta, ownerBindingId: channel.config.ownerBindingId },
          awaitInitialAck: () => interaction.awaitInitialAck(1500),
        };
        if (!await stillBound()) return discard();
        const paRes = await runWithChannelInboundContext(inboundCtx, () =>
          deps.personalAgent!.handleChannelTurn(owner, {
            ...baseTurnInput,
            ...(uploadedAttachments.length > 0 ? { attachments: uploadedAttachments } : {}),
            waitForResult: false,
            signal: turnAbort.signal,
            onProgress: (ev) => interaction.reportProgress(ev.step, ev.note),
            onAsyncResult: async (asyncRes) => {
              if (!await stillBound()) { discard(); return; }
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
              if (!await stillBound()) { discard(); return; }
              await interaction.finish(outbound, { tone, superseded });
            },
          }),
        );
        if (!await stillBound()) return discard();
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
        if (!await stillBound()) return discard();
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
        if (!await stillBound()) return discard();
        return handleTurnError({
          dryRun,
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
            hiddenInstructions: buildHiddenInstructions(channel),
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

      if (!dryRun) await notifyFeishuUsage(deps, owner, event, result, adapter);
      const outbound = await formatDirectTurnResult(deps, owner, event, result, dryRun);
      const tone = result.state === 'failed' ? 'error' : result.state === 'waiting' ? 'approval' : 'done';
      await directInteraction.finish(outbound, { tone });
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
        dryRun, channel, event, isZh: isZhPrompt, error, interaction: directInteraction, logLabel: 'Direct channel turn failed',
      });
    } finally {
      unregisterDirect();
    }
  }

  return {
    handleInbound,
    handleConcurrencyLimited,
    abortChannelTurns,
  };
}
export type ChannelRouter = ReturnType<typeof createChannelRouter>;
