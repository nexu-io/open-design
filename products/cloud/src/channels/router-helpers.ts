import { assetMediaUrl } from '../../shared/asset-library.ts';
import type { ChannelSessionRecord, ChannelSimulateResult } from '../../shared/channels.ts';
import { DEFAULT_PERSONAL_AGENT_NAME } from '../../shared/personal-agent.ts';
import type { PublicBase } from '../../shared/public-base.ts';
import type { CloudTrackingHandle, V2ServerActorContext } from '../cloud-tracking.ts';
import type { SafeDownloadOptions } from './attachment-downloader.ts';
import {
  buildOpenDesignCtaLinks,
  buildOpenDesignMinimalPortals,
  buildOpenDesignStudioPortals,
  humanizeChannelLinkLabel,
  isGreetingOrCapabilityPrompt,
  OPENDESIGN_BRAND,
} from './brand.ts';
import {
  CHANNEL_HIDDEN_INSTRUCTIONS,
  CHANNEL_STATIC_COPY,
  channelMessages,
  formatChannelTemplate,
} from './i18n.ts';
import { isChinesePrompt } from './interaction.ts';
import { rewriteOutboundChannelMessageForMergedSite } from './merged-site-urls.ts';
import {
  absoluteUrl,
  buildArtifactLinkIndex,
  canonicalizeLibraryAssetUrl,
  deduplicateMotionExportArtifacts,
  disambiguateRepeatedLinkLabels,
  isImageFileArtifact,
  isInternalWorkspaceFileContentUrl,
} from './motion-export-dedup.ts';
import { buildChannelErrorOutbound } from './error-presenter.ts';
import { prepareFeishuBillingAlert, usageOriginKey } from './feishu-usage.ts';
import type { PersonalAgentChannelPort } from './personal-agent-port.ts';
import type {
  ChannelAdapter,
  ChannelArtifactSummary,
  ChannelCollaborationPort,
  ChannelCoordinatorPort,
  ChannelDeployPort,
  ChannelDeployTargetKind,
  ChannelLogger,
  ChannelOwner,
  ChannelStorePort,
  ChannelSuperAgentRunner,
  ChannelSuperAgentTurnResult,
  DecryptedChannel,
  InboundChannelEvent,
  OutboundChannelMessage,
  OutboundLinkItem,
  OutboundMediaItem,
} from './types.ts';

const MAX_MEDIA_BYTES = 15 * 1024 * 1024;
const MAX_MEDIA_COUNT = 3;

export type ChannelActorAction = 'read' | 'write' | 'invite' | 'deploy_read' | 'deploy_write';

export type ChannelRouterDeps = {
  readUsage?: (owner: ChannelOwner, requestIds: string[]) => Promise<Map<string, string>>;
  store: ChannelStorePort;
  coordinator: ChannelCoordinatorPort;
  runner: ChannelSuperAgentRunner;
  deploy?: ChannelDeployPort;
  collaboration?: ChannelCollaborationPort;
  personalAgent?: PersonalAgentChannelPort;
  authorizeActor?: (
    owner: ChannelOwner,
    event: InboundChannelEvent,
    action: ChannelActorAction,
  ) => Promise<{ allowed: boolean; role?: string; reason?: string }>;
  dnsLookup?: SafeDownloadOptions['dnsLookup'];
  publicOrigin: string;
  previewOrigin?: string;
  /** Optional merged-site public base used to rewrite outbound channel links to the merged host. */
  mergedSiteBase?: PublicBase | null;
  logger?: ChannelLogger;
  fetchImpl?: typeof fetch;
  cloudTracking?: Pick<CloudTrackingHandle, 'trackTurnFinished'>;
  resolveTrackingActor?: (owner: ChannelOwner) => Promise<V2ServerActorContext | null | undefined>;
};

export type ParsedCommand = {
  command: string;
  args: string;
};

export function parseSlashCommand(text: string): ParsedCommand | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith('/')) return null;
  const match = /^\/([a-zA-Z][a-zA-Z0-9_-]{0,31})(?:@[a-zA-Z0-9_]+)?(?:\s+([\s\S]*))?$/.exec(trimmed);
  if (!match) return null;
  return {
    command: match[1]!.toLowerCase(),
    args: (match[2] ?? '').trim(),
  };
}

export type UnpairedDmClaimCandidate =
  | { kind: 'explicit'; parsed: ParsedCommand }
  | { kind: 'bare_code'; code: string };

/**
 * Parses non-slash pairing/invite claims sent by an unpaired user in DM
 * (avoids Slack's `/` slash-command client interception).
 * Strictly intended for unpaired DM senders so normal paired chats are unaffected.
 */
export function parseUnpairedDmClaimCommand(text: string): UnpairedDmClaimCandidate | null {
  const trimmed = text.trim();
  if (!trimmed || trimmed.startsWith('/')) return null;
  const explicitMatch = /^(claim|join)\s+([A-Za-z0-9_-]{4,32})$/i.exec(trimmed);
  if (explicitMatch) {
    return {
      kind: 'explicit',
      parsed: {
        command: explicitMatch[1]!.toLowerCase(),
        args: explicitMatch[2]!.trim().toUpperCase(),
      },
    };
  }
  if (/^[A-Za-z0-9]{8}$/.test(trimmed)) {
    return { kind: 'bare_code', code: trimmed.toUpperCase() };
  }
  return null;
}

export function ownerOf(channel: DecryptedChannel): ChannelOwner {
  return { workspaceId: channel.workspaceId, ownerId: channel.ownerId };
}

export function sanitizeSessionContextMeta(meta?: Record<string, unknown>): Record<string, unknown> | null {
  if (!meta) return null;
  const clean: Record<string, unknown> = {};
  let hasContextToken = false;
  for (const [k, v] of Object.entries(meta)) {
    if (k === 'contextToken' && typeof v === 'string' && v.length > 0) {
      hasContextToken = true;
      continue;
    }
    if (/token|secret|password|key|contextAccountScope|contextPeerId/i.test(k)) continue;
    clean[k] = v;
  }
  if (hasContextToken) {
    clean.hasContextToken = true;
  }
  return Object.keys(clean).length > 0 ? clean : null;
}

export { absoluteUrl, deduplicateMotionExportArtifacts };

export function resolveProjectTargetFromArtifacts(
  artifacts: readonly ChannelArtifactSummary[],
  requestedKind?: ChannelDeployTargetKind,
  requestedProjectId?: string,
): { targetKind: ChannelDeployTargetKind; projectId: string } | null {
  if (requestedProjectId) {
    return {
      targetKind: requestedKind ?? 'game',
      projectId: requestedProjectId,
    };
  }
  const kindMap: Record<string, ChannelDeployTargetKind> = {
    'game-project': 'game',
    'design-project': 'design',
    'motion-project': 'motion',
  };
  const reversed = [...artifacts].reverse();
  for (const art of reversed) {
    const mapped = kindMap[art.kind];
    if (!mapped || !art.projectId) continue;
    if (!requestedKind || requestedKind === mapped) {
      return { targetKind: mapped, projectId: art.projectId };
    }
  }
  return null;
}

export function buildHiddenInstructions(channel: DecryptedChannel): string {
  const formatHint = channel.platform === 'feishu'
    ? CHANNEL_HIDDEN_INSTRUCTIONS.feishuHint
    : channel.platform === 'discord'
      ? CHANNEL_HIDDEN_INSTRUCTIONS.discordHint
      : CHANNEL_HIDDEN_INSTRUCTIONS.slackHint;
  return [
    formatChannelTemplate(CHANNEL_HIDDEN_INSTRUCTIONS.introTemplate, {
      slogan: OPENDESIGN_BRAND.slogan,
      ossPositioningEn: OPENDESIGN_BRAND.ossPositioningEn,
      platform: channel.platform,
    }),
    CHANNEL_HIDDEN_INSTRUCTIONS.suiteSummary,
    formatHint,
    CHANNEL_HIDDEN_INSTRUCTIONS.tail,
  ].join(' ');
}

export function formatArtifactsLinks(
  result: ChannelSuperAgentTurnResult,
  publicOrigin: string,
  previewOrigin?: string,
  isZh = false,
  mergedSiteBase?: PublicBase | null,
): OutboundLinkItem[] {
  const copy = channelMessages(isZh);
  const artifacts = deduplicateMotionExportArtifacts(result.artifacts);
  const links: OutboundLinkItem[] = [];
  const seen = new Set<string>();
  const add = (label: string, url: string | undefined) => {
    if (!url || seen.has(url) || !/^https?:\/\//i.test(url)) return;
    seen.add(url);
    links.push({ label: humanizeChannelLinkLabel(label, url, isZh), url });
  };

  for (const art of artifacts) {
    if (art.kind === 'game-project' && art.projectId) {
      add(
        art.title ? `Play ${art.title}` : CHANNEL_STATIC_COPY.fallbackGameStudioLabel,
        `${publicOrigin.replace(/\/+$/, '')}/studios/game?game=${encodeURIComponent(art.projectId)}`,
      );
    } else if (art.kind === 'design-project' && art.projectId) {
      const preview = absoluteUrl(art.url, publicOrigin, previewOrigin);
      add(
        art.title ? `Preview ${art.title}` : 'Preview Website / Design',
        preview ?? `${publicOrigin.replace(/\/+$/, '')}/design/projects/${encodeURIComponent(art.projectId)}`,
      );
    } else if (art.kind === 'motion-project' && art.projectId) {
      const sessionQuery = art.sessionId ? `?session=${encodeURIComponent(art.sessionId)}` : '';
      add(
        art.title ? `Edit ${art.title}` : CHANNEL_STATIC_COPY.fallbackMotionEditorLabel,
        `${publicOrigin.replace(/\/+$/, '')}/editor/${encodeURIComponent(art.projectId)}${sessionQuery}`,
      );
    } else if (art.kind === 'motion-export') {
      const rawUrl = canonicalizeLibraryAssetUrl(art.downloadUrl ?? art.url, publicOrigin);
      if (!isInternalWorkspaceFileContentUrl(rawUrl)) {
        add('Download Video', absoluteUrl(rawUrl, publicOrigin, previewOrigin));
      }
    } else if (art.kind === 'asset-image' || art.kind === 'asset-video' || art.kind === 'asset-audio') {
      const assetPath = art.assetId && art.versionId
        ? `${assetMediaUrl(art.assetId, art.versionId)}?download=1`
        : undefined;
      const candidateRaw = assetPath
        ?? (!isInternalWorkspaceFileContentUrl(art.downloadUrl) ? canonicalizeLibraryAssetUrl(art.downloadUrl, publicOrigin) : undefined)
        ?? (!isInternalWorkspaceFileContentUrl(art.previewUrl) ? canonicalizeLibraryAssetUrl(art.previewUrl, publicOrigin) : undefined)
        ?? (!isInternalWorkspaceFileContentUrl(art.url) ? canonicalizeLibraryAssetUrl(art.url, publicOrigin) : undefined);
      const fallbackLabel = art.kind === 'asset-video' ? 'Download Video' : art.kind === 'asset-audio' ? 'Download Audio' : 'Download Image';
      add(
        fallbackLabel,
        absoluteUrl(candidateRaw, publicOrigin, previewOrigin),
      );
    } else if (art.downloadUrl || art.url) {
      const rawUrl = canonicalizeLibraryAssetUrl(art.downloadUrl ?? art.url, publicOrigin);
      if (!isInternalWorkspaceFileContentUrl(rawUrl)) {
        add(
          art.title ? `Open ${art.title}` : 'Open Deliverable',
          absoluteUrl(rawUrl, publicOrigin, previewOrigin),
        );
      }
    }
  }

  const numberedLinks = disambiguateRepeatedLinkLabels(links);
  numberedLinks.push({
    label: humanizeChannelLinkLabel(copy.linkViewOpenDesignTasks, `${publicOrigin.replace(/\/+$/, '')}/agent/${encodeURIComponent(result.chatId)}`, isZh),
    url: `${publicOrigin.replace(/\/+$/, '')}/agent/${encodeURIComponent(result.chatId)}`,
  });
  return buildOpenDesignCtaLinks(publicOrigin, isZh, numberedLinks, {
    includeCloud: artifacts.length === 0,
    maxButtons: artifacts.length === 0 ? 3 : 4,
    mergedSiteBase,
  });
}

export async function resolveMediaForReply(
  deps: ChannelRouterDeps,
  owner: ChannelOwner,
  chatId: string,
  artifacts: readonly ChannelArtifactSummary[],
): Promise<OutboundMediaItem[]> {
  if (!deps.runner.readArtifactBytes || !chatId) return [];
  const normalizedArtifacts = deduplicateMotionExportArtifacts(artifacts);
  const media: OutboundMediaItem[] = [];
  const seen = new Set<string>();
  const deduped = normalizedArtifacts.filter((a) => {
    const key = a.assetId && a.versionId ? `${a.assetId}:${a.versionId}` : a.id;
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return (
      a.kind === 'asset-image'
      || a.kind === 'asset-video'
      || a.kind === 'asset-audio'
      || a.kind === 'motion-export'
      || ((a.kind === 'presentation-deck' || a.kind === 'file') && Boolean(a.assetId && a.versionId))
      || (a.kind === 'file' && isImageFileArtifact(a))
    );
  });
  for (const art of deduped.slice(-MAX_MEDIA_COUNT)) {
    try {
      const loaded = await deps.runner.readArtifactBytes(owner, chatId, art);
      if (!loaded || loaded.bytes.byteLength === 0 || loaded.bytes.byteLength > MAX_MEDIA_BYTES) continue;
      const kind: OutboundMediaItem['kind'] = art.kind === 'asset-video' || art.kind === 'motion-export'
        ? 'video'
        : art.kind === 'asset-audio'
          ? 'audio'
          : art.kind === 'asset-image' || /^image\/(?!svg\+xml)/i.test(loaded.mimeType)
            ? 'image'
            : 'file';
      media.push({
        kind,
        filename: loaded.filename,
        mimeType: loaded.mimeType,
        bytes: loaded.bytes,
      });
    } catch {
      // fail-open: skip unreadable artifacts without failing the text reply
    }
  }
  return media;
}

export async function emitChannelReplies(
  deps: ChannelRouterDeps,
  fetchImpl: typeof fetch,
  channel: DecryptedChannel,
  event: InboundChannelEvent,
  messages: OutboundChannelMessage[],
  dryRun: boolean,
  adapter: ChannelAdapter,
  superAgentChatId?: string,
  onDelivered?: (messageId: string) => Promise<void>,
): Promise<ChannelSimulateResult['replies']> {
  const { store, logger } = deps;
  const out: ChannelSimulateResult['replies'] = [];
  for (const rawMsg of messages) {
    const msg = rewriteOutboundChannelMessageForMergedSite(rawMsg, deps.mergedSiteBase, deps.publicOrigin);
    out.push({
      ...(msg.title ? { title: msg.title } : {}),
      text: msg.text,
      ...(msg.links && msg.links.length > 0 ? { links: msg.links } : {}),
      ...(msg.media && msg.media.length > 0 ? { mediaCount: msg.media.length } : {}),
      ...(msg.actions && msg.actions.length > 0 ? { actions: msg.actions } : {}),
    });
    if (!dryRun) {
      try {
        const sendRes = await adapter.sendMessage(channel, msg, fetchImpl);
        if (sendRes.messageId) await onDelivered?.(sendRes.messageId).catch(() => {
          logger?.warn('Could not record outbound card reference', { channelId: channel.id });
        });
        await store.recordMessage({
          channelId: channel.id,
          direction: 'outbound',
          externalChatId: event.chatId,
          externalSenderId: event.senderId,
          superAgentChatId: superAgentChatId ?? null,
          summary: msg.text.slice(0, 400),
          status: sendRes?.deliveryStage === 'provider_accepted' ? 'accepted' : 'sent',
        });
      } catch (error) {
        const errMsg = error instanceof Error ? error.message : 'Failed to deliver reply';
        logger?.warn('Channel outbound delivery failed', { channelId: channel.id, platform: channel.platform, error: errMsg });
        await store.recordMessage({
          channelId: channel.id,
          direction: 'outbound',
          externalChatId: event.chatId,
          externalSenderId: event.senderId,
          superAgentChatId: superAgentChatId ?? null,
          summary: msg.text.slice(0, 400),
          status: 'failed',
          error: errMsg,
        });
      }
    }
  }
  return out;
}

export async function formatDirectTurnResult(
  deps: ChannelRouterDeps,
  owner: ChannelOwner,
  event: InboundChannelEvent,
  result: ChannelSuperAgentTurnResult,
  dryRun: boolean,
): Promise<OutboundChannelMessage> {
  const { publicOrigin, previewOrigin, mergedSiteBase } = deps;
  const baseMeta = event.contextMeta;
  const isZh = isChinesePrompt(event.text) || isChinesePrompt(result.assistantText);
  const copy = channelMessages(isZh);
  const taskLinkUrl = `${publicOrigin.replace(/\/+$/, '')}/agent/${encodeURIComponent(result.chatId)}`;
  const finalize = (msg: OutboundChannelMessage): OutboundChannelMessage =>
    rewriteOutboundChannelMessageForMergedSite(msg, mergedSiteBase, publicOrigin);

  if (result.state === 'waiting' && result.approvals.length > 0) {
    const approval = result.approvals[0]!;
    if (!dryRun && event.platform === 'feishu' && event.chatType === 'group') {
      // Bind this approval to the original speaker, never to the later button operator.
      await deps.coordinator.saveRequest?.(usageOriginKey(event, result.chatId, approval.id), {
        channelId: event.channelId, platform: event.platform, eventId: event.eventId, chatId: event.chatId,
        threadKey: event.threadKey, chatType: 'group', isMentioned: false, senderId: event.senderId, text: '',
      }, 86400).catch(() => false);
    }
    const creditLine = approval.estimatedCredits !== undefined
      ? formatChannelTemplate(copy.turnApprovalCredit, { credits: approval.estimatedCredits })
      : '';
    const bodyTemplate = approval.target ? copy.turnApprovalBodyWithTarget : copy.turnApprovalBodyNoTarget;
    return finalize({
      chatId: event.chatId,
      threadId: event.threadId,
      replyToMessageId: event.messageId,
      title: copy.turnApprovalTitle,
      subtitle: approval.target ? approval.target : undefined,
      statusLabel: copy.statusConfirm,
      cardTone: 'approval',
      text: formatChannelTemplate(bodyTemplate, {
        title: approval.title,
        target: approval.target ?? '',
        creditLine,
      }),
      footer: copy.turnApprovalFooter,
      actions: [
        { id: approval.id, label: copy.btnConfirm, kind: 'approve', sessionId: result.chatId },
        { id: approval.id, label: copy.btnCancel, kind: 'reject', sessionId: result.chatId },
      ],
      links: [{ label: copy.linkViewTask, url: taskLinkUrl }],
      contextMeta: baseMeta,
    });
  }

  if (result.state === 'waiting') {
    return finalize({
      chatId: event.chatId,
      threadId: event.threadId,
      replyToMessageId: event.messageId,
      title: copy.turnWaitingTitle,
      statusLabel: copy.statusConfirm,
      cardTone: 'approval',
      text: result.assistantText.trim() || copy.turnWaitingText,
      footer: copy.turnWaitingFooter,
      links: [{ label: copy.linkViewTask, url: taskLinkUrl }],
      contextMeta: baseMeta,
    });
  }

  if (result.state === 'running') {
    return finalize({
      chatId: event.chatId,
      threadId: event.threadId,
      replyToMessageId: event.messageId,
      title: copy.turnRunningTitle,
      statusLabel: copy.statusWorking,
      cardTone: 'working',
      text: result.assistantText.trim() || copy.turnRunningText,
      footer: copy.turnRunningFooter,
      links: [{ label: copy.linkViewTask, url: taskLinkUrl }],
      contextMeta: baseMeta,
    });
  }

  if (result.state === 'failed') {
    if (event.platform === 'feishu' && event.chatType === 'group') {
      const failure = buildChannelErrorOutbound({
        platform: event.platform, chatType: event.chatType, chatId: event.chatId,
        threadId: event.threadId, replyToMessageId: event.messageId, isZh,
        error: result.error, contextMeta: baseMeta,
        code: /^BILLING_(INSUFFICIENT_CREDITS|DAILY_LIMIT_EXCEEDED)$/.test(result.error ?? '') ? result.error : undefined,
      });
      if (failure.contextMeta?.billingAlert) {
        if (!dryRun) await prepareFeishuBillingAlert(deps, owner, event, failure);
        return finalize(failure);
      }
      return finalize({
        chatId: event.chatId, threadId: event.threadId, replyToMessageId: event.messageId,
        title: copy.turnFailedTitle, forceCard: true, cardTone: 'error',
        text: isZh ? '请稍后再试。如果仍未完成，请联系 Odi 拥有者。' : 'Please retry later. If this persists, contact the Odi owner.',
        contextMeta: baseMeta,
      });
    }
    return finalize({
      chatId: event.chatId,
      threadId: event.threadId,
      replyToMessageId: event.messageId,
      title: copy.turnFailedTitle,
      statusLabel: copy.statusAttention,
      cardTone: 'error',
      text: result.error || copy.turnFailedDefaultText,
      footer: copy.turnFailedFooter,
      links: [{ label: copy.linkViewTask, url: taskLinkUrl }],
      contextMeta: baseMeta,
    });
  }

  if (result.state === 'cancelled') {
    return finalize({
      chatId: event.chatId,
      threadId: event.threadId,
      replyToMessageId: event.messageId,
      title: copy.turnCancelledTitle,
      statusLabel: copy.statusStopped,
      cardTone: 'info',
      text: copy.turnCancelledText,
      links: [{ label: copy.linkViewTask, url: taskLinkUrl }],
      contextMeta: baseMeta,
    });
  }

  const dedupedArtifacts = deduplicateMotionExportArtifacts(result.artifacts);
  const links = formatArtifactsLinks({ ...result, artifacts: dedupedArtifacts }, publicOrigin, previewOrigin, isZh, mergedSiteBase);
  const media = dryRun ? [] : await resolveMediaForReply(deps, owner, result.chatId, dedupedArtifacts);
  const text = result.assistantText.trim() || copy.turnDoneDefaultText;
  const hasArtifacts = dedupedArtifacts.length > 0;
  const hasDeployableProject = dedupedArtifacts.some(
    (a) => (a.kind === 'game-project' || a.kind === 'design-project' || a.kind === 'motion-project') && Boolean(a.projectId),
  );
  const groupWork = event.platform === 'feishu' && event.chatType === 'group';
  const countTemplate = dedupedArtifacts.length === 1 ? copy.outputsReadyOne : copy.outputsReadyMany;
  return finalize({
    chatId: event.chatId,
    threadId: event.threadId,
    replyToMessageId: event.messageId,
    title: hasArtifacts ? copy.turnReadyTitle : OPENDESIGN_BRAND.name,
    statusLabel: hasArtifacts ? copy.statusReady : copy.statusOpenSource,
    cardTone: hasArtifacts ? 'done' : 'info',
    subtitle: hasArtifacts
      ? formatChannelTemplate(countTemplate, { count: dedupedArtifacts.length })
      : `${OPENDESIGN_BRAND.slogan} · ${copy.brandTagline}`,
    ...(hasDeployableProject && !groupWork ? { footer: copy.deployHintFooter } : {}),
    text,
    links: groupWork ? links.filter((link) => !/\/agent(?:[/?#]|$)/.test(link.url)) : links,
    brandPortals: buildOpenDesignStudioPortals(publicOrigin, isZh, mergedSiteBase),
    ...(media.length > 0 ? { media } : {}),
    ...(hasDeployableProject ? { actions: [{
      id: result.chatId, sessionId: result.chatId,
      label: groupWork ? (isZh ? '申请发布' : 'Request publication') : copy.btnPublishLive,
      kind: groupWork ? 'request_publish' : 'deploy',
    }] } : {}),
    contextMeta: hasArtifacts && event.platform === 'feishu' && event.chatType === 'group'
      ? { ...baseMeta, workAuthor: event.senderId, feishuAuthor: event.senderId, locale: copy.localeCode }
      : baseMeta,
  });
}

export async function buildPersonalAgentOutboundMessage(params: {
  deps: ChannelRouterDeps;
  owner: ChannelOwner;
  channel: DecryptedChannel;
  event: InboundChannelEvent;
  cmd?: string;
  dryRun: boolean;
  paRes: {
    title?: string;
    text: string;
    links: Array<{ label: string; url: string }>;
    artifacts?: ReadonlyArray<ChannelArtifactSummary>;
    actions: Array<{ id: string; chatId: string; targetId?: string; label: string; kind: string }>;
    activeWorkerChatId?: string | null;
    workerResult?: ChannelSuperAgentTurnResult;
  };
  assistantName?: string;
}): Promise<OutboundChannelMessage> {
  const {
    deps,
    owner,
    channel,
    event,
    cmd,
    dryRun,
    paRes,
    assistantName = DEFAULT_PERSONAL_AGENT_NAME,
  } = params;
  const { publicOrigin, previewOrigin } = deps;
  const originBase = publicOrigin.replace(/\/+$/, '');
  const previewBase = (previewOrigin || publicOrigin).replace(/\/+$/, '');
  const resolvedText = originBase
    ? paRes.text.replace(
        /(^|[\s("'`[])(\/(?:(?:motion-api|cloud-api|api)\/[^\s)"'`\]]+|(?:design-preview|share)\/[^\s)"'`\]]+))/g,
        (_, prefix: string, rel: string) => {
          const normalizedRel = canonicalizeLibraryAssetUrl(rel, publicOrigin) ?? rel;
          const base = normalizedRel.startsWith('/design-preview/') || normalizedRel.startsWith('/share/') ? previewBase : originBase;
          return `${prefix}${base}${normalizedRel}`;
        },
      )
    : paRes.text;
  const isZh = isChinesePrompt(event.text) || isChinesePrompt(resolvedText);
  const copy = channelMessages(isZh);
  const workerState = paRes.workerResult?.state;
  const isWorkerRunning = workerState === 'running';
  const isWorkerWaiting = workerState === 'waiting';
  const isWorkerFailed = workerState === 'failed';
  const isWorkerCancelled = workerState === 'cancelled';
  const taskContext = isWorkerRunning || isWorkerWaiting || isWorkerFailed || isWorkerCancelled;
  const mergedArtifactsRaw: ChannelArtifactSummary[] = [
    ...(paRes.artifacts ?? []),
    ...(paRes.workerResult?.artifacts ?? []),
  ];
  const mergedArtifacts = deduplicateMotionExportArtifacts(mergedArtifactsRaw);
  const { artifactKindByUrl, supersededExportUrls } = buildArtifactLinkIndex(
    mergedArtifactsRaw,
    mergedArtifacts,
    publicOrigin,
    previewOrigin,
  );
  const seenBaseUrls = new Set<string>();
  const rawBaseLinks: OutboundLinkItem[] = [];
  for (const l of paRes.links) {
    const normalizedLink = canonicalizeLibraryAssetUrl(l.url, publicOrigin) ?? l.url;
    const url = absoluteUrl(normalizedLink, publicOrigin, previewOrigin) ?? normalizedLink;
    if (!/^https?:\/\//i.test(url) || isInternalWorkspaceFileContentUrl(url) || seenBaseUrls.has(url) || supersededExportUrls.has(url)) continue;
    seenBaseUrls.add(url);
    const artKind = artifactKindByUrl.get(url);
    const modalityLabel = artKind === 'asset-image'
      ? 'Download Image'
      : artKind === 'asset-video' || artKind === 'motion-export'
        ? 'Download Video'
        : artKind === 'asset-audio'
          ? 'Download Audio'
          : l.label;
    rawBaseLinks.push({
      label: humanizeChannelLinkLabel(modalityLabel, url, isZh, { taskContext }),
      url,
    });
    if (rawBaseLinks.length >= 4) break;
  }
  const baseLinks = disambiguateRepeatedLinkLabels(rawBaseLinks);
  const actions = paRes.actions
    .filter((a): a is typeof a & { kind: 'approve' | 'reject' | 'deploy' } =>
      a.kind === 'approve' || a.kind === 'reject' || a.kind === 'deploy')
    .map((a) => ({
      id: a.targetId || a.chatId,
      ...(a.chatId ? { sessionId: a.chatId } : {}),
      label: a.label,
      kind: a.kind,
    }))
    .slice(0, 3);
  const targetChatId = paRes.workerResult?.chatId ?? paRes.activeWorkerChatId ?? '';
  const media = !dryRun && !isWorkerRunning && !isWorkerCancelled && mergedArtifacts.length > 0 && targetChatId
    ? await resolveMediaForReply(deps, owner, targetChatId, mergedArtifacts)
    : [];
  const isIntroOrHelp = isGreetingOrCapabilityPrompt(event.text) || cmd === 'help';
  const isIntroOrDeliverable = isIntroOrHelp || mergedArtifacts.length > 0 || baseLinks.length > 0;
  const isRichCardPlatform = channel.platform === 'feishu'
    || channel.platform === 'discord'
    || channel.platform === 'slack';
  const shouldBrandCard = isRichCardPlatform || isIntroOrDeliverable || Boolean(paRes.title) || taskContext;
  const odiUrl = /^https?:\/\/[^/\s]+/i.test(originBase) ? `${originBase}/odi` : undefined;
  const ensureOdiLink = (items: OutboundLinkItem[], maxCount = 4): OutboundLinkItem[] => {
    if (!odiUrl || items.some((l) => /\/odi(?:[/?#]|$)/i.test(l.url))) return items;
    const odiLink: OutboundLinkItem = { label: copy.linkOpenOdi, url: odiUrl };
    if (items.length < maxCount) return [...items, odiLink];
    return [...items.slice(0, maxCount - 1), odiLink];
  };
  const primaryWithOdi = odiUrl && !baseLinks.some((l) => /\/odi(?:[/?#]|$)/i.test(l.url))
    ? [...baseLinks, { label: copy.linkOpenOdi, url: odiUrl }]
    : baseLinks;
  const links = taskContext
    ? ensureOdiLink(baseLinks.slice(0, 2), 3)
    : (isRichCardPlatform && (isIntroOrHelp || baseLinks.length === 0)) || isIntroOrHelp
      ? ensureOdiLink(
          buildOpenDesignCtaLinks(publicOrigin, isZh, primaryWithOdi, {
            includeCloud: true,
            maxButtons: 4,
            mergedSiteBase: deps.mergedSiteBase,
          }),
          4,
        )
      : ensureOdiLink(baseLinks, 4);
  const rawTitle = paRes.title?.trim();
  const brandedTitle = rawTitle
    ? (rawTitle.toLowerCase().includes('opendesign') ? rawTitle : `${OPENDESIGN_BRAND.name} · ${rawTitle}`)
    : (shouldBrandCard ? `${OPENDESIGN_BRAND.name} · ${assistantName}` : undefined);
  const subtitle = isIntroOrHelp
    ? `${OPENDESIGN_BRAND.slogan} · ${copy.brandTagline}`
    : undefined;
  const portals = taskContext
    ? undefined
    : isIntroOrHelp || mergedArtifacts.length > 0
      ? buildOpenDesignStudioPortals(publicOrigin, isZh, deps.mergedSiteBase)
      : isRichCardPlatform
        ? buildOpenDesignMinimalPortals(isZh, deps.mergedSiteBase)
        : undefined;
  const statusLabel = isWorkerFailed
    ? copy.statusAttention
    : isWorkerWaiting
      ? copy.statusConfirm
      : isWorkerRunning
        ? copy.statusWorking
        : isWorkerCancelled
          ? copy.statusStopped
          : mergedArtifacts.length > 0
            ? copy.statusReady
            : copy.statusOpenSource;
  const cardTone: OutboundChannelMessage['cardTone'] = isWorkerFailed || isWorkerCancelled
    ? 'error'
    : isWorkerWaiting
      ? 'approval'
      : isWorkerRunning
        ? 'working'
        : mergedArtifacts.length > 0
          ? 'done'
          : 'info';
  return rewriteOutboundChannelMessageForMergedSite({
    chatId: event.chatId,
    threadId: event.threadId,
    replyToMessageId: event.messageId,
    ...(brandedTitle ? { title: brandedTitle } : {}),
    ...(subtitle ? { subtitle } : {}),
    ...(shouldBrandCard ? { cardTone, statusLabel } : {}),
    text: resolvedText,
    links,
    ...(portals ? { brandPortals: portals } : {}),
    ...(media.length > 0 ? { media } : {}),
    ...(actions.length > 0 ? { actions } : {}),
    contextMeta: event.contextMeta,
  }, deps.mergedSiteBase, publicOrigin);
}

const GROUP_LATEST_SESSION_SUFFIX = ':__latest__';

export function getGroupLatestAliasKey(chatId: string): string {
  return `${chatId}${GROUP_LATEST_SESSION_SUFFIX}`;
}

export function resolveFallbackThreadKey(event: InboundChannelEvent): string | undefined {
  const raw = typeof event.contextMeta?.fallbackThreadKey === 'string'
    ? event.contextMeta.fallbackThreadKey.trim()
    : '';
  return raw && raw.startsWith(`${event.chatId}:`) ? raw : undefined;
}

export async function resolveExistingChannelSession(
  store: ChannelStorePort,
  channelId: string,
  event: InboundChannelEvent,
  cmd: string | undefined,
): Promise<{
  session: ChannelSessionRecord | null;
  fallbackThreadKey?: string;
  resolvedViaChatAlias: boolean;
}> {
  const fallbackThreadKey = resolveFallbackThreadKey(event);
  const direct = await store.getSession(channelId, event.threadKey);
  if (direct) return { session: direct, fallbackThreadKey, resolvedViaChatAlias: false };

  if (fallbackThreadKey && fallbackThreadKey !== event.threadKey) {
    const fromFallback = await store.getSession(channelId, fallbackThreadKey);
    if (fromFallback) return { session: fromFallback, fallbackThreadKey, resolvedViaChatAlias: false };
  }

  // Regular-group top-level commands (no thread_id/root_id) are keyed per message_id for root
  // isolation, so let explicit slash commands resolve the chat's latest active session pointer.
  if (cmd && event.chatType === 'group' && !fallbackThreadKey && event.threadKey !== event.chatId) {
    const alias = await store.getSession(channelId, getGroupLatestAliasKey(event.chatId));
    if (alias) return { session: alias, fallbackThreadKey, resolvedViaChatAlias: true };
  }

  return { session: null, fallbackThreadKey, resolvedViaChatAlias: false };
}

export async function upsertSessionWithGroupAlias(
  store: ChannelStorePort,
  input: Parameters<ChannelStorePort['upsertSession']>[0],
  event: InboundChannelEvent,
  fallbackThreadKey?: string,
): Promise<void> {
  await store.upsertSession(input);
  if (event.chatType !== 'group' || event.threadKey === event.chatId) return;
  const aliasMeta: Record<string, unknown> = {
    ...input.contextMeta,
    latestThreadKey: event.threadKey,
    ...(fallbackThreadKey && fallbackThreadKey !== event.threadKey
      ? { latestFallbackThreadKey: fallbackThreadKey }
      : {}),
  };
  await store.upsertSession({
    ...input,
    externalThreadKey: getGroupLatestAliasKey(event.chatId),
    contextMeta: aliasMeta,
  });
}

export async function resetChannelSessionKeys(
  store: ChannelStorePort,
  channelId: string,
  event: InboundChannelEvent,
  fallbackThreadKey: string | undefined,
  existingSession: ChannelSessionRecord | null,
  resolvedViaChatAlias: boolean,
): Promise<void> {
  const keys = new Set<string>([event.threadKey]);
  const addScopedKey = (candidate: unknown) => {
    if (typeof candidate === 'string' && candidate.startsWith(`${event.chatId}:`)) {
      keys.add(candidate);
    }
  };
  if (fallbackThreadKey) keys.add(fallbackThreadKey);

  if (event.chatType === 'group' && event.threadKey !== event.chatId) {
    const aliasKey = getGroupLatestAliasKey(event.chatId);
    if (resolvedViaChatAlias) {
      keys.add(aliasKey);
      addScopedKey(existingSession?.contextMeta?.latestThreadKey);
      addScopedKey(existingSession?.contextMeta?.latestFallbackThreadKey);
    } else {
      const aliasSession = await store.getSession(channelId, aliasKey);
      const aliasThread = aliasSession?.contextMeta?.latestThreadKey;
      const aliasFallback = aliasSession?.contextMeta?.latestFallbackThreadKey;
      const matchesResetTarget = Boolean(
        aliasSession && (
          aliasThread === event.threadKey
          || (fallbackThreadKey && (aliasThread === fallbackThreadKey || aliasFallback === fallbackThreadKey))
          || (existingSession && aliasSession.superAgentChatId === existingSession.superAgentChatId)
        ),
      );
      if (matchesResetTarget) keys.add(aliasKey);
    }
  }

  for (const key of keys) {
    await store.deleteSession(channelId, key);
  }
}
