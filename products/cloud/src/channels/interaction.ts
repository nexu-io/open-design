import { DEFAULT_PERSONAL_AGENT_NAME } from '../../shared/personal-agent.ts';
import { humanizeChannelLinkLabel } from './brand.ts';
import { CHANNEL_PATTERNS, channelMessages, formatChannelTemplate } from './i18n.ts';
import type {
  ChannelAdapter,
  ChannelReactionHandle,
  DecryptedChannel,
  InboundChannelEvent,
  OutboundChannelMessage,
  OutboundLinkItem,
} from './types.ts';

export function isChinesePrompt(text: string): boolean {
  return /[\u4e00-\u9fff]/.test(text);
}

const MAX_FINALIZED_PROGRESS_IDS = 500;
const DEFAULT_PATCH_DRAIN_TIMEOUT_MS = 5_000;
const finalizedProgressMessageIds = new Set<string>();

export function markProgressMessageFinalized(messageId: string): void {
  const trimmed = messageId.trim();
  if (!trimmed) return;
  if (finalizedProgressMessageIds.has(trimmed)) return;
  if (finalizedProgressMessageIds.size >= MAX_FINALIZED_PROGRESS_IDS) {
    const oldest = finalizedProgressMessageIds.values().next().value;
    if (oldest) finalizedProgressMessageIds.delete(oldest);
  }
  finalizedProgressMessageIds.add(trimmed);
}

export function isProgressMessageFinalized(messageId: string): boolean {
  return finalizedProgressMessageIds.has(messageId.trim());
}

export function buildSupersededPlaceholderMessage(input: {
  chatId: string;
  threadId?: string;
  contextMeta?: Record<string, unknown>;
  isZh: boolean;
  assistantName?: string;
}): OutboundChannelMessage {
  const copy = channelMessages(input.isZh);
  const assistantName = input.assistantName || DEFAULT_PERSONAL_AGENT_NAME;
  return {
    chatId: input.chatId,
    threadId: input.threadId,
    title: formatChannelTemplate(copy.supersededTitle, { assistantName }),
    statusLabel: copy.statusDone,
    text: copy.supersededText,
    footer: copy.supersededFooter,
    cardTone: 'done',
    forceCard: true,
    contextMeta: input.contextMeta,
  };
}

function cleanNoteText(raw: string): string {
  return raw
    .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
}

/**
 * Translates raw Work Agent messages (tool traces or interim assistant commentary)
 * into friendly, human-readable progress updates for IM channels.
 */
export function humanizeWorkerStep(
  msg: { role: string; text: string },
  isZh: boolean,
): { step?: string; note?: string } | null {
  const raw = (msg.text || '').trim();
  if (!raw) return null;

  if (msg.role === 'assistant') {
    const note = cleanNoteText(raw);
    return note ? { note } : null;
  }

  if (msg.role === 'tool') {
    const copy = channelMessages(isZh);
    const lower = raw.toLowerCase();
    if (lower.includes('opendesign_publish') || lower.includes('publish') || lower.includes('deploy')) {
      return { step: copy.stepPublish };
    }
    if (lower.includes('opendesign_discover')) {
      return { step: copy.stepDiscover };
    }
    if (lower.includes('opendesign_capability_run')) {
      if (lower.includes('dry run')) {
        return { step: copy.stepDryRun };
      }
      if (lower.includes('job queued')) {
        return { step: copy.stepJobQueued };
      }
      return { step: copy.stepPreparingGen };
    }
    if (lower.includes('opendesign_job_read')) {
      if (lower.includes('failed') || lower.includes('error')) {
        return { step: copy.stepJobFailed };
      }
      return { step: copy.stepWaitingGen };
    }
    if (lower.includes('opendesign_asset_read')) {
      return { step: copy.stepInspectAsset };
    }
    if (lower.includes('opendesign_asset_write')) {
      return { step: copy.stepSaveAsset };
    }
    if (lower.includes('opendesign_present')) {
      const idx = raw.indexOf(':');
      const title = idx >= 0 ? raw.slice(idx + 1).trim().slice(0, 48) : '';
      return {
        step: title
          ? formatChannelTemplate(copy.stepSaveTitled, { title })
          : copy.stepSaveOutput,
      };
    }
    if (lower.includes('opendesign_studio_action')) {
      if (lower.includes('export')) {
        return { step: copy.stepExportDeliverable };
      }
      return { step: copy.stepStudioAction };
    }
    if (lower.includes('opendesign_verify')) {
      return { step: copy.stepVerify };
    }
    if (lower.includes('opendesign_project_read') || lower.includes('opendesign_file_read')) {
      return { step: copy.stepInspectProject };
    }
    if (lower.includes('opendesign_file_write')) {
      return { step: copy.stepUpdateProject };
    }
    if (lower.includes(CHANNEL_PATTERNS.legacyGameTool) || lower.includes('game_')) {
      return { step: copy.stepBuildGame };
    }
    if (lower.includes(CHANNEL_PATTERNS.legacyDesignTool) || lower.includes('design_')) {
      return { step: copy.stepDesignVisuals };
    }
    if (
      lower.includes(CHANNEL_PATTERNS.legacyMotionTool)
      || lower.includes(CHANNEL_PATTERNS.legacyExportTool)
      || lower.includes('video_render')
    ) {
      return { step: copy.stepRenderVideo };
    }
    if (lower.includes('commandexecution')) {
      return { step: copy.stepCheckExport };
    }
    return { step: copy.stepWorking };
  }

  return null;
}

export type ChannelInteractionOptions = {
  channel: DecryptedChannel;
  event: InboundChannelEvent;
  adapter: ChannelAdapter;
  fetchImpl: typeof fetch;
  dryRun: boolean;
  onOutboundRecorded?: (message: OutboundChannelMessage, status: 'accepted' | 'sent' | 'failed', error?: string) => Promise<void>;
  /** Optional transform applied to outbound progress, handoff, and terminal messages (e.g. merged-site URL rewriting). */
  transformOutbound?: (message: OutboundChannelMessage) => OutboundChannelMessage;
  ackDelayMs?: number;
  throttleMs?: number;
  typingIntervalMs?: number;
  patchDrainTimeoutMs?: number;
  assistantName?: string;
};

/**
 * Manages the full human-like IM interaction lifecycle for a single inbound turn:
 * 1. Immediate emoji reaction + typing indicator (+ keepalive)
 * 2. Fast ack / live progress card (for platforms supporting message PATCH/edit)
 * 3. Throttled in-place step checklist updates from Brain & Work Agent milestones
 * 4. Seamless background handoff keeping the progress card & reaction alive
 * 5. Final in-place card update (or bottom repost if superseded) + reaction swap
 */
export function createChannelInteraction(opts: ChannelInteractionOptions) {
  const {
    channel,
    event,
    adapter,
    fetchImpl,
    dryRun,
    onOutboundRecorded,
    throttleMs = 1500,
    typingIntervalMs = 5000,
    patchDrainTimeoutMs = DEFAULT_PATCH_DRAIN_TIMEOUT_MS,
    assistantName = DEFAULT_PERSONAL_AGENT_NAME,
  } = opts;

  const isZh = isChinesePrompt(event.text);
  const copy = channelMessages(isZh);
  const canEdit = !dryRun && typeof adapter.updateMessage === 'function';
  const ackDelayMs = opts.ackDelayMs ?? (canEdit && !adapter.sendTyping ? 0 : 450);
  const startedAt = Date.now();

  let workingReactionHandle: ChannelReactionHandle | null = null;
  let workingReactionPromise: Promise<void> | null = null;
  let progressMessageId: string | null = null;
  let sendingInitialCard: Promise<void> | null = null;
  let pendingPatch: Promise<void> | null = null;
  let initialCardAttempted = false;
  let ackHandedOffProgressId: string | null = null;
  let ackHandedOffReaction = false;
  let handedOffToDurable = false;
  let finished = false;

  let ackTimer: ReturnType<typeof setTimeout> | null = null;
  let throttleTimer: ReturnType<typeof setTimeout> | null = null;
  let typingTimer: ReturnType<typeof setInterval> | null = null;
  let lastPatchAt = 0;

  let introText = '';
  let latestNote = '';
  let backgroundTitle: string | undefined;
  let backgroundLinks: OutboundLinkItem[] | undefined;
  const steps: Array<{ text: string; failed?: boolean }> = [];

  const clearTimer = (t: ReturnType<typeof setTimeout> | null) => {
    if (t) clearTimeout(t);
  };

  const awaitBounded = async (promise: Promise<unknown> | null, timeoutMs: number): Promise<void> => {
    if (!promise) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      await Promise.race([
        promise.catch(() => {
          /* fail-open: in-flight progress error must not block final delivery */
        }),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, Math.max(1, timeoutMs));
          if (typeof (timer as unknown as { unref?: () => void }).unref === 'function') {
            (timer as unknown as { unref: () => void }).unref();
          }
        }),
      ]);
    } finally {
      clearTimer(timer);
    }
  };

  const clearAllTimers = () => {
    clearTimer(ackTimer);
    ackTimer = null;
    clearTimer(throttleTimer);
    throttleTimer = null;
    if (typingTimer) {
      clearInterval(typingTimer);
      typingTimer = null;
    }
  };

  const buildProgressBody = (): string => {
    const elapsedSec = Math.floor((Date.now() - startedAt) / 1000);
    const parts: string[] = [];
    if (introText) {
      parts.push(introText);
    }
    if (latestNote && latestNote !== introText) {
      parts.push(`> ${latestNote}`);
    }
    if (steps.length > 0) {
      const lines = steps.map((s, idx) => {
        const isLast = idx === steps.length - 1;
        if (isLast) {
          const suffix = elapsedSec >= 10 ? ` (${elapsedSec}s)` : '';
          return `${s.failed ? '⚠' : '🌱'} ${s.text}${suffix}`;
        }
        return `${s.failed ? '⚠' : '✓'} ${s.text}`;
      });
      parts.push(lines.join('\n'));
    } else if (!introText) {
      parts.push(copy.progressReading);
    }
    return parts.join('\n\n');
  };

  const applyTransform = (message: OutboundChannelMessage): OutboundChannelMessage =>
    opts.transformOutbound ? opts.transformOutbound(message) : message;

  const buildProgressMessage = (): OutboundChannelMessage => applyTransform({
    chatId: event.chatId,
    threadId: event.threadId,
    replyToMessageId: event.messageId,
    title: backgroundTitle || formatChannelTemplate(copy.progressTitle, { assistantName }),
    statusLabel: copy.statusWorking,
    text: buildProgressBody(),
    footer: copy.progressFooter,
    cardTone: 'working',
    forceCard: true,
    ...(backgroundLinks && backgroundLinks.length > 0
      ? {
          links: backgroundLinks.map((link) => ({
            label: humanizeChannelLinkLabel(link.label, link.url, isZh, { taskContext: true }),
            url: link.url,
          })),
        }
      : {}),
    contextMeta: event.contextMeta,
  });

  const ensureInitialCard = async (): Promise<void> => {
    if (!canEdit || finished || progressMessageId) return;
    if (sendingInitialCard) return sendingInitialCard;
    initialCardAttempted = true;
    sendingInitialCard = (async () => {
      try {
        const res = await adapter.sendMessage(channel, buildProgressMessage(), fetchImpl);
        if (res?.messageId) {
          progressMessageId = res.messageId;
          lastPatchAt = Date.now();
        }
      } catch {
        // fail-open: initial progress card is best-effort; final reply uses sendMessage fallback
      } finally {
        sendingInitialCard = null;
      }
    })();
    return sendingInitialCard;
  };

  const flushPatch = async (): Promise<void> => {
    if (!canEdit || finished) return;
    if (progressMessageId && isProgressMessageFinalized(progressMessageId)) return;
    clearTimer(throttleTimer);
    throttleTimer = null;
    if (!progressMessageId) {
      if (handedOffToDurable) return;
      await ensureInitialCard();
      return;
    }
    if (isProgressMessageFinalized(progressMessageId)) return;
    const targetMessageId = progressMessageId;
    const previousPatch = pendingPatch;
    const runPatch = (async () => {
      if (previousPatch) await previousPatch;
      if (!canEdit || finished || isProgressMessageFinalized(targetMessageId)) return;
      lastPatchAt = Date.now();
      try {
        await adapter.updateMessage!(channel, targetMessageId, buildProgressMessage(), fetchImpl);
      } catch {
        // fail-open: ignore transient card PATCH errors; finish() delivers final result
      }
    })();
    pendingPatch = runPatch;
    try {
      await runPatch;
    } finally {
      if (pendingPatch === runPatch) pendingPatch = null;
    }
  };

  const schedulePatch = () => {
    if (!canEdit || finished) return;
    if (!progressMessageId) {
      clearTimer(ackTimer);
      ackTimer = null;
      void ensureInitialCard();
      return;
    }
    const elapsed = Date.now() - lastPatchAt;
    if (elapsed >= throttleMs) {
      void flushPatch();
      return;
    }
    if (!throttleTimer) {
      throttleTimer = setTimeout(() => {
        throttleTimer = null;
        void flushPatch();
      }, Math.max(100, throttleMs - elapsed));
      if (typeof (throttleTimer as unknown as { unref?: () => void }).unref === 'function') {
        (throttleTimer as unknown as { unref: () => void }).unref();
      }
    }
  };

  const sendSafeTyping = () => {
    if (dryRun || finished || !adapter.sendTyping) return;
    void adapter.sendTyping(
      channel,
      { chatId: event.chatId, threadId: event.threadId, contextMeta: event.contextMeta },
      fetchImpl,
    ).catch(() => {
      /* fail-open: typing indicator is cosmetic */
    });
  };

  const swapReaction = async (tone: 'done' | 'error' | 'approval') => {
    if (dryRun || !event.messageId) return;
    const target = { chatId: event.chatId, messageId: event.messageId, threadId: event.threadId };
    if (workingReactionHandle && adapter.removeReaction) {
      const handle = workingReactionHandle;
      workingReactionHandle = null;
      await adapter.removeReaction(channel, target, handle, fetchImpl).catch(() => {
        /* fail-open: reaction cleanup is best-effort */
      });
    }
    if (adapter.addReaction) {
      const targetEmoji = tone === 'error' ? 'error' : tone === 'approval' ? 'waiting' : 'done';
      await adapter.addReaction(channel, target, targetEmoji, fetchImpl).catch(() => {
        /* fail-open: completion reaction is cosmetic */
        return null;
      });
    }
  };

  return {
    discard() {
      finished = true;
      clearAllTimers();
    },
    async start(): Promise<void> {
      if (dryRun || finished) return;
      if (event.messageId && adapter.addReaction) {
        workingReactionPromise = adapter
          .addReaction(channel, { chatId: event.chatId, messageId: event.messageId, threadId: event.threadId }, 'working', fetchImpl)
          .then((handle) => {
            if (!handle) return;
            const alreadyFinalized = finished
              || (handedOffToDurable && !ackHandedOffReaction)
              || Boolean(progressMessageId && isProgressMessageFinalized(progressMessageId));
            if (alreadyFinalized && adapter.removeReaction && event.messageId) {
              void adapter.removeReaction(
                channel,
                { chatId: event.chatId, messageId: event.messageId, threadId: event.threadId },
                handle,
                fetchImpl,
              ).catch(() => {
                /* fail-open: late working reaction cleanup is best-effort */
              });
              return;
            }
            workingReactionHandle = handle;
          })
          .catch(() => {
            /* fail-open: initial reaction is cosmetic */
          })
          .finally(() => {
            workingReactionPromise = null;
          });
      }
      sendSafeTyping();
      if (adapter.sendTyping && typingIntervalMs > 0) {
        typingTimer = setInterval(sendSafeTyping, typingIntervalMs);
        if (typeof (typingTimer as unknown as { unref?: () => void }).unref === 'function') {
          (typingTimer as unknown as { unref: () => void }).unref();
        }
      }
      if (canEdit && ackDelayMs === 0) {
        void ensureInitialCard();
      } else if (canEdit && ackDelayMs > 0) {
        ackTimer = setTimeout(() => {
          ackTimer = null;
          void ensureInitialCard();
        }, ackDelayMs);
        if (typeof (ackTimer as unknown as { unref?: () => void }).unref === 'function') {
          (ackTimer as unknown as { unref: () => void }).unref();
        }
      }
    },

    async awaitInitialAck(timeoutMs = 1500): Promise<{
      progressMessageId?: string;
      workingReactionHandle?: ChannelReactionHandle;
    }> {
      if (dryRun || finished) return {};
      const waits: Array<Promise<unknown>> = [];
      if (sendingInitialCard) {
        waits.push(sendingInitialCard);
      } else if (canEdit && !progressMessageId && !initialCardAttempted) {
        clearTimer(ackTimer);
        ackTimer = null;
        waits.push(ensureInitialCard());
      }
      if (workingReactionPromise) {
        waits.push(workingReactionPromise);
      }
      if (waits.length > 0) {
        let timer: ReturnType<typeof setTimeout> | null = null;
        try {
          await Promise.race([
            Promise.allSettled(waits),
            new Promise<void>((resolve) => {
              timer = setTimeout(resolve, timeoutMs);
              if (typeof (timer as unknown as { unref?: () => void }).unref === 'function') {
                (timer as unknown as { unref: () => void }).unref();
              }
            }),
          ]);
        } finally {
          clearTimer(timer);
        }
      }
      ackHandedOffProgressId = progressMessageId;
      ackHandedOffReaction = Boolean(workingReactionHandle);
      return {
        ...(progressMessageId ? { progressMessageId } : {}),
        ...(workingReactionHandle ? { workingReactionHandle } : {}),
      };
    },

    async reportProgress(step?: string, note?: string): Promise<void> {
      if (dryRun || finished || handedOffToDurable) return;
      let changed = false;
      const cleanStep = step?.trim();
      if (cleanStep && steps[steps.length - 1]?.text !== cleanStep) {
        const isFailedStep = CHANNEL_PATTERNS.failedStep.test(cleanStep);
        steps.push({ text: cleanStep, ...(isFailedStep ? { failed: true } : {}) });
        if (steps.length > 6) steps.shift();
        changed = true;
      }
      const cleanNote = note?.trim();
      if (cleanNote && cleanNote !== latestNote) {
        latestNote = cleanNote;
        changed = true;
      }
      if (changed) {
        schedulePatch();
      }
    },

    async handOffBackground(
      initialOutbound: OutboundChannelMessage,
      handoffOpts?: {
        releaseTimers?: boolean;
        skipPatch?: boolean;
        checkStillRunning?: () => Promise<boolean>;
      },
    ): Promise<void> {
      if (dryRun || finished) return;
      introText = initialOutbound.text.trim();
      backgroundTitle = initialOutbound.title || formatChannelTemplate(copy.backgroundTitle, { assistantName });
      backgroundLinks = initialOutbound.links;
      if (handoffOpts?.releaseTimers) {
        handedOffToDurable = true;
        clearAllTimers();
      } else {
        clearTimer(ackTimer);
        ackTimer = null;
      }
      if (handoffOpts?.skipPatch) {
        return;
      }
      if (canEdit) {
        if (handoffOpts?.releaseTimers) {
          if (!ackHandedOffProgressId) return;
          if (isProgressMessageFinalized(ackHandedOffProgressId)) return;
          if (handoffOpts.checkStillRunning) {
            const stillRunning = await handoffOpts.checkStillRunning().catch(() => {
              // fail-open: avoid clobbering a possibly finished card if job lookup fails.
              return false;
            });
            if (!stillRunning) return;
          }
          await flushPatch();
          return;
        }
        if (sendingInitialCard) await sendingInitialCard;
        await flushPatch();
        return;
      }
      const outgoing = applyTransform(initialOutbound);
      try {
        const sendRes = await adapter.sendMessage(channel, outgoing, fetchImpl);
        await onOutboundRecorded?.(outgoing, sendRes?.deliveryStage === 'provider_accepted' ? 'accepted' : 'sent');
      } catch (err) {
        await onOutboundRecorded?.(outgoing, 'failed', err instanceof Error ? err.message : 'Failed to deliver reply');
      }
    },

    async finish(
      finalOutbound: OutboundChannelMessage,
      finishOpts?: { tone?: 'done' | 'error' | 'approval'; superseded?: boolean },
    ): Promise<void> {
      if (finished) return;
      finished = true;
      clearAllTimers();

      if (dryRun) return;
      if (sendingInitialCard) await awaitBounded(sendingInitialCard, patchDrainTimeoutMs);
      if (pendingPatch) await awaitBounded(pendingPatch, patchDrainTimeoutMs);

      const tone = finalOutbound.cardTone && finalOutbound.cardTone !== 'working' && finalOutbound.cardTone !== 'info'
        ? finalOutbound.cardTone
        : (finishOpts?.tone ?? 'done');
      const payload: OutboundChannelMessage = applyTransform({
        ...finalOutbound,
        ...(tone === 'approval' && !finalOutbound.title
          ? { title: formatChannelTemplate(copy.approvalTitle, { assistantName }) }
          : {}),
        ...(tone === 'approval' && !finalOutbound.statusLabel
          ? { statusLabel: copy.statusConfirm }
          : {}),
        ...(tone === 'approval' && !finalOutbound.footer
          ? { footer: copy.approvalFooter }
          : {}),
        cardTone: finalOutbound.cardTone ?? tone,
      });

      try {
        let recordedStatus: 'accepted' | 'sent' = 'sent';
        if (canEdit && progressMessageId) {
          const supersededCard = buildSupersededPlaceholderMessage({
            chatId: event.chatId,
            threadId: event.threadId,
            contextMeta: event.contextMeta,
            isZh,
            assistantName,
          });
          if (finishOpts?.superseded || (channel.platform === 'feishu' && payload.contextMeta?.billingOwner)) {
            await adapter.updateMessage!(channel, progressMessageId, supersededCard, fetchImpl).catch(() => {
              /* fail-open: superseded progress card update is non-blocking before posting final card */
            });
            const sendRes = await adapter.sendMessage(channel, payload, fetchImpl);
            if (sendRes?.deliveryStage === 'provider_accepted') recordedStatus = 'accepted';
          } else {
            try {
              await adapter.updateMessage!(channel, progressMessageId, payload, fetchImpl);
            } catch {
              const sendRes = await adapter.sendMessage(channel, payload, fetchImpl);
              if (sendRes?.deliveryStage === 'provider_accepted') recordedStatus = 'accepted';
              if (payload.cardTone !== 'working') {
                await adapter.updateMessage!(channel, progressMessageId, supersededCard, fetchImpl).catch(() => {
                  /* fail-open: best-effort placeholder closure after fallback send */
                });
              }
            }
          }
          markProgressMessageFinalized(progressMessageId);
        } else {
          const sendRes = await adapter.sendMessage(channel, payload, fetchImpl);
          if (sendRes?.deliveryStage === 'provider_accepted') recordedStatus = 'accepted';
        }
        await onOutboundRecorded?.(payload, recordedStatus);
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Failed to deliver reply';
        await onOutboundRecorded?.(payload, 'failed', errMsg);
      }

      if (payload.cardTone !== 'working') {
        await swapReaction(tone);
      }
    },

    async fail(errorOrPayload: string | OutboundChannelMessage): Promise<void> {
      if (typeof errorOrPayload !== 'string') {
        const tone = errorOrPayload.cardTone === 'approval'
          ? 'approval'
          : errorOrPayload.cardTone === 'info'
            ? 'done'
            : 'error';
        await this.finish(errorOrPayload, { tone });
        return;
      }
      await this.finish(
        {
          chatId: event.chatId,
          threadId: event.threadId,
          replyToMessageId: event.messageId,
          title: formatChannelTemplate(copy.failTitle, { assistantName }),
          statusLabel: copy.statusAttention,
          text: errorOrPayload,
          footer: copy.failFooter,
          cardTone: 'error',
          forceCard: true,
          contextMeta: event.contextMeta,
        },
        { tone: 'error' },
      );
    },
  };
}

export type ChannelInteractionController = ReturnType<typeof createChannelInteraction>;
