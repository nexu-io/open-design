/**
 * Channel & Personal Agent Super Agent turn bridge helpers.
 *
 * Extracted from `gateway/cloud-bridge.ts` so channel turn orchestration,
 * progress humanization, attachment uploads, and managed session summaries
 * stay modular, strict-typechecked, and free of duplicated mapping logic.
 */
import { isClientRequestId } from '../../gateway/request-uuid.ts';
import type { AmrPilotSession } from '../auth/amr-pilot-auth.ts';
import { CloudError } from '../contracts/errors.ts';
import { isCloudDataOwner, type CloudDataOwner } from '../../shared/cloud-data-dir.ts';
import type { CloudTrackingBridgeActor } from '../../shared/cloud-tracking-bridge.ts';
import type { ManagedSessionDetail, ManagedSessionProjectKind, ManagedSessionSummary } from '../../shared/personal-agent.ts';
import type { SuperAgentChat, SuperAgentChatSummary, SuperAgentResourceAttachment } from '../../shared/super-agent.ts';
import type { CloudChannelBridgePort } from './cloud-adapters.ts';
import { humanizeWorkerStep, isChinesePrompt } from './interaction.ts';
import type { ChannelSuperAgentTurnResult, ChannelUploadedAttachment } from './types.ts';

export const CHANNEL_TURN_WAIT_TIMEOUT_MS = 35 * 60_000;
const CHANNEL_TURN_POLL_INTERVAL_MS = 600;

export interface ChannelSuperAgentTurnInput {
  text: string;
  hiddenInstructions?: string;
  requestId: string;
  model?: string;
  paidGenerationPolicy?: 'auto' | 'ask' | 'forbid';
  attachments?: SuperAgentResourceAttachment[];
  interactionTrack: 'direct';
  supportsChoiceCard: false;
}

export interface ChannelSuperAgentConversationManagerPort {
  get(chatId: string): Promise<SuperAgentChat>;
  list(): Promise<SuperAgentChatSummary[]>;
  start(chatId: string, input: ChannelSuperAgentTurnInput, runtime: unknown): Promise<SuperAgentChat>;
  createAndStart(
    meta: { title: string; requestId?: string },
    input: ChannelSuperAgentTurnInput,
    runtime: unknown,
  ): Promise<SuperAgentChat>;
  saveUploadedFile(
    name: string,
    bytes: Buffer,
    mimeType: string,
    relativePath?: string,
    chatId?: string,
  ): Promise<ChannelUploadedAttachment>;
  stop(
    chatId: string,
    reason: string | undefined,
    state: 'cancelled',
    options: { userCancelled: boolean },
  ): Promise<unknown>;
  answer(chatId: string, approvalId: string, accepted: boolean, remember: boolean): Promise<unknown>;
  update(chatId: string, patch: { title: string }): Promise<unknown>;
}

function findLastUserMessageIndex(messages: SuperAgentChat['messages']): number {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i]?.role === 'user') return i;
  }
  return -1;
}

export function mapChatToTurnResult(chat: SuperAgentChat): ChannelSuperAgentTurnResult {
  const lastUserIdx = findLastUserMessageIndex(chat.messages);
  const lastUserMsg = lastUserIdx >= 0 ? chat.messages[lastUserIdx] : undefined;
  const assistantText = chat.messages
    .slice(lastUserIdx + 1)
    .filter((m) => m.role === 'assistant' && m.text.trim().length > 0)
    .map((m) => m.text.trim())
    .join('\n\n')
    .trim();
  const turnMotionExportJobIds = Array.isArray(lastUserMsg?.motionExportJobIds)
    ? lastUserMsg.motionExportJobIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
    : [];
  return {
    chatId: chat.id,
    state: chat.state,
    assistantText,
    error: chat.error,
    ...(lastUserMsg?.id ? { turnUserMessageId: lastUserMsg.id } : {}),
    ...(typeof lastUserMsg?.createdAt === 'number' && Number.isFinite(lastUserMsg.createdAt)
      ? { turnStartedAt: lastUserMsg.createdAt }
      : {}),
    ...(turnMotionExportJobIds.length > 0 ? { turnMotionExportJobIds } : {}),
    artifacts: chat.artifacts.map((art) => ({
      id: art.id,
      kind: art.kind,
      title: art.title,
      projectId: art.projectId,
      assetId: art.assetId,
      versionId: art.versionId,
      sessionId: art.sessionId,
      jobId: art.jobId,
      ...(art.archiveAssetId ? { archiveAssetId: art.archiveAssetId } : {}),
      ...(art.archiveVersionId ? { archiveVersionId: art.archiveVersionId } : {}),
      ...(art.exportAvailable !== undefined ? { exportAvailable: art.exportAvailable } : {}),
      ...(art.originTurnMessageId ? { originTurnMessageId: art.originTurnMessageId } : {}),
      ...(typeof art.updatedAt === 'number' && Number.isFinite(art.updatedAt) ? { updatedAt: art.updatedAt } : {}),
      filePath: art.filePath,
      rootKey: art.rootKey,
      url: art.url,
      previewUrl: art.previewUrl,
      downloadUrl: art.downloadUrl,
      mimeType: art.mimeType,
      width: art.width,
      height: art.height,
      durationSec: art.durationSec,
    })),
    approvals: (chat.approvals ?? []).map((a) => ({
      id: a.id,
      title: a.title,
      target: a.target,
      estimatedCredits: a.estimatedCredits,
    })),
  };
}

function mapArtifactProjectKind(kind: string): ManagedSessionProjectKind | undefined {
  if (kind === 'game-project') return 'game';
  if (kind === 'design-project') return 'design';
  if (kind === 'motion-project') return 'motion';
  return undefined;
}

function summarizeManagedChat(chat: SuperAgentChat): ManagedSessionSummary {
  let latestProjectArt: SuperAgentChat['artifacts'][number] | undefined;
  for (let i = chat.artifacts.length - 1; i >= 0; i -= 1) {
    const candidate = chat.artifacts[i];
    if (candidate && mapArtifactProjectKind(candidate.kind) && candidate.projectId) {
      latestProjectArt = candidate;
      break;
    }
  }
  const latestArt = latestProjectArt ?? chat.artifacts.at(-1);
  let lastMsg: SuperAgentChat['messages'][number] | undefined;
  for (let i = chat.messages.length - 1; i >= 0; i -= 1) {
    const candidate = chat.messages[i];
    if (candidate && (candidate.role === 'assistant' || candidate.role === 'user') && candidate.text.trim().length > 0) {
      lastMsg = candidate;
      break;
    }
  }
  const projectKind = latestArt ? mapArtifactProjectKind(latestArt.kind) : undefined;
  const lastUserIdx = findLastUserMessageIndex(chat.messages);
  const lastUserMsg = lastUserIdx >= 0 ? chat.messages[lastUserIdx] : undefined;
  const turnExportJobIds = Array.isArray(lastUserMsg?.motionExportJobIds)
    ? lastUserMsg.motionExportJobIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
    : [];
  const hasPendingExport = turnExportJobIds.length > 0 && turnExportJobIds.some((jobId) =>
    !chat.artifacts.some(
      (art) => art.kind === 'motion-export' && art.jobId === jobId && art.exportAvailable !== false,
    ),
  );
  return {
    chatId: chat.id,
    ...(chat.intent ? { intent: chat.intent } : {}),
    ...(chat.projectKind === 'design' || chat.projectKind === 'game' || chat.projectKind === 'motion'
      ? { projectKind: chat.projectKind }
      : {}),
    title: chat.title || 'Untitled session',
    state: chat.state,
    updatedAt: new Date(chat.updatedAt || Date.now()).toISOString(),
    messageCount: chat.messages.filter((m) => m.role !== 'tool' && m.role !== 'reasoning').length,
    artifactCount: chat.artifacts.length,
    pendingApprovalCount: chat.approvals?.length ?? 0,
    ...(latestArt?.title ? { latestArtifactTitle: latestArt.title } : {}),
    ...(projectKind && latestArt?.projectId ? { latestProjectKind: projectKind, latestProjectId: latestArt.projectId } : {}),
    ...(lastMsg ? { previewText: lastMsg.text.replace(/\s+/g, ' ').trim().slice(0, 140) } : {}),
    ...(hasPendingExport ? { hasPendingExport: true } : {}),
  };
}

export function createCloudChannelBridgeMethods(deps: {
  isClosing: () => boolean;
  resolveOwnerSessionContext: (
    owner: CloudDataOwner,
    session?: AmrPilotSession,
  ) => Promise<{
    directory: string;
    manager: ChannelSuperAgentConversationManagerPort;
    createRuntime: () => unknown;
  }>;
  ensureOwnerTrackingActor: (owner: CloudDataOwner, dir: string) => Promise<CloudTrackingBridgeActor | undefined>;
  runWithTrackingActor: <T>(
    actor: CloudTrackingBridgeActor | undefined,
    dir: string,
    fn: () => Promise<T>,
  ) => Promise<T>;
  digestChat: (chat: SuperAgentChat) => string;
  pollTimeoutMs?: number;
  pollIntervalMs?: number;
}): Required<Omit<CloudChannelBridgePort, 'readModelFile'>> {
  const pollTimeoutMs = Math.max(10, deps.pollTimeoutMs ?? CHANNEL_TURN_WAIT_TIMEOUT_MS);
  const pollIntervalMs = Math.max(5, deps.pollIntervalMs ?? CHANNEL_TURN_POLL_INTERVAL_MS);

  const extractDetailErrorCode = (error: unknown): string | undefined => {
    if (error instanceof CloudError && error.details && typeof error.details.errorCode === 'string') {
      return error.details.errorCode;
    }
    return undefined;
  };

  const assertAcceptingOwner = (owner: CloudDataOwner) => {
    if (deps.isClosing()) throw new CloudError('SERVICE_UNAVAILABLE', 'The server is shutting down');
    if (!isCloudDataOwner(owner)) throw new CloudError('INVALID_ARGUMENT', 'Invalid workspace');
  };

  const pollUntilSettled = async (
    manager: ChannelSuperAgentConversationManagerPort,
    chatId: string,
    isZh: boolean,
    emitStep?: (step?: string, note?: string) => Promise<void> | void,
  ): Promise<ChannelSuperAgentTurnResult> => {
    const deadline = Date.now() + pollTimeoutMs;
    let seenMsgCount = -1;
    while (!deps.isClosing() && Date.now() < deadline) {
      const current = await manager.get(chatId);
      if (emitStep && Array.isArray(current.messages)) {
        if (seenMsgCount < 0) seenMsgCount = findLastUserMessageIndex(current.messages) + 1;
        if (current.messages.length > seenMsgCount) {
          const freshMsgs = current.messages.slice(seenMsgCount);
          seenMsgCount = current.messages.length;
          for (const msg of freshMsgs) {
            const humanized = humanizeWorkerStep({ role: msg.role, text: msg.text ?? '' }, isZh);
            if (!humanized) continue;
            try {
              await emitStep(humanized.step, humanized.note);
            } catch {
              // fail-open: progress callback failures must never disrupt turn settlement.
            }
          }
        }
      }
      if (current.state !== 'running') return mapChatToTurnResult(current);
      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    }

    if (deps.isClosing()) {
      try {
        const finalChat = await manager.get(chatId);
        if (finalChat.state !== 'running') return mapChatToTurnResult(finalChat);
      } catch {
        // fail-open: server is shutting down; surface retryable TURN_STILL_RUNNING below.
      }
      throw new CloudError(
        'SERVICE_UNAVAILABLE',
        `Turn ${chatId} is still running while the server is shutting down.`,
        {
          status: 503,
          retryable: true,
          details: { errorCode: 'TURN_STILL_RUNNING', chatId },
        },
      );
    }

    const finalChat = await manager.get(chatId);
    if (finalChat.state !== 'running') return mapChatToTurnResult(finalChat);
    throw new CloudError(
      'TIMEOUT',
      `Turn ${chatId} is still running after the channel polling deadline.`,
      {
        status: 504,
        retryable: false,
        details: { errorCode: 'TURN_POLL_TIMEOUT', chatId },
      },
    );
  };

  const startOrCreateChannelTurn = async (
    owner: CloudDataOwner,
    session: AmrPilotSession | undefined,
    input: {
      chatId?: string;
      title: string;
      text: string;
      hiddenInstructions?: string;
      requestId: string;
      model?: string;
      paidGenerationPolicy?: 'auto' | 'ask' | 'forbid';
      attachments?: ChannelUploadedAttachment[];
    },
    trackingActor?: CloudTrackingBridgeActor,
  ): Promise<{ started: SuperAgentChat; manager: ChannelSuperAgentConversationManagerPort }> => {
    assertAcceptingOwner(owner);
    const { directory, manager, createRuntime } = await deps.resolveOwnerSessionContext(owner, session);
    const runtime = createRuntime();
    const turnInput: ChannelSuperAgentTurnInput = {
      text: input.text,
      hiddenInstructions: input.hiddenInstructions,
      requestId: input.requestId,
      model: input.model,
      ...(input.paidGenerationPolicy ? { paidGenerationPolicy: input.paidGenerationPolicy } : {}),
      ...(input.attachments?.length
        ? { attachments: input.attachments as unknown as SuperAgentResourceAttachment[] }
        : {}),
      interactionTrack: 'direct',
      supportsChoiceCard: false,
    };
    const resolvedActor = trackingActor ?? (await deps.ensureOwnerTrackingActor(owner, directory));
    const createMeta = {
      title: input.title,
      ...(isClientRequestId(input.requestId) ? { requestId: input.requestId } : {}),
    };
    const started = await deps.runWithTrackingActor(resolvedActor, directory, async () => {
      if (input.chatId) {
        try {
          return await manager.start(input.chatId, turnInput, runtime);
        } catch (error) {
          let existing: SuperAgentChat | null = null;
          try {
            existing = await manager.get(input.chatId);
          } catch {
            // Absent chat is the only case where fallback creation is safe.
            existing = null;
          }
          if (existing) {
            if (existing.state === 'running' || existing.state === 'waiting') {
              throw new CloudError(
                'PROJECT_AGENT_ACTIVE',
                'This task is still running. Wait for it to finish, use /stop, or start a /new task.',
                {
                  status: 409,
                  applied: false,
                  details: { errorCode: 'CHAT_BUSY', chatId: existing.id, state: existing.state },
                },
              );
            }
            throw error;
          }
          if (error instanceof CloudError && error.code === 'SESSION_NOT_FOUND') {
            return manager.createAndStart(createMeta, turnInput, runtime);
          }
          // Legacy managers expose absence as an untyped error; manager.get above confirmed absence.
          return manager.createAndStart(createMeta, turnInput, runtime);
        }
      }
      return manager.createAndStart(createMeta, turnInput, runtime);
    });
    return { started, manager };
  };

  const getChannelSuperAgentChat: Required<CloudChannelBridgePort>['getChannelSuperAgentChat'] = async (
    owner,
    chatId,
  ) => {
    if (!isCloudDataOwner(owner)) return null;
    const { manager } = await deps.resolveOwnerSessionContext(owner);
    try {
      return mapChatToTurnResult(await manager.get(chatId));
    } catch {
      // fail-open: absent or inaccessible chat resolves to null for read probes.
      return null;
    }
  };

  return {
    async runChannelSuperAgentTurn(owner, session, input, trackingActor) {
      const { started, manager } = await startOrCreateChannelTurn(owner, session, input, trackingActor);
      return pollUntilSettled(
        manager,
        started.id,
        isChinesePrompt(input.text),
        input.onProgress ? (step, note) => input.onProgress!(step || note || '') : undefined,
      );
    },

    async startChannelSuperAgentTurnAsync(owner, session, input, onSettled, onProgress, trackingActor) {
      const { started, manager } = await startOrCreateChannelTurn(owner, session, input, trackingActor);
      const isZh = isChinesePrompt(input.text);
      let settledOnce = false;
      const settleOnce = async (result: ChannelSuperAgentTurnResult) => {
        if (settledOnce) return;
        settledOnce = true;
        await onSettled(result).catch(() => {
          // fail-open: caller settlement callback errors are already logged upstream.
        });
      };
      void (async () => {
        try {
          const result = await pollUntilSettled(
            manager,
            started.id,
            isZh,
            onProgress
              ? (step, note) =>
                  onProgress({
                    step: step ?? '',
                    ...(note ? { note } : {}),
                    phase: 'worker',
                  })
              : undefined,
          );
          await settleOnce(result);
        } catch (err) {
          const detailCode = extractDetailErrorCode(err);
          if (detailCode === 'TURN_STILL_RUNNING') {
            // Leave the task open while the server shuts down so it is never falsely finalized.
            return;
          }
          if (detailCode === 'TURN_POLL_TIMEOUT') {
            await settleOnce({
              chatId: started.id,
              state: 'failed',
              assistantText: '',
              error: 'This task is still running after the 35-minute wait window. Continue monitoring it in OpenDesign Web.',
              artifacts: [],
              approvals: [],
            });
            return;
          }
          const fallback = await getChannelSuperAgentChat(owner, started.id);
          if (fallback && fallback.state !== 'running') {
            await settleOnce(fallback);
            return;
          }
          await settleOnce({
            chatId: started.id,
            state: 'failed',
            assistantText: '',
            error: err instanceof Error ? err.message : 'Background task failed.',
            artifacts: [],
            approvals: [],
          });
        }
      })().catch(async (err) => {
        await settleOnce({
          chatId: started.id,
          state: 'failed',
          assistantText: '',
          error: err instanceof Error ? err.message : 'Background task failed.',
          artifacts: [],
          approvals: [],
        });
      });
      return { chatId: started.id, state: started.state };
    },

    async uploadChannelSuperAgentAttachment(owner, input) {
      assertAcceptingOwner(owner);
      const { manager } = await deps.resolveOwnerSessionContext(owner);
      return manager.saveUploadedFile(input.filename, input.bytes, input.mimeType, undefined, input.chatId);
    },

    async stopChannelSuperAgentTurn(owner, chatId) {
      if (!isCloudDataOwner(owner)) return;
      const { manager } = await deps.resolveOwnerSessionContext(owner);
      await manager.stop(chatId, undefined, 'cancelled', { userCancelled: true });
    },

    async answerChannelSuperAgentApproval(owner, chatId, approvalId, accepted) {
      assertAcceptingOwner(owner);
      const { manager } = await deps.resolveOwnerSessionContext(owner);
      await manager.answer(chatId, approvalId, accepted, false);
      return pollUntilSettled(manager, chatId, false);
    },

    getChannelSuperAgentChat,

    async listChannelSuperAgentChats(owner) {
      if (!isCloudDataOwner(owner)) return [];
      const { manager } = await deps.resolveOwnerSessionContext(owner);
      const summaries = await manager.list();
      // Prioritize active and most-recently-updated chats so newly dispatched channel turns
      // are never truncated behind older pinned sessions when capping to 40 summaries.
      const prioritized = [...summaries].sort((a, b) => {
        const aActive = a.state === 'running' || a.state === 'waiting' ? 1 : 0;
        const bActive = b.state === 'running' || b.state === 'waiting' ? 1 : 0;
        if (bActive !== aActive) return bActive - aActive;
        return (b.updatedAt || 0) - (a.updatedAt || 0);
      });
      return Promise.all(
        prioritized.slice(0, 40).map(async (s) => {
          try {
            return summarizeManagedChat(await manager.get(s.id));
          } catch {
            // fail-open: fallback to lightweight list summary when full chat hydration fails.
            return {
              chatId: s.id,
              title: s.title || 'Untitled session',
              state: s.state,
              updatedAt: new Date(s.updatedAt || Date.now()).toISOString(),
              messageCount: s.messageCount,
              artifactCount: s.artifactCount,
              pendingApprovalCount: 0,
            } satisfies ManagedSessionSummary;
          }
        }),
      );
    },

    async inspectChannelSuperAgentChat(owner, chatId) {
      if (!isCloudDataOwner(owner)) return null;
      const { manager } = await deps.resolveOwnerSessionContext(owner);
      try {
        const chat = await manager.get(chatId);
        return {
          ...summarizeManagedChat(chat),
          digest: deps.digestChat(chat),
          artifacts: chat.artifacts.map((art) => ({
            id: art.id,
            kind: art.kind,
            title: art.title,
            projectId: art.projectId,
            assetId: art.assetId,
            versionId: art.versionId,
            filePath: art.filePath,
            rootKey: art.rootKey,
            url: art.url,
            previewUrl: art.previewUrl,
            downloadUrl: art.downloadUrl,
            mimeType: art.mimeType,
            width: art.width,
            height: art.height,
            durationSec: art.durationSec,
          })),
          approvals: (chat.approvals ?? []).map((a) => ({
            id: a.id,
            title: a.title,
            target: a.target,
            estimatedCredits: a.estimatedCredits,
          })),
        } satisfies ManagedSessionDetail;
      } catch {
        // fail-open: absent or unreadable chat resolves to null on inspection.
        return null;
      }
    },

    async renameChannelSuperAgentChat(owner, chatId, title) {
      if (!isCloudDataOwner(owner)) return false;
      const { manager } = await deps.resolveOwnerSessionContext(owner);
      try {
        await manager.update(chatId, { title });
        return true;
      } catch {
        // fail-open: missing chat returns false to callers instead of throwing.
        return false;
      }
    },
  };
}
