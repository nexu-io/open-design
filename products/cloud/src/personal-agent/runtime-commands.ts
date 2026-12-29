/**
 * Background Work Agent task dispatcher and deterministic command/intent
 * executor for the Personal Agent (Odi) runtime.
 */
import { randomUUID } from 'node:crypto';
import {
  DEFAULT_PERSONAL_AGENT_NAME,
  type PersonalAgentActionButton,
  type PersonalAgentArtifactItem,
  type PersonalAgentCompactResult,
  type PersonalAgentLinkItem,
  type PersonalAgentMessageSource,
  type PersonalAgentToolCallSummary,
} from '../../shared/personal-agent.ts';
import { isCloudError } from '../contracts/errors.ts';
import type {
  OdiBrainTurnOptions,
  OdiBrainTurnOutcome,
  WorkerDispatchOutcome,
  WorkerDispatchParams,
} from './brain.ts';
import { formatPaTemplate, paRuntimeMessages } from './i18n.ts';
import { looksLikeTaskRequest } from './memory-extractor.ts';
import {
  buildSessionActions,
  buildSessionLinks,
  buildWorkerHiddenInstructions,
  mapArtifactsForMessage,
  resolveSessionTarget,
  toolMemoryDelete,
  toolMemoryList,
  toolMemoryUpsert,
  toolRecallUnified,
  toolSessionsControl,
  toolSessionsCreateAndRun,
  toolSessionsInspect,
  toolSessionsList,
  toolSessionsRename,
  toolSessionsSearch,
  toolSessionsSend,
  toolWorkspaceDeploy,
  type PersonalAgentMetaToolContext,
} from './meta-tools.ts';
import {
  buildFriendlyChatReply,
  formatSessionLine,
  hasChineseChars,
  type DetectedIntent,
} from './runtime-intent.ts';
import {
  absolutizeAssetLinksInText,
  buildSettledWorkerPayload,
  mapStartedStateToActivityStatus,
} from './runtime-reconcile.ts';
import { computeNextRunAt, formatScheduleLabel } from './scheduler.ts';
import type {
  ChannelSuperAgentTurnResult,
  PersonalAgentOwner,
  PersonalAgentRuntimeAuditEvent,
  PersonalAgentSessionsPort,
  PersonalAgentStorePort,
} from './types.ts';

export type RuntimeCommandDeps = {
  store: PersonalAgentStorePort;
  sessions: PersonalAgentSessionsPort;
  publicOrigin: string;
  schedulerSupported: boolean;
  ctxFor: (owner: PersonalAgentOwner) => PersonalAgentMetaToolContext;
  withOwnerTurnLock: <T>(owner: PersonalAgentOwner, fn: () => Promise<T>) => Promise<T>;
  scheduleAutoCompaction: (owner: PersonalAgentOwner, model?: string) => void;
  runCompactionCore: (
    owner: PersonalAgentOwner,
    opts?: { trigger?: 'auto' | 'manual'; focus?: string; keepRecent?: number; model?: string },
  ) => Promise<Omit<PersonalAgentCompactResult, 'state'>>;
  appendAuditBestEffort: (
    owner: PersonalAgentOwner,
    entry: Omit<PersonalAgentRuntimeAuditEvent, 'id' | 'createdAt'>,
  ) => Promise<PersonalAgentRuntimeAuditEvent | null>;
};

export async function dispatchWorkerTask(
  deps: RuntimeCommandDeps,
  owner: PersonalAgentOwner,
  params: WorkerDispatchParams,
  source: PersonalAgentMessageSource,
  options: OdiBrainTurnOptions,
): Promise<WorkerDispatchOutcome> {
  const ctx = deps.ctxFor(owner);
  const profile = await deps.store.getProfile(owner);
  const activityId = randomUUID();
  const prompt = params.prompt.trim();
  const titleText = (params.title?.trim() || prompt.slice(0, 48) || (params.mode === 'continue' ? 'Follow-up task' : 'New task')).slice(0, 80);
  const targetChatId = params.mode === 'continue' ? params.chatId : undefined;

  if (deps.sessions.startAsyncSession && !options.waitForResult) {
    const memories = await deps.store.listMemories(owner);
    if (targetChatId) {
      await deps.store.upsertActivity(owner, {
        id: activityId,
        kind: 'task',
        title: titleText,
        summary: 'Running in background…',
        status: 'in_progress',
        chatId: targetChatId,
        platform: source.platform,
      });
    }
    let workerSettledOnce = false;
    const started = await deps.sessions.startAsyncSession(
      owner,
      {
        ...(targetChatId ? { chatId: targetChatId } : {}),
        title: titleText,
        text: prompt,
        hiddenInstructions: buildWorkerHiddenInstructions(memories, source.platform, profile.persona),
        requestId: `pa-${randomUUID().slice(0, 16)}`,
        channelId: options.channelId,
        model: options.model,
        paidGenerationPolicy: options.paidGenerationPolicy,
        attachments: options.attachments,
      },
      async (settled) => {
        if (workerSettledOnce) return;
        workerSettledOnce = true;
        const payload = await deps.withOwnerTurnLock(owner, async () => {
          const built = buildSettledWorkerPayload(deps.publicOrigin, titleText, settled);
          await deps.store.upsertActivity(owner, {
            id: activityId,
            kind: 'task',
            title: titleText,
            summary: built.summary,
            status: built.status,
            chatId: settled.chatId,
            platform: source.platform,
          });
          await deps.store.appendMessage(owner, {
            role: 'event',
            title: built.title,
            text: built.summary,
            source: { kind: 'worker', workerChatId: settled.chatId },
            links: built.links,
            artifacts: built.artifacts,
            actions: built.actions,
            activeWorkerChatId: settled.chatId,
          });
          deps.scheduleAutoCompaction(owner, options.model);
          return built;
        });
        if (options.onAsyncResult) {
          try {
            await options.onAsyncResult({
              title: payload.title,
              text: absolutizeAssetLinksInText(deps.publicOrigin, payload.summary),
              links: payload.links,
              artifacts: payload.artifacts,
              actions: payload.actions,
              activeWorkerChatId: settled.chatId,
              workerResult: payload.workerResult,
            });
          } catch (err) {
            // fail-open: keep assistant state healthy even if an external channel fails delivery
            console.warn('[personal-agent] Failed to deliver async channel result:', err instanceof Error ? err.message : err);
          }
        }
      },
      options.onProgress,
    );
    await deps.store.updateProfile(owner, { activeWorkerChatId: started.chatId });
    await deps.store.upsertActivity(owner, {
      id: activityId,
      kind: 'task',
      title: titleText,
      summary: started.state === 'running' ? 'Running in background…' : `Started (${started.state}).`,
      status: mapStartedStateToActivityStatus(started.state),
      chatId: started.chatId,
      platform: source.platform,
    });
    return {
      mode: 'started_in_background',
      chatId: started.chatId,
      state: started.state,
      title: titleText,
      links: buildSessionLinks(started.chatId, deps.publicOrigin),
      artifacts: [],
      actions: [],
    };
  }

  await deps.store.upsertActivity(owner, {
    id: activityId,
    kind: 'task',
    title: titleText,
    summary: 'Running in background…',
    status: 'in_progress',
    ...(targetChatId ? { chatId: targetChatId } : {}),
    platform: source.platform,
  });
  const sharedRunOpts = {
    text: prompt,
    requestId: `pa-${randomUUID().slice(0, 16)}`,
    platform: source.platform,
    channelId: options.channelId,
    model: options.model,
    paidGenerationPolicy: options.paidGenerationPolicy,
    attachments: options.attachments,
    persona: profile.persona,
  };
  const res = targetChatId
    ? await toolSessionsSend(ctx, { chatId: targetChatId, ...sharedRunOpts })
    : await toolSessionsCreateAndRun(ctx, { title: titleText, ...sharedRunOpts });
  const built = buildSettledWorkerPayload(deps.publicOrigin, titleText, res.data);
  const assistantText = res.data.assistantText
    || (res.data.error ? `Task error: ${res.data.error}` : targetChatId ? `Continued session (${res.data.state}).` : `Started a new task (${res.data.state}).`);
  await deps.store.upsertActivity(owner, {
    id: activityId,
    kind: 'task',
    title: titleText,
    summary: assistantText,
    status: built.status,
    chatId: res.data.chatId,
    platform: source.platform,
  });
  return {
    mode: 'completed',
    chatId: res.data.chatId,
    state: res.data.state,
    title: titleText,
    assistantText,
    error: res.data.error,
    toolCall: res.toolCall,
    links: built.links,
    artifacts: built.artifacts,
    actions: built.actions,
    workerResult: built.workerResult,
  };
}

export async function executeIntent(
  deps: RuntimeCommandDeps,
  owner: PersonalAgentOwner,
  intent: DetectedIntent,
  source: PersonalAgentMessageSource,
  options: OdiBrainTurnOptions,
): Promise<OdiBrainTurnOutcome> {
  const ctx = deps.ctxFor(owner);
  const profile = await deps.store.getProfile(owner);
  const toolCalls: PersonalAgentToolCallSummary[] = [];
  let links: PersonalAgentLinkItem[] = [];
  let artifacts: PersonalAgentArtifactItem[] | undefined;
  let actions: PersonalAgentActionButton[] = [];
  let title: string | undefined;
  let text = '';
  let activeWorkerChatId: string | null | undefined = profile.activeWorkerChatId;
  let workerResult: ChannelSuperAgentTurnResult | undefined;
  let command: string | undefined;
  let dispatchedBackground = false;

  if (intent.kind === 'help') {
    command = 'help';
    const copy = paRuntimeMessages(hasChineseChars(text));
    const [sessionsRes, memoryRes] = await Promise.all([
      toolSessionsList(ctx),
      toolMemoryList(ctx),
    ]);
    toolCalls.push(sessionsRes.toolCall, memoryRes.toolCall);
    title = formatPaTemplate(copy.helpTitle, { name: profile.name || DEFAULT_PERSONAL_AGENT_NAME });
    text = formatPaTemplate(copy.helpBody, {
      sessionCount: sessionsRes.data.length,
      memoryCount: memoryRes.data.items.length,
    });
    links = [
      { label: copy.helpCloudLabel, url: 'https://apps.open-design.ai' },
      { label: copy.helpGithubLabel, url: 'https://github.com/nexu-io/open-design' },
    ];
  } else if (intent.kind === 'sessions_list') {
    command = 'sessions';
    const res = await toolSessionsList(ctx);
    toolCalls.push(res.toolCall);
    title = 'Managed sessions';
    if (res.data.length === 0) {
      text = 'No Agent sessions yet. Send a creative request to spin up your first task.';
    } else {
      text = res.data.slice(0, 10).map((s, idx) => formatSessionLine(s, idx, profile.activeWorkerChatId)).join('\n');
      const first = res.data[0]!;
      links = buildSessionLinks(first.chatId, deps.publicOrigin);
      actions = buildSessionActions(
        first.chatId,
        first.state,
        first.pendingApprovalCount > 0 ? [{ id: '', title: 'pending' }] : [],
        Boolean(first.latestProjectKind && first.latestProjectId),
      );
    }
  } else if (intent.kind === 'sessions_inspect') {
    command = 'inspect';
    const res = await toolSessionsInspect(ctx, intent.target);
    toolCalls.push(res.toolCall);
    if (!res.data) {
      text = 'Could not find that session. Run /sessions to see available sessions.';
    } else {
      const d = res.data;
      title = d.title;
      const lines = [`State: ${d.state} · Messages: ${d.messageCount} · Artifacts: ${d.artifactCount}`];
      if (d.approvals.length > 0) {
        lines.push(`Pending approval: ${d.approvals.map((a) => a.title).join(', ')}`);
      }
      if (d.digest.trim()) {
        lines.push('', d.digest.trim().slice(0, 1200));
      }
      text = lines.join('\n');
      links = buildSessionLinks(d.chatId, deps.publicOrigin, d.artifacts);
      actions = buildSessionActions(
        d.chatId,
        d.state,
        d.approvals,
        Boolean(d.latestProjectKind && d.latestProjectId),
      );
    }
  } else if (intent.kind === 'sessions_search') {
    command = 'find';
    const res = await toolSessionsSearch(ctx, intent.query);
    toolCalls.push(res.toolCall);
    title = `Search: ${intent.query || 'all'}`;
    if (res.data.length === 0) {
      text = `No sessions matched "${intent.query}".`;
    } else {
      text = res.data.slice(0, 8).map((s, idx) => formatSessionLine(s, idx, profile.activeWorkerChatId)).join('\n');
      links = buildSessionLinks(res.data[0]!.chatId, deps.publicOrigin);
    }
  } else if (intent.kind === 'sessions_use') {
    command = 'use';
    const target = await resolveSessionTarget(ctx, intent.target);
    if (!target) {
      toolCalls.push({ name: 'sessions_inspect', summary: 'Session not found', ok: false });
      text = `Could not find session "${intent.target}". Run /sessions to see the list.`;
    } else if (intent.prompt) {
      // Forward attachments and persona to toolSessionsSend so `/use` continuations match normal turns.
      const sendRes = await toolSessionsSend(ctx, {
        chatId: target.chatId,
        title: target.title,
        text: intent.prompt,
        requestId: `pa-${randomUUID().slice(0, 16)}`,
        platform: source.platform,
        channelId: options.channelId,
        model: options.model,
        paidGenerationPolicy: options.paidGenerationPolicy,
        attachments: options.attachments,
        persona: profile.persona,
      });
      toolCalls.push(sendRes.toolCall);
      workerResult = sendRes.data;
      activeWorkerChatId = sendRes.data.chatId;
      title = target.title;
      text = sendRes.data.assistantText
        || (sendRes.data.error ? `Task error: ${sendRes.data.error}` : `Continued session (${sendRes.data.state}).`);
      artifacts = mapArtifactsForMessage(sendRes.data.artifacts, text, deps.publicOrigin);
      links = buildSessionLinks(sendRes.data.chatId, deps.publicOrigin, artifacts);
      const hasDeployable = artifacts.some(
        (a) => (a.kind === 'game-project' || a.kind === 'design-project' || a.kind === 'motion-project') && Boolean(a.projectId),
      );
      actions = buildSessionActions(sendRes.data.chatId, sendRes.data.state, sendRes.data.approvals, hasDeployable);
    } else {
      await deps.store.updateProfile(owner, { activeWorkerChatId: target.chatId });
      activeWorkerChatId = target.chatId;
      toolCalls.push({ name: 'sessions_inspect', summary: `Focused ${target.title}`, ok: true });
      title = `Focused: ${target.title}`;
      text = `Active session set to ${target.title} (${target.state}). Say "continue ..." or send /deploy to act on it.`;
      links = buildSessionLinks(target.chatId, deps.publicOrigin);
      actions = buildSessionActions(
        target.chatId,
        target.state,
        target.pendingApprovalCount > 0 ? [{ id: '', title: 'pending' }] : [],
        Boolean(target.latestProjectKind && target.latestProjectId),
      );
    }
  } else if (intent.kind === 'sessions_rename') {
    command = 'rename';
    const target = await resolveSessionTarget(ctx, intent.target);
    if (!target) {
      toolCalls.push({ name: 'sessions_rename', summary: 'Session not found', ok: false });
      text = `Could not find session "${intent.target}".`;
    } else {
      const res = await toolSessionsRename(ctx, target.chatId, intent.title);
      toolCalls.push(res.toolCall);
      text = res.data ? `Renamed session to "${intent.title}".` : 'Could not rename that session.';
      links = buildSessionLinks(target.chatId, deps.publicOrigin);
    }
  } else if (intent.kind === 'sessions_approve' || intent.kind === 'sessions_reject') {
    const action = intent.kind === 'sessions_approve' ? 'approve' : 'reject';
    command = action;
    const sessions = await deps.sessions.listSessions(owner);
    const target = intent.target
      ? await resolveSessionTarget(ctx, intent.target, sessions)
      : sessions.find((s) => s.pendingApprovalCount > 0)
        ?? await resolveSessionTarget(ctx, undefined, sessions);
    if (!target) {
      toolCalls.push({ name: 'sessions_control', summary: 'No waiting session', ok: false });
      text = 'There are no pending approvals right now.';
    } else {
      const res = await toolSessionsControl(ctx, {
        chatId: target.chatId,
        action,
        approvalId: intent.approvalId,
      });
      toolCalls.push(res.toolCall);
      title = res.data.ok ? (action === 'approve' ? 'Approval granted' : 'Approval rejected') : 'Approval check';
      text = res.data.turnResult?.assistantText
        ? `${res.data.message}\n\n${res.data.turnResult.assistantText}`
        : res.data.message;
      workerResult = res.data.turnResult;
      links = buildSessionLinks(target.chatId, deps.publicOrigin, res.data.turnResult?.artifacts);
    }
  } else if (intent.kind === 'sessions_stop') {
    command = 'stop';
    const sessions = await deps.sessions.listSessions(owner);
    const target = intent.target
      ? await resolveSessionTarget(ctx, intent.target, sessions)
      : sessions.find((s) => s.state === 'running')
        ?? await resolveSessionTarget(ctx, undefined, sessions);
    if (!target) {
      toolCalls.push({ name: 'sessions_control', summary: 'No running session', ok: false });
      text = 'No active session found to stop.';
    } else {
      const res = await toolSessionsControl(ctx, { chatId: target.chatId, action: 'stop' });
      toolCalls.push(res.toolCall);
      title = 'Task stopped';
      text = res.data.message;
      links = buildSessionLinks(target.chatId, deps.publicOrigin);
    }
  } else if (intent.kind === 'deploy') {
    command = 'deploy';
    const subAction = intent.subAction ?? 'publish';
    if (!options.allowWebDeploy) {
      toolCalls.push({
        name: subAction === 'stop' ? 'workspace_deploy_stop' : subAction === 'status' ? 'workspace_deploy_status' : 'workspace_publish',
        summary: 'Disabled by channel policy',
        ok: false,
      });
      text = 'Web publishing is turned off for this channel.';
    } else {
      // When both `<kind> <projectId>` are explicitly given, avoid hijacking the explicit
      // projectId via fuzzy session-title substring matching; only treat `#N` or exact chatId as a session ref.
      let target = null;
      let explicitProjectId: string | undefined;
      if (intent.targetKind && intent.target) {
        if (/^#\d+$/.test(intent.target)) {
          target = await resolveSessionTarget(ctx, intent.target);
        } else {
          const allSessions = await ctx.sessions.listSessions(ctx.owner);
          target = allSessions.find((s) => s.chatId === intent.target) ?? null;
        }
        if (!target) explicitProjectId = intent.target;
      } else if (intent.target) {
        target = await resolveSessionTarget(ctx, intent.target);
      }
      if (intent.target && !target && !explicitProjectId) {
        const usageCmd = subAction === 'stop'
          ? '/deploy stop <game|design|motion> <projectId>'
          : subAction === 'status'
            ? '/deploy status <game|design|motion> <projectId>'
            : '/deploy <game|design|motion> <projectId>';
        toolCalls.push({
          name: subAction === 'stop' ? 'workspace_deploy_stop' : subAction === 'status' ? 'workspace_deploy_status' : 'workspace_publish',
          summary: 'Target not found',
          ok: false,
        });
        title = subAction === 'stop' ? 'Stop publish target not found' : subAction === 'status' ? 'Publication not found' : 'Publish target not found';
        text = `Could not find session or project "${intent.target}". Use ${usageCmd} or run /sessions first.`;
      } else {
        const res = await toolWorkspaceDeploy(ctx, {
          action: subAction,
          chatId: target?.chatId,
          targetKind: intent.targetKind,
          projectId: explicitProjectId,
          requireApproval: options.requireDeployApproval,
          channelPlatform: source.platform,
        });
        toolCalls.push(res.toolCall);
        if (subAction === 'stop') {
          if (res.data.status === 'stopped') {
            title = 'Publication stopped';
            text = res.data.message || `Stopped the live ${res.data.targetKind} publication.`;
            await deps.store.upsertActivity(owner, {
              kind: 'publish',
              title: `Stopped ${res.data.targetKind}`,
              summary: text,
              status: 'completed',
              platform: source.platform,
            });
          } else if (res.data.status === 'approval_required') {
            title = 'Approval needed to stop publication';
            text = 'Confirm stopping this live publication in the browser.';
            if (res.data.approvalUrl) links = [{ label: 'Confirm stop', url: res.data.approvalUrl }];
            await deps.store.upsertActivity(owner, {
              kind: 'publish',
              title: `Stop approval (${res.data.targetKind})`,
              summary: 'Waiting for browser confirmation',
              status: 'waiting',
              platform: source.platform,
            });
          } else if (res.data.status === 'not_published') {
            title = 'Not published';
            text = res.data.message || `This ${res.data.targetKind} project is not currently published.`;
          } else {
            title = 'Could not stop publication';
            text = res.data.message || 'Use /deploy stop <game|design|motion> <projectId> to stop a published project.';
          }
        } else if (subAction === 'status') {
          title = 'Publication status';
          text = res.data.status === 'published'
            ? `Your ${res.data.targetKind} project is live.${res.data.url ? `\n${res.data.url}` : ''}`
            : res.data.message || `Status: ${res.data.status}`;
          if (res.data.status !== 'error' && res.data.url) {
            links = [{ label: 'Open live link', url: res.data.url }];
          }
        } else if (res.data.status === 'published') {
          title = 'Published live';
          text = `Your ${res.data.targetKind} project is live!${res.data.url ? `\n${res.data.url}` : ''}`;
          if (res.data.url) links = [{ label: 'Open live link', url: res.data.url }];
          await deps.store.upsertActivity(owner, {
            kind: 'publish',
            title: `Published ${res.data.targetKind}`,
            summary: res.data.url ?? 'Live link ready',
            status: 'completed',
            platform: source.platform,
          });
        } else if (res.data.status === 'approval_required') {
          title = 'Approval needed to publish';
          text = 'Confirm publishing in the browser to make this project public.';
          if (res.data.approvalUrl) links = [{ label: 'Confirm publish', url: res.data.approvalUrl }];
          await deps.store.upsertActivity(owner, {
            kind: 'publish',
            title: `Publish approval (${res.data.targetKind})`,
            summary: 'Waiting for browser confirmation',
            status: 'waiting',
            platform: source.platform,
          });
        } else {
          title = 'Not ready to publish yet';
          text = res.data.message || 'Create a game, website, or video project first, then publish it from here.';
        }
      }
    }
  } else if (intent.kind === 'memory_list') {
    command = 'memory';
    const res = await toolMemoryList(ctx);
    toolCalls.push(res.toolCall);
    title = 'Saved memory';
    const { items, limits } = res.data;
    if (items.length === 0) {
      text = `No saved notes yet. About you: ${limits.userProfileUsedChars}/${limits.userProfileMaxChars} chars · Working notes: ${limits.workingMemoryUsedChars}/${limits.workingMemoryMaxChars} chars.`;
    } else {
      const lines = items.map((m) => `• [${m.scope === 'user_profile' ? 'About you' : 'Working'}] ${m.key}: ${m.content}`);
      lines.push('', `Budget — About you: ${limits.userProfileUsedChars}/${limits.userProfileMaxChars} · Working notes: ${limits.workingMemoryUsedChars}/${limits.workingMemoryMaxChars}`);
      text = lines.join('\n');
    }
  } else if (intent.kind === 'memory_upsert') {
    command = 'remember';
    try {
      const res = await toolMemoryUpsert(ctx, {
        scope: intent.scope,
        key: intent.key,
        content: intent.content,
      });
      toolCalls.push(res.toolCall);
      title = 'Remembered';
      const scopeLabel = res.data.scope === 'user_profile' ? 'About you' : 'Working notes';
      text = `Saved to ${scopeLabel}: ${res.data.key} = ${res.data.content}`;
      await deps.store.upsertActivity(owner, {
        kind: 'memory',
        title: `Saved memory: ${res.data.key}`,
        summary: res.data.content,
        status: 'completed',
        platform: source.platform,
      });
    } catch (err) {
      const msg = isCloudError(err) ? err.message : (err instanceof Error ? err.message : 'Could not save memory.');
      toolCalls.push({ name: 'memory_upsert', summary: 'Over budget', ok: false });
      title = 'Memory limit reached';
      text = msg;
    }
  } else if (intent.kind === 'memory_delete') {
    command = 'forget';
    const res = await toolMemoryDelete(ctx, intent.idOrKey);
    toolCalls.push(res.toolCall);
    text = res.data ? `Removed "${intent.idOrKey}" from memory.` : `Could not find memory "${intent.idOrKey}".`;
  } else if (intent.kind === 'compact') {
    command = 'compact';
    const compacted = await deps.runCompactionCore(owner, {
      trigger: 'manual',
      focus: intent.focus,
      model: options.model,
    });
    const copy = paRuntimeMessages(hasChineseChars(intent.focus ?? ''));
    toolCalls.push({
      name: 'context_compact',
      summary: compacted.compacted
        ? `Compacted ${compacted.coveredCount} msg${compacted.coveredCount === 1 ? '' : 's'} (${compacted.mode})`
        : 'Nothing new to compact',
      ok: true,
    });
    title = copy.compactTitle;
    if (!compacted.compacted) {
      text = copy.compactNothing;
    } else {
      const preview = compacted.chapter?.summary?.trim() || compacted.summary?.trim() || '';
      const modeLabel = compacted.mode === 'llm' ? copy.compactModeLlm : copy.compactModeFallback;
      const promotedSuffix = compacted.promotedMemories > 0
        ? formatPaTemplate(copy.compactPromotedSuffix, { count: compacted.promotedMemories })
        : '';
      const previewBlock = preview ? `\n\n${preview}` : '';
      text = formatPaTemplate(copy.compactDone, {
        coveredCount: compacted.coveredCount,
        modeLabel,
        promotedSuffix,
        previewBlock,
      });
    }
  } else if (intent.kind === 'history_search') {
    command = 'recall';
    const res = await toolRecallUnified(ctx, {
      query: intent.query,
      platform: intent.platform,
      limit: 8,
    });
    toolCalls.push(res.toolCall);
    const copy = paRuntimeMessages(hasChineseChars(intent.query));
    const { memories, sessions, compactionChapters, messages: msgHits } = res.data;
    const scope = intent.query || intent.platform || copy.recallDefaultScope;
    title = formatPaTemplate(copy.recallTitle, { scope });
    if (memories.length === 0 && sessions.length === 0 && compactionChapters.length === 0 && msgHits.length === 0) {
      text = formatPaTemplate(copy.recallEmpty, { scope: intent.query || intent.platform || '' });
    } else {
      const sections: string[] = [];
      if (memories.length > 0) {
        sections.push(
          copy.recallSectionMemories,
          ...memories.slice(0, 4).map((m) => `• ${m.key}: ${m.content}`),
        );
      }
      if (sessions.length > 0) {
        sections.push(
          (sections.length > 0 ? '\n' : '') + copy.recallSectionSessions,
          ...sessions.slice(0, 4).map((s, i) => `• ${formatSessionLine(s, i, profile.activeWorkerChatId)}`),
        );
        links = buildSessionLinks(sessions[0]!.chatId, deps.publicOrigin);
      }
      if (compactionChapters.length > 0) {
        sections.push(
          (sections.length > 0 ? '\n' : '') + copy.recallSectionChapters,
          ...compactionChapters.slice(-2).map((c) => `• ${c.summary.slice(0, 180)}`),
        );
      }
      if (msgHits.length > 0) {
        sections.push(
          (sections.length > 0 ? '\n' : '') + copy.recallSectionMessages,
          ...msgHits.map((h, i) => {
            const stamp = h.createdAt ? h.createdAt.slice(0, 16).replace('T', ' ') : '';
            return `${i + 1}. [${stamp} · ${h.origin} · ${h.role}] ${h.snippet}`;
          }),
        );
      }
      text = sections.join('\n');
    }
    await deps.appendAuditBestEffort(owner, {
      action: 'archive.search',
      actorSource: source.kind === 'channel' ? 'channel' : 'web',
      outcome: res.data.flaggedInjectionCount > 0 ? 'redacted' : 'allowed',
      detail: {
        query: intent.query.slice(0, 80),
        ...(intent.platform ? { platform: intent.platform } : {}),
        hitCount: msgHits.length,
        sessionCount: sessions.length,
      },
    });
  } else if (intent.kind === 'schedule_create') {
    command = 'schedule';
    const copy = paRuntimeMessages(hasChineseChars(intent.prompt));
    if (!deps.schedulerSupported) {
      title = 'Scheduling unavailable';
      text = copy.scheduleManualHint;
      return { command, title, text, links, actions, toolCalls, artifacts };
    }
    const nextRunAt = computeNextRunAt(intent.cadence, new Date(), true);
    const created = await deps.store.createSchedule(owner, {
      title: intent.title,
      description: `Automated ${formatScheduleLabel(intent.cadence).toLowerCase()} follow-up`,
      prompt: intent.prompt,
      kind: looksLikeTaskRequest(intent.prompt) ? 'creative_task' : 'briefing',
      cadence: intent.cadence,
      scheduleLabel: formatScheduleLabel(intent.cadence),
      status: 'active',
      nextRunAt,
    });
    await deps.store.upsertActivity(owner, {
      kind: 'schedule',
      title: `Scheduled: ${created.title}`,
      summary: created.scheduleLabel,
      status: 'completed',
      platform: source.platform,
    });
    title = 'Follow-up scheduled';
    text = formatPaTemplate(copy.scheduleCreated, {
      title: created.title,
      scheduleLabel: created.scheduleLabel,
      manualHint: '',
    });
  } else if (intent.kind === 'persona_update') {
    command = 'persona';
    await deps.store.updateProfile(owner, { persona: intent.persona });
    title = 'Persona updated';
    text = paRuntimeMessages(hasChineseChars(intent.persona)).personaUpdated;
  } else if (intent.kind === 'new_task' && !intent.prompt) {
    command = 'new';
    await deps.store.updateProfile(owner, { activeWorkerChatId: null });
    activeWorkerChatId = null;
    text = 'Ready for a fresh task — tell me what you want to make and I will run it in the background.';
  } else if (intent.kind === 'clarify_task') {
    command = 'clarify';
    text = paRuntimeMessages(hasChineseChars(intent.prompt)).clarifyTask;
  } else if (intent.kind === 'casual_chat') {
    const [sessionsList, memList] = await Promise.all([
      deps.sessions.listSessions(owner),
      deps.store.listMemories(owner),
    ]);
    text = buildFriendlyChatReply(intent.text, [], sessionsList.length, memList.length, profile.name || DEFAULT_PERSONAL_AGENT_NAME);
  } else {
    const isContinue = intent.kind === 'continue_active' && Boolean(profile.activeWorkerChatId);
    const prompt = isContinue
      ? intent.prompt
      : intent.kind === 'new_task'
        ? (intent.prompt ?? '')
        : intent.prompt;
    const dispatched = await dispatchWorkerTask(
      deps,
      owner,
      isContinue
        ? { mode: 'continue', chatId: profile.activeWorkerChatId ?? undefined, prompt }
        : { mode: 'new', prompt, ...(intent.kind === 'run_task' && intent.title ? { title: intent.title } : {}) },
      source,
      options,
    );
    activeWorkerChatId = dispatched.chatId;
    if (dispatched.mode === 'started_in_background') dispatchedBackground = true;
    if (dispatched.toolCall) toolCalls.push(dispatched.toolCall);
    if (dispatched.workerResult) workerResult = dispatched.workerResult;
    if (dispatched.artifacts.length > 0) artifacts = dispatched.artifacts;
    links = dispatched.links;
    actions = dispatched.actions;
    const copy = paRuntimeMessages(hasChineseChars(prompt));
    text = dispatched.mode === 'started_in_background'
      ? formatPaTemplate(
          isContinue ? copy.continueInBackground : copy.startedInBackground,
          { title: dispatched.title },
        )
      : (dispatched.assistantText || (isContinue ? `Continued session (${dispatched.state}).` : `Started a new task (${dispatched.state}).`));
  }

  return {
    title,
    text,
    toolCalls,
    links,
    ...(artifacts && artifacts.length > 0 ? { artifacts } : {}),
    actions,
    activeWorkerChatId,
    workerResult,
    command,
    ...(dispatchedBackground ? { dispatchedBackground: true } : {}),
  };
}
