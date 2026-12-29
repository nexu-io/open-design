/**
 * Core unit tests for pure-cloud Odi Personal Agent runtime, AMR billing preflight,
 * AMR Model Gateway enforcement, archive/compaction lifecycle, 90-day TTL purge,
 * and Hono routes.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { AuthContext } from '../src/contracts/auth.ts';
import { CloudError, isCloudError } from '../src/contracts/errors.ts';
import type {
  ManagedSessionDetail,
  ManagedSessionSummary,
  PersonalAgentStateSnapshot,
} from '../shared/personal-agent.ts';
import {
  createAmrGatedBrainPort,
  preflightWorkspaceBilling,
  type BillingPreflightBlockedEvent,
} from '../src/personal-agent/amr-billing.ts';
import { buildOdiHistory } from '../src/personal-agent/brain.ts';
import { generateProactiveBriefs } from '../src/personal-agent/briefs.ts';
import {
  createHttpLlmBrainPort,
  DEFAULT_CLOUD_LLM_MODEL,
  discoverDefaultPilotModel,
  resetDefaultPilotModelCacheForTests,
  resolveEnvLlmConfig,
} from '../src/personal-agent/llm-client.ts';
import { buildMemoryDigest } from '../src/personal-agent/memory-digest.ts';
import { createMemoryPersonalAgentStore } from '../src/personal-agent/memory-store.ts';
import { buildSessionLinks, toolSessionsControl } from '../src/personal-agent/meta-tools.ts';
import { createPersonalAgentRoutes } from '../src/personal-agent/routes.ts';
import { createPersonalAgentRuntime } from '../src/personal-agent/runtime.ts';
import {
  computeNextRunAt,
  formatScheduleLabel,
} from '../src/personal-agent/scheduler.ts';
import type {
  ChannelDeployPort,
  PersonalAgentBrainPort,
  PersonalAgentOwner,
  PersonalAgentSessionsPort,
} from '../src/personal-agent/types.ts';

const OWNER: PersonalAgentOwner = { workspaceId: 'ws-personal', ownerId: 'user-owner' };

function createFakeSessions() {
  const details = new Map<string, ManagedSessionDetail>([
    ['chat-game-1', {
      chatId: 'chat-game-1',
      title: 'Retro Space Shooter',
      state: 'idle',
      updatedAt: '2026-12-01T10:00:00.000Z',
      messageCount: 4,
      artifactCount: 1,
      pendingApprovalCount: 0,
      latestProjectKind: 'game',
      latestProjectId: 'proj-game-1',
      previewText: 'Playable arcade loop ready.',
      digest: 'Built Retro Space Shooter with waves and boss stage.',
      artifacts: [{
        id: 'art-1',
        kind: 'game-project',
        title: 'Retro Space Shooter',
        projectId: 'proj-game-1',
      }],
      approvals: [],
    }],
    ['chat-vid-2', {
      chatId: 'chat-vid-2',
      title: 'Summer Launch Teaser',
      state: 'waiting',
      updatedAt: '2026-12-01T11:00:00.000Z',
      messageCount: 3,
      artifactCount: 0,
      pendingApprovalCount: 1,
      previewText: 'Waiting to spend 12 credits for image generation.',
      digest: 'Storyboard complete; awaiting image generation approval.',
      artifacts: [],
      approvals: [{
        id: 'apr-1',
        title: 'Generate 4 hero stills',
        target: 'image-gen',
        estimatedCredits: 12,
      }],
    }],
  ]);

  let stoppedChatId: string | null = null;
  let approvedRecord: { chatId: string; approvalId: string; accepted: boolean } | null = null;

  const port: PersonalAgentSessionsPort = {
    async listSessions() {
      return [...details.values()].map<ManagedSessionSummary>((d) => ({
        chatId: d.chatId,
        title: d.title,
        state: d.state,
        updatedAt: d.updatedAt,
        messageCount: d.messageCount,
        artifactCount: d.artifactCount,
        pendingApprovalCount: d.pendingApprovalCount,
        latestProjectKind: d.latestProjectKind,
        latestProjectId: d.latestProjectId,
        previewText: d.previewText,
      }));
    },
    async inspectSession(_owner, chatId) {
      return details.get(chatId) ?? null;
    },
    async searchSessions(_owner, query) {
      const q = query.trim().toLowerCase();
      return (await this.listSessions(OWNER)).filter((s) =>
        s.title.toLowerCase().includes(q) || (s.previewText ?? '').toLowerCase().includes(q),
      );
    },
    async createAndRunSession(_owner, input) {
      const chatId = `chat-new-${details.size + 1}`;
      details.set(chatId, {
        chatId,
        title: input.title,
        state: 'idle',
        updatedAt: new Date().toISOString(),
        messageCount: 2,
        artifactCount: 0,
        pendingApprovalCount: 0,
        previewText: input.text,
        digest: `Completed: ${input.text}`,
        artifacts: [],
        approvals: [],
      });
      return {
        chatId,
        state: 'idle',
        assistantText: `Created and finished "${input.title}": ${input.text}`,
        artifacts: [],
        approvals: [],
      };
    },
    async sendToSession(_owner, input) {
      const existing = details.get(input.chatId);
      if (existing) {
        existing.messageCount += 2;
        existing.updatedAt = new Date().toISOString();
      }
      return {
        chatId: input.chatId,
        state: 'idle',
        assistantText: `Updated ${existing?.title ?? input.chatId}: ${input.text}`,
        artifacts: [],
        approvals: [],
      };
    },
    async stopSession(_owner, chatId) {
      stoppedChatId = chatId;
      const existing = details.get(chatId);
      if (existing) existing.state = 'idle';
    },
    async answerSessionApproval(_owner, chatId, approvalId, accepted) {
      approvedRecord = { chatId, approvalId, accepted };
      const existing = details.get(chatId);
      if (existing) {
        existing.state = 'idle';
        existing.pendingApprovalCount = 0;
        existing.approvals = [];
      }
      return {
        chatId,
        state: 'idle',
        assistantText: `Approval ${approvalId} ${accepted ? 'approved' : 'rejected'}.`,
        artifacts: [],
        approvals: [],
      };
    },
    async renameSession(_owner, chatId, title) {
      const existing = details.get(chatId);
      if (!existing) return false;
      existing.title = title;
      return true;
    },
  };

  return {
    port,
    details,
    getStoppedChatId: () => stoppedChatId,
    getApprovedRecord: () => approvedRecord,
  };
}

function createAuthMiddleware(owner = OWNER, role: AuthContext['role'] = 'owner') {
  return async (c: any, next: () => Promise<void>) => {
    const auth: AuthContext = {
      workspaceId: owner.workspaceId,
      userId: owner.ownerId,
      role,
      scopes: role === 'viewer' ? ['projects:read'] : ['projects:read', 'projects:write'],
      authMode: 'dev',
      authMethod: 'dev_bypass',
      entry: 'web',
      effectiveWriteAccess: role === 'viewer' ? 'read_only' : 'writable',
    };
    c.set('auth', auth);
    await next();
  };
}

test('Cloud runtime disables local 30s scheduler loop while keeping schedules CRUD clean', async () => {
  const store = createMemoryPersonalAgentStore();
  const fake = createFakeSessions();
  const runtime = createPersonalAgentRuntime({
    store,
    sessions: fake.port,
    publicOrigin: 'https://studio.example.com',
  });

  // Cloud mode is enabled by default; startScheduler is a no-op
  runtime.startScheduler(OWNER);
  assert.equal(runtime.isSchedulerRunning(), false);
  runtime.stopScheduler();

  // Schedules CRUD still works cleanly
  const created = await store.createSchedule(OWNER, {
    title: 'Weekly Review',
    description: 'Summarize weekly work',
    prompt: 'Summarize weekly creations',
    kind: 'briefing',
    cadence: 'weekly',
    scheduleLabel: formatScheduleLabel('weekly'),
    nextRunAt: computeNextRunAt('weekly', new Date(), true),
  });
  assert.equal(formatScheduleLabel('weekly'), 'Every week');
  const list = await store.listSchedules(OWNER);
  assert.equal(list.length, 1);
  assert.equal(list[0]!.id, created.id);
  assert.equal(await store.deleteSchedule(OWNER, created.id), true);
  assert.equal((await store.listSchedules(OWNER)).length, 0);
});

test('Personal Agent identity, greetings, persona, slash commands, memory budget, and serialization', async () => {
  const store = createMemoryPersonalAgentStore();
  const fake = createFakeSessions();
  const runtime = createPersonalAgentRuntime({
    store,
    sessions: fake.port,
    publicOrigin: 'https://studio.example.com',
  });

  const greet = await runtime.handleTurn(OWNER, { text: 'who are you?' });
  assert.ok(greet.assistantMessage.text.includes('Odi'));
  assert.ok(greet.assistantMessage.text.includes('OpenDesign'));

  const listTurn = await runtime.handleTurn(OWNER, { text: '/sessions' });
  assert.equal(listTurn.command, 'sessions');
  assert.ok(listTurn.assistantMessage.text.includes('Retro Space Shooter'));

  const approveTurn = await runtime.handleTurn(OWNER, { text: '/approve #2' });
  assert.equal(approveTurn.command, 'approve');
  assert.equal(fake.getApprovedRecord()?.approvalId, 'apr-1');
  assert.equal(fake.getApprovedRecord()?.accepted, true);

  const stopTurn = await runtime.handleTurn(OWNER, { text: '/stop #1' });
  assert.equal(stopTurn.command, 'stop');
  assert.equal(fake.getStoppedChatId(), 'chat-game-1');

  // Memory upsert & forget
  const remTurn = await runtime.handleTurn(OWNER, { text: '/remember user_profile:palette = Warm pastel sunset' });
  assert.equal(remTurn.command, 'remember');
  assert.ok(remTurn.state.memories.some((m) => m.key === 'palette'));

  const forgetTurn = await runtime.handleTurn(OWNER, { text: '/forget palette' });
  assert.equal(forgetTurn.command, 'forget');
  assert.ok(!forgetTurn.state.memories.some((m) => m.key === 'palette'));

  // Memory budget cap rejects oversized notes cleanly with INVALID_ARGUMENT
  await assert.rejects(
    () => store.upsertMemory(OWNER, {
      scope: 'user_profile',
      key: 'huge',
      content: 'x'.repeat(2000),
    }),
    (err: unknown) => isCloudError(err) && err.code === 'INVALID_ARGUMENT',
  );
});

test('Worker reconciliation back-fills completed and removed sessions without duplicating events', async () => {
  const store = createMemoryPersonalAgentStore();
  const fake = createFakeSessions();
  const runtime = createPersonalAgentRuntime({
    store,
    sessions: fake.port,
    publicOrigin: 'https://studio.example.com',
  });

  // Start a session asynchronously
  fake.port.startAsyncSession = async (_owner, input) => {
    const chatId = `chat-rec-${fake.details.size + 1}`;
    fake.details.set(chatId, {
      chatId,
      title: input.title,
      state: 'running',
      updatedAt: new Date().toISOString(),
      messageCount: 1,
      artifactCount: 0,
      pendingApprovalCount: 0,
      previewText: input.text,
      digest: '',
      artifacts: [],
      approvals: [],
    });
    return { chatId, state: 'running' };
  };

  const t1 = await runtime.handleTurn(OWNER, {
    text: 'Create a glowing neon forest poster with crisp white serif title and moody fog',
  });
  const chatId = t1.assistantMessage.activeWorkerChatId!;
  assert.ok(chatId);

  // Worker completes out of band
  const d1 = fake.details.get(chatId)!;
  d1.state = 'idle';
  d1.title = 'Neon Forest Poster';
  d1.digest = 'Poster rendered successfully.';
  d1.artifactCount = 1;

  const rec1 = await runtime.getState(OWNER);
  const act1 = rec1.activities.find((a) => a.chatId === chatId);
  assert.equal(act1?.status, 'completed');
  assert.equal(act1?.title, 'Neon Forest Poster');
  assert.equal(rec1.messages.filter((m) => m.role === 'event' && m.source.workerChatId === chatId).length, 1);

  // Second getState does NOT duplicate the event message
  const rec2 = await runtime.getState(OWNER);
  assert.equal(rec2.messages.filter((m) => m.role === 'event' && m.source.workerChatId === chatId).length, 1);

  // Removing a running session clears activeWorkerChatId and marks activity completed
  const t2 = await runtime.handleTurn(OWNER, {
    text: 'Build a retro pixel space arcade game with synthwave chiptune audio and boss rush',
  });
  const chat2 = t2.assistantMessage.activeWorkerChatId!;
  fake.details.delete(chat2);
  const afterDelete = await runtime.getState(OWNER);
  assert.equal(afterDelete.profile.activeWorkerChatId, null);
  assert.equal(afterDelete.activities.find((a) => a.chatId === chat2)?.status, 'completed');
});

test('Odi Brain handles conversational Q&A, multi-tool turns, channel async results, progress, and fallback on transient error', async () => {
  const store = createMemoryPersonalAgentStore();
  await store.updateProfile(OWNER, { persona: 'Warm, concise creative companion.' });
  await store.upsertMemory(OWNER, { scope: 'user_profile', key: 'style', content: 'Cozy pastel' });
  const fake = createFakeSessions();
  const pendingSettlers: Array<() => Promise<void>> = [];
  const assetId = 'asset-odi-99';
  const versionId = 'ver-odi-99';

  const sessionsWithAsync: PersonalAgentSessionsPort = {
    ...fake.port,
    async startAsyncSession(_owner, input, onSettled, onProgress) {
      await onProgress?.({ step: 'Rendering artwork', phase: 'worker' });
      const chatId = 'chat-brain-async-1';
      pendingSettlers.push(async () => {
        await onSettled({
          chatId,
          state: 'idle',
          assistantText: `Finished poster for: ${input.text}`,
          artifacts: [{
            id: 'art-poster',
            kind: 'asset-image',
            title: 'Nordic Poster',
            assetId,
            versionId,
            mimeType: 'image/png',
          }],
          approvals: [],
        });
      });
      return { chatId, state: 'running' };
    },
  };

  let publishedCount = 0;
  const deploy: ChannelDeployPort = {
    async publishProject(_owner, input) {
      publishedCount += 1;
      return { status: 'published', targetKind: input.targetKind, projectId: input.projectId, url: `https://live.example.com/${input.projectId}` };
    },
    async stopPublication(_owner, input) {
      return { status: 'stopped', targetKind: input.targetKind, projectId: input.projectId };
    },
    async getPublicationStatus(_owner, input) {
      return { status: 'not_published', targetKind: input.targetKind, projectId: input.projectId };
    },
  };

  let mode: 'qa' | 'multitool' | 'dispatch' | 'throw' = 'qa';
  const brain: PersonalAgentBrainPort = {
    async runTurn(req) {
      if (mode === 'throw') throw new Error('Simulated transient outage');
      if (mode === 'qa') {
        assert.ok(req.instructions.includes('Warm, concise creative companion.'));
        assert.ok(req.contextBlock.includes('Cozy pastel'));
        return { text: 'Direct creative answer without spawning a worker.', provider: 'mock' };
      }
      if (mode === 'multitool') {
        await req.executeTool('memory_remember', { scope: 'user_profile', key: 'aesthetic', content: 'Minimalist Nordic' });
        await req.executeTool('sessions_list', {});
        await req.executeTool('workspace_publish', { target: '#1', targetKind: 'game' });
        return { text: 'Remembered and published!', provider: 'mock' };
      }
      await req.executeTool('sessions_dispatch', { mode: 'new', title: 'Nordic Poster', prompt: 'Design coffee poster' });
      return { text: 'Started in background!', provider: 'mock' };
    },
  };

  const runtime = createPersonalAgentRuntime({
    store,
    sessions: sessionsWithAsync,
    deploy,
    publicOrigin: 'https://studio.example.com',
    brain,
  });

  // 1. Q&A
  const qaRes = await runtime.handleTurn(OWNER, { text: 'Give me two cozy game themes' });
  assert.equal(qaRes.assistantMessage.text, 'Direct creative answer without spawning a worker.');

  // 2. Multi-tool
  mode = 'multitool';
  const mtRes = await runtime.handleTurn(OWNER, { text: 'Remember Nordic and publish #1' });
  assert.equal(publishedCount, 1);
  assert.equal(mtRes.assistantMessage.toolCalls?.length, 3);
  assert.ok(mtRes.assistantMessage.links?.some((l) => l.url.startsWith('https://live.example.com/')));

  // 3. Async dispatch + progress + completion callback
  mode = 'dispatch';
  const progressSteps: string[] = [];
  const pushed: Array<{ text: string; artifacts?: unknown[]; links: Array<{ url: string }> }> = [];
  const chTurn = await runtime.channelPort.handleChannelTurn(OWNER, {
    channelId: 'ch-feishu',
    channelName: 'Feishu',
    platform: 'feishu',
    senderId: 'u-1',
    text: 'Design coffee poster',
    paidGenerationPolicy: 'auto',
    allowWebDeploy: true,
    requireDeployApproval: false,
    waitForResult: false,
    onProgress(ev) { progressSteps.push(ev.step); },
    async onAsyncResult(res) { pushed.push(res); },
  });
  assert.equal(chTurn.dispatchedBackground, true);
  assert.ok(progressSteps.some((s) => s.includes('Rendering artwork')));
  await pendingSettlers[0]!();
  assert.equal(pushed.length, 1);
  assert.ok(pushed[0]!.links.some((l) => l.url.includes(assetId) && l.url.includes(versionId)));

  // 4. DryRun preview writes zero messages
  const countBeforeDry = (await runtime.getState(OWNER)).messages.length;
  const dryTurn = await runtime.channelPort.handleChannelTurn(OWNER, {
    channelId: 'ch-feishu',
    channelName: 'Feishu',
    platform: 'feishu',
    senderId: 'u-1',
    text: 'Design coffee poster',
    paidGenerationPolicy: 'auto',
    allowWebDeploy: true,
    requireDeployApproval: false,
    dryRun: true,
  });
  assert.match(dryTurn.text, /\[Dry Run\]/);
  assert.equal((await runtime.getState(OWNER)).messages.length, countBeforeDry);

  // 5. Transient non-fatal Brain error falls back cleanly to deterministic routing
  mode = 'throw';
  const fbRes = await runtime.handleTurn(OWNER, { text: 'list my sessions' });
  assert.ok(fbRes.assistantMessage.toolCalls?.some((c) => c.name === 'sessions_list'));
});

test('Tapback reactions, quoted replies, and buildSessionLinks work end-to-end', async () => {
  const store = createMemoryPersonalAgentStore();
  const fake = createFakeSessions();
  let capturedBrainUserText = '';
  const runtime = createPersonalAgentRuntime({
    store,
    sessions: fake.port,
    publicOrigin: 'https://studio.example.com',
    brain: {
      async runTurn(input) {
        capturedBrainUserText = input.userText;
        return { text: 'Happy to elaborate on that idea!' };
      },
    },
  });
  const app = createPersonalAgentRoutes({ runtime, auth: createAuthMiddleware() });

  const firstRes = await app.request('/turns', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'Suggest a cozy theme' }),
  });
  assert.equal(firstRes.status, 200);
  const firstTurn = await firstRes.json() as { assistantMessage: { id: string } };
  const assistantMsgId = firstTurn.assistantMessage.id;

  const addReactRes = await app.request(`/messages/${assistantMsgId}/reactions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ emoji: '👍' }),
  });
  assert.equal(addReactRes.status, 200);
  const afterAdd = await addReactRes.json() as PersonalAgentStateSnapshot;
  assert.equal(afterAdd.messages.find((m) => m.id === assistantMsgId)?.reactions?.[0]?.emoji, '👍');

  const removeReactRes = await app.request(`/messages/${assistantMsgId}/reactions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ emoji: '👍' }),
  });
  assert.equal(removeReactRes.status, 200);
  const afterRemove = await removeReactRes.json() as PersonalAgentStateSnapshot;
  assert.equal(afterRemove.messages.find((m) => m.id === assistantMsgId)?.reactions, undefined);

  const replyRes = await app.request('/turns', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'Tell me more about the colors', replyToMessageId: assistantMsgId }),
  });
  assert.equal(replyRes.status, 200);
  assert.ok(capturedBrainUserText.includes('[Replying to earlier assistant message:'));

  const assetPrefix = ['/', 'motion-api', '/assets/'].join('');
  const links = buildSessionLinks('chat-startup-1', 'https://studio.example.com', [
    { kind: 'asset-image', title: 'Poster.png', assetId: 'asset-img-1', versionId: 'ver-1' },
    { kind: 'asset-audio', title: 'Voiceover.mp3', assetId: 'asset-aud-1', versionId: 'ver-2' },
    { kind: 'presentation-deck', title: 'Pitch Deck.pptx', downloadUrl: `${assetPrefix}deck-1/versions/v1/file?download=1` },
    { kind: 'design-project', title: 'Landing Page', projectId: 'proj-web-1' },
  ]);
  assert.ok(links.some((l) => l.label === 'Download Poster.png' && l.url.includes('asset-img-1')));
  assert.ok(links.some((l) => l.label === 'Download Voiceover.mp3' && l.url.includes('asset-aud-1')));
  assert.ok(links.some((l) => l.label === 'Open Pitch Deck.pptx' && l.url.includes('https://studio.example.com') && l.url.includes('deck-1')));
  assert.ok(links.some((l) => l.label === 'Preview Landing Page' && l.internalPath === '/design/projects/proj-web-1'));

  const manyLinks = buildSessionLinks(
    'chat-many-1',
    'https://studio.example.com',
    Array.from({ length: 7 }, (_, i) => ({
      kind: 'asset-image' as const,
      title: `Poster ${i + 1}`,
      assetId: `asset-${i + 1}`,
      versionId: 'v1',
    })),
  );
  assert.equal(manyLinks.length, 6);
  assert.ok(
    manyLinks.some((l) => l.label === 'View task' && l.internalPath === '/agent/chat-many-1'),
    'View task link must remain preserved when >= 6 artifacts are present',
  );
});

test('Lossless >200 archive rotation, rolling LLM compaction, extractive fallback, and 90-day TTL purge with watermark repair', async () => {
  const store = createMemoryPersonalAgentStore();
  let summarizeCalls = 0;
  let resetCalls = 0;
  const brain: PersonalAgentBrainPort = {
    async summarize(req) {
      summarizeCalls += 1;
      assert.ok(req.userText.includes('messages_to_compact'));
      return JSON.stringify({
        rollingSummary: 'User prefers warm orange + sky blue palette; launched retro arcade.',
        chapterSummary: 'Agreed on warm orange + sky blue palette.',
        memories: [{ scope: 'user_profile', key: 'palette_pref', content: 'Warm orange with sky blue' }],
      });
    },
    resetSession() { resetCalls += 1; },
    async runTurn(req) {
      const searchRes = await req.executeTool('history_search', { query: 'sky lantern' });
      const hits = (searchRes.output as { hits: Array<{ messageId: string }> }).hits;
      const readRes = await req.executeTool('history_read', { aroundMessageId: hits[0]!.messageId, limit: 3 });
      const msgs = (readRes.output as { messages: Array<{ text: string }> }).messages;
      return { text: `Found: ${msgs.map((m) => m.text).join(' | ')}` };
    },
  };
  const runtime = createPersonalAgentRuntime({
    store,
    sessions: createFakeSessions().port,
    publicOrigin: 'https://studio.example.com',
    brain,
  });

  // Insert 225 messages: first 15 are 120 days old (expired), remaining 210 are recent
  const nowMs = Date.now();
  const expiredBaseMs = nowMs - 120 * 24 * 60 * 60 * 1000;
  const recentBaseMs = nowMs - 5 * 24 * 60 * 60 * 1000;
  for (let i = 1; i <= 225; i += 1) {
    const ts = i <= 15
      ? new Date(expiredBaseMs + i * 60_000).toISOString()
      : new Date(recentBaseMs + i * 60_000).toISOString();
    await store.appendMessage(OWNER, {
      id: `msg-${String(i).padStart(3, '0')}`,
      role: i % 2 === 1 ? 'user' : 'assistant',
      text: i === 20
        ? 'Our launch campaign uses the sky lantern festival theme.'
        : `Turn #${i} discussion`,
      source: i === 20 ? { kind: 'channel', platform: 'discord', channelName: 'Launch' } : { kind: 'web' },
      createdAt: ts,
    });
  }

  const counts = await store.countMessages(OWNER);
  assert.equal(counts.total, 225);
  assert.equal(counts.hot, 200);
  assert.equal(counts.archived, 25);

  // Cross-archive pagination
  const tail = await store.listMessagesPage(OWNER, { limit: 200 });
  assert.equal(tail.hasMore, true);
  assert.equal(tail.oldestMessageId, 'msg-026');
  const older = await store.listMessagesPage(OWNER, { beforeId: tail.oldestMessageId!, limit: 50 });
  assert.equal(older.messages.length, 25);
  assert.equal(older.oldestMessageId, 'msg-001');

  // Rolling compaction promotes memories and sets watermark
  const compacted = await runtime.compactNow(OWNER, { trigger: 'auto' });
  assert.equal(compacted.compacted, true);
  assert.equal(compacted.mode, 'llm');
  assert.equal(summarizeCalls, 1);
  assert.equal(resetCalls, 1);

  // Verify buildOdiHistory retains newest tail of long digests
  const longDigest = `VERY_OLD_SENTINEL\n${'MIDDLE '.repeat(500)}\nLATEST_DECISION: warm orange`;
  const hist = buildOdiHistory(await store.listAllMessages(OWNER), {
    compactedDigest: longDigest,
    compactedThroughMessageId: 'msg-209',
  });
  assert.ok(hist[0]!.text.includes('LATEST_DECISION: warm orange'));
  assert.ok(!hist[0]!.text.includes('VERY_OLD_SENTINEL'));

  // Dynamic recall via Brain tool loop
  const recallTurn = await runtime.handleTurn(OWNER, { text: 'What launch theme did we choose?' });
  assert.ok(recallTurn.assistantMessage.text.includes('sky lantern festival theme'));

  // Set watermark onto an expired message, then run 90-day TTL purge
  await store.updateProfile(OWNER, { compactedThroughMessageId: 'msg-010', compactedMessageCount: 10 });
  const purgeRes = await runtime.purgeExpiredArchive(OWNER, { retentionDays: 90 });
  assert.equal(purgeRes.purgedCount, 15);
  assert.equal(purgeRes.retentionDays, 90);

  const afterPurgeProfile = await store.getProfile(OWNER);
  assert.equal(afterPurgeProfile.compactedThroughMessageId, null);
  assert.equal(afterPurgeProfile.compactedMessageCount, 0);

  // Expired message gone, recent message intact, archive.ttl_purge audit event logged
  assert.equal(await store.getMessageById(OWNER, 'msg-001'), null);
  assert.ok(await store.getMessageById(OWNER, 'msg-020'));
  const audits = await store.listAuditLogs(OWNER, 20);
  assert.ok(audits.some((a) => a.action === 'archive.ttl_purge' && a.detail?.purgedCount === 15));

  // Extractive compaction fallback when no LLM brain is configured
  const offlineStore = createMemoryPersonalAgentStore();
  const offlineRuntime = createPersonalAgentRuntime({
    store: offlineStore,
    sessions: createFakeSessions().port,
    publicOrigin: 'https://studio.example.com',
  });
  for (let i = 1; i <= 10; i += 1) {
    await offlineStore.appendMessage(OWNER, {
      id: `off-${i}`,
      role: i % 2 === 1 ? 'user' : 'assistant',
      text: `Offline note #${i}`,
      source: { kind: 'web' },
    });
  }
  const ex = await offlineRuntime.compactNow(OWNER, { trigger: 'manual', focus: 'offline' });
  assert.equal(ex.compacted, true);
  assert.equal(ex.mode, 'extractive');
  assert.ok(ex.summary?.includes('Offline note #1'));
});

test('AMR Model Gateway (llm-client.ts): enforces internal-token in cloud mode, rejects direct upstream API keys with 0 calls, and does 0 retries on 5xx/timeout', async () => {
  // 1. Direct upstream keys in cloud env MUST throw CloudError with cloud_llm_direct_key_forbidden guardrail
  for (const keyName of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'OPENMOTION_PERSONAL_AGENT_API_KEY']) {
    assert.throws(
      () => resolveEnvLlmConfig({ APP_DEPLOYMENT_MODE: 'cloud', [keyName]: 'sk-forbidden-key' }),
      (err: unknown) => isCloudError(err)
        && err.code === 'INVALID_ARGUMENT'
        && err.details?.guardrail === 'cloud_llm_direct_key_forbidden',
      `expected cloud_llm_direct_key_forbidden for ${keyName}`,
    );
  }

  // 2. Cloud env with AMR_API_INTERNAL_URL resolves to internal-token gateway config
  const amrCfg = resolveEnvLlmConfig({
    APP_DEPLOYMENT_MODE: 'cloud',
    AMR_API_INTERNAL_URL: 'http://amr-api.internal:3000',
    OPENDESIGN_INTERNAL_API_TOKEN: 'internal-secret-tok',
  });
  assert.ok(amrCfg);
  assert.equal(amrCfg.provider, 'amr-gateway');
  assert.equal(amrCfg.authMode, 'internal-token');
  assert.equal(amrCfg.baseUrl, 'http://amr-api.internal:3000/v1');

  // 3. createHttpLlmBrainPort with cloudMode=true rejects direct bearer config with 0 HTTP calls
  let directCalls = 0;
  const directPort = createHttpLlmBrainPort(
    () => ({
      provider: 'openai',
      protocol: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-direct',
      model: 'gpt-4.1-mini',
      authMode: 'bearer',
    }),
    (async () => {
      directCalls += 1;
      return new Response('{}', { status: 200 });
    }) as typeof fetch,
    { cloudMode: true },
  );
  await assert.rejects(
    () => directPort.runTurn({
      owner: OWNER,
      instructions: 'Odi',
      contextBlock: '',
      history: [],
      userText: 'hi',
      tools: [],
      async executeTool() { return { ok: true, output: {} }; },
    }),
    (err: unknown) => isCloudError(err) && err.details?.guardrail === 'cloud_llm_direct_key_forbidden',
  );
  assert.equal(directCalls, 0);

  // 4. AMR gateway call sends x-internal-token (NEVER Authorization: Bearer) and forwards workspace/user/request headers
  const capturedHeaders: Array<Record<string, string>> = [];
  const amrPort = createHttpLlmBrainPort(
    () => amrCfg,
    (async (_url, init) => {
      capturedHeaders.push((init?.headers ?? {}) as Record<string, string>);
      return new Response(JSON.stringify({
        choices: [{ message: { role: 'assistant', content: 'Routed via AMR!' } }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch,
    { cloudMode: true },
  );
  const gwRes = await amrPort.runTurn({
    owner: OWNER,
    instructions: 'Odi',
    contextBlock: '',
    history: [],
    userText: 'hi',
    requestId: 'req-gw-123',
    tools: [],
    async executeTool() { return { ok: true, output: {} }; },
  });
  assert.equal(gwRes?.text, 'Routed via AMR!');
  assert.equal(capturedHeaders[0]!['x-internal-token'], 'internal-secret-tok');
  assert.equal(capturedHeaders[0]!['x-workspace-id'], OWNER.workspaceId);
  assert.equal(capturedHeaders[0]!['x-user-id'], OWNER.ownerId);
  assert.equal(capturedHeaders[0]!['x-request-id'], 'req-gw-123');
  assert.equal(capturedHeaders[0]!.Authorization, undefined);

  // 5. Strict 0 retries on HTTP 503
  let err503Attempts = 0;
  const failingPort = createHttpLlmBrainPort(
    () => amrCfg,
    (async () => {
      err503Attempts += 1;
      return new Response(JSON.stringify({ error: { message: 'upstream 503' } }), { status: 503 });
    }) as typeof fetch,
    { cloudMode: true },
  );
  await assert.rejects(
    () => failingPort.runTurn({
      owner: OWNER,
      instructions: 'Odi',
      contextBlock: '',
      history: [],
      userText: 'hi',
      tools: [],
      async executeTool() { return { ok: true, output: {} }; },
    }),
  );
  assert.equal(err503Attempts, 1);

  // 6. Strict 0 retries on read timeout
  let timeoutAttempts = 0;
  const timeoutPort = createHttpLlmBrainPort(
    () => ({ ...amrCfg, timeoutMs: 25 }),
    (async (_url, init) => {
      timeoutAttempts += 1;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason ?? new Error('aborted')), { once: true });
      });
    }) as typeof fetch,
    { cloudMode: true },
  );
  await assert.rejects(
    () => timeoutPort.runTurn({
      owner: OWNER,
      instructions: 'Odi',
      contextBlock: '',
      history: [],
      userText: 'hi',
      tools: [],
      async executeTool() { return { ok: true, output: {} }; },
    }),
  );
  assert.equal(timeoutAttempts, 1);
});

test('AMR Billing Preflight (amr-billing.ts): GET /api/v1/workspaces/{id}/billing/preflight with x-internal-token only, 200/403/422/402/5xx/timeout & 0 retries + runtime circuit-break', async () => {
  const seenRequests: Array<{ url: string; method: string; headers: Record<string, string> }> = [];
  const blockedEvents: BillingPreflightBlockedEvent[] = [];
  let nextResponse: () => Promise<Response> = async () => new Response(JSON.stringify({ allowed: true, plan: 'pro' }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

  const fakeFetch = (async (url: string | URL, init?: RequestInit) => {
    seenRequests.push({
      url: String(url),
      method: String(init?.method ?? 'GET'),
      headers: (init?.headers ?? {}) as Record<string, string>,
    });
    return nextResponse();
  }) as typeof fetch;

  let innerLlmCalls = 0;
  const innerBrain: PersonalAgentBrainPort = {
    async runTurn() {
      innerLlmCalls += 1;
      return { text: 'Paid workspace reply', provider: 'amr-gateway' };
    },
    async summarize() {
      innerLlmCalls += 1;
      return '{"rollingSummary":"ok","chapterSummary":"ok","memories":[]}';
    },
  };

  const gatedBrain = createAmrGatedBrainPort({
    inner: innerBrain,
    amrBaseUrl: 'http://amr.internal:8080',
    internalToken: 's2s-internal-token',
    preflightTimeoutMs: 40,
    fetchImpl: fakeFetch,
    onPreflightBlocked: (ev) => { blockedEvents.push(ev); },
  });

  const makeTurnReq = (requestId: string) => ({
    owner: OWNER,
    instructions: 'Odi',
    contextBlock: '',
    history: [],
    userText: 'hello',
    requestId,
    tools: [],
    async executeTool() { return { ok: true, output: {} }; },
  });

  // 1. HTTP 200 paid workspace -> allows LLM call and uses x-internal-token ONLY (no Authorization header)
  const okRes = await gatedBrain.runTurn(makeTurnReq('req-paid-1'));
  assert.equal(okRes?.text, 'Paid workspace reply');
  assert.equal(innerLlmCalls, 1);
  assert.equal(seenRequests[0]!.method, 'GET');
  assert.equal(seenRequests[0]!.url, 'http://amr.internal:8080/api/v1/workspaces/ws-personal/billing/preflight');
  assert.equal(seenRequests[0]!.headers['x-internal-token'], 's2s-internal-token');
  assert.equal(seenRequests[0]!.headers['x-request-id'], 'req-paid-1');
  assert.equal(seenRequests[0]!.headers.Authorization, undefined);
  assert.equal(seenRequests[0]!.headers.authorization, undefined);

  // 2. HTTP 403 free tier -> blocked, 0 LLM calls, structured callback emitted
  nextResponse = async () => new Response(JSON.stringify({ code: 'free_tier_not_allowed', message: 'Upgrade plan required' }), {
    status: 403,
    headers: { 'Content-Type': 'application/json' },
  });
  await assert.rejects(
    () => gatedBrain.runTurn(makeTurnReq('req-free-2')),
    (err: unknown) => isCloudError(err) && err.code === 'FORBIDDEN' && err.details?.billingGate === 'amr_preflight',
  );
  assert.equal(innerLlmCalls, 1);
  assert.equal(blockedEvents.at(-1)?.reason, 'free_tier_blocked');
  assert.equal(blockedEvents.at(-1)?.requestId, 'req-free-2');

  // 3. HTTP 422 usage_limit_exceeded -> circuit-break, 0 LLM calls, callback emitted
  nextResponse = async () => new Response(JSON.stringify({ code: 'usage_limit_exceeded', message: 'Daily limit reached' }), {
    status: 422,
    headers: { 'Content-Type': 'application/json' },
  });
  await assert.rejects(
    () => gatedBrain.runTurn(makeTurnReq('req-limit-3')),
    (err: unknown) => isCloudError(err) && err.code === 'QUOTA_EXCEEDED' && err.details?.billingCode === 'usage_limit_exceeded',
  );
  assert.equal(innerLlmCalls, 1);
  assert.equal(blockedEvents.at(-1)?.reason, 'daily_limit_exceeded');
  assert.equal(blockedEvents.at(-1)?.status, 422);

  // 4. HTTP 402 insufficient balance -> circuit-break, 0 LLM calls, callback emitted
  nextResponse = async () => new Response(JSON.stringify({ code: 'insufficient_balance', message: 'Out of credits' }), {
    status: 402,
    headers: { 'Content-Type': 'application/json' },
  });
  await assert.rejects(
    () => gatedBrain.runTurn(makeTurnReq('req-bal-4')),
    (err: unknown) => isCloudError(err) && err.code === 'QUOTA_EXCEEDED' && err.details?.billingCode === 'insufficient_balance',
  );
  assert.equal(innerLlmCalls, 1);
  assert.equal(blockedEvents.at(-1)?.reason, 'insufficient_balance');
  assert.equal(blockedEvents.at(-1)?.status, 402);

  // 5. HTTP 500 -> strict 0 retries, requestId preserved
  const reqCountBefore500 = seenRequests.length;
  nextResponse = async () => new Response(JSON.stringify({ error: 'internal error' }), { status: 500 });
  await assert.rejects(
    () => gatedBrain.runTurn(makeTurnReq('req-500-5')),
    (err: unknown) => isCloudError(err)
      && err.code === 'SERVICE_UNAVAILABLE'
      && err.details?.requestId === 'req-500-5',
  );
  assert.equal(seenRequests.length, reqCountBefore500 + 1);
  assert.equal(blockedEvents.at(-1)?.reason, 'upstream_error');

  // 6. Read timeout -> strict 0 retries, requestId preserved
  let timeoutFetches = 0;
  const timeoutBrain = createAmrGatedBrainPort({
    inner: innerBrain,
    amrBaseUrl: 'http://amr.internal:8080',
    internalToken: 's2s-internal-token',
    preflightTimeoutMs: 20,
    fetchImpl: (async (_u, init) => {
      timeoutFetches += 1;
      return new Promise<Response>((_res, rej) => {
        init?.signal?.addEventListener('abort', () => rej(init.signal?.reason ?? new Error('aborted')), { once: true });
      });
    }) as typeof fetch,
  });
  await assert.rejects(
    () => timeoutBrain.runTurn(makeTurnReq('req-timeout-6')),
    (err: unknown) => isCloudError(err)
      && err.code === 'SERVICE_UNAVAILABLE'
      && err.details?.billingCode === 'billing_preflight_unavailable'
      && err.details?.requestId === 'req-timeout-6',
  );
  assert.equal(timeoutFetches, 1);

  // Direct preflightWorkspaceBilling helper check for HTTP 200 structured denial
  const softDeny = await preflightWorkspaceBilling({
    baseUrl: 'http://amr.internal:8080',
    workspaceId: OWNER.workspaceId,
    internalToken: 's2s-internal-token',
    requestId: 'req-soft-7',
    fetchImpl: (async () => new Response(JSON.stringify({
      allowed: true,
      dailyQuota: { enforced: true, remainingTokens: 0 },
    }), { status: 200 })) as typeof fetch,
  });
  assert.equal(softDeny.allowed, false);
  assert.equal(softDeny.status, 422);
  assert.equal(softDeny.code, 'usage_limit_exceeded');

  // 7. Runtime circuit-break: when preflight returns 422, runtime.handleTurn rethrows CloudError with 0 fallback & 0 Work Agent spawns
  const store = createMemoryPersonalAgentStore();
  const fakeSessions = createFakeSessions();
  let spawned = 0;
  fakeSessions.port.createAndRunSession = async () => { spawned += 1; throw new Error('must not spawn'); };
  fakeSessions.port.startAsyncSession = async () => { spawned += 1; throw new Error('must not spawn'); };

  nextResponse = async () => new Response(JSON.stringify({ code: 'usage_limit_exceeded', message: 'Daily cap hit' }), { status: 422 });
  const runtime = createPersonalAgentRuntime({
    store,
    sessions: fakeSessions.port,
    publicOrigin: 'https://studio.example.com',
    brain: gatedBrain,
  });
  await assert.rejects(
    () => runtime.handleTurn(OWNER, { text: 'Create a detailed animated trailer for our launch with music and voiceover' }),
    (err: unknown) => isCloudError(err) && err.code === 'QUOTA_EXCEEDED' && err.details?.billingGate === 'amr_preflight',
  );
  assert.equal(spawned, 0);
  assert.equal(innerLlmCalls, 1);
});

test('Proactive briefs and memory digest helpers generate expected structure', () => {
  const digest = buildMemoryDigest([], [], { name: 'Odi' }, { locale: 'en' });
  assert.ok(digest.includes('Odi'));
  const briefs = generateProactiveBriefs({
    memories: [],
    sessions: [],
    schedules: [],
    dismissedIds: [],
    feedbackMap: {},
    locale: 'en',
  });
  assert.equal(briefs.length, 2);
  assert.equal(briefs[0]!.kind, 'creative_spark');
});

test('Odi Link Cloud LLM Gateway: prefers OPENDESIGN_LINK_URL, sends AMR 4-tuple headers, discovers default model, and maps Link 401/402/403/429 with 0 retries', async () => {
  resetDefaultPilotModelCacheForTests();
  try {
    // 1. Prefers OPENDESIGN_LINK_URL over AMR_API_INTERNAL_URL and defaults to deepseek-v4.1-flash
    const linkCfg = resolveEnvLlmConfig({
      APP_DEPLOYMENT_MODE: 'cloud',
      OPENDESIGN_LINK_URL: 'https://link.internal.test',
      AMR_API_INTERNAL_URL: 'https://amr.internal.test',
      PILOT_URLS: 'http://pilot-a.internal:9000,http://pilot-b.internal:9000',
      OPENDESIGN_INTERNAL_API_TOKEN: 'internal-link-tok',
    });
    assert.ok(linkCfg);
    assert.equal(linkCfg.baseUrl, 'https://link.internal.test/v1');
    assert.equal(linkCfg.model, DEFAULT_CLOUD_LLM_MODEL);
    assert.equal(DEFAULT_CLOUD_LLM_MODEL, 'deepseek-v4.1-flash');
    assert.equal(linkCfg.hasExplicitModel, false);

    // 2. Pilot /v1/models discovery caches result for 5m and falls back cleanly on error
    let modelFetches = 0;
    const mockModelFetch = (async (url) => {
      modelFetches += 1;
      assert.equal(String(url), 'http://pilot-a.internal:9000/v1/models');
      return new Response(JSON.stringify({
        models: [
          { provider: 'openai', id: 'other-model', default: false },
          { provider: 'deepseek', id: 'deepseek-live-default', default: true },
        ],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;
    assert.equal(await discoverDefaultPilotModel('http://pilot-a.internal:9000', mockModelFetch, { now: () => 1_000 }), 'deepseek-live-default');
    assert.equal(await discoverDefaultPilotModel('http://pilot-a.internal:9000', mockModelFetch, { now: () => 60_000 }), 'deepseek-live-default');
    assert.equal(modelFetches, 1);

    const failingModelFetch = (async () => new Response('down', { status: 503 })) as typeof fetch;
    assert.equal(await discoverDefaultPilotModel('http://pilot-down.internal:9000', failingModelFetch), DEFAULT_CLOUD_LLM_MODEL);

    // 3. Sends canonical Link Cloud Internal-Token headers (zero Authorization: Bearer) and discovered model
    const capturedCalls: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];
    const linkPort = createHttpLlmBrainPort(
      () => linkCfg,
      (async (url, init) => {
        const u = String(url);
        if (u.endsWith('/v1/models')) {
          return new Response(JSON.stringify({
            models: [{ provider: 'deepseek', id: 'deepseek-live-default', default: true }],
          }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        capturedCalls.push({
          url: u,
          headers: (init?.headers ?? {}) as Record<string, string>,
          body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
        });
        return new Response(JSON.stringify({
          choices: [{ message: { role: 'assistant', content: 'ok from link' } }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }) as typeof fetch,
      {
        cloudMode: true,
        clientSource: 'openmotion',
        resolveOwnerIdentity: async () => ({
          appUserId: 'app-u-1',
          externalWorkspaceId: 'ext-ws-1',
          amrWorkspaceMemberId: 'mem-1',
          amrWorkspaceRole: 'owner',
          amrWorkspaceLifecycleState: 'active',
          effectiveWriteAccess: 'writable',
        }),
      },
    );
    const okRes = await linkPort.runTurn({
      owner: OWNER,
      instructions: 'Odi',
      contextBlock: '',
      history: [],
      userText: 'hello',
      requestId: 'req-link-1',
      tools: [],
      async executeTool() { return { ok: true, output: {} }; },
    });
    assert.equal(okRes?.text, 'ok from link');
    assert.equal(okRes?.model, 'deepseek-live-default');
    assert.equal(capturedCalls[0]?.url, 'https://link.internal.test/v1/chat/completions');
    assert.equal(capturedCalls[0]?.body.model, 'deepseek-live-default');
    const hdr = capturedCalls[0]!.headers;
    assert.equal(hdr['x-internal-token'], 'internal-link-tok');
    assert.equal(hdr['x-workspace-team-id'], 'ext-ws-1');
    assert.equal(hdr['x-workspace-member-id'], 'mem-1');
    assert.equal(hdr['x-workspace-role'], 'owner');
    assert.equal(hdr['x-workspace-lifecycle-state'], 'active');
    assert.equal(hdr['x-vela-workspace-id'], 'ext-ws-1');
    assert.equal(hdr['x-vela-product-app-user-id'], 'app-u-1');
    assert.equal(hdr['X-AMR-Client-Source'], 'openmotion');
    assert.equal(hdr['x-request-id'], 'req-link-1');
    assert.equal(hdr.Authorization, undefined);

    // 4. Link HTTP errors map cleanly with 0 retries
    const cases: Array<{ status: number; body: Record<string, unknown>; expectedErrorCode: string; expectedCode: string }> = [
      { status: 402, body: { error: { code: 'insufficient_balance', message: 'no credits' } }, expectedErrorCode: 'BILLING_INSUFFICIENT_CREDITS', expectedCode: 'QUOTA_EXCEEDED' },
      { status: 403, body: { error: { code: 'tier_model_not_entitled', message: 'upgrade plan' } }, expectedErrorCode: 'MODEL_NOT_ENTITLED', expectedCode: 'FORBIDDEN' },
      { status: 401, body: { error: { code: 'invalid_internal_token', message: 'bad token' } }, expectedErrorCode: 'CLOUD_MODEL_AUTH_FAILED', expectedCode: 'UNAUTHORIZED' },
      { status: 401, body: { error: { code: 'missing_workspace_context', message: 'missing workspace' } }, expectedErrorCode: 'CLOUD_MODEL_AUTH_FAILED', expectedCode: 'UNAUTHORIZED' },
      { status: 429, body: { error: { code: 'rate_limited', message: 'slow down' } }, expectedErrorCode: 'BILLING_RATE_LIMITED', expectedCode: 'RATE_LIMITED' },
    ];
    for (const c of cases) {
      let attempts = 0;
      const errPort = createHttpLlmBrainPort(
        () => ({ ...linkCfg, hasExplicitModel: true }),
        (async () => {
          attempts += 1;
          return new Response(JSON.stringify(c.body), { status: c.status, headers: { 'Content-Type': 'application/json' } });
        }) as typeof fetch,
        { cloudMode: true },
      );
      await assert.rejects(
        () => errPort.runTurn({
          owner: OWNER,
          instructions: 'Odi',
          contextBlock: '',
          history: [],
          userText: 'hi',
          tools: [],
          async executeTool() { return { ok: true, output: {} }; },
        }),
        (err: unknown) => isCloudError(err)
          && err.code === c.expectedCode
          && err.status === c.status
          && err.retryable === false
          && err.details?.errorCode === c.expectedErrorCode,
      );
      assert.equal(attempts, 1);
    }
  } finally {
    resetDefaultPilotModelCacheForTests();
  }
});

test('personal-agent handleTurn rolls back user message when fatal brain error rejects turn (OPEND-8732)', async () => {
  const store = createMemoryPersonalAgentStore();
  const runtime = createPersonalAgentRuntime({
    store,
    sessions: createFakeSessions().port,
    publicOrigin: 'https://app.example.test',
    brain: {
      async runTurn() {
        throw new CloudError('UNAUTHORIZED', 'Billing service token rejected', {
          status: 401,
          retryable: false,
          details: {
            billingGate: 'amr_preflight',
            errorCode: 'BILLING_SERVICE_UNAUTHENTICATED',
            httpStatus: 401,
          },
        });
      },
    },
  });

  await assert.rejects(
    () => runtime.handleTurn(OWNER, { text: 'TEST_WEB_ODI_01' }, { kind: 'web' }),
    (err: unknown) => isCloudError(err) && err.status === 401 && err.details?.errorCode === 'BILLING_SERVICE_UNAUTHENTICATED',
  );

  const page = await store.listMessagesPage(OWNER, { limit: 20 });
  assert.equal(page.messages.length, 0, 'fatal 401 must not leave an orphan user message persisted');
});

test('personal-agent /deploy stop stops publication or requests approval and never falls back to publish (OPEND-8920)', async () => {
  const store = createMemoryPersonalAgentStore();
  const fake = createFakeSessions();
  let publishCalls = 0;
  let stopCalls = 0;
  let statusCalls = 0;
  const lastStopInputs: Array<{ targetKind: string; projectId: string; requireApproval: boolean }> = [];

  await store.updateProfile(OWNER, { activeWorkerChatId: 'chat-game-1' });

  const runtime = createPersonalAgentRuntime({
    store,
    sessions: fake.port,
    publicOrigin: 'https://app.example.test',
    deploy: {
      async publishProject(_owner, input) {
        publishCalls += 1;
        return { status: 'published', targetKind: input.targetKind, projectId: input.projectId, url: 'https://live.example.test/game' };
      },
      async getPublicationStatus(_owner, input) {
        statusCalls += 1;
        return { status: 'published', targetKind: input.targetKind, projectId: input.projectId, url: 'https://live.example.test/game' };
      },
      async stopPublication(_owner, input) {
        stopCalls += 1;
        lastStopInputs.push({ targetKind: input.targetKind, projectId: input.projectId, requireApproval: Boolean(input.requireApproval) });
        return input.requireApproval
          ? { status: 'approval_required', targetKind: input.targetKind, projectId: input.projectId, approvalUrl: 'https://app.example.test/approve-stop' }
          : { status: 'stopped', targetKind: input.targetKind, projectId: input.projectId, message: 'Publication stopped.' };
      },
    },
  });

  // 1. Bare `/deploy stop` with requireDeployApproval=true requests stop confirmation and never publishes
  const stopWithApproval = await runtime.channelPort.handleChannelTurn(OWNER, {
    channelId: 'ch-feishu',
    channelName: 'Feishu Bot',
    platform: 'feishu',
    senderId: 'ou_owner',
    text: '/deploy stop',
    command: 'deploy',
    commandArgs: 'stop',
    allowWebDeploy: true,
    requireDeployApproval: true,
  });
  assert.equal(publishCalls, 0, '/deploy stop must never invoke publishProject');
  assert.equal(stopCalls, 1);
  assert.deepEqual(lastStopInputs[0], { targetKind: 'game', projectId: 'proj-game-1', requireApproval: true });
  assert.match(stopWithApproval.title ?? '', /stop/i);
  assert.equal(stopWithApproval.links[0]?.url, 'https://app.example.test/approve-stop');

  // 2. Explicit `/deploy stop game space` targets explicit projectId even if a session title contains "space"
  const stopDirect = await runtime.channelPort.handleChannelTurn(OWNER, {
    channelId: 'ch-feishu',
    channelName: 'Feishu Bot',
    platform: 'feishu',
    senderId: 'ou_owner',
    text: '/deploy stop game space',
    command: 'deploy',
    commandArgs: 'stop game space',
    allowWebDeploy: true,
    requireDeployApproval: false,
  });
  assert.equal(publishCalls, 0);
  assert.equal(stopCalls, 2);
  assert.deepEqual(lastStopInputs[1], { targetKind: 'game', projectId: 'space', requireApproval: false });
  assert.match(stopDirect.title ?? '', /stopped/i);

  // 3. `/deploy stop unknown-target` reports not found instead of falling back to publish or active session
  const stopUnknown = await runtime.channelPort.handleChannelTurn(OWNER, {
    channelId: 'ch-feishu',
    channelName: 'Feishu Bot',
    platform: 'feishu',
    senderId: 'ou_owner',
    text: '/deploy stop nonexistent',
    command: 'deploy',
    commandArgs: 'stop nonexistent',
    allowWebDeploy: true,
    requireDeployApproval: false,
  });
  assert.equal(publishCalls, 0);
  assert.equal(stopCalls, 2);
  assert.match(stopUnknown.text, /Could not find/i);

  // 4. `/deploy status` queries publication status without publishing
  const statusRes = await runtime.channelPort.handleChannelTurn(OWNER, {
    channelId: 'ch-feishu',
    channelName: 'Feishu Bot',
    platform: 'feishu',
    senderId: 'ou_owner',
    text: '/deploy status',
    command: 'deploy',
    commandArgs: 'status',
    allowWebDeploy: true,
    requireDeployApproval: false,
  });
  assert.equal(publishCalls, 0);
  assert.equal(statusCalls, 1);
  assert.match(statusRes.title ?? '', /status/i);

  // 5. `/deploy stop` when stopPublication throws NOT_FOUND normalizes cleanly to not_published instead of throwing
  const notFoundStore = createMemoryPersonalAgentStore();
  await notFoundStore.updateProfile(OWNER, { activeWorkerChatId: 'chat-game-1' });
  const notFoundRuntime = createPersonalAgentRuntime({
    store: notFoundStore,
    sessions: fake.port,
    deploy: {
      publishProject: async () => { throw new Error('must not publish'); },
      stopPublication: async () => {
        const err = Object.assign(new Error('Publication not found'), { code: 'NOT_FOUND', status: 404 });
        throw err;
      },
      getPublicationStatus: async () => ({ status: 'not_published', targetKind: 'game', projectId: 'game-proj-42' }),
    },
    publicOrigin: 'https://studio.example.test',
  });
  const notPubRes = await notFoundRuntime.channelPort.handleChannelTurn(OWNER, {
    channelId: 'ch-feishu',
    channelName: 'Feishu Bot',
    platform: 'feishu',
    senderId: 'ou_owner',
    text: '/deploy stop',
    command: 'deploy',
    commandArgs: 'stop',
    allowWebDeploy: true,
    requireDeployApproval: false,
  });
  assert.match(notPubRes.text, /not currently published/i);
});

test('A3: toolSessionsControl rejects stale explicit approvalId without mutating newer pending approval', async () => {
  const store = createMemoryPersonalAgentStore();
  const fake = createFakeSessions();
  fake.details.get('chat-vid-2')!.approvals = [{
    id: 'approval-new',
    title: 'Generate newer 4K trailer',
    target: 'video-gen',
    estimatedCredits: 25,
  }];

  let answerCalls = 0;
  const originalAnswer = fake.port.answerSessionApproval.bind(fake.port);
  fake.port.answerSessionApproval = async (owner, chatId, approvalId, accepted) => {
    answerCalls += 1;
    return originalAnswer(owner, chatId, approvalId, accepted);
  };

  // Direct meta-tool call with stale approval ID must fail cleanly with 0 mutations.
  const staleMeta = await toolSessionsControl(
    { owner: OWNER, store, sessions: fake.port, publicOrigin: 'https://studio.example.com' },
    { chatId: 'chat-vid-2', action: 'approve', approvalId: 'approval-old' },
  );
  assert.equal(staleMeta.data.ok, false);
  assert.equal(staleMeta.toolCall.ok, false);
  assert.match(staleMeta.data.message, /no longer pending|resolved/i);
  assert.equal(answerCalls, 0);
  assert.equal(fake.details.get('chat-vid-2')!.approvals[0]?.id, 'approval-new');

  // Slash command and session action with stale approval ID also refuse to approve approval-new.
  const runtime = createPersonalAgentRuntime({
    store,
    sessions: fake.port,
    publicOrigin: 'https://studio.example.com',
  });
  const slashRes = await runtime.handleTurn(OWNER, { text: '/approve #2 approval-old' });
  assert.equal(answerCalls, 0);
  assert.match(slashRes.assistantMessage.text, /no longer pending|resolved/i);

  await runtime.runSessionAction(OWNER, 'chat-vid-2', { action: 'reject', approvalId: 'approval-old' });
  assert.equal(answerCalls, 0);

  // Explicit matching approval ID succeeds.
  const validRes = await runtime.handleTurn(OWNER, { text: '/approve #2 approval-new' });
  assert.equal(answerCalls, 1);
  assert.equal(fake.getApprovedRecord()?.approvalId, 'approval-new');
  assert.equal(fake.getApprovedRecord()?.accepted, true);
  assert.match(validRes.assistantMessage.text, /Approved/);
});

test('A18: runtime handleTurn accepts action-only channel turns when channelOpts.command is set with empty text', async () => {
  const store = createMemoryPersonalAgentStore();
  const fake = createFakeSessions();
  const runtime = createPersonalAgentRuntime({
    store,
    sessions: fake.port,
    publicOrigin: 'https://studio.example.com',
  });

  // Action-only button interaction (empty text + explicit command & args) must not throw.
  const channelRes = await runtime.channelPort.handleChannelTurn(OWNER, {
    channelId: 'ch-discord',
    channelName: 'Discord DM',
    platform: 'discord',
    senderId: 'user-owner',
    text: '',
    command: 'approve',
    commandArgs: 'chat-vid-2 apr-1',
    allowWebDeploy: true,
    requireDeployApproval: true,
  });
  assert.equal(channelRes.command, 'approve');
  assert.equal(fake.getApprovedRecord()?.chatId, 'chat-vid-2');
  assert.equal(fake.getApprovedRecord()?.approvalId, 'apr-1');
  assert.equal(fake.getApprovedRecord()?.accepted, true);

  // Truly empty text with no command still throws.
  await assert.rejects(
    () => runtime.handleTurn(OWNER, { text: '   ' }),
    /Message text is required\./,
  );
});

test('B7: brain workspace_publish returns error on unresolved explicit target instead of falling back to focused project', async () => {
  const store = createMemoryPersonalAgentStore();
  await store.updateProfile(OWNER, { activeWorkerChatId: 'chat-game-1' });
  const fake = createFakeSessions();
  let publishCalls = 0;
  let capturedToolResult: { ok: boolean; output: unknown } | null = null;

  const deploy: ChannelDeployPort = {
    async publishProject(_owner, input) {
      publishCalls += 1;
      return {
        status: 'published',
        targetKind: input.targetKind,
        projectId: input.projectId,
        url: `https://live.example.com/${input.projectId}`,
      };
    },
    async stopPublication(_owner, input) {
      return { status: 'stopped', targetKind: input.targetKind, projectId: input.projectId };
    },
    async getPublicationStatus(_owner, input) {
      return { status: 'not_published', targetKind: input.targetKind, projectId: input.projectId };
    },
  };

  const brain: PersonalAgentBrainPort = {
    async runTurn(req) {
      capturedToolResult = await req.executeTool('workspace_publish', { target: 'nonexistent-project-xyz' });
      return { text: 'That target does not exist.' };
    },
  };

  const runtime = createPersonalAgentRuntime({
    store,
    sessions: fake.port,
    deploy,
    publicOrigin: 'https://studio.example.com',
    brain,
  });

  const turn = await runtime.handleTurn(OWNER, { text: 'Publish nonexistent-project-xyz' });
  assert.equal(publishCalls, 0, 'unresolved explicit target must never publish the focused project');
  assert.equal(capturedToolResult?.ok, false);
  assert.match(String((capturedToolResult?.output as { error?: string })?.error ?? ''), /Could not find/i);
  assert.equal(turn.assistantMessage.toolCalls?.[0]?.ok, false);
});
