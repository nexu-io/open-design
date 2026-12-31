/**
 * Worker activity reconciliation, proactive schedule execution, and settled
 * worker payload formatting for the Personal Agent (Odi) runtime.
 */
import { randomUUID } from 'node:crypto';
import {
  RECOMMENDED_SCHEDULE_PRESETS,
  type ManagedSessionSummary,
  type PersonalAgentActivityItem,
  type PersonalAgentActivityStatus,
  type PersonalAgentMessage,
  type PersonalAgentProfile,
  type PersonalAgentScheduledTask,
} from '../../shared/personal-agent.ts';
import { formatPaTemplate, paRuntimeMessages } from './i18n.ts';
import { hasChineseChars } from './runtime-intent.ts';
import {
  buildSessionActions,
  buildSessionLinks,
  buildWorkerHiddenInstructions,
  extractAssetArtifactsFromText,
  mapArtifactsForMessage,
} from './meta-tools.ts';
import { isActiveExportJobState } from '../channels/video-delivery.ts';
import { computeNextRunAt } from './scheduler.ts';

/**
 * Grace window before treating a freshly dispatched async worker task (`pa_start_async`)
 * as missing or prematurely idle while the API replica finishes `createAndStart`.
 */
export const DISPATCH_RECONCILE_GRACE_MS = 60_000;

/**
 * Bounded grace window while the API replica reconciles an asynchronous motion export job
 * after the underlying Super Agent chat transitions to `idle`.
 */
export const EXPORT_RECONCILE_GRACE_MS = 10 * 60_000;

function isWithinChannelDispatchGrace(
  act: Pick<PersonalAgentActivityItem, 'createdAt' | 'platform'>,
  nowMs: number,
): boolean {
  if (!act.platform) return false;
  const stamp = Date.parse(act.createdAt);
  if (Number.isNaN(stamp)) return false;
  return nowMs - stamp < DISPATCH_RECONCILE_GRACE_MS;
}

function isWithinPendingExportGrace(
  act: Pick<PersonalAgentActivityItem, 'platform'>,
  session: Pick<ManagedSessionSummary, 'state' | 'updatedAt' | 'hasPendingExport'>,
  nowMs: number,
): boolean {
  if (!act.platform || session.state !== 'idle' || !session.hasPendingExport) return false;
  const updatedMs = Date.parse(session.updatedAt);
  if (Number.isNaN(updatedMs)) return false;
  return nowMs - updatedMs < EXPORT_RECONCILE_GRACE_MS;
}

function isBootstrappingIdleSession(
  act: Pick<PersonalAgentActivityItem, 'createdAt' | 'platform'>,
  session: Pick<ManagedSessionSummary, 'state' | 'messageCount' | 'updatedAt' | 'hasPendingExport'>,
  nowMs: number,
): boolean {
  if (session.state !== 'idle') return false;
  if (isWithinPendingExportGrace(act, session, nowMs)) return true;
  if (!isWithinChannelDispatchGrace(act, nowMs)) return false;
  if (session.messageCount === 0) return true;
  // Also cover `mode: 'continue'` turns dispatched to an existing conversation before
  // the API replica has bumped `session.updatedAt` past `act.createdAt`.
  const actCreatedMs = Date.parse(act.createdAt);
  const sessionUpdatedMs = Date.parse(session.updatedAt);
  if (!Number.isNaN(actCreatedMs) && !Number.isNaN(sessionUpdatedMs)) {
    return sessionUpdatedMs <= actCreatedMs;
  }
  return false;
}
import type {
  ChannelSuperAgentTurnResult,
  PersonalAgentOwner,
  PersonalAgentSessionsPort,
  PersonalAgentStorePort,
} from './types.ts';

export type RuntimeWorkerSupportDeps = {
  store: PersonalAgentStorePort;
  sessions: PersonalAgentSessionsPort;
  publicOrigin: string;
  withOwnerTurnLock: <T>(owner: PersonalAgentOwner, fn: () => Promise<T>) => Promise<T>;
};

export function mapStartedStateToActivityStatus(state?: string): PersonalAgentActivityStatus {
  if (!state || state === 'running') return 'in_progress';
  if (state === 'waiting') return 'waiting';
  if (state === 'failed' || state === 'cancelled') return 'failed';
  return 'completed';
}

export function absolutizeAssetLinksInText(publicOrigin: string, raw: string): string {
  const base = publicOrigin.replace(/\/+$/, '');
  if (!base) return raw;
  return raw.replace(
    /(^|[\s("'`[])(\/(?:motion-api|cloud-api|api)\/assets\/[^\s)"'`\]]+)/g,
    (_, prefix: string, rel: string) => `${prefix}${base}${rel}`,
  );
}

export function buildSettledWorkerPayload(
  publicOrigin: string,
  titleText: string,
  settled: ChannelSuperAgentTurnResult,
) {
  const hasActiveExport = Boolean(settled.turnExports?.some((exp) => isActiveExportJobState(exp.state)));
  const hasFailedExportOnly = Boolean(
    settled.turnExports?.length
    && !hasActiveExport
    && !settled.turnExports.some((exp) => exp.state === 'completed')
    && settled.turnExports.some((exp) => exp.state === 'failed' || exp.state === 'cancelled'),
  );
  const status: PersonalAgentActivityStatus = settled.state === 'waiting' || settled.approvals.length > 0
    ? 'waiting'
    : settled.state === 'running' || hasActiveExport
      ? 'in_progress'
      : settled.state === 'failed' || settled.state === 'cancelled' || hasFailedExportOnly
        ? 'failed'
        : 'completed';
  const fallbackSummary = status === 'in_progress'
    ? 'Still running in background…'
    : status === 'waiting'
      ? 'Waiting for confirmation or input.'
      : settled.state === 'cancelled'
        ? 'Task cancelled.'
        : status === 'failed'
          ? 'Task encountered an error.'
          : `Finished (${settled.state}).`;
  const summary = settled.assistantText || settled.error || fallbackSummary;
  const artifacts = mapArtifactsForMessage(settled.artifacts, summary, publicOrigin);
  const mergedWorkerArtifacts = settled.artifacts.length > 0
    ? settled.artifacts
    : extractAssetArtifactsFromText(summary, publicOrigin).map((art) => ({
        id: art.id,
        kind: art.kind,
        title: art.title,
        assetId: art.assetId,
        versionId: art.versionId,
        url: art.url,
        previewUrl: art.previewUrl,
        downloadUrl: art.downloadUrl,
        mimeType: art.mimeType,
      }));
  const hasDeployable = artifacts.some(
    (a) => (a.kind === 'game-project' || a.kind === 'design-project' || a.kind === 'motion-project') && Boolean(a.projectId),
  );
  const title = status === 'waiting'
    ? (settled.approvals.length > 0 ? `Approval needed: ${titleText}` : `Waiting for input: ${titleText}`)
    : status === 'in_progress'
      ? `Still running: ${titleText}`
      : settled.state === 'cancelled'
        ? `Cancelled: ${titleText}`
        : status === 'failed'
          ? `Task issue: ${titleText}`
          : `Finished: ${titleText}`;
  const links = buildSessionLinks(settled.chatId, publicOrigin, artifacts);
  const actions = buildSessionActions(settled.chatId, settled.state, settled.approvals, hasDeployable);
  return {
    status,
    summary,
    title,
    artifacts,
    links,
    actions,
    workerResult: { ...settled, artifacts: mergedWorkerArtifacts },
  };
}

export function needsReconciliation(
  profile: PersonalAgentProfile,
  sessions: readonly ManagedSessionSummary[],
  activities: readonly PersonalAgentActivityItem[],
  nowMs = Date.now(),
): boolean {
  const sessionById = new Map(sessions.map((s) => [s.chatId, s]));
  const protectedPendingChats = new Set(
    activities
      .filter((act) => act.chatId && act.status === 'in_progress' && isWithinChannelDispatchGrace(act, nowMs))
      .map((act) => act.chatId!),
  );
  if (
    profile.activeWorkerChatId
    && !sessionById.has(profile.activeWorkerChatId)
    && !protectedPendingChats.has(profile.activeWorkerChatId)
  ) {
    return true;
  }
  for (const act of activities) {
    if (!act.chatId) continue;
    if (act.status !== 'in_progress' && act.status !== 'waiting') continue;
    const session = sessionById.get(act.chatId);
    if (!session) {
      if (act.status === 'in_progress' && isWithinChannelDispatchGrace(act, nowMs)) continue;
      return true;
    }
    if (act.status === 'in_progress' && session.state !== 'running') {
      if (isBootstrappingIdleSession(act, session, nowMs)) continue;
      return true;
    }
    if (act.status === 'waiting' && session.state !== 'waiting' && session.pendingApprovalCount === 0) return true;
    if (act.status === 'in_progress' && session.state === 'running' && session.title && session.title !== act.title) return true;
  }
  return false;
}

export async function reconcileWorkerStateLocked(
  deps: Pick<RuntimeWorkerSupportDeps, 'store' | 'sessions' | 'publicOrigin'>,
  owner: PersonalAgentOwner,
  initialSessions: readonly ManagedSessionSummary[],
  nowMs = Date.now(),
): Promise<{
  profile: PersonalAgentProfile;
  messages: PersonalAgentMessage[];
  activities: PersonalAgentActivityItem[];
}> {
  const [latestProfile, latestMessages, latestActivities] = await Promise.all([
    deps.store.getProfile(owner),
    deps.store.listMessages(owner),
    deps.store.listActivities(owner),
  ]);
  const sessionById = new Map(initialSessions.map((s) => [s.chatId, s]));
  const protectedPendingChats = new Set(
    latestActivities
      .filter((act) => act.chatId && act.status === 'in_progress' && isWithinChannelDispatchGrace(act, nowMs))
      .map((act) => act.chatId!),
  );
  let profileChanged = false;
  let activitiesChanged = false;
  let messagesChanged = false;

  if (
    latestProfile.activeWorkerChatId
    && !sessionById.has(latestProfile.activeWorkerChatId)
    && !protectedPendingChats.has(latestProfile.activeWorkerChatId)
  ) {
    await deps.store.updateProfile(owner, { activeWorkerChatId: null });
    profileChanged = true;
  }

  for (const act of latestActivities) {
    if (!act.chatId) continue;
    if (act.status !== 'in_progress' && act.status !== 'waiting') continue;
    const session = sessionById.get(act.chatId);
    if (!session) {
      if (act.status === 'in_progress' && isWithinChannelDispatchGrace(act, nowMs)) continue;
      await deps.store.upsertActivity(owner, {
        id: act.id,
        kind: act.kind,
        title: act.title,
        summary: 'Session removed.',
        status: 'completed',
        chatId: act.chatId,
        platform: act.platform,
      });
      activitiesChanged = true;
      continue;
    }

    if (act.status === 'in_progress' && session.state !== 'running') {
      if (isBootstrappingIdleSession(act, session, nowMs)) continue;
      const realStatus: PersonalAgentActivityStatus = session.state === 'waiting' || session.pendingApprovalCount > 0
        ? 'waiting'
        : session.state === 'failed' || session.state === 'cancelled'
          ? 'failed'
          : 'completed';
      const detail = await deps.sessions.inspectSession(owner, act.chatId).catch((err) => {
        console.warn('[personal-agent] Failed to inspect session during reconciliation:', err instanceof Error ? err.message : err);
        return null;
      });
      const title = session.title || detail?.title || act.title;
      const summary = detail?.digest?.trim()
        || session.previewText?.trim()
        || `Finished (${session.state}).`;
      await deps.store.upsertActivity(owner, {
        id: act.id,
        kind: act.kind,
        title,
        summary,
        status: realStatus,
        chatId: act.chatId,
        platform: act.platform,
      });
      activitiesChanged = true;

      const actCreatedMs = Date.parse(act.createdAt);
      const hasEvent = latestMessages.some((m) =>
        m.role === 'event'
        && m.source.workerChatId === act.chatId
        && (Number.isNaN(actCreatedMs) || Date.parse(m.createdAt) >= actCreatedMs - 1000),
      );
      if (!hasEvent) {
        const hasDeployable = Boolean(
          detail?.latestProjectKind && detail?.latestProjectId,
        ) || Boolean(session.latestProjectKind && session.latestProjectId);
        const mappedArtifacts = mapArtifactsForMessage(detail?.artifacts, summary, deps.publicOrigin);
        await deps.store.appendMessage(owner, {
          role: 'event',
          title: realStatus === 'waiting'
            ? `Approval needed: ${title}`
            : session.state === 'cancelled'
              ? `Cancelled: ${title}`
              : realStatus === 'failed'
                ? `Task issue: ${title}`
                : `Finished: ${title}`,
          text: summary,
          source: { kind: 'worker', workerChatId: act.chatId },
          links: buildSessionLinks(act.chatId, deps.publicOrigin, mappedArtifacts),
          artifacts: mappedArtifacts,
          actions: buildSessionActions(act.chatId, session.state, detail?.approvals ?? [], hasDeployable),
          activeWorkerChatId: act.chatId,
        });
        messagesChanged = true;
      }
      continue;
    }

    if (act.status === 'waiting' && session.state !== 'waiting' && session.pendingApprovalCount === 0) {
      const realStatus: PersonalAgentActivityStatus = session.state === 'running'
        ? 'in_progress'
        : session.state === 'failed' || session.state === 'cancelled'
          ? 'failed'
          : 'completed';
      const title = session.title || act.title;
      const summary = session.previewText?.trim() || (realStatus === 'in_progress' ? 'Running in background…' : `Finished (${session.state}).`);
      await deps.store.upsertActivity(owner, {
        id: act.id,
        kind: act.kind,
        title,
        summary,
        status: realStatus,
        chatId: act.chatId,
        platform: act.platform,
      });
      activitiesChanged = true;
      continue;
    }

    if (act.status === 'in_progress' && session.state === 'running' && session.title && session.title !== act.title) {
      await deps.store.upsertActivity(owner, {
        id: act.id,
        kind: act.kind,
        title: session.title,
        summary: act.summary,
        status: 'in_progress',
        chatId: act.chatId,
        platform: act.platform,
      });
      activitiesChanged = true;
    }
  }

  return {
    profile: profileChanged ? await deps.store.getProfile(owner) : latestProfile,
    messages: messagesChanged ? await deps.store.listMessages(owner) : latestMessages,
    activities: activitiesChanged ? await deps.store.listActivities(owner) : latestActivities,
  };
}

export async function executeScheduleLocked(
  deps: RuntimeWorkerSupportDeps,
  owner: PersonalAgentOwner,
  schedule: PersonalAgentScheduledTask,
  opts?: { locale?: string },
): Promise<void> {
  const now = new Date();
  const nowIso = now.toISOString();
  const nextRunAt = computeNextRunAt(schedule.cadence, now, false);
  const nextStatus = schedule.cadence === 'once' ? 'completed' : schedule.status;
  const [profile, memories, sessions] = await Promise.all([
    deps.store.getProfile(owner),
    deps.store.listMemories(owner),
    deps.sessions.listSessions(owner),
  ]);
  const cleanLocale = (opts?.locale ?? '').split(',')[0]?.trim().toLowerCase() ?? '';
  const useZh = cleanLocale
    ? cleanLocale.startsWith('zh')
    : (hasChineseChars(schedule.title) || hasChineseChars(schedule.prompt) || memories.some((m) => hasChineseChars(m.content)));
  const rt = paRuntimeMessages(useZh);
  const preset = schedule.presetId ? RECOMMENDED_SCHEDULE_PRESETS.find((p) => p.id === schedule.presetId) : undefined;
  const isPresetTitle = Boolean(preset && schedule.title === preset.title);
  const isPresetDesc = Boolean(preset && schedule.description === preset.description);
  const localizedScheduleTitle = useZh && isPresetTitle
    ? (rt.schedulePresetTitles?.[preset!.id] ?? schedule.title)
    : schedule.title;
  const localizedScheduleDesc = useZh && isPresetDesc
    ? (rt.schedulePresetDescriptions?.[preset!.id] ?? schedule.description)
    : (schedule.description || schedule.prompt);

  if (schedule.kind === 'creative_task') {
    const hiddenInstructions = buildWorkerHiddenInstructions(memories, schedule.targetPlatform, profile.persona);
    if (deps.sessions.startAsyncSession) {
      let scheduleSettledOnce = false;
      const started = await deps.sessions.startAsyncSession(
        owner,
        {
          title: schedule.title,
          text: schedule.prompt,
          hiddenInstructions,
          requestId: `pa-sched-${randomUUID().slice(0, 12)}`,
        },
        async (settled) => {
          if (scheduleSettledOnce) return;
          scheduleSettledOnce = true;
          await deps.withOwnerTurnLock(owner, async () => {
            const status: PersonalAgentActivityStatus = settled.state === 'waiting' || settled.approvals.length > 0
              ? 'waiting'
              : settled.state === 'running'
                ? 'in_progress'
                : settled.state === 'failed' || settled.state === 'cancelled'
                  ? 'failed'
                  : 'completed';
            const summary = settled.assistantText || settled.error || (status === 'in_progress' ? 'Still running in background…' : `Finished (${settled.state}).`);
            const mappedArtifacts = mapArtifactsForMessage(settled.artifacts, summary, deps.publicOrigin);
            await deps.store.upsertActivity(owner, {
              kind: 'schedule',
              title: schedule.title,
              summary,
              status,
              chatId: settled.chatId,
            });
            await deps.store.appendMessage(owner, {
              role: 'event',
              proactive: true,
              scheduleId: schedule.id,
              title: schedule.title,
              text: summary,
              source: { kind: 'schedule', workerChatId: settled.chatId },
              links: buildSessionLinks(settled.chatId, deps.publicOrigin, mappedArtifacts),
              artifacts: mappedArtifacts,
              actions: buildSessionActions(settled.chatId, settled.state, settled.approvals, false),
            });
          });
        },
      );
      await deps.store.updateSchedule(owner, schedule.id, {
        lastRunAt: nowIso,
        nextRunAt,
        runCount: schedule.runCount + 1,
        lastWorkerChatId: started.chatId,
        lastResultSummary: formatPaTemplate(rt.scheduleDispatchedState, { state: started.state }),
        status: nextStatus,
      });
      await deps.store.upsertActivity(owner, {
        kind: 'schedule',
        title: localizedScheduleTitle,
        summary: started.state === 'running'
          ? rt.scheduleDispatchedBackground
          : formatPaTemplate(rt.scheduleDispatchedState, { state: started.state }),
        status: mapStartedStateToActivityStatus(started.state),
        chatId: started.chatId,
      });
      await deps.store.appendMessage(owner, {
        role: 'assistant',
        proactive: true,
        scheduleId: schedule.id,
        title: localizedScheduleTitle,
        text: formatPaTemplate(rt.scheduleStartedText, { title: localizedScheduleTitle }),
        source: { kind: 'schedule', workerChatId: started.chatId },
        links: buildSessionLinks(started.chatId, deps.publicOrigin),
      });
    } else {
      const res = await deps.sessions.createAndRunSession(owner, {
        title: schedule.title,
        text: schedule.prompt,
        hiddenInstructions,
        requestId: `pa-sched-${randomUUID().slice(0, 12)}`,
      });
      const summary = res.assistantText || res.error || formatPaTemplate(rt.scheduleFinishedState, { state: res.state });
      const mappedArtifacts = mapArtifactsForMessage(res.artifacts, summary, deps.publicOrigin);
      await deps.store.updateSchedule(owner, schedule.id, {
        lastRunAt: nowIso,
        nextRunAt,
        runCount: schedule.runCount + 1,
        lastWorkerChatId: res.chatId,
        lastResultSummary: summary,
        status: nextStatus,
      });
      await deps.store.upsertActivity(owner, {
        kind: 'schedule',
        title: localizedScheduleTitle,
        summary,
        status: res.state === 'failed' ? 'failed' : 'completed',
        chatId: res.chatId,
      });
      await deps.store.appendMessage(owner, {
        role: 'assistant',
        proactive: true,
        scheduleId: schedule.id,
        title: localizedScheduleTitle,
        text: summary,
        source: { kind: 'schedule', workerChatId: res.chatId },
        links: buildSessionLinks(res.chatId, deps.publicOrigin, mappedArtifacts),
        artifacts: mappedArtifacts,
      });
    }
    return;
  }

  const pending = sessions.filter((s) => s.pendingApprovalCount > 0);
  const running = sessions.filter((s) => s.state === 'running');
  const ready = sessions.filter((s) => s.state === 'idle' && s.latestProjectKind && s.latestProjectId);
  const bullets: string[] = [];
  if (pending.length > 0) {
    bullets.push(`• ${formatPaTemplate(rt.scheduleBriefPending, { count: pending.length, titles: pending.slice(0, 3).map((s) => s.title).join(rt.scheduleListJoiner) })}`);
  }
  if (running.length > 0) {
    bullets.push(`• ${formatPaTemplate(rt.scheduleBriefRunning, { count: running.length, titles: running.slice(0, 3).map((s) => s.title).join(rt.scheduleListJoiner) })}`);
  }
  if (ready.length > 0) {
    bullets.push(`• ${formatPaTemplate(rt.scheduleBriefReady, { count: ready.length, titles: ready.slice(0, 3).map((s) => s.title).join(rt.scheduleListJoiner) })}`);
  }
  if (bullets.length === 0) {
    bullets.push(
      sessions.length > 0
        ? `• ${formatPaTemplate(rt.scheduleBriefCalm, { count: sessions.length })}`
        : `• ${rt.scheduleBriefEmpty}`,
    );
  }
  const focus = memories.find((m) => m.scope === 'working_memory');
  if (focus) {
    bullets.push(`• ${formatPaTemplate(rt.scheduleBriefFocus, { content: focus.content })}`);
  }
  const body = `${localizedScheduleDesc}\n\n${bullets.join('\n')}`;
  const focusChat = pending[0] ?? running[0] ?? ready[0] ?? sessions[0];
  const links = focusChat ? buildSessionLinks(focusChat.chatId, deps.publicOrigin) : [];
  const actions = focusChat
    ? buildSessionActions(
        focusChat.chatId,
        focusChat.state,
        focusChat.pendingApprovalCount > 0 ? [{ id: '', title: 'pending' }] : [],
        Boolean(focusChat.latestProjectKind && focusChat.latestProjectId),
      )
    : [];

  await deps.store.updateSchedule(owner, schedule.id, {
    lastRunAt: nowIso,
    nextRunAt,
    runCount: schedule.runCount + 1,
    lastResultSummary: bullets[0]?.replace(/^•\s*/, '') || rt.scheduleBriefDelivered,
    status: nextStatus,
  });
  await deps.store.upsertActivity(owner, {
    kind: 'schedule',
    title: localizedScheduleTitle,
    summary: bullets[0]?.replace(/^•\s*/, '') || rt.scheduleBriefProactiveDelivered,
    status: pending.length > 0 ? 'waiting' : 'completed',
    chatId: focusChat?.chatId,
  });
  await deps.store.appendMessage(owner, {
    role: 'assistant',
    proactive: true,
    scheduleId: schedule.id,
    title: localizedScheduleTitle,
    text: body,
    source: { kind: 'schedule', ...(focusChat ? { workerChatId: focusChat.chatId } : {}) },
    links,
    actions,
  });
}
