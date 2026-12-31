import { approvalSource, notifyFeishuUsage, prepareFeishuBillingAlert } from './feishu-usage.ts';
import { matchesPrivateBinding } from './types.ts';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { isClientRequestId, uuidForRequest } from '../../gateway/request-uuid.ts';
import type { ManagedSessionDetail, ManagedSessionSummary } from '../../shared/personal-agent.ts';
import { sanitizeV2EntityId } from '../../tracking/v2/contract.ts';
import type { V2AttachmentKind } from '../../tracking/v2/enums.ts';
import type { CloudTrackingHandle, V2ServerActorContext } from '../cloud-tracking.ts';
import { CloudError } from '../contracts/errors.ts';
import {
  normalizeChannelMetricPlatform,
  recordChannelTurnJobTerminal,
} from '../observability/metrics.ts';
import type { PersonalAgentSessionsPort } from '../personal-agent/types.ts';
import {
  ASYNC_JOB_POLL_INTERVAL_MS,
  DEFAULT_ASYNC_JOB_WATCH_TIMEOUT_MS,
  SYNC_JOB_TIMEOUT_MS,
  ensureOdiWorkspaceLinkForOrigin,
  requiredActionForJob,
  submitAndAwaitTurnJob,
  syntheticEventForJob,
  watchAsyncTurnJob,
  type TurnJobPayload,
} from './cloud-turn-job-types.ts';
import { runWithChannelTurnTracking } from './channel-turn-tracking.ts';
import {
  decodeTurnJobBytes,
  encodeTurnJobBytes,
  MAX_TURN_JOB_MEDIA_BYTES,
} from './codecs/turn-job-media.ts';
import { buildChannelErrorOutbound, resolveChannelWorkspaceName } from './error-presenter.ts';
import { isChinesePrompt } from './interaction.ts';
import { rewriteOutboundChannelMessageForMergedSite } from './merged-site-urls.ts';
import {
  classifyChannelTurnJobFailure,
  classifyOdiOrChannelTurnFailure,
  isExpectedPreTurnRejectionError,
  logChannelStructured,
} from './observability.ts';
import {
  formatDirectTurnResult,
  sanitizeSessionContextMeta,
  type ChannelActorAction,
  type ChannelRouterDeps,
} from './router-helpers.ts';
import type { CloudTurnJob, CloudTurnJobPort } from './turn-job-port.ts';
import {
  PERSONAL_AGENT_SESSION_ID,
  type ChannelDeployPort,
  type ChannelDeployResult,
  type ChannelOwner,
  type ChannelReactionHandle,
  type ChannelSuperAgentRunner,
  type ChannelSuperAgentTurnResult,
  type ChannelTurnInboundContext,
  type ChannelUploadedAttachment,
  type InboundChannelEvent,
  type OutboundChannelMessage,
} from './types.ts';

type InteractionAckSnapshot = {
  progressMessageId?: string;
  workingReactionHandle?: ChannelReactionHandle;
};

type TrackedInboundContext = ChannelTurnInboundContext & {
  channelId?: string;
  durableCallbackHandled?: boolean;
  awaitInitialAck?: () => Promise<InteractionAckSnapshot>;
  isSubmittedJobStillRunning?: () => Promise<boolean>;
};

const inboundContextStorage = new AsyncLocalStorage<TrackedInboundContext>();

function approvalOrigin() {
  const active = inboundContextStorage.getStore();
  if (active?.platform !== 'feishu') return;
  if (!active.channelId || !active.senderId) throw new Error('Missing Feishu approval origin');
  const { platform, chatId, threadKey, threadId, messageId, senderId, senderName, chatType, contextMeta } = active;
  const inboundContext: ChannelTurnInboundContext = {
    platform, chatId, threadKey, threadId, messageId, senderId, senderName, chatType, contextMeta,
  };
  const bindingKey = JSON.stringify([active.channelId, senderId, contextMeta?.ownerBindingId]);
  return { active, channelId: active.channelId, inboundContext, bindingKey };
}
const SYNTHETIC_TURN_CHANNEL_IDS = new Set(['odi', 'control', 'deploy', 'attachment', 'personal-agent']);

function attachCallbackInteractionMeta(
  outbound: OutboundChannelMessage,
  inboundCtx: ChannelTurnInboundContext,
  privateTurn: boolean,
): OutboundChannelMessage {
  return {
    ...outbound,
    ...(outbound.replyToMessageId || !inboundCtx.messageId ? {} : { replyToMessageId: inboundCtx.messageId }),
    ...(inboundCtx.progressMessageId ? { progressMessageId: inboundCtx.progressMessageId } : {}),
    ...(inboundCtx.workingReactionHandle ? { workingReactionHandle: inboundCtx.workingReactionHandle } : {}),
    contextMeta: {
      ...outbound.contextMeta,
      ...(privateTurn ? { requiresOwner: true, ownerBindingId: inboundCtx.contextMeta?.ownerBindingId } : {}),
      ...(inboundCtx.platform ? { channelPlatform: inboundCtx.platform } : {}),
      ...(inboundCtx.senderId ? { originSenderId: inboundCtx.senderId } : {}),
    },
  };
}

function deriveDeterministicChatId(chatId: string | undefined, requestId: string): string | undefined {
  if (chatId) return chatId;
  return isClientRequestId(requestId) ? uuidForRequest('og-chat', requestId) : undefined;
}

function extractErrorDetailCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const rec = error as { details?: Record<string, unknown>; errorCode?: unknown };
  if (rec.details && typeof rec.details.errorCode === 'string') return rec.details.errorCode;
  if (typeof rec.errorCode === 'string') return rec.errorCode;
  return undefined;
}

function extractErrorChatId(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const rec = error as { details?: Record<string, unknown>; chatId?: unknown };
  if (rec.details && typeof rec.details.chatId === 'string' && rec.details.chatId.trim()) {
    return rec.details.chatId.trim();
  }
  if (typeof rec.chatId === 'string' && rec.chatId.trim()) {
    return rec.chatId.trim();
  }
  return undefined;
}

function ensureTimeoutErrorWithChatId(error: unknown, fallbackChatId: string): CloudError {
  const existingChatId = extractErrorChatId(error) ?? fallbackChatId;
  const message = error instanceof Error && error.message
    ? error.message
    : `Turn ${existingChatId} is still running after the channel polling deadline.`;
  return new CloudError('TIMEOUT', message, {
    status: 504,
    retryable: false,
    details: { errorCode: 'TURN_POLL_TIMEOUT', chatId: existingChatId },
  });
}

/**
 * Propagates inbound chat metadata across `personalAgent.handleChannelTurn` so
 * worker `sessions.startAsyncSession` can attach it to durable turn-jobs without
 * widening the frozen `PersonalAgentSessionsPort` signature.
 */
export function runWithChannelInboundContext<T>(
  ctx: TrackedInboundContext,
  fn: () => Promise<T>,
): Promise<T> {
  return inboundContextStorage.run(ctx, fn);
}

/**
 * Worker-side adapters backed strictly by `CloudTurnJobPort` (zero CloudBridge import).
 * Direct turns enqueue asynchronously for callback delivery; deploy & Odi session tools
 * round-trip through the API turn-job consumer.
 */
export function createWorkerTurnJobBridge(
  turnJobs: CloudTurnJobPort,
  options?: { syncTimeoutMs?: number; asyncTimeoutMs?: number; asyncPollIntervalMs?: number },
): {
  runner: ChannelSuperAgentRunner;
  deploy: ChannelDeployPort;
  sessions: PersonalAgentSessionsPort;
} {
  const timeoutMs = options?.syncTimeoutMs ?? SYNC_JOB_TIMEOUT_MS;
  const asyncTimeoutMs = options?.asyncTimeoutMs ?? DEFAULT_ASYNC_JOB_WATCH_TIMEOUT_MS;
  const asyncPollIntervalMs = options?.asyncPollIntervalMs ?? ASYNC_JOB_POLL_INTERVAL_MS;

  const cancelQueuedByChatId = async (chatId: string): Promise<void> => {
    if (turnJobs.cancelByChatId) {
      await turnJobs.cancelByChatId(chatId);
    } else {
      await turnJobs.cancel(chatId);
    }
  };

  const runner: ChannelSuperAgentRunner = {
    async runTurn(owner, input) {
      const activeCtx = inboundContextStorage.getStore();
      const ack = activeCtx?.awaitInitialAck
        ? await activeCtx.awaitInitialAck().catch((): InteractionAckSnapshot => {
            // fail-open: initial ack metadata is optional; callback falls back to sendMessage.
            return {};
          })
        : undefined;
      const inboundContext: ChannelTurnInboundContext | undefined = input.inboundContext
        ? {
            ...input.inboundContext,
            ...(ack?.progressMessageId && !input.inboundContext.progressMessageId
              ? { progressMessageId: ack.progressMessageId }
              : {}),
            ...(ack?.workingReactionHandle && !input.inboundContext.workingReactionHandle
              ? { workingReactionHandle: ack.workingReactionHandle }
              : {}),
          }
        : undefined;
      const deterministicChatId = deriveDeterministicChatId(input.chatId, input.requestId);
      const originSenderId = inboundContext?.senderId ?? activeCtx?.senderId;
      const job = await turnJobs.submit({
        idempotencyKey: input.requestId,
        workspaceId: owner.workspaceId,
        channelId: input.channelId,
        ...(deterministicChatId ? { chatId: deterministicChatId } : {}),
        ...(originSenderId ? { originSenderId } : {}),
        payload: {
          kind: 'run_turn',
          owner,
          input: {
            channelId: input.channelId,
            chatId: input.chatId,
            title: input.title,
            text: input.text,
            hiddenInstructions: input.hiddenInstructions,
            requestId: input.requestId,
            model: input.model,
            paidGenerationPolicy: input.paidGenerationPolicy,
            ...(input.attachments?.length ? { attachments: input.attachments } : {}),
            inboundContext,
          },
        } satisfies TurnJobPayload,
      });
      const chatId = deterministicChatId ?? job.id;
      return {
        chatId,
        state: 'running',
        assistantText: '',
        artifacts: [],
        approvals: [],
      };
    },
    async uploadAttachment(owner, input) {
      const activeCtx = inboundContextStorage.getStore();
      const bytesBase64 = encodeTurnJobBytes(input.bytes, MAX_TURN_JOB_MEDIA_BYTES);
      return submitAndAwaitTurnJob<ChannelUploadedAttachment>(
        turnJobs,
        {
          idempotencyKey: `attach:${owner.workspaceId}:${randomUUID()}`,
          workspaceId: owner.workspaceId,
          channelId: 'attachment',
          ...(activeCtx?.senderId ? { originSenderId: activeCtx.senderId } : {}),
          payload: {
            kind: 'upload_attachment',
            owner,
            input: {
              ...(input.chatId ? { chatId: input.chatId } : {}),
              filename: input.filename,
              mimeType: input.mimeType,
              bytesBase64,
            },
          } satisfies TurnJobPayload,
        },
        timeoutMs,
      );
    },
    async stopTurn(owner, chatId) {
      await cancelQueuedByChatId(chatId);
      await turnJobs.submit({
        idempotencyKey: `abort:${chatId}:${randomUUID()}`,
        workspaceId: owner.workspaceId,
        channelId: 'control',
        payload: { kind: 'abort_turn', owner, chatId } satisfies TurnJobPayload,
      });
    },
    async answerApproval(owner, chatId, approvalId, approved) {
      const origin = approvalOrigin();
      if (origin) {
        // Both immediate and late results have one owner: the durable callback.
        await turnJobs.submit({
          idempotencyKey: `approval:${origin.bindingKey}:${chatId}:${approvalId}`,
          workspaceId: owner.workspaceId, channelId: origin.channelId,
          originSenderId: origin.inboundContext.senderId,
          payload: { kind: 'answer_approval', owner, chatId, approvalId, approved,
            inboundContext: origin.inboundContext } satisfies TurnJobPayload,
        });
        origin.active.durableCallbackHandled = true;
        return { chatId, state: 'running', assistantText: '', artifacts: [], approvals: [] };
      }
      return submitAndAwaitTurnJob<ChannelSuperAgentTurnResult>(
        turnJobs,
        {
          idempotencyKey: `approval:${chatId}:${approvalId}:${approved}:${randomUUID()}`,
          workspaceId: owner.workspaceId,
          channelId: 'control',
          payload: { kind: 'answer_approval', owner, chatId, approvalId, approved },
        },
        timeoutMs,
      );
    },
    async getChat(owner, chatId) {
      return submitAndAwaitTurnJob<ChannelSuperAgentTurnResult | null>(
        turnJobs,
        {
          idempotencyKey: `chat:get:${chatId}:${randomUUID()}`,
          workspaceId: owner.workspaceId,
          channelId: 'control',
          payload: { kind: 'get_chat', owner, chatId } satisfies TurnJobPayload,
        },
        timeoutMs,
      );
    },
  };

  const deploy: ChannelDeployPort = {
    publishProject: (owner, input) =>
      submitAndAwaitTurnJob<ChannelDeployResult>(
        turnJobs,
        {
          idempotencyKey: `deploy:pub:${owner.workspaceId}:${input.projectId}:${randomUUID()}`,
          workspaceId: owner.workspaceId,
          channelId: 'deploy',
          payload: { kind: 'deploy_publish', owner, input },
        },
        timeoutMs,
      ),
    getPublicationStatus: (owner, input) =>
      submitAndAwaitTurnJob<ChannelDeployResult>(
        turnJobs,
        {
          idempotencyKey: `deploy:status:${input.projectId}:${randomUUID()}`,
          workspaceId: owner.workspaceId,
          channelId: 'deploy',
          payload: { kind: 'deploy_status', owner, input },
        },
        timeoutMs,
      ),
    stopPublication: (owner, input) =>
      submitAndAwaitTurnJob<ChannelDeployResult>(
        turnJobs,
        {
          idempotencyKey: `deploy:stop:${input.projectId}:${randomUUID()}`,
          workspaceId: owner.workspaceId,
          channelId: 'deploy',
          payload: { kind: 'deploy_stop', owner, input },
        },
        timeoutMs,
      ),
  };

  const sessions: PersonalAgentSessionsPort = {
    listSessions: (owner) =>
      submitAndAwaitTurnJob<ManagedSessionSummary[]>(
        turnJobs,
        {
          idempotencyKey: `pa:list:${owner.workspaceId}:${randomUUID()}`,
          workspaceId: owner.workspaceId,
          channelId: 'odi',
          payload: { kind: 'pa_list_sessions', owner },
        },
        timeoutMs,
      ),
    inspectSession: (owner, chatId) =>
      submitAndAwaitTurnJob<ManagedSessionDetail | null>(
        turnJobs,
        {
          idempotencyKey: `pa:inspect:${chatId}:${randomUUID()}`,
          workspaceId: owner.workspaceId,
          channelId: 'odi',
          payload: { kind: 'pa_inspect_session', owner, chatId },
        },
        timeoutMs,
      ),
    searchSessions: (owner, query) =>
      submitAndAwaitTurnJob<ManagedSessionSummary[]>(
        turnJobs,
        {
          idempotencyKey: `pa:search:${owner.workspaceId}:${randomUUID()}`,
          workspaceId: owner.workspaceId,
          channelId: 'odi',
          payload: { kind: 'pa_search_sessions', owner, query },
        },
        timeoutMs,
      ),
    createAndRunSession: (owner, input) => {
      const activeCtx = inboundContextStorage.getStore();
      return submitAndAwaitTurnJob<ChannelSuperAgentTurnResult>(
        turnJobs,
        {
          idempotencyKey: `pa:create:${input.requestId}`,
          workspaceId: owner.workspaceId,
          channelId: input.channelId ?? 'odi',
          ...(activeCtx?.senderId ? { originSenderId: activeCtx.senderId } : {}),
          payload: { kind: 'pa_create_and_run', owner, input, ownerBindingId: activeCtx?.contextMeta?.ownerBindingId },
        },
        timeoutMs,
      );
    },
    sendToSession: (owner, input) => {
      const activeCtx = inboundContextStorage.getStore();
      return submitAndAwaitTurnJob<ChannelSuperAgentTurnResult>(
        turnJobs,
        {
          idempotencyKey: `pa:send:${input.requestId}`,
          workspaceId: owner.workspaceId,
          channelId: input.channelId ?? 'odi',
          ...(activeCtx?.senderId ? { originSenderId: activeCtx.senderId } : {}),
          payload: { kind: 'pa_send_to_session', owner, input, ownerBindingId: activeCtx?.contextMeta?.ownerBindingId },
        },
        timeoutMs,
      );
    },
    async startAsyncSession(owner, input, onSettled) {
      const activeCtx = inboundContextStorage.getStore();
      const claimPrimaryProgress = Boolean(activeCtx && !activeCtx.durableCallbackHandled);
      const ack = claimPrimaryProgress && activeCtx?.awaitInitialAck
        ? await activeCtx.awaitInitialAck().catch((): InteractionAckSnapshot => {
            // fail-open: initial ack metadata is optional; callback falls back to sendMessage.
            return {};
          })
        : undefined;
      const primaryProgressId = claimPrimaryProgress
        ? (ack?.progressMessageId ?? activeCtx?.progressMessageId)
        : undefined;
      const primaryReactionHandle = claimPrimaryProgress
        ? (ack?.workingReactionHandle ?? activeCtx?.workingReactionHandle)
        : undefined;
      const inboundContext: ChannelTurnInboundContext | undefined = activeCtx
        ? {
            platform: activeCtx.platform,
            chatId: activeCtx.chatId,
            threadKey: activeCtx.threadKey,
            threadId: activeCtx.threadId,
            messageId: activeCtx.messageId,
            ...(primaryProgressId ? { progressMessageId: primaryProgressId } : {}),
            ...(primaryReactionHandle ? { workingReactionHandle: primaryReactionHandle } : {}),
            senderId: activeCtx.senderId,
            senderName: activeCtx.senderName,
            chatType: activeCtx.chatType,
            contextMeta: activeCtx.contextMeta,
          }
        : undefined;
      const deterministicChatId = deriveDeterministicChatId(input.chatId, input.requestId);
      const originSenderId = inboundContext?.senderId ?? activeCtx?.senderId;
      const job = await turnJobs.submit({
        idempotencyKey: `pa:async:${input.requestId}`,
        workspaceId: owner.workspaceId,
        channelId: input.channelId ?? 'odi',
        ...(deterministicChatId ? { chatId: deterministicChatId } : {}),
        ...(originSenderId ? { originSenderId } : {}),
        payload: {
          kind: 'pa_start_async',
          owner,
          input: {
            ...(input.chatId ? { chatId: input.chatId } : {}),
            title: input.title,
            text: input.text,
            hiddenInstructions: input.hiddenInstructions,
            requestId: input.requestId,
            model: input.model,
            paidGenerationPolicy: input.paidGenerationPolicy,
            channelId: input.channelId,
            ...(input.attachments?.length ? { attachments: input.attachments } : {}),
            ...(inboundContext ? { inboundContext } : {}),
          },
        } satisfies TurnJobPayload,
      });
      if (activeCtx && claimPrimaryProgress) {
        activeCtx.durableCallbackHandled = true;
        activeCtx.isSubmittedJobStillRunning = async () => {
          const current = await turnJobs.getJob?.(job.id);
          return !current || (current.status !== 'completed' && current.status !== 'failed' && current.status !== 'cancelled');
        };
      }
      const chatId = deterministicChatId ?? job.id;
      watchAsyncTurnJob(turnJobs, job.id, chatId, onSettled, asyncTimeoutMs, asyncPollIntervalMs);
      return { chatId, state: 'running' };
    },
    stopSession: async (owner, chatId) => {
      await cancelQueuedByChatId(chatId);
      await submitAndAwaitTurnJob<boolean>(
        turnJobs,
        {
          idempotencyKey: `pa:stop:${chatId}:${randomUUID()}`,
          workspaceId: owner.workspaceId,
          channelId: 'odi',
          payload: { kind: 'pa_stop_session', owner, chatId },
        },
        timeoutMs,
      );
    },
    answerSessionApproval: (owner, chatId, approvalId, accepted) => {
      const origin = approvalOrigin();
      return submitAndAwaitTurnJob<ChannelSuperAgentTurnResult>(
        turnJobs,
        {
          idempotencyKey: origin ? `pa:approve:${origin.bindingKey}:${chatId}:${approvalId}`
            : `pa:approve:${chatId}:${approvalId}:${accepted}:${randomUUID()}`,
          workspaceId: owner.workspaceId,
          channelId: origin?.channelId ?? 'odi',
          originSenderId: origin?.inboundContext.senderId,
          payload: { kind: 'pa_answer_approval', owner, chatId, approvalId, accepted,
            inboundContext: origin?.inboundContext },
        },
        timeoutMs,
      );
    },
    renameSession: (owner, chatId, title) =>
      submitAndAwaitTurnJob<boolean>(
        turnJobs,
        {
          idempotencyKey: `pa:rename:${chatId}:${randomUUID()}`,
          workspaceId: owner.workspaceId,
          channelId: 'odi',
          payload: { kind: 'pa_rename_session', owner, chatId, title },
        },
        timeoutMs,
      ),
  };

  return { runner, deploy, sessions };
}

export type TurnJobConsumerDeps = {
  turnJobs: CloudTurnJobPort;
  routerDeps: ChannelRouterDeps;
  runner: ChannelSuperAgentRunner;
  deploy?: ChannelDeployPort;
  sessions: PersonalAgentSessionsPort;
  authorizeActor?: (
    owner: ChannelOwner,
    event: InboundChannelEvent,
    action: ChannelActorAction,
  ) => Promise<{ allowed: boolean; reason?: string }>;
  isClosing?: () => boolean;
  asyncWaitTimeoutMs?: number;
  asyncPollIntervalMs?: number;
  heartbeatIntervalMs?: number;
  logger?: {
    warn: (msg: string, meta?: Record<string, unknown>) => void;
    error: (msg: string, meta?: Record<string, unknown>) => void;
  };
  cloudTracking?: Pick<CloudTrackingHandle, 'trackTurnFinished'>;
  resolveTrackingActor?: (owner: ChannelOwner) => Promise<V2ServerActorContext | null | undefined>;
};

/**
 * API-side consumer handler for `og:turnjob:*` jobs produced by `worker-channels`.
 * Validates workspace & live channel authorization, executes via CloudChannelAdapters,
 * updates session pointers, completes the job, and enqueues formatted platform callbacks.
 */
export function createTurnJobConsumerHandler(deps: TurnJobConsumerDeps): (job: CloudTurnJob) => Promise<void> {
  const { turnJobs, routerDeps, runner, deploy, sessions, authorizeActor, logger } = deps;
  const asyncWaitTimeoutMs = Math.max(10, deps.asyncWaitTimeoutMs ?? DEFAULT_ASYNC_JOB_WATCH_TIMEOUT_MS);
  const asyncPollIntervalMs = Math.max(5, deps.asyncPollIntervalMs ?? ASYNC_JOB_POLL_INTERVAL_MS);
  const heartbeatIntervalMs = Math.max(10, deps.heartbeatIntervalMs ?? 15_000);

  const withJobHeartbeat = async <T>(jobId: string, fn: () => Promise<T>): Promise<T> => {
    await Promise.resolve(turnJobs.heartbeat?.(jobId)).catch(() => {
      // fail-open: initial lease renewal is best-effort before invoking Pilot.
    });
    const heartbeatTimer = setInterval(() => {
      void Promise.resolve(turnJobs.heartbeat?.(jobId)).catch(() => {
        // fail-open: heartbeat renewal is best-effort while the Pilot job runs.
      });
    }, heartbeatIntervalMs);
    (heartbeatTimer as unknown as { unref?: () => void }).unref?.();
    try {
      return await fn();
    } finally {
      clearInterval(heartbeatTimer);
    }
  };

  const validateLiveChannelAccess = async (
    channelId: string,
    originSenderId?: string,
    binding?: { id: unknown },
  ): Promise<boolean> => {
    if (SYNTHETIC_TURN_CHANNEL_IDS.has(channelId)) return true;
    const getByIdPublic = routerDeps.store?.getByIdPublic;
    if (typeof getByIdPublic !== 'function') return true;
    const channel = await getByIdPublic(channelId);
    if (!channel || !channel.enabled) return false;
    if (binding && !matchesPrivateBinding(channel, originSenderId, binding.id)) return false;
    if (channel.config.accessPolicy === 'open') return true;
    if (!originSenderId) return true;
    return channel.config.allowedSenders.includes(originSenderId);
  };

  const waitForTerminalTurn = async (
    owner: ChannelOwner,
    initial: ChannelSuperAgentTurnResult,
    channelId: string,
    originSenderId: string | undefined,
    heartbeat: () => Promise<unknown> | undefined,
    binding?: { id: unknown },
  ): Promise<ChannelSuperAgentTurnResult> => {
    if (initial.state !== 'running') return initial;
    const deadline = Date.now() + asyncWaitTimeoutMs;
    while (!deps.isClosing?.() && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, asyncPollIntervalMs));
      if (deps.isClosing?.()) break;
      if (!(await validateLiveChannelAccess(channelId, originSenderId, binding))) {
        await runner.stopTurn(owner, initial.chatId).catch(() => {
          // fail-open: best-effort abort when channel access is revoked mid-turn.
        });
        throw new CloudError('FORBIDDEN', 'Channel access revoked', {
          status: 403,
          details: { errorCode: 'CHANNEL_ACCESS_REVOKED', chatId: initial.chatId },
        });
      }
      await Promise.resolve(heartbeat?.()).catch(() => {
        // fail-open: heartbeat renewal is best-effort while polling the worker chat.
      });
      const current = await runner.getChat(owner, initial.chatId);
      if (current && current.state !== 'running') return current;
    }

    if (deps.isClosing?.()) {
      throw new CloudError(
        'SERVICE_UNAVAILABLE',
        `Turn ${initial.chatId} is still running while the server is shutting down.`,
        {
          status: 503,
          retryable: true,
          details: { errorCode: 'TURN_STILL_RUNNING', chatId: initial.chatId },
        },
      );
    }

    const finalSnap = await runner.getChat(owner, initial.chatId);
    if (finalSnap && finalSnap.state !== 'running') return finalSnap;
    throw new CloudError(
      'TIMEOUT',
      `Turn ${initial.chatId} is still running after the channel polling deadline.`,
      {
        status: 504,
        retryable: false,
        details: { errorCode: 'TURN_POLL_TIMEOUT', chatId: initial.chatId },
      },
    );
  };

  return async (job: CloudTurnJob) => {
    const raw = (job.payload && typeof job.payload === 'object' ? job.payload : {}) as Partial<TurnJobPayload> & {
      ownerId?: string;
      chatId?: string;
      title?: string;
      text?: string;
    };

    const payload: TurnJobPayload = raw.kind
      ? (raw as TurnJobPayload)
      : {
          kind: 'run_turn',
          owner: { workspaceId: job.workspaceId, ownerId: String(raw.ownerId ?? '') },
          input: {
            channelId: job.channelId,
            chatId: raw.chatId,
            title: raw.title ?? 'Channel turn',
            text: raw.text ?? '',
            requestId: job.idempotencyKey,
          },
        };

    const isCallbackEligible = payload.kind === 'run_turn' || payload.kind === 'pa_start_async';
    const approvalCtx = payload.kind === 'answer_approval' || payload.kind === 'pa_answer_approval'
      ? payload.inboundContext : undefined;
    const inboundCtx = isCallbackEligible ? payload.input.inboundContext : approvalCtx;
    const hasCallback = isCallbackEligible || (payload.kind === 'answer_approval' && !!approvalCtx);
    const originSenderId = job.originSenderId ?? inboundCtx?.senderId;
    const privateTurn = payload.kind === 'pa_start_async' || payload.kind === 'pa_create_and_run'
      || payload.kind === 'pa_send_to_session' || !!approvalCtx;
    const binding = privateTurn ? {
      id: 'ownerBindingId' in payload ? payload.ownerBindingId : inboundCtx?.contextMeta?.ownerBindingId,
    } : undefined;
    const promptText = isCallbackEligible ? payload.input.text : '';
    const event = syntheticEventForJob(job, inboundCtx, promptText);
    const jobPlatform = normalizeChannelMetricPlatform(inboundCtx?.platform ?? job.platform);
    const handlerStartedMs = Date.now();
    const jobCreatedMs = job.createdAt ? Date.parse(job.createdAt) : Number.NaN;
    const elapsedDurationSeconds = () => {
      const originMs = Number.isFinite(jobCreatedMs) ? jobCreatedMs : handlerStartedMs;
      return Math.max(0, (Date.now() - originMs) / 1000);
    };
    const jobModelId = (() => {
      const raw = isCallbackEligible && typeof payload.input.model === 'string'
        ? payload.input.model.trim().slice(0, 128)
        : '';
      return raw && !/https?:\/\/|@/i.test(raw) ? raw : 'odi-default';
    })();
    const jobAttachments = isCallbackEligible ? (payload.input.attachments ?? []) : [];
    const jobAttachmentKinds: V2AttachmentKind[] | undefined = jobAttachments.length > 0
      ? [...new Set(jobAttachments.map((att): V2AttachmentKind => (att.assetId ? 'asset' : 'file')))].slice(0, 6)
      : undefined;

    const recordTurnJobSettlement = async (settlement: {
      result?: ChannelSuperAgentTurnResult;
      error?: unknown;
      isCancelled?: boolean;
      skipTrackingV2?: boolean;
    }) => {
      if (!isCallbackEligible) return;
      const durationSec = elapsedDurationSeconds();
      const durationMs = Math.round(durationSec * 1000);
      const turnId = sanitizeV2EntityId(`chjob:${job.id}`) ?? job.id;
      const chatId = sanitizeV2EntityId(
        settlement.result?.chatId
        ?? payload.resumeChatId
        ?? payload.input.chatId
        ?? `ch:${job.channelId}`,
      ) ?? 'ch-chat';

      if (settlement.error !== undefined) {
        const promFailure = classifyChannelTurnJobFailure(settlement.error, {
          platform: jobPlatform,
          isCancelled: settlement.isCancelled,
        });
        recordChannelTurnJobTerminal({
          platform: jobPlatform,
          outcome: promFailure.outcome,
          failureCode: promFailure.failureCode,
          durationSeconds: durationSec,
        });
        logChannelStructured('warn', {
          component: 'channels-bridge',
          event: 'channel_turnjob_terminal',
          platform: jobPlatform,
          channel_id: job.channelId,
          workspace_id: job.workspaceId,
          job_id: job.id,
          outcome: promFailure.outcome,
          failure_code: promFailure.failureCode,
          error_code: promFailure.errorCode,
          duration_ms: durationMs,
        });
        if (!settlement.skipTrackingV2 && deps.cloudTracking) {
          const resolved = deps.resolveTrackingActor
            ? await deps.resolveTrackingActor(payload.owner).catch(() => {
                // fail-open: tracking actor enrichment falls back to payload owner on lookup error.
                return null;
              })
            : null;
          const actor: V2ServerActorContext = {
            accountId: resolved?.accountId ?? payload.owner.appUserId ?? payload.owner.ownerId,
            workspaceId: resolved?.workspaceId ?? payload.owner.externalWorkspaceId ?? null,
            workspaceType: resolved?.workspaceType ?? 'personal',
            email: resolved?.email ?? null,
            studio: 'odi',
            workType: 'none',
            surface: 'cloud_web',
            traceId: turnId,
            ...(resolved?.isInternal ? { isInternal: true } : {}),
            ...(resolved?.isSynthetic ? { isSynthetic: true } : {}),
          };
          if (settlement.isCancelled) {
            deps.cloudTracking.trackTurnFinished(actor, {
              turn_id: turnId,
              chat_id: chatId,
              turn_index: 1,
              outcome: 'cancelled',
              is_work_modified: false,
              is_usable_after_turn: false,
              is_work_usable_before_turn: false,
              duration_ms: durationMs,
              tool_call_count: 0,
              tool_failure_count: 0,
              attachment_count: jobAttachments.length,
              ...(jobAttachmentKinds ? { attachment_kinds: jobAttachmentKinds } : {}),
              model_id: jobModelId,
            });
          } else {
            const v2Failure = classifyOdiOrChannelTurnFailure(settlement.error, { platform: jobPlatform });
            deps.cloudTracking.trackTurnFinished(actor, {
              turn_id: turnId,
              chat_id: chatId,
              turn_index: 1,
              outcome: 'failure',
              failure_stage: v2Failure.stage,
              failure_code: v2Failure.code,
              failure_category: v2Failure.category,
              is_work_modified: false,
              is_usable_after_turn: false,
              is_work_usable_before_turn: false,
              duration_ms: durationMs,
              tool_call_count: 0,
              tool_failure_count: 0,
              attachment_count: jobAttachments.length,
              ...(jobAttachmentKinds ? { attachment_kinds: jobAttachmentKinds } : {}),
              model_id: jobModelId,
            });
          }
        }
        return;
      }

      const res = settlement.result;
      if (!res) return;
      if (res.state === 'failed') {
        const promFailure = classifyChannelTurnJobFailure(res.error ?? 'Channel turn failed', {
          platform: jobPlatform,
        });
        recordChannelTurnJobTerminal({
          platform: jobPlatform,
          outcome: promFailure.outcome,
          failureCode: promFailure.failureCode,
          durationSeconds: durationSec,
        });
        logChannelStructured('warn', {
          component: 'channels-bridge',
          event: 'channel_turnjob_terminal',
          platform: jobPlatform,
          channel_id: job.channelId,
          workspace_id: job.workspaceId,
          job_id: job.id,
          outcome: promFailure.outcome,
          failure_code: promFailure.failureCode,
          error_code: promFailure.errorCode,
          duration_ms: durationMs,
        });
      } else if (res.state === 'cancelled') {
        recordChannelTurnJobTerminal({
          platform: jobPlatform,
          outcome: 'cancelled',
          failureCode: 'user_cancelled',
          durationSeconds: durationSec,
        });
        logChannelStructured('info', {
          component: 'channels-bridge',
          event: 'channel_turnjob_terminal',
          platform: jobPlatform,
          channel_id: job.channelId,
          workspace_id: job.workspaceId,
          job_id: job.id,
          outcome: 'cancelled',
          failure_code: 'user_cancelled',
          duration_ms: durationMs,
        });
      } else {
        recordChannelTurnJobTerminal({
          platform: jobPlatform,
          outcome: 'completed',
          failureCode: 'none',
          durationSeconds: durationSec,
        });
      }

      if (!settlement.skipTrackingV2 && deps.cloudTracking) {
        const resolved = deps.resolveTrackingActor
          ? await deps.resolveTrackingActor(payload.owner).catch(() => {
              // fail-open: tracking actor enrichment falls back to payload owner on lookup error.
              return null;
            })
          : null;
        const actor: V2ServerActorContext = {
          accountId: resolved?.accountId ?? payload.owner.appUserId ?? payload.owner.ownerId,
          workspaceId: resolved?.workspaceId ?? payload.owner.externalWorkspaceId ?? null,
          workspaceType: resolved?.workspaceType ?? 'personal',
          email: resolved?.email ?? null,
          studio: 'odi',
          workType: 'none',
          surface: 'cloud_web',
          traceId: turnId,
          ...(resolved?.isInternal ? { isInternal: true } : {}),
          ...(resolved?.isSynthetic ? { isSynthetic: true } : {}),
        };
        if (res.state === 'failed') {
          const v2Failure = classifyOdiOrChannelTurnFailure(res.error ?? 'Channel turn failed', {
            platform: jobPlatform,
          });
          deps.cloudTracking.trackTurnFinished(actor, {
            turn_id: turnId,
            chat_id: chatId,
            turn_index: 1,
            outcome: 'failure',
            failure_stage: v2Failure.stage,
            failure_code: v2Failure.code,
            failure_category: v2Failure.category,
            is_work_modified: false,
            is_usable_after_turn: false,
            is_work_usable_before_turn: false,
            duration_ms: durationMs,
            tool_call_count: 0,
            tool_failure_count: 0,
            attachment_count: jobAttachments.length,
            ...(jobAttachmentKinds ? { attachment_kinds: jobAttachmentKinds } : {}),
            model_id: jobModelId,
          });
        } else if (res.state === 'cancelled') {
          deps.cloudTracking.trackTurnFinished(actor, {
            turn_id: turnId,
            chat_id: chatId,
            turn_index: 1,
            outcome: 'cancelled',
            is_work_modified: false,
            is_usable_after_turn: false,
            is_work_usable_before_turn: false,
            duration_ms: durationMs,
            tool_call_count: 0,
            tool_failure_count: 0,
            attachment_count: jobAttachments.length,
            ...(jobAttachmentKinds ? { attachment_kinds: jobAttachmentKinds } : {}),
            model_id: jobModelId,
          });
        } else {
          deps.cloudTracking.trackTurnFinished(actor, {
            turn_id: turnId,
            chat_id: chatId,
            turn_index: 1,
            outcome: 'success',
            is_work_modified: res.artifacts.length > 0,
            is_usable_after_turn: res.artifacts.length > 0,
            is_work_usable_before_turn: false,
            duration_ms: durationMs,
            tool_call_count: 0,
            tool_failure_count: 0,
            attachment_count: jobAttachments.length,
            ...(jobAttachmentKinds ? { attachment_kinds: jobAttachmentKinds } : {}),
            model_id: jobModelId,
          });
        }
      }
    };
    const finalizeOutbound = (outbound: OutboundChannelMessage): OutboundChannelMessage =>
      rewriteOutboundChannelMessageForMergedSite(outbound, routerDeps.mergedSiteBase, routerDeps.publicOrigin);
    const ensureOdiWorkspaceLink = (outbound: OutboundChannelMessage): OutboundChannelMessage =>
      finalizeOutbound(
        payload.kind === 'pa_start_async' && !outbound.contextMeta?.billingAlert
          ? ensureOdiWorkspaceLinkForOrigin(routerDeps.publicOrigin, event.text, outbound)
          : outbound,
      );

    const checkApproval = async () => {
      if (approvalCtx && (SYNTHETIC_TURN_CHANNEL_IDS.has(job.channelId) || !routerDeps.store?.getByIdPublic
        || originSenderId !== approvalCtx.senderId
        || !await validateLiveChannelAccess(job.channelId, originSenderId, binding))) {
        throw new CloudError('FORBIDDEN', 'Channel access revoked', {
          status: 403, details: { errorCode: 'CHANNEL_ACCESS_REVOKED' },
        });
      }
    };
    const isStopCommand = payload.kind === 'abort_turn' || payload.kind === 'pa_stop_session';
    if (!isStopCommand && !(await validateLiveChannelAccess(job.channelId, originSenderId, binding))) {
      logChannelStructured('warn', {
        component: 'channels-bridge',
        event: 'channel_turnjob_access_revoked',
        platform: jobPlatform,
        channel_id: job.channelId,
        workspace_id: job.workspaceId,
        job_id: job.id,
        reason: 'channel_access_revoked',
      });
      logger?.warn('Turn job dropped because channel or sender access was revoked', {
        jobId: job.id,
        channelId: job.channelId,
        kind: payload.kind,
      });
      await turnJobs.failJob?.(job.id, 'channel_access_revoked');
      return;
    }

    if (authorizeActor) {
      const authz = await authorizeActor(payload.owner, event, requiredActionForJob(payload));
      if (!authz.allowed) {
        const reason = authz.reason ?? 'forbidden';
        logChannelStructured('warn', {
          component: 'channels-bridge',
          event: 'channel_turnjob_access_denied',
          platform: jobPlatform,
          channel_id: job.channelId,
          workspace_id: job.workspaceId,
          job_id: job.id,
          error_code: reason === 'owner_only' ? 'DEPLOY_OWNER_ONLY' : 'WORKSPACE_WRITE_FORBIDDEN',
          reason,
        });
        await turnJobs.failJob?.(job.id, reason);
        if (hasCallback && inboundCtx) {
          const workspaceName = await resolveChannelWorkspaceName(routerDeps.store, job.channelId);
          const forbiddenOutbound: OutboundChannelMessage = attachCallbackInteractionMeta(
            ensureOdiWorkspaceLink(buildChannelErrorOutbound({
              platform: inboundCtx.platform,
              chatId: inboundCtx.chatId,
              threadId: inboundCtx.threadId,
              replyToMessageId: inboundCtx.messageId,
              isZh: isChinesePrompt(promptText),
              publicOrigin: routerDeps.publicOrigin,
              workspaceName,
              code: reason === 'owner_only' ? 'DEPLOY_OWNER_ONLY' : 'WORKSPACE_WRITE_FORBIDDEN',
              httpStatus: 403,
              contextMeta: inboundCtx.contextMeta,
            })),
            inboundCtx, privateTurn,
          );
          await turnJobs.enqueueCallback?.({
            deliveryId: `cb-${job.id}`,
            jobId: job.id,
            channelId: job.channelId,
            platform: inboundCtx.platform,
            ...(originSenderId ? { originSenderId } : {}),
            payload: forbiddenOutbound,
          });
        }
        return;
      }
    }

    try {
      switch (payload.kind) {
        case 'run_turn': {
          const result = await withJobHeartbeat(job.id, () =>
            runWithChannelTurnTracking('channel_job', async () => {
              const initial: ChannelSuperAgentTurnResult = payload.resumeChatId
                ? {
                    chatId: payload.resumeChatId,
                    state: 'running',
                    assistantText: '',
                    artifacts: [],
                    approvals: [],
                  }
                : await runner.runTurn(payload.owner, {
                    channelId: payload.input.channelId,
                    chatId: payload.input.chatId,
                    title: payload.input.title,
                    text: payload.input.text,
                    hiddenInstructions: payload.input.hiddenInstructions,
                    requestId: payload.input.requestId,
                    model: payload.input.model,
                    paidGenerationPolicy: payload.input.paidGenerationPolicy,
                    ...(payload.input.attachments?.length ? { attachments: payload.input.attachments } : {}),
                  });
              if (inboundCtx && initial.chatId && initial.state === 'running') {
                await routerDeps.store.upsertSession({
                  channelId: job.channelId,
                  externalThreadKey: inboundCtx.threadKey,
                  externalChatId: inboundCtx.chatId,
                  externalSenderId: inboundCtx.senderId,
                  externalSenderName: inboundCtx.senderName ?? null,
                  superAgentChatId: initial.chatId,
                  contextMeta: sanitizeSessionContextMeta(inboundCtx.contextMeta),
                }).catch(() => {
                  // fail-open: session pointer persistence must not cancel the worker turn.
                });
              }
              return waitForTerminalTurn(
                payload.owner,
                initial,
                job.channelId,
                originSenderId,
                async () => {
                  await turnJobs.heartbeat?.(job.id);
                },
              );
            }),
          );
          if (!(await validateLiveChannelAccess(job.channelId, originSenderId, binding))) {
            await turnJobs.failJob?.(job.id, 'channel_access_revoked');
            return;
          }
          if (inboundCtx) {
            await routerDeps.store.upsertSession({
              channelId: job.channelId,
              externalThreadKey: inboundCtx.threadKey,
              externalChatId: inboundCtx.chatId,
              externalSenderId: inboundCtx.senderId,
              externalSenderName: inboundCtx.senderName ?? null,
              superAgentChatId: result.chatId,
              contextMeta: sanitizeSessionContextMeta(inboundCtx.contextMeta),
            }).catch(() => {
              // fail-open: session pointer update is non-fatal before callback enqueue.
            });
            const outbound = attachCallbackInteractionMeta(
              finalizeOutbound(await formatDirectTurnResult(routerDeps, payload.owner, event, result, false)),
              inboundCtx, privateTurn,
            );
            await turnJobs.enqueueCallback?.({
              deliveryId: `cb-${job.id}`,
              jobId: job.id,
              channelId: job.channelId,
              platform: inboundCtx.platform,
              ...(originSenderId ? { originSenderId } : {}),
              payload: outbound,
            });
          }
          await turnJobs.completeJob?.(job.id, result);
          // Receipt delivery is best effort and must never hold the result or job lease.
          if (inboundCtx) await notifyFeishuUsage(routerDeps, payload.owner, event, result);
          // The durable channel job owns the single `turn_finished` for external-channel turns;
          // nested Super Agent turn tracking is suppressed via the `channel_job` tracking scope.
          await recordTurnJobSettlement({ result });
          return;
        }
        case 'upload_attachment': {
          if (!runner.uploadAttachment) {
            throw new Error('Attachment upload is unavailable on this API consumer');
          }
          const bytes = decodeTurnJobBytes(payload.input.bytesBase64, MAX_TURN_JOB_MEDIA_BYTES);
          const uploaded = await runner.uploadAttachment(payload.owner, {
            ...(payload.input.chatId ? { chatId: payload.input.chatId } : {}),
            filename: payload.input.filename,
            mimeType: payload.input.mimeType,
            bytes,
          });
          await turnJobs.completeJob?.(job.id, uploaded);
          return;
        }
        case 'abort_turn': {
          await runner.stopTurn(payload.owner, payload.chatId);
          await turnJobs.completeJob?.(job.id, true);
          return;
        }
        case 'get_chat': {
          const result = await runner.getChat(payload.owner, payload.chatId);
          await turnJobs.completeJob?.(job.id, result);
          return;
        }
        case 'answer_approval': {
          const result = await withJobHeartbeat(job.id, async () => {
            await checkApproval();
            const initial: ChannelSuperAgentTurnResult = payload.resumeChatId
              ? { chatId: payload.resumeChatId, state: 'running', assistantText: '', artifacts: [], approvals: [] }
              : await runner.answerApproval(payload.owner, payload.chatId, payload.approvalId, payload.approved);
            return approvalCtx ? waitForTerminalTurn(payload.owner, initial, job.channelId, originSenderId,
              () => turnJobs.heartbeat?.(job.id), binding) : initial;
          });
          await checkApproval();
          const source = approvalCtx
            ? await approvalSource(routerDeps, event, payload.chatId, payload.approvalId) : event;
          if (approvalCtx) {
            const outbound = attachCallbackInteractionMeta(
              finalizeOutbound(await formatDirectTurnResult(routerDeps, payload.owner, source, result, false)),
              approvalCtx, true,
            );
            await checkApproval();
            await turnJobs.enqueueCallback?.({
              deliveryId: `cb-${job.id}`, jobId: job.id, channelId: job.channelId,
              platform: approvalCtx.platform, originSenderId, payload: outbound,
            });
          }
          await turnJobs.completeJob?.(job.id, result);
          if (approvalCtx && payload.approved) {
            await notifyFeishuUsage(routerDeps, payload.owner, source, result, undefined, {
              senderId: approvalCtx.senderId, bindingId: approvalCtx.contextMeta?.ownerBindingId,
            });
          }
          return;
        }
        case 'deploy_publish': {
          if (!deploy) throw new Error('Deploy adapter is not configured');
          const result = await deploy.publishProject(payload.owner, payload.input);
          await turnJobs.completeJob?.(job.id, result);
          return;
        }
        case 'deploy_status': {
          if (!deploy) throw new Error('Deploy adapter is not configured');
          const result = await deploy.getPublicationStatus(payload.owner, payload.input);
          await turnJobs.completeJob?.(job.id, result);
          return;
        }
        case 'deploy_stop': {
          if (!deploy) throw new Error('Deploy adapter is not configured');
          const result = await deploy.stopPublication(payload.owner, payload.input);
          await turnJobs.completeJob?.(job.id, result);
          return;
        }
        case 'pa_list_sessions': {
          const result = await sessions.listSessions(payload.owner);
          await turnJobs.completeJob?.(job.id, result);
          return;
        }
        case 'pa_inspect_session': {
          const result = await sessions.inspectSession(payload.owner, payload.chatId);
          await turnJobs.completeJob?.(job.id, result);
          return;
        }
        case 'pa_search_sessions': {
          const result = await sessions.searchSessions(payload.owner, payload.query);
          await turnJobs.completeJob?.(job.id, result);
          return;
        }
        case 'pa_create_and_run': {
          const result = await withJobHeartbeat(job.id, () =>
            runWithChannelTurnTracking('channel_job', () =>
              sessions.createAndRunSession(payload.owner, payload.input),
            ),
          );
          if (!(await validateLiveChannelAccess(job.channelId, originSenderId, binding))) {
            await turnJobs.failJob?.(job.id, 'channel_access_revoked');
            return;
          }
          await turnJobs.completeJob?.(job.id, result);
          return;
        }
        case 'pa_send_to_session': {
          const result = await withJobHeartbeat(job.id, () =>
            runWithChannelTurnTracking('channel_job', () =>
              sessions.sendToSession(payload.owner, payload.input),
            ),
          );
          if (!(await validateLiveChannelAccess(job.channelId, originSenderId, binding))) {
            await turnJobs.failJob?.(job.id, 'channel_access_revoked');
            return;
          }
          await turnJobs.completeJob?.(job.id, result);
          return;
        }
        case 'pa_start_async': {
          const result = await withJobHeartbeat(job.id, () => runWithChannelTurnTracking('channel_job', async () => {
            if (inboundCtx && (payload.resumeChatId ?? payload.input.chatId)) {
              await routerDeps.store.upsertSession({
                channelId: job.channelId,
                externalThreadKey: inboundCtx.threadKey,
                externalChatId: inboundCtx.chatId,
                externalSenderId: inboundCtx.senderId,
                externalSenderName: inboundCtx.senderName ?? null,
                superAgentChatId: PERSONAL_AGENT_SESSION_ID,
                contextMeta: {
                  ...sanitizeSessionContextMeta(inboundCtx.contextMeta),
                  routingMode: 'personal_agent',
                  activeWorkerChatId: payload.resumeChatId ?? payload.input.chatId,
                },
              }).catch(() => {
                // fail-open: session pointer persistence must not cancel the worker turn.
              });
            }
            if (!(await validateLiveChannelAccess(job.channelId, originSenderId, binding))) {
              throw new CloudError('FORBIDDEN', 'Channel access revoked', { status: 403 });
            }
            let current: ChannelSuperAgentTurnResult = payload.resumeChatId
              ? await waitForTerminalTurn(
                  payload.owner,
                  {
                    chatId: payload.resumeChatId,
                    state: 'running',
                    assistantText: '',
                    artifacts: [],
                    approvals: [],
                  },
                  job.channelId,
                  originSenderId,
                  async () => {
                    await turnJobs.heartbeat?.(job.id);
                  }, binding,
                )
              : payload.input.chatId
                ? await sessions.sendToSession(payload.owner, {
                    ...payload.input,
                    chatId: payload.input.chatId,
                  })
                : await sessions.createAndRunSession(payload.owner, payload.input);
            if (current.state === 'running') {
              current = await waitForTerminalTurn(
                payload.owner,
                current,
                job.channelId,
                originSenderId,
                async () => {
                  await turnJobs.heartbeat?.(job.id);
                }, binding,
              );
            }
            return current;
          }));

          if (!(await validateLiveChannelAccess(job.channelId, originSenderId, binding))) {
            await turnJobs.failJob?.(job.id, 'channel_access_revoked');
            return;
          }

          if (inboundCtx) {
            const sanitized = sanitizeSessionContextMeta(inboundCtx.contextMeta);
            const contextMeta: Record<string, unknown> = {
              ...sanitized,
              routingMode: 'personal_agent',
              activeWorkerChatId: result.chatId,
            };
            await routerDeps.store.upsertSession({
              channelId: job.channelId,
              externalThreadKey: inboundCtx.threadKey,
              externalChatId: inboundCtx.chatId,
              externalSenderId: inboundCtx.senderId,
              externalSenderName: inboundCtx.senderName ?? null,
              superAgentChatId: PERSONAL_AGENT_SESSION_ID,
              contextMeta,
            }).catch(() => {
              // fail-open: session pointer update is non-fatal before callback enqueue.
            });
            const outbound = attachCallbackInteractionMeta(
              ensureOdiWorkspaceLink(
                await formatDirectTurnResult(routerDeps, payload.owner, event, result, false),
              ),
              inboundCtx, privateTurn,
            );
            if (!(await validateLiveChannelAccess(job.channelId, originSenderId, binding))) {
              await turnJobs.failJob?.(job.id, 'channel_access_revoked');
              return;
            }
            await turnJobs.enqueueCallback?.({
              deliveryId: `cb-${job.id}`,
              jobId: job.id,
              channelId: job.channelId,
              platform: inboundCtx.platform,
              ...(originSenderId ? { originSenderId } : {}),
              payload: outbound,
            });
          }
          await turnJobs.completeJob?.(job.id, result);
          await recordTurnJobSettlement({ result });
          return;
        }
        case 'pa_stop_session': {
          await sessions.stopSession(payload.owner, payload.chatId);
          await turnJobs.completeJob?.(job.id, true);
          return;
        }
        case 'pa_answer_approval': {
          const result = await withJobHeartbeat(job.id, async () => {
            await checkApproval();
            return sessions.answerSessionApproval(
              payload.owner,
              payload.chatId,
              payload.approvalId,
              payload.accepted,
            );
          });
          await checkApproval();
          await turnJobs.completeJob?.(job.id, result);
          return;
        }
        case 'pa_rename_session': {
          const result = await sessions.renameSession(payload.owner, payload.chatId, payload.title);
          await turnJobs.completeJob?.(job.id, result);
          return;
        }
      }
    } catch (error) {
      const detailCode = extractErrorDetailCode(error);
      if (detailCode === 'CHANNEL_ACCESS_REVOKED') {
        logChannelStructured('warn', {
          component: 'channels-bridge',
          event: 'channel_turnjob_access_revoked',
          platform: jobPlatform,
          channel_id: job.channelId,
          workspace_id: job.workspaceId,
          job_id: job.id,
          reason: 'channel_access_revoked',
        });
        await turnJobs.failJob?.(job.id, 'channel_access_revoked');
        return;
      }
      if (detailCode === 'TURN_STILL_RUNNING' && payload.kind === 'answer_approval' && approvalCtx) {
        await turnJobs.requeueJob?.(job.id, {
          payload: { ...payload, resumeChatId: extractErrorChatId(error) ?? payload.chatId },
        });
        return;
      }
      if (detailCode === 'TURN_STILL_RUNNING' && (payload.kind === 'run_turn' || payload.kind === 'pa_start_async')) {
        const resumeChatId = extractErrorChatId(error)
          ?? payload.resumeChatId
          ?? deriveDeterministicChatId(payload.input.chatId, payload.input.requestId);
        await Promise.resolve(
          turnJobs.requeueJob?.(job.id, {
            payload: resumeChatId ? { ...payload, resumeChatId } : payload,
          }),
        ).catch(() => {
          // fail-open: if requeue fails during shutdown, lease expiry will recover the job.
        });
        return;
      }
      const errMsg = error instanceof Error ? error.message : String(error);
      logger?.warn('Turn job execution failed', { jobId: job.id, kind: payload.kind, error: errMsg });
      const effectiveError = detailCode === 'TURN_POLL_TIMEOUT' && isCallbackEligible
        ? ensureTimeoutErrorWithChatId(
            error,
            payload.resumeChatId
              ?? deriveDeterministicChatId(payload.input.chatId, payload.input.requestId)
              ?? job.id,
          )
        : error;
      const canNotifyFailure = hasCallback && inboundCtx
        ? await validateLiveChannelAccess(job.channelId, originSenderId, binding).catch(() => {
            // Never forward a private error when ownership cannot be checked.
            return !privateTurn;
          })
        : false;
      if (hasCallback && inboundCtx && canNotifyFailure) {
        const workspaceName = await resolveChannelWorkspaceName(routerDeps.store, job.channelId);
        const failOutbound: OutboundChannelMessage = attachCallbackInteractionMeta(
          ensureOdiWorkspaceLink(buildChannelErrorOutbound({
            platform: inboundCtx.platform, chatType: inboundCtx.chatType,
            chatId: inboundCtx.chatId,
            threadId: inboundCtx.threadId,
            replyToMessageId: inboundCtx.messageId,
            isZh: isChinesePrompt(promptText),
            publicOrigin: routerDeps.publicOrigin,
            workspaceName,
            error: effectiveError,
            contextMeta: inboundCtx.contextMeta,
          })),
          inboundCtx, privateTurn,
        );
        await prepareFeishuBillingAlert(routerDeps, payload.owner, event, failOutbound);
        await turnJobs.enqueueCallback?.({
          deliveryId: `cb-${job.id}`,
          jobId: job.id,
          channelId: job.channelId,
          platform: inboundCtx.platform,
          ...(originSenderId ? { originSenderId } : {}),
          payload: failOutbound,
        });
      }
      await turnJobs.failJob?.(job.id, errMsg);
      await recordTurnJobSettlement({
        error: effectiveError,
        skipTrackingV2: isExpectedPreTurnRejectionError(effectiveError, { platform: jobPlatform }),
      });
    }
  };
}
