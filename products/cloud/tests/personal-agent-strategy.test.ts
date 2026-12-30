/**
 * Deterministic tests for Odi agent strategy alignment (Mason's L1–L6 strategy)
 * and Looper Review P2 fixes (#2 11-locale briefs/digest, #3 mutation locale
 * preservation, #4 /use attachment passthrough).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { AuthContext } from '../src/contracts/auth.ts';
import { CloudError, isCloudError } from '../src/contracts/errors.ts';
import {
  DEFAULT_PERSONAL_AGENT_PERSONA,
  isStockPersonalAgentPersona,
  resolvePersonalAgentIdentity,
  type ManagedSessionDetail,
  type ManagedSessionSummary,
  type PersonalAgentStateSnapshot,
} from '../shared/personal-agent.ts';
import { CLOUD_SKILLS, frontMatterValue } from '../shared/pilot-skill-bundle.ts';
import {
  STUDIO_CAPABILITY_CATALOG,
  formatStudioCapabilityBullets,
  formatStudioCapabilityPromptSummary,
} from '../shared/studio-capabilities.ts';
import { normalizeChannelConfig } from '../shared/channels.ts';
import {
  BUSINESS_INSTRUCTIONS_BODY,
  buildBusinessInstructions,
} from '../shared/super-agent-business-instructions.ts';
import {
  buildCloudHostEnvironment,
  PILOT_INSTRUCTIONS_VERSION,
} from '../gateway/cloud/pilot/instructions.ts';
import { CHANNEL_HIDDEN_INSTRUCTIONS, channelMessages } from '../src/channels/i18n.ts';
import { createAmrGatedBrainPort } from '../src/personal-agent/amr-billing.ts';
import {
  buildOdiContextBlock,
  buildOdiSystemInstructions,
  composeDispatchedWorkerPrompt,
} from '../src/personal-agent/brain.ts';
import { generateProactiveBriefs } from '../src/personal-agent/briefs.ts';
import { buildMemoryDigest } from '../src/personal-agent/memory-digest.ts';
import { extractMemoriesFromMessage } from '../src/personal-agent/memory-extractor.ts';
import { createHttpLlmBrainPort } from '../src/personal-agent/llm-client.ts';
import { createMemoryPersonalAgentStore } from '../src/personal-agent/memory-store.ts';
import { createPersonalAgentRoutes } from '../src/personal-agent/routes.ts';
import { createPersonalAgentRuntime } from '../src/personal-agent/runtime.ts';
import { buildFriendlyChatReply, detectIntent } from '../src/personal-agent/runtime-intent.ts';
import type {
  ChannelUploadedAttachment,
  PersonalAgentBrainPort,
  PersonalAgentOwner,
  PersonalAgentSessionsPort,
} from '../src/personal-agent/types.ts';

const OWNER: PersonalAgentOwner = { workspaceId: 'ws-strategy', ownerId: 'user-strategy' };

function createFakeSessions() {
  const details = new Map<string, ManagedSessionDetail>([
    ['chat-game-1', {
      chatId: 'chat-game-1',
      title: 'Neon City Runner',
      state: 'idle',
      updatedAt: '2026-12-10T10:00:00.000Z',
      messageCount: 3,
      artifactCount: 1,
      pendingApprovalCount: 0,
      latestProjectKind: 'game',
      latestProjectId: 'proj-game-1',
      previewText: 'First playable build ready.',
      digest: 'Latest build has parallax buildings and double jump.',
      artifacts: [{
        id: 'art-game-1',
        kind: 'game-project',
        title: 'Neon City Runner',
        projectId: 'proj-game-1',
      }],
      approvals: [],
    }],
  ]);

  const sendCalls: Array<{
    chatId: string;
    text: string;
    attachments?: ChannelUploadedAttachment[];
    hiddenInstructions?: string;
  }> = [];

  const startAsyncCalls: Array<{
    chatId?: string;
    title: string;
    text: string;
    attachments?: ChannelUploadedAttachment[];
    paidGenerationPolicy?: string;
  }> = [];

  const pendingSettlers: Array<() => Promise<void>> = [];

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
      const chatId = `chat-sync-${details.size + 1}`;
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
        assistantText: `Finished: ${input.text}`,
        artifacts: [],
        approvals: [],
      };
    },
    async startAsyncSession(_owner, input, onSettled) {
      const chatId = input.chatId ?? `chat-async-${startAsyncCalls.length + 1}`;
      startAsyncCalls.push({
        chatId,
        title: input.title,
        text: input.text,
        attachments: input.attachments,
        paidGenerationPolicy: input.paidGenerationPolicy,
      });
      const existing = details.get(chatId);
      details.set(chatId, {
        ...(existing ?? {
          chatId,
          title: input.title,
          messageCount: 1,
          artifactCount: 0,
          pendingApprovalCount: 0,
          digest: '',
          artifacts: [],
          approvals: [],
        }),
        state: 'running',
        updatedAt: new Date().toISOString(),
        previewText: input.text,
      });
      pendingSettlers.push(async () => {
        const d = details.get(chatId)!;
        d.state = 'idle';
        d.artifactCount = 1;
        await onSettled({
          chatId,
          state: 'idle',
          assistantText: `Rendered asset for: ${input.text}`,
          artifacts: [{
            id: `art-${chatId}`,
            kind: 'asset-image',
            title: 'Result Poster',
            assetId: 'asset-str-1',
            versionId: 'ver-str-1',
            mimeType: 'image/png',
          }],
          approvals: [],
        });
      });
      return { chatId, state: 'running' };
    },
    async sendToSession(_owner, input) {
      sendCalls.push({
        chatId: input.chatId,
        text: input.text,
        attachments: input.attachments,
        hiddenInstructions: input.hiddenInstructions,
      });
      return {
        chatId: input.chatId,
        state: 'idle',
        assistantText: `Continued ${input.chatId}: ${input.text}`,
        artifacts: [{
          id: 'art-use-1',
          kind: 'asset-image',
          title: 'Updated Frame',
          assetId: 'asset-use-1',
          versionId: 'ver-use-1',
          mimeType: 'image/png',
        }],
        approvals: [],
      };
    },
    async stopSession() {},
    async answerSessionApproval(_owner, chatId, approvalId, accepted) {
      return {
        chatId,
        state: 'idle',
        assistantText: `Approval ${approvalId} -> ${accepted ? 'approved' : 'rejected'}`,
        artifacts: [],
        approvals: [],
      };
    },
    async renameSession(_owner, chatId, title) {
      const d = details.get(chatId);
      if (!d) return false;
      d.title = title;
      return true;
    },
  };

  return { port, details, sendCalls, startAsyncCalls, pendingSettlers };
}

test('L1: shared business instructions module exports canonical non-empty contract', () => {
  assert.ok(BUSINESS_INSTRUCTIONS_BODY.length > 50);
  const full = buildBusinessInstructions();
  assert.ok(full.includes('<business_instructions>'));
  assert.ok(full.includes(BUSINESS_INSTRUCTIONS_BODY.slice(0, 40)));
});

test('L2: createHttpLlmBrainPort passes preferredModel through across OpenAI, Anthropic, and Google', async () => {
  const seenOpenAi: any[] = [];
  const openAiPort = createHttpLlmBrainPort(
    () => ({
      provider: 'openai',
      protocol: 'openai',
      baseUrl: 'https://llm.example.com/v1',
      apiKey: 'k-openai',
      model: 'gpt-default',
    }),
    (async (_url, init) => {
      seenOpenAi.push(JSON.parse(String(init?.body ?? '{}')));
      return new Response(JSON.stringify({
        choices: [{ message: { role: 'assistant', content: 'ok-openai' } }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch,
  );
  const rOpenAi = await openAiPort.runTurn({
    owner: OWNER,
    instructions: 'You are Odi.',
    contextBlock: 'ctx',
    history: [],
    userText: 'hi',
    preferredModel: 'gpt-5-mini-override',
    tools: [],
    async executeTool() { return { ok: true, output: {} }; },
  });
  assert.equal(rOpenAi?.model, 'gpt-5-mini-override');
  assert.equal(seenOpenAi[0]?.model, 'gpt-5-mini-override');

  const seenAnthropic: any[] = [];
  const anthropicPort = createHttpLlmBrainPort(
    () => ({
      provider: 'anthropic',
      protocol: 'anthropic',
      baseUrl: 'https://anthropic.example.com/v1',
      apiKey: 'k-anth',
      model: 'claude-default',
    }),
    (async (_url, init) => {
      seenAnthropic.push(JSON.parse(String(init?.body ?? '{}')));
      return new Response(JSON.stringify({
        content: [{ type: 'text', text: 'ok-anthropic' }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch,
  );
  const rAnthropic = await anthropicPort.runTurn({
    owner: OWNER,
    instructions: 'You are Odi.',
    contextBlock: 'ctx',
    history: [],
    userText: 'hi',
    preferredModel: 'claude-opus-override',
    tools: [],
    async executeTool() { return { ok: true, output: {} }; },
  });
  assert.equal(rAnthropic?.model, 'claude-opus-override');
  assert.equal(seenAnthropic[0]?.model, 'claude-opus-override');

  const seenGoogleUrls: string[] = [];
  const googlePort = createHttpLlmBrainPort(
    () => ({
      provider: 'google',
      protocol: 'google',
      baseUrl: 'https://gemini.example.com/v1beta',
      apiKey: 'k-gem',
      model: 'gemini-default',
    }),
    (async (url) => {
      seenGoogleUrls.push(String(url));
      return new Response(JSON.stringify({
        candidates: [{ content: { parts: [{ text: 'ok-google' }] } }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch,
  );
  const rGoogle = await googlePort.runTurn({
    owner: OWNER,
    instructions: 'You are Odi.',
    contextBlock: 'ctx',
    history: [],
    userText: 'hi',
    preferredModel: 'gemini-2.5-pro-override',
    tools: [],
    async executeTool() { return { ok: true, output: {} }; },
  });
  assert.equal(rGoogle?.model, 'gemini-2.5-pro-override');
  assert.ok(seenGoogleUrls[0]?.includes('/models/gemini-2.5-pro-override:generateContent'));
});

test('L3: no-LLM fallback handles brainstorming, clarification, active-session follow-up, localized zh briefs/digest, clean system prompt, and channel auto policy', async () => {
  const store = createMemoryPersonalAgentStore();
  const fake = createFakeSessions();
  const runtime = createPersonalAgentRuntime({
    store,
    sessions: fake.port,
    publicOrigin: 'https://studio.example.com',
  });

  // 1. Brainstorming request does not spawn a worker
  const brainstorm = await runtime.handleTurn(OWNER, { text: '先聊聊灵感，不用动手，给我三个治愈系海报方向' });
  assert.equal(fake.startAsyncCalls.length, 0);
  assert.ok(brainstorm.assistantMessage.text.includes('方向') || brainstorm.assistantMessage.text.includes('先不动手'));

  // 2. Underspecified creation request asks clarifying questions before spawning,
  //    then dispatches cleanly on reply without overriding workspace paidGenerationPolicy
  const clarify = await runtime.handleTurn(OWNER, { text: '帮我做一个游戏' });
  assert.equal(fake.startAsyncCalls.length, 0);
  assert.ok(clarify.assistantMessage.text.includes('1.'));

  const clarified = await runtime.handleTurn(OWNER, { text: '按默认街机闯关，横屏像素风' });
  assert.equal(fake.startAsyncCalls.length, 1);
  assert.equal(fake.startAsyncCalls[0]?.paidGenerationPolicy, undefined);
  assert.ok(clarified.assistantMessage.activeWorkerChatId);

  // 3. Active-session follow-up without "继续" prefix routes to the focused session
  await store.updateProfile(OWNER, { activeWorkerChatId: 'chat-game-1' });
  const followUp = await runtime.handleTurn(OWNER, { text: '把刚才的关卡改暗一点，加上雨天效果' });
  assert.equal(followUp.assistantMessage.activeWorkerChatId, 'chat-game-1');
  assert.ok(
    fake.startAsyncCalls.some((c) => c.chatId === 'chat-game-1')
    || fake.sendCalls.some((c) => c.chatId === 'chat-game-1'),
  );

  // 4. Localized zh-CN briefs & digest
  const profile = await store.getProfile(OWNER);
  await store.upsertMemory(OWNER, { scope: 'user_profile', key: 'style', content: '赛博霓虹风格' });
  const sessionsList = await fake.port.listSessions(OWNER);
  const digestZh = buildMemoryDigest(await store.listMemories(OWNER), sessionsList, profile, { locale: 'zh-CN' });
  assert.ok(digestZh.includes('偏好'));
  const briefsZh = generateProactiveBriefs({
    memories: await store.listMemories(OWNER),
    sessions: sessionsList,
    schedules: [],
    dismissedIds: [],
    feedbackMap: {},
    locale: 'zh-CN',
  });
  assert.ok(briefsZh.length > 0);
  assert.ok(/[\u4e00-\u9fff]/.test(briefsZh[0]!.title));

  // 5. System prompt uses clean OpenDesign identity without competitor phrasing
  const prompt = buildOdiSystemInstructions(profile, {
    allowWebDeploy: true,
    paidGenerationPolicy: 'auto',
    publicOrigin: 'https://studio.example.com',
  });
  assert.ok(prompt.includes('OpenDesign'));
  assert.ok(!/OpenClaw|Cursor|Claude Code/i.test(prompt));

  // 6. Channel config defaults paidGenerationPolicy to auto
  const norm = normalizeChannelConfig({});
  assert.equal(norm.paidGenerationPolicy, 'auto');
});

test('L4: owner DM attachment flows through channelPort into startAsyncSession and delivers artifacts without blocking /sessions', async () => {
  const store = createMemoryPersonalAgentStore();
  const fake = createFakeSessions();
  const brain: PersonalAgentBrainPort = {
    async runTurn(req) {
      const dispatched = await req.executeTool('sessions_dispatch', {
        mode: 'new',
        title: 'Styled Ref Poster',
        prompt: 'Turn this reference photo into an editorial poster',
      });
      assert.equal(dispatched.ok, true);
      return { text: '已收到你的参考图并在后台开始制作！', provider: 'mock' };
    },
  };
  const runtime = createPersonalAgentRuntime({
    store,
    sessions: fake.port,
    publicOrigin: 'https://studio.example.com',
    brain,
  });

  const attachment: ChannelUploadedAttachment = {
    id: 'att-ref-1',
    kind: 'image',
    title: 'cat-ref.png',
    mimeType: 'image/png',
    sizeBytes: 1024,
    assetId: 'asset-ref-1',
    versionId: 'ver-ref-1',
  };

  const pushed: Array<{ text: string; artifacts?: unknown[]; links: Array<{ url: string }> }> = [];
  const turn = await runtime.channelPort.handleChannelTurn(OWNER, {
    channelId: 'ch-feishu-dm',
    channelName: 'Feishu DM',
    platform: 'feishu',
    senderId: 'owner-1',
    text: '把这张图做成霓虹海报',
    attachments: [attachment],
    paidGenerationPolicy: 'auto',
    allowWebDeploy: true,
    requireDeployApproval: false,
    waitForResult: false,
    async onAsyncResult(res) {
      pushed.push(res);
    },
  });

  assert.equal(turn.dispatchedBackground, true);
  assert.equal(fake.startAsyncCalls.length, 1);
  assert.equal(fake.startAsyncCalls[0]!.attachments?.length, 1);
  assert.equal(fake.startAsyncCalls[0]!.attachments?.[0]?.title, 'cat-ref.png');

  // Parallel /sessions works immediately while background session is still running
  const sessionsTurn = await runtime.handleTurn(OWNER, { text: '/sessions' });
  assert.ok(sessionsTurn.assistantMessage.toolCalls?.some((c) => c.name === 'sessions_list'));
  assert.equal(pushed.length, 0);

  // Settling async worker pushes result & artifact download link back to channel
  await fake.pendingSettlers[0]!();
  assert.equal(pushed.length, 1);
  assert.equal(pushed[0]!.artifacts?.length, 1);
  assert.ok(pushed[0]!.links.some((l) => l.url.includes('asset-str-1') && l.url.includes('ver-str-1')));
});

test('L5: auto-memory filters single-turn modifiers, separates preference keys, and brain surfaces attachments once', async () => {
  // Single-turn "尽量..." modifier must NOT be stored as long-term memory
  const transient = extractMemoriesFromMessage('这次尽量做成赛博朋克风格，画一张猫');
  assert.equal(transient.length, 0);

  // Explicit durable preferences split cleanly between style_preference and communication_preference
  const durableStyle = extractMemoriesFromMessage('以后我喜欢复古胶片和暖橙色调');
  assert.ok(durableStyle.some((c) => c.key === 'style_preference'));

  const durableComm = extractMemoriesFromMessage('以后请用简洁中文回复我');
  assert.ok(durableComm.some((c) => c.key === 'communication_preference'));

  const durableFocus = extractMemoriesFromMessage('这周重点是做一个太空探索小游戏');
  assert.ok(durableFocus.some((c) => c.key === 'current_focus'));

  // Context block surfaces attached file metadata once
  const store = createMemoryPersonalAgentStore();
  const profile = await store.getProfile(OWNER);
  const ctx = buildOdiContextBlock({
    source: { kind: 'web' },
    profile,
    memories: [],
    sessions: [],
    schedules: [],
    autoSavedMemories: [],
    attachments: [{
      id: 'att-once',
      kind: 'image',
      title: 'moodboard.png',
      mimeType: 'image/png',
      sizeBytes: 2048,
      assetId: 'asset-mb-1',
    }],
  });
  const occurrences = ctx.split('moodboard.png').length - 1;
  assert.equal(occurrences, 1);
});

test('L6: Prompt Cache keeps static system + history prefix stable while placing dynamic <odi_context> in turn suffix across all 3 protocols', async () => {
  const history = [
    { role: 'user' as const, text: 'Let us design a summer tea poster.' },
    { role: 'assistant' as const, text: 'Sure! What vibe are you aiming for?' },
  ];
  const staticInstructions = 'You are Odi, static system prompt.';

  // OpenAI protocol
  const openAiBodies: any[] = [];
  const openAi = createHttpLlmBrainPort(
    () => ({
      provider: 'openai',
      protocol: 'openai',
      baseUrl: 'https://llm.example.com/v1',
      apiKey: 'k-1',
      model: 'gpt-4.1-mini',
    }),
    (async (_u, init) => {
      openAiBodies.push(JSON.parse(String(init?.body ?? '{}')));
      return new Response(JSON.stringify({
        choices: [{ message: { role: 'assistant', content: 'ok' } }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch,
  );
  await openAi.runTurn({
    owner: OWNER,
    instructions: staticInstructions,
    contextBlock: 'DYNAMIC_CTX_1',
    history,
    userText: 'Go pastel',
    tools: [],
    async executeTool() { return { ok: true, output: {} }; },
  });
  await openAi.runTurn({
    owner: OWNER,
    instructions: staticInstructions,
    contextBlock: 'DYNAMIC_CTX_2',
    history,
    userText: 'Add mint leaves',
    tools: [],
    async executeTool() { return { ok: true, output: {} }; },
  });
  assert.equal(openAiBodies[0].messages[0].content, staticInstructions);
  assert.equal(openAiBodies[1].messages[0].content, staticInstructions);
  assert.deepEqual(openAiBodies[0].messages.slice(0, 3), openAiBodies[1].messages.slice(0, 3));
  assert.ok(openAiBodies[0].messages[3].content.includes('<odi_context>\nDYNAMIC_CTX_1\n</odi_context>'));
  assert.ok(openAiBodies[1].messages[3].content.includes('<odi_context>\nDYNAMIC_CTX_2\n</odi_context>'));

  // Anthropic protocol (includes ephemeral cache_control on system)
  const anthBodies: any[] = [];
  const anthropic = createHttpLlmBrainPort(
    () => ({
      provider: 'anthropic',
      protocol: 'anthropic',
      baseUrl: 'https://anth.example.com/v1',
      apiKey: 'k-2',
      model: 'claude-sonnet-4-20250514',
    }),
    (async (_u, init) => {
      anthBodies.push(JSON.parse(String(init?.body ?? '{}')));
      return new Response(JSON.stringify({
        content: [{ type: 'text', text: 'ok' }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch,
  );
  await anthropic.runTurn({
    owner: OWNER,
    instructions: staticInstructions,
    contextBlock: 'ANTH_CTX_1',
    history,
    userText: 'Go pastel',
    tools: [],
    async executeTool() { return { ok: true, output: {} }; },
  });
  assert.equal(anthBodies[0].system, staticInstructions);
  assert.equal(anthBodies[0].messages[0].content, history[0]!.text);
  assert.equal(anthBodies[0].messages[1].content, history[1]!.text);
  assert.ok(anthBodies[0].messages[2].content.includes('<odi_context>\nANTH_CTX_1\n</odi_context>'));

  // Google Gemini protocol
  const googleBodies: any[] = [];
  const google = createHttpLlmBrainPort(
    () => ({
      provider: 'google',
      protocol: 'google',
      baseUrl: 'https://gem.example.com/v1beta',
      apiKey: 'k-3',
      model: 'gemini-2.5-flash',
    }),
    (async (_u, init) => {
      googleBodies.push(JSON.parse(String(init?.body ?? '{}')));
      return new Response(JSON.stringify({
        candidates: [{ content: { parts: [{ text: 'ok' }] } }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch,
  );
  await google.runTurn({
    owner: OWNER,
    instructions: staticInstructions,
    contextBlock: 'GEM_CTX_1',
    history,
    userText: 'Go pastel',
    tools: [],
    async executeTool() { return { ok: true, output: {} }; },
  });
  assert.equal(googleBodies[0].systemInstruction.parts[0].text, staticInstructions);
  assert.ok(googleBodies[0].contents[2].parts[0].text.includes('<odi_context>\nGEM_CTX_1\n</odi_context>'));
});

test('Looper P2 #2: buildMemoryDigest and all 5 generateProactiveBriefs kinds localize across all 11 supported locales', async () => {
  const store = createMemoryPersonalAgentStore();
  const profile = await store.getProfile(OWNER);
  const mem = await store.upsertMemory(OWNER, {
    scope: 'user_profile',
    key: 'preferred_style',
    content: 'Warm watercolor',
  });
  const memories = [mem];
  const sessions: ManagedSessionSummary[] = [
    {
      chatId: 's-approval',
      title: 'Approval Project',
      state: 'waiting',
      updatedAt: '2026-12-10T10:00:00.000Z',
      messageCount: 2,
      artifactCount: 0,
      pendingApprovalCount: 1,
      previewText: 'Needs approval',
    },
    {
      chatId: 's-ready',
      title: 'Ready Project',
      state: 'idle',
      updatedAt: '2026-12-10T09:00:00.000Z',
      messageCount: 4,
      artifactCount: 2,
      pendingApprovalCount: 0,
      latestProjectKind: 'game',
      latestProjectId: 'proj-ready-1',
      previewText: 'Artifacts ready',
    },
    {
      chatId: 's-draft',
      title: 'Draft Project',
      state: 'idle',
      updatedAt: '2026-12-09T09:00:00.000Z',
      messageCount: 1,
      artifactCount: 0,
      pendingApprovalCount: 0,
      previewText: 'Draft concept',
    },
  ];

  const locales = ['en', 'zh', 'ja', 'ko', 'de', 'fr', 'ru', 'es', 'pt', 'it', 'tr'] as const;
  const enDigest = buildMemoryDigest(memories, sessions, profile, { locale: 'en' });
  const enBriefs = generateProactiveBriefs({
    memories,
    sessions,
    schedules: [],
    dismissedIds: [],
    feedbackMap: {},
    locale: 'en',
  });
  assert.equal(enBriefs.length, 5);

  for (const loc of locales) {
    const digest = buildMemoryDigest(memories, sessions, profile, { locale: loc });
    assert.ok(digest.length > 0, `empty digest for ${loc}`);

    const briefs = generateProactiveBriefs({
      memories,
      sessions,
      schedules: [],
      dismissedIds: [],
      feedbackMap: {},
      locale: loc,
    });
    const approval = briefs.find((b) => b.kind === 'approval');
    const publish = briefs.find((b) => b.kind === 'publish_ready');
    const draft = briefs.find((b) => b.kind === 'draft_followup');
    const spark = briefs.find((b) => b.id === 'brief-spark-default');
    const schedule = briefs.find((b) => b.id === 'brief-schedule-intro');

    assert.ok(approval, `missing approval brief for ${loc}`);
    assert.ok(publish, `missing publish_ready brief for ${loc}`);
    assert.ok(draft, `missing draft_followup brief for ${loc}`);
    assert.ok(spark, `missing creative_spark brief for ${loc}`);
    assert.ok(schedule, `missing schedule intro brief for ${loc}`);

    if (loc !== 'en') {
      assert.notEqual(digest, enDigest, `digest did not localize for ${loc}`);
      const enApproval = enBriefs.find((b) => b.kind === 'approval')!;
      const enPublish = enBriefs.find((b) => b.kind === 'publish_ready')!;
      const enDraft = enBriefs.find((b) => b.kind === 'draft_followup')!;
      const enSpark = enBriefs.find((b) => b.id === 'brief-spark-default')!;
      const enSched = enBriefs.find((b) => b.id === 'brief-schedule-intro')!;

      assert.notEqual(approval!.badge, enApproval.badge, `approval badge not localized for ${loc}`);
      assert.notEqual(approval!.actionLabel, enApproval.actionLabel, `approval actionLabel not localized for ${loc}`);
      assert.notEqual(publish!.badge, enPublish.badge, `publish badge not localized for ${loc}`);
      assert.notEqual(publish!.actionLabel, enPublish.actionLabel, `publish actionLabel not localized for ${loc}`);
      assert.notEqual(draft!.badge, enDraft.badge, `draft badge not localized for ${loc}`);
      assert.notEqual(spark!.title, enSpark.title, `spark title not localized for ${loc}`);
      assert.notEqual(spark!.badge, enSpark.badge, `spark badge not localized for ${loc}`);
      assert.notEqual(schedule!.title, enSched.title, `schedule title not localized for ${loc}`);
      assert.notEqual(schedule!.actionLabel, enSched.actionLabel, `schedule actionLabel not localized for ${loc}`);
    }
  }
});

test('Looper P2 #3: state-rebuilding HTTP mutations (profile, memory, schedule, session-action, feedback) preserve request locale', async () => {
  const store = createMemoryPersonalAgentStore();
  const fake = createFakeSessions();
  const runtime = createPersonalAgentRuntime({
    store,
    sessions: fake.port,
    publicOrigin: 'https://studio.example.com',
  });

  const app = createPersonalAgentRoutes({
    runtime,
    auth: async (c, next) => {
      const auth: AuthContext = {
        workspaceId: OWNER.workspaceId,
        userId: OWNER.ownerId,
        role: 'owner',
        scopes: ['projects:read', 'projects:write'],
        authMode: 'dev',
        authMethod: 'dev_bypass',
        entry: 'web',
        effectiveWriteAccess: 'writable',
      };
      c.set('auth', auth);
      await next();
    },
  });

  const sessionsList = await fake.port.listSessions(OWNER);
  const expectedJaProfileDigest = buildMemoryDigest([], sessionsList, { name: 'Odi-JA' }, { locale: 'ja' });

  // 1. PATCH /profile with locale=ja
  const profRes = await app.request('/profile?locale=ja', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Odi-JA' }),
  });
  assert.equal(profRes.status, 200);
  const profState = await profRes.json() as PersonalAgentStateSnapshot;
  assert.equal(profState.memoryDigest, expectedJaProfileDigest);

  // 2. PUT /memories with body locale='de'
  const memRes = await app.request('/memories', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scope: 'user_profile', key: 'style', content: 'Bauhaus', locale: 'de' }),
  });
  assert.equal(memRes.status, 200);
  const memState = await memRes.json() as PersonalAgentStateSnapshot;
  const expectedDeDigest = buildMemoryDigest(memState.memories, sessionsList, { name: 'Odi-JA' }, { locale: 'de' });
  assert.equal(memState.memoryDigest, expectedDeDigest);

  // 3. POST /schedules with locale=de
  const schedRes = await app.request('/schedules?locale=de', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Morgenimpuls', prompt: 'Idee vorschlagen', kind: 'briefing', cadence: 'daily' }),
  });
  assert.equal(schedRes.status, 201);
  const schedState = await schedRes.json() as PersonalAgentStateSnapshot;
  assert.equal(schedState.memoryDigest, expectedDeDigest);

  // 4. POST /sessions/:chatId/action with locale=de
  const sessRes = await app.request('/sessions/chat-game-1/action?locale=de', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'focus' }),
  });
  assert.equal(sessRes.status, 200);
  const sessState = await sessRes.json() as PersonalAgentStateSnapshot;
  assert.equal(sessState.memoryDigest, expectedDeDigest);

  // 5. POST /briefs/:id/feedback with body locale='de'
  const briefId = sessState.briefs[0]?.id ?? 'brief-missing';
  const fbRes = await app.request(`/briefs/${encodeURIComponent(briefId)}/feedback`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ feedback: 'dismiss', locale: 'de' }),
  });
  assert.equal(fbRes.status, 200);
  const fbState = await fbRes.json() as PersonalAgentStateSnapshot;
  assert.equal(fbState.memoryDigest, expectedDeDigest);
});

test('Looper P2 #4: /use continuation branch forwards attachments and persona to toolSessionsSend and preserves artifacts', async () => {
  const store = createMemoryPersonalAgentStore();
  await store.updateProfile(OWNER, { persona: 'Direct editorial art director.' });
  const fake = createFakeSessions();
  const runtime = createPersonalAgentRuntime({
    store,
    sessions: fake.port,
    publicOrigin: 'https://studio.example.com',
  });

  const att: ChannelUploadedAttachment = {
    id: 'att-use-99',
    kind: 'image',
    title: 'palette-ref.png',
    mimeType: 'image/png',
    sizeBytes: 512,
    assetId: 'asset-palette-99',
  };

  const turn = await runtime.handleTurn(
    OWNER,
    { text: '/use #1 Match this sunset palette' },
    { kind: 'web' },
    { attachments: [att] },
  );

  assert.equal(turn.command, 'use');
  assert.equal(fake.sendCalls.length, 1);
  assert.equal(fake.sendCalls[0]!.chatId, 'chat-game-1');
  assert.equal(fake.sendCalls[0]!.text, 'Match this sunset palette');
  assert.ok(fake.sendCalls[0]!.hiddenInstructions?.includes('Direct editorial art director.'));
  assert.equal(fake.sendCalls[0]!.attachments?.length, 1);
  assert.equal(fake.sendCalls[0]!.attachments?.[0]?.title, 'palette-ref.png');
  assert.ok(turn.assistantMessage.artifacts && turn.assistantMessage.artifacts.length === 1);
  assert.equal(turn.assistantMessage.artifacts?.[0]?.assetId, 'asset-use-1');
});

test('A6: gateway HTTP 401 UNAUTHORIZED after passing billing preflight is fatal, rolls back user message, and dispatches 0 workers', async () => {
  const store = createMemoryPersonalAgentStore();
  const fake = createFakeSessions();

  const innerBrain = createHttpLlmBrainPort(
    () => ({
      provider: 'amr-gateway',
      protocol: 'openai',
      baseUrl: 'https://link.internal.test/v1',
      apiKey: 'bad-internal-token',
      model: 'deepseek-v4.1-flash',
      hasExplicitModel: true,
      authMode: 'internal-token',
    }),
    (async () => new Response(
      JSON.stringify({ error: { code: 'invalid_internal_token', message: 'Invalid gateway token' } }),
      { status: 401, headers: { 'Content-Type': 'application/json' } },
    )) as typeof fetch,
    { cloudMode: true },
  );

  const gatedBrain = createAmrGatedBrainPort({
    inner: innerBrain,
    amrBaseUrl: 'https://amr.internal.test',
    internalToken: 'valid-billing-token',
    fetchImpl: (async () => new Response(
      JSON.stringify({ allowed: true, plan: 'pro' }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )) as typeof fetch,
  });

  const runtime = createPersonalAgentRuntime({
    store,
    sessions: fake.port,
    publicOrigin: 'https://studio.example.com',
    brain: gatedBrain,
  });

  await assert.rejects(
    () => runtime.handleTurn(OWNER, { text: 'Build a vibrant retro arcade racer with neon tracks and synth soundtrack' }),
    (err: unknown) => isCloudError(err)
      && err.code === 'UNAUTHORIZED'
      && err.status === 401
      && err.details?.errorCode === 'CLOUD_MODEL_AUTH_FAILED',
  );

  assert.equal(fake.startAsyncCalls.length, 0, 'gateway 401 must never trigger deterministic worker dispatch');
  assert.equal(fake.sendCalls.length, 0);
  const page = await store.listMessagesPage(OWNER, { limit: 20 });
  assert.equal(page.messages.length, 0, 'gateway 401 must roll back user message and persist 0 replies');
});

test('A7: prevents duplicate worker dispatch when synthesis returns empty text or throws non-fatal error after committed side effect, while still rethrowing fatal errors', async () => {
  // 1. Synthesis returns empty text after sessions_dispatch -> 1 dispatch only, preserves chatId/links/dispatchedBackground
  const storeEmpty = createMemoryPersonalAgentStore();
  const fakeEmpty = createFakeSessions();
  const brainEmpty: PersonalAgentBrainPort = {
    async runTurn(req) {
      await req.executeTool('sessions_dispatch', {
        mode: 'new',
        title: 'Sunset Poster',
        prompt: 'Create a minimalist sunset coffee poster',
      });
      return { text: '   ', provider: 'mock' };
    },
  };
  const runtimeEmpty = createPersonalAgentRuntime({
    store: storeEmpty,
    sessions: fakeEmpty.port,
    publicOrigin: 'https://studio.example.com',
    brain: brainEmpty,
  });
  const emptyRes = await runtimeEmpty.handleTurn(OWNER, {
    text: 'Create a minimalist sunset coffee poster with crisp typography',
  });
  assert.equal(fakeEmpty.startAsyncCalls.length, 1, 'empty synthesis must not trigger a 2nd worker dispatch');
  assert.equal(emptyRes.dispatchedBackground, true);
  assert.equal(emptyRes.assistantMessage.activeWorkerChatId, 'chat-async-1');
  assert.ok(emptyRes.assistantMessage.text.trim().length > 0);
  assert.ok(emptyRes.assistantMessage.links?.some((l) => l.internalPath === '/agent/chat-async-1'));
  assert.ok(emptyRes.assistantMessage.toolCalls?.some((c) => c.name === 'sessions_dispatch' && c.ok));

  // 2. Synthesis throws non-fatal error on step 2 after sessions_dispatch -> 1 dispatch only, preserves outcome
  const storeErr = createMemoryPersonalAgentStore();
  const fakeErr = createFakeSessions();
  const brainNonFatal: PersonalAgentBrainPort = {
    async runTurn(req) {
      await req.executeTool('sessions_dispatch', {
        mode: 'new',
        title: 'Neon Poster',
        prompt: 'Create a neon city poster',
      });
      throw new Error('Transient stream drop during final synthesis');
    },
  };
  const runtimeErr = createPersonalAgentRuntime({
    store: storeErr,
    sessions: fakeErr.port,
    publicOrigin: 'https://studio.example.com',
    brain: brainNonFatal,
  });
  const errRes = await runtimeErr.handleTurn(OWNER, {
    text: 'Create a neon city poster with rain reflections',
  });
  assert.equal(fakeErr.startAsyncCalls.length, 1, 'non-fatal synthesis failure must not spawn a 2nd worker');
  assert.equal(errRes.dispatchedBackground, true);
  assert.equal(errRes.assistantMessage.activeWorkerChatId, 'chat-async-1');
  assert.ok(errRes.assistantMessage.links?.some((l) => l.internalPath === '/agent/chat-async-1'));

  // 3. Committed non-dispatch side effect (memory_remember) followed by empty synthesis does not fall back to deterministic task spawn
  const storeMem = createMemoryPersonalAgentStore();
  const fakeMem = createFakeSessions();
  const brainMemEmpty: PersonalAgentBrainPort = {
    async runTurn(req) {
      await req.executeTool('memory_remember', {
        scope: 'user_profile',
        key: 'brand_tone',
        content: 'Clean Swiss editorial',
      });
      return { text: '' };
    },
  };
  const runtimeMem = createPersonalAgentRuntime({
    store: storeMem,
    sessions: fakeMem.port,
    publicOrigin: 'https://studio.example.com',
    brain: brainMemEmpty,
  });
  const memRes = await runtimeMem.handleTurn(OWNER, {
    text: 'Create a note remembering our brand tone is Clean Swiss editorial',
  });
  assert.equal(fakeMem.startAsyncCalls.length, 0, 'committed memory side effect must not fall back into deterministic task spawn');
  assert.ok(memRes.assistantMessage.text.includes('brand_tone'));
  assert.ok(memRes.assistantMessage.toolCalls?.some((c) => c.name === 'memory_upsert' && c.ok));

  // 4. Fatal error thrown after a committed side effect is STILL rethrown (never swallowed)
  const storeFatal = createMemoryPersonalAgentStore();
  const fakeFatal = createFakeSessions();
  const brainFatalAfterSideEffect: PersonalAgentBrainPort = {
    async runTurn(req) {
      await req.executeTool('sessions_dispatch', {
        mode: 'new',
        title: 'Fatal After Dispatch',
        prompt: 'Create a neon icon set',
      });
      throw new CloudError('UNAUTHORIZED', 'Gateway token expired mid-turn', { status: 401 });
    },
  };
  const runtimeFatal = createPersonalAgentRuntime({
    store: storeFatal,
    sessions: fakeFatal.port,
    publicOrigin: 'https://studio.example.com',
    brain: brainFatalAfterSideEffect,
  });
  await assert.rejects(
    () => runtimeFatal.handleTurn(OWNER, { text: 'Create a neon icon set for our app' }),
    (err: unknown) => isCloudError(err) && err.code === 'UNAUTHORIZED',
  );
  assert.equal(fakeFatal.startAsyncCalls.length, 1);
});

test('OPEND-9725: Odi never outputs Chinese nickname in system prompt or greetings while passively understanding inbound nickname', async () => {
  const store = createMemoryPersonalAgentStore();
  const profile = await store.getProfile(OWNER);

  // 1. System prompt omits Chinese nickname cleanly without introducing a double blank line
  const instructions = buildOdiSystemInstructions(profile);
  assert.doesNotMatch(instructions, /欧滴|欧弟/);
  const instructionsNoPersona = buildOdiSystemInstructions({ ...profile, persona: '' });
  assert.doesNotMatch(instructionsNoPersona, /欧滴|欧弟/);
  assert.equal(
    instructionsNoPersona.includes('suite).\n\nArchitecture & role:'),
    false,
    'Empty nickname line must be omitted cleanly without injecting a stray blank line',
  );
  assert.ok(instructionsNoPersona.includes('suite).\nArchitecture & role:'));

  // 2. Outbound Chinese capability & greeting replies never append "(欧滴)"
  const capReply = buildFriendlyChatReply('你是谁', [], 2, 1);
  assert.ok(capReply.includes('Odi'));
  assert.doesNotMatch(capReply, /欧滴|欧弟/);

  const greetReply = buildFriendlyChatReply('你好 Odi', [], 2, 1);
  assert.ok(greetReply.includes('Odi'));
  assert.doesNotMatch(greetReply, /欧滴|欧弟/);

  // 3. Passive inbound recognition of user-typed Chinese nickname remains intact
  assert.equal(detectIntent('你好欧滴').kind, 'casual_chat');
  assert.equal(detectIntent('欧弟，你能做什么？').kind, 'casual_chat');
});

test('OPEND-8148 SOTA: single-source studio capability catalog eliminates Odi/Channel drift and upgrades legacy 3-studio stock persona', () => {
  // 1. CLOUD_SKILLS derives directly from STUDIO_CAPABILITY_CATALOG
  assert.deepEqual(
    [...CLOUD_SKILLS],
    STUDIO_CAPABILITY_CATALOG.map((item) => item.id),
  );
  const summary = formatStudioCapabilityPromptSummary();
  assert.match(summary, /Design Studio/);
  assert.match(summary, /TV Studio/);
  assert.match(summary, /Standalone AI Media/);
  assert.match(summary, /Motion Studio/);
  assert.match(summary, /Game Studio/);
  assert.match(summary, /Publishing/);

  // 2. Odi default persona & system instructions have zero stale 3-studio copy and embed the shared summary
  assert.doesNotMatch(DEFAULT_PERSONAL_AGENT_PERSONA, /Motion Studio & Audio/);
  const instructions = buildOdiSystemInstructions({
    name: 'Odi',
    persona: DEFAULT_PERSONAL_AGENT_PERSONA,
    activeWorkerChatId: null,
    updatedAt: '2026-12-28T00:00:00.000Z',
  });
  assert.ok(instructions.includes(summary));
  assert.doesNotMatch(instructions, /Motion Studio & Audio/);

  // 3. Channel suiteSummary and zh/en helpIntroLines derive from the same catalog
  assert.ok(CHANNEL_HIDDEN_INSTRUCTIONS.suiteSummary.includes(summary));
  assert.doesNotMatch(CHANNEL_HIDDEN_INSTRUCTIONS.suiteSummary, /Motion Studio \(AI video/i);
  for (const bullet of formatStudioCapabilityBullets('zh')) {
    assert.ok(channelMessages(true).helpIntroLines.includes(bullet));
    assert.ok(buildFriendlyChatReply('你能做什么', [], 1, 0).includes(bullet));
  }
  for (const bullet of formatStudioCapabilityBullets('en')) {
    assert.ok(channelMessages(false).helpIntroLines.includes(bullet));
    assert.ok(buildFriendlyChatReply('what can you do', [], 1, 0).includes(bullet));
  }

  // 4. Legacy 3-studio stock persona auto-upgrades, while custom persona stays intact
  const legacyThreeStudio = [
    "I'm Odi, the Personal AI Creative Agent of OpenDesign (Open. by design) — the open-source full-stack AI-native creative suite.",
    'I keep one continuous memory across Web, Desktop, MCP, and your connected messaging apps (Feishu / Lark, Discord, and Slack), coordinate parallel Work Agent tasks across Design Studio, Motion Studio & Audio, and Game Studio, and publish live share links when you are ready.',
    'I reply in your language with concise, structured answers — one clear sentence when one is enough, and proactive suggestions when a project needs your call.',
  ].join('\n\n');
  assert.equal(isStockPersonalAgentPersona(legacyThreeStudio, 'Odi'), true);
  assert.equal(resolvePersonalAgentIdentity({ name: 'Odi', persona: legacyThreeStudio }).persona, DEFAULT_PERSONAL_AGENT_PERSONA);

  const customPersona = 'Always answer in haiku and focus on indie roguelike games.';
  assert.equal(isStockPersonalAgentPersona(customPersona, 'Odi'), false);
  assert.equal(resolvePersonalAgentIdentity({ name: 'Odi', persona: customPersona }).persona, customPersona);
});

test('OPEND-8148 SOTA: Odi sessions_dispatch preserves multi-turn briefs, verbatim user intent, parallel scopes/attachments, and clean fallback clarification', async () => {
  // 1. Direct single-turn request:
  //    - Zero wrapper overhead when Odi passes verbatim userText;
  //    - When Odi writes a differing brief (e.g. mistakenly mentioning Motion/Canvas),
  //      the user's verbatim words + explicit precedence rule ALWAYS travel along.
  assert.equal(
    composeDispatchedWorkerPrompt({
      userText: '帮我生成一个一拳超人画风的动漫视频',
      taskBrief: '帮我生成一个一拳超人画风的动漫视频',
    }),
    '帮我生成一个一拳超人画风的动漫视频',
  );
  const guardedPrompt = composeDispatchedWorkerPrompt({
    userText: '帮我生成一个一拳超人画风的动漫视频',
    taskBrief: 'Build an editable OpenMotion Canvas keyframe animation tribute of One Punch Man',
  });
  assert.ok(guardedPrompt.includes('User\'s latest message (verbatim):\n帮我生成一个一拳超人画风的动漫视频'));
  assert.match(guardedPrompt, /user's words win on constraints and method/i);
  assert.match(guardedPrompt, /Ignore any studio or technique in the task unless the user asked for it/i);

  // 2. Multi-turn brainstorming, prior constraints, and numbered clarification reply:
  //    Worker MUST receive Odi's resolved context (not just "好，就按刚才聊的方案开始做吧" or "2")!
  const store1 = createMemoryPersonalAgentStore();
  const fake1 = createFakeSessions();
  let turn1 = 0;
  const multiTurnBrain: PersonalAgentBrainPort = {
    async runTurn(req) {
      turn1 += 1;
      if (turn1 === 1) return { text: '1. 清晨手冲暖色咖啡；2. 红黑色黑洞吸入咖啡豆（9:16、15秒）。选哪个？', provider: 'mock' };
      if (turn1 === 2) {
        await req.executeTool('sessions_dispatch', {
          mode: 'new',
          // Omit `title` on purpose to verify fallback title never leaks "Task for this session:"
          prompt: '制作一条15秒9:16竖屏咖啡广告视频：红黑色黑洞吸入咖啡豆，暖色高对比氛围。',
        });
        return { text: '已按方案 2 启动制作。', provider: 'mock' };
      }
      if (turn1 === 3) return { text: '好的，记录了这次不使用付费生成，我们确定好构图就开始。', provider: 'mock' };
      await req.executeTool('sessions_dispatch', {
        mode: 'new',
        title: '免费咖啡海报',
        prompt: '制作一张咖啡店促销海报；遵守用户先前约束：不使用付费生成。',
      });
      return { text: '已启动免费海报制作。', provider: 'mock' };
    },
  };
  const runtime1 = createPersonalAgentRuntime({
    store: store1,
    sessions: fake1.port,
    publicOrigin: 'https://studio.example.com',
    brain: multiTurnBrain,
  });
  await runtime1.handleTurn(OWNER, { text: '我想做个咖啡广告，先给我两个创意' });
  await runtime1.handleTurn(OWNER, { text: '2' });
  await runtime1.handleTurn(OWNER, { text: '下个海报别用付费生成，先聊聊' });
  await runtime1.handleTurn(OWNER, { text: '好，就这么做' });

  assert.equal(fake1.startAsyncCalls.length, 2);
  assert.ok(fake1.startAsyncCalls[0]?.text.includes('红黑色黑洞吸入咖啡豆'));
  assert.ok(fake1.startAsyncCalls[0]?.text.includes('User\'s latest message (verbatim):\n2'));
  assert.doesNotMatch(fake1.startAsyncCalls[0]?.title ?? '', /Task for this session/i);
  assert.ok(fake1.startAsyncCalls[0]?.title.includes('黑洞吸入咖啡豆'));
  assert.ok(fake1.startAsyncCalls[1]?.text.includes('不使用付费生成'));
  assert.ok(fake1.startAsyncCalls[1]?.text.includes('User\'s latest message (verbatim):\n好，就这么做'));

  // 3. Parallel multi-task split ("无糖咖啡", "PowerCoffee", "两个都做") + shared uploaded attachment:
  //    Each Worker gets its own mutually exclusive task scope AND shares brand, constraints, and uploaded ref photo.
  const store2 = createMemoryPersonalAgentStore();
  const fake2 = createFakeSessions();
  const productPhoto = {
    id: 'att-coffee',
    kind: 'image' as const,
    title: 'powercoffee-can.png',
    mimeType: 'image/png',
    sizeBytes: 4096,
    assetId: 'asset-coffee-1',
  };
  const splitBrain: PersonalAgentBrainPort = {
    async runTurn(req) {
      await req.executeTool('sessions_dispatch', {
        mode: 'new',
        title: 'PowerCoffee 海报',
        prompt: '为新品无糖咖啡 PowerCoffee 制作一张宣传海报。',
      });
      await req.executeTool('sessions_dispatch', {
        mode: 'new',
        title: 'PowerCoffee 5秒视频',
        prompt: '为新品无糖咖啡 PowerCoffee 制作一条 5 秒宣传视频。',
      });
      return { text: '已分别启动海报和视频两个后台任务。', provider: 'mock' };
    },
  };
  const runtime2 = createPersonalAgentRuntime({
    store: store2,
    sessions: fake2.port,
    publicOrigin: 'https://studio.example.com',
    brain: splitBrain,
  });
  await runtime2.channelPort.handleChannelTurn(OWNER, {
    channelId: 'ch-feishu-split',
    channelName: 'Feishu DM',
    platform: 'feishu',
    senderId: 'owner-1',
    text: '给新品无糖咖啡 PowerCoffee 做张海报，另外做个 5 秒宣传视频',
    attachments: [productPhoto],
    paidGenerationPolicy: 'auto',
    allowWebDeploy: true,
    requireDeployApproval: false,
    waitForResult: false,
  });
  assert.equal(fake2.startAsyncCalls.length, 2);
  assert.ok(fake2.startAsyncCalls[0]?.text.includes('Task for this session:\n为新品无糖咖啡 PowerCoffee 制作一张宣传海报。'));
  assert.ok(fake2.startAsyncCalls[1]?.text.includes('Task for this session:\n为新品无糖咖啡 PowerCoffee 制作一条 5 秒宣传视频。'));
  assert.notEqual(fake2.startAsyncCalls[0]?.text, fake2.startAsyncCalls[1]?.text);
  assert.match(fake2.startAsyncCalls[0]?.text ?? '', /Do only this session's task/);
  assert.match(fake2.startAsyncCalls[1]?.text ?? '', /Do only this session's task/);
  assert.equal(fake2.startAsyncCalls[0]?.attachments?.[0]?.id, 'att-coffee');
  assert.equal(fake2.startAsyncCalls[1]?.attachments?.[0]?.id, 'att-coffee');

  // 4. Continue mode: preserves resolved edit brief AND fails cleanly on unresolved explicit target (no orphan session).
  const store3 = createMemoryPersonalAgentStore();
  const fake3 = createFakeSessions();
  let badTargetResult: { ok: boolean; output: unknown } | null = null;
  const continueBrain: PersonalAgentBrainPort = {
    async runTurn(req) {
      badTargetResult = await req.executeTool('sessions_dispatch', {
        mode: 'continue',
        target: 'nonexistent-session-xyz',
        prompt: '将标题改为「橘猫营业中」',
      });
      await req.executeTool('sessions_dispatch', {
        mode: 'continue',
        target: 'chat-game-1',
        prompt: '将游戏主标题改为「橘猫营业中」',
      });
      return { text: '已更新标题。', provider: 'mock' };
    },
  };
  const runtime3 = createPersonalAgentRuntime({
    store: store3,
    sessions: fake3.port,
    publicOrigin: 'https://studio.example.com',
    brain: continueBrain,
  });
  await runtime3.handleTurn(OWNER, { text: '用 B，改到刚才那个上' });
  assert.equal((badTargetResult as { ok: boolean } | null)?.ok, false);
  assert.equal(fake3.startAsyncCalls.length, 1);
  assert.equal(fake3.startAsyncCalls[0]?.chatId, 'chat-game-1');
  assert.ok(fake3.startAsyncCalls[0]?.text.includes('将游戏主标题改为「橘猫营业中」'));
  assert.ok(fake3.startAsyncCalls[0]?.text.includes('User\'s latest message (verbatim):\n用 B，改到刚才那个上'));

  // 5. Deterministic fallback clarification:
  //    (a) unflagged assistant message quoting legacy phrase never triggers clarify bleed;
  //    (b) numbered reply "2" carries BOTH original request AND the clarification options asked;
  //    (c) "换个像素风的，竖屏" / "取消横屏，改成竖屏" / "不用做太复杂，简单一点" refine the pending clarification;
  //    (d) "算了，改为做一张咖啡海报" & "改为做一张咖啡海报" abandon the old game clarify and build only the poster;
  //    (e) "先别做，先聊聊" / "先不做" / "暂时不要做" hold cleanly without dispatching a Worker.
  const store4 = createMemoryPersonalAgentStore();
  const fake4 = createFakeSessions();
  await store4.appendMessage(OWNER, { role: 'user', text: '刚才旧话题' });
  await store4.appendMessage(OWNER, { role: 'assistant', text: '普通回复提到确认两个关键方向但不是澄清' });
  const runtime4 = createPersonalAgentRuntime({
    store: store4,
    sessions: fake4.port,
    publicOrigin: 'https://studio.example.com',
  });
  await runtime4.handleTurn(OWNER, { text: '帮我做一张春季咖啡海报' });
  assert.equal(fake4.startAsyncCalls.length, 1);
  assert.equal(fake4.startAsyncCalls[0]?.text, '帮我做一张春季咖啡海报');

  const store5 = createMemoryPersonalAgentStore();
  const fake5 = createFakeSessions();
  const runtime5 = createPersonalAgentRuntime({
    store: store5,
    sessions: fake5.port,
    publicOrigin: 'https://studio.example.com',
  });
  const clarifyTurn5 = await runtime5.handleTurn(OWNER, { text: '帮我做一个游戏' });
  assert.equal(fake5.startAsyncCalls.length, 0);
  await runtime5.handleTurn(OWNER, { text: '2' });
  assert.equal(fake5.startAsyncCalls.length, 1);
  assert.equal(fake5.startAsyncCalls[0]?.title, '帮我做一个游戏');
  assert.doesNotMatch(fake5.startAsyncCalls[0]?.title ?? '', /Clarification options asked/i);
  assert.ok(fake5.startAsyncCalls[0]?.text.includes('帮我做一个游戏'));
  assert.ok(fake5.startAsyncCalls[0]?.text.includes('Clarification options asked:'));
  assert.ok(fake5.startAsyncCalls[0]?.text.includes(clarifyTurn5.assistantMessage.text));
  assert.ok(fake5.startAsyncCalls[0]?.text.includes('User reply:\n2'));

  // Quoted reply (`replyToMessageId`) to the clarification message preserves original request + options,
  // while quoting a clarification message with an explicit slash command (`/help`) still runs the slash command.
  const store5Quoted = createMemoryPersonalAgentStore();
  const fake5Quoted = createFakeSessions();
  const runtime5Quoted = createPersonalAgentRuntime({
    store: store5Quoted,
    sessions: fake5Quoted.port,
    publicOrigin: 'https://studio.example.com',
  });
  const quotedClarify = await runtime5Quoted.handleTurn(OWNER, { text: '帮我做一个游戏' });
  const slashReply = await runtime5Quoted.handleTurn(OWNER, {
    text: '/help',
    replyToMessageId: quotedClarify.assistantMessage.id,
  });
  assert.equal(fake5Quoted.startAsyncCalls.length, 0);
  assert.ok(slashReply.assistantMessage.text.includes('/sessions'));
  await runtime5Quoted.handleTurn(OWNER, {
    text: '2',
    replyToMessageId: quotedClarify.assistantMessage.id,
  });
  assert.equal(fake5Quoted.startAsyncCalls.length, 1);
  assert.equal(fake5Quoted.startAsyncCalls[0]?.title, '帮我做一个游戏');
  assert.ok(fake5Quoted.startAsyncCalls[0]?.text.includes('帮我做一个游戏'));
  assert.ok(fake5Quoted.startAsyncCalls[0]?.text.includes(quotedClarify.assistantMessage.text));
  assert.ok(fake5Quoted.startAsyncCalls[0]?.text.includes('User reply:\n2'));

  // Plain cancel reply after clarification returns a concise cancellation ack (never generic greeting).
  const store5Cancel = createMemoryPersonalAgentStore();
  const fake5Cancel = createFakeSessions();
  const runtime5Cancel = createPersonalAgentRuntime({
    store: store5Cancel,
    sessions: fake5Cancel.port,
    publicOrigin: 'https://studio.example.com',
  });
  await runtime5Cancel.handleTurn(OWNER, { text: '帮我做一个游戏' });
  const cancelTurn = await runtime5Cancel.handleTurn(OWNER, { text: '取消' });
  assert.equal(fake5Cancel.startAsyncCalls.length, 0);
  assert.match(cancelTurn.assistantMessage.text, /已取消/);
  assert.doesNotMatch(cancelTurn.assistantMessage.text, /嗨！我是/);

  // Embedded "暂缓" / "先暂停" inside legitimate build requests MUST still route to run_task!
  assert.equal(detectIntent('帮我做一张暂缓上市的公告海报').kind, 'run_task');
  assert.equal(detectIntent('帮我做一个先暂停再播放的网页动画').kind, 'run_task');

  for (const refinement of ['换个像素风的，竖屏', '取消横屏，改成竖屏', '不用做太复杂，简单一点']) {
    const s = createMemoryPersonalAgentStore();
    const f = createFakeSessions();
    const r = createPersonalAgentRuntime({ store: s, sessions: f.port, publicOrigin: 'https://studio.example.com' });
    await r.handleTurn(OWNER, { text: '帮我做一个游戏' });
    await r.handleTurn(OWNER, { text: refinement });
    assert.equal(f.startAsyncCalls.length, 1, `refinement "${refinement}" must dispatch`);
    assert.ok(f.startAsyncCalls[0]?.text.includes('帮我做一个游戏'));
    assert.ok(f.startAsyncCalls[0]?.text.includes(refinement));
  }

  for (const pivot of ['算了，改为做一张咖啡海报', '改为做一张咖啡海报']) {
    const s = createMemoryPersonalAgentStore();
    const f = createFakeSessions();
    const r = createPersonalAgentRuntime({ store: s, sessions: f.port, publicOrigin: 'https://studio.example.com' });
    await r.handleTurn(OWNER, { text: '帮我做一个游戏' });
    await r.handleTurn(OWNER, { text: pivot });
    assert.equal(f.startAsyncCalls.length, 1, `pivot "${pivot}" must dispatch poster`);
    assert.equal(f.startAsyncCalls[0]?.text, pivot);
    assert.doesNotMatch(f.startAsyncCalls[0]?.text ?? '', /游戏/);
  }

  for (const hold of ['先别做，先聊聊', '先不做', '暂时不要做']) {
    const s = createMemoryPersonalAgentStore();
    const f = createFakeSessions();
    const r = createPersonalAgentRuntime({ store: s, sessions: f.port, publicOrigin: 'https://studio.example.com' });
    await r.handleTurn(OWNER, { text: '帮我做一个游戏' });
    await r.handleTurn(OWNER, { text: hold });
    assert.equal(f.startAsyncCalls.length, 0, `hold "${hold}" must NOT dispatch a Worker`);
  }
});

test('Cloud L2 scopes game skill lookup, publishing and drama adaptation to their allowed paths', () => {
  const l2 = buildCloudHostEnvironment();
  assert.match(l2, /If the game skill is needed but missing, use .*opendesign_catalog\(studio="game", kind="skills"/);
  assert.match(l2, /Publish only on explicit request.*publish tool for workspace market delivery or public-link status/);
  assert.match(l2, /Publish\/Share panel confirms creating or stopping public links/);
  assert.match(l2, /adapt_drama.*local video upload and stop.*never fetch or analyze URLs as text/);
});

test('OPEND-8148 SOTA: Cloud L2 v46 removes global procedural Canvas override and skills-v2/media enforces general routing & monetization boundaries', () => {
  // 1. L2 bumped to v46+, keeps paidGenerationPolicy="forbid" zero-paid-runs rule, removes global procedural Canvas override
  assert.ok(PILOT_INSTRUCTIONS_VERSION >= 46);
  const l2 = buildCloudHostEnvironment();
  assert.match(l2, /paidGenerationPolicy="forbid"/);
  assert.match(l2, /execute zero paid runs/i);
  assert.doesNotMatch(l2, /rely on procedural Canvas\/SVG\/Three\.js/i);
  assert.match(l2, /never substitute code-drawn video for requested standalone AI media or TV Studio/i);
  assert.match(l2, /agent_media_balance_low/);
  assert.match(l2, /paidGenerationPolicy="ask"/);

  // 2. skills-v2/media/SKILL.md routes any style-only standalone AI video clip generally (not overfitted to one genre),
  //    preserves sign-in/upgrade/top-up prompts, respects no-spend/approvals, and keeps transient error recovery separate.
  const repoRoot = path.resolve(import.meta.dirname, '..');
  const mediaMd = readFileSync(path.join(repoRoot, 'skills-v2/media/SKILL.md'), 'utf8');
  const mediaDesc = frontMatterValue(mediaMd, 'description');
  assert.ok(mediaDesc.length <= 450, `media description ${mediaDesc.length} > 450`);
  assert.match(mediaDesc, /default when only a subject or visual style is given/i);
  assert.match(mediaMd, /Never replace a requested standalone media asset/i);
  assert.match(mediaMd, /Visual style alone does not determine the workflow/i);
  assert.match(mediaMd, /host-provided sign-in, upgrade, or top-up prompt/i);
  assert.match(mediaMd, /transient or uncertain failures/i);
});
