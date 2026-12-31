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
  isInternalWorkspaceFileContentUrl,
} from './motion-export-dedup.ts';
import type { PersonalAgentChannelPort } from './personal-agent-port.ts';
import {
  buildMediaDeliveryNoticeText,
  evaluateVideoDeliverableGate,
  explicitlyRequestsAudioDeliverable,
  extractExportJobIdFromArtifact,
  inferOutboundMediaKind,
  isAudioArtifact,
  isUsableVideoArtifact,
  isVideoTaskContext,
  MAX_CHANNEL_MEDIA_BYTES,
  mergeChannelArtifacts,
  resolveVideoDownloadUrl,
  scopeArtifactsToCurrentTurn,
  selectReplyMediaArtifacts,
  type ChannelMediaDeliveryNotice,
} from './video-delivery.ts';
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

const MAX_MEDIA_BYTES = MAX_CHANNEL_MEDIA_BYTES;

export type ChannelActorAction = 'read' | 'write' | 'invite' | 'deploy_read' | 'deploy_write';

export type ChannelRouterDeps = {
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

export type FormatArtifactsLinksOptions = {
  promptText?: string;
  isVideoContext?: boolean;
  mergedSiteBase?: PublicBase | null;
};

function isPublicBaseValue(value: unknown): value is PublicBase {
  return Boolean(
    value
    && typeof value === 'object'
    && 'origin' in value
    && 'pagePrefix' in value
    && typeof (value as PublicBase).origin === 'string'
    && typeof (value as PublicBase).pagePrefix === 'string',
  );
}

export function formatArtifactsLinks(
  result: ChannelSuperAgentTurnResult,
  publicOrigin: string,
  previewOrigin?: string,
  isZh = false,
  optsOrMergedSiteBase?: FormatArtifactsLinksOptions | PublicBase | null,
): OutboundLinkItem[] {
  const opts: FormatArtifactsLinksOptions | undefined = isPublicBaseValue(optsOrMergedSiteBase)
    ? { mergedSiteBase: optsOrMergedSiteBase }
    : optsOrMergedSiteBase ?? undefined;
  const mergedSiteBase = opts?.mergedSiteBase;
  const copy = channelMessages(isZh);
  const artifacts = deduplicateMotionExportArtifacts(result.artifacts);
  const promptText = opts?.promptText ?? '';
  const videoContext = opts?.isVideoContext ?? isVideoTaskContext(
    promptText,
    artifacts,
    result.turnMotionExportJobIds,
    result.turnExports,
  );
  const keepAudioLinks = !videoContext || explicitlyRequestsAudioDeliverable(promptText);
  // Put final videos first, then projects/other deliverables, so video playback/download links
  // are never evicted by intermediate images or audio assets under button caps.
  const orderedArtifacts = videoContext
    ? [
        ...artifacts.filter(isUsableVideoArtifact),
        ...artifacts.filter((art) => !isUsableVideoArtifact(art) && (keepAudioLinks || !isAudioArtifact(art))),
      ]
    : artifacts;

  const links: OutboundLinkItem[] = [];
  const seen = new Set<string>();
  const add = (label: string, url: string | undefined) => {
    if (!url || seen.has(url) || !/^https?:\/\//i.test(url)) return;
    seen.add(url);
    links.push({ label: humanizeChannelLinkLabel(label, url, isZh), url });
  };

  for (const art of orderedArtifacts) {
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
      if (art.exportAvailable === false) continue;
      const exportJobId = extractExportJobIdFromArtifact(art, publicOrigin);
      const rawUrl = canonicalizeLibraryAssetUrl(
        art.downloadUrl
          ?? art.url
          ?? (exportJobId ? `/motion-api/exports/${encodeURIComponent(exportJobId)}/download` : undefined),
        publicOrigin,
      );
      if (!isInternalWorkspaceFileContentUrl(rawUrl)) {
        add('Download Video', absoluteUrl(rawUrl, publicOrigin, previewOrigin));
      }
    } else if (art.kind === 'asset-image' || art.kind === 'asset-video' || art.kind === 'asset-audio') {
      if (art.kind === 'asset-audio' && !keepAudioLinks) continue;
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

  const maxButtons = orderedArtifacts.length === 0 ? 3 : 4;
  const numberedLinks = disambiguateRepeatedLinkLabels(links);
  const taskUrl = `${publicOrigin.replace(/\/+$/, '')}/agent/${encodeURIComponent(result.chatId)}`;
  const taskLink: OutboundLinkItem = {
    label: humanizeChannelLinkLabel(copy.linkViewOpenDesignTasks, taskUrl, isZh),
    url: taskUrl,
  };
  // Reserve a slot for the task link when deliverables exceed the button cap so `/agent/:chatId`
  // is never evicted alongside the top video/project links.
  const primaryForCta = numberedLinks.length >= maxButtons
    ? [...numberedLinks.slice(0, maxButtons - 1), taskLink]
    : [...numberedLinks, taskLink];
  return buildOpenDesignCtaLinks(publicOrigin, isZh, primaryForCta, {
    includeCloud: orderedArtifacts.length === 0,
    maxButtons,
    mergedSiteBase,
  });
}

export async function resolveMediaDeliveryForReply(
  deps: ChannelRouterDeps,
  owner: ChannelOwner,
  chatId: string,
  artifacts: readonly ChannelArtifactSummary[],
  opts?: { promptText?: string; isVideoContext?: boolean },
): Promise<{ media: OutboundMediaItem[]; notices: ChannelMediaDeliveryNotice[] }> {
  if (!deps.runner.readArtifactBytes || !chatId) return { media: [], notices: [] };
  const selected = selectReplyMediaArtifacts(artifacts, opts);
  const media: OutboundMediaItem[] = [];
  const notices: ChannelMediaDeliveryNotice[] = [];
  for (const art of selected) {
    const inferredKind: OutboundMediaItem['kind'] = inferOutboundMediaKind(art);
    try {
      const loaded = await deps.runner.readArtifactBytes(owner, chatId, art);
      if (!loaded) continue;
      if (loaded.skippedReason === 'oversize') {
        notices.push({
          reason: 'oversize',
          kind: inferredKind,
          filename: loaded.filename || art.title || 'video.mp4',
          ...(loaded.sizeBytes !== undefined ? { sizeBytes: loaded.sizeBytes } : {}),
          maxBytes: loaded.maxBytes ?? MAX_MEDIA_BYTES,
        });
        continue;
      }
      if (!loaded.bytes || loaded.bytes.byteLength === 0) continue;
      if (loaded.bytes.byteLength > MAX_MEDIA_BYTES) {
        notices.push({
          reason: 'oversize',
          kind: inferredKind,
          filename: loaded.filename || art.title || 'video.mp4',
          sizeBytes: loaded.bytes.byteLength,
          maxBytes: MAX_MEDIA_BYTES,
        });
        continue;
      }
      const kind: OutboundMediaItem['kind'] = inferOutboundMediaKind(art, loaded.mimeType);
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
  return { media, notices };
}

export async function resolveMediaForReply(
  deps: ChannelRouterDeps,
  owner: ChannelOwner,
  chatId: string,
  artifacts: readonly ChannelArtifactSummary[],
  opts?: { promptText?: string; isVideoContext?: boolean },
): Promise<OutboundMediaItem[]> {
  const { media } = await resolveMediaDeliveryForReply(deps, owner, chatId, artifacts, opts);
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
  const turnScopedArtifacts = scopeArtifactsToCurrentTurn(result, dedupedArtifacts);
  const videoGate = evaluateVideoDeliverableGate({
    promptText: event.text,
    result,
    artifacts: dedupedArtifacts,
  });
  const videoContext = videoGate.status !== 'not_video';
  const links = formatArtifactsLinks(
    { ...result, artifacts: turnScopedArtifacts },
    publicOrigin,
    previewOrigin,
    isZh,
    { promptText: event.text, isVideoContext: videoContext, mergedSiteBase },
  );

  if (videoGate.status === 'export_running') {
    return finalize({
      chatId: event.chatId,
      threadId: event.threadId,
      replyToMessageId: event.messageId,
      title: copy.turnVideoRenderingTitle,
      statusLabel: copy.statusRendering,
      cardTone: 'working',
      text: result.assistantText.trim()
        ? `${result.assistantText.trim()}\n\n${copy.turnVideoRenderingText}`
        : copy.turnVideoRenderingText,
      footer: copy.turnVideoRenderingFooter,
      links,
      contextMeta: baseMeta,
    });
  }

  if (videoGate.status === 'export_failed') {
    const baseFailText = videoGate.errorMessage
      ? `${copy.turnVideoExportFailedText}\n\n${videoGate.errorMessage}`
      : copy.turnVideoExportFailedText;
    return finalize({
      chatId: event.chatId,
      threadId: event.threadId,
      replyToMessageId: event.messageId,
      title: copy.turnVideoExportFailedTitle,
      statusLabel: copy.statusAttention,
      cardTone: 'error',
      text: baseFailText,
      footer: copy.turnVideoExportFailedFooter,
      links,
      contextMeta: baseMeta,
    });
  }

  if (videoGate.status === 'missing_video') {
    const rawAssistant = result.assistantText.trim();
    const bodyText = rawAssistant
      ? `${rawAssistant}\n\n${copy.turnVideoNotExportedText}`
      : copy.turnVideoNotExportedText;
    return finalize({
      chatId: event.chatId,
      threadId: event.threadId,
      replyToMessageId: event.messageId,
      title: copy.turnVideoNotExportedTitle,
      statusLabel: copy.statusPendingExport,
      cardTone: 'info',
      text: bodyText,
      footer: copy.turnVideoNotExportedFooter,
      links,
      contextMeta: baseMeta,
    });
  }

  const mediaDelivery = dryRun
    ? { media: [], notices: [] }
    : await resolveMediaDeliveryForReply(deps, owner, result.chatId, turnScopedArtifacts, {
        promptText: event.text,
        isVideoContext: videoContext,
      });
  const noticeText = buildMediaDeliveryNoticeText(mediaDelivery.notices, isZh);
  const baseText = result.assistantText.trim() || copy.turnDoneDefaultText;
  const text = noticeText ? `${baseText}\n\n${noticeText}` : baseText;
  const hasArtifacts = turnScopedArtifacts.length > 0;
  const hasDeployableProject = turnScopedArtifacts.some(
    (a) => (a.kind === 'game-project' || a.kind === 'design-project' || a.kind === 'motion-project') && Boolean(a.projectId),
  );
  const countTemplate = turnScopedArtifacts.length === 1 ? copy.outputsReadyOne : copy.outputsReadyMany;
  return finalize({
    chatId: event.chatId,
    threadId: event.threadId,
    replyToMessageId: event.messageId,
    title: hasArtifacts ? copy.turnReadyTitle : OPENDESIGN_BRAND.name,
    statusLabel: hasArtifacts ? copy.statusReady : copy.statusOpenSource,
    cardTone: hasArtifacts ? 'done' : 'info',
    subtitle: hasArtifacts
      ? formatChannelTemplate(countTemplate, { count: turnScopedArtifacts.length })
      : `${OPENDESIGN_BRAND.slogan} · ${copy.brandTagline}`,
    ...(hasDeployableProject ? { footer: copy.deployHintFooter } : {}),
    text,
    links,
    brandPortals: buildOpenDesignStudioPortals(publicOrigin, isZh, mergedSiteBase),
    ...(mediaDelivery.media.length > 0 ? { media: mediaDelivery.media } : {}),
    ...(hasDeployableProject ? { actions: [{ id: result.chatId, sessionId: result.chatId, label: copy.btnPublishLive, kind: 'deploy' }] } : {}),
    contextMeta: baseMeta,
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
  const mergedArtifactsRaw: ChannelArtifactSummary[] = mergeChannelArtifacts(
    paRes.workerResult?.artifacts,
    paRes.artifacts,
  );
  const mergedArtifacts = deduplicateMotionExportArtifacts(mergedArtifactsRaw);
  const paTurnScopedArtifacts = paRes.workerResult
    ? scopeArtifactsToCurrentTurn(paRes.workerResult, mergedArtifacts)
    : mergedArtifacts;
  const paVideoGate = !taskContext && (paRes.workerResult || mergedArtifacts.length > 0)
    ? evaluateVideoDeliverableGate({
        promptText: event.text,
        result: paRes.workerResult,
        artifacts: mergedArtifacts,
      })
    : { status: 'not_video' as const };
  const isVideoContext = paVideoGate.status !== 'not_video';
  const keepAudioLinks = !isVideoContext || explicitlyRequestsAudioDeliverable(event.text);
  const { artifactKindByUrl, supersededExportUrls } = buildArtifactLinkIndex(
    mergedArtifactsRaw,
    paTurnScopedArtifacts,
    publicOrigin,
    previewOrigin,
  );
  const collectDerivedArtifactUrls = (art: ChannelArtifactSummary): string[] => {
    const derived: string[] = [];
    if (originBase && art.projectId) {
      const encoded = encodeURIComponent(art.projectId);
      if (art.kind === 'motion-project') {
        derived.push(`${originBase}/editor/${encoded}`);
        if (art.sessionId) derived.push(`${originBase}/editor/${encoded}?session=${encodeURIComponent(art.sessionId)}`);
      } else if (art.kind === 'game-project') {
        derived.push(`${originBase}/studios/game?game=${encoded}`);
      } else if (art.kind === 'design-project') {
        derived.push(`${originBase}/design/projects/${encoded}`);
      }
    }
    if (art.kind === 'motion-export' && originBase) {
      const exportJobId = extractExportJobIdFromArtifact(art, publicOrigin);
      if (exportJobId) {
        const encJob = encodeURIComponent(exportJobId);
        derived.push(`${originBase}/motion-api/exports/${encJob}/download`);
        derived.push(`${originBase}/motion-api/exports/${encJob}/view`);
      }
    }
    const vidUrl = resolveVideoDownloadUrl(art, publicOrigin);
    if (vidUrl) derived.push(vidUrl);
    return derived;
  };
  const currentTurnArtifactSet = new Set(paTurnScopedArtifacts);
  const currentTurnDerivedUrls = new Set<string>();
  for (const art of paTurnScopedArtifacts) {
    for (const u of collectDerivedArtifactUrls(art)) currentTurnDerivedUrls.add(u);
  }
  const staleTurnArtifactUrls = new Set<string>(supersededExportUrls);
  for (const art of mergedArtifactsRaw) {
    if (currentTurnArtifactSet.has(art)) continue;
    for (const u of collectDerivedArtifactUrls(art)) {
      if (!artifactKindByUrl.has(u) && !currentTurnDerivedUrls.has(u)) {
        staleTurnArtifactUrls.add(u);
      }
    }
  }
  const isAgentTaskLink = (url: string) => /\/agent\/[^/?#]+/i.test(url);
  const seenBaseUrls = new Set<string>();
  const collectedLinks: OutboundLinkItem[] = [];
  // Ensure usable video deliverables appear first in link buttons so oversize/upload-failed
  // videos always keep an auth-checked playback/download link.
  if (paVideoGate.status === 'ready') {
    for (const vidArt of paVideoGate.videoArtifacts) {
      const vidUrl = resolveVideoDownloadUrl(vidArt, publicOrigin);
      if (vidUrl && !seenBaseUrls.has(vidUrl)) {
        seenBaseUrls.add(vidUrl);
        collectedLinks.push({
          label: humanizeChannelLinkLabel('Download Video', vidUrl, isZh, { taskContext }),
          url: vidUrl,
        });
      }
    }
  }
  for (const l of paRes.links) {
    const normalizedLink = canonicalizeLibraryAssetUrl(l.url, publicOrigin) ?? l.url;
    const url = absoluteUrl(normalizedLink, publicOrigin, previewOrigin) ?? normalizedLink;
    if (!/^https?:\/\//i.test(url) || isInternalWorkspaceFileContentUrl(url) || seenBaseUrls.has(url) || staleTurnArtifactUrls.has(url)) continue;
    if (isAgentTaskLink(url)) {
      seenBaseUrls.add(url);
      collectedLinks.push({
        label: humanizeChannelLinkLabel(l.label, url, isZh, { taskContext }),
        url,
      });
      continue;
    }
    const artKind = artifactKindByUrl.get(url);
    if (artKind === 'asset-audio' && !keepAudioLinks) continue;
    seenBaseUrls.add(url);
    const modalityLabel = artKind === 'asset-image'
      ? 'Download Image'
      : artKind === 'asset-video' || artKind === 'motion-export'
        ? 'Download Video'
        : artKind === 'asset-audio'
          ? 'Download Audio'
          : l.label;
    collectedLinks.push({
      label: humanizeChannelLinkLabel(modalityLabel, url, isZh, { taskContext }),
      url,
    });
  }
  const topFourLinks = collectedLinks.slice(0, 4);
  const overflowTaskLink = topFourLinks.some((item) => isAgentTaskLink(item.url))
    ? undefined
    : collectedLinks.slice(4).find((item) => isAgentTaskLink(item.url));
  const rawBaseLinks: OutboundLinkItem[] = overflowTaskLink
    ? [...collectedLinks.slice(0, 3), overflowTaskLink]
    : topFourLinks;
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
  const skipMediaForVideoGate =
    paVideoGate.status === 'export_running'
    || paVideoGate.status === 'export_failed'
    || paVideoGate.status === 'missing_video';
  const mediaDelivery = !dryRun && !isWorkerRunning && !isWorkerCancelled && !skipMediaForVideoGate && paTurnScopedArtifacts.length > 0 && targetChatId
    ? await resolveMediaDeliveryForReply(
        deps,
        owner,
        targetChatId,
        paTurnScopedArtifacts,
        { promptText: event.text, isVideoContext },
      )
    : { media: [], notices: [] };
  const mediaNoticeText = buildMediaDeliveryNoticeText(mediaDelivery.notices, isZh);
  let finalText = resolvedText;
  if (paVideoGate.status === 'export_running') {
    finalText = resolvedText.trim()
      ? `${resolvedText.trim()}\n\n${copy.turnVideoRenderingText}`
      : copy.turnVideoRenderingText;
  } else if (paVideoGate.status === 'export_failed') {
    finalText = paVideoGate.errorMessage
      ? `${copy.turnVideoExportFailedText}\n\n${paVideoGate.errorMessage}`
      : copy.turnVideoExportFailedText;
  } else if (paVideoGate.status === 'missing_video') {
    finalText = resolvedText.trim()
      ? `${resolvedText.trim()}\n\n${copy.turnVideoNotExportedText}`
      : copy.turnVideoNotExportedText;
  } else if (mediaNoticeText) {
    finalText = `${resolvedText.trim()}\n\n${mediaNoticeText}`;
  }
  const hasCurrentTurnArtifacts = paTurnScopedArtifacts.length > 0;
  const isIntroOrHelp = isGreetingOrCapabilityPrompt(event.text) || cmd === 'help';
  const isIntroOrDeliverable = isIntroOrHelp || hasCurrentTurnArtifacts || baseLinks.length > 0;
  const isRichCardPlatform = channel.platform === 'feishu'
    || channel.platform === 'discord'
    || channel.platform === 'slack';
  const shouldBrandCard = isRichCardPlatform || isIntroOrDeliverable || Boolean(paRes.title) || taskContext;
  const odiUrl = /^https?:\/\/[^/\s]+/i.test(originBase) ? `${originBase}/odi` : undefined;
  const ensureOdiLink = (items: OutboundLinkItem[], maxCount = 4): OutboundLinkItem[] => {
    if (!odiUrl || items.some((l) => /\/odi(?:[/?#]|$)/i.test(l.url))) return items;
    const odiLink: OutboundLinkItem = { label: copy.linkOpenOdi, url: odiUrl };
    if (items.length < maxCount) return [...items, odiLink];
    const isProtected = (item: OutboundLinkItem) =>
      /\/(?:exports\/[^/]+\/(?:download|view|file)|agent\/)/i.test(item.url)
      || /下载视频|download video/i.test(item.label);
    const kept = [...items];
    for (let i = kept.length - 1; i >= 0; i -= 1) {
      if (!isProtected(kept[i]!)) {
        kept.splice(i, 1);
        return [...kept.slice(0, maxCount - 1), odiLink];
      }
    }
    return [...kept.slice(0, maxCount - 1), odiLink];
  };
  const primaryWithOdi = odiUrl && !baseLinks.some((l) => /\/odi(?:[/?#]|$)/i.test(l.url))
    ? [...baseLinks, { label: copy.linkOpenOdi, url: odiUrl }]
    : baseLinks;
  const effectiveTaskContext = taskContext || skipMediaForVideoGate;
  const sliceWithTaskLink = (items: OutboundLinkItem[], limit: number): OutboundLinkItem[] => {
    if (items.length <= limit) return items;
    const taskItem = items.find((item) => isAgentTaskLink(item.url));
    if (!taskItem) return items.slice(0, limit);
    const others = items.filter((item) => item !== taskItem);
    return [...others.slice(0, Math.max(0, limit - 1)), taskItem];
  };
  const links = effectiveTaskContext
    ? ensureOdiLink(sliceWithTaskLink(baseLinks, 3), 4)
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
  const rawTitle = paVideoGate.status === 'export_running'
    ? copy.turnVideoRenderingTitle
    : paVideoGate.status === 'export_failed'
      ? copy.turnVideoExportFailedTitle
      : paVideoGate.status === 'missing_video'
        ? copy.turnVideoNotExportedTitle
        : paRes.title?.trim();
  const brandedTitle = rawTitle
    ? (rawTitle.toLowerCase().includes('opendesign') ? rawTitle : `${OPENDESIGN_BRAND.name} · ${rawTitle}`)
    : (shouldBrandCard ? `${OPENDESIGN_BRAND.name} · ${assistantName}` : undefined);
  const subtitle = isIntroOrHelp
    ? `${OPENDESIGN_BRAND.slogan} · ${copy.brandTagline}`
    : undefined;
  const footer = paVideoGate.status === 'export_running'
    ? copy.turnVideoRenderingFooter
    : paVideoGate.status === 'export_failed'
      ? copy.turnVideoExportFailedFooter
      : paVideoGate.status === 'missing_video'
        ? copy.turnVideoNotExportedFooter
        : undefined;
  const portals = effectiveTaskContext
    ? undefined
    : isIntroOrHelp || hasCurrentTurnArtifacts
      ? buildOpenDesignStudioPortals(publicOrigin, isZh, deps.mergedSiteBase)
      : isRichCardPlatform
        ? buildOpenDesignMinimalPortals(isZh, deps.mergedSiteBase)
        : undefined;
  const statusLabel = isWorkerFailed || paVideoGate.status === 'export_failed'
    ? copy.statusAttention
    : isWorkerWaiting
      ? copy.statusConfirm
      : isWorkerRunning
        ? copy.statusWorking
        : paVideoGate.status === 'export_running'
          ? copy.statusRendering
          : paVideoGate.status === 'missing_video'
            ? copy.statusPendingExport
            : isWorkerCancelled
              ? copy.statusStopped
              : hasCurrentTurnArtifacts
                ? copy.statusReady
                : copy.statusOpenSource;
  const cardTone: OutboundChannelMessage['cardTone'] = isWorkerFailed || isWorkerCancelled || paVideoGate.status === 'export_failed'
    ? 'error'
    : isWorkerWaiting
      ? 'approval'
      : isWorkerRunning || paVideoGate.status === 'export_running'
        ? 'working'
        : paVideoGate.status === 'missing_video'
          ? 'info'
          : hasCurrentTurnArtifacts
            ? 'done'
            : 'info';
  return rewriteOutboundChannelMessageForMergedSite({
    chatId: event.chatId,
    threadId: event.threadId,
    replyToMessageId: event.messageId,
    ...(brandedTitle ? { title: brandedTitle } : {}),
    ...(subtitle ? { subtitle } : {}),
    ...(footer ? { footer } : {}),
    ...(shouldBrandCard ? { cardTone, statusLabel } : {}),
    text: finalText,
    links,
    ...(portals ? { brandPortals: portals } : {}),
    ...(mediaDelivery.media.length > 0 ? { media: mediaDelivery.media } : {}),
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
