import { randomUUID } from 'node:crypto';
import {
  RECOMMENDED_SCHEDULE_PRESETS,
  type PersonalAgentActionButton,
  type PersonalAgentArtifactItem,
  type PersonalAgentBriefFeedback,
  type PersonalAgentLinkItem,
  type PersonalAgentMemoryScope,
  type PersonalAgentScheduleCreateInput,
  type PersonalAgentSchedulePatchInput,
  type PersonalAgentSessionActionInput,
  type PersonalAgentStateSnapshot,
  type PersonalAgentToolCallSummary,
} from '../../shared/personal-agent.ts';
import { CloudError } from '../contracts/errors.ts';
import {
  buildSessionActions,
  buildSessionLinks,
  mapArtifactsForMessage,
  toolSessionsControl,
  toolSessionsInspect,
  toolSessionsSend,
  toolWorkspacePublish,
  type PersonalAgentMetaToolContext,
} from './meta-tools.ts';
import type { RuntimeSharedControllerDeps } from './runtime-archive.ts';
import { executeScheduleLocked } from './runtime-reconcile.ts';
import { computeNextRunAt, formatScheduleLabel } from './scheduler.ts';
import { redactSensitiveSecrets, validateMessageId } from './security.ts';
import {
  computePersonalAgentMemoryLimits,
  type PersonalAgentOwner,
  type PersonalAgentRuntimeAuditEvent,
  type PersonalAgentSessionsPort,
} from './types.ts';

export type PersonalAgentStateLocaleOption = {
  locale?: string;
};

export type RuntimeMutationsDeps = RuntimeSharedControllerDeps & {
  sessions: PersonalAgentSessionsPort;
  publicOrigin: string;
  ctxFor: (owner: PersonalAgentOwner) => PersonalAgentMetaToolContext;
};

export function createRuntimeMutations(deps: RuntimeMutationsDeps) {
  const workerSupportDeps = {
    store: deps.store,
    sessions: deps.sessions,
    publicOrigin: deps.publicOrigin,
    withOwnerTurnLock: deps.withOwnerTurnLock,
  };

  async function runSessionAction(
    owner: PersonalAgentOwner,
    chatId: string,
    input: PersonalAgentSessionActionInput,
    opts?: PersonalAgentStateLocaleOption,
  ): Promise<PersonalAgentStateSnapshot> {
    return deps.withOwnerTurnLock(owner, async () => {
      const ctx = deps.ctxFor(owner);
      let title: string | undefined;
      let text = '';
      let toolCalls: PersonalAgentToolCallSummary[] = [];
      let links: PersonalAgentLinkItem[] = buildSessionLinks(chatId, deps.publicOrigin);
      let artifacts: PersonalAgentArtifactItem[] | undefined;
      let actions: PersonalAgentActionButton[] = [];

      if (input.action === 'focus') {
        await deps.store.updateProfile(owner, { activeWorkerChatId: chatId });
        return deps.buildState(owner, { locked: true, locale: opts?.locale });
      } else if (input.action === 'inspect') {
        const res = await toolSessionsInspect(ctx, chatId);
        toolCalls = [res.toolCall];
        if (res.data) {
          title = res.data.title;
          text = res.data.digest.trim() || `State: ${res.data.state} · Messages: ${res.data.messageCount} · Artifacts: ${res.data.artifactCount}`;
          artifacts = mapArtifactsForMessage(res.data.artifacts, text, deps.publicOrigin);
          links = buildSessionLinks(chatId, deps.publicOrigin, artifacts);
          actions = buildSessionActions(chatId, res.data.state, res.data.approvals, Boolean(res.data.latestProjectKind && res.data.latestProjectId));
        } else {
          text = 'Could not load that session.';
        }
      } else if (input.action === 'send') {
        const prompt = input.text?.trim() ?? '';
        const res = await toolSessionsSend(ctx, {
          chatId,
          text: prompt,
          requestId: `pa-${randomUUID().slice(0, 16)}`,
        });
        toolCalls = [res.toolCall];
        text = res.data.assistantText || `Sent message to session (${res.data.state}).`;
        artifacts = mapArtifactsForMessage(res.data.artifacts, text, deps.publicOrigin);
        links = buildSessionLinks(res.data.chatId, deps.publicOrigin, artifacts);
      } else if (input.action === 'stop') {
        const res = await toolSessionsControl(ctx, { chatId, action: 'stop' });
        toolCalls = [res.toolCall];
        title = 'Task stopped';
        text = res.data.message;
      } else if (input.action === 'approve' || input.action === 'reject') {
        const res = await toolSessionsControl(ctx, {
          chatId,
          action: input.action,
          approvalId: input.approvalId,
        });
        toolCalls = [res.toolCall];
        title = res.data.ok
          ? (input.action === 'approve' ? 'Approval granted' : 'Approval rejected')
          : 'Approval check';
        text = res.data.turnResult?.assistantText
          ? `${res.data.message}\n\n${res.data.turnResult.assistantText}`
          : res.data.message;
        artifacts = mapArtifactsForMessage(res.data.turnResult?.artifacts, text, deps.publicOrigin);
        links = buildSessionLinks(chatId, deps.publicOrigin, artifacts);
      } else if (input.action === 'deploy') {
        const res = await toolWorkspacePublish(ctx, { chatId });
        toolCalls = [res.toolCall];
        if (res.data.status === 'published') {
          title = 'Published live';
          text = `Your ${res.data.targetKind} project is live!${res.data.url ? `\n${res.data.url}` : ''}`;
          if (res.data.url) links = [{ label: 'Open live link', url: res.data.url }];
        } else {
          title = 'Publish status';
          text = res.data.message || `Status: ${res.data.status}`;
        }
      }

      await deps.store.appendMessage(owner, {
        role: 'event',
        title,
        text,
        source: { kind: 'worker', workerChatId: chatId },
        toolCalls,
        links,
        ...(artifacts && artifacts.length > 0 ? { artifacts } : {}),
        actions,
        activeWorkerChatId: (await deps.store.getProfile(owner)).activeWorkerChatId,
      });

      return deps.buildState(owner, { locked: true, locale: opts?.locale });
    });
  }

  async function deleteMessage(
    owner: PersonalAgentOwner,
    messageId: string,
    actorSource: PersonalAgentRuntimeAuditEvent['actorSource'] = 'web',
    opts?: PersonalAgentStateLocaleOption,
  ) {
    const cleanId = validateMessageId(messageId);
    return deps.withOwnerTurnLock(owner, async () => {
      const deleted = await deps.store.deleteMessage(owner, cleanId);
      if (!deleted) {
        throw new CloudError('NOT_FOUND', 'Message not found.', { status: 404 });
      }
      await deps.appendAuditBestEffort(owner, {
        action: 'message.delete',
        actorSource,
        targetId: cleanId,
        outcome: 'allowed',
      });
      return deps.buildState(owner, { locked: true, locale: opts?.locale });
    });
  }

  async function listMemories(owner: PersonalAgentOwner) {
    const memories = await deps.store.listMemories(owner);
    return { memories, limits: computePersonalAgentMemoryLimits(memories) };
  }

  async function upsertMemory(
    owner: PersonalAgentOwner,
    input: { scope: PersonalAgentMemoryScope; key: string; content: string },
    opts?: PersonalAgentStateLocaleOption,
  ) {
    return deps.withOwnerTurnLock(owner, async () => {
      const scrubbed = redactSensitiveSecrets(input.content);
      const saved = await deps.store.upsertMemory(owner, { ...input, content: scrubbed.text });
      await deps.appendAuditBestEffort(owner, {
        action: 'memory.upsert',
        actorSource: 'web',
        targetId: saved.id,
        outcome: scrubbed.redactedCount > 0 ? 'redacted' : 'allowed',
        detail: { scope: saved.scope, key: saved.key },
      });
      if (scrubbed.redactedCount > 0) {
        await deps.appendAuditBestEffort(owner, {
          action: 'security.secret_redacted',
          actorSource: 'system',
          targetId: saved.id,
          outcome: 'redacted',
          detail: { surface: 'memory', kinds: scrubbed.kinds, count: scrubbed.redactedCount },
        });
      }
      return deps.buildState(owner, { locked: true, locale: opts?.locale });
    });
  }

  async function deleteMemory(
    owner: PersonalAgentOwner,
    idOrKey: string,
    opts?: PersonalAgentStateLocaleOption,
  ) {
    return deps.withOwnerTurnLock(owner, async () => {
      const deleted = await deps.store.deleteMemory(owner, idOrKey);
      if (deleted) {
        await deps.appendAuditBestEffort(owner, {
          action: 'memory.delete',
          actorSource: 'web',
          targetId: idOrKey.slice(0, 80),
          outcome: 'allowed',
        });
      }
      return deps.buildState(owner, { locked: true, locale: opts?.locale });
    });
  }

  async function createSchedule(
    owner: PersonalAgentOwner,
    input: PersonalAgentScheduleCreateInput,
    opts?: PersonalAgentStateLocaleOption,
  ) {
    return deps.withOwnerTurnLock(owner, async () => {
      const preset = input.presetId
        ? RECOMMENDED_SCHEDULE_PRESETS.find((p) => p.id === input.presetId)
        : undefined;
      if (input.presetId && !preset) {
        throw new CloudError('NOT_FOUND', 'Recommended preset not found.', { status: 404 });
      }
      const cadence = preset?.cadence ?? input.cadence ?? 'daily';
      const title = (preset?.title ?? input.title ?? '').trim();
      const prompt = (preset?.prompt ?? input.prompt ?? title).trim();
      if (!title || !prompt) {
        throw new CloudError('INVALID_ARGUMENT', 'Title and instructions are required.', { status: 400 });
      }
      const created = await deps.store.createSchedule(owner, {
        presetId: preset?.id,
        title,
        description: (preset?.description ?? input.description ?? '').trim(),
        prompt,
        kind: preset?.kind ?? input.kind ?? 'briefing',
        cadence,
        scheduleLabel: (preset?.scheduleLabel ?? input.scheduleLabel ?? formatScheduleLabel(cadence)).trim(),
        status: 'active',
        targetPlatform: input.targetPlatform,
        nextRunAt: computeNextRunAt(cadence, new Date(), true),
      });
      await deps.store.upsertActivity(owner, {
        kind: 'schedule',
        title: `Scheduled: ${created.title}`,
        summary: created.scheduleLabel,
        status: 'completed',
      });
      return deps.buildState(owner, { locked: true, locale: opts?.locale });
    });
  }

  async function updateSchedule(
    owner: PersonalAgentOwner,
    id: string,
    patch: PersonalAgentSchedulePatchInput,
    opts?: PersonalAgentStateLocaleOption,
  ) {
    return deps.withOwnerTurnLock(owner, async () => {
      const nextRunAt = patch.cadence
        ? computeNextRunAt(patch.cadence, new Date(), true)
        : undefined;
      const updated = await deps.store.updateSchedule(owner, id, {
        ...patch,
        ...(patch.cadence && !patch.scheduleLabel ? { scheduleLabel: formatScheduleLabel(patch.cadence) } : {}),
        ...(nextRunAt !== undefined ? { nextRunAt } : {}),
      });
      if (!updated) {
        throw new CloudError('NOT_FOUND', 'Scheduled task not found.', { status: 404 });
      }
      return deps.buildState(owner, { locked: true, locale: opts?.locale });
    });
  }

  async function deleteSchedule(
    owner: PersonalAgentOwner,
    id: string,
    opts?: PersonalAgentStateLocaleOption,
  ) {
    return deps.withOwnerTurnLock(owner, async () => {
      await deps.store.deleteSchedule(owner, id);
      return deps.buildState(owner, { locked: true, locale: opts?.locale });
    });
  }

  async function runScheduleNow(
    owner: PersonalAgentOwner,
    id: string,
    opts?: PersonalAgentStateLocaleOption,
  ) {
    return deps.withOwnerTurnLock(owner, async () => {
      const schedules = await deps.store.listSchedules(owner);
      const target = schedules.find((s) => s.id === id);
      if (!target) {
        throw new CloudError('NOT_FOUND', 'Scheduled task not found.', { status: 404 });
      }
      await executeScheduleLocked(workerSupportDeps, owner, target, { locale: opts?.locale });
      return deps.buildState(owner, { locked: true, locale: opts?.locale });
    });
  }

  async function recordBriefFeedback(
    owner: PersonalAgentOwner,
    briefId: string,
    feedback: PersonalAgentBriefFeedback,
    opts?: PersonalAgentStateLocaleOption,
  ) {
    return deps.withOwnerTurnLock(owner, async () => {
      await deps.store.recordBriefFeedback(owner, briefId, feedback);
      return deps.buildState(owner, { locked: true, locale: opts?.locale });
    });
  }

  async function toggleMessageReaction(
    owner: PersonalAgentOwner,
    messageId: string,
    emoji: string,
    opts?: PersonalAgentStateLocaleOption,
  ) {
    return deps.withOwnerTurnLock(owner, async () => {
      const updated = await deps.store.toggleMessageReaction(owner, messageId, emoji, 'user');
      if (!updated) {
        throw new CloudError('NOT_FOUND', 'Message not found.', { status: 404 });
      }
      return deps.buildState(owner, { locked: true, locale: opts?.locale });
    });
  }

  async function tickDueSchedules(owner: PersonalAgentOwner, now: Date = new Date()) {
    return deps.withOwnerTurnLock(owner, async () => {
      const profile = await deps.store.getProfile(owner);
      if (profile.paused || profile.proactivePushEnabled === false) return 0;
      const schedules = await deps.store.listSchedules(owner);
      let ran = 0;
      for (const s of schedules) {
        if (s.status !== 'active' || !s.nextRunAt) continue;
        if (Date.parse(s.nextRunAt) <= now.getTime()) {
          await executeScheduleLocked(workerSupportDeps, owner, s);
          ran += 1;
        }
      }
      return ran;
    });
  }

  return {
    workerSupportDeps,
    runSessionAction,
    deleteMessage,
    listMemories,
    upsertMemory,
    deleteMemory,
    createSchedule,
    updateSchedule,
    deleteSchedule,
    runScheduleNow,
    recordBriefFeedback,
    toggleMessageReaction,
    tickDueSchedules,
  };
}
