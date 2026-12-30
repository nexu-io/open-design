import { TurnTiming } from '../gateway/super-agent-timing.ts';
import './super-agent-motion-deliverables.ts';
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, stat, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { designHttp, designProjectsFor } from '../design-projects.ts';
import { GameProjects, gameHttp, gameProjectsFor } from '../game-projects.ts';
import { injectPreviewBridgeHtml, isValidPreviewBridgeToken, sanitizePreviewBridgeText, sanitizePreviewPageUrl, sanitizeResourceAttachment } from '../shared/preview-bridge.ts';
import { Phase1Service } from '../phase1.ts';
import { AssetLibrary } from '../gateway/asset-library.ts';
import { pluginRoot } from '../hyperframes.ts';
import {
  CLAUDE_SUPER_AGENT_INSTRUCTIONS,
  SUPER_AGENT_INSTRUCTIONS,
  SuperAgentConversations,
  collectAllowedAnnotationDirs,
  extractLocalDevServerUrl,
  formatBrowserAnnotationsContext,
  inferLiveMediaModality,
  isDevServerEligibleTool,
  resolveGameArtifactPreviewUrl,
  superAgentConversations,
} from '../gateway/super-agent.ts';
import type { SuperAgentResourceAttachment } from '../shared/super-agent.ts';
import { superAgentHostContext, validHostContext } from '../tracking/host.ts';
import { normalizeTrackingHost } from '../gateway/media-telemetry.ts';
import {
  captureWorkspaceSnapshot,
  collectTaskProjectRoots,
  diffWorkspaceSnapshots,
  listTaskWorkspaceEntries,
  resolveTaskProjectDir,
} from '../gateway/super-agent-workspace.ts';
import { gameAssetInstructions } from '../shared/game-contract.ts';
import { buildResourceContextManifest, collectWorkspaceResources } from '../gateway/super-agent-resources.ts';
import {
  registerCapabilityScriptExecutor,
  saveCapabilityOverrides,
  unregisterCapabilityScriptExecutor,
} from '../gateway/capability-center.ts';
import {
  classifySuperAgentTool, describeSuperAgentApproval, formatSuperAgentToolLabel,
  summarizeSuperAgentChat, superAgentIntentMeta, type SuperAgentChat, type SuperAgentResourceCatalog,
} from '../shared/super-agent.ts';
import { designRoutes, designScenarios } from '../shared/design-project.ts';
import { execute } from '../hyperframes.ts';
import { verificationBinaries } from '../scripts/verify-export.ts';
import { AgentConnectionClosedError, AssetAgentRpc } from '../gateway/asset-chat.ts';
import { buildSuperAgentHandoff } from '../shared/capability-hub.ts';
import { createTracker, type PendingEvent } from '../tracking/core.ts';
import { omEvents } from '../tracking/events.ts';
import { fixture, pollUntil } from './fixtures.ts';
import { transport } from './http.ts';
import { applyChatPatch } from '../shared/super-agent-stream.ts';

/**
 * Replays a conversation event stream the way Studio does: a `chat` event is the whole conversation and a
 * `chat-patch` event changes the conversation shown before it (OPEND-6160).
 */
function conversationStreamReader(onChat: (chat: SuperAgentChat) => void) {
  let current: SuperAgentChat | undefined;
  return (chunk: string) => {
    for (const frame of String(chunk).split('\n\n')) {
      const event = /^event: (.+)$/m.exec(frame)?.[1];
      const data = /^data: (.*)$/m.exec(frame)?.[1];
      if (!data || event === 'ping') continue;
      let parsed: unknown;
      try { parsed = JSON.parse(data); } catch { continue; }
      if (event === 'chat-patch') {
        const next = current && applyChatPatch(current, parsed as Parameters<typeof applyChatPatch>[1]);
        if (!next) continue;
        current = next;
      } else {
        current = parsed as SuperAgentChat;
      }
      onChat(current);
    }
  };
}

// Keep these turn lifecycle fixtures independent of Chrome startup.
async function verifyAuthoredGame(directory: string, id: string) {
  const games = gameProjectsFor(directory);
  const browser = mock.method(games as any, 'runBrowser', async () => ({
    clients: [{ assertions: [{ name: 'selfTest:boot', passed: true }] }],
  }));
  try {
    await games.playtest(id, { requireSelfTests: true });
  } finally {
    browser.mock.restore();
  }
}

test('Super Agent uses distinct task icons for design scenarios, media, and standalone modes', () => {
  const chat: SuperAgentChat = {
    id: 'task', title: 'Task', engine: 'codex', permissionMode: 'auto',
    state: 'running', messages: [], artifacts: [], approvals: [], createdAt: 1, updatedAt: 1,
  };
  const icon = (overrides: Partial<SuperAgentChat>) => {
    const summary = summarizeSuperAgentChat({ ...chat, ...overrides });
    return superAgentIntentMeta(summary.intent, summary).icon;
  };
  const designIcons = designScenarios.map(scenario => {
    const designIcon = icon({
      intent: 'website',
      artifacts: [{ id: 'project', kind: 'design-project', title: 'Project', scenario: scenario.id, createdAt: 1, updatedAt: 1 }],
    });
    assert.equal(designIcon, scenario.icon);
    return designIcon;
  });
  const otherIcons = (['chat', 'coding', 'design', 'research', 'visualization', 'image', 'video', 'audio', 'game', 'brand'] as const)
    .map(intent => icon({ intent }));
  const generatedVideoIcon = icon({
    intent: 'video',
    artifacts: [{ id: 'video', kind: 'asset-video', title: 'Video', createdAt: 1, updatedAt: 1 }],
  });
  const icons = [...designIcons, ...otherIcons, generatedVideoIcon];
  assert.equal(new Set(icons).size, icons.length);

  const firstPrompt = { id: 'prompt', role: 'user', text: 'Make this', createdAt: 1 } as const;
  assert.equal(icon({
    intent: 'design',
    messages: [{ ...firstPrompt, contextTags: [{ kind: 'mode', label: 'Design Studio', designScenario: 'document' }] }],
  }), 'file-text-line');
  assert.equal(icon({
    intent: 'website',
    messages: [{ ...firstPrompt, attachments: [{ id: 'template', kind: 'design-template', title: 'Template', scenario: 'web-clone' }] }],
  }), 'global-line');
  assert.equal(icon({
    intent: 'slides',
    artifacts: [{ id: 'report', kind: 'design-project', title: 'Report', scenario: 'document', createdAt: 1, updatedAt: 1 }],
    messages: [{ ...firstPrompt, contextTags: [{ kind: 'mode', label: 'Research', icon: 'book-open-line' }] }],
  }), 'book-open-line');
  // Standalone audio presentation stays audio instead of hijacking to game via prompt regex.
  assert.equal(icon({
    intent: 'audio',
    artifacts: [{ id: 'bgm', kind: 'asset-audio', title: 'Pond BGM', createdAt: 1, updatedAt: 1 }],
    messages: [{ id: 'u-game', role: 'user', text: '做一个 3D 白天鹅池塘收集金币小游戏，再配一段轻快背景音乐', createdAt: 1 }],
  }), 'music-2-line');
  // Explicit game intent stays grounded while supporting audio lands before the game project.
  assert.equal(icon({
    intent: 'game',
    artifacts: [{ id: 'bgm', kind: 'asset-audio', title: 'Pond BGM', createdAt: 1, updatedAt: 1 }],
    messages: [{ id: 'u-game-grounded', role: 'user', text: '做一个 3D 白天鹅池塘收集金币小游戏，再配一段轻快背景音乐', createdAt: 1 }],
  }), 'gamepad-line');
  assert.equal(icon({
    intent: 'image',
    artifacts: [
      { id: 'game:duck', kind: 'game-project', projectId: 'duck', title: 'Duck Pond', createdAt: 1, updatedAt: 1 },
      { id: 'cover', kind: 'asset-image', title: 'Cover', createdAt: 2, updatedAt: 2 },
    ],
    messages: [{ id: 'u-game-2', role: 'user', text: 'hello', createdAt: 1 }],
  }), 'gamepad-line');
  assert.equal(icon({
    intent: 'audio',
    artifacts: [{ id: 'bgm', kind: 'asset-audio', title: 'Ambient Track', createdAt: 1, updatedAt: 1 }],
    messages: [{ id: 'u-audio', role: 'user', text: '生成一段轻快背景音乐', createdAt: 1 }],
  }), 'music-2-line');
});

test('collectWorkspaceResources and buildResourceContextManifest aggregate workspace inputs and filter cleanly', () => fixture(async store => {
  await designProjectsFor(store.directory).create({
    scenario: 'prototype',
    title: 'Neon Space Game',
    requestId: 'req-design-1',
  });

  const all = await collectWorkspaceResources(store, { limit: 100 });
  assert.ok(all.counts.designProjects >= 1);
  assert.ok(all.counts.motionProjects >= 1);
  assert.ok(all.counts.officialBrandKits > 0);
  assert.ok(all.counts.designTemplates > 0);
  assert.ok(all.counts.skills > 0);
  assert.ok(all.counts.designSkills > 0);

  const projectsOnly = await collectWorkspaceResources(store, { kind: 'design-project', query: 'Neon Space' });
  assert.equal(projectsOnly.items.length, 1);
  assert.equal(projectsOnly.items[0].kind, 'design-project');
  assert.equal(projectsOnly.items[0].title, 'Neon Space Game');

  const manifest = await buildResourceContextManifest(store, [
    { id: 'brand-ref', kind: 'brand-kit', title: 'Reference Brand', subtitle: 'editorial' },
  ]);
  assert.match(manifest, /^<openmotion-workspace-context>/);
  assert.match(manifest, /Neon Space Game/);
  assert.match(manifest, /Reference Brand/);
}));

test('resource searches match both Chinese display titles and English titles for workflows and skills', () => fixture(async store => {
  const request = transport(store);
  const cases = [
    { kind: 'workflow', id: 'motion-full-chain', title: 'Idea to Motion Film', zh: '创意到动效短片' },
    { kind: 'skills', id: 'openmotion-ad-script', title: 'Product ad script', zh: '带货短视频脚本' },
    { kind: 'skills', id: 'design-brief', title: 'Design Brief', zh: '设计简报' },
  ];
  for (const { kind, id, title, zh } of cases) {
    for (const [category, query] of [[kind, title], [kind, zh], ['all', zh]]) {
      const params = new URLSearchParams({ kind: category, query, limit: '200' });
      const response = await request('/motion-api/super-agent/resources?' + params);
      assert.equal(response.status, 200);
      const result = await response.json() as SuperAgentResourceCatalog;
      assert.ok(result.items.some(item => item.id === id && item.title === title), `${category}: ${query}`);
    }
  }
}));

test('SuperAgentConversations persists CRUD state, recovers interrupted runs, and enforces requestId idempotency', () => fixture(async store => {
  const service = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/codex',
  });

  const created = await service.create({ engine: 'codex', permissionMode: 'on-request' });
  assert.equal(created.state, 'idle');
  assert.equal(created.title, 'New conversation');

  const updated = await service.update(created.id, {
    title: 'Interactive Game Build',
    pinned: true,
    permissionMode: 'auto',
    addArtifact: { kind: 'web', url: 'https://example.com/docs' },
  });
  assert.equal(updated.title, 'Interactive Game Build');
  assert.equal(updated.pinned, true);
  assert.equal(updated.permissionMode, 'auto');
  assert.equal(updated.artifacts.length, 1);
  assert.equal(updated.artifacts[0].kind, 'web');

  await assert.rejects(
    () => service.update(created.id, { addArtifact: { kind: 'design-project', url: 'javascript:alert(1)' } as any }),
    /same-origin/,
  );

  // Persist running state on disk directly to verify restart interruption recovery.
  const file = await service.file(created.id);
  const { writeFile } = await import('node:fs/promises');
  await writeFile(file, JSON.stringify({
    ...updated,
    state: 'running',
    approvals: [{ id: 'a1', kind: 'tool', title: 'Pending', detail: '{}' }],
    requestReceipts: [{ requestId: 'req-new-turn', inputHash: 'fixture-hash' }],
  }));
  const reloaded = new SuperAgentConversations(store);
  const recovered = await reloaded.get(created.id);
  assert.equal(recovered.state, 'failed');
  assert.equal(recovered.approvals.length, 0);
  assert.match(recovered.error || '', /interrupted/i);

  const list = await reloaded.list();
  assert.equal(list.length, 1);
  assert.equal(list[0].id, created.id);
  assert.equal(list[0].pinned, true);
  assert.equal(list[0].lastTurnId, 'req-new-turn');

  await reloaded.remove(created.id);
  await assert.rejects(() => reloaded.get(created.id), /CONVERSATION_NOT_FOUND/);
  await reloaded.close();
  await service.close();
}));

test('SuperAgentConversations finds exact game chats before limiting and ranks the original game chat first', () => fixture(async store => {
  const service = new SuperAgentConversations(store);
  const directory = path.join(store.directory, 'super-agent', 'chats');
  await mkdir(directory, { recursive: true });
  const gameId = 'sling-siege';
  const title = 'Sling Siege';
  const artifact = (projectId: string, createdAt: number): SuperAgentChat['artifacts'][number] => ({
    id: `game:${projectId}`, kind: 'game-project', projectId, title, createdAt, updatedAt: createdAt,
  });
  const prompt = (id: string, attachmentId: string): SuperAgentChat['messages'][number] => ({
    id, role: 'user', text: 'Open the game', createdAt: 10,
    attachments: [{ id: attachmentId, kind: 'game-project', title }],
  });
  const persist = async (overrides: Partial<SuperAgentChat>) => {
    const id = crypto.randomUUID();
    const chat: SuperAgentChat = {
      id, title, intent: 'game', engine: 'codex', permissionMode: 'auto', state: 'idle',
      messages: [], artifacts: [], approvals: [], createdAt: 1, updatedAt: 1,
      ...overrides,
    };
    await writeFile(path.join(directory, `${id}.json`), JSON.stringify(chat));
    return id;
  };

  const [original, olderFallback, newerFallback, newerPreview] = await Promise.all([
    persist({ createdAt: 10, updatedAt: 32, artifacts: [artifact(gameId, 32)], messages: [prompt('first', gameId)] }),
    persist({ createdAt: 12, updatedAt: 100, artifacts: [artifact(gameId, 20)] }),
    persist({ createdAt: 15, updatedAt: 105, artifacts: [artifact(gameId, 20)] }),
    persist({
      createdAt: 5, updatedAt: 500, pinned: true, artifacts: [artifact(gameId, 42)],
      messages: [prompt('first', 'other-game'), prompt('later', gameId)],
    }),
    persist({ createdAt: 50, updatedAt: 600, artifacts: [artifact('other-game', 55)] }),
    ...Array.from({ length: 200 }, (_, index) => persist({ createdAt: 1_000 + index, updatedAt: 1_000 + index })),
  ]);

  const unfiltered = await service.list();
  assert.equal(unfiltered.length, 200);
  assert.ok(!unfiltered.some(chat => chat.id === original));
  const gameChats = await service.list(gameId);
  assert.equal(gameChats.length, 4);
  assert.deepEqual(gameChats.map(chat => chat.id), [original, olderFallback, newerFallback, newerPreview]);

  const response = await transport(store)(`/motion-api/super-agent/chats?${new URLSearchParams({ gameId })}`);
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).conversations, gameChats);
  await service.close();
}));

test('SuperAgentConversations runs Codex RPC dynamic tools, extracts artifacts, gates approvals, and deduplicates requestId', context => fixture(async store => {
  const phase1 = new Phase1Service(store, pluginRoot, {
    origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: async fn => fn(),
    cancel: async () => ({ id: 'x', state: 'cancelled' } as any),
  });

  const toolCallsSeen: string[] = [];

  class FakeRpc {
    onNotification: (msg: any) => void;
    sent: any[] = [];
    closed = false;

    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void, _onError: (err: Error) => void, args?: string[]) {
      // Super Agent must forward the resolved launch arguments (Windows .cmd shims rewrite them).
      assert.deepEqual(args, ['app-server', '--listen', 'stdio://']);
      this.onNotification = onNotification;
    }

    async request(method: string, params: any) {
      if (method === 'initialize') return {};
      if (method === 'thread/start') return { thread: { id: 'thread-codex-1' } };
      if (method === 'turn/start') {
        queueMicrotask(() => {
          // 1. Call workspace resource discovery dynamic tool
          this.onNotification({
            id: 101,
            method: 'item/tool/call',
            params: { callId: 'c1', tool: 'openmotion_workspace_resources', arguments: { kind: 'all' } },
          });
        });
        return { turn: { id: 'turn-1' } };
      }
      return {};
    }

    send(payload: any) {
      this.sent.push(payload);
      if (payload.id === 101) {
        toolCallsSeen.push('resources');
        queueMicrotask(() => {
          // 2. Call design project create (auto-extracts design-project artifact)
          this.onNotification({
            id: 102,
            method: 'item/tool/call',
            params: {
              callId: 'c2',
              tool: 'openmotion_design_project',
              arguments: { action: 'create', scenario: 'prototype', title: 'Retro Shooter' },
            },
          });
        });
      }
      if (payload.id === 102) {
        toolCallsSeen.push('design');
        queueMicrotask(() => {
          // 3. Call present_artifact for official Brand Kit catalog entry
          this.onNotification({
            id: 103,
            method: 'item/tool/call',
            params: {
              callId: 'c3',
              tool: 'openmotion_present_artifact',
              arguments: { kind: 'brand-kit', kitId: 'catalog:vercel' },
            },
          });
        });
      }
      if (payload.id === 103) {
        toolCallsSeen.push('present');
        queueMicrotask(() => {
          // 4. Request command approval under on-request policy
          this.onNotification({
            id: 104,
            method: 'item/commandExecution/requestApproval',
            params: { command: 'echo hello' },
          });
        });
      }
      if (payload.id === 104) {
        assert.equal(payload.result?.decision, 'accept');
        queueMicrotask(() => {
          this.onNotification({
            method: 'item/agentMessage/delta',
            params: { itemId: 'msg-a1', delta: 'Built **Retro Shooter** ' },
          });
          this.onNotification({
            method: 'item/completed',
            params: { item: { id: 'msg-a1', type: 'agentMessage', text: 'Built **Retro Shooter** in Design Studio.' } },
          });
          this.onNotification({
            method: 'turn/completed',
            params: { turn: { id: 'turn-1', status: 'completed' } },
          });
        });
      }
    }

    close() {
      this.closed = true;
    }
  }

  const service = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/codex',
    rpc: FakeRpc as unknown as typeof AssetAgentRpc,
  });

  const requestId = 'og-first:217aa10c-fbb0-42e6-b98a-8153f1cd703c';
  const chat = await service.create({ engine: 'codex', permissionMode: 'on-request', requestId });
  const runtime = { origin: 'http://127.0.0.1:4173', phase1: () => phase1 };
  const turnInput = { requestId, text: 'Build a retro arcade shooter game' };

  await service.start(chat.id, turnInput, runtime);
  // Idempotent retry with identical requestId succeeds; mismatched input fails with REQUEST_ID_CONFLICT
  await service.start(chat.id, turnInput, runtime);
  await assert.rejects(
    () => service.start(chat.id, { ...turnInput, text: 'Different prompt' }, runtime),
    /REQUEST_ID_CONFLICT/,
  );

  const waiting = await context.waitFor(async () => {
    const current = await service.get(chat.id);
    assert.equal(current.state, 'waiting');
    assert.equal(current.approvals.length, 1);
    return current;
  }, { timeout: 10_000 });

  await service.answer(chat.id, waiting.approvals[0].id, true);
  const done = await service.waitForChat(chat.id, AbortSignal.timeout(10_000));
  assert.equal(done.state, 'idle');
  assert.equal(done.title, 'Build a retro arcade shooter game');
  assert.deepEqual(toolCallsSeen, ['resources', 'design', 'present']);
  assert.ok(done.artifacts.some(a => a.kind === 'design-project' && a.title === 'Retro Shooter'));
  assert.ok(done.artifacts.some(a => a.kind === 'brand-kit' && a.kitId === 'catalog:vercel'));
  assert.ok(done.messages.some(m => m.role === 'assistant' && m.text.includes('Retro Shooter')));
  assert.ok(done.messages.some(m => m.role === 'tool' && m.toolEvent?.artifactId));
}));

test('SuperAgentConversations resolves local Codex Default and compatibility from the same catalog before a single turn', async t => {
  const requestedModel = 'gpt-6.2-astra';
  const compatibleModel = {
    id: 'gpt-6.1-terra',
    model: 'gpt-6.1-terra',
    isDefault: true,
    defaultReasoningEffort: 'medium',
    supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'medium' }],
  };
  const hiddenModel = { id: 'gpt-5.4-hidden', model: 'gpt-5.4-hidden', hidden: true, isDefault: true };
  const newerModel = { id: 'gpt-6.2-sol', model: 'gpt-6.2-sol', isDefault: true };
  const firstVisibleModel = { id: 'gpt-5.4', model: 'gpt-5.4' };
  type CatalogEntry = typeof compatibleModel | typeof hiddenModel | typeof newerModel | typeof firstVisibleModel;
  const cases: Array<{
    name: string;
    version: string;
    provider?: string;
    userModel?: string;
    userEffort?: string;
    catalog?: CatalogEntry[][] | 'unavailable';
    resume?: boolean;
    expectedThreadModel?: string;
    expectedTurnModel?: string;
    expectedEffort?: string | null;
    rejectSelectedModel?: boolean;
  }> = [
    {
      name: 'old CLI Default prefers a visible catalog default on a later page',
      version: '0.163.0', catalog: [[hiddenModel, firstVisibleModel], [compatibleModel]],
      expectedThreadModel: compatibleModel.model, expectedTurnModel: compatibleModel.model,
    },
    {
      name: 'newer CLI Default uses its advertised GPT-6.2 default',
      version: '0.169.1', catalog: [[firstVisibleModel], [newerModel]],
      expectedThreadModel: newerModel.model, expectedTurnModel: newerModel.model,
    },
    {
      name: 'Default on a resumed newer thread uses the first visible model when no default is advertised',
      version: '0.169.1', catalog: [[hiddenModel, firstVisibleModel], [{ id: 'gpt-6.1-terra', model: 'gpt-6.1-terra' }]],
      resume: true, expectedThreadModel: firstVisibleModel.model, expectedTurnModel: firstVisibleModel.model,
    },
    {
      name: 'Default with an empty catalog lets Codex choose its own model',
      version: '0.169.1', catalog: [[]], expectedEffort: null,
    },
    {
      name: 'Default with an unavailable catalog lets Codex choose its own model',
      version: '0.169.1', catalog: 'unavailable', expectedEffort: null,
    },
    {
      name: 'old CLI with an explicit model falls back from an unsupported reasoning effort',
      version: '0.163.0', userModel: requestedModel, userEffort: 'xhigh',
      catalog: [[hiddenModel, firstVisibleModel], [compatibleModel]], expectedThreadModel: requestedModel,
      expectedTurnModel: compatibleModel.model, expectedEffort: 'medium',
    },
    {
      name: 'compatible CLI keeps the explicitly selected model and effort',
      version: '0.169.1', userModel: requestedModel, userEffort: 'high',
      expectedThreadModel: requestedModel, expectedTurnModel: requestedModel, expectedEffort: 'high',
    },
    {
      name: 'old CLI without a compatible visible model keeps the requested model',
      version: '0.163.0', userModel: requestedModel, userEffort: 'high', catalog: [[hiddenModel, newerModel]],
      expectedThreadModel: requestedModel, expectedTurnModel: requestedModel, expectedEffort: 'high',
    },
    {
      name: 'old CLI for a custom provider keeps the requested model',
      version: '0.163.0', provider: 'custom', userModel: requestedModel, userEffort: 'high',
      expectedThreadModel: requestedModel, expectedTurnModel: requestedModel, expectedEffort: 'high',
    },
    {
      name: 'an account that rejects the chosen model sees a model error without another request',
      version: '0.169.1', userModel: 'deepseek/deepseek-flash',
      expectedThreadModel: 'deepseek/deepseek-flash', expectedTurnModel: 'deepseek/deepseek-flash',
      rejectSelectedModel: true,
    },
  ];

  for (const scenario of cases) {
    await t.test(scenario.name, () => fixture(async store => {
      const cursors: Array<string | undefined> = [];
      const requests: Array<{ method: string; params: { model?: string; effort?: string | null; cursor?: string; threadId?: string } }> = [];
      let connections = 0;

      class CompatibilityRpc {
        private readonly notify: (message: unknown) => void;

        constructor(_bin: string, _cwd: string, notify: (message: unknown) => void) {
          this.notify = notify;
          connections += 1;
        }

        async request(method: string, params: typeof requests[number]['params'] = {}) {
          requests.push({ method, params });
          if (method === 'initialize') return { userAgent: `Codex Desktop/${scenario.version}` };
          if (method === 'thread/start' || method === 'thread/resume') {
            if (method === 'thread/resume') assert.equal(params.threadId, 'codex-game-thread');
            return {
              thread: { id: 'codex-game-thread' },
              model: params.model ?? requestedModel,
              modelProvider: scenario.provider ?? 'openai',
            };
          }
          if (method === 'model/list') {
            cursors.push(params.cursor);
            const { catalog } = scenario;
            if (!catalog || catalog === 'unavailable') throw new Error('Codex model catalog is unavailable');
            const page = params.cursor ? Number(params.cursor) : 0;
            return { data: catalog[page], nextCursor: page + 1 < catalog.length ? String(page + 1) : null };
          }
          if (method === 'turn/start') {
            const turn = scenario.rejectSelectedModel
              ? { id: 'codex-game-turn', status: 'failed', error: {
                  message: 'unexpected status 404 Not Found: Model "deepseek/deepseek-flash" is not supported by the selected account, request_id: private-fixture',
                } }
              : { id: 'codex-game-turn', status: 'completed' };
            queueMicrotask(() => this.notify({ method: 'turn/completed', params: { turn } }));
            return { turn };
          }
          throw new Error(`Unexpected Codex RPC method ${method}`);
        }

        send() {}
        close() {}
      }

      const service = new SuperAgentConversations(store, {
        resolve: async () => '/fake/codex',
        rpc: CompatibilityRpc as unknown as typeof AssetAgentRpc,
      });
      try {
        const chat = await service.create({ engine: 'codex', model: scenario.userModel });
        const runtime = { origin: 'http://127.0.0.1:4120', phase1: () => ({} as Phase1Service) };
        if (scenario.resume) {
          await service.start(chat.id, {
            requestId: 'req-codex-previous-turn', text: 'Plan a local racing game', mode: 'game', model: requestedModel,
          }, runtime);
          const previous = await service.waitForChat(chat.id);
          assert.equal(previous.state, 'idle', previous.error);
          assert.equal(previous.model, requestedModel);
          requests.length = 0;
          cursors.length = 0;
          connections = 0;
        }
        await service.start(chat.id, {
          requestId: 'req-codex-model-compatibility',
          text: 'Build a local racing game',
          mode: 'game',
          ...(scenario.resume ? { model: 'default' } : {}),
          ...(scenario.userEffort ? { reasoning: scenario.userEffort } : {}),
        }, runtime);
        const done = await service.waitForChat(chat.id);
        assert.equal(done.state, scenario.rejectSelectedModel ? 'failed' : 'idle', done.error);
        if (scenario.rejectSelectedModel) {
          assert.equal(done.errorCode, 'MODEL_ERROR');
          assert.match(done.error ?? '', /choose a supported model/i);
          assert.doesNotMatch(done.error ?? '', /private-fixture/);
        }
        assert.equal(done.model, scenario.userModel);
        assert.equal(done.reasoning, scenario.userEffort);
        assert.equal(done.messages.filter(message => message.role === 'user').length, scenario.resume ? 2 : 1);
        assert.equal(connections, 1);
        const pageCount = scenario.catalog === 'unavailable' ? 1 : scenario.catalog?.length ?? 0;
        assert.deepEqual(cursors, Array.from({ length: pageCount }, (_, index) => index ? String(index) : undefined));
        const discovery = cursors.map(() => 'model/list');
        const threadMethod = scenario.resume ? 'thread/resume' : 'thread/start';
        const setup = scenario.userModel ? [threadMethod, ...discovery] : [...discovery, threadMethod];
        assert.deepEqual(requests.map(request => request.method), ['initialize', ...setup, 'turn/start']);
        const thread = requests.find(request => request.method === threadMethod)!.params;
        const turn = requests.at(-1)!.params;
        assert.equal(thread.model, scenario.expectedThreadModel);
        assert.equal(turn.model, scenario.expectedTurnModel);
        if (scenario.expectedEffort !== undefined) assert.equal(turn.effort, scenario.expectedEffort);
      } finally {
        await service.close();
      }
    }));
  }
});

test('SuperAgentConversations runs Claude Code stream-json turns and extracts artifacts', () => fixture(async store => {
  const phase1 = new Phase1Service(store, pluginRoot, {
    origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: async fn => fn(),
    cancel: async () => ({ id: 'x', state: 'cancelled' } as any),
  });

  const service = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/claude',
    runClaude: async ({ prompt, onEvent }) => {
      assert.match(prompt, /<openmotion-workspace-context>/);
      await onEvent({ type: 'system', session_id: 'claude-sess-42' });
      await onEvent({
        type: 'assistant',
        message: {
          content: [
            {
              type: 'tool_use',
              id: 'tu-1',
              name: 'mcp__openmotion__openmotion_create_project',
              input: { title: 'Launch Reel' },
            },
          ],
        },
      });
      await onEvent({
        type: 'user',
        message: {
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'tu-1',
              content: JSON.stringify({ projectId: 'mproj-1', sessionId: 'msess-1', revision: 'rev1', project: { title: 'Launch Reel' } }),
            },
          ],
        },
      });
      await onEvent({
        type: 'assistant',
        message: { content: [{ type: 'text', text: 'Created your editable Motion project.' }] },
      });
    },
  });

  const chat = await service.create({ engine: 'claude', permissionMode: 'auto' });
  await service.start(chat.id, { requestId: 'req-claude-1', text: 'Create a launch reel' }, {
    origin: 'http://127.0.0.1:4173',
    phase1: () => phase1,
  });

  const done = await service.waitForChat(chat.id, AbortSignal.timeout(15_000));
  assert.equal(done.threadId, 'claude-sess-42');
  assert.ok(done.artifacts.some(a => a.kind === 'motion-project' && a.projectId === 'mproj-1'));
  assert.ok(done.messages.some(m => m.role === 'assistant' && m.text === 'Created your editable Motion project.'));

  await service.close();
}));

test('Super Agent SSE sends named pings only after initialization and below the backpressure limit', t => fixture(async store => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const service = new SuperAgentConversations(store);
  const frames: string[] = [];
  const res = {
    destroyed: false, writableLength: 0,
    writeHead() {}, once() {}, end() {},
    write(frame: string) { frames.push(frame); return true; },
  };
  try {
    const chat = await service.create({ engine: 'codex', permissionMode: 'auto' });
    const subscribing = service.subscribe(chat.id, res as unknown as import('node:http').ServerResponse);
    t.mock.timers.tick(15_000);
    assert.equal(frames.length, 0);
    await subscribing;
    assert.match(frames.shift()!, /^event: chat\n/);
    t.mock.timers.tick(14_999);
    assert.equal(frames.length, 0);
    t.mock.timers.tick(1);
    assert.deepEqual(frames, ['event: ping\ndata: {}\n\n']);
    res.writableLength = 2 * 1024 * 1024;
    t.mock.timers.tick(15_000);
    assert.equal(frames.length, 1);
    res.writableLength--;
    t.mock.timers.tick(15_000);
    assert.equal(frames.length, 2);
    res.destroyed = true;
    t.mock.timers.tick(15_000);
    assert.equal(frames.length, 2);
  } finally {
    await service.close();
  }
}));

test('HTTP /motion-api/super-agent/* routes serve resources, CRUD chats, SSE initial frame, and clean errors', () => fixture(async store => {
  const req = transport(store);

  const resRes = await req('/motion-api/super-agent/resources?kind=design-template&limit=5');
  assert.equal(resRes.status, 200);
  const resBody = await resRes.json();
  assert.ok(resBody.counts.designTemplates > 0);
  assert.ok(resBody.items.length > 0);

  const createdRes = await req('/motion-api/super-agent/chats', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ engine: 'codex', title: 'HTTP Chat' }),
  });
  assert.equal(createdRes.status, 200);
  const created = (await createdRes.json()).conversation;
  assert.equal(created.title, 'HTTP Chat');

  const patchRes = await req(`/motion-api/super-agent/chats/${created.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pinned: true, addArtifact: { kind: 'web', url: 'https://open-design.ai' } }),
  });
  assert.equal(patchRes.status, 200);
  const patched = (await patchRes.json()).conversation;
  assert.equal(patched.pinned, true);
  assert.equal(patched.artifacts[0].kind, 'web');

  const missingRes = await req('/motion-api/super-agent/chats/not-a-uuid');
  assert.equal(missingRes.status, 404);

  const listRes = await req('/motion-api/super-agent/chats');
  assert.equal(listRes.status, 200);
  assert.equal((await listRes.json()).conversations.length, 1);

  const delRes = await req(`/motion-api/super-agent/chats/${created.id}`, { method: 'DELETE' });
  assert.equal(delRes.status, 200);
  assert.equal((await req(`/motion-api/super-agent/chats/${created.id}`)).status, 404);
  const delAgainRes = await req(`/motion-api/super-agent/chats/${created.id}`, { method: 'DELETE' });
  assert.equal(delAgainRes.status, 404);
  const delUnknownUuidRes = await req('/motion-api/super-agent/chats/00000000-0000-4000-8000-000000000000', { method: 'DELETE' });
  assert.equal(delUnknownUuidRes.status, 404);

  // Standalone preview browser & preview annotation endpoints work without an active chat
  const browserReq = transport(store, { runtimeRoot: pluginRoot });
  const previewBrowserDel = await browserReq('/motion-api/super-agent/browser/preview-http-1/tab-1', { method: 'DELETE' });
  assert.equal(previewBrowserDel.status, 200);
  assert.deepEqual(await previewBrowserDel.json(), { closed: true });
  const previewBrowserMissing = await browserReq('/motion-api/super-agent/browser/preview-http-1/tab-1/console');
  assert.equal(previewBrowserMissing.status, 400);

  const pngBase64 = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  ]).toString('base64');
  const previewAnnotRes = await browserReq('/motion-api/super-agent/preview-annotations/preview-http-1', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dataUrl: `data:image/png;base64,${pngBase64}` }),
  });
  assert.equal(previewAnnotRes.status, 200);
  const previewAnnotBody = await previewAnnotRes.json();
  // Saved screenshots use the platform-neutral prefix; old /motion-api links keep working (OPEND-5964).
  assert.ok(previewAnnotBody.screenshotUrl.startsWith('/cloud-api/super-agent/preview-annotations/preview-http-1/'));
  const previewAnnotGet = await browserReq(previewAnnotBody.screenshotUrl);
  assert.equal(previewAnnotGet.status, 200);
  assert.equal(previewAnnotGet.headers.get('content-type'), 'image/png');
  const previewAnnotMethodErr = await browserReq('/motion-api/super-agent/preview-annotations/preview-http-1', { method: 'DELETE' });
  assert.equal(previewAnnotMethodErr.status, 405);

  await superAgentConversations(store).close();
}));

test('local Claude runtime enforces on-request approvals for paid generation through the host MCP bridge', () => fixture(async store => {
  const { readFile } = await import('node:fs/promises');
  let generationExecuted = false;
  const phase1: any = {
    call: async (name: string, args: Record<string, unknown>) => {
      if (name === 'openmotion_assets_use' && args.action === 'generate') {
        generationExecuted = true;
        return { job: { id: 'job-claude-1', state: 'queued' } };
      }
      return {};
    },
  };

  let approvalObserved = false;
  const service = new SuperAgentConversations(store, {
    resolveAgent: async () => '/usr/local/bin/claude',
    runClaude: async ({ mcpConfigPath, onEvent }) => {
      const cfg = JSON.parse(await readFile(mcpConfigPath, 'utf8'));
      const server = cfg.mcpServers.openmotion;
      assert.equal(server.type, 'http');
      const callPromise = fetch(server.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...server.headers },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 7,
          method: 'tools/call',
          params: {
            name: 'openmotion_assets_use',
            arguments: { action: 'generate', modality: 'image', prompt: 'neon poster' },
          },
        }),
      });
      // Wait for approval gate to appear
      const current = await pollUntil(() => service.get(chat.id), snap => snap.approvals.length > 0);
      if (current.approvals.length > 0) {
        approvalObserved = true;
        assert.equal(current.state, 'waiting');
        assert.equal(generationExecuted, false);
        await service.answer(chat.id, current.approvals[0].id, true);
      }
      const res = await callPromise;
      const body = await res.json() as any;
      assert.equal(body.result.isError, false);
      await onEvent({
        type: 'assistant',
        message: { content: [{ type: 'text', text: 'Queued your image after approval.' }] },
      });
    },
  });

  const chat = await service.create({ engine: 'claude', permissionMode: 'on-request' });
  await service.start(chat.id, { requestId: 'req-claude-approval-1', text: 'Generate a neon poster' }, {
    origin: 'http://127.0.0.1:4173',
    phase1: () => phase1,
  });

  const done = await pollUntil(() => service.get(chat.id), snap => snap.state === 'idle' || snap.state === 'failed');
  assert.equal(approvalObserved, true);
  assert.equal(generationExecuted, true);
  assert.equal(done.state, 'idle');
  await service.close();
}));

test('Super Agent limits saved Design comment mutations to the current message attachments', () => fixture(async store => {
  const { readFile } = await import('node:fs/promises');
  const origin = 'http://127.0.0.1:4173';
  const phase1 = new Phase1Service(store, pluginRoot, {
    origin: () => origin,
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: async fn => fn(),
    cancel: async () => ({ id: 'x', state: 'cancelled' } as any),
  });
  const design = designProjectsFor(store.directory);
  const project = await design.create({ scenario: 'deck', title: 'Review scope', requestId: 'review-scope' });
  const addComment = (text: string, requestId: string) => design.createComment(project.id, {
    text, requestId, expectedRevision: project.revision,
    anchor: {
      filePath: project.entry,
      viewport: { id: 'desktop', width: 800, height: 450 },
      region: { x: 10, y: 20, width: 100, height: 50 },
    },
  });
  const { comment: attached } = await addComment('Edit this heading', 'selected-comment');
  const { comment: other } = await addComment('Keep this second comment open', 'other-comment');
  const otherTarget = { projectId: project.id, commentId: other.id };
  let turn = 0;
  const service = new SuperAgentConversations(store, {
    resolveAgent: async () => '/fake/claude',
    runClaude: async ({ mcpConfigPath, prompt }) => {
      const config = JSON.parse(await readFile(mcpConfigPath, 'utf8'));
      const server = config.mcpServers.openmotion;
      let id = 0;
      const call = async (args: Record<string, unknown>) => {
        const res = await fetch(server.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...server.headers },
          body: JSON.stringify({
            jsonrpc: '2.0', id: ++id, method: 'tools/call',
            params: { name: 'openmotion_design_comments', arguments: args },
          }),
        });
        const body = await res.json() as { result: { isError: boolean; content: { text: string }[] } };
        return body.result;
      };
      if (++turn === 1) {
        assert.match(prompt, /saved Design comments attached to the current message/);
        assert.equal((await call({ action: 'list', projectId: project.id })).isError, false);
        const denied = await call({ ...otherTarget, action: ' update ', status: 'resolved' });
        assert.equal(denied.isError, true);
        assert.match(denied.content[0].text, /attached to the current message/);
        assert.equal((await call({ ...otherTarget, action: 'delete' })).isError, true);
        const wrongProject = await call({
          action: 'update', status: 'resolved',
          projectId: '11111111-1111-4111-8111-111111111111',
          commentId: attached.id,
        });
        assert.equal(wrongProject.isError, true);
        assert.match(wrongProject.content[0].text, /attached to the current message/);
        assert.equal((await call({
          action: 'update', status: 'resolved', expectedCommentRevision: attached.commentRevision,
          projectId: project.id.toUpperCase(), commentId: attached.id.toUpperCase(),
        })).isError, false);
      } else {
        assert.doesNotMatch(prompt, /saved Design comments attached to the current message/);
        assert.equal((await call({ ...otherTarget, action: 'update', status: 'resolved' })).isError, false);
      }
    },
  });
  try {
    const chat = await service.create({ engine: 'claude' });
    const runtime = { origin, phase1: () => phase1 };
    await service.start(chat.id, {
      requestId: 'review-scoped',
      text: 'Apply the attached comment.',
      attachments: [{
        id: 'saved-design-comment',
        kind: 'browser-annotation',
        title: attached.text,
        annotation: {
          mode: 'design-comment', pageUrl: project.previewUrl, projectId: project.id, commentId: attached.id,
        },
      }],
    }, runtime);
    const scopedTurn = await service.waitForChat(chat.id);
    assert.equal(scopedTurn.state, 'idle', scopedTurn.error);
    const states = async () => (await design.listComments(project.id)).comments.map(({ id, status }) => [id, status]);
    assert.deepEqual(await states(), [[attached.id, 'resolved'], [other.id, 'open']]);

    await service.start(chat.id, { requestId: 'review-unbound', text: 'Resolve the remaining comment.' }, runtime);
    const unboundTurn = await service.waitForChat(chat.id);
    assert.equal(unboundTurn.state, 'idle', unboundTurn.error);
    assert.deepEqual(await states(), [[attached.id, 'resolved'], [other.id, 'resolved']]);
  } finally {
    await service.close();
  }
}));

test('deleting a conversation during an in-flight tool call prevents recreating the chat file', () => fixture(async store => {
  const { existsSync } = await import('node:fs');
  let releaseTool!: () => void;
  let toolStarted!: () => void;
  const toolStartedPromise = new Promise<void>(resolve => { toolStarted = resolve; });
  const phase1: any = {
    call: async () => {
      toolStarted();
      await new Promise<void>(resolve => { releaseTool = resolve; });
      return { ok: true };
    },
  };

  class DeleteRaceRpc {
    onNotification: (msg: any) => void;
    closed = false;

    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void, _onError: (err: Error) => void) {
      this.onNotification = onNotification;
    }

    async request(method: string) {
      if (method === 'initialize') return {};
      if (method === 'thread/start') return { thread: { id: 'thread-del-1' } };
      if (method === 'turn/start') {
        queueMicrotask(() => {
          this.onNotification({
            method: 'item/tool/call',
            id: 50,
            params: { tool: 'openmotion_create_project', callId: 'call-del-1', arguments: { title: 'Race' } },
          });
        });
        return { turn: { id: 'turn-del-1' } };
      }
      return {};
    }

    send() {}

    close() {
      this.closed = true;
    }
  }

  const service = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/codex',
    rpc: DeleteRaceRpc as unknown as typeof AssetAgentRpc,
  });

  const chat = await service.create({ engine: 'codex', permissionMode: 'auto' });
  await service.start(chat.id, { requestId: 'req-del-race-1', text: 'Create project' }, {
    origin: 'http://127.0.0.1:4173',
    phase1: () => phase1,
  });

  await toolStartedPromise;
  const removePromise = service.remove(chat.id);
  releaseTool();
  await removePromise;

  const chatPath = path.join(store.directory, 'super-agent', 'chats', `${chat.id}.json`);
  assert.equal(existsSync(chatPath), false);
  await assert.rejects(() => service.get(chat.id), /CONVERSATION_NOT_FOUND/);
  await service.close();
}));

test('SuperAgentConversations supports game intent, initial game artifact, openmotion_game_* live updates, and GET /api/games/:id/files', () => fixture(async store => {
  const createdGame = await gameProjectsFor(store.directory).create({
    prompt: 'Neon space drifter',
    genre: 'shooter',
    style: 'pixel',
    setting: 'space',
    multiplayer: false,
    orientation: 'portrait',
    playableAd: true,
  });
  const gameId = createdGame.game.id;

  const phase1 = new Phase1Service(store, pluginRoot, {
    origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: async fn => fn(),
    cancel: async () => ({ id: 'x', state: 'cancelled' } as any),
  });

  class GameToolRpc {
    onNotification: (msg: any) => void;
    closed = false;

    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void, _onError: (err: Error) => void) {
      this.onNotification = onNotification;
    }

    async request(method: string) {
      if (method === 'initialize') return {};
      if (method === 'thread/start') return { thread: { id: 'thread-game-1' } };
      if (method === 'turn/start') {
        queueMicrotask(() => {
          this.onNotification({
            id: 201,
            method: 'item/tool/call',
            params: {
              callId: 'g1',
              tool: 'openmotion_game_write_files',
              arguments: {
                id: gameId,
                files: [
                  { path: 'index.html', content: '<!doctype html><canvas id="c"></canvas><script src="./logic.js"></script>' },
                  { path: 'logic.js', content: 'window.__GAME_READY__ = true;' },
                ],
              },
            },
          });
        });
        return { turn: { id: 'turn-game-1' } };
      }
      return {};
    }

    send(payload: any) {
      if (payload.id === 201) {
        queueMicrotask(() => {
          this.onNotification({
            id: 202,
            method: 'item/tool/call',
            params: {
              callId: 'g2',
              tool: 'openmotion_game_update_meta',
              arguments: {
                id: gameId,
                title: 'Star Drifter 99',
                description: 'Portrait space wave dodger',
                controls: 'Move with arrow keys',
              },
            },
          });
        });
      }
      if (payload.id === 202) {
        queueMicrotask(() => {
          this.onNotification({
            method: 'item/completed',
            params: { item: { id: 'msg-g1', type: 'agentMessage', text: 'Updated **Star Drifter 99**.' } },
          });
          this.onNotification({
            method: 'turn/completed',
            params: { turn: { id: 'turn-game-1', status: 'completed' } },
          });
        });
      }
    }

    close() {
      this.closed = true;
    }
  }

  const service = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/codex',
    rpc: GameToolRpc as unknown as typeof AssetAgentRpc,
  });

  const chat = await service.create({
    engine: 'codex',
    intent: 'game',
    permissionMode: 'auto',
    initialArtifact: {
      id: `game:${gameId}`,
      kind: 'game-project',
      title: createdGame.game.title,
      subtitle: 'shooter · Game Studio',
      projectId: gameId,
      scenario: 'portrait',
      url: `/motion-api/games/${gameId}/play/index.html`,
    },
  });
  assert.equal(chat.intent, 'game');
  assert.equal(chat.activeArtifactId, `game:${gameId}`);
  assert.equal((await service.get(chat.id)).artifacts[0].playableAd, true);

  await service.start(chat.id, {
    requestId: 'req-game-turn-1',
    mode: 'game',
    text: `Update game ${gameId} with faster meteors`,
  }, {
    origin: 'http://127.0.0.1:4173',
    phase1: () => phase1,
  });

  const done = await pollUntil(() => service.get(chat.id), snap => snap.state === 'idle' || snap.state === 'failed');
  assert.equal(done.state, 'idle');
  assert.equal(done.intent, 'game');
  assert.equal(done.title, 'Star Drifter 99');
  const gameArtifact = done.artifacts.find(item => item.kind === 'game-project' && item.projectId === gameId);
  assert.ok(gameArtifact);
  assert.equal(gameArtifact.title, 'Star Drifter 99');
  assert.equal(gameArtifact.scenario, 'portrait');
  assert.equal(gameArtifact.playableAd, true);
  assert.equal(gameArtifact.subtitle, 'shooter · Playable ad');
  assert.equal(gameArtifact.url, `/motion-api/games/${gameId}/play/index.html`);
  assert.equal(done.activeArtifactId, gameArtifact.id);

  // Verify GET /api/games/:id/files HTTP handler returns written game source inventory
  let statusCode = 0;
  let bodyText = '';
  const handled = await gameHttp(
    { method: 'GET', headers: {} } as any,
    {
      writeHead(code: number) { statusCode = code; },
      end(chunk: string) { bodyText += chunk; },
    } as any,
    new URL(`http://127.0.0.1:4173/api/games/${encodeURIComponent(gameId)}/files`),
    store.directory,
    async () => ({}),
  );
  assert.equal(handled, true);
  assert.equal(statusCode, 200);
  const filesRes = JSON.parse(bodyText) as { files: Array<{ path: string; bytes: number }> };
  assert.ok(filesRes.files.some(f => f.path === 'index.html'));
  assert.ok(filesRes.files.some(f => f.path === 'logic.js'));

  const renamed = await service.update(chat.id, { title: '新游戏名' });
  assert.equal(renamed.title, '新游戏名');
  assert.equal(renamed.activeArtifactId, gameArtifact.id);
  const renamedGame = renamed.artifacts.find(item => item.id === gameArtifact.id);
  assert.equal(renamedGame?.title, renamed.title);
  assert.equal(renamedGame?.url, gameArtifact.url);
  assert.equal(renamedGame?.playableAd, true);
  assert.equal((await gameProjectsFor(store.directory).get(gameId)).title, renamed.title);
  assert.match((await gameProjectsFor(store.directory).read(gameId, 'index.html')).content, /<title>新游戏名<\/title>/);
  assert.equal((await service.get(chat.id)).artifacts.find(item => item.id === gameArtifact.id)?.title, renamed.title);

  // Authoritative artifact hydration clears stale playableAd=true and syncs scenario/subtitle after updateMeta.
  await gameProjectsFor(store.directory).updateMeta(gameId, { playableAd: false, orientation: 'landscape' });
  const clearedArtifact = (await service.get(chat.id)).artifacts.find(item => item.id === gameArtifact.id);
  assert.equal(clearedArtifact?.playableAd, false);
  assert.equal(clearedArtifact?.scenario, 'landscape');
  assert.equal(clearedArtifact?.subtitle, 'shooter · Game Studio');

  assert.match(SUPER_AGENT_INSTRUCTIONS, /<requested_options>.*same priority as the user.s words/);
  assert.match(CLAUDE_SUPER_AGENT_INSTRUCTIONS, /<requested_options>.*same priority as the user.s words/);

  await service.close();
}));

test('game generation opens the waiting stage without delivering starter files and still presents ready games', () => fixture(async store => {
  const phase1 = new Phase1Service(store, pluginRoot, {
    origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: async fn => fn(),
    cancel: async () => ({ id: 'x', state: 'cancelled' } as any),
  });
  const draftA = await gameProjectsFor(store.directory).create({
    prompt: 'Starlit little prince planet exploration game',
    genre: 'story',
    orientation: 'landscape',
    multiplayer: false,
  });
  const gameIdA = draftA.game.id;
  assert.equal(draftA.game.status, 'draft');

  let turnCount = 0;
  let capturedSnapshots: Array<{ step: string; phase?: string; active?: string; presentedAt?: number }> = [];
  let serviceRef!: SuperAgentConversations;
  let chatIdA = '';

  class StagedGameRpc {
    onNotification: (msg: any) => void;
    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) {
      this.onNotification = onNotification;
    }
    async request(method: string) {
      if (method === 'initialize') return {};
      if (method === 'thread/start' || method === 'thread/resume') return { thread: { id: 'thread-staged-game' } };
      if (method === 'turn/start') {
        turnCount += 1;
        if (turnCount === 1) {
          queueMicrotask(() => {
            this.onNotification({
              id: 301,
              method: 'item/tool/call',
              params: {
                callId: 'sg-1',
                tool: 'openmotion_game_read_file',
                arguments: { id: gameIdA, path: 'index.html' },
              },
            });
          });
        } else {
          queueMicrotask(() => {
            this.onNotification({
              id: 311,
              method: 'item/tool/call',
              params: {
                callId: 'sg-4',
                tool: 'openmotion_game_write_files',
                arguments: {
                  id: gameIdA,
                  files: [
                    { path: 'index.html', content: '<!doctype html><title>Celestial Star Journey</title><canvas id="sky"></canvas>' },
                    { path: 'logic.js', content: 'export const version = 2;' },
                  ],
                },
              },
            });
          });
        }
        return { turn: { id: `turn-staged-${turnCount}` } };
      }
      return {};
    }
    async send(payload: any) {
      const recordAndSend = async (step: string, nextMsg: any) => {
        const snap = await serviceRef.get(chatIdA);
        const artifact = snap.artifacts.find(item => item.id === `game:${gameIdA}`);
        capturedSnapshots.push({
          step,
          phase: artifact?.buildPhase,
          active: snap.activeArtifactId,
          presentedAt: artifact?.presentedAt,
        });
        this.onNotification(nextMsg);
      };
      if (payload.id === 301) {
        void recordAndSend('after_read', {
          id: 302,
          method: 'item/tool/call',
          params: {
            callId: 'sg-2',
            tool: 'openmotion_game_set_status',
            arguments: { id: gameIdA, status: 'building' },
          },
        });
      } else if (payload.id === 302) {
        void recordAndSend('after_building', {
          id: 303,
          method: 'item/tool/call',
          params: {
            callId: 'sg-3',
            tool: 'openmotion_game_write_files',
            arguments: {
              id: gameIdA,
              files: [{ path: 'design/style.md', content: '# Visual Style\nWarm gouache starfields.' }],
            },
          },
        });
      } else if (payload.id === 303) {
        void recordAndSend('after_style_md', {
          method: 'turn/completed',
          params: { turn: { id: 'turn-staged-1', status: 'completed' } },
        });
      } else if (payload.id === 311) {
        void recordAndSend('after_code_still_building', {
          id: 312,
          method: 'item/tool/call',
          params: {
            callId: 'sg-5',
            tool: 'openmotion_game_update_meta',
            arguments: {
              id: gameIdA,
              title: 'Celestial Star Journey',
              description: 'Gouache planet hopping adventure',
            },
          },
        });
      } else if (payload.id === 312) {
        await verifyAuthoredGame(store.directory, gameIdA);
        void recordAndSend('after_meta_still_building', {
          id: 313,
          method: 'item/tool/call',
          params: {
            callId: 'sg-6',
            tool: 'openmotion_game_set_status',
            arguments: { id: gameIdA, status: 'ready' },
          },
        });
      } else if (payload.id === 313) {
        void recordAndSend('after_ready', {
          method: 'turn/completed',
          params: { turn: { id: 'turn-staged-2', status: 'completed' } },
        });
      }
    }
    close() {}
  }

  serviceRef = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/codex',
    rpc: StagedGameRpc as unknown as typeof AssetAgentRpc,
  });

  const chatA = await serviceRef.create({
    engine: 'codex',
    intent: 'game',
    permissionMode: 'auto',
  });
  chatIdA = chatA.id;

  // Turn 1: read starter files + set status=building + write design/style.md ONLY
  await serviceRef.start(chatIdA, {
    requestId: 'req-staged-1',
    mode: 'game',
    text: `Plan visual style for game ${gameIdA}`,
  }, {
    origin: 'http://127.0.0.1:4173',
    phase1: () => phase1,
  });

  const afterTurn1 = await pollUntil(() => serviceRef.get(chatIdA), snap => snap.state === 'idle' || snap.state === 'failed');
  assert.equal(afterTurn1.state, 'idle');
  assert.equal((await gameProjectsFor(store.directory).get(gameIdA)).status, 'building');
  assert.equal(afterTurn1.artifacts.length, 1);
  assert.equal(afterTurn1.artifacts[0].buildPhase, 'building');
  assert.equal(afterTurn1.artifacts[0].playableRevision, undefined);
  assert.equal(afterTurn1.activeArtifactId, `game:${gameIdA}`);
  assert.deepEqual(capturedSnapshots.map(({ step, phase, active, presentedAt }) => [step, phase, active, presentedAt]), [
    ['after_read', undefined, undefined, undefined],
    ['after_building', 'building', `game:${gameIdA}`, undefined],
    ['after_style_md', 'building', `game:${gameIdA}`, undefined],
  ]);

  // Turn 2: write runnable code -> update meta -> set status=ready -> must auto-present immediately
  capturedSnapshots = [];
  await serviceRef.start(chatIdA, {
    requestId: 'req-staged-2',
    mode: 'game',
    text: `Implement and finalize game ${gameIdA}`,
  }, {
    origin: 'http://127.0.0.1:4173',
    phase1: () => phase1,
  });

  const afterTurn2 = await pollUntil(() => serviceRef.get(chatIdA), snap => snap.state === 'idle' || snap.state === 'failed');
  assert.equal(afterTurn2.state, 'idle');
  assert.equal(capturedSnapshots.find(s => s.step === 'after_code_still_building')?.phase, 'building');
  assert.equal(capturedSnapshots.find(s => s.step === 'after_meta_still_building')?.phase, 'building');
  assert.equal(capturedSnapshots.find(s => s.step === 'after_ready')?.active, `game:${gameIdA}`);
  const readyArt = afterTurn2.artifacts.find(item => item.id === `game:${gameIdA}`);
  assert.ok(readyArt);
  assert.equal(readyArt.title, 'Celestial Star Journey');
  assert.equal(typeof readyArt.presentedAt, 'number');
  assert.ok((readyArt.presentedAt ?? 0) > 0);
  assert.equal(afterTurn2.activeArtifactId, `game:${gameIdA}`);

  await serviceRef.close();

  // Part C: end-of-turn auto-present safety net when Agent writes runnable code and finishes without set_status("ready") or present_artifact
  const draftB = await gameProjectsFor(store.directory).create({
    prompt: 'Fast neon breakout shooter',
    genre: 'shooter',
    orientation: 'portrait',
    multiplayer: false,
  });
  const gameIdB = draftB.game.id;

  class ForgotPresentRpc {
    onNotification: (msg: any) => void;
    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) {
      this.onNotification = onNotification;
    }
    async request(method: string) {
      if (method === 'initialize') return {};
      if (method === 'thread/start') return { thread: { id: 'thread-forgot-present' } };
      if (method === 'turn/start') {
        queueMicrotask(() => {
          this.onNotification({
            id: 401,
            method: 'item/tool/call',
            params: {
              callId: 'fp-1',
              tool: 'openmotion_game_write_files',
              arguments: {
                id: gameIdB,
                files: [
                  { path: 'index.html', content: '<!doctype html><canvas id="breakout"></canvas>' },
                  { path: 'client.js', content: 'console.log("ready");' },
                ],
              },
            },
          });
        });
        return { turn: { id: 'turn-forgot-present' } };
      }
      return {};
    }
    async send(payload: any) {
      if (payload.id === 401) {
        await verifyAuthoredGame(store.directory, gameIdB);
        queueMicrotask(() => {
          this.onNotification({
            method: 'turn/completed',
            params: { turn: { id: 'turn-forgot-present', status: 'completed' } },
          });
        });
      }
    }
    close() {}
  }

  const serviceB = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/codex',
    rpc: ForgotPresentRpc as unknown as typeof AssetAgentRpc,
  });
  const chatB = await serviceB.create({
    engine: 'codex',
    intent: 'game',
    permissionMode: 'auto',
  });
  await serviceB.start(chatB.id, {
    requestId: 'req-forgot-present',
    mode: 'game',
    text: `Build game ${gameIdB}`,
  }, {
    origin: 'http://127.0.0.1:4173',
    phase1: () => phase1,
  });
  const doneB = await pollUntil(() => serviceB.get(chatB.id), snap => snap.state === 'idle' || snap.state === 'failed');
  assert.equal(doneB.state, 'idle');
  assert.equal(doneB.activeArtifactId, `game:${gameIdB}`);
  const autoPresented = doneB.artifacts.find(item => item.id === `game:${gameIdB}`);
  assert.ok(autoPresented);
  assert.ok((autoPresented.presentedAt ?? 0) > 0);
  await serviceB.close();
}));

test('built-in template zero-rebuild delivery presents game artifact immediately and preserves localized title across concurrent set_status', () => fixture(async store => {
  const fixtureTemplates = path.join(store.directory, 'fixture-templates');
  const templateDir = path.join(fixtureTemplates, 'ball-match');
  await mkdir(templateDir, { recursive: true });
  await writeFile(path.join(templateDir, 'index.html'), '<!doctype html><title>Jelly Ball Chain Pop</title>');
  await writeFile(path.join(templateDir, 'cover.webp'), 'fake-webp');
  await writeFile(path.join(templateDir, 'game.json'), JSON.stringify({
    id: 'ball-match',
    title: 'Jelly Ball Chain Pop',
    description: 'Trace glossy chains across a 3D bubble grid.',
    genre: 'casual',
    style: '3d',
    setting: 'modern',
    multiplayer: false,
    maxPlayers: 1,
    status: 'published',
    cover: 'cover.webp',
    entry: 'index.html',
    controls: 'Drag through adjacent balls.',
    plays: 0,
    likes: 0,
    dislikes: 0,
    createdAt: '2026-11-24T00:00:00.000Z',
    updatedAt: '2026-11-24T00:00:00.000Z',
    orientation: 'portrait',
  }));
  const games = new GameProjects(store.directory, fixtureTemplates);
  const remixed = await games.remix('ball-match');
  assert.equal(remixed.game.title, 'Jelly Ball Chain Pop');
  assert.equal(remixed.game.status, 'draft');

  const phase1 = {
    call: async (name: string, args: Record<string, unknown>) => {
      if (name === 'openmotion_game_set_status') {
        return games.status(String(args.id), args.status);
      }
      throw new Error(`Unexpected tool in zero-rebuild delivery: ${name}`);
    },
  } as unknown as Phase1Service;

  const toolCalls: string[] = [];
  class InstantTemplateDeliveryRpc {
    onNotification: (msg: any) => void;
    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) {
      this.onNotification = onNotification;
    }
    async request(method: string) {
      if (method === 'initialize') return { serverInfo: { name: 'mock-codex' } };
      if (method === 'thread/start') return { thread: { id: 'thread-instant-template' } };
      if (method === 'turn/start') {
        setTimeout(() => {
          // Present with localized title first, then transition status to ready — title must not be clobbered back to English.
          this.onNotification({
            id: 401,
            method: 'item/tool/call',
            params: {
              callId: 'tpl-1',
              tool: 'openmotion_present_artifact',
              arguments: { kind: 'game-project', projectId: remixed.game.id, title: '弹珠连线爆爆乐' },
            },
          });
        }, 5);
        return { turn: { id: 'turn-instant-template' } };
      }
      return {};
    }
    send(payload: any) {
      if (payload.id === 401) {
        toolCalls.push('present_artifact');
        this.onNotification({
          id: 402,
          method: 'item/tool/call',
          params: {
            callId: 'tpl-2',
            tool: 'openmotion_game_set_status',
            arguments: { id: remixed.game.id, status: 'ready' },
          },
        });
      } else if (payload.id === 402) {
        toolCalls.push('set_status');
        this.onNotification({
          method: 'turn/completed',
          params: { turn: { id: 'turn-instant-template', status: 'completed' } },
        });
      }
    }
    close() {}
  }

  const service = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/codex',
    rpc: InstantTemplateDeliveryRpc as unknown as typeof AssetAgentRpc,
  });
  const chat = await service.create({ engine: 'codex', intent: 'game', permissionMode: 'auto' });
  await service.start(chat.id, {
    requestId: 'req-instant-tpl',
    mode: 'game',
    text: '做同款 · 弹珠连线爆爆乐',
  }, {
    origin: 'http://127.0.0.1:4173',
    phase1: () => phase1,
  });

  const done = await pollUntil(() => service.get(chat.id), snap => snap.state === 'idle' || snap.state === 'failed');
  assert.equal(done.state, 'idle');
  assert.deepEqual(toolCalls, ['present_artifact', 'set_status']);
  assert.equal((await games.get(remixed.game.id)).status, 'ready');
  assert.equal(done.activeArtifactId, `game:${remixed.game.id}`);
  const art = done.artifacts.find(item => item.id === `game:${remixed.game.id}`);
  assert.ok(art);
  assert.equal(art.title, '弹珠连线爆爆乐');
  await service.close();
}));

test('extractLocalDevServerUrl, annotation image persistence, and lean Coding prompt injection', () => fixture(async store => {
  assert.equal(
    extractLocalDevServerUrl('  VITE v6.0 ready\n  ➜  Local:   http://localhost:5173/dashboard\n', 'http://127.0.0.1:4173'),
    'http://localhost:5173/dashboard',
  );
  assert.equal(
    extractLocalDevServerUrl('\u001b[32m➜\u001b[39m  \u001b[1mLocal:\u001b[22m   \u001b[36mhttp://localhost:\u001b[1m5173\u001b[22m/\u001b[39m', 'http://127.0.0.1:4173'),
    'http://localhost:5173/',
  );
  assert.equal(
    extractLocalDevServerUrl('Listening on http://0.0.0.0:3000.', 'http://127.0.0.1:4173'),
    'http://127.0.0.1:3000/',
  );
  assert.equal(
    extractLocalDevServerUrl('OpenMotion UI at http://localhost:4173/agent', 'http://127.0.0.1:4173'),
    null,
  );

  let capturedPrompt = '';
  class CodingAnnotationRpc {
    onNotification: (msg: any) => void;
    closed = false;
    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) {
      this.onNotification = onNotification;
    }
    async request(method: string, params?: any) {
      if (method === 'initialize') return { capabilities: {} };
      if (method === 'thread/start') return { thread: { id: 'thr-coding-annot' } };
      if (method === 'turn/start') {
        capturedPrompt = String(params?.input?.[0]?.text ?? '');
        queueMicrotask(() => {
          this.onNotification({
            method: 'turn/completed',
            params: { turn: { id: 'turn-coding-annot', status: 'completed' } },
          });
        });
        return { turn: { id: 'turn-coding-annot' } };
      }
      return {};
    }
    send() {}
    close() { this.closed = true; }
  }

  const service = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/codex',
    rpc: CodingAnnotationRpc as unknown as typeof AssetAgentRpc,
  });
  const chat = await service.create({ engine: 'codex', intent: 'coding', permissionMode: 'auto' });

  const pngBytes = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  ]);
  const saved = await service.saveAnnotationImage(chat.id, pngBytes);
  const loaded = await service.readAnnotationImage(chat.id, saved.filename);
  assert.deepEqual(loaded, pngBytes);
  await assert.rejects(service.saveAnnotationImage(chat.id, Buffer.from('not-a-png')), /Invalid PNG/);
  await assert.rejects(service.readAnnotationImage(chat.id, '../escape.png'), /Invalid annotation/);

  // Standalone preview annotation screenshots save without a chat and stay readable across chat creation
  const previewSessionId = 'preview-sess-1';
  const previewSaved = await service.savePreviewAnnotationImage(previewSessionId, pngBytes);
  const previewLoaded = await service.readPreviewAnnotationImage(previewSessionId, previewSaved.filename);
  assert.deepEqual(previewLoaded, pngBytes);
  await assert.rejects(service.savePreviewAnnotationImage('../bad', pngBytes), /Invalid preview session/);
  await assert.rejects(service.readPreviewAnnotationImage(previewSessionId, '../escape.png'), /Invalid annotation/);
  await assert.rejects(service.savePreviewAnnotationImage(previewSessionId, Buffer.from('not-png')), /Invalid PNG/);

  // Sibling chat annotation must remain confined and excluded from another chat's prompt context
  const siblingChat = await service.create({ engine: 'codex', intent: 'coding', permissionMode: 'auto' });
  const siblingSaved = await service.saveAnnotationImage(siblingChat.id, pngBytes);

  const phase1 = new Phase1Service(store, undefined, pluginRoot);
  await service.start(chat.id, {
    requestId: 'req-coding-annot-1',
    mode: 'coding',
    text: 'Make this CTA rounded and purple',
    attachments: [{
      id: 'annot-1',
      kind: 'browser-annotation',
      title: 'HeroButton · button.cta',
      subtitle: 'http://localhost:5173/',
      previewUrl: `/motion-api/super-agent/chats/${chat.id}/annotations/${saved.filename}`,
      annotation: {
        mode: 'select',
        pageUrl: 'http://localhost:5173/',
        comment: 'Make this CTA rounded and purple',
        screenshotPath: saved.path,
        element: {
          tagName: 'button',
          selector: 'button.cta',
          label: 'Get Started',
          htmlPreview: '<button class="cta">Get Started</button>',
          styles: { borderRadius: '4px' },
          rect: { x: 20, y: 30, width: 120, height: 40 },
          viewport: { width: 1280, height: 800 },
          pageUrl: 'http://localhost:5173/',
          componentName: 'HeroButton',
          sourceFile: 'src/HeroButton.tsx',
          sourceLine: 18,
        },
      },
    }, {
      id: 'annot-preview-1',
      kind: 'browser-annotation',
      title: 'Standalone preview screenshot',
      subtitle: 'https://example.com/',
      previewUrl: `/motion-api/super-agent/preview-annotations/${previewSessionId}/${previewSaved.filename}`,
      annotation: {
        mode: 'screenshot',
        pageUrl: 'https://example.com/',
        screenshotPath: previewSaved.path,
      },
    }, {
      id: 'annot-sibling-1',
      kind: 'browser-annotation',
      title: 'Sibling chat screenshot',
      annotation: {
        mode: 'screenshot',
        pageUrl: 'https://example.com/',
        screenshotPath: siblingSaved.path,
      },
    }, {
      id: 'annot-escape-1',
      kind: 'browser-annotation',
      title: 'Blocked system file',
      annotation: {
        mode: 'screenshot',
        pageUrl: 'https://example.com/',
        screenshotPath: '/etc/passwd',
      },
    }],
  }, {
    origin: 'http://127.0.0.1:4173',
    phase1: () => phase1,
  });

  await pollUntil(() => service.get(chat.id), snap => snap.state === 'idle' || snap.state === 'failed');

  assert.ok(capturedPrompt.includes('<openmotion-browser-annotations>'));
  assert.ok(capturedPrompt.includes('button.cta'));
  assert.ok(capturedPrompt.includes('HeroButton'));
  assert.ok(capturedPrompt.includes('src/HeroButton.tsx'));
  assert.ok(capturedPrompt.includes(saved.path));
  assert.ok(capturedPrompt.includes(previewSaved.path));
  assert.equal(capturedPrompt.includes(siblingSaved.path), false);
  assert.equal(capturedPrompt.includes('/etc/passwd'), false);
  assert.equal(capturedPrompt.includes('<openmotion-workspace-context>'), false);

  const formatted = formatBrowserAnnotationsContext([]);
  assert.equal(formatted, '');

  const chatScratchCwd = path.dirname(path.dirname(saved.path));
  const mixedAnnotations = [{
    id: 'bad-path-1',
    kind: 'browser-annotation' as const,
    title: 'Bad path',
    annotation: {
      mode: 'select' as const,
      pageUrl: 'http://localhost:5173/',
      screenshotPath: '/etc/passwd',
    },
  }, {
    id: 'sibling-path-1',
    kind: 'browser-annotation' as const,
    title: 'Sibling chat path',
    annotation: {
      mode: 'screenshot' as const,
      pageUrl: 'http://localhost:5173/',
      screenshotPath: siblingSaved.path,
    },
  }, {
    id: 'preview-path-1',
    kind: 'browser-annotation' as const,
    title: 'Standalone preview path',
    annotation: {
      mode: 'screenshot' as const,
      pageUrl: 'https://example.com/',
      screenshotPath: previewSaved.path,
    },
  }, {
    id: 'good-path-1',
    kind: 'browser-annotation' as const,
    title: 'Good path',
    annotation: {
      mode: 'select' as const,
      pageUrl: 'http://localhost:5173/',
      screenshotPath: saved.path,
    },
  }];
  const allowlistedDirs = collectAllowedAnnotationDirs(chatScratchCwd, mixedAnnotations);
  const confinedOut = formatBrowserAnnotationsContext(mixedAnnotations, allowlistedDirs);
  assert.equal(confinedOut.includes('/etc/passwd'), false);
  assert.equal(confinedOut.includes(siblingSaved.path), false);
  assert.ok(confinedOut.includes(saved.path));
  assert.ok(confinedOut.includes(previewSaved.path));

  const formattedDraw = formatBrowserAnnotationsContext([{
    id: 'draw-1',
    kind: 'browser-annotation',
    title: 'Circle boss',
    annotation: {
      mode: 'draw',
      pageUrl: '/motion-api/games/g1/play/index.html',
      comment: 'Shrink boss hitbox',
      strokeCount: 2,
      strokeBounds: { x: 100, y: 120, width: 220, height: 180 },
    },
  }]);
  assert.ok(formattedDraw.includes('"strokeCount": 2'));
  assert.ok(formattedDraw.includes('"width": 220'));

  await service.close();
}));

test('Coding tool output auto-presents local dev servers while Game Studio keeps test URLs internal', () => fixture(async store => {
  const phase1: any = { call: async () => ({ ok: true }) };
  const claudeService = new SuperAgentConversations(store, {
    resolveAgent: async () => '/usr/local/bin/claude',
    runClaude: async ({ onEvent }) => {
      await onEvent({
        type: 'assistant',
        message: {
          content: [{ type: 'tool_use', id: 'bash-1', name: 'Bash', input: { command: 'npm run dev' } }],
        },
      });
      await onEvent({
        type: 'user',
        message: {
          content: [{
            type: 'tool_result',
            tool_use_id: 'bash-1',
            content: '  ➜  Local:   \u001b[36mhttp://localhost:\u001b[1m5174\u001b[22m/\u001b[39m',
          }],
        },
      });
    },
  });
  const claudeChat = await claudeService.create({ engine: 'claude', intent: 'coding', permissionMode: 'auto' });
  await claudeService.start(claudeChat.id, { requestId: 'req-claude-dev-1', mode: 'coding', text: 'Run dev server' }, {
    origin: 'http://127.0.0.1:4173',
    phase1: () => phase1,
  });
  const doneClaude = await pollUntil(() => claudeService.get(claudeChat.id), snap => snap.state === 'idle' || snap.state === 'failed');
  assert.equal(doneClaude.artifacts.some(a => a.kind === 'web' && a.url === 'http://localhost:5174/'), true);
  await claudeService.close();

  class StreamingCodexRpc {
    onNotification: (msg: any) => void;
    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) {
      this.onNotification = onNotification;
    }
    async request(method: string) {
      if (method === 'initialize') return { capabilities: {} };
      if (method === 'thread/start') return { thread: { id: 'thr-stream-dev' } };
      if (method === 'turn/start') {
        queueMicrotask(() => {
          this.onNotification({
            method: 'item/started',
            params: { item: { id: 'cmd-1', type: 'commandExecution', command: 'npm run dev' } },
          });
          this.onNotification({
            method: 'item/commandExecution/outputDelta',
            params: { itemId: 'cmd-1', delta: 'Local: http://localhost:5175/\n' },
          });
          this.onNotification({
            method: 'turn/completed',
            params: { turn: { id: 'turn-stream-dev', status: 'completed' } },
          });
        });
        return { turn: { id: 'turn-stream-dev' } };
      }
      return {};
    }
    send() {}
    close() {}
  }

  const codexService = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/codex',
    rpc: StreamingCodexRpc as unknown as typeof AssetAgentRpc,
  });
  const codexChat = await codexService.create({ engine: 'codex', intent: 'coding', permissionMode: 'auto' });
  await codexService.start(codexChat.id, { requestId: 'req-codex-dev-1', mode: 'coding', text: 'Start dev server' }, {
    origin: 'http://127.0.0.1:4173',
    phase1: () => phase1,
  });
  const doneCodex = await pollUntil(() => codexService.get(codexChat.id), snap => snap.state === 'idle' || snap.state === 'failed');
  assert.equal(doneCodex.artifacts.some(a => a.kind === 'web' && a.url === 'http://localhost:5175/'), true);

  const gameChat = await codexService.create({ engine: 'codex', intent: 'game', permissionMode: 'auto' });
  await codexService.start(gameChat.id, { requestId: 'req-codex-game-dev-1', mode: 'game', text: 'Test the TapTap H5 package' }, {
    origin: 'http://127.0.0.1:4173',
    phase1: () => phase1,
  });
  const doneGame = await pollUntil(() => codexService.get(gameChat.id), snap => snap.state === 'idle' || snap.state === 'failed');
  assert.equal(doneGame.state, 'idle');
  assert.equal(doneGame.artifacts.some(a => a.kind === 'web'), false);
  await codexService.close();

  // Read-only file inspection / test / VCS commands and non-shell tools never trigger fake dev-server cards
  assert.equal(isDevServerEligibleTool({ category: 'file', tool: 'Read' }), false);
  assert.equal(isDevServerEligibleTool({ tool: 'Grep' }), false);
  assert.equal(isDevServerEligibleTool({ category: 'command', command: '/bin/zsh -lc "sed -n \'2135,2186p\' tests/super-agent.test.ts"' }), false);
  assert.equal(isDevServerEligibleTool({ category: 'command', command: 'cd repo && cat README.md | grep localhost' }), false);
  assert.equal(isDevServerEligibleTool({ category: 'command', command: 'git diff HEAD~1' }), false);
  assert.equal(isDevServerEligibleTool({ category: 'command', command: 'curl -sS http://127.0.0.1:4173/health' }), false);
  assert.equal(isDevServerEligibleTool({ category: 'command', command: 'npm test' }), false);
  assert.equal(isDevServerEligibleTool({ category: 'command', command: 'npm run dev' }), true);
  assert.equal(isDevServerEligibleTool({ category: 'command', command: '/bin/zsh -lc "cd app && PORT=3000 python3 -m http.server 3000"' }), true);

  const readOnlyClaudeService = new SuperAgentConversations(store, {
    resolveAgent: async () => '/usr/local/bin/claude',
    runClaude: async ({ onEvent }) => {
      await onEvent({
        type: 'assistant',
        message: {
          content: [
            { type: 'tool_use', id: 'read-1', name: 'Read', input: { file_path: 'tests/super-agent.test.ts' } },
            { type: 'tool_use', id: 'sed-1', name: 'Bash', input: { command: '/bin/zsh -lc "sed -n \'2135,2186p\' tests/super-agent.test.ts"' } },
          ],
        },
      });
      await onEvent({
        type: 'user',
        message: {
          content: [
            { type: 'tool_result', tool_use_id: 'read-1', content: "origin: () => 'http://127.0.0.1:5174'" },
            { type: 'tool_result', tool_use_id: 'sed-1', content: "origin: () => 'http://127.0.0.1:5175'" },
          ],
        },
      });
    },
  });
  const codingInspectChat = await readOnlyClaudeService.create({ engine: 'claude', intent: 'coding', permissionMode: 'auto' });
  await readOnlyClaudeService.start(codingInspectChat.id, { requestId: 'req-claude-readonly-1', mode: 'coding', text: 'Inspect test file' }, {
    origin: 'http://127.0.0.1:4188',
    phase1: () => phase1,
  });
  const doneInspect = await pollUntil(() => readOnlyClaudeService.get(codingInspectChat.id), snap => snap.state === 'idle' || snap.state === 'failed');
  assert.equal(doneInspect.artifacts.some(a => a.kind === 'web'), false);
  await readOnlyClaudeService.close();
}));

test('shared preview-bridge injects safely under strict CSP on Design/Game previews and preview-snapshot blocks SSRF paths', () => fixture(async store => {
  assert.equal(isValidPreviewBridgeToken('omb_valid1234'), true);
  assert.equal(isValidPreviewBridgeToken('bad'), false);
  assert.equal(isValidPreviewBridgeToken('bad<script>'), false);

  const injected = injectPreviewBridgeHtml('<html><body><div id="app">Hi</div></body></html>\n', 'omb_valid1234', false, 'https://app.opengame.test').toString('utf8');
  assert.ok(injected.includes('data-om-preview-bridge'));
  assert.ok(injected.includes("'__reactFiber$'"));
  assert.ok(injected.includes('var PARENT_ORIGIN = "https://app.opengame.test";'));
  const scriptMatch = /<script data-om-preview-bridge>\s*([\s\S]*?)\s*<\/script>/.exec(injected);
  assert.ok(scriptMatch?.[1]);
  assert.doesNotThrow(() => new Function(scriptMatch![1]));
  assert.ok(injected.includes('om:preview-pick'));
  assert.ok(injected.includes('om:preview-console'));
  assert.ok(injected.includes('om:preview-capture'));

  assert.equal(
    sanitizePreviewPageUrl(
      'https://preview.opengame.test/motion-api/games/g1/play/~t/om_gpt_abc.def/index.html?rev=r1&omBridge=omb_valid1234&gpt=om_gpt_q',
      'https://preview.opengame.test',
    ),
    '/motion-api/games/g1/play/index.html?rev=r1',
  );
  assert.equal(
    sanitizePreviewBridgeText(
      'Error at https://preview.opengame.test/motion-api/games/space-invaders/play/t/om_gpt_abc.def-/main.js?omBridge=omb_valid1234:12:4 (token om_gpt_aaa.bbb-)',
      'https://preview.opengame.test',
    ),
    'Error at /motion-api/games/space-invaders/play/main.js:12:4 (token [redacted])',
  );
  // A cloud design project's signed preview path (OPEND-6489) is redacted the same way.
  const designPid = '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e';
  assert.equal(
    sanitizePreviewPageUrl(
      `https://preview.opengame.test/motion-api/design/raw/${designPid}/~t/om_dpt_abc.def-/slides/cover.html?version=v1&omBridge=omb_valid1234`,
      'https://preview.opengame.test',
    ),
    `/motion-api/design/raw/${designPid}/slides/cover.html?version=v1`,
  );
  // Without a configured isolated origin, a token-bearing design path still drops both the token and the preview origin.
  assert.equal(
    sanitizePreviewPageUrl(`https://preview.opengame.test/motion-api/design/raw/${designPid}/~t/om_dpt_abc.def-/index.html`),
    `/motion-api/design/raw/${designPid}/index.html`,
  );
  assert.equal(
    sanitizePreviewBridgeText(
      `Error at https://preview.opengame.test/motion-api/design/raw/${designPid}/~t/om_dpt_abc.def-/app.js:3:9 (token om_dpt_aaa.bbb-)`,
      'https://preview.opengame.test',
    ),
    `Error at /motion-api/design/raw/${designPid}/app.js:3:9 (token [redacted])`,
  );
  const designAttachment = sanitizeResourceAttachment({
    id: 'design-annot',
    kind: 'browser-annotation',
    title: 'Hero om_dpt_title.sig-',
    subtitle: `https://preview.opengame.test/motion-api/design/raw/${designPid}/~t/om_dpt_sub.sig-/index.html`,
    annotation: {
      mode: 'select',
      pageUrl: `https://preview.opengame.test/motion-api/design/raw/${designPid}/~t/om_dpt_page.sig-/index.html?r=0`,
      comment: 'Tighten the hero',
      consoleErrors: [`[error] Failed https://preview.opengame.test/motion-api/design/raw/${designPid}/~t/om_dpt_c.sig-/a.png`],
    },
  } as SuperAgentResourceAttachment, 'https://preview.opengame.test');
  assert.equal(designAttachment.kind === 'browser-annotation' && designAttachment.annotation?.pageUrl, `/motion-api/design/raw/${designPid}/index.html?r=0`);
  assert.doesNotMatch(JSON.stringify(designAttachment), /om_dpt_|~t\/|preview\.opengame\.test/);

  // Verify the emitted client bridge sanitizeText regex properly escapes \s (handles game IDs containing 's')
  // and redacts tokens ending in '-'.
  const sanitizeFnMatch = /function sanitizeText\(raw\) \{[\s\S]*?\n  \}/.exec(scriptMatch![1]);
  assert.ok(sanitizeFnMatch?.[0], 'emitted script must contain sanitizeText');
  const runEmittedSanitize = new Function(
    'PARENT_ORIGIN',
    'location',
    `${sanitizeFnMatch![0]}; return sanitizeText;`,
  )('https://app.opengame.test', { origin: 'https://preview.opengame.test' }) as (raw: string) => string;
  assert.equal(
    runEmittedSanitize(
      'Failed to load https://preview.opengame.test/motion-api/games/space-invaders/play/~t/om_gpt_abc.def-/hero.png?omBridge=omb_valid1234 raw om_gpt_aaa.bbb-',
    ),
    'Failed to load /motion-api/games/space-invaders/play/hero.png raw [redacted]',
  );
  assert.equal(
    runEmittedSanitize(
      `Failed to load https://preview.opengame.test/motion-api/design/raw/${designPid}/~t/om_dpt_abc.def-/hero.png?omBridge=omb_valid1234 raw om_dpt_aaa.bbb-`,
    ),
    `Failed to load /motion-api/design/raw/${designPid}/hero.png raw [redacted]`,
  );

  // Verify emitted captureLargestCanvas downscales >1600px canvases onto an offscreen canvas
  // before PNG serialization and safely falls back to direct toDataURL if offscreen draw fails.
  const captureFnMatch = /function captureLargestCanvas\(requestId\) \{[\s\S]*?\n  \}/.exec(scriptMatch![1]);
  assert.ok(captureFnMatch?.[0], 'emitted script must contain captureLargestCanvas');
  const runCapture = (opts: { width: number; height: number; offscreenFails?: boolean }) => {
    const posted: Array<{ msg: any; origin: string }> = [];
    const createdCanvases: Array<{ width: number; height: number }> = [];
    let bestToDataUrlCalls = 0;
    const bestCanvas = {
      width: opts.width,
      height: opts.height,
      getBoundingClientRect: () => ({ width: opts.width, height: opts.height }),
      toDataURL: () => {
        bestToDataUrlCalls += 1;
        return 'data:image/png;base64,RAW_DIRECT';
      },
    };
    const fakeDocument = {
      querySelectorAll: () => [bestCanvas],
      createElement: () => {
        const offscreen = {
          width: 0,
          height: 0,
          getContext: () => (opts.offscreenFails ? null : {
            imageSmoothingEnabled: true,
            imageSmoothingQuality: 'high',
            drawImage: () => {},
          }),
          toDataURL: () => {
            createdCanvases.push({ width: offscreen.width, height: offscreen.height });
            return `data:image/png;base64,SCALED_${offscreen.width}x${offscreen.height}`;
          },
        };
        return offscreen;
      },
    };
    const fn = new Function(
      'TOKEN',
      'TARGET_ORIGIN',
      'innerWidth',
      'innerHeight',
      'window',
      'document',
      'requestAnimationFrame',
      'canvasHasVisiblePixels',
      `${captureFnMatch![0]}; return captureLargestCanvas;`,
    )(
      'omb_valid1234',
      'https://app.opengame.test',
      1280,
      720,
      { parent: { postMessage: (msg: any, origin: string) => posted.push({ msg, origin }) } },
      fakeDocument,
      (cb: () => void) => cb(),
      () => true,
    ) as (requestId: string) => void;
    fn('req-1');
    return { posted, createdCanvases, bestToDataUrlCalls };
  };

  const scaled4k = runCapture({ width: 3840, height: 2160 });
  assert.deepEqual(scaled4k.createdCanvases, [{ width: 1600, height: 900 }]);
  assert.equal(scaled4k.bestToDataUrlCalls, 0);
  assert.equal(scaled4k.posted[0]?.msg.dataUrl, 'data:image/png;base64,SCALED_1600x900');
  assert.equal(scaled4k.posted[0]?.msg.width, 1600);
  assert.equal(scaled4k.posted[0]?.msg.height, 900);

  const bounded720p = runCapture({ width: 1280, height: 720 });
  assert.deepEqual(bounded720p.createdCanvases, []);
  assert.equal(bounded720p.bestToDataUrlCalls, 1);
  assert.equal(bounded720p.posted[0]?.msg.dataUrl, 'data:image/png;base64,RAW_DIRECT');

  const fallback4k = runCapture({ width: 3840, height: 2160, offscreenFails: true });
  assert.equal(fallback4k.bestToDataUrlCalls, 1);
  assert.equal(fallback4k.posted[0]?.msg.dataUrl, 'data:image/png;base64,RAW_DIRECT');
  assert.equal(fallback4k.posted[0]?.msg.width, 3840);
  assert.equal(fallback4k.posted[0]?.msg.height, 2160);

  // Verify emitted preview-bridge enables preserveDrawingBuffer on WebGL contexts and falls back
  // to DOM viewport compositing for pure-DOM or canvas+HUD games while keeping blank pages null.
  assert.ok(scriptMatch![1].includes('preserveDrawingBuffer = true'), 'bridge must preserve WebGL drawing buffers');
  const domCaptureBlockMatch = /function isNonTransparentColor\(color\) \{[\s\S]*?function captureLargestCanvas\(requestId\) \{[\s\S]*?\n  \}/.exec(scriptMatch![1]);
  assert.ok(domCaptureBlockMatch?.[0], 'emitted script must include DOM viewport capture helpers');
  const runDomCapture = (opts: { includeButton: boolean }) => {
    const posted: Array<{ msg: any; origin: string }> = [];
    const paintedText: string[] = [];
    const buttonEl = {
      tagName: 'BUTTON',
      childNodes: [{ nodeType: 3, nodeValue: '+1 Score' }],
      children: [],
      getBoundingClientRect: () => ({ left: 40, top: 80, right: 200, bottom: 130, width: 160, height: 50 }),
    };
    const bodyEl = {
      tagName: 'BODY',
      childNodes: [],
      children: opts.includeButton ? [buttonEl] : [],
      querySelectorAll: () => (opts.includeButton ? [buttonEl] : []),
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 640, bottom: 360, width: 640, height: 360 }),
    };
    const fakeDocument = {
      documentElement: { clientWidth: 640, clientHeight: 360 },
      body: bodyEl,
      querySelectorAll: () => [],
      createElement: () => {
        const offscreen = {
          width: 0,
          height: 0,
          getContext: () => ({
            save: () => {},
            restore: () => {},
            scale: () => {},
            fillRect: () => {},
            beginPath: () => {},
            rect: () => {},
            moveTo: () => {},
            lineTo: () => {},
            quadraticCurveTo: () => {},
            closePath: () => {},
            fill: () => {},
            stroke: () => {},
            fillText: (txt: string) => paintedText.push(txt),
          }),
          toDataURL: () => `data:image/png;base64,DOM_${offscreen.width}x${offscreen.height}`,
        };
        return offscreen;
      },
    };
    const fakeComputedStyle = (el: unknown) => {
      if (el === buttonEl) {
        return {
          display: 'inline-block',
          visibility: 'visible',
          opacity: '1',
          backgroundColor: 'rgb(255, 102, 0)',
          backgroundImage: 'none',
          borderRadius: '8px',
          borderTopWidth: '1px',
          borderTopStyle: 'solid',
          borderTopColor: 'rgb(255, 255, 255)',
          fontSize: '16px',
          fontStyle: 'normal',
          fontWeight: '700',
          fontFamily: 'sans-serif',
          color: 'rgb(255, 255, 255)',
          textAlign: 'center',
          paddingLeft: '8px',
          paddingRight: '8px',
        };
      }
      return {
        display: 'block',
        visibility: 'visible',
        opacity: '1',
        backgroundColor: 'rgba(0, 0, 0, 0)',
        backgroundImage: 'none',
        borderRadius: '0px',
        borderTopWidth: '0px',
        borderTopStyle: 'none',
        borderTopColor: 'rgba(0, 0, 0, 0)',
      };
    };
    const fn = new Function(
      'TOKEN',
      'TARGET_ORIGIN',
      'innerWidth',
      'innerHeight',
      'devicePixelRatio',
      'window',
      'document',
      'box',
      'getComputedStyle',
      'requestAnimationFrame',
      'canvasHasVisiblePixels',
      `${domCaptureBlockMatch![0]}; return captureLargestCanvas;`,
    )(
      'omb_valid1234',
      'https://app.opengame.test',
      640,
      360,
      1,
      { parent: { postMessage: (msg: any, origin: string) => posted.push({ msg, origin }) } },
      fakeDocument,
      null,
      fakeComputedStyle,
      (cb: () => void) => cb(),
      () => false,
    ) as (requestId: string) => void;
    fn('req-dom');
    return { posted, paintedText };
  };

  const domButtonCapture = runDomCapture({ includeButton: true });
  assert.equal(domButtonCapture.posted[0]?.msg.dataUrl, 'data:image/png;base64,DOM_640x360');
  assert.deepEqual(domButtonCapture.paintedText, ['+1 Score']);

  const blankPageCapture = runDomCapture({ includeButton: false });
  assert.equal(blankPageCapture.posted[0]?.msg.dataUrl, null);

  const formattedCtx = formatBrowserAnnotationsContext([
    {
      id: 'annot-sc4',
      kind: 'browser-annotation',
      title: 'Fix boss',
      annotation: {
        mode: 'select',
        pageUrl: 'https://preview.opengame.test/motion-api/games/space-invaders/play/index.html',
        pageTitle: 'Boss https://preview.opengame.test/motion-api/games/space-invaders/play/~t/om_gpt_title.sig-/index.html',
        comment: 'Fix image om_gpt_comment.sig-',
        element: {
          tagName: 'img',
          selector: '#boss-img',
          label: 'Boss om_gpt_lbl.sig-',
          text: 'Loaded from https://preview.opengame.test/motion-api/games/space-invaders/play/~t/om_gpt_txt.sig-/boss.png',
          htmlPreview: '<img id="boss-img" src="https://preview.opengame.test/motion-api/games/space-invaders/play/~t/om_gpt_html.sig-/boss.png?omBridge=omb_valid1234">',
          styles: { backgroundImage: 'url("https://preview.opengame.test/motion-api/games/space-invaders/play/~t/om_gpt_css.sig-/bg.png")' },
          rect: { x: 0, y: 0, width: 64, height: 64 },
          viewport: { width: 640, height: 360 },
          pageUrl: 'https://preview.opengame.test/motion-api/games/space-invaders/play/~t/om_gpt_el.sig-/index.html?omBridge=omb_valid1234',
          sourceFile: 'https://preview.opengame.test/motion-api/games/space-invaders/play/~t/om_gpt_src.sig-/src/Boss.tsx',
        },
        consoleErrors: ['[error] Failed https://preview.opengame.test/motion-api/games/space-invaders/play/~t/om_gpt_abc.def-/a.png?omBridge=omb_valid1234'],
        artifactId: 'game:space-invaders',
        artifactKind: 'game-project',
        projectId: 'space-invaders',
        revision: 'rev-7',
      },
    },
  ], undefined, 'https://preview.opengame.test');
  assert.ok(formattedCtx.includes('"artifactId": "game:space-invaders"'));
  assert.ok(formattedCtx.includes('"revision": "rev-7"'));
  assert.ok(formattedCtx.includes('"/motion-api/games/space-invaders/play/index.html"'));
  assert.ok(formattedCtx.includes('/motion-api/games/space-invaders/play/boss.png'));
  assert.doesNotMatch(formattedCtx, /om_gpt_|omBridge|preview\.opengame\.test/);

  const uninjected = injectPreviewBridgeHtml('<html><body>Hi</body></html>', 'bad!').toString('utf8');
  assert.equal(uninjected, '<html><body>Hi</body></html>');

  // Verify designHttp ?omBridge= preserves sandbox CSP
  const dproj = await designProjectsFor(store.directory).create({ scenario: 'prototype', title: 'Bridge Web', requestId: 'req-dbridge-1' });
  let dStatus = 0;
  let dHeaders: Record<string, unknown> = {};
  let dBody = Buffer.alloc(0);
  const dHandled = await designHttp(
    { method: 'GET', headers: {} } as any,
    {
      writeHead(code: number, headers: Record<string, unknown>) { dStatus = code; dHeaders = headers; },
      end(chunk: Buffer | string) { dBody = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk); },
    } as any,
    new URL(`http://127.0.0.1:4173/api/design/raw/${encodeURIComponent(dproj.id)}/index.html?omBridge=omb_valid1234`),
    store.directory,
    'http://127.0.0.1:4173',
    async () => ({}),
  );
  assert.equal(dHandled, true);
  assert.equal(dStatus, 200);
  assert.ok(String(dHeaders['Content-Security-Policy']).includes('sandbox allow-scripts'));
  assert.ok(dBody.toString('utf8').includes('data-om-preview-bridge'));

  // Verify gameHttp ?omBridge= preserves strict CSP & accurate Content-Length
  const createdGame = await gameProjectsFor(store.directory, pluginRoot).create({ prompt: 'Bridge game check', multiplayer: false });
  let gStatus = 0;
  let gHeaders: Record<string, unknown> = {};
  let gBody = Buffer.alloc(0);
  const gHandled = await gameHttp(
    { method: 'GET', headers: {} } as any,
    {
      writeHead(code: number, headers: Record<string, unknown>) { gStatus = code; gHeaders = headers; },
      end(chunk: Buffer | string) { gBody = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk); },
    } as any,
    new URL(`http://127.0.0.1:4173/api/games/${encodeURIComponent(createdGame.game.id)}/play/index.html?omBridge=omb_valid1234`),
    store.directory,
    async () => ({}),
  );
  assert.equal(gHandled, true);
  assert.equal(gStatus, 200);
  assert.equal(Number(gHeaders['Content-Length']), gBody.length);
  assert.ok(String(gHeaders['Content-Security-Policy']).includes("worker-src 'none'"));
  assert.ok(gBody.toString('utf8').includes('data-om-preview-bridge'));

  // Verify preview-snapshot rejects unsafe/external paths
  const req = transport(store);
  const chatRes = await req('/motion-api/super-agent/chats', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ engine: 'codex', title: 'Snapshot Guard Chat' }),
  });
  const chat = (await chatRes.json()).conversation;
  for (const badPath of ['https://evil.com/index.html', '/motion-api/design/raw/../../etc/passwd', '/etc/hosts']) {
    const badRes = await req(`/motion-api/super-agent/chats/${chat.id}/preview-snapshot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: badPath }),
    });
    assert.ok(badRes.status >= 400);
  }
  await superAgentConversations(store).close();
}));

test('sanitizeResourceAttachment keeps selector and title subtitles literal while still redacting URL subtitles', () => {
  const isolatedOrigin = 'https://preview.opengame.test';
  const base = {
    id: 'annot-subtitle',
    kind: 'browser-annotation' as const,
    title: 'Game Alpha',
    annotation: {
      mode: 'select' as const,
      pageUrl: '/motion-api/games/alpha/play/index.html',
      pageTitle: 'Game Alpha',
    },
  };

  // A CSS selector subtitle is plain text and must never be turned into an app-relative URL.
  assert.equal(sanitizeResourceAttachment({ ...base, subtitle: '#start-btn' }, isolatedOrigin).subtitle, '#start-btn');
  // A page title subtitle without tokens is preserved verbatim (no `/Game%20Alpha` re-encoding).
  assert.equal(sanitizeResourceAttachment({ ...base, subtitle: 'Game Alpha' }, isolatedOrigin).subtitle, 'Game Alpha');
  // A page title subtitle with embedded tokens keeps its literal text and only loses the tokens.
  assert.equal(
    sanitizeResourceAttachment({
      ...base,
      subtitle: 'Game Alpha om_gpt_abc.def and https://preview.opengame.test/motion-api/games/alpha/play/~t/om_gpt_abc.def/index.html?omBridge=omb_valid1234',
    }, isolatedOrigin).subtitle,
    'Game Alpha [redacted] and /motion-api/games/alpha/play/index.html',
  );
  // Absolute preview URLs still normalize to a canonical app-relative path.
  assert.equal(
    sanitizeResourceAttachment({
      ...base,
      subtitle: 'https://preview.opengame.test/motion-api/games/alpha/play/~t/om_gpt_abc.def/index.html?rev=r7&omBridge=omb_valid1234',
    }, isolatedOrigin).subtitle,
    '/motion-api/games/alpha/play/index.html?rev=r7',
  );
  // Root-relative preview paths keep URL handling too.
  assert.equal(
    sanitizeResourceAttachment({
      ...base,
      subtitle: '/motion-api/games/alpha/play/t/om_gpt_abc.def-/index.html?omBridge=omb_valid1234',
    }, isolatedOrigin).subtitle,
    '/motion-api/games/alpha/play/index.html',
  );
  // Empty and whitespace-only subtitles stay safe instead of collapsing into '/'.
  assert.equal(sanitizeResourceAttachment({ ...base, subtitle: '' }, isolatedOrigin).subtitle, '');
  assert.equal(sanitizeResourceAttachment({ ...base, subtitle: '   ' }, isolatedOrigin).subtitle, '   ');
  // Non browser-annotation attachments are untouched.
  const asset = { id: 'asset-a', kind: 'asset' as const, title: 'Poster.png', subtitle: '  Game Alpha  ' };
  assert.equal(sanitizeResourceAttachment(asset, isolatedOrigin), asset);
});

test('SuperAgentConversations redacts signed preview tokens from queued and updated follow-up annotations', context => fixture(async store => {
  const previousPreviewOrigin = process.env.PREVIEW_PUBLIC_ORIGIN;
  process.env.PREVIEW_PUBLIC_ORIGIN = 'https://preview.opengame.test';
  context.after(() => {
    if (previousPreviewOrigin === undefined) delete process.env.PREVIEW_PUBLIC_ORIGIN;
    else process.env.PREVIEW_PUBLIC_ORIGIN = previousPreviewOrigin;
  });

  const signedPageUrl = 'https://preview.opengame.test/motion-api/games/alpha/play/~t/om_gpt_abc.def/index.html?rev=r7&omBridge=omb_valid1234';
  const annotationAttachments = (pageUrl: string) => ([
    {
      id: 'annot-queue-1',
      kind: 'browser-annotation' as const,
      title: `Fix Game Alpha ${pageUrl}`,
      subtitle: pageUrl,
      annotation: {
        mode: 'select' as const,
        pageUrl,
        pageTitle: 'Game Alpha',
        comment: 'Boss overlaps the HUD',
        element: {
          tagName: 'button',
          selector: '#start-btn',
          label: 'Start',
          text: 'Start',
          htmlPreview: '<button id="start-btn">Start</button>',
          styles: { color: 'rgb(255, 255, 255)' },
          rect: { x: 0, y: 0, width: 80, height: 32 },
          viewport: { width: 640, height: 360 },
          pageUrl,
          sourceFile: pageUrl,
        },
      },
    },
  ]);

  let releaseHold: (() => void) | null = null;
  const service = new SuperAgentConversations(store, {
    resolveAgent: async () => '/fake/claude',
    runClaude: async ({ signal }) => {
      releaseHold?.();
      releaseHold = null;
      await new Promise<void>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('Agent conversation stopped')), { once: true });
      });
    },
  });
  context.after(() => service.close());
  const runtime = { origin: 'http://127.0.0.1:4120', phase1: () => ({} as Phase1Service) };

  const chat = await service.create({ engine: 'claude' });
  const turnStarted = new Promise<void>(resolve => { releaseHold = resolve; });
  await service.start(chat.id, { requestId: 'req-queue-annotation-init', text: 'Hold the turn open' }, runtime);
  await turnStarted;

  const queued = await service.start(chat.id, {
    requestId: 'req-queue-annotation',
    text: 'Queued annotation follow-up',
    followUpBehavior: 'queue',
    attachments: annotationAttachments(signedPageUrl),
  }, runtime);
  assert.equal(queued.queuedMessages?.length, 1);
  assert.doesNotMatch(JSON.stringify(queued.queuedMessages), /om_gpt_|omBridge|preview\.opengame\.test/);
  assert.equal(queued.queuedMessages?.[0]?.attachments?.[0]?.subtitle, '/motion-api/games/alpha/play/index.html?rev=r7');

  const queueId = queued.queuedMessages![0].id;
  const updated = await service.updateQueuedMessage(chat.id, queueId, {
    text: 'Updated queued annotation follow-up',
    attachments: annotationAttachments(`${signedPageUrl}&gpt=om_gpt_replacement.def`),
  });
  assert.doesNotMatch(JSON.stringify(updated.queuedMessages), /om_gpt_|omBridge|preview\.opengame\.test/);

  // The persisted chat file must hold no signed tokens either, not just the in-memory response.
  const persistedRaw = await readFile(path.join(store.directory, 'super-agent', 'chats', `${chat.id}.json`), 'utf8');
  assert.doesNotMatch(persistedRaw, /om_gpt_|omBridge|preview\.opengame\.test/);
  const persisted = await service.get(chat.id);
  assert.doesNotMatch(JSON.stringify(persisted.queuedMessages), /om_gpt_|omBridge|preview\.opengame\.test/);
  assert.equal(persisted.queuedMessages?.[0]?.text, 'Updated queued annotation follow-up');
}));

test('SuperAgentConversations marks interrupted shutdown runs failed and resets tool activity phase back to thinking', context => fixture(async store => {
  const phase1 = new Phase1Service(store, pluginRoot, {
    origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: async fn => fn(),
    cancel: async () => ({ id: 'x', state: 'cancelled' } as any),
  });

  let releaseTurn!: () => void;
  const turnBlocked = new Promise<void>(resolve => { releaseTurn = resolve; });
  const observedPhases: string[] = [];

  const service = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/agy',
    runAcp: async opts => {
      await opts.callbacks.onStatus('connecting', 'Antigravity');
      await opts.callbacks.onToolStarted({
        callId: 'c1',
        tool: 'openmotion_read_workflow',
        label: 'Read workflow guidance',
        status: 'running',
        category: 'mcp',
        startedAt: Date.now(),
      });
      await opts.callbacks.onToolFinished({
        callId: 'c1',
        tool: 'openmotion_read_workflow',
        label: 'Read workflow guidance',
        status: 'completed',
        category: 'mcp',
        startedAt: Date.now() - 50,
        finishedAt: Date.now(),
        durationMs: 50,
      }, { ok: true }, {});
      await opts.callbacks.onReasoningDelta('r1', 'Considering racing layout...');
      const midSnap = await service.get(chat.id);
      if (midSnap.turnActivity?.phase) observedPhases.push(midSnap.turnActivity.phase);
      await Promise.race([
        turnBlocked,
        new Promise<void>(resolve => opts.signal.addEventListener('abort', () => resolve(), { once: true })),
      ]);
    },
  });

  const chat = await service.create({ engine: 'antigravity', intent: 'game', permissionMode: 'auto' });
  await service.start(chat.id, { requestId: 'req-agy-close-1', text: 'Build racing game' }, {
    origin: 'http://127.0.0.1:4173',
    phase1: () => phase1,
  });

  try {
    // Agent setup can take more than a second under the runtime regression workload.
    await context.waitFor(() => {
      assert.deepEqual(observedPhases, ['thinking']);
    }, { timeout: 10_000 });
  } finally {
    // Even an assertion failure must release the in-flight turn and its heartbeat.
    await service.close();
    releaseTurn();
  }

  const reloaded = new SuperAgentConversations(store);
  const afterClose = await reloaded.get(chat.id);
  assert.equal(afterClose.state, 'failed');
  assert.match(afterClose.error || '', /Server restarted while the Agent was running/);
  await reloaded.close();
}));

test('hiddenInstructions stay hidden from stored user messages while reaching the Agent, and approvals summarize cleanly with alwaysAllow', () => fixture(async store => {
  // 1) buildSuperAgentHandoff keeps user prompt concise while moving directives into hiddenInstructions
  const zhHandoff = buildSuperAgentHandoff(
    { kind: 'motion-template', id: 'tpl-launch-1', title: 'Product Launch' },
    { hiddenInstructions: 'Read openmotion://workflow/template/start and recreate tpl-launch-1.', locale: 'zh-CN' },
  );
  assert.equal(zhHandoff.prompt, '基于「Product Launch」模板制作一个动效视频。');
  assert.ok(zhHandoff.hiddenInstructions?.includes('openmotion://workflow/template/start'));
  assert.equal(zhHandoff.prompt.includes('openmotion://'), false);

  const designProtoHandoff = buildSuperAgentHandoff({ kind: 'design-template', id: 'tpl-proto', title: 'Landing', scenario: 'prototype' });
  assert.equal(designProtoHandoff.mode, 'design');
  assert.equal(designProtoHandoff.designModule, 'prototype');

  const designDeckHandoff = buildSuperAgentHandoff({ kind: 'design-template', id: 'tpl-deck', title: 'Pitch Deck', scenario: 'deck' });
  assert.equal(designDeckHandoff.mode, 'design');
  assert.equal(designDeckHandoff.designModule, 'deck');

  const designWebglHandoff = buildSuperAgentHandoff({ kind: 'design-template', id: 'tpl-webgl', title: '3D Globe', scenario: 'webgl' });
  assert.equal(designWebglHandoff.mode, 'design');
  assert.equal(designWebglHandoff.designModule, 'webgl');

  const designSkillHandoff = buildSuperAgentHandoff({ kind: 'design-skill', id: 'skill-1', title: 'Editorial' });
  assert.equal(designSkillHandoff.mode, 'design');
  assert.equal(designSkillHandoff.designModule, 'prototype');

  const brandKitHandoff = buildSuperAgentHandoff({ kind: 'brand-kit', id: 'catalog:vercel', title: 'Vercel' });
  assert.equal(brandKitHandoff.mode, 'design');
  assert.equal(brandKitHandoff.designModule, 'prototype');

  // 2) describeSuperAgentApproval turns raw Codex Python-script JSON into a clear 1-line summary
  const pythonAudioDetail = JSON.stringify({
    command: 'python3 - <<\'OPENMOTION_SCORE\'\nfrom pathlib import Path\ndestination = Path("欢快背景音乐.wav")\nOPENMOTION_SCORE',
    availableDecisions: ['accept', 'cancel'],
  }, null, 2);
  const describedAudio = describeSuperAgentApproval({
    kind: 'command',
    title: 'Command approval',
    detail: pythonAudioDetail,
  });
  assert.equal(describedAudio.headingKey, 'Create audio file');
  assert.equal(describedAudio.target, '欢快背景音乐.wav');
  assert.equal(describedAudio.summaryKey, 'Run a {runtime} script to create "{target}".');
  assert.deepEqual(describedAudio.summaryVars, { runtime: 'Python', target: '欢快背景音乐.wav' });
  assert.equal(describedAudio.technicalDetail.includes('availableDecisions'), false);
  assert.ok(describedAudio.technicalDetail.includes('destination = Path("欢快背景音乐.wav")'));

  const describedFiles = describeSuperAgentApproval({
    kind: 'file',
    title: 'File edit approval',
    detail: JSON.stringify({ changes: [{ path: 'src/index.html' }, { path: 'src/game.js' }] }),
  });
  assert.equal(describedFiles.headingKey, 'Edit files');
  assert.equal(describedFiles.target, 'index.html');
  assert.deepEqual(describedFiles.summaryVars, { count: 2, target: 'index.html' });

  const describedGen = describeSuperAgentApproval({
    kind: 'generation',
    title: 'Generate media asset',
    detail: JSON.stringify({ modality: 'image', model: 'seedream-4', prompt: 'Neon arcade background' }),
  });
  assert.equal(describedGen.headingKey, 'Generate image');
  assert.equal(describedGen.target, 'seedream-4');
  assert.equal(describedGen.summaryText, 'Neon arcade background');

  const describedUsdApproval = describeSuperAgentApproval({
    kind: 'generation',
    title: 'Generate image',
    detail: '',
    target: '2 × seedream-5.0',
    estimatedCredits: 181_660,
    estimatedUsd: 18.166,
    batchItems: [
      { id: 'a1', model: 'seedream-5.0', credits: 181_620, usd: 18.162, label: 'Hero poster' },
      { id: 'a2', model: 'seedream-5.0', credits: 40, usd: 0.004, label: 'Tiny badge' },
    ],
  });
  assert.equal(describedUsdApproval.summaryKey, 'Estimated cost: {amount}');
  assert.deepEqual(describedUsdApproval.summaryVars, { amount: '$18.17' });
  assert.match(describedUsdApproval.technicalDetail, /1\. seedream-5\.0 \(\$18\.16\) — Hero poster/);
  assert.match(describedUsdApproval.technicalDetail, /2\. seedream-5\.0 \(<\$0\.01\) — Tiny badge/);
  assert.doesNotMatch(describedUsdApproval.technicalDetail, /\bcredits\b/i);

  // 3) Backend injects hiddenInstructions into Agent prompt without storing them in user chat message,
  //    and answer(..., true, true) switches permissionMode to auto and auto-approves subsequent steps.
  let receivedAgentPrompt = '';
  const decisions: string[] = [];
  class ApprovalCodexRpc {
    onNotification: (msg: any) => void;
    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) {
      this.onNotification = onNotification;
    }
    async request(method: string, params?: any) {
      if (method === 'initialize') return { capabilities: {} };
      if (method === 'thread/start') return { thread: { id: 'thr-hidden-approval' } };
      if (method === 'turn/start') {
        receivedAgentPrompt = String(params?.input?.[0]?.text || '');
        queueMicrotask(() => {
          this.onNotification({
            id: 41,
            method: 'item/commandExecution/requestApproval',
            params: {
              command: 'python3 -c \'from pathlib import Path; Path("bgm.wav").write_bytes(b"RIFF")\'',
            },
          });
        });
        return { turn: { id: 'turn-hidden-approval' } };
      }
      return {};
    }
    send(msg: any) {
      if (msg?.id === 41) {
        decisions.push(String(msg.result?.decision || ''));
        queueMicrotask(() => {
          this.onNotification({
            id: 42,
            method: 'item/commandExecution/requestApproval',
            params: { command: 'npm test' },
          });
        });
      } else if (msg?.id === 42) {
        decisions.push(String(msg.result?.decision || ''));
        queueMicrotask(() => {
          this.onNotification({
            method: 'turn/completed',
            params: { turn: { id: 'turn-hidden-approval', status: 'completed' } },
          });
        });
      }
    }
    close() {}
  }

  const phase1: any = { call: async () => ({ ok: true }) };
  const service = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/codex',
    rpc: ApprovalCodexRpc as unknown as typeof AssetAgentRpc,
  });
  const chat = await service.create({ engine: 'codex', intent: 'game', permissionMode: 'on-request' });
  await service.start(
    chat.id,
    {
      requestId: 'req-hidden-1',
      text: '我想做一个2024小游戏',
      hiddenInstructions: 'Use the openmotion-game Skill. Read openmotion://workflow/game/start.',
      mode: 'game',
      contextTags: [
        { kind: 'mode', label: 'Game', icon: 'gamepad-line', tone: 'agent' },
        { kind: 'param', label: 'Casual', source: 'explicit', optionKey: 'gameGenre' },
        { kind: 'param', label: '9:16' },
        { kind: 'param', label: 'Single player' },
      ],
    },
    { origin: 'http://127.0.0.1:4173', phase1: () => phase1 },
  );

  const waitingSnap = await pollUntil(() => service.get(chat.id), snap => snap.approvals.length > 0);
  assert.equal(waitingSnap.approvals.length, 1);
  assert.equal(waitingSnap.approvals[0].target, 'bgm.wav');
  assert.equal(waitingSnap.messages[0].text, '我想做一个2024小游戏');
  assert.equal(waitingSnap.messages[0].text.includes('openmotion-game'), false);
  assert.deepEqual(waitingSnap.messages[0].contextTags?.map(tag => tag.label), ['Game', 'Casual', '9:16', 'Single player']);
  assert.ok(receivedAgentPrompt.includes('<openmotion-task-instructions>'));
  assert.equal(waitingSnap.messages[0].contextTags?.[1].source, 'explicit');
  assert.equal(waitingSnap.messages[0].contextTags?.[1].optionKey, 'gameGenre');
  assert.ok(receivedAgentPrompt.includes('<requested_options><option key="gameGenre">Casual</option></requested_options>'));
  assert.ok(receivedAgentPrompt.includes('<default_options><option key="mode">Game</option><option>9:16</option><option>Single player</option></default_options>'));
  assert.ok(receivedAgentPrompt.includes('openmotion://workflow/game/start'));

  // Approve with alwaysAllow=true -> switches chat.permissionMode to 'auto' and auto-approves req #42
  await service.answer(chat.id, waitingSnap.approvals[0].id, true, true);
  const doneSnap = await pollUntil(() => service.get(chat.id), snap => snap.state === 'idle' || snap.state === 'failed');
  assert.equal(doneSnap.state, 'idle');
  assert.equal(doneSnap.permissionMode, 'auto');
  assert.deepEqual(decisions, ['accept', 'accept']);
  await service.close();
}));

test('SuperAgentConversations gates openmotion_capability_run approvals, skips approval on dryRun, wraps asset_manage read media, and isolates artifact extraction', () => fixture(async store => {
  assert.equal(formatSuperAgentToolLabel('openmotion_capability_discover', { action: 'list' }), 'Browsed capability catalog');
  assert.equal(formatSuperAgentToolLabel('openmotion_capability_run', { dryRun: true }), 'Previewed capability execution');
  assert.equal(formatSuperAgentToolLabel('openmotion_capability_run', { capabilityId: 'remove-background' }), 'Ran media capability');
  assert.equal(formatSuperAgentToolLabel('openmotion_job_manage', { action: 'status' }), 'Checked generation job status');
  assert.equal(formatSuperAgentToolLabel('openmotion_asset_manage', { action: 'read' }), 'Inspected media asset');
  assert.equal(
    classifySuperAgentTool('openmotion_capability_run', { capabilityId: 'remove-background' }).summary,
    'remove-background',
  );

  const phase1 = new Phase1Service(store, pluginRoot, {
    origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: async fn => fn(),
    cancel: async () => ({ id: 'x', state: 'cancelled' } as any),
  });

  const makePng = async (filename: string, color: string) => {
    const file = path.join(store.directory, filename);
    const res = await execute(
      verificationBinaries().ffmpeg,
      ['-v', 'error', '-f', 'lavfi', '-i', `color=c=${color}:s=32x24`, '-frames:v', '1', '-y', file],
      store.directory,
      20_000,
    );
    assert.equal(res.code, 0, res.stderr);
    return file;
  };

  const rawPng = await makePng('sa-source.png', 'blue');
  const imported = await phase1.call('openmotion_asset_manage', {
    action: 'import',
    requestId: 'sa-import-1',
    sourcePath: rawPng,
    name: 'Source Subject',
  });
  const sourceRef = { assetId: imported.asset.id, versionId: imported.asset.currentVersionId };

  const scriptId = 'sa-test-cutout';
  let scriptRuns = 0;
  registerCapabilityScriptExecutor(scriptId, async () => {
    scriptRuns += 1;
    return { sourcePath: await makePng('sa-cutout.png', 'white'), name: 'Cutout Subject' };
  });

  await saveCapabilityOverrides(store, [
    { id: 'remove-background', executor: { kind: 'script', scriptId } },
  ]);

  let producedAssetId = '';
  let producedVersionId = '';
  const responses = new Map<number, any>();

  class CapabilityRpc {
    onNotification: (msg: any) => void;
    closed = false;

    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void, _onError: (err: Error) => void) {
      this.onNotification = onNotification;
    }

    async request(method: string) {
      if (method === 'initialize') return {};
      if (method === 'thread/start') return { thread: { id: 'thread-cap-1' } };
      if (method === 'turn/start') {
        queueMicrotask(() => {
          // 1. dryRun: true must NOT require approval or run script
          this.onNotification({
            id: 201,
            method: 'item/tool/call',
            params: {
              callId: 'cap-dry',
              tool: 'openmotion_capability_run',
              arguments: { capabilityId: 'remove-background', references: [sourceRef], dryRun: true },
            },
          });
        });
        return { turn: { id: 'turn-cap-1' } };
      }
      return {};
    }

    send(payload: any) {
      responses.set(payload.id, payload);
      if (payload.id === 201) {
        queueMicrotask(() => {
          // 2. Real capability_run (no requestId passed) must trigger generation approval & inject requestId
          this.onNotification({
            id: 202,
            method: 'item/tool/call',
            params: {
              callId: 'cap-real',
              tool: 'openmotion_capability_run',
              arguments: { capabilityId: 'remove-background', references: [sourceRef] },
            },
          });
        });
      }
      if (payload.id === 202) {
        const textItem = payload.result?.contentItems?.find((i: any) => i.type === 'inputText')?.text;
        const parsed = textItem ? JSON.parse(textItem) : {};
        producedAssetId = parsed.asset?.id ?? '';
        producedVersionId = parsed.version?.id ?? '';
        queueMicrotask(() => {
          // 3. asset_manage action=get must NOT add an extra artifact
          this.onNotification({
            id: 203,
            method: 'item/tool/call',
            params: {
              callId: 'cap-get',
              tool: 'openmotion_asset_manage',
              arguments: { action: 'get', assetId: imported.asset.id, versionId: imported.asset.currentVersionId },
            },
          });
        });
      }
      if (payload.id === 203) {
        queueMicrotask(() => {
          // 4. asset_manage action=update (trash) must NOT add an extra artifact
          this.onNotification({
            id: 204,
            method: 'item/tool/call',
            params: {
              callId: 'cap-update',
              tool: 'openmotion_asset_manage',
              arguments: { action: 'update', assetId: imported.asset.id, changes: { trashed: true } },
            },
          });
        });
      }
      if (payload.id === 204) {
        queueMicrotask(() => {
          // 5. asset_manage action=read must return wrapped image media content
          this.onNotification({
            id: 205,
            method: 'item/tool/call',
            params: {
              callId: 'cap-read',
              tool: 'openmotion_asset_manage',
              arguments: { action: 'read', assetId: producedAssetId, versionId: producedVersionId },
            },
          });
        });
      }
      if (payload.id === 205) {
        queueMicrotask(() => {
          this.onNotification({
            method: 'turn/completed',
            params: { turn: { id: 'turn-cap-1', status: 'completed' } },
          });
        });
      }
    }

    close() {
      this.closed = true;
    }
  }

  const service = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/codex',
    rpc: CapabilityRpc as unknown as typeof AssetAgentRpc,
  });

  try {
    const chat = await service.create({ engine: 'codex', permissionMode: 'on-request' });
    await service.start(chat.id, { requestId: 'req-cap-turn-1', text: 'Remove background from subject' }, {
      origin: 'http://127.0.0.1:4173',
      phase1: () => phase1,
    });

    // Wait for the approval triggered ONLY by call 202 (NOT call 201 dryRun)
    const waiting = await pollUntil(() => service.get(chat.id), snap => snap.approvals.length > 0);
    assert.equal(responses.has(201), true, 'dryRun should finish without waiting for approval');
    assert.equal(scriptRuns, 0, 'script must not execute before generation approval');
    assert.equal(waiting.approvals.length, 1);
    assert.equal(waiting.approvals[0].kind, 'generation');
    assert.match(waiting.approvals[0].title, /remove-background/);

    await service.answer(chat.id, waiting.approvals[0].id, true);

    const done = await pollUntil(() => service.get(chat.id), snap => snap.state === 'idle' || snap.state === 'failed');

    assert.equal(done.state, 'idle');
    assert.equal(scriptRuns, 1);
    assert.ok(producedAssetId && producedVersionId);

    // Only the generated cutout asset should be extracted into chat artifacts (NOT get/update/trash on source)
    assert.equal(done.artifacts.length, 1);
    assert.equal(done.artifacts[0].assetId, producedAssetId);
    assert.equal(done.artifacts[0].versionId, producedVersionId);

    // asset_manage(action="read") must return compact previewPath/filePath metadata without base64 blobs on Codex
    const readResp = responses.get(205);
    assert.equal(readResp?.result?.success, true);
    assert.equal(
      readResp?.result?.contentItems?.some((item: any) => item.type === 'inputImage' || String(item.imageUrl ?? '').includes('base64,')),
      false,
      'Codex dynamic tool response must omit raw base64 image blobs when previewPath is materialized',
    );
    const compactReadText = readResp?.result?.contentItems?.find((item: any) => item.type === 'inputText')?.text;
    assert.ok(typeof compactReadText === 'string' && compactReadText.length > 0);
    const compactReadMeta = JSON.parse(compactReadText);
    assert.ok(typeof compactReadMeta.previewPath === 'string' && compactReadMeta.previewPath.endsWith('.png'));
    assert.ok(typeof compactReadMeta.filePath === 'string' && compactReadMeta.filePath.length > 0);
    assert.match(String(compactReadMeta.viewImageHint ?? ''), /view_image/);
  } finally {
    unregisterCapabilityScriptExecutor(scriptId);
    await service.close();
  }
}));

test('classifySuperAgentTool extracts every file in multi-file Game, Design, and Motion batches plus capture_cover', () => {
  const gameBatch = classifySuperAgentTool('mcp__openmotion__openmotion_game_write_files', {
    id: 'g-1',
    files: [
      { path: 'assets/icon.svg', content: '<svg></svg>' },
      { path: 'index.html', content: '<!doctype html>\n<html></html>' },
      { path: 'style.css', content: 'body { margin: 0; }\ncanvas { display: block; }' },
      { path: 'logic.js', content: 'export const meta = {};' },
      { path: 'client.js', content: 'console.log("ok");' },
    ],
  });
  assert.equal(gameBatch.category, 'file_edit');
  assert.equal(gameBatch.summary, '5 files');
  assert.deepEqual(gameBatch.files?.map(f => f.path), [
    'assets/icon.svg',
    'index.html',
    'style.css',
    'logic.js',
    'client.js',
  ]);
  assert.equal(gameBatch.files?.[1].addedLines, 2);
  assert.ok(gameBatch.files?.[1].diffPreview?.includes('+<!doctype html>'));

  const designWrite = classifySuperAgentTool('openmotion_design_edit', {
    action: 'write',
    files: [
      { path: 'index.html', content: '<h1>Hi</h1>' },
      { path: 'app.js', content: 'const a = 1;' },
    ],
  });
  assert.deepEqual(designWrite.files?.map(f => f.path), ['index.html', 'app.js']);

  const designDelete = classifySuperAgentTool('openmotion_design_edit', {
    action: 'delete',
    files: [{ path: 'old.css' }],
  });
  assert.equal(designDelete.category, 'file_delete');
  assert.deepEqual(designDelete.files?.map(f => ({ path: f.path, action: f.action })), [
    { path: 'old.css', action: 'delete' },
  ]);

  const cover = classifySuperAgentTool('openmotion_game_capture_cover', { id: 'g-1' });
  assert.equal(cover.category, 'file_write');
  assert.deepEqual(cover.files, [{ action: 'create', path: 'assets/cover.png', binary: true }]);
});

test('per-task projectDir, checkpoint diffing, and legacy hydration track all deliverable files accurately', () => fixture(async store => {
  const service = new SuperAgentConversations(store);
  const created = await service.create({ intent: 'coding', engine: 'claude' });
  assert.equal(created.projectKind, 'workspace');
  assert.equal(created.projectDir, path.join(store.directory, 'super-agent', 'work', created.id));
  const workDirStat = await stat(created.projectDir!);
  assert.ok(workDirStat.isDirectory());

  const resolvedCustom = resolveTaskProjectDir(store.directory, {
    id: created.id,
    workingDir: '/tmp/custom-repo',
    artifacts: [{
      id: 'game:g1',
      kind: 'game-project',
      title: 'G1',
      projectId: 'g1',
      createdAt: 1,
      updatedAt: 1,
    }],
  });
  assert.deepEqual(resolvedCustom, { projectDir: '/tmp/custom-repo', projectKind: 'custom' });

  // Create a game project with all 9 real deliverable files plus internal scratch/metadata noise
  const { game } = await gameProjectsFor(store.directory).create({
    prompt: 'Action game',
    genre: 'casual',
    multiplayer: true,
  });
  await gameProjectsFor(store.directory).write(game.id, [
    { path: 'index.html', content: '<!doctype html>\n<title>Action</title>' },
    { path: 'style.css', content: 'body { color: white; }' },
    { path: 'logic.js', content: 'export const meta = { minPlayers: 1, maxPlayers: 2, tickRate: 20 };' },
    { path: 'client.js', content: 'console.log("ready");' },
    { path: 'assets/icon.svg', content: '<svg></svg>' },
    { path: 'design/plan.md', content: '# Plan' },
    { path: 'design/assets.csv', content: 'name,type\ncover,png' },
    { path: 'design/verification.md', content: '# Verification' },
  ]);
  const gameDir = path.join(store.directory, 'games', game.id);
  await mkdir(path.join(gameDir, 'assets'), { recursive: true });
  await writeFile(
    path.join(gameDir, 'assets', 'cover.png'),
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  );
  await mkdir(path.join(gameDir, 'assets', 'playtests'), { recursive: true });
  await writeFile(path.join(gameDir, 'assets', 'playtests', 'ephemeral.png'), Buffer.from([1, 2, 3]));
  await mkdir(path.join(gameDir, 'trailer'), { recursive: true });
  await writeFile(path.join(gameDir, 'trailer', 'clip.mp4'), Buffer.from([4, 5, 6]));

  // Snapshot captures exact 9 deliverable files and excludes internal game metadata/noise
  const chatWithGame = await service.create({
    engine: 'claude',
    initialArtifact: {
      id: `game:${game.id}`,
      kind: 'game-project',
      title: game.title,
      projectId: game.id,
      url: `/motion-api/games/${game.id}/play/index.html`,
    },
  });
  assert.equal(chatWithGame.projectKind, 'game');
  assert.equal(chatWithGame.projectDir, gameDir);

  const roots = collectTaskProjectRoots(store.directory, chatWithGame);
  const snap = await captureWorkspaceSnapshot(roots);
  const diffOps = diffWorkspaceSnapshots(undefined, snap);
  assert.deepEqual(diffOps.map(op => op.path), [
    'assets/cover.png',
    'assets/icon.svg',
    'client.js',
    'design/assets.csv',
    'design/plan.md',
    'design/verification.md',
    'index.html',
    'logic.js',
    'style.css',
  ]);
  const coverOp = diffOps.find(op => op.path === 'assets/cover.png');
  assert.equal(coverOp?.binary, true);
  assert.equal(coverOp?.previewUrl, `/motion-api/games/${encodeURIComponent(game.id)}/play/assets/cover.png`);
  assert.equal(coverOp?.artifactId, `game:${game.id}`);

  // Legacy chat persisted without turnChangedFiles is hydrated on get()
  const chatFile = await service.file(chatWithGame.id);
  const parsed = JSON.parse(await (await import('node:fs/promises')).readFile(chatFile, 'utf8'));
  parsed.messages = [{ id: 'turn-u1', role: 'user', text: 'Build game', createdAt: 100 }];
  delete parsed.turnChangedFiles;
  await writeFile(chatFile, JSON.stringify(parsed));

  const loaded = await service.get(chatWithGame.id);
  assert.equal(loaded.turnChangedFiles?.['turn-u1']?.length, 9);
  assert.ok(loaded.turnChangedFiles?.['turn-u1']?.some(op => op.path === 'index.html'));

  // Run + stop with custom mock agent persists turnChangedFiles in work/<chatId>
  const runChat = await service.create({ intent: 'coding', engine: 'claude' });
  const runService = new SuperAgentConversations(store, {
    resolveAgent: async () => '/fake/claude',
    runClaude: async ({ cwd, onEvent }) => {
      await writeFile(path.join(cwd, 'notes.md'), '# Task Notes\nReady\n');
      await onEvent({ type: 'result', subtype: 'success', result: 'Created notes.' });
    },
  });
  await runService.start(
    runChat.id,
    { requestId: 'req-turn-snap-1', text: 'Write notes.md' },
    { origin: 'http://127.0.0.1:4120', phase1: () => ({} as Phase1Service) },
  );
  const finished = await runService.waitForChat(runChat.id);
  const firstUserMsg = finished.messages.find(m => m.role === 'user');
  assert.ok(firstUserMsg);
  assert.equal(finished.turnChangedFiles?.[firstUserMsg!.id]?.[0]?.path, 'notes.md');
  assert.equal(finished.turnChangedFiles?.[firstUserMsg!.id]?.[0]?.action, 'create');

  await runService.close();
  await service.close();
}));

test('cloud mode never turns a persisted host workingDir into a turn-snapshot root', () => fixture(async store => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const os = await import('node:os');

  const hostDir = await mkdtemp(path.join(os.tmpdir(), 'om-cloud-hostdir-'));
  const service = new SuperAgentConversations(store);
  const prevMode = process.env.APP_DEPLOYMENT_MODE;
  try {
    await writeFile(path.join(hostDir, 'host-only.txt'), 'host secret\n');
    process.env.APP_DEPLOYMENT_MODE = 'local';
    const hostChat = await service.create({ workingDir: hostDir });

    process.env.APP_DEPLOYMENT_MODE = 'cloud';

    // Root collection and snapshot capture must both drop the persisted host path without touching it.
    const gatedRoots = collectTaskProjectRoots(store.directory, hostChat, { allowCustomRoots: false });
    assert.deepEqual(gatedRoots, [], 'cloud mode must not collect a custom workingDir root');
    assert.equal((await captureWorkspaceSnapshot(gatedRoots, { allowCustomRoots: false })).size, 0);
    const defaultSnapshot = await captureWorkspaceSnapshot(collectTaskProjectRoots(store.directory, hostChat));
    assert.equal(defaultSnapshot.size, 0, 'captureWorkspaceSnapshot must gate custom roots by deployment mode');

    // Control: with local direct access the same chat does surface the host file.
    process.env.APP_DEPLOYMENT_MODE = 'local';
    const localSnapshot = await captureWorkspaceSnapshot(collectTaskProjectRoots(store.directory, hostChat));
    assert.deepEqual([...localSnapshot.keys()], [`custom:${hostDir}`]);
    assert.ok(localSnapshot.get(`custom:${hostDir}`)?.files.has('host-only.txt'));
  } finally {
    if (prevMode === undefined) delete process.env.APP_DEPLOYMENT_MODE;
    else process.env.APP_DEPLOYMENT_MODE = prevMode;
    await service.close();
    await rm(hostDir, { recursive: true, force: true });
  }
}));

test('Codex and Claude Super Agent prompts stay single-owner slimmed without stale optional-generate guidance or duplicated gameAssetInstructions', () => {
  for (const prompt of [SUPER_AGENT_INSTRUCTIONS, CLAUDE_SUPER_AGENT_INSTRUCTIONS]) {
    assert.ok(!prompt.includes(gameAssetInstructions), 'Super Agent prompt must not duplicate the full gameAssetInstructions blob');
    assert.ok(prompt.length < 13_500, `Super Agent prompt should stay slimmed (< 13500 chars), got ${prompt.length}`);
    assert.doesNotMatch(prompt, /optionally generate visual/i);
    assert.doesNotMatch(prompt, /openmotion_generate_asset/);
    assert.doesNotMatch(prompt, /keep game assets inline in index\.html/i);
    assert.doesNotMatch(prompt, /Game Studio no-nag boundary/);
    assert.match(prompt, /including Game Studio multimodal-first builds[\s\S]*MUST call opendesign_present/);
    assert.match(prompt, /requires subscribing to OpenDesign Plus/);
    assert.doesNotMatch(prompt, /also offer building a code-placeholder prototype first/i);
    assert.doesNotMatch(prompt, /build a playable code-placeholder prototype first/i);
    assert.doesNotMatch(prompt, /Pause in one turn with two clear choices/i);
    assert.match(prompt, /do not proactively offer or fall back to code-placeholder assets to bypass official multimodal generation/i);
    assert.match(prompt, /Built-in template remix fast path/);
    assert.match(prompt, /deliver immediately with zero rebuild/);
    assert.match(prompt, /never say you copied a template/i);
    assert.match(prompt, /edit the existing files in place/);
    assert.match(prompt, /opendesign_verify\(studio="game", verifier="simulate"\) only when hasLogicModule is true/i);
    assert.match(prompt, /opendesign_catalog\(kind="workflows", action="get", id="game\/wechat"\)/);
    assert.match(prompt, /Publish → WeChat Mini Game panel/);
    assert.doesNotMatch(prompt, /panel shows only progress/i);
    assert.doesNotMatch(prompt, /key-file chooser and the preview QR under your message/i);
    assert.match(prompt, /wait_all/);
    assert.match(prompt, /GENERATION_TIMED_OUT/);
    assert.match(prompt, /paidGenerationPolicy/);
  }
  assert.match(SUPER_AGENT_INSTRUCTIONS, /yield_time_ms/);
});

test('SuperAgentConversations steers active turns while preserving threadId and drains queued items afterwards', context => fixture(async store => {
  const abortedPrompts: string[] = [];
  const seenThreads: (string | undefined)[] = [];
  let releaseFirst!: () => void;
  const firstStarted = new Promise<void>(resolve => { releaseFirst = resolve; });

  const service = new SuperAgentConversations(store, {
    resolveAgent: async () => '/fake/claude',
    runClaude: async ({ prompt, threadId, onEvent, signal }) => {
      seenThreads.push(threadId);
      if (prompt.startsWith('Initial prompt')) {
        await onEvent({ type: 'system', session_id: 'claude-thread-steer' });
        releaseFirst();
        await new Promise<void>((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            abortedPrompts.push('Initial prompt');
            reject(new Error('Agent conversation stopped'));
          }, { once: true });
        });
        return;
      }
      if (prompt.startsWith('Steer prompt')) {
        await onEvent({ type: 'assistant', message: { id: 'a-steer', content: [{ type: 'text', text: 'Steered output' }] } });
        await onEvent({ type: 'result', subtype: 'success', result: 'Steered output', duration_api_ms: 12 });
        return;
      }
      if (prompt.startsWith('Queued after steer')) {
        await onEvent({ type: 'assistant', message: { id: 'a-queued', content: [{ type: 'text', text: 'Queued output' }] } });
        await onEvent({ type: 'result', subtype: 'success', result: 'Queued output' });
      }
    },
  });

  const runtime = { origin: 'http://127.0.0.1:4120', phase1: () => ({} as Phase1Service) };
  context.after(() => service.close());
  const chat = await service.create({ engine: 'claude' });
  await service.start(chat.id, { requestId: 'req-steer-1', text: 'Initial prompt' }, runtime);
  await firstStarted;

  // Enqueue a follow-up first, then steer: steer must preserve the queue until the steered run completes.
  const withQueued = await service.enqueueMessage(chat.id, { requestId: 'req-steer-q1', text: 'Queued after steer' });
  assert.equal(withQueued.queuedMessages?.length, 1);

  await service.start(chat.id, { requestId: 'req-steer-2', text: 'Steer prompt', followUpBehavior: 'steer' }, runtime);
  assert.deepEqual(abortedPrompts, ['Initial prompt']);

  // Wait for steered turn and auto-dequeued follow-up to both finish.
  const finalChat = await context.waitFor(async () => {
    const chatState = await service.get(chat.id);
    assert.equal(chatState.state, 'idle');
    assert.equal(chatState.queuedMessages, undefined);
    assert.deepEqual(seenThreads, [undefined, 'claude-thread-steer', 'claude-thread-steer']);
    return chatState;
  }, { timeout: 10_000 });
  assert.ok(finalChat.queueDurationMs! >= 0);
  assert.equal(finalChat.modelDurationMs, undefined);
  assert.ok(finalChat.messages.some(m => m.role === 'user' && m.text === 'Steer prompt'));
  assert.ok(finalChat.messages.some(m => m.role === 'user' && m.text === 'Queued after steer'));
}));

test('SuperAgentConversations supports queue CRUD, sendQueuedMessageNow, auto-dequeue, and preserves queue on stop or error', context => fixture(async store => {
  const executed: { text: string; attachmentIds: string[]; tagLabels: string[] }[] = [];
  let releaseHold: (() => void) | null = null;
  const nextHold = () => new Promise<void>(resolve => { releaseHold = resolve; });

  const service = new SuperAgentConversations(store, {
    resolveAgent: async () => '/fake/claude',
    runClaude: async ({ prompt, onEvent, signal }) => {
      if (prompt.startsWith('Slow run') || prompt.startsWith('Stop guard run')) {
        releaseHold?.();
        releaseHold = null;
        await new Promise<void>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('Agent conversation stopped')), { once: true });
        });
        return;
      }
      if (prompt.startsWith('Fail now')) {
        throw new Error('Synthetic provider failure');
      }
      const heading = prompt.split('\n')[0];
      executed.push({
        text: heading,
        attachmentIds: [],
        tagLabels: [],
      });
      await onEvent({ type: 'result', subtype: 'success', result: `Done: ${heading}` });
    },
  });

  const runtime = { origin: 'http://127.0.0.1:4120', phase1: () => ({} as Phase1Service) };
  context.after(() => service.close());
  const chat = await service.create({ engine: 'claude' });
  const slowStarted = nextHold();
  await service.start(chat.id, { requestId: 'req-q-init', text: 'Slow run' }, runtime);
  await slowStarted;

  const afterQ1 = await service.enqueueMessage(chat.id, {
    requestId: 'req-q-1',
    text: 'Draft queued 1',
    attachments: [{ id: 'asset-a', kind: 'asset', title: 'Poster.png' }],
    contextTags: [{ kind: 'mode', label: 'Image' }],
  });
  const afterQ2 = await service.enqueueMessage(chat.id, { requestId: 'req-q-2', text: 'Queued to delete' });
  const afterQ3 = await service.enqueueMessage(chat.id, { requestId: 'req-q-3', text: 'Run immediately now' });
  assert.equal(afterQ3.queuedMessages?.length, 3);

  const q1Id = afterQ1.queuedMessages![0].id;
  const q2Id = afterQ2.queuedMessages![1].id;
  const q3Id = afterQ3.queuedMessages![2].id;

  const edited = await service.updateQueuedMessage(chat.id, q1Id, {
    text: 'Edited queued 1',
    attachments: [{ id: 'asset-b', kind: 'asset', title: 'Hero.png' }],
    contextTags: [{ kind: 'param', label: '16:9', source: 'explicit', optionKey: 'motionAspect' }],
  });
  assert.equal(edited.queuedMessages?.[0]?.text, 'Edited queued 1');
  assert.equal(edited.queuedMessages?.[0]?.attachments?.[0]?.id, 'asset-b');
  assert.equal(edited.queuedMessages?.[0]?.contextTags?.[0]?.label, '16:9');

  const removed = await service.removeQueuedMessage(chat.id, q2Id);
  assert.deepEqual(removed.queuedMessages?.map(m => m.id), [q1Id, q3Id]);

  // Send Q3 immediately -> interrupts Slow run, removes Q3, runs Q3, then auto-dequeues Edited queued 1.
  await service.sendQueuedMessageNow(chat.id, q3Id, runtime);
  const settled = await context.waitFor(async () => {
    const chatState = await service.get(chat.id);
    assert.equal(chatState.state, 'idle');
    assert.equal(chatState.queuedMessages, undefined);
    assert.deepEqual(executed.map(entry => entry.text), ['Run immediately now', 'Edited queued 1']);
    return chatState;
  }, { timeout: 10_000 });
  const editedUserMsg = settled.messages.find(m => m.role === 'user' && m.text === 'Edited queued 1');
  assert.equal(editedUserMsg?.attachments?.[0]?.id, 'asset-b');
  assert.deepEqual(editedUserMsg?.contextTags, [{ kind: 'param', label: '16:9', source: 'explicit', optionKey: 'motionAspect' }]);

  // Verify queue is preserved when a turn fails cleanly or is stopped manually.
  const failChat = await service.create({ engine: 'claude' });
  await service.enqueueMessage(failChat.id, { requestId: 'req-fail-keep', text: 'Must stay queued on error' });
  await service.start(failChat.id, { requestId: 'req-fail-trigger', text: 'Fail now' }, runtime);
  const failedState = await service.waitForChat(failChat.id);
  assert.equal(failedState.state, 'failed');
  assert.equal(failedState.queuedMessages?.length, 1);

  const stopChat = await service.create({ engine: 'claude' });
  const stopStarted = nextHold();
  await service.start(stopChat.id, { requestId: 'req-stop-trigger', text: 'Stop guard run' }, runtime);
  await stopStarted;
  await service.enqueueMessage(stopChat.id, { requestId: 'req-stop-keep', text: 'Must stay queued on stop' });
  const stoppedState = await service.stop(stopChat.id);
  assert.equal(stoppedState.state, 'cancelled');
  assert.equal(stoppedState.queuedMessages?.length, 1);
}));

test('SuperAgentConversations awaits closeAndWait() on steer and retries transient active-writer locks', () => fixture(async store => {
  let instanceCount = 0;
  let turn1Closed = false;
  let resumeCalls = 0;
  let resumeSawTurn1Closed = false;
  let releaseTurn1Started!: () => void;
  const turn1Started = new Promise<void>(resolve => { releaseTurn1Started = resolve; });

  class SteerRaceCodexRpc {
    private readonly instanceId: number;
    private readonly onNotification: (msg: any) => void;
    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) {
      this.instanceId = ++instanceCount;
      this.onNotification = onNotification;
    }
    async request(method: string, params?: any) {
      if (method === 'initialize') return { capabilities: {} };
      if (method === 'thread/start') return { thread: { id: 'thr-steer-race' } };
      if (method === 'thread/resume') {
        resumeCalls += 1;
        assert.equal(params?.threadId, 'thr-steer-race');
        resumeSawTurn1Closed = turn1Closed;
        if (resumeCalls <= 2) {
          throw new Error('thread thr-steer-race already has an active writer');
        }
        return { thread: { id: 'thr-steer-race' } };
      }
      if (method === 'turn/start') {
        if (this.instanceId === 1) {
          releaseTurn1Started();
          return { turn: { id: 'turn-race-1' } };
        }
        queueMicrotask(() => {
          this.onNotification({
            method: 'item/completed',
            params: { item: { id: 'msg-race-2', type: 'agentMessage', text: 'Steered after lock release' } },
          });
          this.onNotification({
            method: 'turn/completed',
            params: { turn: { id: 'turn-race-2', status: 'completed' } },
          });
        });
        return { turn: { id: 'turn-race-2' } };
      }
      return {};
    }
    send() {}
    close() {}
    async closeAndWait() {
      if (this.instanceId === 1) {
        await new Promise(resolve => setTimeout(resolve, 60));
        turn1Closed = true;
      }
    }
  }

  const service = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/codex',
    rpc: SteerRaceCodexRpc as unknown as typeof AssetAgentRpc,
  });
  const runtime = { origin: 'http://127.0.0.1:4120', phase1: () => ({} as Phase1Service) };
  const chat = await service.create({ engine: 'codex', permissionMode: 'auto' });

  await service.start(chat.id, { requestId: 'req-race-1', text: 'Initial long turn' }, runtime);
  await turn1Started;

  await service.start(chat.id, { requestId: 'req-race-2', text: 'Immediate steer turn', followUpBehavior: 'steer' }, runtime);
  await service.waitForChat(chat.id);
  const finalChat = await pollUntil(() => service.get(chat.id), snap => snap.state !== 'running');
  assert.equal(turn1Closed, true);
  assert.equal(resumeSawTurn1Closed, true);
  assert.equal(resumeCalls, 3);
  assert.equal(finalChat.state, 'idle');
  assert.equal(finalChat.error, undefined);
  assert.ok(finalChat.messages.some(m => m.role === 'assistant' && m.text === 'Steered after lock release'));
  await service.close();
}));

test('SuperAgentConversations ignores late errors or rejections from a stopped/steered turn', () => fixture(async store => {
  let instanceCount = 0;
  let releaseTurn1AtThreadStart!: () => void;
  const turn1ReadyToSteer = new Promise<void>(resolve => { releaseTurn1AtThreadStart = resolve; });
  let triggerTurn1LateRejection!: (err: Error) => void;
  let turn1Callbacks: { onNotification: (msg: any) => void; onClose: (err: Error) => void } | null = null;

  class LateErrorCodexRpc {
    private readonly instanceId: number;
    private readonly onNotification: (msg: any) => void;
    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void, onClose: (err: Error) => void) {
      this.instanceId = ++instanceCount;
      this.onNotification = onNotification;
      if (this.instanceId === 1) {
        turn1Callbacks = { onNotification, onClose };
      }
    }
    async request(method: string) {
      if (method === 'initialize') return { capabilities: {} };
      if (method === 'thread/start') return { thread: { id: 'thr-late-err' } };
      if (method === 'thread/resume') return { thread: { id: 'thr-late-err' } };
      if (method === 'turn/start') {
        if (this.instanceId === 1) {
          releaseTurn1AtThreadStart();
          return new Promise((_, reject) => { triggerTurn1LateRejection = reject; });
        }
        setTimeout(() => {
          turn1Callbacks?.onNotification({
            method: 'error',
            params: { willRetry: false, error: { message: 'late turn 1 protocol error' } },
          });
          turn1Callbacks?.onClose(new Error('late turn 1 close error'));
          triggerTurn1LateRejection?.(new Error('late turn 1 turn/start rejection'));
        }, 15);
        setTimeout(() => {
          this.onNotification({
            method: 'item/completed',
            params: { item: { id: 'msg-late-2', type: 'agentMessage', text: 'Turn 2 unaffected' } },
          });
          this.onNotification({
            method: 'turn/completed',
            params: { turn: { id: 'turn-late-2', status: 'completed' } },
          });
        }, 55);
        return { turn: { id: 'turn-late-2' } };
      }
      return {};
    }
    send() {}
    close() {}
    async closeAndWait() {}
  }

  const service = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/codex',
    rpc: LateErrorCodexRpc as unknown as typeof AssetAgentRpc,
  });
  const runtime = { origin: 'http://127.0.0.1:4120', phase1: () => ({} as Phase1Service) };
  const chat = await service.create({ engine: 'codex', permissionMode: 'auto' });

  await service.start(chat.id, { requestId: 'req-late-1', text: 'Turn 1' }, runtime);
  await turn1ReadyToSteer;

  await service.start(chat.id, { requestId: 'req-late-2', text: 'Turn 2 steer', followUpBehavior: 'steer' }, runtime);
  const done = await service.waitForChat(chat.id);
  assert.equal(done.state, 'idle');
  assert.equal(done.error, undefined);
  assert.ok(done.messages.some(m => m.role === 'assistant' && m.text === 'Turn 2 unaffected'));
  await service.close();
}));

test('HTTP /motion-api/super-agent uploads, workspace files, file-content, and security guards', () => fixture(async store => {
  const req = transport(store);

  // 1. Upload general Markdown/UTF-8 file with CJK filename
  const mdBody = '# Launch Plan\n\nUse primary tokens from the Brand Kit.\n';
  const uploadRes = await req('/motion-api/super-agent/uploads', {
    method: 'POST',
    headers: {
      'Content-Type': 'text/markdown',
      'X-File-Name': encodeURIComponent('产品说明 brief.md'),
    },
    body: mdBody,
  });
  assert.equal(uploadRes.status, 200);
  const uploadJson = await uploadRes.json() as { attachment: any };
  assert.equal(uploadJson.attachment.kind, 'file');
  assert.equal(uploadJson.attachment.rootKey, 'upload');
  assert.equal(uploadJson.attachment.title, '产品说明 brief.md');
  assert.equal(uploadJson.attachment.mimeType, 'text/markdown');
  assert.equal(uploadJson.attachment.sizeBytes, Buffer.byteLength(mdBody));

  // 2. Read upload metadata + text content via ?format=json and raw download
  const uploadJsonRes = await req(`${uploadJson.attachment.previewUrl}?format=json`);
  assert.equal(uploadJsonRes.status, 200);
  const uploadMeta = await uploadJsonRes.json() as any;
  assert.equal(uploadMeta.binary, false);
  assert.equal(uploadMeta.content, mdBody);

  const rawDownloadRes = await req(`${uploadJson.attachment.previewUrl}?download=1`);
  assert.equal(rawDownloadRes.status, 200);
  assert.match(rawDownloadRes.headers.get('content-disposition') ?? '', /attachment/i);
  assert.equal(rawDownloadRes.headers.get('content-security-policy'), "default-src 'none'; sandbox");
  assert.equal(await rawDownloadRes.text(), mdBody);

  const missingUploadRes = await req('/motion-api/super-agent/uploads/nonexistent-id');
  assert.equal(missingUploadRes.status, 404);

  // 2b. X-Super-Agent-Chat-Id scopes uploads to one conversation and rejects cross-chat attachment (OPEND-6430)
  const invalidScopeRes = await req('/motion-api/super-agent/uploads', {
    method: 'POST',
    headers: {
      'Content-Type': 'text/plain',
      'X-File-Name': 'bad.txt',
      'X-Super-Agent-Chat-Id': '../not-a-uuid',
    },
    body: 'invalid-scope',
  });
  assert.equal(invalidScopeRes.status, 400);

  const chatG1Res = await req('/motion-api/super-agent/chats', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ engine: 'codex' }),
  });
  const chatG2Res = await req('/motion-api/super-agent/chats', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ engine: 'codex' }),
  });
  const chatG1 = (await chatG1Res.json() as { conversation: { id: string } }).conversation;
  const chatG2 = (await chatG2Res.json() as { conversation: { id: string } }).conversation;
  const scopedUploadRes = await req('/motion-api/super-agent/uploads', {
    method: 'POST',
    headers: {
      'Content-Type': 'text/plain',
      'X-File-Name': 'g1-scoped.txt',
      'X-Super-Agent-Chat-Id': chatG1.id,
    },
    body: 'belongs to G1',
  });
  assert.equal(scopedUploadRes.status, 200);
  const scopedAttachment = (await scopedUploadRes.json() as { attachment: any }).attachment;
  const crossChatTurnRes = await req(`/motion-api/super-agent/chats/${chatG2.id}/turn`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestId: 'req-cross-chat-upload', text: 'Use G1 file', attachments: [scopedAttachment] }),
  });
  assert.equal(crossChatTurnRes.status, 409);
  assert.equal((await crossChatTurnRes.json() as { code?: string }).code, 'ATTACHMENT_CHAT_MISMATCH');

  // 2c. GET /motion-api/super-agent/files indexes conversation-uploaded files by relative path (OPEND-6386)
  const colorARes = await req('/motion-api/super-agent/uploads', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-File-Name': 'color.json',
      'X-File-Path': encodeURIComponent('a/color.json'),
      'X-Super-Agent-Chat-Id': chatG1.id,
    },
    body: JSON.stringify({ theme: 'red' }),
  });
  assert.equal(colorARes.status, 200);
  const colorA = (await colorARes.json() as { attachment: any }).attachment;
  const colorBRes = await req('/motion-api/super-agent/uploads', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-File-Name': 'color.json',
      'X-File-Path': encodeURIComponent('b/color.json'),
      'X-Super-Agent-Chat-Id': chatG1.id,
    },
    body: JSON.stringify({ theme: 'blue' }),
  });
  assert.equal(colorBRes.status, 200);
  const colorB = (await colorBRes.json() as { attachment: any }).attachment;

  const indexedColorRes = await req(`/motion-api/super-agent/files?chatId=${encodeURIComponent(chatG1.id)}&query=color`);
  assert.equal(indexedColorRes.status, 200);
  const indexedColorJson = await indexedColorRes.json() as { items: any[] };
  assert.deepEqual(
    indexedColorJson.items.map(item => item.title).sort(),
    ['a/color.json', 'b/color.json'],
    'expected both same-named uploads in distinct subdirectories to be searchable via /files',
  );
  assert.ok(indexedColorJson.items.every(item => item.kind === 'file' && item.rootKey === 'upload'));
  assert.deepEqual(
    indexedColorJson.items.map(item => item.id).sort(),
    [colorA.id, colorB.id].sort(),
  );

  const indexedSubdirRes = await req(`/motion-api/super-agent/files?chatId=${encodeURIComponent(chatG1.id)}&query=${encodeURIComponent('a/color')}`);
  assert.equal(indexedSubdirRes.status, 200);
  const indexedSubdirJson = await indexedSubdirRes.json() as { items: any[] };
  assert.deepEqual(indexedSubdirJson.items.map(item => item.title), ['a/color.json']);

  const isolatedG2FilesRes = await req(`/motion-api/super-agent/files?chatId=${encodeURIComponent(chatG2.id)}&query=color`);
  assert.equal(isolatedG2FilesRes.status, 200);
  const isolatedG2FilesJson = await isolatedG2FilesRes.json() as { items: any[] };
  assert.deepEqual(isolatedG2FilesJson.items, [], 'uploads from another conversation must not leak into /files');

  // 3. Index and read files/folders under a registered pre-chat workingDir
  const workDir = path.join(store.directory, 'custom-repo');
  await mkdir(path.join(workDir, 'docs'), { recursive: true });
  await mkdir(path.join(workDir, 'src'), { recursive: true });
  await writeFile(path.join(workDir, 'docs', 'guide.md'), '# Guide\nHello workspace\n');
  await writeFile(path.join(workDir, 'src', 'index.ts'), 'export const version = 1;\n');

  const regRes = await req('/motion-api/super-agent/file-roots', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ workingDir: workDir }),
  });
  assert.equal(regRes.status, 200);
  const { rootId } = await regRes.json() as { rootId: string; rootKey: string };

  const filesRes = await req(`/motion-api/super-agent/files?rootId=${encodeURIComponent(rootId)}&query=guide`);
  assert.equal(filesRes.status, 200);
  const filesJson = await filesRes.json() as { items: any[] };
  const guideItem = filesJson.items.find(item => item.kind === 'file' && item.filePath === 'docs/guide.md');
  assert.ok(guideItem, 'expected docs/guide.md in listed workspace entries');

  const folderRes = await req(`/motion-api/super-agent/files?rootId=${encodeURIComponent(rootId)}&query=docs`);
  assert.equal(folderRes.status, 200);
  const folderJson = await folderRes.json() as { items: any[] };
  assert.ok(folderJson.items.some(item => item.kind === 'folder' && item.filePath === 'docs'));

  const contentRes = await req(
    `/motion-api/super-agent/file-content?rootId=${encodeURIComponent(rootId)}&rootKey=${encodeURIComponent(guideItem.rootKey)}&path=${encodeURIComponent(guideItem.filePath)}`,
  );
  assert.equal(contentRes.status, 200);
  const contentJson = await contentRes.json() as any;
  assert.equal(contentJson.content, '# Guide\nHello workspace\n');
  assert.equal(contentJson.binary, false);

  const rawContentRes = await req(contentJson.previewUrl);
  assert.equal(rawContentRes.status, 200);
  assert.equal(await rawContentRes.text(), '# Guide\nHello workspace\n');

  const traversalRes = await req(
    `/motion-api/super-agent/file-content?rootId=${encodeURIComponent(rootId)}&rootKey=${encodeURIComponent(guideItem.rootKey)}&path=${encodeURIComponent('../../etc/passwd')}`,
  );
  assert.equal(traversalRes.status, 400);

  // Omitted rootKey resolves both relative and in-root absolute paths safely, while blocking external paths
  const noRootRelRes = await req(
    `/motion-api/super-agent/file-content?rootId=${encodeURIComponent(rootId)}&path=${encodeURIComponent('docs/guide.md')}`,
  );
  assert.equal(noRootRelRes.status, 200);
  const noRootRelJson = await noRootRelRes.json() as any;
  assert.equal(noRootRelJson.content, '# Guide\nHello workspace\n');
  const noRootRawRes = await req(noRootRelJson.previewUrl);
  assert.equal(noRootRawRes.status, 200);
  assert.equal(await noRootRawRes.text(), '# Guide\nHello workspace\n');

  const noRootAbsRes = await req(
    `/motion-api/super-agent/file-content?rootId=${encodeURIComponent(rootId)}&path=${encodeURIComponent(path.join(workDir, 'docs', 'guide.md'))}`,
  );
  assert.equal(noRootAbsRes.status, 200);
  const noRootAbsJson = await noRootAbsRes.json() as any;
  assert.equal(noRootAbsJson.content, '# Guide\nHello workspace\n');

  const outsideAbsRes = await req(
    `/motion-api/super-agent/file-content?rootId=${encodeURIComponent(rootId)}&path=${encodeURIComponent('/etc/passwd')}`,
  );
  assert.equal(outsideAbsRes.status, 400);
  const noRootTraversalRes = await req(
    `/motion-api/super-agent/file-content?rootId=${encodeURIComponent(rootId)}&path=${encodeURIComponent('../../etc/passwd')}`,
  );
  assert.equal(noRootTraversalRes.status, 400);
}));

test('workspace previews stream large models and resolve companions within the selected root', () => fixture(async store => {
  const req = transport(store);
  const root = path.join(store.directory, 'asset-preview');
  await mkdir(path.join(root, 'model'), { recursive: true });
  const regRes = await req('/motion-api/super-agent/file-roots', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ workingDir: root }),
  });
  assert.equal(regRes.status, 200);
  const { rootId, rootKey } = await regRes.json() as { rootId: string; rootKey: string };
  const query = (file: string, raw = false) => '/motion-api/super-agent/file-content?' + new URLSearchParams({
    rootId, rootKey, path: file, ...(raw ? { raw: '1' } : {}),
  });
  const bytes = Buffer.alloc(16 * 1024 * 1024, 0x2a);
  await writeFile(path.join(root, 'model/scene.glb'), bytes);
  const meta = await (await req(query('model/scene.glb'))).json();
  assert.equal(meta.sizeBytes, bytes.length);
  assert.equal(meta.binary, true);
  assert.equal(meta.content, undefined);
  const full = await req(meta.previewUrl);
  assert.equal(full.headers.get('content-type'), 'model/gltf-binary');
  assert.deepEqual(Buffer.from(await full.arrayBuffer()), bytes);
  const suffix = await req(meta.previewUrl, { headers: { Range: 'bytes=-4' } });
  assert.equal(suffix.status, 206);
  assert.equal(suffix.headers.get('content-range'), `bytes ${bytes.length - 4}-${bytes.length - 1}/${bytes.length}`);
  assert.deepEqual(Buffer.from(await suffix.arrayBuffer()), bytes.subarray(-4));
  const invalid = await req(meta.previewUrl, { headers: { Range: `bytes=${bytes.length}-` } });
  assert.equal(invalid.status, 416);
  assert.equal(invalid.headers.get('content-range'), `bytes */${bytes.length}`);

  for (const [name, mime] of Object.entries({
    'scene.gltf': 'model/gltf+json', 'buffer.bin': 'application/octet-stream', 'texture.png': 'image/png',
    'scene.obj': 'model/obj', 'material.mtl': 'model/mtl', 'scene.fbx': 'application/octet-stream',
    'mesh.stl': 'model/stl', 'mesh.ply': 'application/octet-stream', 'rig.bvh': 'text/plain',
    'atlas.json': 'application/json', 'sound.wav': 'audio/wav', 'sound.mp3': 'audio/mpeg',
    'sound.ogg': 'audio/ogg', 'clip.mp4': 'video/mp4', 'clip.webm': 'video/webm',
  })) {
    const companionPath = `model/${name}`;
    await writeFile(path.join(root, companionPath), name);
    const companion = new URL(meta.previewUrl, 'http://localhost');
    companion.searchParams.set('path', companionPath);
    const response = await req(companion.pathname + companion.search);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), mime);
    if (/^(?:video|audio)\//.test(mime) || (mime.startsWith('image/') && mime !== 'image/svg+xml')) {
      assert.equal(response.headers.get('content-security-policy'), null, `inline passive media ${name} should not be sandboxed`);
    } else {
      assert.equal(response.headers.get('content-security-policy'), "default-src 'none'; sandbox", `non-media ${name} keeps sandbox CSP`);
    }
    assert.equal(await response.text(), name);
  }
  await writeFile(path.join(root, 'model/icon.svg'), '<svg/>');
  const svgUrl = new URL(meta.previewUrl, 'http://localhost');
  svgUrl.searchParams.set('path', 'model/icon.svg');
  const svgRes = await req(svgUrl.pathname + svgUrl.search);
  assert.equal(svgRes.status, 200);
  assert.equal(svgRes.headers.get('content-security-policy'), "default-src 'none'; sandbox");

  const mp4DownloadUrl = new URL(meta.previewUrl, 'http://localhost');
  mp4DownloadUrl.searchParams.set('path', 'model/clip.mp4');
  mp4DownloadUrl.searchParams.set('download', '1');
  const mp4DownloadRes = await req(mp4DownloadUrl.pathname + mp4DownloadUrl.search);
  assert.equal(mp4DownloadRes.status, 200);
  assert.equal(mp4DownloadRes.headers.get('content-security-policy'), "default-src 'none'; sandbox");
  const outside = path.join(store.directory, 'outside');
  await mkdir(outside);
  await writeFile(path.join(outside, 'private.bin'), 'private');
  await symlink(outside, path.join(root, 'model', 'external'), 'junction');
  assert.equal((await req(query('model/external/private.bin', true))).status, 400);
  assert.equal((await req(query('../outside/private.bin', true))).status, 400);
  assert.equal((await req(query('model/scene.glb', true) + '&chatId=missing')).status, 404);
}));

test('Super Agent file endpoints enforce same-origin checks, reject raw workingDir, isolate store secrets, and authorize via chatId or registered rootId', () => fixture(async store => {
  const { handler } = await import('../server.ts');
  const { Readable, Writable } = await import('node:stream');
  const { finished } = await import('node:stream/promises');
  const { mkdtemp, rm } = await import('node:fs/promises');
  const os = await import('node:os');

  const rawReq = async (
    targetStore: typeof store,
    url: string,
    options: { method?: string; headers?: Record<string, string>; body?: string } = {},
  ) => {
    const headers: Record<string, string> = {
      host: 'localhost:4173',
      ...options.headers,
    };
    const input = options.body ? Buffer.from(options.body) : Buffer.alloc(0);
    const req = Object.assign(Readable.from([input]), { url, method: options.method || 'GET', headers });
    const chunks: Buffer[] = [];
    const resHeaders: Record<string, string> = {};
    let statusCode = 200;
    const res = new Writable({
      write(chunk, _enc, cb) { chunks.push(Buffer.from(chunk)); cb(); },
    }) as any;
    res.setHeader = (k: string, v: unknown) => { resHeaders[k.toLowerCase()] = String(v); };
    res.writeHead = (code: number, hdrs: Record<string, unknown> = {}) => {
      statusCode = code;
      for (const [k, v] of Object.entries(hdrs)) resHeaders[k.toLowerCase()] = String(v);
      return res;
    };
    const done = finished(res);
    await handler(req as any, res, targetStore);
    await done;
    return new Response(Buffer.concat(chunks), { status: statusCode, headers: resHeaders });
  };

  const outsideDir = await mkdtemp(path.join(os.tmpdir(), 'om-p07-outside-'));
  try {
    await writeFile(path.join(outsideDir, 'secret.txt'), 'TOP_SECRET_LOCAL_TOKEN');
    await mkdir(path.join(store.directory, 'model-gateway'), { recursive: true });
    await writeFile(path.join(store.directory, 'model-gateway', 'secrets.json'), JSON.stringify({ opendesign: 'sk-secret' }));

    // 1. Raw workingDir query is rejected on both /motion-api and /design-api prefixes, GET and HEAD.
    for (const prefix of ['/motion-api', '/design-api']) {
      const listRaw = await rawReq(store, `${prefix}/super-agent/files?workingDir=${encodeURIComponent(outsideDir)}`);
      assert.equal(listRaw.status, 403, `${prefix}/files must reject raw workingDir`);

      const readRaw = await rawReq(store, `${prefix}/super-agent/file-content?workingDir=${encodeURIComponent(outsideDir)}&path=secret.txt&raw=1`);
      assert.equal(readRaw.status, 403, `${prefix}/file-content GET must reject raw workingDir`);

      const headRaw = await rawReq(store, `${prefix}/super-agent/file-content?workingDir=${encodeURIComponent(outsideDir)}&path=secret.txt&raw=1`, { method: 'HEAD' });
      assert.equal(headRaw.status, 403, `${prefix}/file-content HEAD must reject raw workingDir`);
    }

    // 2. Unknown chatId returns 404 on /files (must NOT leak process.cwd()) and /file-content.
    const unknownChatFiles = await rawReq(store, '/motion-api/super-agent/files?chatId=nonexistent-chat');
    assert.equal(unknownChatFiles.status, 404, 'unknown chatId on /files must return 404');
    const unknownChatContent = await rawReq(store, '/motion-api/super-agent/file-content?chatId=nonexistent-chat&path=package.json');
    assert.equal(unknownChatContent.status, 404);

    // 3. Unscoped /files returns empty items (no process.cwd() leak); unscoped /file-content returns 404.
    const unscopedFiles = await rawReq(store, '/motion-api/super-agent/files');
    assert.equal(unscopedFiles.status, 200);
    assert.deepEqual(await unscopedFiles.json(), { items: [] });
    const unscopedContent = await rawReq(store, '/motion-api/super-agent/file-content?path=package.json');
    assert.equal(unscopedContent.status, 404);

    // 4. POST /file-roots rejects missing/cross-origin and protected store secret directories.
    const noOriginReg = await rawReq(store, '/motion-api/super-agent/file-roots', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workingDir: outsideDir }),
    });
    assert.equal(noOriginReg.status, 403);

    const wrongSchemeReg = await rawReq(store, '/motion-api/super-agent/file-roots', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://localhost:4173' },
      body: JSON.stringify({ workingDir: outsideDir }),
    });
    assert.equal(wrongSchemeReg.status, 403);

    const storeRootReg = await rawReq(store, '/motion-api/super-agent/file-roots', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost:4173' },
      body: JSON.stringify({ workingDir: store.directory }),
    });
    assert.equal(storeRootReg.status, 400, 'must reject registering store.directory root');

    const secretsDirReg = await rawReq(store, '/motion-api/super-agent/file-roots', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost:4173' },
      body: JSON.stringify({ workingDir: path.join(store.directory, 'model-gateway') }),
    });
    assert.equal(secretsDirReg.status, 400, 'must reject registering store model-gateway secrets dir');

    // 5. Same-origin POST /file-roots registers an allowed directory and returns a short-lived rootId.
    const okReg = await rawReq(store, '/motion-api/super-agent/file-roots', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost:4173', 'sec-fetch-site': 'same-origin' },
      body: JSON.stringify({ workingDir: outsideDir }),
    });
    assert.equal(okReg.status, 200);
    const { rootId, rootKey } = await okReg.json() as { rootId: string; rootKey: string };
    assert.match(rootId, /^[a-f0-9]{32}$/);
    assert.ok(!rootKey.includes(outsideDir), 'rootKey should not expose raw host filesystem path');

    // 6. Cross-site Sec-Fetch-Site and mismatched Origin headers are rejected on BOTH prefixes and GET/HEAD even with valid rootId.
    for (const prefix of ['/motion-api', '/design-api']) {
      assert.equal(
        (await rawReq(store, `${prefix}/super-agent/files?rootId=${rootId}`, {
          headers: { 'sec-fetch-site': 'cross-site' },
        })).status,
        403,
      );
      assert.equal(
        (await rawReq(store, `${prefix}/super-agent/file-content?rootId=${rootId}&path=secret.txt&raw=1`, {
          headers: { 'sec-fetch-site': 'cross-site' },
        })).status,
        403,
      );
      assert.equal(
        (await rawReq(store, `${prefix}/super-agent/file-content?rootId=${rootId}&path=secret.txt&raw=1`, {
          method: 'HEAD',
          headers: { 'sec-fetch-site': 'cross-site' },
        })).status,
        403,
      );
      assert.equal(
        (await rawReq(store, `${prefix}/super-agent/file-content?rootId=${rootId}&path=secret.txt&raw=1`, {
          headers: { origin: 'https://evil.example' },
        })).status,
        403,
      );
      assert.equal(
        (await rawReq(store, `${prefix}/super-agent/file-content?rootId=${rootId}&path=secret.txt&raw=1`, {
          headers: { origin: 'https://localhost:4173' },
        })).status,
        403,
        'scheme mismatch in Origin must be rejected',
      );
      assert.equal(
        (await rawReq(store, `${prefix}/super-agent/file-content?rootId=${rootId}&path=secret.txt&raw=1`, {
          headers: { origin: 'null' },
        })).status,
        403,
        'sandboxed Origin: null must be rejected',
      );
    }

    // 7. Legitimate window.open(..., '_blank', 'noopener,noreferrer') (Sec-Fetch-Site: none, no Origin) succeeds with valid rootId, and previewUrl uses rootId (never workingDir).
    const metaRes = await rawReq(store, `/motion-api/super-agent/file-content?rootId=${rootId}&path=secret.txt`, {
      headers: { 'sec-fetch-site': 'same-origin' },
    });
    assert.equal(metaRes.status, 200);
    const metaJson = await metaRes.json() as { content: string; previewUrl: string };
    assert.equal(metaJson.content, 'TOP_SECRET_LOCAL_TOKEN');
    assert.ok(metaJson.previewUrl.includes(`rootId=${rootId}`));
    assert.ok(!metaJson.previewUrl.includes('workingDir='));

    const newTabRes = await rawReq(store, metaJson.previewUrl, {
      headers: { 'sec-fetch-site': 'none' },
    });
    assert.equal(newTabRes.status, 200);
    assert.equal(await newTabRes.text(), 'TOP_SECRET_LOCAL_TOKEN');

    const headOk = await rawReq(store, metaJson.previewUrl, {
      method: 'HEAD',
      headers: { 'sec-fetch-site': 'same-origin' },
    });
    assert.equal(headOk.status, 200);

    // 8. Even a persisted chat whose workingDir points to store.directory cannot read store secrets,
    // triggers, jobs, super-agent state, external account dir, or workspace mcp-*.json files.
    await mkdir(path.join(store.directory, 'triggers'), { recursive: true });
    await writeFile(path.join(store.directory, 'triggers', 'registry.json'), JSON.stringify({ secretHash: 'hmac-secret' }));
    await mkdir(path.join(store.directory, 'jobs', 'j1'), { recursive: true });
    await writeFile(path.join(store.directory, 'jobs', 'j1', 'job.json'), JSON.stringify({ token: 'job-secret' }));
    await writeFile(path.join(store.directory, 'export.json'), JSON.stringify({ token: 'export-secret' }));

    const service = superAgentConversations(store);
    const chat = await service.create({ workingDir: store.directory });
    for (const secretRel of [
      'model-gateway/secrets.json',
      'triggers/registry.json',
      'jobs/j1/job.json',
      'export.json',
      `super-agent/chats/${chat.id}.json`,
    ]) {
      const secretViaChat = await rawReq(store, `/motion-api/super-agent/file-content?chatId=${chat.id}&path=${encodeURIComponent(secretRel)}&raw=1`, {
        headers: { 'sec-fetch-site': 'same-origin' },
      });
      assert.equal(secretViaChat.status, 400, `protected store file ${secretRel} must never be served through file-content`);
    }
    const listedViaStoreChat = await rawReq(store, `/motion-api/super-agent/files?chatId=${chat.id}`, {
      headers: { 'sec-fetch-site': 'same-origin' },
    });
    assert.equal(listedViaStoreChat.status, 200);
    const listedItems = (await listedViaStoreChat.json() as { items: Array<{ filePath?: string }> }).items;
    assert.ok(
      !listedItems.some(item => /^(?:model-gateway|triggers|jobs|super-agent|export\.json)/i.test(item.filePath ?? '')),
      'protected store entries must not appear in /files listing',
    );

    // Workspace chat cannot read its own top-level mcp-*.json Bearer token config, while normal files still work.
    const workspaceChat = await service.create({});
    const workspaceWorkDir = path.join(store.directory, 'super-agent', 'work', workspaceChat.id);
    await writeFile(path.join(workspaceWorkDir, 'mcp-claude.json'), JSON.stringify({ token: 'bearer-secret' }));
    await writeFile(path.join(workspaceWorkDir, 'notes.md'), 'workspace note');
    const mcpSecretRes = await rawReq(store, `/motion-api/super-agent/file-content?chatId=${workspaceChat.id}&path=mcp-claude.json&raw=1`, {
      headers: { 'sec-fetch-site': 'same-origin' },
    });
    assert.equal(mcpSecretRes.status, 400, 'workspace mcp-*.json must not be readable through file-content');
    const workspaceNoteRes = await rawReq(store, `/motion-api/super-agent/file-content?chatId=${workspaceChat.id}&path=notes.md&raw=1`, {
      headers: { 'sec-fetch-site': 'same-origin' },
    });
    assert.equal(workspaceNoteRes.status, 200);
    assert.equal(await workspaceNoteRes.text(), 'workspace note');

    // External APP_ACCOUNT_DIR is blocked from registration and reads even through a parent registered root.
    const externalParent = await mkdtemp(path.join(os.tmpdir(), 'om-p07-ext-parent-'));
    const externalAccountDir = path.join(externalParent, 'account-vault');
    const prevAccountDir = process.env.APP_ACCOUNT_DIR;
    try {
      await mkdir(externalAccountDir, { recursive: true });
      await writeFile(path.join(externalAccountDir, 'session.json'), JSON.stringify({ accessToken: 'acct-secret' }));
      process.env.APP_ACCOUNT_DIR = externalAccountDir;

      const regAccountDir = await rawReq(store, '/motion-api/super-agent/file-roots', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://localhost:4173' },
        body: JSON.stringify({ workingDir: externalAccountDir }),
      });
      assert.equal(regAccountDir.status, 400, 'external account directory must not be registered');

      const regParent = await rawReq(store, '/motion-api/super-agent/file-roots', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://localhost:4173' },
        body: JSON.stringify({ workingDir: externalParent }),
      });
      assert.equal(regParent.status, 200);
      const { rootId: parentRootId } = await regParent.json() as { rootId: string };
      const readExternalAccount = await rawReq(store, `/motion-api/super-agent/file-content?rootId=${parentRootId}&path=${encodeURIComponent('account-vault/session.json')}&raw=1`, {
        headers: { 'sec-fetch-site': 'same-origin' },
      });
      assert.equal(readExternalAccount.status, 400, 'external account secrets must not be readable through an ancestor root');
    } finally {
      if (prevAccountDir === undefined) delete process.env.APP_ACCOUNT_DIR;
      else process.env.APP_ACCOUNT_DIR = prevAccountDir;
      await rm(externalParent, { recursive: true, force: true });
    }

    // Raw workingDir is unconditionally rejected even when combined with a valid chatId or rootId.
    const rawWithChat = await rawReq(store, `/motion-api/super-agent/files?chatId=${workspaceChat.id}&workingDir=${encodeURIComponent(outsideDir)}`, {
      headers: { 'sec-fetch-site': 'same-origin' },
    });
    assert.equal(rawWithChat.status, 403, 'raw workingDir must be rejected even alongside chatId');
    const rawWithRoot = await rawReq(store, `/motion-api/super-agent/file-content?rootId=${rootId}&workingDir=${encodeURIComponent(outsideDir)}&path=secret.txt`, {
      headers: { 'sec-fetch-site': 'same-origin' },
    });
    assert.equal(rawWithRoot.status, 403, 'raw workingDir must be rejected even alongside rootId');

    // Files whose names begin with '..' inside the root remain readable while traversal is still blocked.
    await writeFile(path.join(outsideDir, '..notes.txt'), 'dotdot-file');
    const dotdotFile = await rawReq(store, `/motion-api/super-agent/file-content?rootId=${rootId}&path=${encodeURIComponent('..notes.txt')}&raw=1`, {
      headers: { 'sec-fetch-site': 'same-origin' },
    });
    assert.equal(dotdotFile.status, 200);
    assert.equal(await dotdotFile.text(), 'dotdot-file');

    // Local mode does not trust X-Forwarded-Proto: https, global Origin: null returns 403,
    // and APP_PUBLIC_ORIGIN allows legitimate TLS reverse-proxy requests without X-Forwarded-Proto.
    const prevMode = process.env.APP_DEPLOYMENT_MODE;
    const prevPublicOrigin = process.env.APP_PUBLIC_ORIGIN;
    const prevAllowedHosts = process.env.APP_ALLOWED_HOSTS;
    try {
      process.env.APP_DEPLOYMENT_MODE = 'local';
      delete process.env.APP_PUBLIC_ORIGIN;
      const spoofedLocal = await rawReq(store, `/motion-api/super-agent/file-content?rootId=${rootId}&path=secret.txt&raw=1`, {
        headers: { origin: 'https://localhost:4173', 'x-forwarded-proto': 'https' },
      });
      assert.equal(spoofedLocal.status, 403, 'local mode must not allow X-Forwarded-Proto https spoofing');

      const nullOriginMutating = await rawReq(store, '/motion-api/super-agent/chats', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'null' },
        body: JSON.stringify({}),
      });
      assert.equal(nullOriginMutating.status, 403, 'mutating request with Origin: null must return 403');

      process.env.APP_DEPLOYMENT_MODE = 'hybrid';
      process.env.APP_PUBLIC_ORIGIN = 'https://studio.example.com';
      process.env.APP_ALLOWED_HOSTS = 'studio.example.com';
      const proxyRes = await rawReq(store, `/motion-api/super-agent/file-content?rootId=${rootId}&path=secret.txt&raw=1`, {
        headers: { host: 'studio.example.com', origin: 'https://studio.example.com', 'sec-fetch-site': 'same-origin' },
      });
      assert.equal(proxyRes.status, 200, 'APP_PUBLIC_ORIGIN must allow legitimate TLS reverse-proxy origin');

      const cloudCustomChat = await service.create({ workingDir: outsideDir });

      // Cloud deployment disables local file-root registration and custom host workingDir browsing.
      process.env.APP_DEPLOYMENT_MODE = 'cloud';
      delete process.env.APP_PUBLIC_ORIGIN;
      delete process.env.APP_ALLOWED_HOSTS;
      const cloudReg = await rawReq(store, '/motion-api/super-agent/file-roots', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://localhost:4173', 'sec-fetch-site': 'same-origin' },
        body: JSON.stringify({ workingDir: outsideDir }),
      });
      assert.equal(cloudReg.status, 403, 'cloud deployment must reject POST /file-roots');

      const cloudReadExistingRoot = await rawReq(store, `/motion-api/super-agent/file-content?rootId=${rootId}&path=secret.txt&raw=1`, {
        headers: { 'sec-fetch-site': 'same-origin' },
      });
      assert.equal(cloudReadExistingRoot.status, 403, 'cloud deployment must reject registered rootId reads');

      const cloudCustomFiles = await rawReq(store, `/motion-api/super-agent/files?chatId=${cloudCustomChat.id}`, {
        headers: { 'sec-fetch-site': 'same-origin' },
      });
      assert.equal(cloudCustomFiles.status, 200);
      assert.deepEqual(await cloudCustomFiles.json(), { items: [] });

      const cloudCustomRead = await rawReq(store, `/motion-api/super-agent/file-content?chatId=${cloudCustomChat.id}&path=secret.txt&raw=1`, {
        headers: { 'sec-fetch-site': 'same-origin' },
      });
      assert.equal(cloudCustomRead.status, 404, 'cloud deployment must not read host custom workingDir files');

      const cloudWorkspaceRead = await rawReq(store, `/motion-api/super-agent/file-content?chatId=${workspaceChat.id}&path=notes.md&raw=1`, {
        headers: { 'sec-fetch-site': 'same-origin' },
      });
      assert.equal(cloudWorkspaceRead.status, 200, 'cloud deployment must still read store-owned workspace files');
    } finally {
      if (prevMode === undefined) delete process.env.APP_DEPLOYMENT_MODE;
      else process.env.APP_DEPLOYMENT_MODE = prevMode;
      if (prevPublicOrigin === undefined) delete process.env.APP_PUBLIC_ORIGIN;
      else process.env.APP_PUBLIC_ORIGIN = prevPublicOrigin;
      if (prevAllowedHosts === undefined) delete process.env.APP_ALLOWED_HOSTS;
      else process.env.APP_ALLOWED_HOSTS = prevAllowedHosts;
    }

    // Registered attachment rootKeys normalize to custom:<workingDir> when matching the chat workingDir.
    const { normalizeRegisteredAttachmentRootKeys } = await import('../gateway/super-agent-workspace.ts');
    const normalizedAtts = await normalizeRegisteredAttachmentRootKeys(
      store.directory,
      [{ id: 'a1', kind: 'file', title: 'secret.txt', filePath: 'secret.txt', rootKey }],
      outsideDir,
    );
    assert.equal(normalizedAtts?.[0]?.rootKey, `custom:${outsideDir}`);

    // 9. Symlink directories cannot be registered, rootId is workspace-scoped, and TTL expiration revokes access.
    const symlinkDir = path.join(store.directory, 'link-to-outside');
    await symlink(outsideDir, symlinkDir, 'junction');
    const symlinkReg = await rawReq(store, '/motion-api/super-agent/file-roots', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost:4173' },
      body: JSON.stringify({ workingDir: symlinkDir }),
    });
    assert.equal(symlinkReg.status, 400, 'symlink directory must not be registered');

    const { WorkspaceStore } = await import('../workspace.ts');
    const otherStoreDir = await mkdtemp(path.join(os.tmpdir(), 'om-p07-other-store-'));
    try {
      const otherStore = new WorkspaceStore(otherStoreDir);
      const crossWorkspaceRes = await rawReq(otherStore, `/motion-api/super-agent/file-content?rootId=${rootId}&path=secret.txt&raw=1`, {
        headers: { 'sec-fetch-site': 'same-origin' },
      });
      assert.equal(crossWorkspaceRes.status, 404, 'rootId must be scoped to the registering workspace');
    } finally {
      await rm(otherStoreDir, { recursive: true, force: true });
    }

    const { SuperAgentFileRootRegistry } = await import('../gateway/super-agent-workspace.ts');
    const shortRegistry = new SuperAgentFileRootRegistry(store.directory, 50);
    const shortEntry = await shortRegistry.register(outsideDir, 1_000);
    assert.ok(shortRegistry.resolve(shortEntry.rootId, 1_049));
    assert.equal(shortRegistry.resolve(shortEntry.rootId, 1_050), null, 'expired rootId must no longer resolve');
  } finally {
    await rm(outsideDir, { recursive: true, force: true });
  }
}));

test('Referenced chats (<openmotion-referenced-conversations>), uploaded textExcerpt, and inline segments persistence', () => fixture(async store => {
  let capturedPrompt = '';
  const service = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/claude',
    runClaude: async ({ prompt, onEvent }) => {
      capturedPrompt = prompt;
      await onEvent({ type: 'result', subtype: 'success', result: 'Combined context applied.' });
    },
  });

  // 1. Seed a prior conversation with history and an artifact
  const sourceChat = await service.create({ engine: 'claude', title: 'Sunset Landing Thread', permissionMode: 'auto' });
  await service.start(sourceChat.id, {
    requestId: 'req-src-chat-1',
    text: 'Create a sunset gradient hero section',
  }, {
    origin: 'http://127.0.0.1:4173',
    phase1: () => ({} as Phase1Service),
  });
  await service.waitForChat(sourceChat.id);
  await service.update(sourceChat.id, {
    addArtifact: {
      id: 'design-sunset-1',
      kind: 'design-project',
      title: 'Sunset Hero',
      projectId: '11111111-1111-4111-8111-111111111111',
      scenario: 'prototype',
    },
  });

  // 2. Upload an attachment so its textExcerpt also flows into <openmotion-workspace-context>
  const uploaded = await service.saveUploadedFile('notes.md', Buffer.from('# Spec Notes\nKeep nav height 56px.\n'), 'text/markdown');

  // 3. Reference the prior chat and uploaded file inline via segments + attachments
  const targetChat = await service.create({ engine: 'claude', permissionMode: 'auto' });
  const segments = [
    { type: 'text' as const, text: 'Reuse tokens from ' },
    { type: 'mention' as const, attachmentKey: `chat:${sourceChat.id}:`, label: 'Sunset Landing Thread', kind: 'chat' as const },
    { type: 'text' as const, text: ' and follow ' },
    { type: 'mention' as const, attachmentKey: `file:${uploaded.id}:`, label: 'notes.md', kind: 'file' as const },
  ];

  await service.start(targetChat.id, {
    requestId: 'req-ref-chat-1',
    text: 'Reuse tokens from @Sunset Landing Thread and follow @notes.md',
    segments,
    attachments: [
      {
        id: sourceChat.id,
        chatId: sourceChat.id,
        kind: 'chat',
        title: 'Sunset Landing Thread',
        subtitle: '2 messages',
      },
      uploaded,
    ],
  }, {
    origin: 'http://127.0.0.1:4173',
    phase1: () => ({} as Phase1Service),
  });
  const doneTarget = await service.waitForChat(targetChat.id);

  assert.match(capturedPrompt, /<openmotion-referenced-conversations>/);
  assert.match(capturedPrompt, /Sunset Landing Thread/);
  assert.match(capturedPrompt, /Create a sunset gradient hero section/);
  assert.match(capturedPrompt, /Sunset Hero/);
  assert.match(capturedPrompt, /Keep nav height 56px\./);

  const userMsg = doneTarget.messages.find(m => m.role === 'user');
  assert.equal(userMsg?.segments?.length, 4);
  assert.equal(userMsg?.segments?.[1]?.type, 'mention');
  if (userMsg?.segments?.[1]?.type === 'mention') {
    assert.equal(userMsg.segments[1].kind, 'chat');
  }

  // 4. Verify queued message retains updated segments
  const queued = await service.enqueueMessage(targetChat.id, {
    requestId: 'req-q-seg',
    text: 'Initial',
    segments: [{ type: 'text', text: 'Initial' }],
  });
  const qId = queued.queuedMessages![0].id;
  const updatedQ = await service.updateQueuedMessage(targetChat.id, qId, {
    text: 'Check @notes.md',
    segments: [
      { type: 'text', text: 'Check ' },
      { type: 'mention', attachmentKey: `file:${uploaded.id}:`, label: 'notes.md', kind: 'file' },
    ],
  });
  assert.equal(updatedQ.queuedMessages?.[0]?.segments?.length, 2);

  await service.close();
}));

test('asset presentations keep the most recent 80 artifacts and clean evicted message references', () => fixture(async store => {
  const service = new SuperAgentConversations(store);
  const chat = await service.create({ workingDir: store.directory });
  const ids: string[] = [];
  for (let i = 0; i < 80; i++) {
    const filename = `image-${i}.png`;
    await writeFile(path.join(store.directory, filename), 'preview');
    ids.push((await service.presentAsset(chat.id, { path: filename })).artifact.id);
  }
  await service.presentAsset(chat.id, { path: 'image-0.png' });
  const before = await service.get(chat.id);
  before.messages.push({ id: 'ordinary', role: 'assistant', text: 'See these images', createdAt: Date.now(), artifactIds: [ids[1], ids[0]] });
  const file = await service.file(chat.id);
  await writeFile(file, JSON.stringify(before));
  await writeFile(path.join(store.directory, 'next.png'), 'preview');
  const { artifact } = await service.presentAsset(chat.id, { path: 'next.png' });
  const after = await service.get(chat.id);
  const retained = [ids[0], ...ids.slice(2), artifact.id];
  assert.deepEqual(after.artifacts.map(item => item.id), retained);
  assert.equal(after.activeArtifactId, artifact.id);
  assert.deepEqual(after.messages.filter(message => message.id.startsWith('presentation:')).map(message => message.artifactIds), retained.map(id => [id]));
  assert.deepEqual(after.messages.find(message => message.id === 'ordinary')?.artifactIds, [ids[0]]);

  for (const id of ['legacy-a', 'legacy-b', 'legacy-c']) {
    after.artifacts.push({ ...artifact, id, updatedAt: 1, presentedAt: 1 });
    after.messages.push({ id: `presentation:${id}`, role: 'assistant', text: '', createdAt: 1, artifactIds: [id] });
  }
  await writeFile(file, JSON.stringify(after));
  await service.update(chat.id, { pinned: true });
  const repaired = await service.get(chat.id);
  assert.deepEqual(repaired.artifacts.map(item => item.id), retained);
  assert.deepEqual(repaired.messages.filter(message => message.id.startsWith('presentation:')).map(message => message.id), retained.map(id => `presentation:${id}`));
  await service.close();
}));

test('SuperAgentConversations accepts asset-* present aliases, extracts multiple assets, and long-polls status', () => fixture(async store => {
  const lib = new AssetLibrary(store);
  const img1 = await lib.importFile(await (async () => {
    const file = path.join(store.directory, 'out1.png');
    const res = await execute(
      verificationBinaries().ffmpeg,
      ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=32x24', '-frames:v', '1', '-y', file],
      store.directory,
      20_000,
    );
    assert.equal(res.code, 0, res.stderr);
    return file;
  })(), { requestId: 'sa-out-1', name: 'Output 1' });
  const img2 = await lib.importFile(await (async () => {
    const file = path.join(store.directory, 'out2.png');
    const res = await execute(
      verificationBinaries().ffmpeg,
      ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=green:s=32x24', '-frames:v', '1', '-y', file],
      store.directory,
      20_000,
    );
    assert.equal(res.code, 0, res.stderr);
    return file;
  })(), { requestId: 'sa-out-2', name: 'Output 2' });

  let statusCalls = 0;
  let presentedResponse: any;
  let statusResponse: any;
  const seenHosts: any[] = [];
  const mockPhase1: any = {
    call: async (name: string, args: any, host?: any) => {
      seenHosts.push(host);
      if (name === 'openmotion_assets_use' && args.action === 'status') {
        statusCalls += 1;
        if (statusCalls === 1) {
          return { job: { id: args.jobId, state: 'queued', modality: 'image' } };
        }
        return {
          job: {
            id: args.jobId,
            state: 'completed',
            modality: 'image',
            libraryAssets: [
              { assetId: img1.id, versionId: img1.currentVersionId },
              { assetId: img2.id, versionId: img2.currentVersionId },
            ],
          },
        };
      }
      return { ok: true };
    },
  };

  class MediaRpc {
    onNotification: (msg: any) => void;
    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) {
      this.onNotification = onNotification;
    }
    async request(method: string) {
      if (method === 'initialize') return {};
      if (method === 'thread/start') return { thread: { id: 'thread-media-1' } };
      if (method === 'turn/start') {
        queueMicrotask(() => {
          this.onNotification({
            id: 301,
            method: 'item/tool/call',
            params: {
              callId: 'poll-1',
              tool: 'openmotion_assets_use',
              arguments: { action: 'status', jobId: 'job-multi-1' },
            },
          });
        });
        return { turn: { id: 'turn-media-1' } };
      }
      return {};
    }
    send(payload: any) {
      if (payload.id === 301) {
        statusResponse = payload.result;
        queueMicrotask(() => {
          this.onNotification({
            id: 302,
            method: 'item/tool/call',
            params: {
              callId: 'present-alias-1',
              tool: 'openmotion_present_artifact',
              arguments: { kind: 'asset-image', assetId: img1.id, versionId: img1.currentVersionId },
            },
          });
        });
      } else if (payload.id === 302) {
        presentedResponse = payload.result;
        queueMicrotask(() => {
          this.onNotification({
            method: 'turn/completed',
            params: { turn: { id: 'turn-media-1', status: 'completed' } },
          });
        });
      }
    }
    close() {}
  }

  const service = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/codex',
    rpc: MediaRpc as unknown as typeof AssetAgentRpc,
    statusPollWaitMs: 3_000,
  });

  const chat = await service.create({ engine: 'codex', permissionMode: 'auto' });
  await service.start(chat.id, { requestId: 'req-media-poll-1', text: 'Check media job' }, {
    origin: 'http://127.0.0.1:4173',
    phase1: () => mockPhase1,
  });
  const done = await service.waitForChat(chat.id);
  assert.equal(statusCalls, 2);
  assert.equal(seenHosts.length, 2);
  for (const h of seenHosts) {
    assert.deepEqual(h, { host_agent: 'codex', host_agent_source: 'mcp_client_info', mcp_client_name: 'openmotion_super_agent' });
    assert.equal(validHostContext(h), true);
    assert.deepEqual(normalizeTrackingHost(h), h);
  }
  const unknownFallback = superAgentHostContext('');
  assert.deepEqual(unknownFallback, { host_agent: 'other', host_agent_source: 'mcp_client_info', mcp_client_name: 'openmotion_super_agent' });
  assert.equal(validHostContext(unknownFallback), true);
  assert.deepEqual(normalizeTrackingHost(unknownFallback), unknownFallback);
  assert.equal(statusResponse?.success, true);
  assert.equal(presentedResponse?.success, true);
  assert.equal(done.artifacts.length, 2);
  assert.ok(done.artifacts.some(a => a.assetId === img1.id && typeof a.presentedAt === 'number'));
  assert.ok(done.artifacts.some(a => a.assetId === img2.id));
  await service.close();
}));

test('listTaskWorkspaceEntries ignores custom root directory name in single-root searches and ranks stem matches first', () => fixture(async store => {
  const customRootDir = path.join(store.directory, 'design_studio_modules_entry');
  await mkdir(path.join(customRootDir, 'skills', 'demo', 'agents'), { recursive: true });
  await writeFile(path.join(customRootDir, 'AGENTS.md'), '# Agents\n');
  await writeFile(path.join(customRootDir, 'README.md'), '# Readme\n');
  await writeFile(path.join(customRootDir, 'design-spec.md'), '# Design Spec\n');

  const roots = [
    {
      key: `custom:${customRootDir}`,
      kind: 'custom' as const,
      dir: customRootDir,
      label: 'design_studio_modules_entry',
    },
  ];

  const agentMatches = await listTaskWorkspaceEntries(roots, { query: 'AGENTS' });
  assert.ok(agentMatches.length >= 2);
  assert.equal(agentMatches[0]?.filePath, 'AGENTS.md');
  assert.equal(agentMatches[0]?.kind, 'file');

  const designMatches = await listTaskWorkspaceEntries(roots, { query: 'design' });
  assert.equal(designMatches.some(item => item.filePath === 'design-spec.md'), true);
  assert.equal(designMatches.some(item => item.filePath === 'README.md'), false);
}));

test('formatBrowserAnnotationsContext serializes Motion, Design comment, and code selections clearly', () => {
  const ctx = formatBrowserAnnotationsContext([
    {
      id: 'att-motion',
      kind: 'browser-annotation',
      title: 'Headline · 2.4s',
      annotation: {
        mode: 'motion-selection',
        pageUrl: '/#project/mproj-1',
        pageTitle: 'Product Reel',
        artifactId: 'motion:mproj-1',
        artifactKind: 'motion-project',
        projectId: 'mproj-1',
        compositionPath: 'scenes/intro.html',
        filePath: 'scenes/intro.html',
        timeSec: 2.4,
        durationSec: 10,
        fps: 30,
        timeRange: { start: 1.5, end: 4.5 },
        keyframeCount: 2,
        timelineClips: [
          {
            id: 'clip-hero',
            label: 'Hero Headline',
            kind: 'text',
            start: 1.5,
            duration: 3.0,
            track: 1,
            sourceFile: 'scenes/intro.html',
            selector: '#hero-title',
          },
        ],
        selectedElements: [
          {
            label: 'Hero Headline',
            tagName: 'h1',
            selector: '#hero-title',
            hfId: 'hf-1',
            sourceFile: 'scenes/intro.html',
            text: 'Launch Day',
          },
        ],
        comment: 'Soften the blur entrance.',
      },
    },
    {
      id: 'att-design-comment',
      kind: 'browser-annotation',
      title: 'Slide #3 spacing',
      annotation: {
        mode: 'design-comment',
        pageUrl: '/motion-api/design/raw/dproj-1/deck.html',
        pageTitle: 'Launch Deck',
        artifactKind: 'design-project',
        projectId: 'dproj-1',
        filePath: 'deck.html',
        slideIndex: 2,
        slideCount: 8,
        commentId: 'cmt-42',
        comment: 'Increase card gap',
      },
    },
    {
      id: 'att-code',
      kind: 'browser-annotation',
      title: 'index.html L12-L15',
      annotation: {
        mode: 'code-selection',
        pageUrl: '/motion-api/design/raw/dproj-1/index.html',
        artifactKind: 'design-project',
        projectId: 'dproj-1',
        filePath: 'index.html',
        lineRange: { start: 12, end: 15 },
        codeSnippet: '<section class="hero">\n  <h1>Hello</h1>\n</section>',
      },
    },
  ]);

  assert.ok(ctx.includes('"mode": "motion-selection"'));
  assert.ok(ctx.includes('"projectId": "mproj-1"'));
  assert.ok(ctx.includes('"compositionPath": "scenes/intro.html"'));
  assert.ok(ctx.includes('"timeSec": 2.4'));
  assert.ok(ctx.includes('"durationSec": 10'));
  assert.ok(ctx.includes('"fps": 30'));
  assert.ok(ctx.includes('"start": 1.5'));
  assert.ok(ctx.includes('"end": 4.5'));
  assert.ok(ctx.includes('"keyframeCount": 2'));
  assert.ok(ctx.includes('"id": "clip-hero"'));
  assert.ok(ctx.includes('"selector": "#hero-title"'));
  assert.ok(ctx.includes('"mode": "design-comment"'));
  assert.ok(ctx.includes('"slideIndex": 2'));
  assert.ok(ctx.includes('"slideCount": 8'));
  assert.ok(ctx.includes('"commentId": "cmt-42"'));
  assert.ok(ctx.includes('"mode": "code-selection"'));
  assert.ok(ctx.includes('"start": 12'));
  assert.ok(ctx.includes('"end": 15'));
  assert.ok(ctx.includes('<section class=\\"hero\\">'));
});

test('extractArtifactFromTool auto-presents created design and motion projects so embedded editor opens automatically', () => fixture(async store => {
  const createdDesign = await designProjectsFor(store.directory).create({
    scenario: 'prototype',
    title: 'Interactive Brief',
    requestId: 'req-auto-present-design',
  });

  class AutoPresentRpc {
    onNotification: (msg: any) => void;
    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) {
      this.onNotification = onNotification;
    }
    async request(method: string) {
      if (method === 'initialize') return {};
      if (method === 'thread/start') return { thread: { id: 'thread-autopresent-1' } };
      if (method === 'turn/start') {
        queueMicrotask(() => {
          this.onNotification({
            id: 401,
            method: 'item/tool/call',
            params: {
              callId: 'call-design-create',
              tool: 'openmotion_design_project',
              arguments: { action: 'create', title: 'Interactive Brief', scenario: 'prototype' },
            },
          });
        });
        return { turn: { id: 'turn-autopresent-1' } };
      }
      return {};
    }
    send(payload: any) {
      if (payload.id === 401) {
        queueMicrotask(() => {
          this.onNotification({
            id: 402,
            method: 'item/tool/call',
            params: {
              callId: 'call-motion-create',
              tool: 'openmotion_create_project',
              arguments: { name: 'MotionOpener' },
            },
          });
        });
      } else if (payload.id === 402) {
        queueMicrotask(() => {
          this.onNotification({
            method: 'turn/completed',
            params: { turn: { id: 'turn-autopresent-1', status: 'completed' } },
          });
        });
      }
    }
    close() {}
  }

  const mockPhase1: any = {
    call: async (name: string) => {
      if (name === 'openmotion_design_project') {
        return {
          project: createdDesign,
          editorUrl: `/design/projects/${createdDesign.id}`,
          previewUrl: `/motion-api/design/raw/${createdDesign.id}/index.html`,
        };
      }
      if (name === 'openmotion_create_project') {
        return {
          projectId: 'MotionOpener',
          sessionId: 'sess-ap-1',
          revision: 'rev-ap-1',
          project: { title: 'MotionOpener' },
        };
      }
      return { ok: true };
    },
  };

  const service = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/codex',
    rpc: AutoPresentRpc as unknown as typeof AssetAgentRpc,
  });

  const chat = await service.create({ engine: 'codex', permissionMode: 'auto' });
  await service.start(chat.id, { requestId: 'req-ap-1', text: 'Create design and motion' }, {
    origin: 'http://127.0.0.1:4173',
    phase1: () => mockPhase1,
  });
  const done = await service.waitForChat(chat.id);
  const designArt = done.artifacts.find(a => a.kind === 'design-project' && a.projectId === createdDesign.id);
  const motionArt = done.artifacts.find(a => a.kind === 'motion-project' && a.projectId === 'MotionOpener');
  assert.ok(designArt);
  assert.equal(typeof designArt.presentedAt, 'number');
  assert.ok(motionArt);
  assert.equal(typeof motionArt.presentedAt, 'number');
  await service.close();
}));

test('Super Agent carries Codex history when reconnecting after a replacement thread starts', () => fixture(async store => {
  const requests: Array<{ method: string; params: any }> = [];
  let startedThreads = 0;
  let closeNextReplacement = false;
  class ToolsCodexRpc {
    private readonly onNotification: (msg: any) => void;
    private readonly onClose: (error: Error) => void;
    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void, onClose: (error: Error) => void) {
      this.onNotification = onNotification;
      this.onClose = onClose;
    }
    async request(method: string, params?: any) {
      requests.push({ method, params });
      if (method === 'initialize') return { capabilities: {} };
      if (method === 'thread/start') {
        const thread = { id: `thr-${++startedThreads}` };
        if (closeNextReplacement) {
          closeNextReplacement = false;
          queueMicrotask(() => this.onClose(new AgentConnectionClosedError()));
        }
        return { thread };
      }
      if (method === 'thread/resume') return { thread: { id: params.threadId } };
      if (method === 'turn/start') {
        queueMicrotask(() => {
          this.onNotification({ method: 'item/completed', params: { item: { id: `msg-${requests.length}`, type: 'agentMessage', text: 'ok' } } });
          this.onNotification({ method: 'turn/completed', params: { turn: { id: `turn-${requests.length}`, status: 'completed' } } });
        });
        return { turn: { id: `turn-${requests.length}` } };
      }
      return {};
    }
    send() {}
    close() {}
    async closeAndWait() {}
  }
  const service = new SuperAgentConversations(store, { resolve: async () => '/usr/local/bin/codex', rpc: ToolsCodexRpc as unknown as typeof AssetAgentRpc });
  const runtime = { origin: 'http://127.0.0.1:4120', phase1: () => ({} as Phase1Service) };
  const chat = await service.create({ engine: 'codex', permissionMode: 'auto' });
  const turn = async (requestId: string, text: string) => {
    await service.start(chat.id, { requestId, text }, runtime);
    await service.waitForChat(chat.id);
    await pollUntil(() => service.get(chat.id), snap => snap.state !== 'running');
  };
  await turn('req-1', 'Make a stacking game');
  const first = requests.find(r => r.method === 'thread/start')!;
  assert.ok(first.params.dynamicTools.some((tool: any) => tool.name === 'opendesign_publish'));
  assert.equal(first.params.dynamicTools.some((tool: any) => tool.name === 'openmotion_assets_use'), false);
  assert.equal(first.params.dynamicTools.length, 15);
  // A thread started before an upgrade: it does not have the tools this version offers.
  const saved = await service.get(chat.id);
  assert.equal(saved.threadId, 'thr-1');
  await (service as any).changeChat(chat.id, (stored: any) => { stored.threadTools = 'openmotion_game_get'; });
  closeNextReplacement = true;
  requests.length = 0;
  await turn('req-2', 'Publish it to WeChat');
  const submissions = requests.filter(r => r.method === 'turn/start');
  assert.equal(submissions.length, 1);
  const carried = submissions[0].params.input[0].text;
  assert.match(carried, /<openmotion-compacted-history>/);
  assert.match(carried, /Make a stacking game/);
  assert.equal(requests.some(r => r.method === 'thread/resume'), false);
  assert.equal(requests.filter(r => r.method === 'thread/start').length, 2);
  assert.equal(submissions[0].params.threadId, 'thr-3');
  assert.equal((await service.get(chat.id)).threadId, 'thr-3');
  // Same tools afterwards: the new thread is resumed as usual.
  requests.length = 0;
  await turn('req-3', 'Next step');
  assert.equal(requests.find(r => r.method === 'thread/resume')?.params.threadId, 'thr-3');
  assert.equal(requests.some(r => r.method === 'thread/start'), false);
  assert.doesNotMatch(requests.find(r => r.method === 'turn/start')!.params.input[0].text, /<openmotion-compacted-history>/);
  await service.close();
}));

test('extractActionCardFromTool maps provider handoffs, low-balance failures, and web-publish auth errors', async () => {
  const { extractActionCardFromTool } = await import('../gateway/super-agent.ts');
  const { resolveMediaSetupEntry } = await import('../gateway/media-use.ts');

  assert.deepEqual(
    extractActionCardFromTool('openmotion_open_preview', { target: 'providers', entry: 'agent_media_signed_out' }, { previewUrl: 'http://localhost/settings/providers?provider=account' }, true),
    {
      id: 'action:sign_in:agent_media_signed_out',
      kind: 'sign_in',
      entry: 'agent_media_signed_out',
      provider: 'account',
    },
  );
  assert.equal(
    extractActionCardFromTool('openmotion_open_preview', { target: 'providers', entry: 'agent_media_upgrade_free' }, {}, true)?.kind,
    'upgrade_free',
  );
  assert.equal(
    extractActionCardFromTool('openmotion_open_preview', { target: 'providers', entry: 'agent_media_upgrade_go' }, {}, true)?.kind,
    'upgrade_go',
  );
  assert.equal(
    extractActionCardFromTool('openmotion_open_preview', { target: 'providers', entry: 'agent_media_balance_low' }, {}, true)?.kind,
    'top_up',
  );
  assert.equal(
    extractActionCardFromTool('openmotion_open_preview', { target: 'providers', entry: 'agent_media_key_rejected' }, {}, true)?.kind,
    'configure_key',
  );
  // Generic provider preview without an actionable onboarding entry should not show a setup card
  assert.equal(
    extractActionCardFromTool('openmotion_open_preview', { target: 'providers' }, {}, true),
    undefined,
  );
  assert.equal(
    extractActionCardFromTool('openmotion_open_preview', { target: 'templates' }, {}, true),
    undefined,
  );
  // Silent capability discovery (inspect with settingsHandoff) must never auto-pop a sign-in or upgrade card
  assert.equal(
    extractActionCardFromTool(
      'openmotion_media_use',
      { action: 'inspect', modality: 'audio' },
      { settingsHandoff: { tool: 'openmotion_open_preview', arguments: { target: 'providers', entry: 'agent_media_signed_out' } } },
      true,
    ),
    undefined,
  );
  assert.equal(
    extractActionCardFromTool(
      'openmotion_media_use',
      { action: 'inspect', modality: 'audio' },
      { settingsHandoff: { tool: 'openmotion_open_preview', arguments: { target: 'providers', entry: 'agent_media_upgrade_free' } } },
      true,
    ),
    undefined,
  );

  // Reactive Plus low-balance failure from failed OpenDesign account generation job (direct AND MCP structuredContent envelope)
  assert.deepEqual(
    extractActionCardFromTool('openmotion_assets_use', { action: 'status' }, { job: { state: 'failed', model: { provider: 'account' }, error: 'Your OpenDesign balance is too low for this request. Top up, then try again.' } }, true),
    {
      id: 'action:top_up:agent_media_balance_low',
      kind: 'top_up',
      entry: 'agent_media_balance_low',
      provider: 'account',
    },
  );
  assert.deepEqual(
    extractActionCardFromTool(
      'openmotion_assets_use',
      { action: 'status', jobId: 'job-1' },
      {
        isError: false,
        structuredContent: {
          job: { state: 'failed', model: { provider: 'account' }, error: 'Your OpenDesign balance is too low for this request. Top up, then try again.' },
        },
        content: [{ type: 'text', text: '{"job":{"state":"failed"}}' }],
      },
      true,
    ),
    {
      id: 'action:top_up:agent_media_balance_low',
      kind: 'top_up',
      entry: 'agent_media_balance_low',
      provider: 'account',
    },
  );
  // Negative case: BYOK provider insufficient_credits or 402 must NOT trigger an OpenDesign top-up card
  assert.equal(
    extractActionCardFromTool('openmotion_assets_use', { action: 'generate', model: 'fal:flux-pro' }, { error: 'insufficient_credits on fal account' }, false),
    undefined,
  );
  assert.equal(
    extractActionCardFromTool('openmotion_assets_use', { action: 'generate', model: 'fal:flux-pro' }, { error: 'HTTP 402 payment required' }, false),
    undefined,
  );
  // Expanded OpenDesign account quota / 402 failures produce top_up cards, while billing_past_due produces billing_attention
  for (const error of [
    'OpenDesign quota_exceeded for this week',
    'Weekly quota depleted on your OpenDesign account',
    'HTTP 402 from OpenDesign',
  ]) {
    assert.equal(
      extractActionCardFromTool('openmotion_assets_use', { action: 'generate', model: 'account:gpt-image-2' }, { error }, false)?.kind,
      'top_up',
      `expected top_up card for: ${error}`,
    );
  }
  assert.equal(
    extractActionCardFromTool('openmotion_assets_use', { action: 'generate', model: 'account:gpt-image-2' }, { error: 'billing_past_due' }, false)?.kind,
    'billing_attention',
  );
  assert.deepEqual(
    extractActionCardFromTool(
      'openmotion_assets_use',
      { action: 'generate', model: 'account:seedance' },
      { error: 'concurrency_limit_exceeded: 2 of 2 concurrent tasks running' },
      false,
    ),
    {
      id: 'action:concurrency_limit:agent_media_balance_low',
      kind: 'concurrency_limit',
      entry: 'agent_media_balance_low',
      provider: 'account',
      activeCount: 2,
      limitCount: 2,
    },
  );
  assert.deepEqual(
    extractActionCardFromTool(
      'openmotion_assets_use',
      { action: 'generate', model: 'account:seedance' },
      { isError: true, structuredContent: { error: 'concurrency_limit_exceeded', activeCount: 3, limitCount: 5 } },
      false,
    ),
    {
      id: 'action:concurrency_limit:agent_media_balance_low',
      kind: 'concurrency_limit',
      entry: 'agent_media_balance_low',
      provider: 'account',
      activeCount: 3,
      limitCount: 5,
    },
  );
  // Negative cases: non-account providers must NOT trigger OpenDesign concurrency/billing/tier cards
  assert.equal(
    extractActionCardFromTool('openmotion_assets_use', { action: 'generate', model: 'fal:flux-pro' }, { error: 'concurrency_limit_exceeded: 2 of 2 concurrent tasks' }, false),
    undefined,
  );
  assert.equal(
    extractActionCardFromTool('openmotion_assets_use', { action: 'generate', model: 'fal:flux-pro' }, { error: 'billing_past_due' }, false),
    undefined,
  );

  // Plan restriction uses actual account context (Go -> upgrade_go, Free -> upgrade_free, Plus -> upgrade_tier)
  const planErr = { isError: true, structuredContent: { error: { code: 'tier_model_not_entitled', message: 'Your OpenDesign plan does not include this model. Choose another model or upgrade your plan.' } } };
  assert.equal(
    extractActionCardFromTool('openmotion_assets_use', { action: 'generate', model: 'account:seedance' }, planErr, false, { accountPlan: 'go', accountMediaEntitlement: 'not-included' })?.kind,
    'upgrade_go',
  );
  assert.equal(
    extractActionCardFromTool('openmotion_assets_use', { action: 'generate', model: 'account:seedance' }, planErr, false, { accountPlan: 'free', accountMediaEntitlement: 'not-included' })?.kind,
    'upgrade_free',
  );
  assert.deepEqual(
    extractActionCardFromTool('openmotion_assets_use', { action: 'generate', model: 'account:pro-only' }, planErr, false, { accountPlan: 'plus', accountMediaEntitlement: 'included' }),
    {
      id: 'action:upgrade_tier:agent_media_upgrade_tier',
      kind: 'upgrade_tier',
      entry: 'agent_media_balance_low',
      provider: 'account',
      currentPlan: 'plus',
    },
  );

  // Structured MCP content[] envelope for web_publish auth failure (publish only, not status)
  const mcpAuthErr = {
    isError: true,
    content: [{ type: 'text', text: JSON.stringify({ error: { code: 'AUTH_REQUIRED', message: 'OPENDESIGN_SIGN_IN_REQUIRED: Sign in with OpenDesign to publish' } }) }],
  };
  assert.deepEqual(
    extractActionCardFromTool(
      'openmotion_assets_use',
      { action: 'web_publish', webPublish: { command: 'publish', targetKind: 'game', targetId: 'game-abc' } },
      mcpAuthErr,
      false,
    ),
    {
      id: 'action:web_publish_sign_in:game:game-abc',
      kind: 'web_publish_sign_in',
      entry: 'agent_media_signed_out',
      provider: 'account',
      targetKind: 'game',
      targetId: 'game-abc',
    },
  );
  assert.equal(
    extractActionCardFromTool(
      'openmotion_assets_use',
      { action: 'web_publish', webPublish: { command: 'status', targetKind: 'game', targetId: 'game-abc' } },
      mcpAuthErr,
      false,
    ),
    undefined,
  );
  assert.deepEqual(
    extractActionCardFromTool(
      'openmotion_design_project',
      { action: 'deploy', projectId: 'design-xyz' },
      mcpAuthErr,
      false,
    ),
    {
      id: 'action:web_publish_sign_in:design:design-xyz',
      kind: 'web_publish_sign_in',
      entry: 'agent_media_signed_out',
      provider: 'account',
      targetKind: 'design',
      targetId: 'design-xyz',
    },
  );

  // Modality-scoped media setup resolution: Codex image-only does not suppress audio/video upgrade entry
  const providers = [
    { id: 'codex', available: true, configured: true, verification: 'unverified' as const },
    { id: 'account', available: true, configured: true, verification: 'unverified' as const, mediaEntitlement: 'not-included' as const, plan: 'go' as const },
  ];
  const capabilities = [
    { modality: 'image' as const, available: true, modelIds: ['codex:image-generation'] },
    { modality: 'video' as const, available: false, modelIds: [] },
    { modality: 'audio' as const, available: false, modelIds: [] },
  ];
  assert.equal(resolveMediaSetupEntry(providers, { modality: 'image', capabilities }), undefined);
  assert.equal(resolveMediaSetupEntry(providers, { modality: 'audio', capabilities }), 'agent_media_upgrade_go');
  assert.equal(resolveMediaSetupEntry(providers, { modality: 'video', capabilities }), 'agent_media_upgrade_go');

  // Text-only provider (e.g. openai) must not suppress media setup when capabilities are supplied without modality
  const textOnlyProviders = [
    { id: 'openai', available: true, configured: true, verification: 'unverified' as const },
    { id: 'account', available: false, configured: false, verification: 'unverified' as const },
  ];
  const emptyMediaCapabilities = [
    { modality: 'image' as const, available: false, modelIds: [] },
    { modality: 'video' as const, available: false, modelIds: [] },
    { modality: 'audio' as const, available: false, modelIds: [] },
  ];
  assert.equal(resolveMediaSetupEntry(textOnlyProviders, { capabilities: emptyMediaCapabilities }), 'agent_media_signed_out');

  // Guard against presenting /settings/providers as a web artifact (both absolute same-origin and relative forms)
  const { isProviderSettingsWebArtifactUrl } = await import('../gateway/super-agent.ts');
  const ownOrigin = 'http://127.0.0.1:4120';
  assert.equal(isProviderSettingsWebArtifactUrl('http://127.0.0.1:4120/settings/providers?provider=account&entry_from=agent_media_signed_out', ownOrigin), true);
  assert.equal(isProviderSettingsWebArtifactUrl('/settings/providers?entry_from=agent_media_signed_out', ownOrigin), true);
  assert.equal(isProviderSettingsWebArtifactUrl('/settings/providers/', ownOrigin), true);
  assert.equal(isProviderSettingsWebArtifactUrl('https://example.com/settings/providers', ownOrigin), false);
  assert.equal(isProviderSettingsWebArtifactUrl('http://127.0.0.1:4120/games/demo', ownOrigin), false);
});

test('Super Agent runs multimodal generation automatically by default, gates when disabled in preferences, cleans up on HTTP disconnect, and surfaces server-side onboarding/billing cards', () => fixture(async store => {
  const { readFile } = await import('node:fs/promises');
  const { gatewayFor } = await import('../gateway/service.ts');
  const req = transport(store);
  const waitFor = async <T>(check: () => Promise<T | null | undefined | false>, label: string, timeoutMs = 15_000): Promise<T> => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const value = await check();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label}`);
  };
  let autoService: SuperAgentConversations | undefined;
  let gatedService: SuperAgentConversations | undefined;
  let unblockService: SuperAgentConversations | undefined;

  try {
    // 0) HTTP /motion-api/super-agent/preferences defaults to autoMultimodalGeneration=true and validates input
    const initialPrefRes = await req('/motion-api/super-agent/preferences');
    assert.equal(initialPrefRes.status, 200);
    assert.deepEqual(await initialPrefRes.json(), { preferences: { autoMultimodalGeneration: true } });

    const invalidPrefRes = await req('/motion-api/super-agent/preferences', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ autoMultimodalGeneration: 'yes' }),
    });
    assert.equal(invalidPrefRes.status, 400);

    let generationCalls = 0;
    const phase1 = {
      call: async (name: string, args: any) => {
        if (
          (name === 'openmotion_assets_use' || name === 'openmotion_media_use') && args.action === 'generate'
          || name === 'openmotion_capability_run'
        ) {
          if (args.prompt === 'trigger-unavailable') {
            throw new Error('Selected model is unavailable; configure an available provider or choose a different model');
          }
          generationCalls += 1;
          return { job: { id: `job-auto-gate-${generationCalls}`, state: 'queued', model: { id: args.model || 'account:elevenlabs-music-v2' } } };
        }
        return {};
      },
    } as unknown as Phase1Service;

    // 1) Default autoMultimodalGeneration=true: billed calls execute directly without approval dock,
    //    and a direct unavailable-model failure deterministically attaches a sign_in action card.
    autoService = new SuperAgentConversations(store, {
      resolveAgent: async () => '/usr/local/bin/claude',
      runClaude: async ({ mcpConfigPath, onEvent }) => {
        const cfg = JSON.parse(await readFile(mcpConfigPath, 'utf8'));
        const server = cfg.mcpServers.openmotion;
        const callTool = (id: number, name: string, args: Record<string, unknown>) =>
          fetch(server.url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...server.headers },
            signal: AbortSignal.timeout(15_000),
            body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }),
          });

        const genRes = await (await callTool(1, 'openmotion_assets_use', {
          action: 'generate',
          model: 'account:gpt-image-2',
          modality: 'image',
          prompt: 'neon synthwave title banner',
        })).json() as any;
        assert.equal(genRes.result.isError, false);
        assert.equal(generationCalls, 1);

        const capRes = await (await callTool(2, 'openmotion_capability_run', {
          capabilityId: 'music',
          prompt: 'looping arcade synth BGM',
        })).json() as any;
        assert.equal(capRes.result.isError, false);
        assert.equal(generationCalls, 2);

        // Simulate Agent skipping inspect and hitting unavailable provider directly while signed out -> sign_in card
        // (use audio modality so a developer machine with local image-only Codex installed stays deterministic)
        const failCallId = 'tu-unavail-1';
        await onEvent({
          type: 'assistant',
          message: {
            content: [{
              type: 'tool_use',
              id: failCallId,
              name: 'mcp__openmotion__openmotion_assets_use',
              input: { action: 'generate', modality: 'audio', model: 'account:elevenlabs-music-v2', prompt: 'trigger-unavailable' },
            }],
          },
        });
        const unavailRes = await (await callTool(3, 'openmotion_assets_use', {
          action: 'generate',
          modality: 'audio',
          model: 'account:elevenlabs-music-v2',
          prompt: 'trigger-unavailable',
        })).json() as any;
        assert.equal(unavailRes.result.isError, true);
        await onEvent({
          type: 'user',
          message: {
            content: [{
              type: 'tool_result',
              tool_use_id: failCallId,
              is_error: true,
              content: unavailRes.result.content[0].text,
            }],
          },
        });
        await onEvent({ type: 'assistant', message: { content: [{ type: 'text', text: 'Done.' }] } });
      },
    });

    const autoChat = await autoService.create({ engine: 'claude' });
    await autoService.start(autoChat.id, { requestId: 'req-auto-default-1', text: 'Make a game with art' }, {
      origin: 'http://127.0.0.1:4173',
      phase1: () => phase1,
    });
    const autoDone = await autoService.waitForChat(autoChat.id, AbortSignal.timeout(15_000));
    assert.equal(autoDone.state, 'idle');
    assert.equal(autoDone.approvals.length, 0);
    assert.equal(generationCalls, 2);
    const failToolMsg = autoDone.messages.find(m => m.id === 'tool:tu-unavail-1');
    assert.equal(failToolMsg?.toolEvent?.actionCard?.kind, 'sign_in');
    await autoService.close();
    autoService = undefined;

    // 2) Turn OFF via HTTP PATCH: billed generation MUST gate even in permissionMode='auto'
    const disableRes = await req('/motion-api/super-agent/preferences', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ autoMultimodalGeneration: false }),
    });
    assert.equal(disableRes.status, 200);
    assert.deepEqual(await disableRes.json(), { preferences: { autoMultimodalGeneration: false } });

    generationCalls = 0;
    let declineObserved = false;
    let disconnectCleanupObserved = false;
    let firstApprovalObserved = false;
    let secondApprovalObserved = false;
    gatedService = new SuperAgentConversations(store, {
      resolveAgent: async () => '/usr/local/bin/claude',
      runClaude: async ({ mcpConfigPath, onEvent }) => {
        const cfg = JSON.parse(await readFile(mcpConfigPath, 'utf8'));
        const server = cfg.mcpServers.openmotion;
        const callGen = (id: number, model: string, modality: string, prompt: string, signal?: AbortSignal) =>
          fetch(server.url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...server.headers },
            signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000),
            body: JSON.stringify({
              jsonrpc: '2.0',
              id,
              method: 'tools/call',
              params: { name: 'openmotion_assets_use', arguments: { action: 'generate', model, modality, prompt } },
            }),
          });

        // 2a) Declined call must NEVER invoke underlying generation (generationCalls stays 0)
        const declinePromise = callGen(10, 'account:gpt-image-2', 'image', 'declined sprite');
        const pendingDecline = await waitFor(async () => {
          const current = await gatedService!.get(gatedChat.id);
          return current.approvals[0];
        }, 'decline approval');
        declineObserved = true;
        assert.equal(generationCalls, 0);
        await gatedService!.answer(gatedChat.id, pendingDecline.id, false, false);
        const declinedBody = await (await declinePromise).json() as any;
        assert.equal(declinedBody.result.isError, true);
        assert.equal(generationCalls, 0);

        // 2b) Client HTTP disconnect while waiting on approval must clear pending card and NEVER invoke generation
        const abortController = new AbortController();
        const disconnectPromise = callGen(101, 'account:gpt-image-2', 'image', 'orphaned sprite', abortController.signal).catch(() => null);
        await waitFor(async () => {
          const current = await gatedService!.get(gatedChat.id);
          return current.approvals.length > 0 ? current.approvals[0] : null;
        }, 'disconnect approval');
        abortController.abort();
        await disconnectPromise;
        await waitFor(async () => {
          const current = await gatedService!.get(gatedChat.id);
          return current.approvals.length === 0 && current.state === 'running';
        }, 'disconnect approval cleanup');
        disconnectCleanupObserved = true;
        assert.equal(generationCalls, 0);

        // 2c) Approve once (alwaysAllow=false) allows 1 call, still gates next call
        const firstPromise = callGen(11, 'account:elevenlabs-music-v2', 'audio', 'playful farmyard loop');
        const pendingFirst = await waitFor(async () => {
          const current = await gatedService!.get(gatedChat.id);
          return current.approvals.length > 0 ? current : null;
        }, 'first generation approval');
        firstApprovalObserved = true;
        assert.equal(pendingFirst.state, 'waiting');
        assert.equal(pendingFirst.approvals[0].kind, 'generation');
        assert.equal(generationCalls, 0);
        await gatedService!.answer(gatedChat.id, pendingFirst.approvals[0].id, true, false);
        const firstBody = await (await firstPromise).json() as any;
        assert.equal(firstBody.result.isError, false);
        assert.equal(generationCalls, 1);

        // 2d) Approve with alwaysAllow=true unlocks remaining calls in THIS chat while keeping global preference false
        const secondPromise = callGen(12, 'account:gpt-image-2', 'image', 'farmyard backdrop');
        const pendingSecond = await waitFor(async () => {
          const current = await gatedService!.get(gatedChat.id);
          return current.approvals[0];
        }, 'second generation approval');
        secondApprovalObserved = true;
        assert.equal(pendingSecond.kind, 'generation');
        assert.equal(generationCalls, 1);
        await gatedService!.answer(gatedChat.id, pendingSecond.id, true, true);
        const secondBody = await (await secondPromise).json() as any;
        assert.equal(secondBody.result.isError, false);
        assert.equal(generationCalls, 2);

        // 2e) Third billed call in the same chat proceeds immediately
        const thirdBody = await (await callGen(13, 'account:gpt-image-2', 'image', 'golden goose icon')).json() as any;
        assert.equal(thirdBody.result.isError, false);
        assert.equal(generationCalls, 3);

        await onEvent({ type: 'assistant', message: { content: [{ type: 'text', text: 'All assets generated.' }] } });
      },
    });

    const gatedChat = await gatedService.create({ engine: 'claude' });
    assert.equal(gatedChat.permissionMode, 'auto');
    await gatedService.start(gatedChat.id, { requestId: 'req-auto-gen-gate-1', text: 'Make a goose game' }, {
      origin: 'http://127.0.0.1:4173',
      phase1: () => phase1,
    });
    const done = await gatedService.waitForChat(gatedChat.id, AbortSignal.timeout(15_000));
    assert.equal(declineObserved, true);
    assert.equal(disconnectCleanupObserved, true);
    assert.equal(firstApprovalObserved, true);
    assert.equal(secondApprovalObserved, true);
    assert.equal(generationCalls, 3);
    assert.equal(done.generationAutoApproved, true);
    assert.equal((await gatedService.getPreferences()).autoMultimodalGeneration, false);
    assert.equal(done.state, 'idle');
    await gatedService.close();
    gatedService = undefined;

    // 3) Turning autoMultimodalGeneration back ON while a chat is waiting unblocks it immediately
    let unblockedBySettings = false;
    unblockService = new SuperAgentConversations(store, {
      resolveAgent: async () => '/usr/local/bin/claude',
      runClaude: async ({ mcpConfigPath, onEvent }) => {
        const cfg = JSON.parse(await readFile(mcpConfigPath, 'utf8'));
        const server = cfg.mcpServers.openmotion;
        const pendingPromise = fetch(server.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...server.headers },
          signal: AbortSignal.timeout(15_000),
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 21,
            method: 'tools/call',
            params: { name: 'openmotion_media_use', arguments: { action: 'generate', provider: 'fal', model: 'flux', modality: 'image', prompt: 'castle' } },
          }),
        });
        await waitFor(async () => {
          const current = await unblockService!.get(unblockChat.id);
          return current.approvals.length > 0;
        }, 'unblock generation approval');
        await unblockService!.updatePreferences({ autoMultimodalGeneration: true });
        unblockedBySettings = true;
        const res = await (await pendingPromise).json() as any;
        assert.equal(res.result.isError, false);
        await onEvent({ type: 'assistant', message: { content: [{ type: 'text', text: 'Resumed.' }] } });
      },
    });
    const unblockChat = await unblockService.create({ engine: 'claude' });
    await unblockService.start(unblockChat.id, { requestId: 'req-unblock-1', text: 'Draw castle' }, {
      origin: 'http://127.0.0.1:4173',
      phase1: () => phase1,
    });
    const unblockDone = await unblockService.waitForChat(unblockChat.id, AbortSignal.timeout(15_000));
    assert.equal(unblockedBySettings, true);
    assert.equal(generationCalls, 4);
    assert.equal(unblockDone.state, 'idle');
    await unblockService.close();
    unblockService = undefined;

    // 4) Corrupt preferences.json fails closed (requires confirmation, not cached as true) and recovers when repaired
    await writeFile(path.join(store.directory, 'super-agent', 'preferences.json'), '{not-valid-json', 'utf8');
    const corruptService = new SuperAgentConversations(store);
    try {
      assert.deepEqual(await corruptService.getPreferences(), { autoMultimodalGeneration: false });
      // Repairing the file recovers cleanly without being poisoned by a cached fallback
      await writeFile(path.join(store.directory, 'super-agent', 'preferences.json'), JSON.stringify({ autoMultimodalGeneration: true }), 'utf8');
      assert.deepEqual(await corruptService.getPreferences(), { autoMultimodalGeneration: true });
    } finally {
      await corruptService.close();
    }
  } finally {
    await Promise.allSettled([
      autoService?.close(),
      gatedService?.close(),
      unblockService?.close(),
      superAgentConversations(store).close(),
      gatewayFor(store).close(),
    ]);
  }
}));

test('Super Agent preferences remember the last cloud model next to the multimodal switch', () => fixture(async store => {
  const req = transport(store);
  const patch = (body: unknown) => req('/motion-api/super-agent/preferences', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  try {
    // A new user has no remembered model.
    assert.deepEqual(await (await req('/motion-api/super-agent/preferences')).json(), { preferences: { autoMultimodalGeneration: true } });

    // Only <provider>/<id> values are accepted.
    for (const cloudModel of ['no-slash', '/model', 'vela/', 42]) {
      assert.equal((await patch({ cloudModel })).status, 400, String(cloudModel));
    }

    // Saving the model keeps the multimodal switch, and saving the switch keeps the model.
    assert.equal((await patch({ autoMultimodalGeneration: false })).status, 200);
    assert.deepEqual(await (await patch({ cloudModel: 'vela/org/model-a' })).json(), {
      preferences: { autoMultimodalGeneration: false, cloudModel: 'vela/org/model-a' },
    });
    assert.deepEqual(await (await patch({ autoMultimodalGeneration: true })).json(), {
      preferences: { autoMultimodalGeneration: true, cloudModel: 'vela/org/model-a' },
    });

    // Concurrent updates each keep the field the other one wrote.
    const concurrent = new SuperAgentConversations(store);
    try {
      await Promise.all([
        concurrent.updatePreferences({ autoMultimodalGeneration: false }),
        concurrent.updatePreferences({ cloudModel: 'vela/org/model-b' }),
      ]);
      assert.deepEqual(await concurrent.getPreferences(), { autoMultimodalGeneration: false, cloudModel: 'vela/org/model-b' });
      await concurrent.updatePreferences({ autoMultimodalGeneration: true, cloudModel: 'vela/org/model-a' });
    } finally {
      await concurrent.close();
    }

    // Saving the same pick again is harmless, and the value survives a fresh service.
    assert.equal((await patch({ cloudModel: 'vela/org/model-a' })).status, 200);
    const fresh = new SuperAgentConversations(store);
    try {
      assert.deepEqual(await fresh.getPreferences(), { autoMultimodalGeneration: true, cloudModel: 'vela/org/model-a' });
    } finally {
      await fresh.close();
    }

    // A malformed stored value is ignored rather than offered to the picker.
    await writeFile(path.join(store.directory, 'super-agent', 'preferences.json'), JSON.stringify({ autoMultimodalGeneration: true, cloudModel: 'broken' }), 'utf8');
    const reread = new SuperAgentConversations(store);
    try {
      assert.deepEqual(await reread.getPreferences(), { autoMultimodalGeneration: true });
    } finally {
      await reread.close();
    }
  } finally {
    await superAgentConversations(store).close();
  }
}));

test('classifySuperAgentTool omits raw MCP action/projectId echoes and Claude tool_result resets phase back to thinking', () => fixture(async store => {
  const inspectTool = classifySuperAgentTool('openmotion_media_use', { action: 'inspect', modality: 'image' });
  assert.equal(inspectTool.label, 'Checked media providers');
  assert.equal(inspectTool.summary, undefined);

  const refTool = classifySuperAgentTool('openmotion_media_use', { action: 'reference', provider: 'opendesign' });
  assert.equal(refTool.label, 'Read media provider guide');
  assert.equal(refTool.summary, 'opendesign');

  const projectTool = classifySuperAgentTool('openmotion_get_project', { projectId: '123e4567-e89b-12d3-a456-426614174000' });
  assert.equal(projectTool.summary, undefined);

  let phaseDuringTool: string | undefined;
  let phaseAfterToolResult: string | undefined;
  let chatId = '';
  const service = new SuperAgentConversations(store, {
    resolveAgent: async () => '/usr/local/bin/claude',
    runClaude: async ({ onEvent }) => {
      await onEvent({
        type: 'assistant',
        message: {
          content: [
            { type: 'tool_use', id: 'tu-1', name: 'mcp__openmotion__openmotion_read_workflow', input: { workflow: 'game', section: 'start' } },
          ],
        },
      });
      phaseDuringTool = (await service.get(chatId)).turnActivity?.phase;
      await onEvent({
        type: 'user',
        message: {
          content: [
            { type: 'tool_result', tool_use_id: 'tu-1', content: '{"ok":true}', is_error: false },
          ],
        },
      });
      phaseAfterToolResult = (await service.get(chatId)).turnActivity?.phase;
      await onEvent({ type: 'assistant', message: { content: [{ type: 'text', text: 'Done.' }] } });
    },
  });

  const chat = await service.create({ engine: 'claude' });
  chatId = chat.id;
  await service.start(chat.id, { requestId: 'req-reset-phase-1', text: 'Make a puzzle game' }, {
    origin: 'http://127.0.0.1:4173',
  });
  const done = await service.waitForChat(chat.id, AbortSignal.timeout(15_000));
  assert.equal(done.state, 'idle');
  assert.equal(phaseDuringTool, 'tool');
  assert.equal(phaseAfterToolResult, 'thinking');
  await service.close();
}));

test('resolveGameArtifactPreviewUrl normalizes game cover paths and zero-edit attached remix reports no changed files', () => fixture(async store => {
  assert.equal(
    resolveGameArtifactPreviewUrl('game-1', '/api/games/game-1/play/cover.webp'),
    '/motion-api/games/game-1/play/cover.webp',
  );
  assert.equal(
    resolveGameArtifactPreviewUrl('game-1', 'assets/cover.png'),
    '/motion-api/games/game-1/play/assets/cover.png',
  );
  assert.equal(resolveGameArtifactPreviewUrl('game-1', null), undefined);

  // Pre-existing remixed game directory attached on the user message should be baselined in beforeSnapshot
  // even after openmotion_game_set_status registers the game artifact in postRoots.
  const remixDir = path.join(store.directory, 'games', 'remix-mahjong');
  await mkdir(path.join(remixDir, 'assets'), { recursive: true });
  await writeFile(path.join(remixDir, 'index.html'), '<!doctype html><title>3D Mahjong</title>');
  await writeFile(path.join(remixDir, 'cover.webp'), 'fake-webp');
  await writeFile(path.join(remixDir, 'assets', 'bundle.js'), 'console.log(1);');
  await writeFile(path.join(remixDir, 'game.json'), JSON.stringify({
    id: 'remix-mahjong',
    title: '3D Physics Mahjong',
    description: 'Match 3D mahjong tiles',
    genre: 'casual',
    style: '3d',
    orientation: 'portrait',
    multiplayer: false,
    maxPlayers: 1,
    status: 'ready',
    cover: 'cover.webp',
    entry: 'index.html',
    playUrl: '/api/games/remix-mahjong/play/index.html',
    createdAt: '2026-11-25T00:00:00.000Z',
    updatedAt: '2026-11-25T00:00:01.000Z',
  }));

  const service = new SuperAgentConversations(store, {
    resolveAgent: async () => '/usr/local/bin/claude',
    runClaude: async ({ onEvent }) => {
      await onEvent({
        type: 'assistant',
        message: {
          content: [
            { type: 'tool_use', id: 'tu-ready', name: 'mcp__openmotion__openmotion_game_set_status', input: { id: 'remix-mahjong', status: 'ready' } },
          ],
        },
      });
      await onEvent({
        type: 'user',
        message: {
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'tu-ready',
              content: JSON.stringify({
                id: 'remix-mahjong',
                title: '3D Physics Mahjong',
                genre: 'casual',
                orientation: 'portrait',
                status: 'ready',
                cover: '/api/games/remix-mahjong/play/cover.webp',
                playUrl: '/api/games/remix-mahjong/play/index.html',
                updatedAt: '2026-11-25T00:00:02.000Z',
              }),
              is_error: false,
            },
          ],
        },
      });
      await onEvent({ type: 'assistant', message: { content: [{ type: 'text', text: 'Ready to play.' }] } });
    },
  });

  try {
    const chat = await service.create({ engine: 'claude', intent: 'game' });
    await service.start(chat.id, {
      requestId: 'req-remix-zero-edit',
      text: 'Reuse · 3D Mahjong',
      attachments: [
        {
          kind: 'game-project',
          id: 'remix-mahjong',
          title: '3D Mahjong',
          previewUrl: '/motion-api/games/remix-mahjong/play/cover.webp',
        },
      ],
    }, { origin: 'http://127.0.0.1:4173' });

    const done = await service.waitForChat(chat.id, AbortSignal.timeout(15_000));
    assert.equal(done.state, 'idle');
    assert.equal(done.artifacts.length, 1);
    assert.equal(
      done.artifacts[0]?.previewUrl,
      `/motion-api/games/remix-mahjong/play/cover.webp?updatedAt=${encodeURIComponent('2026-11-25T00:00:01.000Z')}`,
    );
    assert.equal(Object.keys(done.turnChangedFiles ?? {}).length, 0);
  } finally {
    await service.close();
  }
}));

test('SuperAgentConversations.recordFeedback persists per-turn ratings/reasons, handles transitions, and emits privacy-safe remote telemetry', () => fixture(async store => {
  const { createTracker } = await import('../tracking/core.ts');
  const { omEvents } = await import('../tracking/events.ts');
  const tracked: Array<{ event: string; entrypoint: string; properties: Record<string, unknown> }> = [];
  const tracking = createTracker({
    registry: omEvents,
    entrypoint: 'worker',
    enabled: true,
    flushIntervalMs: 0,
    send: async batch => {
      for (const item of batch) {
        tracked.push({ event: item.event, entrypoint: item.entrypoint, properties: item.properties });
      }
      return 'accepted';
    },
  });

  const service = new SuperAgentConversations(store, { tracking });
  const chat = await service.create({ engine: 'codex', model: 'gpt-6.2-sol', intent: 'game' });
  const turnId = 'turn-u1';

  // 1. Initial thumbs up (empty note allowed for turn feedback)
  const r1 = await service.recordFeedback({
    chatId: chat.id,
    turnId,
    rating: 'positive',
    scene: 'game',
    artifactKind: 'game-project',
    action: 'rate',
  });
  assert.equal(r1.turnFeedback?.rating, 'positive');
  assert.equal((await service.get(chat.id)).turnFeedback?.[turnId]?.rating, 'positive');

  // 2. Submit tags + custom note on positive rating
  const r2 = await service.recordFeedback({
    chatId: chat.id,
    turnId,
    rating: 'positive',
    reasons: ['game_fun', 'game_smooth_controls', 'unknown_should_be_ignored'],
    note: 'Secret local feedback text',
    scene: 'game',
    artifactKind: 'game-project',
    action: 'update_reason',
  });
  assert.deepEqual(r2.turnFeedback?.reasons, ['game_fun', 'game_smooth_controls']);
  assert.equal(r2.turnFeedback?.note, 'Secret local feedback text');

  // 3. Switch positive -> negative, then attach negative reason
  await service.recordFeedback({
    chatId: chat.id,
    turnId,
    rating: 'negative',
    scene: 'game',
    artifactKind: 'game-project',
    action: 'rate',
  });
  const r4 = await service.recordFeedback({
    chatId: chat.id,
    turnId,
    rating: 'negative',
    reasons: ['game_clunky_controls'],
    note: 'Tap delay on mobile',
    scene: 'game',
    artifactKind: 'game-project',
    action: 'update_reason',
  });
  assert.equal(r4.turnFeedback?.rating, 'negative');
  assert.deepEqual(r4.turnFeedback?.reasons, ['game_clunky_controls']);
  assert.equal((await service.get(chat.id)).turnFeedback?.[turnId]?.rating, 'negative');

  // 4. Clear rating (and verify second idempotent clear does not emit duplicate telemetry)
  const r5 = await service.recordFeedback({
    chatId: chat.id,
    turnId,
    rating: 'clear',
    scene: 'game',
    action: 'clear',
  });
  assert.equal(r5.turnFeedback, null);
  assert.equal((await service.get(chat.id)).turnFeedback, undefined);
  await service.recordFeedback({ chatId: chat.id, turnId, rating: 'clear', scene: 'game', action: 'clear' });

  // 5. Session-level feedback (without turnId) still enforces non-empty note
  await assert.rejects(() => service.recordFeedback({ chatId: chat.id, rating: 'note', note: '   ' }), /Feedback note is required/);

  await tracking.flush();
  const feedbackEvents = tracked.filter(e => e.event === 'super_agent_turn_feedback');
  assert.equal(feedbackEvents.length, 5);
  assert.deepEqual(
    feedbackEvents.map(e => [e.properties.action, e.properties.previous_rating, e.properties.rating, e.properties.reason_tags ?? null, e.properties.has_note]),
    [
      ['rate', 'none', 'positive', null, false],
      ['update_reason', 'positive', 'positive', 'game_fun.game_smooth_controls', true],
      ['rate', 'positive', 'negative', null, false],
      ['update_reason', 'negative', 'negative', 'game_clunky_controls', true],
      ['clear', 'negative', 'none', null, false],
    ],
  );
  // Raw free-text notes must never leave the machine in telemetry
  assert.doesNotMatch(JSON.stringify(feedbackEvents), /Secret local feedback text|Tap delay on mobile/);
  await service.close();
  tracking.close();
}));

test('Super Agent ignores read-only openmotion_game_get on unrelated ready games and promotes building games to ready on present and clean turn end', () => fixture(async store => {
  const games = gameProjectsFor(store.directory);
  const createdTarget = await games.create({
    prompt: 'Rainy temple 3D boss duel',
    genre: 'casual',
    orientation: 'landscape',
    multiplayer: false,
  });
  const targetId = createdTarget.game.id;

  const createdRef = await games.create({
    prompt: 'Reference 3D archer template',
    genre: 'shooter',
    orientation: 'portrait',
    multiplayer: false,
  });
  const refId = createdRef.game.id;
  await games.status(refId, 'ready');

  const phase1 = new Phase1Service(store, pluginRoot, {
    origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: async fn => fn(),
    cancel: async () => ({ id: 'x', state: 'cancelled' } as any),
  });

  class GameLeakAndStatusRpc {
    onNotification: (msg: any) => void;
    closed = false;

    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void, _onError: (err: Error) => void) {
      this.onNotification = onNotification;
    }

    private static turnCount = 0;

    async request(method: string) {
      if (method === 'initialize') return {};
      if (method === 'thread/start' || method === 'thread/resume') return { thread: { id: 'thread-game-leak-1' } };
      if (method === 'turn/start') {
        GameLeakAndStatusRpc.turnCount += 1;
        if (GameLeakAndStatusRpc.turnCount === 1) {
          queueMicrotask(() => {
            this.onNotification({
              id: 301,
              method: 'item/tool/call',
              params: {
                callId: 'gl-1',
                tool: 'openmotion_game_set_status',
                arguments: { id: targetId, status: 'building' },
              },
            });
          });
          return { turn: { id: 'turn-game-leak-1' } };
        }
        // Turn 2: strictly read-only inspection of the target game while it is in `building`.
        queueMicrotask(() => {
          this.onNotification({
            id: 401,
            method: 'item/tool/call',
            params: {
              callId: 'gl-ro-1',
              tool: 'openmotion_game_get',
              arguments: { id: targetId },
            },
          });
        });
        return { turn: { id: 'turn-game-leak-2' } };
      }
      return {};
    }

    send(payload: any) {
      if (payload.id === 301) {
        // Agent inspects an unrelated ready game as reference via openmotion_game_get.
        queueMicrotask(() => {
          this.onNotification({
            id: 302,
            method: 'item/tool/call',
            params: {
              callId: 'gl-2',
              tool: 'openmotion_game_get',
              arguments: { id: refId },
            },
          });
        });
      }
      if (payload.id === 302) {
        queueMicrotask(() => {
          this.onNotification({
            id: 303,
            method: 'item/tool/call',
            params: {
              callId: 'gl-3',
              tool: 'openmotion_game_write_files',
              arguments: {
                id: targetId,
                files: [
                  { path: 'index.html', content: '<!doctype html><canvas id="c"></canvas><script src="./client.js"></script>' },
                  { path: 'client.js', content: 'window.__RAIN_TEMPLE__ = true;' },
                ],
              },
            },
          });
        });
      }
      if (payload.id === 303) {
        // A tested game can be presented before calling set_status.
        queueMicrotask(async () => {
          await verifyAuthoredGame(store.directory, targetId);
          this.onNotification({
            id: 304,
            method: 'item/tool/call',
            params: {
              callId: 'gl-4',
              tool: 'openmotion_present_artifact',
              arguments: { kind: 'game-project', projectId: targetId, title: 'Rain Temple · Play' },
            },
          });
        });
      }
      if (payload.id === 304) {
        // Late doc write demotes status back to building; agent forgets to call set_status("ready") before completing turn.
        queueMicrotask(() => {
          this.onNotification({
            id: 305,
            method: 'item/tool/call',
            params: {
              callId: 'gl-5',
              tool: 'openmotion_game_write_files',
              arguments: {
                id: targetId,
                files: [
                  { path: 'design/verification.md', content: '# Verified\nPassed playtest.' },
                ],
              },
            },
          });
        });
      }
      if (payload.id === 305) {
        queueMicrotask(() => {
          this.onNotification({
            method: 'item/completed',
            params: { item: { id: 'msg-gl-1', type: 'agentMessage', text: 'Rain Temple is ready to play.' } },
          });
          this.onNotification({
            method: 'turn/completed',
            params: { turn: { id: 'turn-game-leak-1', status: 'completed' } },
          });
        });
      }
      if (payload.id === 401) {
        queueMicrotask(() => {
          this.onNotification({
            method: 'item/completed',
            params: { item: { id: 'msg-gl-2', type: 'agentMessage', text: 'Checked current game metadata.' } },
          });
          this.onNotification({
            method: 'turn/completed',
            params: { turn: { id: 'turn-game-leak-2', status: 'completed' } },
          });
        });
      }
    }

    close() {
      this.closed = true;
    }
  }

  const service = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/codex',
    rpc: GameLeakAndStatusRpc as unknown as typeof AssetAgentRpc,
  });

  try {
    const chat = await service.create({
      engine: 'codex',
      intent: 'game',
      permissionMode: 'auto',
    });

    await service.start(chat.id, {
      requestId: 'req-game-leak-1',
      mode: 'game',
      text: 'Build Rain Temple 3D boss fight',
      attachments: [{ kind: 'game-project', id: targetId, title: createdTarget.game.title }],
    }, {
      origin: 'http://127.0.0.1:4173',
      phase1: () => phase1,
    });

    const done = await service.waitForChat(chat.id, AbortSignal.timeout(15_000));
    assert.equal(done.state, 'idle');
    // Unrelated ready game inspected via openmotion_game_get must NOT appear in chat deliverables.
    assert.equal(done.artifacts.some(item => item.projectId === refId || item.id === `game:${refId}`), false);
    const targetArtifact = done.artifacts.find(item => item.projectId === targetId);
    assert.ok(targetArtifact);
    // Target game must be promoted out of building -> ready when the turn finishes cleanly, preserving custom title.
    const finalGame = await games.get(targetId);
    assert.equal(finalGame.status, 'ready');
    assert.equal(targetArtifact.revision, finalGame.updatedAt);
    assert.equal(targetArtifact.title, 'Rain Temple · Play');

    // A subsequent read-only turn on a `building` game must neither promote it to ready nor re-present/overwrite its title.
    await games.status(targetId, 'building');
    const prevPresentedAt = targetArtifact.presentedAt;
    await service.start(chat.id, {
      requestId: 'req-game-leak-2',
      mode: 'game',
      text: 'Inspect current build status',
    }, {
      origin: 'http://127.0.0.1:4173',
      phase1: () => phase1,
    });
    const afterReadOnly = await service.waitForChat(chat.id, AbortSignal.timeout(15_000));
    assert.equal(afterReadOnly.state, 'idle');
    assert.equal((await games.get(targetId)).status, 'building');
    const afterArtifact = afterReadOnly.artifacts.find(item => item.projectId === targetId);
    assert.ok(afterArtifact);
    assert.equal(afterArtifact.title, 'Rain Temple · Play');
    assert.equal(afterArtifact.presentedAt, prevPresentedAt);
  } finally {
    await service.close();
  }
}));

test('Super Agent preserves running state when an active external process lease exists and marks interrupted once the lease expires', () => fixture(async store => {
  const service = new SuperAgentConversations(store);
  try {
    const chat = await service.create({ engine: 'codex' });
    const chatPath = await service.file(chat.id);
    const persisted = JSON.parse(await readFile(chatPath, 'utf8'));
    persisted.state = 'running';
    persisted.updatedAt = Date.now();
    await writeFile(chatPath, JSON.stringify(persisted, null, 2));

    // Write a live external lease owned by the parent process (alive and !== process.pid).
    const leaseDir = path.join(store.directory, 'super-agent', 'leases');
    await mkdir(leaseDir, { recursive: true });
    const leasePath = path.join(leaseDir, `${chat.id}.json`);
    await writeFile(leasePath, JSON.stringify({
      pid: process.ppid,
      startedAt: Date.now() - 1000,
      heartbeatAt: Date.now(),
    }));

    const liveSnap = await service.get(chat.id);
    assert.equal(liveSnap.state, 'running');
    assert.equal(liveSnap.error, undefined);

    // Mutating operations must reject cleanly while another live process owns the lease.
    await assert.rejects(
      () => service.stop(chat.id),
      /running in another window/,
    );
    await assert.rejects(
      () => service.answer(chat.id, 'approval-1', true),
      /running in another window/,
    );
    await assert.rejects(
      () => service.enqueueMessage(chat.id, { requestId: 'req-ext-q', text: 'follow up' }),
      /running in another window/,
    );
    await assert.rejects(
      () => service.start(chat.id, { requestId: 'req-ext-start', text: 'competing turn' }, {
        origin: 'http://127.0.0.1:4173',
        phase1: () => ({} as any),
      }),
      /running in another window/,
    );

    // Expire the lease -> now readChat should report interrupted.
    await writeFile(leasePath, JSON.stringify({
      pid: process.ppid,
      startedAt: Date.now() - 120_000,
      heartbeatAt: Date.now() - 120_000,
    }));

    const expiredSnap = await service.get(chat.id);
    assert.equal(expiredSnap.state, 'failed');
    assert.match(expiredSnap.error ?? '', /Agent session was interrupted/);

    // Concurrent service.start() calls for the same chat must not bypass the starting lock across the lease await.
    const runtime = {
      origin: 'http://127.0.0.1:4173',
      phase1: () => ({} as any),
    };
    const firstStart = service.start(chat.id, { requestId: 'req-concurrent-1', text: 'first turn' }, runtime);
    const secondStart = service.start(chat.id, { requestId: 'req-concurrent-2', text: 'second turn' }, runtime);
    await assert.rejects(() => secondStart, /This Agent is already working/);
    await firstStart.catch(() => {});
  } finally {
    await service.close();
  }
}));

test('OPEND-5975: validates runnable game to unlock early playable preview, ignores unchanged metadata steps, and advances playableRevision silently on gameplay fixes', () => fixture(async store => {
  const phase1 = new Phase1Service(store, pluginRoot, {
    origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: async fn => fn(),
    cancel: async () => ({ id: 'x', state: 'cancelled' } as any),
  });

  const playableHtmlV1 = [
    '<!doctype html>',
    '<html lang="en"><head><meta charset="utf-8"><title>Duck Dash</title></head>',
    '<body>',
    '<canvas id="stage" width="800" height="450"></canvas>',
    '<script type="module" src="./game.js"></script>',
    '</body></html>',
  ].join('\n');
  const playableJsV1 = Array.from({ length: 28 }, (_, idx) => `const lane${idx} = ${idx * 12};`).join('\n')
    + '\nwindow.addEventListener("keydown", () => { document.body.dataset.played = "1"; });\n'
    + 'const ctx = document.getElementById("stage").getContext("2d");\n'
    + 'ctx.fillStyle = "#facc15"; ctx.fillRect(0, 0, 800, 450);\n';
  const playableJsV2 = playableJsV1 + '\n// Polish pass: boost jump height and duck trail\nconst jumpBoost = 1.35;\n';

  let createdGameId = '';
  let turnNum = 0;
  let serviceRef!: SuperAgentConversations;
  let chatId = '';
  const snapshots: Record<string, {
    count: number;
    activeArtifactId?: string;
    buildPhase?: string;
    playableRevision?: string;
    presentedAt?: number;
  }> = {};

  const capture = async (key: string) => {
    const snap = await serviceRef.get(chatId);
    const art = snap.artifacts.find(item => item.kind === 'game-project');
    snapshots[key] = {
      count: snap.artifacts.length,
      activeArtifactId: snap.activeArtifactId,
      buildPhase: art?.buildPhase,
      playableRevision: art?.playableRevision,
      presentedAt: art?.presentedAt,
    };
  };

  class ProgressiveGameRpc {
    onNotification: (msg: any) => void;
    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) {
      this.onNotification = onNotification;
    }
    async request(method: string) {
      if (method === 'initialize') return {};
      if (method === 'thread/start' || method === 'thread/resume') return { thread: { id: 'thread-progressive-game' } };
      if (method === 'turn/start') {
        turnNum += 1;
        if (turnNum === 1) {
          queueMicrotask(() => {
            this.onNotification({
              id: 501,
              method: 'item/tool/call',
              params: {
                callId: 'pg-create',
                tool: 'openmotion_game_create',
                arguments: { prompt: 'Yellow duck casual runner', genre: 'casual', orientation: 'landscape', multiplayer: false },
              },
            });
          });
        } else {
          queueMicrotask(() => {
            this.onNotification({
              id: 520,
              method: 'item/tool/call',
              params: {
                callId: 'pg-turn2-write',
                tool: 'openmotion_game_write_files',
                arguments: {
                  id: createdGameId,
                  files: [{ path: 'game.js', content: playableJsV2 + '\nconst turnTwoExtra = true;\n' }],
                },
              },
            });
          });
        }
        return { turn: { id: `turn-pg-${turnNum}` } };
      }
      return {};
    }
    async send(payload: any) {
      const next = async (label: string, msg: any) => {
        await capture(label);
        this.onNotification(msg);
      };
      if (payload.id === 501) {
        const parsed = JSON.parse(payload.result?.contentItems?.[0]?.text ?? '{}');
        createdGameId = parsed.game?.id ?? '';
        void next('after_create', {
          id: 510,
          method: 'item/tool/call',
          params: {
            callId: 'pg-building',
            tool: 'openmotion_game_set_status',
            arguments: { id: createdGameId, status: 'building' },
          },
        });
      } else if (payload.id === 510) {
        void next('after_building', {
          id: 502,
          method: 'item/tool/call',
          params: { callId: 'pg-val-starter', tool: 'openmotion_game_validate', arguments: { id: createdGameId } },
        });
      } else if (payload.id === 502) {
        void next('after_starter_validate', {
          id: 503,
          method: 'item/tool/call',
          params: {
            callId: 'pg-write-v1',
            tool: 'openmotion_game_write_files',
            arguments: {
              id: createdGameId,
              files: [
                { path: 'index.html', content: playableHtmlV1 },
                { path: 'game.js', content: playableJsV1 },
              ],
            },
          },
        });
      } else if (payload.id === 503) {
        void next('after_write_v1', {
          id: 504,
          method: 'item/tool/call',
          params: { callId: 'pg-val-v1', tool: 'openmotion_game_validate', arguments: { id: createdGameId } },
        });
      } else if (payload.id === 504) {
        void next('after_val_v1', {
          id: 505,
          method: 'item/tool/call',
          params: {
            callId: 'pg-meta',
            tool: 'openmotion_game_update_meta',
            arguments: { id: createdGameId, title: 'Duck Dash Deluxe', description: 'Arcade runner' },
          },
        });
      } else if (payload.id === 505) {
        void next('after_meta', {
          id: 506,
          method: 'item/tool/call',
          params: { callId: 'pg-val-unchanged', tool: 'openmotion_game_validate', arguments: { id: createdGameId } },
        });
      } else if (payload.id === 506) {
        void next('after_val_unchanged', {
          id: 507,
          method: 'item/tool/call',
          params: {
            callId: 'pg-write-v2',
            tool: 'openmotion_game_write_files',
            arguments: { id: createdGameId, files: [{ path: 'game.js', content: playableJsV2 }] },
          },
        });
      } else if (payload.id === 507) {
        void next('after_write_v2', {
          id: 508,
          method: 'item/tool/call',
          params: { callId: 'pg-val-v2', tool: 'openmotion_game_validate', arguments: { id: createdGameId } },
        });
      } else if (payload.id === 508) {
        await verifyAuthoredGame(store.directory, createdGameId);
        void next('after_val_v2', {
          id: 509,
          method: 'item/tool/call',
          params: { callId: 'pg-ready', tool: 'openmotion_game_set_status', arguments: { id: createdGameId, status: 'ready' } },
        });
      } else if (payload.id === 509) {
        void next('after_ready', {
          method: 'turn/completed',
          params: { turn: { id: 'turn-pg-1', status: 'completed' } },
        });
      } else if (payload.id === 520) {
        void next('after_turn2_write', {
          method: 'turn/completed',
          params: { turn: { id: 'turn-pg-2', status: 'completed' } },
        });
      }
    }
    close() {}
  }

  serviceRef = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/codex',
    rpc: ProgressiveGameRpc as unknown as typeof AssetAgentRpc,
  });

  try {
    const chat = await serviceRef.create({ engine: 'codex', intent: 'game', permissionMode: 'auto' });
    chatId = chat.id;
    await serviceRef.start(chat.id, { requestId: 'req-pg-1', mode: 'game', text: 'Build a yellow duck runner game' }, {
      origin: 'http://127.0.0.1:4173',
      phase1: () => phase1,
    });
    const done1 = await serviceRef.waitForChat(chat.id);
    assert.equal(done1.state, 'idle');
    assert.ok(createdGameId);

    // A draft stays hidden until the build starts. Validating the unchanged starter kit keeps the waiting stage.
    assert.equal(snapshots.after_create.count, 0);
    assert.equal(snapshots.after_building.activeArtifactId, `game:${createdGameId}`);
    assert.equal(snapshots.after_building.buildPhase, 'building');
    assert.equal(snapshots.after_starter_validate.count, 1);
    assert.equal(snapshots.after_starter_validate.buildPhase, 'building');
    assert.equal(snapshots.after_starter_validate.playableRevision, undefined);
    assert.equal(snapshots.after_starter_validate.presentedAt, undefined);

    // Passing validate right after writing runnable code unlocks early playable preview immediately.
    assert.equal(snapshots.after_val_v1.activeArtifactId, `game:${createdGameId}`);
    assert.equal(snapshots.after_val_v1.buildPhase, 'playable_preview');
    assert.ok(snapshots.after_val_v1.playableRevision);
    assert.equal(typeof snapshots.after_val_v1.presentedAt, 'number');

    // Metadata update + re-validate with unchanged gameplay files must keep the exact same playableRevision and presentedAt.
    assert.equal(snapshots.after_val_unchanged.playableRevision, snapshots.after_val_v1.playableRevision);
    assert.equal(snapshots.after_val_unchanged.presentedAt, snapshots.after_val_v1.presentedAt);

    // Gameplay edit + validate advances playableRevision silently without bumping presentedAt.
    assert.notEqual(snapshots.after_val_v2.playableRevision, snapshots.after_val_v1.playableRevision);
    assert.equal(snapshots.after_val_v2.buildPhase, 'playable_preview');
    assert.equal(snapshots.after_val_v2.presentedAt, snapshots.after_val_v1.presentedAt);

    // Final set_status(ready) promotes buildPhase to ready silently when already presented this turn.
    assert.equal(snapshots.after_ready.buildPhase, 'ready');
    assert.equal(snapshots.after_ready.playableRevision, snapshots.after_val_v2.playableRevision);
    assert.equal(snapshots.after_ready.presentedAt, snapshots.after_val_v1.presentedAt);

    // Follow-up edit turn (which demotes game.status back to building) must keep playable_preview instead of regressing to building.
    await serviceRef.start(chat.id, { requestId: 'req-pg-2', mode: 'game', text: 'Add double jump' }, {
      origin: 'http://127.0.0.1:4173',
      phase1: () => phase1,
    });
    const done2 = await serviceRef.waitForChat(chat.id);
    assert.equal(done2.state, 'idle');
    assert.equal(snapshots.after_turn2_write.buildPhase, 'playable_preview');
  } finally {
    await serviceRef.close();
  }
}));

test('OPEND-5974: streams real capability progress into liveMediaJobs, marks superseded failures, unlocks asset-3d silently, and keeps game focus', () => fixture(async store => {
  const phase1 = new Phase1Service(store, pluginRoot, {
    origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: async fn => fn(),
    cancel: async () => ({ id: 'x', state: 'cancelled' } as any),
  });
  const lib = new AssetLibrary(store);
  const asyncImgPath = path.join(store.directory, 'sky-backdrop.png');
  const pngRes = await execute(
    verificationBinaries().ffmpeg,
    ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=32x24', '-frames:v', '1', '-y', asyncImgPath],
    store.directory,
    20_000,
  );
  assert.equal(pngRes.code, 0, pngRes.stderr);
  const importedImg = await lib.importFile(asyncImgPath, { requestId: 'sa-live-img', name: 'Sky Backdrop' });

  // Register deterministic script executors for failure -> 3D fallback with live progress telemetry.
  const failScriptId = 'test-live-fail-image';
  const duck3dScriptId = 'test-live-duck-3d';
  const observedLiveJobs: Array<{ stage?: string; progress?: number; state?: string; superseded?: boolean; modality?: string }> = [];

  registerCapabilityScriptExecutor(failScriptId, async () => {
    throw new Error('Upstream provider rejected prompt');
  });
  registerCapabilityScriptExecutor(duck3dScriptId, async ctx => {
    ctx.reportStage?.('uploading', { provider: 'opendesign-3d' });
    await new Promise(resolve => setTimeout(resolve, 15));
    ctx.reportStage?.('polling', { provider: 'opendesign-3d', pipelineStep: 'base', progress: 45 });
    await new Promise(resolve => setTimeout(resolve, 15));
    const jsonChunk = Buffer.from('{"asset":{"version":"2.0"}} ', 'utf8');
    const header = Buffer.alloc(20);
    header.write('glTF', 0, 4, 'ascii');
    header.writeUInt32LE(2, 4);
    header.writeUInt32LE(20 + jsonChunk.length, 8);
    header.writeUInt32LE(jsonChunk.length, 12);
    header.write('JSON', 16, 4, 'ascii');
    const glbPath = path.join(store.directory, 'yellow-duck.glb');
    await writeFile(glbPath, Buffer.concat([header, jsonChunk]));
    return { sourcePath: glbPath, name: 'Yellow Duck 3D' };
  });

  await saveCapabilityOverrides(store, [
    { id: 'text-to-image', executor: { kind: 'script', scriptId: failScriptId } },
    { id: '3d-asset', executor: { kind: 'script', scriptId: duck3dScriptId } },
  ]);

  let statusPollCount = 0;
  const wrappedPhase1: any = {
    call: async (name: string, args: any) => {
      if (name === 'openmotion_capability_run' && args.capabilityId === 'sound-effects') {
        return { capabilityId: 'sound-effects', job: { id: 'job-sfx-live', state: 'queued', modality: 'audio', title: 'Quack SFX' } };
      }
      if (name === 'openmotion_job_manage' && args.action === 'status' && args.jobId === 'job-sfx-live') {
        statusPollCount += 1;
        if (statusPollCount === 1) {
          return { job: { id: 'job-sfx-live', state: 'running', modality: 'audio', title: 'Quack SFX' } };
        }
        return {
          job: {
            id: 'job-sfx-live',
            state: 'completed',
            modality: 'image',
            title: 'Sky Backdrop',
            libraryAssets: [{ assetId: importedImg.id, versionId: importedImg.currentVersionId }],
          },
        };
      }
      return phase1.call(name, args);
    },
  };

  let serviceRef!: SuperAgentConversations;
  let chatId = '';
  const seenStagesDuringRun = new Set<string>();
  const seenProgressDuringRun = new Set<number>();

  class LiveMediaRpc {
    onNotification: (msg: any) => void;
    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) {
      this.onNotification = onNotification;
    }
    async request(method: string) {
      if (method === 'initialize') return {};
      if (method === 'thread/start') return { thread: { id: 'thread-live-media' } };
      if (method === 'turn/start') {
        queueMicrotask(() => {
          this.onNotification({
            id: 601,
            method: 'item/tool/call',
            params: {
              callId: 'lm-fail-1',
              tool: 'openmotion_capability_run',
              arguments: { capabilityId: 'text-to-image', prompt: 'yellow duck sprite', name: 'Duck Sprite' },
            },
          });
        });
        return { turn: { id: 'turn-live-media' } };
      }
      return {};
    }
    send(payload: any) {
      if (payload.id === 601) {
        queueMicrotask(() => {
          this.onNotification({
            id: 602,
            method: 'item/tool/call',
            params: {
              callId: 'lm-3d-1',
              tool: 'openmotion_capability_run',
              arguments: { capabilityId: '3d-asset', prompt: 'cute yellow duck 3d model', name: 'Yellow Duck 3D' },
            },
          });
        });
      } else if (payload.id === 602) {
        queueMicrotask(() => {
          this.onNotification({
            id: 603,
            method: 'item/tool/call',
            params: {
              callId: 'lm-async-1',
              tool: 'openmotion_capability_run',
              arguments: { capabilityId: 'sound-effects', prompt: 'cartoon duck quack', name: 'Quack SFX' },
            },
          });
        });
      } else if (payload.id === 603) {
        queueMicrotask(() => {
          this.onNotification({
            id: 604,
            method: 'item/tool/call',
            params: {
              callId: 'lm-async-status',
              tool: 'openmotion_job_manage',
              arguments: { action: 'status', jobId: 'job-sfx-live' },
            },
          });
        });
      } else if (payload.id === 604) {
        void (async () => {
          const snap = await serviceRef.get(chatId);
          for (const job of snap.turnActivity?.liveMediaJobs ?? []) {
            observedLiveJobs.push({
              stage: job.stage,
              progress: job.progress,
              state: job.state,
              superseded: job.superseded,
              modality: job.modality,
            });
          }
          this.onNotification({
            method: 'turn/completed',
            params: { turn: { id: 'turn-live-media', status: 'completed' } },
          });
        })();
      }
    }
    close() {}
  }

  serviceRef = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/codex',
    rpc: LiveMediaRpc as unknown as typeof AssetAgentRpc,
    statusPollWaitMs: 3_000,
  });

  try {
    const gameCreated = await gameProjectsFor(store.directory).create({
      prompt: 'Duck pond game',
      genre: 'casual',
      orientation: 'landscape',
      multiplayer: false,
    });
    const gameArtifactId = `game:${gameCreated.game.id}`;
    const chat = await serviceRef.create({
      engine: 'codex',
      intent: 'game',
      permissionMode: 'auto',
      initialArtifact: {
        id: gameArtifactId,
        kind: 'game-project',
        projectId: gameCreated.game.id,
        title: 'Duck Pond',
        url: `/motion-api/games/${gameCreated.game.id}/play/index.html`,
        buildPhase: 'playable_preview',
        playableRevision: 'fp-init',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        presentedAt: Date.now(),
      },
    });
    chatId = chat.id;

    const closeListeners: Array<() => void> = [];
    const mockSseRes: any = {
      destroyed: false,
      writableEnded: false,
      writableLength: 0,
      writeHead: () => {},
      write: (() => {
        const read = conversationStreamReader(parsed => {
          for (const job of parsed.turnActivity?.liveMediaJobs ?? []) {
            if (job.stage) seenStagesDuringRun.add(job.stage);
            if (typeof job.progress === 'number') seenProgressDuringRun.add(job.progress);
          }
        });
        return (chunk: string) => {
          read(chunk);
          return true;
        };
      })(),
      end: () => { mockSseRes.writableEnded = true; },
      on: (event: string, fn: () => void) => {
        if (event === 'close') closeListeners.push(fn);
      },
      once: (event: string, fn: () => void) => {
        if (event === 'close') closeListeners.push(fn);
      },
    };
    await serviceRef.subscribe(chat.id, mockSseRes);
    const unsub = () => {
      mockSseRes.writableEnded = true;
      for (const fn of closeListeners) fn();
    };

    try {
      await serviceRef.start(chat.id, { requestId: 'req-live-media-1', mode: 'game', text: 'Replace hero with a 3D yellow duck' }, {
        origin: 'http://127.0.0.1:4173',
        phase1: () => wrappedPhase1,
      });
      const done = await serviceRef.waitForChat(chat.id);
      assert.equal(done.state, 'idle');

      // Real 3D capability progress streamed live into turnActivity.liveMediaJobs.
      assert.ok(seenStagesDuringRun.has('base'), `expected 'base' stage in ${[...seenStagesDuringRun].join(', ')}`);
      assert.ok(seenProgressDuringRun.has(45), `expected progress 45 in ${[...seenProgressDuringRun].join(', ')}`);

      // Earlier failed attempt was marked superseded once the fallback 3D job started; async job was deduplicated into 3 total entries.
      assert.equal(observedLiveJobs.length, 3);
      assert.equal(observedLiveJobs[0]?.state, 'failed');
      assert.equal(observedLiveJobs[0]?.superseded, true);
      assert.equal(observedLiveJobs[1]?.modality, '3d');
      assert.equal(observedLiveJobs[1]?.state, 'completed');
      assert.equal(observedLiveJobs[2]?.state, 'completed');

      // Completed 3D and image artifacts were added silently WITHOUT hijacking activeArtifactId away from the live game.
      assert.equal(done.activeArtifactId, gameArtifactId);
      const modelArtifact = done.artifacts.find(item => item.kind === 'asset-3d' && item.title === 'Yellow Duck 3D');
      assert.ok(modelArtifact);
      assert.ok(!modelArtifact.subtitle?.startsWith('script:'), `expected cleaned 3D subtitle, got ${modelArtifact.subtitle}`);
      assert.ok(done.artifacts.some(item => item.kind === 'asset-image' && item.assetId === importedImg.id));
    } finally {
      unsub();
    }
  } finally {
    unregisterCapabilityScriptExecutor(failScriptId);
    unregisterCapabilityScriptExecutor(duck3dScriptId);
    await serviceRef.close();
  }
}));

test('supporting asset artifacts propagate dimensions, audio waveform/kind, 3D reference poster, and keep up to 80 artifacts with workspace-file eviction priority', () => fixture(async store => {
  const library = new AssetLibrary(store);
  const imgPath = path.join(store.directory, 'duck-ref.png');
  const glbPath = path.join(store.directory, 'duck-hero.glb');
  // Valid 1x1 PNG (width=1, height=1)
  await writeFile(
    imgPath,
    Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8b8AAAAASUVORK5CYII=', 'base64'),
  );
  const glbJsonChunk = Buffer.from('{"asset":{"version":"2.0"}} ', 'utf8');
  const glbHeader = Buffer.alloc(20);
  glbHeader.write('glTF', 0, 4, 'ascii');
  glbHeader.writeUInt32LE(2, 4);
  glbHeader.writeUInt32LE(20 + glbJsonChunk.length, 8);
  glbHeader.writeUInt32LE(glbJsonChunk.length, 12);
  glbHeader.write('JSON', 16, 4, 'ascii');
  await writeFile(glbPath, Buffer.concat([glbHeader, glbJsonChunk]));
  const refImg = await library.importFile(imgPath, { requestId: 'rich-ref-img', name: 'Duck Concept' });

  const richScriptId = `test-rich-3d-${Date.now()}`;
  registerCapabilityScriptExecutor(richScriptId, async () => ({
    sourcePath: glbPath,
    name: 'Duck Hero 3D',
    result: {
      bytes: 1_500_000,
      triangles: 14_200,
      animations: 3,
    },
  }));
  await saveCapabilityOverrides(store, [
    { id: '3d-asset', executor: { kind: 'script', scriptId: richScriptId } },
  ]);

  const phase1 = new Phase1Service(store, pluginRoot, {
    origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: async fn => fn(),
    cancel: async () => ({ id: 'x', state: 'cancelled' } as any),
  });
  const wrappedPhase1: any = {
    call: async (name: string, args: any) => {
      if (name === 'openmotion_capability_run' && args.capabilityId === 'sound-effects') {
        return {
          capabilityId: 'sound-effects',
          asset: {
            id: 'aud-coin',
            name: 'Coin Ding',
            modality: 'audio',
            currentVersionId: 'v-coin',
            createdAt: Date.now(),
            updatedAt: Date.now(),
            versions: [
              {
                id: 'v-coin',
                createdAt: Date.now(),
                source: 'generated',
                filename: 'coin.mp3',
                mimeType: 'audio/mpeg',
                bytes: 24_000,
                sha256: 'abc',
                duration: 1.8,
                audioKind: 'sfx',
                waveform: Array.from({ length: 64 }, (_, i) => (i * 7) % 100),
                model: 'account:elevenlabs-sound-v3',
                references: [],
              },
            ],
          },
        };
      }
      return phase1.call(name, args);
    },
  };

  class RichMetaRpc {
    onNotification: (msg: any) => void;
    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) {
      this.onNotification = onNotification;
    }
    async request(method: string) {
      if (method === 'initialize') return {};
      if (method === 'thread/start') return { thread: { id: 'thread-rich-meta' } };
      if (method === 'turn/start') {
        queueMicrotask(() => {
          this.onNotification({
            id: 701,
            method: 'item/tool/call',
            params: {
              callId: 'rich-3d',
              tool: 'openmotion_capability_run',
              arguments: {
                capabilityId: '3d-asset',
                prompt: 'yellow duck 3D hero',
                references: [{ assetId: refImg.id, versionId: refImg.currentVersionId }],
              },
            },
          });
        });
        return { turn: { id: 'turn-rich-meta' } };
      }
      return {};
    }
    send(payload: any) {
      if (payload.id === 701) {
        queueMicrotask(() => {
          this.onNotification({
            id: 702,
            method: 'item/tool/call',
            params: {
              callId: 'rich-audio',
              tool: 'openmotion_capability_run',
              arguments: { capabilityId: 'sound-effects', prompt: 'coin pickup' },
            },
          });
        });
      } else if (payload.id === 702) {
        queueMicrotask(() => {
          this.onNotification({
            method: 'turn/completed',
            params: { turn: { id: 'turn-rich-meta', status: 'completed' } },
          });
        });
      }
    }
    close() {}
  }

  const service = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/codex',
    rpc: RichMetaRpc as unknown as typeof AssetAgentRpc,
  });

  try {
    const chat = await service.create({ engine: 'codex', intent: 'game', permissionMode: 'auto' });
    // Pre-populate 79 artifacts (30 workspace-file + 49 asset-image) to verify cap=80 evicts workspace-file first.
    const existing = await service.get(chat.id);
    for (let i = 1; i <= 30; i += 1) {
      existing.artifacts.push({
        id: `file:f-${i}`,
        kind: 'workspace-file',
        title: `file-${i}.js`,
        createdAt: i,
        updatedAt: i,
      });
    }
    for (let i = 1; i <= 49; i += 1) {
      existing.artifacts.push({
        id: `asset:img-${i}:v1`,
        kind: 'asset-image',
        title: `Image ${i}`,
        createdAt: 100 + i,
        updatedAt: 100 + i,
      });
    }
    await writeFile(
      path.join(store.directory, 'super-agent', 'chats', `${chat.id}.json`),
      JSON.stringify(existing, null, 2),
    );

    await service.start(chat.id, { requestId: 'req-rich-meta', mode: 'game', text: 'Create 3D duck and coin SFX' }, {
      origin: 'http://127.0.0.1:4173',
      phase1: () => wrappedPhase1,
    });
    const done = await service.waitForChat(chat.id);
    assert.equal(done.state, 'idle');

    // Cap stays at 80 and evicts oldest workspace-file before touching existing media assets.
    assert.equal(done.artifacts.length, 80);
    assert.equal(done.artifacts.filter(a => a.kind === 'asset-image').length, 49);
    assert.equal(done.artifacts.filter(a => a.kind === 'workspace-file').length, 29);

    // 3D artifact carries reference image poster, size/geometry summary, and cleaned subtitle.
    const modelArt = done.artifacts.find(a => a.kind === 'asset-3d');
    assert.ok(modelArt);
    assert.equal(modelArt.previewUrl, `/motion-api/assets/${encodeURIComponent(refImg.id)}/versions/${encodeURIComponent(refImg.currentVersionId)}/file`);
    assert.equal(modelArt.subtitle, 'OpenDesign 3D');
    assert.equal(modelArt.animationCount, 3);
    assert.equal(modelArt.triangleCount, 14_200);
    assert.ok((modelArt.sizeBytes ?? 0) > 0);

    // Audio artifact carries durationSec, audioKind, and 24-bar downsampled waveform.
    const audioArt = done.artifacts.find(a => a.kind === 'asset-audio');
    assert.ok(audioArt);
    assert.equal(audioArt.durationSec, 1.8);
    assert.equal(audioArt.audioKind, 'sfx');
    assert.equal(audioArt.waveform?.length, 24);
  } finally {
    unregisterCapabilityScriptExecutor(richScriptId);
    await service.close();
  }
}));

test('SuperAgentConversations preserves Codex agentMessage phase across item/started, deltas, and completion', () => fixture(async store => {
  const streamedSnapshots: Array<{ id: string; phase?: string; status?: string }> = [];

  class FakePhaseRpc {
    onNotification: (msg: any) => void;
    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) {
      this.onNotification = onNotification;
    }

    async request(method: string) {
      if (method === 'initialize') return {};
      if (method === 'thread/start') return { thread: { id: 'codex-phase-thread' } };
      if (method === 'turn/start') {
        void (async () => {
          this.onNotification({
            method: 'item/started',
            params: { item: { id: 'msg-commentary', type: 'agentMessage', text: '', phase: 'commentary' } },
          });
          this.onNotification({
            method: 'item/agentMessage/delta',
            params: { itemId: 'msg-commentary', delta: 'Planning the duck pond.' },
          });
          await new Promise(r => setTimeout(r, 80));
          this.onNotification({
            method: 'item/completed',
            params: { item: { id: 'msg-commentary', type: 'agentMessage', text: 'Planning the duck pond.', phase: 'commentary' } },
          });
          this.onNotification({
            method: 'item/started',
            params: { item: { id: 'msg-final', type: 'agentMessage', text: '', phase: 'final_answer' } },
          });
          this.onNotification({
            method: 'item/agentMessage/delta',
            params: { itemId: 'msg-final', delta: 'Duck pond game is ready.' },
          });
          await new Promise(r => setTimeout(r, 80));
          this.onNotification({
            method: 'item/completed',
            params: { item: { id: 'msg-final', type: 'agentMessage', text: 'Duck pond game is ready.', phase: 'final_answer' } },
          });
          this.onNotification({
            method: 'turn/completed',
            params: { turn: { id: 'turn-phase-1', status: 'completed' } },
          });
        })();
        return { turn: { id: 'turn-phase-1' } };
      }
      return {};
    }

    send() {}
    close() {}
  }

  const service = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/codex',
    rpc: FakePhaseRpc as unknown as typeof AssetAgentRpc,
  });

  try {
    const chat = await service.create({ engine: 'codex', permissionMode: 'auto' });
    const closeHandlers: Array<() => void> = [];
    const fakeRes = {
      destroyed: false,
      writableLength: 0,
      writeHead: () => {},
      end: () => {},
      write: conversationStreamReader(snapshot => {
        for (const msg of snapshot.messages ?? []) {
          if (msg.role === 'assistant' && msg.status === 'streaming') {
            streamedSnapshots.push({ id: msg.id, phase: msg.phase, status: msg.status });
          }
        }
      }),
      on: (event: string, fn: () => void) => {
        if (event === 'close') closeHandlers.push(fn);
      },
      once: (event: string, fn: () => void) => {
        if (event === 'close') closeHandlers.push(fn);
      },
    };
    await service.subscribe(chat.id, fakeRes as any);
    try {
      await service.start(chat.id, { requestId: 'req-phase-1', text: 'Make a duck pond game' }, {
        origin: 'http://127.0.0.1:4173',
        phase1: () => ({} as any),
      });
      await service.waitForChat(chat.id, AbortSignal.timeout(15_000));
    } finally {
      fakeRes.destroyed = true;
      for (const fn of closeHandlers) fn();
    }

    assert.ok(
      streamedSnapshots.some(entry => entry.id === 'msg-commentary' && entry.phase === 'commentary'),
      'streaming commentary delta should carry phase from item/started',
    );
    assert.ok(
      streamedSnapshots.some(entry => entry.id === 'msg-final' && entry.phase === 'final_answer'),
      'streaming final delta should carry phase from item/started',
    );
    const final = await service.get(chat.id);
    assert.equal(final.messages.find(m => m.id === 'msg-commentary')?.phase, 'commentary');
    assert.equal(final.messages.find(m => m.id === 'msg-final')?.phase, 'final_answer');
  } finally {
    await service.close();
  }
}));

test('inferLiveMediaModality resolves modality from the capability registry with exclusions and fallback', () => {
  // Built-in capabilities whose IDs do not contain their modality name derive modality from the registry.
  assert.equal(inferLiveMediaModality({ capabilityId: 'inpainting' }), 'image');
  assert.equal(inferLiveMediaModality({ capabilityId: 'upscale-4k' }), 'image');
  assert.equal(inferLiveMediaModality({ capabilityId: 'lipsync' }), 'video');
  assert.equal(inferLiveMediaModality({ capabilityId: 'native-audio' }), 'video');
  assert.equal(inferLiveMediaModality({ capabilityId: 'music' }), 'audio');
  assert.equal(inferLiveMediaModality({ capabilityId: 'sound-effects' }), 'audio');
  assert.equal(inferLiveMediaModality({ capabilityId: '3d-asset' }), '3d');
  assert.equal(inferLiveMediaModality({ capabilityId: '3d-world' }), '3d');

  // Transcription service capabilities stay excluded from the live media shelf.
  assert.equal(inferLiveMediaModality({ capabilityId: 'asr-transcribe' }), null);

  // Custom catalog entries and explicit args/fallback modalities still resolve cleanly.
  assert.equal(
    inferLiveMediaModality(
      { capabilityId: 'custom-motion-pass' },
      undefined,
      [{
        id: 'custom-motion-pass',
        title: 'Custom Motion',
        summary: 'Custom video pass',
        modality: 'video',
        category: 'generate',
        icon: 'film-line',
        status: 'live',
        channels: { gui: true, mcp: true },
        costTier: 'medium',
        requiresExplicitApproval: true,
        input: { promptRequired: true, minReferences: 0, maxReferences: 1 },
        executor: { kind: 'model', mode: 'text-to-video' },
      }],
    ),
    'video',
  );
  assert.equal(inferLiveMediaModality({ modality: 'sfx' }), 'audio');
  assert.equal(inferLiveMediaModality({}, '3d'), '3d');
  assert.equal(inferLiveMediaModality({ capabilityId: 'unknown-custom-cap' }), null);
});

test('Local Codex reconnects once before submitting a prompt after an unexplained app-server close', () => fixture(async store => {
  const runtime = { origin: 'http://127.0.0.1:4173', phase1: () => { throw new Error('Unexpected tool call'); } };
  for (const scenario of [
    { method: 'initialize', failure: 'close', connections: 2, turns: 1, state: 'idle' },
    { method: 'thread/start', failure: 'close', connections: 2, turns: 1, state: 'idle' },
    { method: 'thread/start', failure: 'repeat', connections: 2, turns: 0, state: 'failed' },
    { method: 'initialize', failure: 'auth', connections: 1, turns: 0, state: 'failed' },
    { method: 'turn/start', failure: 'close', connections: 1, turns: 1, state: 'failed' },
  ]) {
    let connections = 0;
    let turns = 0;
    class StartupRpc {
      private readonly connection = ++connections;
      private readonly onMessage: (message: unknown) => void;
      private readonly onClose: (error: Error) => void;
      constructor(_bin: string, _cwd: string, onMessage: (message: unknown) => void, onClose: (error: Error) => void) {
        this.onMessage = onMessage;
        this.onClose = onClose;
      }
      send() {}
      close() {}
      async request(method: string) {
        if (method === 'turn/start') turns++;
        if (method === scenario.method && (this.connection === 1 || scenario.failure === 'repeat')) {
          const error = scenario.failure === 'auth'
            ? new Error('Agent authentication required')
            : new AgentConnectionClosedError();
          this.onClose(error);
          throw error;
        }
        if (method === 'thread/start') return { thread: { id: 'codex-thread' } };
        if (method === 'model/list') return { data: [] };
        if (method === 'turn/start') {
          setImmediate(() => this.onMessage({ method: 'turn/completed', params: { turn: { id: 'codex-turn', status: 'completed' } } }));
          return { turn: { id: 'codex-turn' } };
        }
        return {};
      }
    }
    const service = new SuperAgentConversations(store, {
      resolve: async () => process.execPath,
      rpc: StartupRpc as unknown as typeof AssetAgentRpc,
    });
    try {
      const chat = await service.create({ engine: 'codex', permissionMode: 'auto' });
      await service.start(chat.id, { requestId: 'startup-close-fixture', text: 'Reply with an example' }, runtime);
      const result = await service.waitForChat(chat.id);
      const label = `${scenario.method}: ${scenario.failure}`;
      assert.equal(result.state, scenario.state, label);
      assert.equal(connections, scenario.connections, label);
      assert.equal(turns, scenario.turns, label);
      assert.equal(result.messages.filter(message => message.role === 'user').length, 1, label);
    } finally {
      await service.close();
    }
  }
}));

test('Super Agent automatically recovers from stale Codex thread/resume and stale Claude --resume sessions', () => fixture(async store => {
  const phase1 = new Phase1Service(store, pluginRoot, {
    origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: async fn => fn(),
    cancel: async () => ({ id: 'x', state: 'cancelled' } as any),
  });
  const tracked: PendingEvent[] = [];
  const tracking = createTracker({
    registry: omEvents,
    entrypoint: 'worker',
    enabled: true,
    flushIntervalMs: 0,
    send: async batch => { tracked.push(...batch); return 'accepted'; },
  });

  // 1) Codex stale thread/resume -> automatic fallback to thread/start carrying conversation digest
  let codexResumeAttempts = 0;
  let codexStartAttempts = 0;
  let capturedTurnPrompt = '';
  class StaleResumeCodexRpc {
    private onMessage: (m: any) => void;
    constructor(_bin: string, _cwd: string, onMessage: (m: any) => void) {
      this.onMessage = onMessage;
    }
    send(_payload: any) {}
    async request(method: string, params: any) {
      if (method === 'initialize') return { userAgent: 'codex-cli 0.166.0' };
      if (method === 'model/list') return { data: [] };
      if (method === 'thread/resume') {
        codexResumeAttempts++;
        if (codexResumeAttempts === 1) throw new Error('Thread not found: stale-codex-thread');
        return { thread: { id: params.threadId } };
      }
      if (method === 'thread/start') {
        codexStartAttempts++;
        return { thread: { id: `fresh-codex-${codexStartAttempts}` } };
      }
      if (method === 'turn/start') {
        capturedTurnPrompt = String(params?.input?.[0]?.text ?? '');
        setTimeout(() => {
          this.onMessage({ method: 'item/completed', params: { item: { id: 'a1', type: 'agentMessage', text: 'Recovered Codex reply' } } });
          this.onMessage({ method: 'turn/completed', params: { turn: { id: 't1', status: 'completed' } } });
        }, 5);
        return { turn: { id: 't1' } };
      }
      return {};
    }
    close() {}
  }

  // 2) Claude stale --resume -> retries once without threadId carrying conversation digest; auth error does NOT retry
  const claudeCalls: Array<{ threadId?: string; prompt: string }> = [];
  let claudeFailMode: 'stale' | 'auth' = 'stale';
  const service = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/agent',
    rpc: StaleResumeCodexRpc as unknown as typeof AssetAgentRpc,
    tracking,
    runClaude: async opts => {
      claudeCalls.push({ threadId: opts.threadId, prompt: opts.prompt });
      if (opts.threadId && claudeFailMode === 'stale') {
        throw new Error(`No conversation found with session ID ${opts.threadId}`);
      }
      if (opts.threadId && claudeFailMode === 'auth') {
        throw new Error('HTTP 401 Unauthorized: please login');
      }
      await opts.onEvent({ type: 'system', session_id: 'fresh-claude-sess-2' });
      await opts.onEvent({ type: 'assistant', message: { content: [{ type: 'text', text: 'Recovered Claude reply' }] } });
      await opts.onEvent({ type: 'result', subtype: 'success', result: 'Recovered Claude reply' });
    },
  });

  try {
    // Codex turn 1 creates thread, turn 2 hits stale thread/resume and recovers cleanly.
    const codexChat = await service.create({ engine: 'codex', permissionMode: 'auto' });
    await service.start(codexChat.id, { requestId: 'codex-r1', text: 'Initial message' }, { origin: 'http://127.0.0.1:4173', phase1: () => phase1 });
    assert.equal((await service.waitForChat(codexChat.id)).state, 'idle');

    await service.start(codexChat.id, { requestId: 'codex-r2', text: 'Follow up after rotation' }, { origin: 'http://127.0.0.1:4173', phase1: () => phase1 });
    const codexAfter = await service.waitForChat(codexChat.id);
    assert.equal(codexAfter.state, 'idle');
    assert.equal(codexResumeAttempts, 1);
    assert.equal(codexStartAttempts, 2);
    assert.equal(codexAfter.threadId, 'fresh-codex-2');
    assert.match(capturedTurnPrompt, /<openmotion-compacted-history>/);

    // Claude turn 1 creates session, turn 2 hits stale --resume and recovers cleanly.
    const claudeChat = await service.create({ engine: 'claude', permissionMode: 'auto' });
    await service.start(claudeChat.id, { requestId: 'claude-r1', text: 'First Claude turn' }, { origin: 'http://127.0.0.1:4173', phase1: () => phase1 });
    assert.equal((await service.waitForChat(claudeChat.id)).state, 'idle');

    await service.start(claudeChat.id, { requestId: 'claude-r2', text: 'Second Claude turn' }, { origin: 'http://127.0.0.1:4173', phase1: () => phase1 });
    const claudeAfter = await service.waitForChat(claudeChat.id);
    assert.equal(claudeAfter.state, 'idle');
    assert.equal(claudeCalls.length, 3);
    assert.equal(claudeCalls[1].threadId, 'fresh-claude-sess-2');
    assert.equal(claudeCalls[2].threadId, undefined);
    assert.match(claudeCalls[2].prompt, /<openmotion-compacted-history>/);

    // Auth errors on --resume must NEVER retry blindly.
    claudeFailMode = 'auth';
    await service.start(claudeChat.id, { requestId: 'claude-r3', text: 'Third Claude turn' }, { origin: 'http://127.0.0.1:4173', phase1: () => phase1 });
    const claudeAuthFail = await service.waitForChat(claudeChat.id);
    assert.equal(claudeAuthFail.state, 'failed');
    assert.equal(claudeCalls.length, 4);

    await tracking.flush();
    const turnEvents = tracked.filter(e => e.event === 'super_agent_turn_result');
    assert.equal(turnEvents.length, 5);
    assert.equal(turnEvents[0].properties.turn_index, 1);
    assert.equal(turnEvents[0].properties.is_resume, false);
    assert.equal(turnEvents[0].properties.resumed_from_stale, false);
    assert.equal(turnEvents[0].properties.failed_stage, undefined);
    assert.equal(turnEvents[1].properties.turn_index, 2);
    assert.equal(turnEvents[1].properties.is_resume, true);
    assert.equal(turnEvents[1].properties.resumed_from_stale, true);
    assert.equal(turnEvents[1].properties.failed_stage, undefined);
    assert.equal(turnEvents[2].properties.turn_index, 1);
    assert.equal(turnEvents[2].properties.is_resume, false);
    assert.equal(turnEvents[2].properties.resumed_from_stale, false);
    assert.equal(turnEvents[3].properties.turn_index, 2);
    assert.equal(turnEvents[3].properties.is_resume, true);
    assert.equal(turnEvents[3].properties.resumed_from_stale, true);
    assert.equal(turnEvents[4].properties.turn_index, 3);
    assert.equal(turnEvents[4].properties.is_resume, true);
    assert.equal(turnEvents[4].properties.resumed_from_stale, false);
    assert.equal(turnEvents[4].properties.error_code, 'AUTH_ERROR');
    assert.equal(turnEvents[4].properties.failed_stage, 'spawn');
  } finally {
    await service.close();
  }
}));

test('Super Agent sign-in failure records errorCode, keeps hidden instructions, and switching Agent carries the conversation', () => fixture(async store => {
  const phase1 = new Phase1Service(store, pluginRoot, {
    origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: async fn => fn(),
    cancel: async () => ({ id: 'x', state: 'cancelled' } as any),
  });
  const tracked: PendingEvent[] = [];
  const tracking = createTracker({
    registry: omEvents, entrypoint: 'worker', enabled: true, flushIntervalMs: 0,
    send: async batch => { tracked.push(...batch); return 'accepted'; },
  });
  let codexPrompt = '';
  let codexFailNextTurn = false;
  class RecordingCodexRpc {
    private onMessage: (m: any) => void;
    constructor(_bin: string, _cwd: string, onMessage: (m: any) => void) { this.onMessage = onMessage; }
    send(_payload: any) {}
    async request(method: string, params: any) {
      if (method === 'initialize') return { userAgent: 'codex-cli 0.166.0' };
      if (method === 'model/list') return { data: [] };
      if (method === 'thread/start') return { thread: { id: 'codex-after-switch' } };
      if (method === 'thread/resume') return { thread: { id: params.threadId } };
      if (method === 'turn/start') {
        codexPrompt = String(params?.input?.[0]?.text ?? '');
        if (codexFailNextTurn) {
          codexFailNextTurn = false;
          throw new Error('HTTP 401 Unauthorized: please login');
        }
        setTimeout(() => {
          this.onMessage({ method: 'item/completed', params: { item: { id: 'a1', type: 'agentMessage', text: 'Done on Codex' } } });
          this.onMessage({ method: 'turn/completed', params: { turn: { id: 't1', status: 'completed' } } });
        }, 5);
        return { turn: { id: 't1' } };
      }
      return {};
    }
    close() {}
  }
  const service = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/agent',
    rpc: RecordingCodexRpc as unknown as typeof AssetAgentRpc,
    tracking,
    runClaude: async () => {
      // Claude CLI exits non-zero with only its own stderr: the exit fact must survive for attribution.
      throw Object.assign(new Error('Invalid API key · Please run /login'), { exitCode: 1 });
    },
  });
  try {
    const chat = await service.create({ engine: 'claude', permissionMode: 'auto' });
    await service.start(chat.id, {
      requestId: 'auth-r1', text: 'Make a neon space shooter', hiddenInstructions: 'Selected image model: test-model', mode: 'game',
    }, { origin: 'http://127.0.0.1:4173', phase1: () => phase1 });
    const failed = await service.waitForChat(chat.id);
    assert.equal(failed.state, 'failed');
    assert.equal(failed.errorCode, 'AUTH_ERROR');
    const firstUser = failed.messages.find(m => m.role === 'user');
    assert.equal(firstUser?.hiddenInstructions, 'Selected image model: test-model');
    assert.equal(firstUser?.mode, 'game');

    // "Use Codex instead" whose first turn also fails keeps the carried conversation for the next retry.
    codexFailNextTurn = true;
    await service.start(chat.id, {
      requestId: 'auth-r1b', text: 'Make a neon space shooter', engine: 'codex',
    }, { origin: 'http://127.0.0.1:4173', phase1: () => phase1 });
    const switchFailed = await service.waitForChat(chat.id);
    assert.equal(switchFailed.state, 'failed');
    assert.match(codexPrompt, /continues with a different Agent/);
    assert.ok(switchFailed.engineSwitchHistory);
    codexPrompt = '';

    // Retry on Codex: the fresh session still receives the conversation so far.
    await service.start(chat.id, {
      requestId: 'auth-r2', text: 'Make a neon space shooter', hiddenInstructions: 'Selected image model: test-model', engine: 'codex',
    }, { origin: 'http://127.0.0.1:4173', phase1: () => phase1 });
    const switched = await service.waitForChat(chat.id);
    assert.equal(switched.state, 'idle');
    assert.equal(switched.engine, 'codex');
    assert.equal(switched.errorCode, undefined);
    assert.match(codexPrompt, /continues with a different Agent/);
    assert.match(codexPrompt, /Selected image model: test-model/);
    assert.equal(switched.engineSwitchHistory, undefined);

    await tracking.flush();
    const turnEvents = tracked.filter(e => e.event === 'super_agent_turn_result');
    assert.equal(turnEvents[0].properties.error_code, 'AUTH_ERROR');
    assert.equal(turnEvents[0].properties.error_detail, 'auth_rejected');
    assert.equal(turnEvents[0].properties.error_signature, 'exit_1');
    assert.equal(turnEvents[1].properties.error_code, 'AUTH_ERROR');
    assert.equal(turnEvents[2].properties.outcome, 'completed');
    assert.equal(turnEvents[2].properties.error_signature, undefined);
  } finally {
    await service.close();
  }
}));

test('Super Agent preserves runnable game deliverables on TIMEOUT while keeping untouched scaffolds in building state and emits granular turn telemetry', () => fixture(async store => {
  const phase1 = new Phase1Service(store, pluginRoot, {
    origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: async fn => fn(),
    cancel: async () => ({ id: 'x', state: 'cancelled' } as any),
  });
  const tracked: PendingEvent[] = [];
  const tracking = createTracker({
    registry: omEvents,
    entrypoint: 'worker',
    enabled: true,
    flushIntervalMs: 0,
    send: async batch => { tracked.push(...batch); return 'accepted'; },
  });

  let serviceRef!: SuperAgentConversations;
  let activeChatId = '';
  let writeRunnableCode = true;
  let createdGameId = '';

  class TimeoutGameRpc {
    private onMessage: (m: any) => void;
    constructor(_bin: string, _cwd: string, onMessage: (m: any) => void) {
      this.onMessage = onMessage;
    }
    async send(payload: any) {
      if (payload?.id === 701) {
        const text = payload?.result?.contentItems?.[0]?.text ?? '{}';
        const parsed = JSON.parse(text);
        createdGameId = String(parsed?.game?.id || '');
        if (writeRunnableCode) {
          this.onMessage({
            id: 702,
            method: 'item/tool/call',
            params: {
              callId: 'timeout-write-1',
              tool: 'openmotion_game_write_files',
              arguments: {
                id: createdGameId,
                files: [{ path: 'index.html', content: '<!doctype html><canvas id="game"></canvas><script>console.log("ok")</script>' }],
              },
            },
          });
        } else {
          setTimeout(() => void serviceRef.stop(activeChatId, 'Agent session timed out. Existing projects and assets remain saved.'), 15);
        }
      } else if (payload?.id === 702) {
        await verifyAuthoredGame(store.directory, createdGameId);
        setTimeout(() => void serviceRef.stop(activeChatId, Object.assign(new Error('Agent session timed out. Existing projects and assets remain saved.'), { turnLimitReached: true })), 15);
      }
    }
    async request(method: string) {
      if (method === 'initialize') return { userAgent: 'codex-cli 0.166.0' };
      if (method === 'model/list') return { data: [] };
      if (method === 'thread/start') return { thread: { id: 'timeout-thread-1' } };
      if (method === 'turn/start') {
        setTimeout(() => {
          this.onMessage({
            id: 701,
            method: 'item/tool/call',
            params: { callId: 'timeout-create-1', tool: 'openmotion_game_create', arguments: { prompt: 'Space dodge arcade game' } },
          });
        }, 5);
        return { turn: { id: 'timeout-turn-1' } };
      }
      return {};
    }
    close() {}
  }

  serviceRef = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/codex',
    rpc: TimeoutGameRpc as unknown as typeof AssetAgentRpc,
    tracking,
  });

  try {
    // 1) Turn wrote runnable game code before timing out -> game promoted to ready & playable card presented.
    writeRunnableCode = true;
    const chat1 = await serviceRef.create({ engine: 'codex', intent: 'game', permissionMode: 'auto' });
    activeChatId = chat1.id;
    await serviceRef.start(chat1.id, { requestId: 'to-runnable-1', mode: 'game', text: 'Build a space dodge game' }, {
      origin: 'http://127.0.0.1:4173',
      phase1: () => phase1,
    });
    const done1 = await serviceRef.waitForChat(chat1.id);
    assert.equal(done1.state, 'failed');
    assert.equal(done1.errorCode, 'TIMEOUT');
    assert.equal(done1.turnLimitReached, true);
    const game1 = await gameProjectsFor(store.directory).get(createdGameId);
    assert.equal(game1?.status, 'ready');
    const card1 = done1.artifacts.find(a => a.id === `game:${createdGameId}`);
    assert.ok(card1, 'timed-out turn with written runnable code should preserve a playable game artifact card');
    assert.equal(card1.buildPhase, 'ready');

    // 2) Turn only created an untouched scaffold before timing out -> remains building and is NOT promoted.
    writeRunnableCode = false;
    createdGameId = '';
    const chat2 = await serviceRef.create({ engine: 'codex', intent: 'game', permissionMode: 'auto' });
    activeChatId = chat2.id;
    await serviceRef.start(chat2.id, { requestId: 'to-empty-2', mode: 'game', text: 'Build another game' }, {
      origin: 'http://127.0.0.1:4173',
      phase1: () => phase1,
    });
    const done2 = await serviceRef.waitForChat(chat2.id);
    assert.equal(done2.state, 'failed');
    assert.equal(done2.errorCode, 'TIMEOUT');
    assert.equal(done2.turnLimitReached, undefined);
    const game2 = await gameProjectsFor(store.directory).get(createdGameId);
    assert.equal(game2?.status, 'draft');
    assert.equal(done2.artifacts.find(a => a.id === `game:${createdGameId}`)?.buildPhase, undefined);

    await tracking.flush();
    const timeoutEvents = tracked.filter(e => e.event === 'super_agent_turn_result');
    assert.equal(timeoutEvents.length, 2);
    assert.equal(timeoutEvents[0].properties.error_code, 'TIMEOUT');
    assert.equal(timeoutEvents[0].properties.failed_stage, 'turn');
    assert.equal(timeoutEvents[0].properties.turn_artifact_count, 1);
    assert.equal(timeoutEvents[0].properties.game_ready_after_turn, true);
    assert.ok(Number(timeoutEvents[0].properties.artifact_count) >= 1);
    assert.equal(timeoutEvents[1].properties.error_code, 'TIMEOUT');
    assert.equal(timeoutEvents[1].properties.failed_stage, 'turn');
    assert.equal(timeoutEvents[1].properties.turn_artifact_count, 0);
    assert.equal(timeoutEvents[1].properties.game_ready_after_turn, false);
  } finally {
    await serviceRef.close();
  }
}));

test('A successful ACP turn is persisted before the MCP relay finishes closing', () => fixture(async store => {
  const closing = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const service = new SuperAgentConversations(store, {
    resolve: async () => process.execPath,
    runAcp: async ({ callbacks }) => {
      await callbacks.onStage?.('turn');
      await callbacks.onMessageComplete('acp-answer', 'Finished the draft.');
      await callbacks.onStage?.('finalize');
    },
  });
  Object.assign(service, {
    startClaudeMcpServer: async () => ({
      url: 'http://127.0.0.1:4173/mcp',
      token: 'relay-test-token',
      close: async () => { closing.resolve(); await release.promise; },
    }),
  });
  try {
    const chat = await service.create({ engine: 'deepseek-harness' });
    await service.start(chat.id, { requestId: 'acp-relay-teardown', text: 'Finish a draft' }, {
      origin: 'http://127.0.0.1:4173',
      phase1: () => { throw new Error('Unexpected MCP tool call'); },
    });
    const result = await service.waitForChat(chat.id, AbortSignal.timeout(2000));
    await closing.promise;
    assert.equal(result.state, 'idle');
    assert.ok(result.messages.some(message => message.text === 'Finished the draft.'));
    assert.equal(result.error, undefined);
  } finally {
    release.resolve();
    await service.close();
  }
}));

test('DeepSeek malformed tool arguments preserve a validated game and leave an untouched draft unpromoted', () => fixture(async store => {
  const origin = 'http://127.0.0.1:4173';
  const phase1 = new Phase1Service(store, pluginRoot, {
    origin: () => origin,
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: async fn => fn(),
    cancel: async () => ({ id: 'x', state: 'cancelled' } as any),
  });
  let variant: 'runnable' | 'invalid' | 'untouched' = 'runnable';
  let gameId = '';
  let promptCalls = 0;
  const service = new SuperAgentConversations(store, {
    resolve: async () => process.execPath,
    runAcp: async ({ mcpServers, callbacks }) => {
      promptCalls++;
      await callbacks.onStage?.('turn');
      const env = Object.fromEntries(mcpServers[0].env!.map(({ name, value }) => [name, value]));
      const call = async (id: number, name: string, args: Record<string, unknown>) => {
        const response = await fetch(env.APP_MCP_URL, {
          method: 'POST',
          headers: { authorization: `Bearer ${env.APP_MCP_TOKEN}`, 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }),
        });
        const packet = await response.json();
        const result = JSON.parse(packet.result?.content?.[0]?.text ?? '{}');
        assert.equal(packet.result?.isError, false, JSON.stringify(result));
        return result;
      };
      const created = await call(1, 'openmotion_game_create', { prompt: 'Create a small canvas game' });
      gameId = created.game.id;
      if (variant !== 'untouched') {
        await call(2, 'openmotion_game_write_files', {
          id: gameId,
          files: [
            { path: 'index.html', content: '<!doctype html><canvas id="game"></canvas><script type="module" src="./main.js"></script>' },
            { path: 'main.js', content: variant === 'invalid' ? 'import "./missing-module.js";' : 'document.querySelector("canvas").getContext("2d").fillRect(0, 0, 20, 20);' },
          ],
        });
      }
      if (variant === 'runnable') await verifyAuthoredGame(store.directory, gameId);
      throw Object.assign(new Error('Internal error: Tool input is invalid JSON'), { rpcCode: -32603 });
    },
  });
  try {
    for (const scenario of ['runnable', 'invalid', 'untouched'] as const) {
      variant = scenario;
      const chat = await service.create({ engine: 'deepseek-harness', intent: 'game', permissionMode: 'auto' });
      await service.start(chat.id, { requestId: `deepseek-malformed-${scenario}`, mode: 'game', text: 'Create a small game' }, {
        origin, phase1: () => phase1,
      });
      const result = await service.waitForChat(chat.id);
      assert.equal(result.state, 'failed', result.error);
      assert.equal(result.errorCode, 'MODEL_ERROR', result.error);
      const game = await gameProjectsFor(store.directory).get(gameId);
      const artifact = result.artifacts.find(item => item.id === `game:${gameId}`);
      assert.equal(game?.status === 'ready', scenario === 'runnable', scenario);
      assert.equal(artifact?.buildPhase === 'ready', scenario === 'runnable', scenario);
    }
    assert.equal(promptCalls, 3);
  } finally {
    await service.close();
  }
}));

test('Super Agent real-process failures emit granular SPAWN_FAILED and PROCESS_EXITED telemetry end-to-end', () => fixture(async store => {
  const phase1 = new Phase1Service(store, pluginRoot, {
    origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: async fn => fn(),
    cancel: async () => ({ id: 'x', state: 'cancelled' } as any),
  });
  const tracked: PendingEvent[] = [];
  const tracking = createTracker({
    registry: omEvents,
    entrypoint: 'worker',
    enabled: true,
    flushIntervalMs: 0,
    send: async batch => { tracked.push(...batch); return 'accepted'; },
  });

  // Case A: Real AssetAgentRpc spawn ENOENT -> SPAWN_FAILED
  const spawnService = new SuperAgentConversations(store, {
    resolve: async () => path.join(store.directory, 'nonexistent-codex-bin'),
    tracking,
  });
  // Case B: Real Claude CLI process exiting with code 1 -> PROCESS_EXITED
  const exitService = new SuperAgentConversations(store, {
    resolve: async () => '/bin/sh',
    tracking,
    runClaude: async () => {
      throw new Error('Claude Code exited with status 1');
    },
  });
  try {
    const c1 = await spawnService.create({ engine: 'codex', permissionMode: 'auto' });
    await spawnService.start(c1.id, { requestId: 'real-spawn-1', text: 'Hello' }, { origin: 'http://127.0.0.1:4173', phase1: () => phase1 });
    const d1 = await spawnService.waitForChat(c1.id);
    assert.equal(d1.state, 'failed');
    assert.match(d1.error ?? '', /Could not start Agent process \(ENOENT\)/);

    const c2 = await exitService.create({ engine: 'claude', permissionMode: 'auto' });
    await exitService.start(c2.id, { requestId: 'real-exit-1', text: 'Hello' }, { origin: 'http://127.0.0.1:4173', phase1: () => phase1 });
    const d2 = await exitService.waitForChat(c2.id);
    assert.equal(d2.state, 'failed');

    await tracking.flush();
    const events = tracked.filter(e => e.event === 'super_agent_turn_result');
    assert.equal(events.length, 2);
    assert.equal(events[0].properties.error_code, 'SPAWN_FAILED');
    assert.equal(events[0].properties.failed_stage, 'spawn');
    assert.equal(events[1].properties.error_code, 'PROCESS_EXITED');
    assert.equal(events[1].properties.failed_stage, 'spawn');
  } finally {
    await spawnService.close();
    await exitService.close();
  }
}));

test('super_agent_turn_result isolates per-turn deliverables, backfills runtime model_id, and tags lifecycle failed_stage', () => fixture(async store => {
  const phase1 = new Phase1Service(store, pluginRoot, {
    origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: async fn => fn(),
    cancel: async () => ({ id: 'x', state: 'cancelled' } as any),
  });
  const tracked: PendingEvent[] = [];
  const tracking = createTracker({
    registry: omEvents,
    entrypoint: 'worker',
    enabled: true,
    flushIntervalMs: 0,
    send: async batch => { tracked.push(...batch); return 'accepted'; },
  });

  let codexMode: 'game_ok' | 'fail_session' | 'fail_init' = 'game_ok';
  let createdGameId = '';
  class TelemetryCodexRpc {
    private onMessage: (m: any) => void;
    constructor(_bin: string, _cwd: string, onMessage: (m: any) => void) {
      this.onMessage = onMessage;
    }
    async send(payload: any) {
      if (payload?.id === 801) {
        const parsed = JSON.parse(payload?.result?.contentItems?.[0]?.text ?? '{}');
        createdGameId = String(parsed?.game?.id || '');
        this.onMessage({
          id: 802,
          method: 'item/tool/call',
          params: {
            callId: 'tel-write',
            tool: 'openmotion_game_write_files',
            arguments: {
              id: createdGameId,
              files: [{ path: 'index.html', content: '<!doctype html><canvas id="game"></canvas>' }],
            },
          },
        });
      } else if (payload?.id === 802) {
        await verifyAuthoredGame(store.directory, createdGameId);
        this.onMessage({
          id: 803,
          method: 'item/tool/call',
          params: {
            callId: 'tel-ready',
            tool: 'openmotion_game_set_status',
            arguments: { id: createdGameId, status: 'ready' },
          },
        });
      } else if (payload?.id === 803) {
        this.onMessage({ method: 'item/completed', params: { item: { id: 'a1', type: 'agentMessage', text: 'Game ready.' } } });
        this.onMessage({ method: 'turn/completed', params: { turn: { id: 't1', status: 'completed' } } });
      }
    }
    async request(method: string) {
      if (method === 'initialize') {
        if (codexMode === 'fail_init') throw new Error('Invalid Agent protocol response');
        return { userAgent: 'codex-cli 0.166.0' };
      }
      if (method === 'model/list') return { data: [] };
      if (method === 'thread/start') return { thread: { id: 'tel-codex-thread' }, model: 'gpt-5.3-codex' };
      if (method === 'thread/resume') {
        if (codexMode === 'fail_session') throw new Error('401 Unauthorized');
        return { thread: { id: 'tel-codex-thread' }, model: 'gpt-5.3-codex' };
      }
      if (method === 'turn/start') {
        setTimeout(() => {
          this.onMessage({
            id: 801,
            method: 'item/tool/call',
            params: { callId: 'tel-create', tool: 'openmotion_game_create', arguments: { prompt: 'Pixel dash' } },
          });
        }, 5);
        return { turn: { id: 't1' } };
      }
      return {};
    }
    close() {}
  }

  let claudeMode: 'ok' | 'fail_finalize' | 'fail_runtime' = 'ok';
  const service = new SuperAgentConversations(store, {
    resolve: async bin => `/usr/local/bin/${bin}`,
    rpc: TelemetryCodexRpc as unknown as typeof AssetAgentRpc,
    tracking,
    runClaude: async ({ onEvent, onStage }) => {
      if (claudeMode === 'fail_runtime') {
        throw new Error('Bridge machine is offline');
      }
      onStage?.('initialize');
      await onEvent({ type: 'system', session_id: 'tel-claude-1', model: 'claude-sonnet-4-5-20250929' });
      await onEvent({ type: 'assistant', message: { content: [{ type: 'text', text: 'Done.' }] } });
      await onEvent({ type: 'result', is_error: false, usage: { input_tokens: 10, output_tokens: 5 } });
      if (claudeMode === 'fail_finalize') {
        throw new Error('Claude Code exited with status 1');
      }
    },
  });

  try {
    // 1) Codex turn 1 on default model creates ready game -> backfills model_id, turn_artifact_count=1, game_ready_after_turn=true
    const chat = await service.create({ engine: 'codex', model: 'default', intent: 'game', permissionMode: 'auto' });
    await service.start(chat.id, { requestId: 'tel-1', mode: 'game', text: 'Build pixel dash' }, { origin: 'http://127.0.0.1:4173', phase1: () => phase1 });
    assert.equal((await service.waitForChat(chat.id)).state, 'idle');

    // 2) Codex turn 2 on same chat fails at thread/resume -> cumulative artifact_count stays 1, but turn_artifact_count=0 and game_ready_after_turn=false
    codexMode = 'fail_session';
    await service.start(chat.id, { requestId: 'tel-2', text: 'Add powerups' }, { origin: 'http://127.0.0.1:4173', phase1: () => phase1 });
    assert.equal((await service.waitForChat(chat.id)).state, 'failed');

    // 3) Codex failure during initialize -> failed_stage='initialize' and unset model_id (never literal 'default')
    codexMode = 'fail_init';
    const initChat = await service.create({ engine: 'codex', model: 'default', permissionMode: 'auto' });
    await service.start(initChat.id, { requestId: 'tel-3', text: 'Hello' }, { origin: 'http://127.0.0.1:4173', phase1: () => phase1 });
    assert.equal((await service.waitForChat(initChat.id)).state, 'failed');

    // 4) Runtime unavailable during turn dispatch -> error_code='RUNTIME_UNAVAILABLE', failed_stage='resolve'
    claudeMode = 'fail_runtime';
    const unavailableChat = await service.create({ engine: 'claude', model: 'default', permissionMode: 'auto' });
    await service.start(unavailableChat.id, { requestId: 'tel-4', text: 'Hello' }, { origin: 'http://127.0.0.1:4173', phase1: () => phase1 });
    assert.equal((await service.waitForChat(unavailableChat.id)).state, 'failed');

    // 5) Claude default model backfills model_id from system event; clean turn has no failed_stage
    claudeMode = 'ok';
    const claudeChat = await service.create({ engine: 'claude', model: 'default', permissionMode: 'auto' });
    await service.start(claudeChat.id, { requestId: 'tel-5', text: 'Summarize' }, { origin: 'http://127.0.0.1:4173', phase1: () => phase1 });
    assert.equal((await service.waitForChat(claudeChat.id)).state, 'idle');

    // 6) Claude non-zero exit after result event -> failed_stage='finalize', model_id still backfilled
    claudeMode = 'fail_finalize';
    await service.start(claudeChat.id, { requestId: 'tel-6', text: 'Follow up' }, { origin: 'http://127.0.0.1:4173', phase1: () => phase1 });
    assert.equal((await service.waitForChat(claudeChat.id)).state, 'failed');

    await tracking.flush();
    const events = tracked.filter(e => e.event === 'super_agent_turn_result');
    assert.equal(events.length, 6);

    assert.equal(events[0].properties.outcome, 'completed');
    assert.equal(events[0].properties.model_id, 'gpt-5.3-codex');
    assert.equal(events[0].properties.artifact_count, 1);
    assert.equal(events[0].properties.turn_artifact_count, 1);
    assert.equal(events[0].properties.game_ready_after_turn, true);
    assert.equal(events[0].properties.turn_index, 1);
    assert.equal(events[0].properties.is_resume, false);
    assert.equal(events[0].properties.resumed_from_stale, false);
    assert.equal(events[0].properties.failed_stage, undefined);

    assert.equal(events[1].properties.outcome, 'failed');
    assert.equal(events[1].properties.model_id, undefined);
    assert.equal(events[1].properties.artifact_count, 1);
    assert.equal(events[1].properties.turn_artifact_count, 0);
    assert.equal(events[1].properties.game_ready_after_turn, false);
    assert.equal(events[1].properties.turn_index, 2);
    assert.equal(events[1].properties.is_resume, true);
    assert.equal(events[1].properties.resumed_from_stale, false);
    assert.equal(events[1].properties.error_code, 'AUTH_ERROR');
    assert.equal(events[1].properties.failed_stage, 'session');

    assert.equal(events[2].properties.model_id, undefined);
    assert.equal(events[2].properties.error_code, 'PROTOCOL_ERROR');
    assert.equal(events[2].properties.failed_stage, 'initialize');

    assert.equal(events[3].properties.model_id, undefined);
    assert.equal(events[3].properties.error_code, 'RUNTIME_UNAVAILABLE');
    assert.equal(events[3].properties.failed_stage, 'resolve');

    assert.equal(events[4].properties.outcome, 'completed');
    assert.equal(events[4].properties.model_id, 'claude-sonnet-4-5-20250929');
    assert.equal(events[4].properties.turn_index, 1);
    assert.equal(events[4].properties.is_resume, false);
    assert.equal(events[4].properties.failed_stage, undefined);

    assert.equal(events[5].properties.outcome, 'failed');
    assert.equal(events[5].properties.model_id, 'claude-sonnet-4-5-20250929');
    assert.equal(events[5].properties.turn_index, 2);
    assert.equal(events[5].properties.is_resume, true);
    assert.equal(events[5].properties.error_code, 'PROCESS_EXITED');
    assert.equal(events[5].properties.failed_stage, 'finalize');
  } finally {
    await service.close();
  }
}));

test('super_agent_turn_result keeps turn_index monotonic past 600-message pruning and excludes read-only game lookups from game_ready_after_turn', () => fixture(async store => {
  const phase1 = new Phase1Service(store, pluginRoot, {
    origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: async fn => fn(),
    cancel: async () => ({ id: 'x', state: 'cancelled' } as any),
  });
  const tracked: PendingEvent[] = [];
  const tracking = createTracker({
    registry: omEvents,
    entrypoint: 'worker',
    enabled: true,
    flushIntervalMs: 0,
    send: async batch => { tracked.push(...batch); return 'accepted'; },
  });

  let createdGameId = '';
  let turnCounter = 0;
  class PruneAndReadOnlyCodexRpc {
    private onMessage: (m: any) => void;
    constructor(_bin: string, _cwd: string, onMessage: (m: any) => void) {
      this.onMessage = onMessage;
    }
    async send(payload: any) {
      if (payload?.id === 901) {
        const parsed = JSON.parse(payload?.result?.contentItems?.[0]?.text ?? '{}');
        createdGameId = String(parsed?.game?.id || '');
        this.onMessage({
          id: 902,
          method: 'item/tool/call',
          params: {
            callId: 'pr-write',
            tool: 'openmotion_game_write_files',
            arguments: {
              id: createdGameId,
              files: [{ path: 'index.html', content: '<!doctype html><canvas id="game"></canvas>' }],
            },
          },
        });
      } else if (payload?.id === 902) {
        await verifyAuthoredGame(store.directory, createdGameId);
        this.onMessage({
          id: 903,
          method: 'item/tool/call',
          params: {
            callId: 'pr-ready',
            tool: 'openmotion_game_set_status',
            arguments: { id: createdGameId, status: 'ready' },
          },
        });
      } else if (payload?.id === 903) {
        this.onMessage({ method: 'item/completed', params: { item: { id: 'a1', type: 'agentMessage', text: 'Created game.' } } });
        this.onMessage({ method: 'turn/completed', params: { turn: { id: 't1', status: 'completed' } } });
      } else if (payload?.id === 904) {
        this.onMessage({ method: 'item/completed', params: { item: { id: 'a2', type: 'agentMessage', text: 'Read game status.' } } });
        this.onMessage({ method: 'turn/completed', params: { turn: { id: 't2', status: 'completed' } } });
      }
    }
    async request(method: string) {
      if (method === 'initialize') return { userAgent: 'codex-cli 0.166.0' };
      if (method === 'model/list') return { data: [] };
      if (method === 'thread/start' || method === 'thread/resume') return { thread: { id: 'prune-codex-thread' }, model: 'gpt-5.3-codex' };
      if (method === 'turn/start') {
        turnCounter += 1;
        if (turnCounter === 1) {
          setTimeout(() => {
            this.onMessage({
              id: 901,
              method: 'item/tool/call',
              params: { callId: 'pr-create', tool: 'openmotion_game_create', arguments: { prompt: 'Brick breaker' } },
            });
          }, 5);
        } else if (turnCounter === 2) {
          // Follow-up turn only performs a read-only openmotion_game_get against the already-ready game from Turn 1.
          setTimeout(() => {
            this.onMessage({
              id: 904,
              method: 'item/tool/call',
              params: { callId: 'pr-get', tool: 'openmotion_game_get', arguments: { id: createdGameId } },
            });
          }, 5);
        } else {
          setTimeout(() => {
            this.onMessage({ method: 'item/completed', params: { item: { id: `a-${turnCounter}`, type: 'agentMessage', text: 'Done.' } } });
            this.onMessage({ method: 'turn/completed', params: { turn: { id: `t-${turnCounter}`, status: 'completed' } } });
          }, 5);
        }
        return { turn: { id: `t-${turnCounter}` } };
      }
      return {};
    }
    close() {}
  }

  const service = new SuperAgentConversations(store, {
    resolve: async bin => `/usr/local/bin/${bin}`,
    rpc: PruneAndReadOnlyCodexRpc as unknown as typeof AssetAgentRpc,
    tracking,
  });

  try {
    // Turn 1: creates and delivers a ready game.
    const chat = await service.create({ engine: 'codex', model: 'default', intent: 'game', permissionMode: 'auto' });
    await service.start(chat.id, { requestId: 'pr-1', mode: 'game', text: 'Build brick breaker' }, { origin: 'http://127.0.0.1:4173', phase1: () => phase1 });
    assert.equal((await service.waitForChat(chat.id)).state, 'idle');

    // Turn 2: succeeds with a read-only openmotion_game_get -> must NOT report game_ready_after_turn=true or turn_artifact_count>0.
    await service.start(chat.id, { requestId: 'pr-2', text: 'What is the title of the game?' }, { origin: 'http://127.0.0.1:4173', phase1: () => phase1 });
    assert.equal((await service.waitForChat(chat.id)).state, 'idle');

    // Push chat history past the 600-message pruning limit so earlier user messages are evicted on the next pushMessage.
    const chatFile = await service.file(chat.id);
    const persisted = JSON.parse(await readFile(chatFile, 'utf8'));
    for (let i = 0; i < 605; i += 1) {
      persisted.messages.push({ id: `filler-${i}`, role: 'assistant', text: 'step', createdAt: 1000 + i, status: 'completed' });
    }
    await writeFile(chatFile, JSON.stringify(persisted));

    // Turn 3: after pruning removes the earlier user messages, turn_index must still advance monotonically to 3.
    await service.start(chat.id, { requestId: 'pr-3', text: 'Third user turn after prune' }, { origin: 'http://127.0.0.1:4173', phase1: () => phase1 });
    const afterTurn3 = await service.waitForChat(chat.id);
    assert.equal(afterTurn3.state, 'idle');
    assert.equal(afterTurn3.turnCount, 3);
    assert.ok(afterTurn3.messages.filter(m => m.role === 'user').length < 3, 'expected earlier user messages to be pruned');

    await tracking.flush();
    const events = tracked.filter(e => e.event === 'super_agent_turn_result');
    assert.equal(events.length, 3);

    assert.equal(events[0].properties.turn_index, 1);
    assert.equal(events[0].properties.turn_artifact_count, 1);
    assert.equal(events[0].properties.game_ready_after_turn, true);

    assert.equal(events[1].properties.outcome, 'completed');
    assert.equal(events[1].properties.turn_index, 2);
    assert.equal(events[1].properties.artifact_count, 1);
    assert.equal(events[1].properties.turn_artifact_count, 0);
    assert.equal(events[1].properties.game_ready_after_turn, false);

    assert.equal(events[2].properties.outcome, 'completed');
    assert.equal(events[2].properties.turn_index, 3);
    assert.equal(events[2].properties.is_resume, true);
  } finally {
    await service.close();
  }
}));

test('carries unfinished game draft across turns, reuses untouched draft on duplicate openmotion_game_create, and still creates a new game once the first is edited or ready', () => fixture(async store => {
  const phase1 = new Phase1Service(store, pluginRoot, {
    origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: async fn => fn(),
    cancel: async () => ({ id: 'x', state: 'cancelled' } as any),
  });
  const tracked: PendingEvent[] = [];
  const tracking = createTracker({
    registry: omEvents,
    entrypoint: 'worker',
    enabled: true,
    flushIntervalMs: 0,
    send: async batch => { tracked.push(...batch); return 'accepted'; },
  });

  const games = gameProjectsFor(store.directory);
  const scaffolded = await games.create({
    prompt: 'Neon runner',
    genre: 'shooter',
    style: 'pixel',
    setting: null,
    multiplayer: false,
    orientation: 'portrait',
    playableAd: true,
  });
  const draftId = scaffolded.game.id;
  assert.equal(await games.isUntouchedDraft(draftId), true);

  const promptsByTurn: string[] = [];
  const createToolResponses: any[] = [];
  let turnCounter = 0;

  class DraftContinuityCodexRpc {
    private onMessage: (m: any) => void;
    constructor(_bin: string, _cwd: string, onMessage: (m: any) => void) {
      this.onMessage = onMessage;
    }
    async send(payload: any) {
      if (payload?.id === 951) {
        const parsed = JSON.parse(payload?.result?.contentItems?.[0]?.text ?? '{}');
        createToolResponses.push(parsed);
        this.onMessage({
          id: 952,
          method: 'item/tool/call',
          params: {
            callId: 'dc-write',
            tool: 'openmotion_game_write_files',
            arguments: {
              id: parsed?.game?.id,
              files: [{ path: 'index.html', content: '<!doctype html><canvas id="game"></canvas><script>window.__ok=1;</script>' }],
            },
          },
        });
      } else if (payload?.id === 952) {
        await verifyAuthoredGame(store.directory, draftId);
        this.onMessage({
          id: 953,
          method: 'item/tool/call',
          params: {
            callId: 'dc-ready',
            tool: 'openmotion_game_set_status',
            arguments: { id: draftId, status: 'ready' },
          },
        });
      } else if (payload?.id === 953) {
        this.onMessage({ method: 'item/completed', params: { item: { id: 'a-dc-2', type: 'agentMessage', text: 'Finished draft.' } } });
        this.onMessage({ method: 'turn/completed', params: { turn: { id: 't-dc-2', status: 'completed' } } });
      } else if (payload?.id === 954) {
        const parsed = JSON.parse(payload?.result?.contentItems?.[0]?.text ?? '{}');
        createToolResponses.push(parsed);
        this.onMessage({ method: 'item/completed', params: { item: { id: 'a-dc-3', type: 'agentMessage', text: 'Created second game.' } } });
        this.onMessage({ method: 'turn/completed', params: { turn: { id: 't-dc-3', status: 'completed' } } });
      }
    }
    async request(method: string, params?: any) {
      if (method === 'initialize') return { userAgent: 'codex-cli 0.166.0' };
      if (method === 'model/list') return { data: [] };
      if (method === 'thread/start' || method === 'thread/resume') return { thread: { id: 'dc-codex-thread' }, model: 'gpt-5.3-codex' };
      if (method === 'turn/start') {
        turnCounter += 1;
        const promptText = Array.isArray(params?.input)
          ? params.input.map((part: any) => String(part?.text ?? '')).join('\n')
          : '';
        promptsByTurn.push(promptText);
        if (turnCounter === 1) {
          // Turn 1 pauses before writing any files (e.g. sign-in or clarification pause).
          setTimeout(() => {
            this.onMessage({ method: 'item/completed', params: { item: { id: 'a-dc-1', type: 'agentMessage', text: 'Please sign in first.' } } });
            this.onMessage({ method: 'turn/completed', params: { turn: { id: 't-dc-1', status: 'completed' } } });
          }, 5);
        } else if (turnCounter === 2) {
          // Turn 2 mistakenly calls openmotion_game_create without specifying orientation/playableAd.
          setTimeout(() => {
            this.onMessage({
              id: 951,
              method: 'item/tool/call',
              params: {
                callId: 'dc-create-dup',
                tool: 'openmotion_game_create',
                arguments: { prompt: 'Neon runner with double jump' },
              },
            });
          }, 5);
        } else if (turnCounter === 3) {
          // Turn 3 asks for a brand-new second game after draftId is ready -> must create a new game ID.
          setTimeout(() => {
            this.onMessage({
              id: 954,
              method: 'item/tool/call',
              params: {
                callId: 'dc-create-second',
                tool: 'openmotion_game_create',
                arguments: { prompt: 'Minimalist chess puzzle' },
              },
            });
          }, 5);
        }
        return { turn: { id: `t-dc-${turnCounter}` } };
      }
      return {};
    }
    close() {}
  }

  const service = new SuperAgentConversations(store, {
    resolve: async bin => `/usr/local/bin/${bin}`,
    rpc: DraftContinuityCodexRpc as unknown as typeof AssetAgentRpc,
    tracking,
  });

  try {
    const chat = await service.create({ engine: 'codex', model: 'default', intent: 'game', permissionMode: 'auto' });
    await service.start(
      chat.id,
      {
        requestId: 'dc-1',
        mode: 'game',
        text: 'Make a neon runner game',
        attachments: [{ kind: 'game-project', id: draftId, title: 'Neon runner' }],
      },
      { origin: 'http://127.0.0.1:4173', phase1: () => phase1 },
    );
    assert.equal((await service.waitForChat(chat.id)).state, 'idle');

    // Turn 2 has no explicit attachments (simulating a user replying "Continue" after sign-in/upgrade).
    await service.start(
      chat.id,
      { requestId: 'dc-2', text: 'Continue building the game' },
      { origin: 'http://127.0.0.1:4173', phase1: () => phase1 },
    );
    assert.equal((await service.waitForChat(chat.id)).state, 'idle');

    // Turn 2 must carry the unfinished draft forward in directives and workspace manifest.
    assert.match(promptsByTurn[1], new RegExp(`Active workspace game draft for this conversation: id="${draftId}"`));
    assert.match(promptsByTurn[1], new RegExp(`"id":\\s*"${draftId}"`));

    // Duplicate openmotion_game_create must reuse draftId in place and preserve its portrait playableAd format.
    assert.equal(createToolResponses.length, 1);
    assert.equal(createToolResponses[0]?.reusedExistingDraft, true);
    assert.equal(createToolResponses[0]?.game?.id, draftId);
    assert.equal(createToolResponses[0]?.game?.orientation, 'portrait');
    assert.equal(createToolResponses[0]?.game?.playableAd, true);
    assert.equal(createToolResponses[0]?.game?.description, 'Neon runner with double jump');
    assert.equal(await games.isUntouchedDraft(draftId), false);
    const mineAfterTurn2 = (await games.catalog()).games.filter(g => g.source === 'mine');
    assert.equal(mineAfterTurn2.length, 1);
    assert.equal(mineAfterTurn2[0].id, draftId);

    // Turn 3: once draftId is ready/edited, it must NOT be carried as an unfinished draft and openmotion_game_create creates a new game.
    await service.start(
      chat.id,
      { requestId: 'dc-3', mode: 'game', text: 'Now build a totally separate chess puzzle game' },
      { origin: 'http://127.0.0.1:4173', phase1: () => phase1 },
    );
    assert.equal((await service.waitForChat(chat.id)).state, 'idle');

    assert.doesNotMatch(promptsByTurn[2], /Active workspace game draft for this conversation/);
    assert.equal(createToolResponses.length, 2);
    assert.notEqual(createToolResponses[1]?.game?.id, draftId);
    assert.equal(createToolResponses[1]?.reusedExistingDraft, undefined);
    const mineAfterTurn3 = (await games.catalog()).games.filter(g => g.source === 'mine');
    assert.equal(mineAfterTurn3.length, 2);

    await tracking.flush();
    const createEvents = tracked.filter(e => e.event === 'mcp_tool_finished' && e.properties.tool_name === 'motion_game_create');
    assert.equal(createEvents.length, 2);
    assert.equal(createEvents[0].properties.game_id, draftId);
    assert.equal(createEvents[1].properties.game_id, createToolResponses[1]?.game?.id);

    // Edited drafts (file edits or metadata updates) must not be reused by reuseDraft, and invalid multiplayer briefs must still throw.
    const metaEditedDraft = await games.create({ prompt: 'Meta draft', multiplayer: false });
    await games.updateMeta(metaEditedDraft.game.id, { title: 'Refined Game Title' });
    assert.equal(await games.isUntouchedDraft(metaEditedDraft.game.id), false);
    assert.equal(await games.reuseDraft(metaEditedDraft.game.id, { prompt: 'Attempt overwrite', multiplayer: false }), null);
    assert.equal((await games.get(metaEditedDraft.game.id)).title, 'Refined Game Title');

    const editedDraft = await games.create({ prompt: 'Edited draft', multiplayer: false });
    await games.write(editedDraft.game.id, [{ path: 'index.html', content: '<!doctype html><p>custom</p>' }]);
    assert.equal(await games.isUntouchedDraft(editedDraft.game.id), false);
    assert.equal(await games.reuseDraft(editedDraft.game.id, { prompt: 'Attempt overwrite', multiplayer: false }), null);
    await assert.rejects(
      () => games.reuseDraft(editedDraft.game.id, { prompt: 'Bad', multiplayer: true }),
      /single-player/i,
    );
  } finally {
    await service.close();
  }
}));

test('Super Agent exposes the lean 15-tool OpenDesign Kernel v2 and preserves all Studio interactive hooks', () => fixture(async store => {
  // 1. normalizeOpenMotionToolName strips host/server prefixes for both openmotion_* and opendesign_*
  const { normalizeOpenMotionToolName } = await import('../shared/super-agent.ts');
  const { extractActionCardFromTool } = await import('../gateway/super-agent.ts');
  assert.equal(normalizeOpenMotionToolName('mcp_openmotion_opendesign_capability_run'), 'opendesign_capability_run');
  assert.equal(normalizeOpenMotionToolName('mcp__openmotion__opendesign_verify'), 'opendesign_verify');
  assert.equal(normalizeOpenMotionToolName('openmotion_opendesign_present'), 'opendesign_present');
  assert.equal(normalizeOpenMotionToolName('opendesign_opendesign_discover'), 'opendesign_discover');
  assert.equal(normalizeOpenMotionToolName('opendesign_job_read'), 'opendesign_job_read');

  // 2. extractActionCardFromTool handles Kernel v2 provider handoff, cloud_web sign-in, and media errors
  const providerCard = extractActionCardFromTool(
    'mcp_openmotion_opendesign_present',
    { target: 'workspace_surface', surface: 'providers', entry: 'agent_media_upgrade_free' },
    { previewUrl: 'http://127.0.0.1:4173/settings/providers' },
    true,
  );
  assert.equal(providerCard?.kind, 'upgrade_free');
  const cloudWebSignInCard = extractActionCardFromTool(
    'opendesign_publish',
    { target: 'cloud_web', action: 'publish', studio: 'game', projectId: 'g-42' },
    { error: 'OPENDESIGN_SIGN_IN_REQUIRED: Sign in with OpenDesign to publish.' },
    false,
  );
  assert.equal(cloudWebSignInCard?.kind, 'web_publish_sign_in');
  assert.equal(cloudWebSignInCard?.targetKind, 'game');
  assert.equal(cloudWebSignInCard?.targetId, 'g-42');
  const lowBalanceCard = extractActionCardFromTool(
    'opendesign_capability_run',
    { capabilityId: 'text-to-image', model: 'account:gpt-image-2.6-flare' },
    { error: 'OpenDesign balance is too low (402 insufficient_balance)' },
    false,
  );
  assert.equal(lowBalanceCard?.kind, 'top_up');

  // 3. End-to-end Super Agent turn over the 15-tool Kernel v2 (Codex dynamicTools + Claude/ACP HTTP MCP bridge)
  const tracked: Array<{ event: string; properties: Record<string, unknown> }> = [];
  const tracking = {
    track(event: string, properties: Record<string, unknown>) {
      tracked.push({ event, properties });
    },
    async flush() {},
  };
  const { gatewayFor } = await import('../gateway/service.ts');
  gatewayFor(store).options.detect = async () => [
    { id: 'codex', label: 'Codex', installed: true, authenticated: true, imageGeneration: true, available: true, reason: 'fixture' },
  ];
  const phase1 = new Phase1Service(store, process.cwd(), {
    origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: task => task(),
    cancel: async () => ({ cancelled: true }),
    tracking: tracking as any,
  });

  let advertisedTools: any[] = [];
  let discoverResult: any;
  let dryRunResult: any;
  let presentResult: any;
  let commentGuardError = '';
  let createdGameId = '';

  class KernelV2MockRpc {
    private onMessage: (m: any) => void;
    private nextId = 100;
    private pending = new Map<number, (payload: any) => void>();
    constructor(_bin: string, _cwd: string, onMessage: (m: any) => void) {
      this.onMessage = onMessage;
    }
    private callTool(callId: string, tool: string, args: Record<string, unknown>): Promise<any> {
      const id = this.nextId++;
      return new Promise(resolve => {
        this.pending.set(id, resolve);
        this.onMessage({ id, method: 'item/tool/call', params: { callId, tool, arguments: args } });
      });
    }
    send(payload: any) {
      const resolver = typeof payload?.id === 'number' ? this.pending.get(payload.id) : undefined;
      if (resolver) {
        this.pending.delete(payload.id);
        resolver(payload.result ?? payload);
      }
    }
    async start() {}
    async request(method: string, params: any) {
      if (method === 'initialize') return { userAgent: 'codex-cli/0.2.0' };
      if (method === 'thread/start') {
        advertisedTools = params.dynamicTools ?? [];
        return { thread: { id: 'thr-kernel-v2' } };
      }
      if (method === 'turn/start') {
        queueMicrotask(async () => {
          const disc = await this.callTool('c-discover', 'opendesign_discover', {
            target: 'capabilities',
            action: 'list',
            modality: 'image',
          });
          discoverResult = JSON.parse(disc.contentItems[0].text);

          const dry = await this.callTool('c-dryrun', 'opendesign_capability_run', {
            capabilityId: 'text-to-image',
            model: 'codex:image-generation',
            prompt: 'neon fox sprite',
            dryRun: true,
          });
          dryRunResult = JSON.parse(dry.contentItems[0].text);

          const created = await this.callTool('c-create', 'opendesign_project_write', {
            action: 'create',
            studio: 'game',
            prompt: 'Neon drift micro game',
            genre: 'racing',
          });
          const createdPayload = JSON.parse(created.contentItems[0].text);
          createdGameId = createdPayload.game.id;

          await this.callTool('c-status', 'opendesign_project_write', {
            action: 'set_status',
            studio: 'game',
            projectId: createdGameId,
            status: 'building',
          });
          await this.callTool('c-write', 'opendesign_file_write', {
            action: 'write',
            studio: 'game',
            projectId: createdGameId,
            files: [{
              path: 'index.html',
              content: '<!doctype html><meta charset="utf-8"><title>Neon Drift</title><canvas id="c" width="640" height="360"></canvas><script>const c=document.getElementById("c").getContext("2d");c.fillRect(0,0,640,360);</script>',
            }],
          });
          await this.callTool('c-validate', 'opendesign_verify', {
            studio: 'game',
            projectId: createdGameId,
            verifier: 'validate',
          });
          await verifyAuthoredGame(store.directory, createdGameId);
          const presented = await this.callTool('c-present', 'opendesign_present', {
            target: 'artifact',
            studio: 'game',
            projectId: createdGameId,
          });
          presentResult = JSON.parse(presented.contentItems[0].text);

          const badComment = await this.callTool('c-comment', 'opendesign_studio_action', {
            studio: 'design',
            projectId: 'proj-a',
            action: 'comments',
            params: { subAction: 'delete', commentId: '00000000-0000-4000-8000-000000000001' },
          });
          commentGuardError = badComment.contentItems[0].text;

          this.onMessage({ method: 'item/agentMessage/delta', params: { itemId: 'msg-1', delta: 'Built Neon Drift via Kernel v2.' } });
          this.onMessage({ method: 'turn/completed', params: { turn: { id: 'turn-1', status: 'completed' } } });
        });
        return { turn: { id: 'turn-1' } };
      }
      return {};
    }
    close() {}
    async closeAndWait() {}
  }

  const service = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/codex',
    rpc: KernelV2MockRpc as unknown as typeof AssetAgentRpc,
    tracking: tracking as any,
  });

  try {
    await service.updatePreferences({ autoMultimodalGeneration: false });
    const chat = await service.create({ engine: 'codex', permissionMode: 'on-request' });
    await service.start(
      chat.id,
      {
        requestId: 'kv2-turn-1',
        text: 'Build a neon drift game',
        attachments: [{
          id: 'comment-att-1',
          kind: 'browser-annotation',
          title: 'Design comment',
          annotation: {
            mode: 'design-comment',
            pageUrl: 'http://127.0.0.1:4173/design/proj-a',
            projectId: 'proj-a',
            commentId: '00000000-0000-4000-8000-000000000099',
          },
        }],
      },
      { origin: 'http://127.0.0.1:4173', phase1: () => phase1 },
    );
    const done = await service.waitForChat(chat.id);
    assert.equal(done.state, 'idle');

    // Strictly 15 lean Kernel v2 tools (< 28 KB total, zero legacy openmotion_* bloat)
    assert.equal(advertisedTools.length, 15);
    assert.ok(advertisedTools.every((t: any) => t.name.startsWith('opendesign_')));
    assert.equal(advertisedTools.some((t: any) => t.name === 'openmotion_assets_use'), false);
    const totalBytes = Buffer.byteLength(JSON.stringify(advertisedTools), 'utf8');
    assert.ok(totalBytes < 28_000, `Expected < 28 KB total dynamicTools payload, got ${totalBytes} B`);

    // Discover returns paidGenerationPolicy and rewrites settingsHandoff to opendesign_present
    assert.equal(discoverResult.paidGenerationPolicy, 'ask');
    if (discoverResult.settingsHandoff) {
      assert.equal(discoverResult.settingsHandoff.tool, 'opendesign_present');
      assert.equal(discoverResult.settingsHandoff.arguments?.target, 'workspace_surface');
      assert.equal(discoverResult.settingsHandoff.arguments?.surface, 'providers');
    }

    // Dry-run succeeded without triggering spend approval
    assert.equal(dryRunResult.dryRun, true);
    assert.equal(done.approvals.length, 0);

    // Game auto-promoted from building -> ready on opendesign_present and presented in chat artifacts
    assert.equal(presentResult.presented, true);
    assert.equal(presentResult.artifact.kind, 'game-project');
    assert.equal(presentResult.artifact.buildPhase, 'ready');
    assert.ok(done.artifacts.some(a => a.kind === 'game-project' && a.buildPhase === 'ready'));

    // Design comment scope guard enforced for opendesign_studio_action
    assert.match(commentGuardError, /attached to the current message/i);

    // Telemetry records kernel_version='v2' with canonical tool_name mapping
    const finishedV2 = tracked.filter(e => e.event === 'mcp_tool_finished' && e.properties.kernel_version === 'v2');
    assert.ok(finishedV2.length >= 4);
    assert.ok(finishedV2.some(e => e.properties.raw_tool_name === 'opendesign_project_write' && e.properties.tool_name === 'motion_game_create'));

    // Verify startClaudeMcpServer serves the 15 Kernel v2 tools with annotations + resources/read
    const activeStub: any = { chat: done, stopped: false, deleted: false, inFlightTools: new Set(), attachedDesignComments: [] };
    const bridge = await (service as any).startClaudeMcpServer(activeStub, { origin: 'http://127.0.0.1:4173', phase1: () => phase1 });
    try {
      const rpcCall = async (method: string, params: Record<string, unknown> = {}) => {
        const res = await fetch(bridge.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bridge.token}` },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        });
        return res.json();
      };
      const init = await rpcCall('initialize');
      assert.equal(init.result.serverInfo.name, 'opendesign-super-agent');
      assert.ok(init.result.capabilities.resources);
      assert.match(init.result.instructions, /15 base opendesign_\* tools/);
      const list = await rpcCall('tools/list');
      assert.equal(list.result.tools.length, 15);
      assert.ok(list.result.tools.every((t: any) => t.name.startsWith('opendesign_') && t.annotations));
      const resList = await rpcCall('resources/list');
      assert.ok(resList.result.resources.some((r: any) => r.uri === 'opendesign://workflow/game/start'));
      const resRead = await rpcCall('resources/read', { uri: 'opendesign://workflow/game/start' });
      assert.match(resRead.result.contents[0].text, /opendesign_project_write/);
    } finally {
      await bridge.close();
    }
  } finally {
    await service.close();
  }
}));

test('a Pilot turn ends with one delivery card: build placeholders go, unvalidated games and replaced sources get none (OPEND-6782)', () => fixture(async store => {
  const games = gameProjectsFor(store.directory);
  const make = async (prompt: string) => (await games.create({ prompt, multiplayer: false, genre: 'casual' }, prompt)).game.id;
  const first = await make('Tile Match');
  const second = await make('Tile Match copy');
  const third = await make('Tile Match copy 2');
  const statuses = new Map<string, string>();
  const remixOf = new Map<string, string>();
  // Duplicates made during the turn are created after it starts; the others were created before it.
  const madeThisTurn = new Set<string>();
  const passing = new Set<string>();
  let unavailable = false;
  const promoted: Array<[string, string | undefined]> = [];
  const originalGet = games.get.bind(games);
  const originalPromote = games.promoteIfValid.bind(games);
  games.get = async (id: string, pin?: string, playDetails?: boolean) => {
    const card = await originalGet(id, pin, playDetails);
    const status = statuses.get(id);
    if (!status) return card;
    return {
      ...card, status, shelfProjectId: `shelf-${id}`, shelfRevision: '1', remixOf: remixOf.get(id) ?? null,
      ...(madeThisTurn.has(id) ? { createdAt: new Date(Date.now() + 60_000).toISOString() } : {}),
    } as typeof card;
  };
  games.promoteIfValid = async (id: string, revision?: string) => {
    promoted.push([id, revision]);
    if (unavailable) throw new Error('Shelf is unavailable');
    if (passing.has(id)) statuses.set(id, 'ready');
    return games.get(id);
  };
  const service = new SuperAgentConversations(store);
  // Runs a Pilot turn that delivered the given revisions over a chat holding the given cards of earlier tool calls.
  const runTurn = async (delivered: Record<string, string>, cards: Array<{ gameId: string; presented?: boolean }>, revalidate: string[] = []) => {
    const chat = await service.create({ title: 'OPEND-6782', intent: 'game' });
    const loaded = (await service.get(chat.id))!;
    loaded.runtimeId = 'pilot';
    const now = Date.now();
    const presentedArtifactIds = new Set<string>();
    for (const { gameId, presented } of cards) {
      const id = `game:${gameId}@1`;
      loaded.artifacts.push({
        id, kind: 'game-project', title: 'Tile Match', projectId: gameId, buildPhase: 'building',
        url: `/motion-api/games/${gameId}/play/index.html?revision=1`, createdAt: now, updatedAt: now,
        ...(presented ? { presentedAt: now } : {}),
      } as (typeof loaded.artifacts)[number]);
      if (presented) presentedArtifactIds.add(id);
    }
    if (cards.length) loaded.activeArtifactId = `game:${cards[0]!.gameId}@1`;
    const active: any = {
      chat: loaded, runtimeId: 'pilot', stopped: false, deleted: false, timer: setTimeout(() => {}, 60_000),
      inFlightTools: new Set(), approvals: new Map(), stage: 'running', turnIndex: 1, isResume: false,
      timing: new TurnTiming(),
      turnStartedAt: now, holdToken: '', writes: Promise.resolve(), done: Promise.resolve(), finish: () => {},
      deliveredGameRevisions: new Map(Object.entries(delivered)),
      writtenGameCodeIds: new Set(Object.keys(delivered).filter(id => !revalidate.includes(id))),
      revalidateGameIds: new Set(revalidate),
      presentedArtifactIds,
    };
    (service as unknown as { active: Map<string, any> }).active.set(chat.id, active);
    await service.stop(chat.id, undefined, 'idle');
    return (await service.get(chat.id))!;
  };
  const gameCards = (chat: { artifacts: Array<{ kind: string; id: string }> }) =>
    chat.artifacts.filter(item => item.kind === 'game-project').map(item => item.id);
  try {
    // A building game whose delivered files fail validation gets no ready card.
    statuses.set(first, 'building');
    const failed = await runTurn({ [first]: '4' }, []);
    assert.deepEqual(promoted, [[first, '4']], 'the delivered revision is validated');
    assert.equal(failed.artifacts.some(item => item.kind === 'game-project' && item.buildPhase === 'ready'), false);

    // Files that could not be read keep the game unready and tell the user they are checked again.
    unavailable = true;
    const unreadable = await runTurn({ [first]: '4' }, [{ gameId: first }]);
    unavailable = false;
    assert.equal(statuses.get(first), 'building');
    assert.equal(unreadable.messages.filter(message => /could not be read just now/.test(message.text)).length, 1);

    // A later turn that changed nothing checks the delivered revision again and delivers it once it passes.
    passing.add(first);
    promoted.length = 0;
    const rechecked = await runTurn({ [first]: '4' }, [{ gameId: first }], [first]);
    assert.deepEqual(promoted, [[first, '4']]);
    assert.deepEqual(gameCards(rechecked), [`game:${first}@4`]);
    statuses.set(first, 'building');

    // Files that pass are delivered as a single pinned card that replaces the versioned build placeholder.
    passing.add(first);
    const single = await runTurn({ [first]: '4' }, [{ gameId: first }]);
    assert.deepEqual(gameCards(single), [`game:${first}@4`]);
    assert.equal(single.activeArtifactId, `game:${first}@4`);

    // A not-ready game duplicated this turn, then duplicated again, is replaced by the last duplicate once it passes:
    // that duplicate is the only card, even when the first game had been presented while building.
    passing.clear();
    passing.add(third);
    for (const id of [first, second, third]) statuses.set(id, 'building');
    remixOf.set(second, first).set(third, second);
    madeThisTurn.add(second).add(third);
    promoted.length = 0;
    const replaced = await runTurn({ [first]: '4', [second]: '6', [third]: '7' }, [{ gameId: first, presented: true }, { gameId: second }]);
    assert.deepEqual(gameCards(replaced), [`game:${third}@7`]);
    assert.equal(replaced.activeArtifactId, `game:${third}@7`);
    assert.deepEqual(promoted, [[third, '7']], 'replaced games are not validated');

    // A game copied in an earlier turn does not replace its source: the source is still validated on its own.
    madeThisTurn.clear();
    statuses.set(first, 'building');
    statuses.set(second, 'ready');
    remixOf.delete(third);
    promoted.length = 0;
    await runTurn({ [first]: '4', [second]: '6' }, []);
    assert.deepEqual(promoted, [[first, '4']]);
  } finally {
    games.get = originalGet;
    games.promoteIfValid = originalPromote;
    await service.close();
  }
}));

test('SuperAgentConversations pins Shelf-backed game delivery artifacts to distinct per-revision IDs and URLs (SA-09)', () => fixture(async store => {
  const games = gameProjectsFor(store.directory);
  const created = await games.create({ prompt: 'Neon Runner', multiplayer: false, genre: 'casual' }, 'Neon Runner');
  const gameId = created.game.id;
  const service = new SuperAgentConversations(store);
  try {
    const chat = await service.create({ title: 'SA-09 revision pinning', intent: 'game' });
    const loaded = (await service.get(chat.id))!;

    let shelfRevision = '18';
    const originalGet = games.get.bind(games);
    games.get = async (id: string, pin?: string, playDetails?: boolean) => {
      const card = await originalGet(id, pin, playDetails);
      if (id !== gameId) return card;
      return {
        ...card,
        status: 'ready',
        shelfProjectId: 'shelf-sa09',
        shelfRevision,
        deliveredShelfRevision: shelfRevision,
      };
    };

    try {
      const internal = service as unknown as {
        resolvePresentedArtifact: (ref: { kind: 'game-project'; projectId: string; shelfRevision?: string }) => Promise<{
          id: string;
          projectId?: string;
          url?: string;
          playableRevision?: string;
        }>;
        presentChatArtifactSync: (active: { chat: typeof loaded; presentedArtifactIds?: Set<string> }, artifact: unknown) => unknown;
      };

      const v1 = await internal.resolvePresentedArtifact({ kind: 'game-project', projectId: gameId, shelfRevision: '18' });
      assert.equal(v1.id, `game:${gameId}@18`);
      assert.equal(v1.projectId, gameId);
      assert.equal(v1.url, `/motion-api/games/${encodeURIComponent(gameId)}/play/index.html?revision=18`);
      assert.equal(v1.playableRevision, '18');

      internal.presentChatArtifactSync({ chat: loaded }, v1);
      assert.equal(loaded.artifacts.length, 1);

      shelfRevision = '19';
      const v2 = await internal.resolvePresentedArtifact({ kind: 'game-project', projectId: gameId, shelfRevision: '19' });
      assert.equal(v2.id, `game:${gameId}@19`);
      assert.equal(v2.projectId, gameId);
      assert.equal(v2.url, `/motion-api/games/${encodeURIComponent(gameId)}/play/index.html?revision=19`);
      assert.equal(v2.playableRevision, '19');

      internal.presentChatArtifactSync({ chat: loaded }, v2);
      assert.equal(loaded.artifacts.length, 2, 'V2 delivery must keep V1 artifact intact as a distinct historical card');
      assert.equal(loaded.artifacts[0]?.id, `game:${gameId}@18`);
      assert.equal(loaded.artifacts[0]?.url, `/motion-api/games/${encodeURIComponent(gameId)}/play/index.html?revision=18`);
      assert.equal(loaded.artifacts[1]?.id, `game:${gameId}@19`);
      assert.equal(loaded.artifacts[1]?.url, `/motion-api/games/${encodeURIComponent(gameId)}/play/index.html?revision=19`);

      // Mid-turn tool set_status="ready" before Pilot delivery must not create a duplicate mutable unversioned card.
      const pilotChat = await service.create({ title: 'SA-09 pilot tool dedupe', intent: 'game' });
      const pilotLoaded = (await service.get(pilotChat.id))!;
      pilotLoaded.runtimeId = 'pilot';
      const activePilot: any = {
        chat: pilotLoaded,
        runtimeId: 'pilot',
        stopped: false,
        deleted: false,
        timer: setTimeout(() => {}, 60_000),
        inFlightTools: new Set(),
        approvals: new Map(),
        stage: 'running',
        turnIndex: 1,
        isResume: false,
        timing: new TurnTiming(),
        turnStartedAt: Date.now(),
        holdToken: '',
        writes: Promise.resolve(),
        done: Promise.resolve(),
        finish: () => {},
      };
      const extractTool = (service as unknown as {
        extractArtifactFromTool: (active: any, toolName: string, args: Record<string, unknown>, value: unknown, origin: string) => Promise<unknown>;
      }).extractArtifactFromTool.bind(service);

      // Simulate set_status="building" then set_status="ready" before deliverPilotGame finalizes rev 20.
      const baseCard = await originalGet(gameId);
      await extractTool(
        activePilot,
        'opendesign_project_write',
        { kind: 'game', action: 'set_status', projectId: gameId, status: 'building' },
        { game: { ...baseCard, status: 'building', shelfProjectId: 'shelf-sa09' } },
        'http://127.0.0.1:4173',
      );
      const midTurnReady = await extractTool(
        activePilot,
        'opendesign_project_write',
        { kind: 'game', action: 'set_status', projectId: gameId, status: 'ready' },
        { game: { ...baseCard, status: 'ready', shelfProjectId: 'shelf-sa09' } },
        'http://127.0.0.1:4173',
      );
      assert.equal(midTurnReady, undefined, 'mid-turn Pilot set_status=ready must defer presentation until Shelf delivery revision is finalized');
      assert.equal(
        pilotLoaded.artifacts.some(item => item.id === `game:${gameId}` && item.presentedAt !== undefined),
        false,
        'no mutable unversioned game card should be presented mid-turn',
      );

      // Now deliverPilotGame finalizes revision 20 and turn stop presents the single pinned card, cleaning up any building placeholder.
      shelfRevision = '20';
      (activePilot.deliveredGameRevisions ??= new Map()).set(gameId, '20');
      (activePilot.writtenGameCodeIds ??= new Set()).add(gameId);
      (service as unknown as { active: Map<string, any> }).active.set(pilotChat.id, activePilot);
      await service.stop(pilotChat.id, undefined, 'idle');
      const finishedPilot = (await service.get(pilotChat.id))!;
      const pilotGameCards = finishedPilot.artifacts.filter(item => item.kind === 'game-project');
      assert.equal(pilotGameCards.length, 1, 'turn must end with exactly one pinned game delivery card');
      assert.equal(pilotGameCards[0]?.id, `game:${gameId}@20`);
      assert.equal(pilotGameCards[0]?.url, `/motion-api/games/${encodeURIComponent(gameId)}/play/index.html?revision=20`);
      assert.equal(finishedPilot.artifacts.some(item => item.id === `game:${gameId}`), false);
    } finally {
      games.get = originalGet;
    }
  } finally {
    await service.close();
  }
}));

test('a Pilot game whose delivery fails ends its turn unfinished: no starter or preview revision to play (OPEND-6782)', () => fixture(async store => {
  const games = gameProjectsFor(store.directory);
  const created = await games.create({ prompt: 'Missing Script', multiplayer: false, genre: 'casual' }, 'Missing Script');
  const gameId = created.game.id;
  const service = new SuperAgentConversations(store);
  const originalGet = games.get.bind(games);
  const originalPromote = games.promoteIfValid.bind(games);
  const shelfCard = async (id: string, pin?: string, playDetails?: boolean) => {
    const card = await originalGet(id, pin, playDetails);
    return id === gameId ? { ...card, status: 'building', shelfProjectId: 'shelf-6782', shelfRevision: '1' } as typeof card : card;
  };
  games.get = shelfCard;
  // The delivered revision fails validation, so the game stays building.
  games.promoteIfValid = async (id: string) => games.get(id);
  try {
    const chat = await service.create({ title: 'OPEND-6782 unfinished', intent: 'game' });
    const loaded = (await service.get(chat.id))!;
    loaded.runtimeId = 'service:pilot';
    const active: any = {
      chat: loaded, runtimeId: 'service:pilot', stopped: false, deleted: false, timer: setTimeout(() => {}, 60_000),
      inFlightTools: new Set(), approvals: new Map(), stage: 'running', turnIndex: 1, isResume: false,
      timing: new TurnTiming(),
      turnStartedAt: Date.now(), holdToken: '', writes: Promise.resolve(), done: Promise.resolve(), finish: () => {},
    };
    const extractTool = (service as unknown as {
      extractArtifactFromTool: (active: any, toolName: string, args: Record<string, unknown>, value: unknown, origin: string) => Promise<unknown>;
    }).extractArtifactFromTool.bind(service);
    await extractTool(
      active,
      'openmotion_game_create',
      { prompt: 'Missing Script' },
      { game: await shelfCard(gameId) },
      'http://127.0.0.1:4173',
    );
    const stage = loaded.artifacts.find(item => item.id === `game:${gameId}`);
    assert.equal(stage?.buildPhase, 'building');
    assert.equal(stage?.playableRevision, undefined, 'the starter kit revision is not a playable delivery');

    // A check that passed mid-turn turns the card into a playable preview of a revision that is never delivered.
    Object.assign(stage!, { buildPhase: 'playable_preview', playableRevision: '1' });
    (active.turnArtifactIds ??= new Set()).add(stage!.id);
    // A version delivered in an earlier turn stays as it was.
    const earlier = {
      id: `game:${gameId}@0`, kind: 'game-project', title: 'Missing Script', projectId: gameId, buildPhase: 'ready',
      playableRevision: '0', presentedAt: 1, url: `/motion-api/games/${gameId}/play/index.html?revision=0`, createdAt: 1, updatedAt: 1,
    } as (typeof loaded.artifacts)[number];
    loaded.artifacts.unshift(earlier);

    active.deliveredGameRevisions = new Map([[gameId, '2']]);
    active.writtenGameCodeIds = new Set([gameId]);
    (service as unknown as { active: Map<string, any> }).active.set(chat.id, active);
    await service.stop(chat.id, undefined, 'idle');
    const finished = (await service.get(chat.id))!;
    const cards = finished.artifacts.filter(item => item.kind === 'game-project');
    assert.deepEqual(cards.map(item => [item.id, item.buildPhase, item.playableRevision]), [
      [`game:${gameId}@0`, 'ready', '0'],
      [`game:${gameId}`, 'building', undefined],
    ]);
    assert.equal(cards[0]!.url, `/motion-api/games/${gameId}/play/index.html?revision=0`);
    assert.doesNotMatch(cards[1]!.url ?? '', /[?&](?:revision|rev)=/, 'the unfinished card does not pin the starter kit');
  } finally {
    games.get = originalGet;
    games.promoteIfValid = originalPromote;
    await service.close();
  }
}));

test('a Pilot turn the user stops leaves its undelivered game unfinished without checking the delivery (OPEND-6782)', () => fixture(async store => {
  const games = gameProjectsFor(store.directory);
  const created = await games.create({ prompt: 'Stopped Build', multiplayer: false, genre: 'casual' }, 'Stopped Build');
  const gameId = created.game.id;
  const service = new SuperAgentConversations(store);
  const originalGet = games.get.bind(games);
  const originalPromote = games.promoteIfValid.bind(games);
  const shelfCard = async (id: string, pin?: string, playDetails?: boolean) => {
    const card = await originalGet(id, pin, playDetails);
    return id === gameId ? { ...card, status: 'building', shelfProjectId: 'shelf-6782-stop', shelfRevision: '1' } as typeof card : card;
  };
  games.get = shelfCard;
  let promoted = 0;
  games.promoteIfValid = async (id: string) => {
    promoted += 1;
    return games.get(id);
  };
  try {
    const chat = await service.create({ title: 'OPEND-6782 stopped', intent: 'game' });
    const loaded = (await service.get(chat.id))!;
    loaded.runtimeId = 'service:pilot';
    const active: any = {
      chat: loaded, runtimeId: 'service:pilot', stopped: false, deleted: false, timer: setTimeout(() => {}, 60_000),
      inFlightTools: new Set(), approvals: new Map(), stage: 'running', turnIndex: 1, isResume: false,
      timing: new TurnTiming(),
      turnStartedAt: Date.now(), holdToken: '', writes: Promise.resolve(), done: Promise.resolve(), finish: () => {},
    };
    const extractTool = (service as unknown as {
      extractArtifactFromTool: (active: any, toolName: string, args: Record<string, unknown>, value: unknown, origin: string) => Promise<unknown>;
    }).extractArtifactFromTool.bind(service);
    await extractTool(
      active,
      'openmotion_game_create',
      { prompt: 'Stopped Build' },
      { game: await shelfCard(gameId) },
      'http://127.0.0.1:4173',
    );
    const stage = loaded.artifacts.find(item => item.id === `game:${gameId}`)!;
    // A check that passed mid-turn turned the card into a playable preview before the user stopped the turn.
    Object.assign(stage, {
      buildPhase: 'playable_preview', playableRevision: '2', url: `/motion-api/games/${gameId}/play/index.html?revision=2`,
    });
    (active.turnArtifactIds ??= new Set()).add(stage.id);
    active.mutatedGameIds = new Set([gameId]);
    (service as unknown as { active: Map<string, any> }).active.set(chat.id, active);
    await service.stop(chat.id, undefined, 'cancelled', { userCancelled: true });
    const finished = (await service.get(chat.id))!;
    const cards = finished.artifacts.filter(item => item.kind === 'game-project');
    assert.deepEqual(cards.map(item => [item.id, item.buildPhase, item.playableRevision]), [
      [`game:${gameId}`, 'building', undefined],
    ]);
    assert.doesNotMatch(cards[0]!.url ?? '', /[?&](?:revision|rev)=/, 'the stopped card does not pin an undelivered revision');
    assert.equal(promoted, 0, 'a stopped turn does not promote its delivery');
  } finally {
    games.get = originalGet;
    games.promoteIfValid = originalPromote;
    await service.close();
  }
}));

test('an edit that leaves an already playable game not ready ends with an unfinished card for the turn (OPEND-6782)', () => fixture(async store => {
  const games = gameProjectsFor(store.directory);
  const created = await games.create({ prompt: 'Failed Edit', multiplayer: false, genre: 'casual' }, 'Failed Edit');
  const gameId = created.game.id;
  const originalGet = games.get.bind(games);
  const originalPromote = games.promoteIfValid.bind(games);
  // The edit's delivery failed its check, so the game went back to building.
  games.get = async (id: string, pin?: string, playDetails?: boolean) => {
    const card = await originalGet(id, pin, playDetails);
    return id === gameId ? { ...card, status: 'building', shelfProjectId: 'shelf-6782-edit', shelfRevision: '1' } as typeof card : card;
  };
  games.promoteIfValid = async (id: string) => games.get(id);
  const scenarios: Array<{ name: string; delivered: string; state: 'idle' | 'cancelled'; expected: Array<[string, string, string | undefined]> }> = [
    { name: 'checked', delivered: '4', state: 'idle', expected: [[`game:${gameId}@3`, 'ready', '3'], [`game:${gameId}@4`, 'building', undefined]] },
    { name: 'stopped', delivered: '4', state: 'cancelled', expected: [[`game:${gameId}@3`, 'ready', '3'], [`game:${gameId}@4`, 'building', undefined]] },
    // A delivery that names the earlier revision cannot reuse that card: the earlier card stays playable.
    { name: 'same revision', delivered: '3', state: 'idle', expected: [[`game:${gameId}@3`, 'ready', '3']] },
  ];
  try {
    for (const scenario of scenarios) {
      const service = new SuperAgentConversations(store);
      try {
        const chat = await service.create({ title: `OPEND-6782 ${scenario.name}`, intent: 'game' });
        const loaded = (await service.get(chat.id))!;
        loaded.runtimeId = 'service:pilot';
        loaded.artifacts.push({
          id: `game:${gameId}@3`, kind: 'game-project', title: 'Failed Edit', projectId: gameId, buildPhase: 'ready',
          playableRevision: '3', presentedAt: 1, url: `/motion-api/games/${gameId}/play/index.html?revision=3`, createdAt: 1, updatedAt: 1,
        } as (typeof loaded.artifacts)[number]);
        const active: any = {
          chat: loaded, runtimeId: 'service:pilot', stopped: false, deleted: false, timer: setTimeout(() => {}, 60_000),
          inFlightTools: new Set(), approvals: new Map(), stage: 'running', turnIndex: 2, isResume: false,
          timing: new TurnTiming(),
          turnStartedAt: Date.now(), holdToken: '', writes: Promise.resolve(), done: Promise.resolve(), finish: () => {},
          deliveredGameRevisions: new Map([[gameId, scenario.delivered]]),
          writtenGameCodeIds: new Set([gameId]),
          mutatedGameIds: new Set([gameId]),
        };
        (service as unknown as { active: Map<string, any> }).active.set(chat.id, active);
        if (scenario.state === 'cancelled') await service.stop(chat.id, undefined, 'cancelled', { userCancelled: true });
        else await service.stop(chat.id, undefined, 'idle');
        const finished = (await service.get(chat.id))!;
        const cards = finished.artifacts.filter(item => item.kind === 'game-project');
        assert.deepEqual(cards.map(item => [item.id, item.buildPhase, item.playableRevision]), scenario.expected, scenario.name);
        assert.equal(cards[0]!.url, `/motion-api/games/${gameId}/play/index.html?revision=3`, `${scenario.name}: the earlier card keeps its revision`);
        const unfinished = cards[1];
        if (unfinished) {
          assert.equal(unfinished.title, 'Failed Edit', `${scenario.name}: the unfinished card keeps the game title`);
          assert.doesNotMatch(unfinished.url ?? '', /[?&](?:revision|rev)=/, `${scenario.name}: the unfinished card pins no revision`);
          assert.equal(finished.activeArtifactId, unfinished.id, `${scenario.name}: the unfinished card is the one shown`);
        }
      } finally {
        await service.close();
      }
    }
  } finally {
    games.get = originalGet;
    games.promoteIfValid = originalPromote;
  }
}));

test('buildSuperAgentHandoff keeps generic skills, multi-modality workflows, and 3D assets neutral while preserving domain-owned resources', () => {
  const genericSkillHandoff = buildSuperAgentHandoff({ kind: 'skill', id: 'custom-helper', title: 'Helper' });
  assert.equal(genericSkillHandoff.mode, undefined);
  const nonMotionCategorySkillHandoff = buildSuperAgentHandoff({
    kind: 'skill',
    id: 'openmotion-ad-script',
    title: 'Ad Script',
    tags: ['Product ads'],
  });
  assert.equal(nonMotionCategorySkillHandoff.mode, undefined);
  const motionSkillHandoff = buildSuperAgentHandoff({
    kind: 'skill',
    id: 'motionmaxxing',
    title: 'Motion Polish',
    tags: ['Motion techniques'],
  });
  assert.equal(motionSkillHandoff.mode, 'motion');
  const neutralDesignNameSkillHandoff = buildSuperAgentHandoff({
    kind: 'skill',
    id: 'openmotion-design-styles',
    title: 'Design Styles',
    tags: ['Brand & covers'],
  });
  assert.equal(neutralDesignNameSkillHandoff.mode, undefined);
  assert.ok(neutralDesignNameSkillHandoff.hiddenInstructions?.includes('studio="motion"'));
  const motionLibraryDesignSkillHandoff = buildSuperAgentHandoff({
    kind: 'skill',
    id: 'openmotion-design-styles',
    title: 'Design Styles',
    tags: ['Brand & covers'],
    studio: 'motion',
  });
  assert.equal(motionLibraryDesignSkillHandoff.mode, 'motion');
  assert.ok(
    motionLibraryDesignSkillHandoff.hiddenInstructions?.includes(
      'opendesign_catalog(kind="skills", action="get", studio="motion", id="openmotion-design-styles")',
    ),
  );
  const gameLibrarySkillHandoff = buildSuperAgentHandoff({
    kind: 'skill',
    id: 'openmotion-game-polish',
    title: 'Game Polish',
  });
  assert.equal(gameLibrarySkillHandoff.mode, 'game');
  assert.ok(
    gameLibrarySkillHandoff.hiddenInstructions?.includes(
      'opendesign_catalog(kind="skills", action="get", studio="game", id="openmotion-game-polish")',
    ),
  );

  const multiWorkflowHandoff = buildSuperAgentHandoff({ kind: 'workflow', id: 'black-friday', title: 'Black Friday', category: 'campaign' });
  assert.equal(multiWorkflowHandoff.mode, undefined);
  const motionWorkflowHandoff = buildSuperAgentHandoff({ kind: 'workflow', id: 'motion-full-chain', title: 'Idea to Motion Film' });
  assert.equal(motionWorkflowHandoff.mode, 'motion');
  const designWorkflowHandoff = buildSuperAgentHandoff({ kind: 'workflow', id: 'design-full-chain', title: 'Design Full Chain' });
  assert.equal(designWorkflowHandoff.mode, 'design');

  const asset3dHandoff = buildSuperAgentHandoff({
    kind: 'asset',
    id: 'asset-glb-1',
    versionId: 'v1',
    title: 'Hero Mech',
    modality: '3d',
  });
  assert.equal(asset3dHandoff.mode, undefined);
});

test('SuperAgentConversations keeps neutral turns regex-free, persists unified clarification guards, and downgrades project-less game sessions on standalone media (OPEND-6880)', () => fixture(async store => {
  const phase1 = new Phase1Service(store);
  const service = new SuperAgentConversations(store, {
    resolve: async engine => `/usr/local/bin/${engine}`,
    runClaude: async opts => {
      await opts.onEvent({ type: 'system', session_id: 'claude-intent-test' });
      await opts.onEvent({ type: 'assistant', message: { content: [{ type: 'text', text: 'Done.' }] } });
      await opts.onEvent({ type: 'result', is_error: false });
    },
  });
  try {
    // 1) Greeting sent with mode="game" resolves to "chat" rather than locking to game.
    const greetingChat = await service.create({ engine: 'claude', intent: 'game', permissionMode: 'auto' });
    await service.start(
      greetingChat.id,
      { requestId: 'req-greeting-1', mode: 'game', text: '你好' },
      { origin: 'http://127.0.0.1:4173', phase1: () => phase1 },
    );
    const doneGreeting = await service.waitForChat(greetingChat.id, AbortSignal.timeout(10_000));
    assert.equal(doneGreeting.intent, 'chat');

    // 2) Neutral super-agent cross-modality and bugfix prompts never get hijacked by regex into game/coding.
    const promoChat = await service.create({ engine: 'claude', permissionMode: 'auto' });
    await service.start(
      promoChat.id,
      { requestId: 'req-promo-1', text: '帮我做一个游戏宣传片', supportsChoiceCard: true },
      { origin: 'http://127.0.0.1:4173', phase1: () => phase1 },
    );
    const donePromo = await service.waitForChat(promoChat.id, AbortSignal.timeout(10_000));
    assert.equal(donePromo.intent, 'chat');
    assert.equal(donePromo.messages[0]?.interactionTrack, 'creative-align');
    assert.equal(donePromo.messages[0]?.clarification, undefined);

    const bugfixChat = await service.create({ engine: 'claude', permissionMode: 'auto' });
    await service.start(
      bugfixChat.id,
      { requestId: 'req-bugfix-1', text: '修复小游戏里的报错，改 game.js bug', supportsChoiceCard: true },
      { origin: 'http://127.0.0.1:4173', phase1: () => phase1 },
    );
    const doneBugfix = await service.waitForChat(bugfixChat.id, AbortSignal.timeout(10_000));
    assert.equal(doneBugfix.intent, 'chat');
    assert.equal(doneBugfix.messages[0]?.interactionTrack, 'creative-align');
    assert.equal(doneBugfix.messages[0]?.clarification, undefined);

    // 3) failFastOnApproval persists clarification='forbid', while non-card blank turn persists 'no_card'.
    const failFastChat = await service.create({ engine: 'claude', permissionMode: 'auto' });
    await service.start(
      failFastChat.id,
      { requestId: 'req-ff-1', text: '围棋文化介绍 PPT', supportsChoiceCard: true, failFastOnApproval: true },
      { origin: 'http://127.0.0.1:4173', phase1: () => phase1 },
    );
    const doneFailFast = await service.waitForChat(failFastChat.id, AbortSignal.timeout(10_000));
    assert.equal(doneFailFast.messages[0]?.interactionTrack, 'direct');
    assert.equal(doneFailFast.messages[0]?.clarification, 'forbid');

    const noCardChat = await service.create({ engine: 'claude', permissionMode: 'auto' });
    await service.start(
      noCardChat.id,
      { requestId: 'req-nocard-1', text: '围棋文化介绍 PPT' },
      { origin: 'http://127.0.0.1:4173', phase1: () => phase1 },
    );
    const doneNoCard = await service.waitForChat(noCardChat.id, AbortSignal.timeout(10_000));
    assert.equal(doneNoCard.messages[0]?.clarification, 'no_card');

    // 4) Ambiguous brief in Game Studio keeps "game" prior before delivery, then downgrades to "image" once a standalone image artifact lands.
    const ambiguousChat = await service.create({ engine: 'claude', intent: 'game', permissionMode: 'auto' });
    await service.start(
      ambiguousChat.id,
      { requestId: 'req-ambiguous-1', mode: 'game', text: '猫狗大战' },
      { origin: 'http://127.0.0.1:4173', phase1: () => phase1 },
    );
    const afterBrief = await service.waitForChat(ambiguousChat.id, AbortSignal.timeout(10_000));
    assert.equal(afterBrief.intent, 'game');

    const afterStandaloneImage = await service.update(ambiguousChat.id, {
      addArtifact: {
        id: 'asset:cat-dog:v1',
        kind: 'asset-image',
        title: 'Cat vs Dog',
        assetId: 'cat-dog',
        versionId: 'v1',
        previewUrl: '/motion-api/assets/cat-dog/versions/v1/file',
      },
    });
    assert.equal(afterStandaloneImage.intent, 'image');
  } finally {
    await service.close();
  }
}));

test('SuperAgentConversations forwards runtimeKits on Kernel v2 draft reuse and bypasses acquireModel for game-kit acquire_catalog', () => fixture(async store => {
  const phase1 = new Phase1Service(store, pluginRoot, {
    origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: async fn => fn(),
    cancel: async () => ({ id: 'x', state: 'cancelled' } as any),
  });
  const games = gameProjectsFor(store.directory);
  const scaffolded = await games.create({
    prompt: 'Blank portrait draft',
    genre: 'casual',
    style: null,
    setting: null,
    multiplayer: false,
    orientation: 'portrait',
  });
  const draftId = scaffolded.game.id;
  const toolReplies: Record<number, any> = {};

  class RuntimeKitCodexRpc {
    private onMessage: (m: any) => void;
    constructor(_bin: string, _cwd: string, onMessage: (m: any) => void) {
      this.onMessage = onMessage;
    }
    async send(payload: any) {
      toolReplies[payload?.id] = JSON.parse(payload?.result?.contentItems?.[0]?.text ?? '{}');
      if (payload?.id === 981) {
        this.onMessage({
          id: 982,
          method: 'item/tool/call',
          params: {
            callId: 'rk-acquire',
            tool: 'opendesign_asset_write',
            arguments: {
              action: 'acquire_catalog',
              catalogId: 'game-kit:one-hand-input',
              params: { projectId: draftId },
            },
          },
        });
      } else if (payload?.id === 982) {
        this.onMessage({ method: 'item/completed', params: { item: { id: 'a-rk', type: 'agentMessage', text: 'Installed kits.' } } });
        this.onMessage({ method: 'turn/completed', params: { turn: { id: 't-rk', status: 'completed' } } });
      }
    }
    async request(method: string) {
      if (method === 'initialize') return { userAgent: 'codex-cli 0.166.0' };
      if (method === 'model/list') return { data: [] };
      if (method === 'thread/start' || method === 'thread/resume') return { thread: { id: 'rk-codex-thread' }, model: 'gpt-5.3-codex' };
      if (method === 'turn/start') {
        setTimeout(() => {
          this.onMessage({
            id: 981,
            method: 'item/tool/call',
            params: {
              callId: 'rk-create',
              tool: 'opendesign_project_write',
              arguments: {
                studio: 'game',
                action: 'create',
                prompt: 'Portrait runner with audio and thumb controls',
                orientation: 'portrait',
                runtimeKits: ['safe-audio'],
              },
            },
          });
        }, 5);
        return { turn: { id: 't-rk' } };
      }
      return {};
    }
    close() {}
  }

  const service = new SuperAgentConversations(store, {
    resolve: async bin => `/usr/local/bin/${bin}`,
    rpc: RuntimeKitCodexRpc as unknown as typeof AssetAgentRpc,
  });

  try {
    const chat = await service.create({ engine: 'codex', model: 'default', intent: 'game', permissionMode: 'auto' });
    await service.start(
      chat.id,
      {
        requestId: 'rk-1',
        mode: 'game',
        text: 'Build a portrait runner with thumb controls and audio',
        attachments: [{ kind: 'game-project', id: draftId, title: 'Blank portrait draft' }],
      },
      { origin: 'http://127.0.0.1:4173', phase1: () => phase1 },
    );
    assert.equal((await service.waitForChat(chat.id)).state, 'idle');

    assert.equal(toolReplies[981]?.reusedExistingDraft, true);
    assert.equal(toolReplies[981]?.game?.id, draftId);
    assert.equal(toolReplies[982]?.catalogId, 'game-kit:one-hand-input');
    assert.equal(toolReplies[982]?.projectId, draftId);
    assert.deepEqual(toolReplies[982]?.files, ['kits/OneHandInput.js']);
    assert.doesNotMatch(JSON.stringify(toolReplies[982]), /createOneHandInput|export function/);

    const files = (await games.detail(draftId)).files.map(f => f.path);
    assert.ok(files.includes('kits/SafeAudioKit.js'), 'reuseDraft must install runtimeKits from Kernel v2 create');
    assert.ok(files.includes('kits/OneHandInput.js'), 'acquire_catalog must install game-kit directly onto the project');
  } finally {
    await service.close();
  }
}));

test('SuperAgentConversations tracks Shelf revision returned by game-kit acquire_catalog for presented game artifacts', () => fixture(async store => {
  const games = gameProjectsFor(store.directory);
  const shelfFiles = new Map<string, Map<string, Buffer>>();
  let currentRev = 'r1';
  const fakeShelf = {
    async createProject(input: { files?: Array<{ path: string; body: Uint8Array | string }> }) {
      const id = 'shelf-rk-1';
      currentRev = 'r1';
      shelfFiles.set(id, new Map((input.files ?? []).map(f => [f.path, Buffer.from(f.body)])));
      return { projectId: id, revision: currentRev };
    },
    async getRevision() {
      return { revision: currentRev };
    },
    async list(input: { projectId: string; revision?: string }) {
      const files = shelfFiles.get(input.projectId) ?? new Map();
      return {
        revision: input.revision ?? currentRev,
        entries: [...files.entries()].map(([p, b]) => ({ kind: 'file' as const, path: p, size: b.length, etag: `e:${currentRev}:${p}` })),
      };
    },
    async read(input: { projectId: string; path: string; revision?: string }) {
      const body = shelfFiles.get(input.projectId)?.get(input.path);
      if (!body) throw Object.assign(new Error('not found'), { code: 'not_found', status: 404 });
      return { status: 'ok' as const, body: new Uint8Array(body), revision: input.revision ?? currentRev, etag: `e:${currentRev}:${input.path}` };
    },
    async commit(input: { projectId: string; puts?: Array<{ path: string; body: Uint8Array | string }> }) {
      const files = shelfFiles.get(input.projectId) ?? new Map();
      for (const put of input.puts ?? []) files.set(put.path, Buffer.from(put.body));
      shelfFiles.set(input.projectId, files);
      currentRev = 'r2';
      return { revision: currentRev };
    },
  };
  games.setShelfClient(fakeShelf as any);
  try {
    const { game } = await games.create({
      prompt: 'Shelf runtime kit pin test',
      genre: 'casual',
      style: null,
      setting: null,
      multiplayer: false,
    });
    await games.status(game.id, 'ready');
    const phase1 = new Phase1Service(store, pluginRoot, {
      origin: () => 'http://127.0.0.1:4173',
      nativeUrl: () => undefined,
      openProject: async () => {},
      mutation: async fn => fn(),
      cancel: async () => ({ id: 'x', state: 'cancelled' } as any),
    });
    class ShelfKitRpc {
      private onMessage: (m: any) => void;
      constructor(_bin: string, _cwd: string, onMessage: (m: any) => void) {
        this.onMessage = onMessage;
      }
      async send(payload: any) {
        if (payload?.id === 991) {
          this.onMessage({ method: 'item/completed', params: { item: { id: 'a-rk-shelf', type: 'agentMessage', text: 'Installed kit at r2.' } } });
          this.onMessage({ method: 'turn/completed', params: { turn: { id: 't-rk-shelf', status: 'completed' } } });
        }
      }
      async request(method: string) {
        if (method === 'initialize') return { userAgent: 'codex-cli 0.166.0' };
        if (method === 'model/list') return { data: [] };
        if (method === 'thread/start' || method === 'thread/resume') return { thread: { id: 'rk-shelf-thread' }, model: 'gpt-5.3-codex' };
        if (method === 'turn/start') {
          setTimeout(() => {
            this.onMessage({
              id: 991,
              method: 'item/tool/call',
              params: {
                callId: 'rk-shelf-acquire',
                tool: 'opendesign_asset_write',
                arguments: {
                  action: 'acquire_catalog',
                  catalogId: 'game-kit:one-hand-input',
                  params: { projectId: game.id },
                },
              },
            });
          }, 5);
          return { turn: { id: 't-rk-shelf' } };
        }
        return {};
      }
      close() {}
    }
    const service = new SuperAgentConversations(store, {
      resolve: async bin => `/usr/local/bin/${bin}`,
      rpc: ShelfKitRpc as unknown as typeof AssetAgentRpc,
    });
    try {
      const chat = await service.create({ engine: 'codex', model: 'default', intent: 'game', permissionMode: 'auto' });
      await service.start(
        chat.id,
        {
          requestId: 'rk-shelf-1',
          mode: 'game',
          text: 'Add one-hand input kit',
          attachments: [{ kind: 'game-project', id: game.id, title: game.title }],
        },
        { origin: 'http://127.0.0.1:4173', phase1: () => phase1 },
      );
      const done = await service.waitForChat(chat.id);
      assert.equal(done.state, 'idle');
      const card = await games.get(game.id);
      assert.equal(card.deliveredShelfRevision, 'r2');
      assert.ok(
        done.artifacts.some(a => a.kind === 'game-project' && a.id === `game:${game.id}@r2` && a.url?.includes('revision=r2')),
        `Expected presented game card pinned to r2, got ${JSON.stringify(done.artifacts)}`,
      );
    } finally {
      await service.close();
    }
  } finally {
    games.setShelfClient(null);
  }
}));

test('TV interactive story artifacts re-present on revision advance and match SuperAgentConversations.list(projectId)', () => fixture(async store => {
  const service = new SuperAgentConversations(store);
  try {
    const chat = await service.create({ title: 'Midnight Elevator', intent: 'tv' });
    const loaded = (await service.get(chat.id))!;
    const active: any = {
      chat: loaded,
      runtimeId: 'pilot',
      stopped: false,
      deleted: false,
      timer: setTimeout(() => {}, 60_000),
      inFlightTools: new Set(),
      approvals: new Map(),
      presentedArtifactIds: new Set<string>(),
      stage: 'running',
      turnIndex: 1,
      isResume: false,
      timing: new TurnTiming(),
      turnStartedAt: Date.now(),
      holdToken: '',
      writes: Promise.resolve(),
      done: Promise.resolve(),
      finish: () => {},
    };
    const extractTool = (service as unknown as {
      extractArtifactFromTool: (a: any, toolName: string, args: Record<string, unknown>, value: unknown, origin: string) => Promise<unknown>;
    }).extractArtifactFromTool.bind(service);

    try {
      const v1 = {
        id: 'tv-interactive:tv-proj-ig:story-1',
        kind: 'web',
        title: 'Midnight Elevator',
        subtitle: 'TV Interactive Story',
        projectId: 'tv-proj-ig',
        revision: 'rev-1',
        url: 'https://example.test/opentv-app/projects/tv-proj-ig/interactive?cloud=1&embed=studio&story=story-1&rev=rev-1',
        createdAt: 100,
        updatedAt: 100,
      };
      await extractTool(
        active,
        'opendesign_present',
        { target: 'artifact', studio: 'tv', projectId: 'tv-proj-ig', storyId: 'story-1' },
        { artifact: v1 },
        'https://example.test',
      );
      await active.writes;
      assert.equal(loaded.artifacts.length, 1);
      assert.equal(loaded.artifacts[0]?.revision, 'rev-1');

      // Re-presenting with advanced revision must update the stored artifact so Studio triggers in-place refresh
      const v2 = {
        ...v1,
        revision: 'rev-2',
        url: 'https://example.test/opentv-app/projects/tv-proj-ig/interactive?cloud=1&embed=studio&story=story-1&rev=rev-2',
        updatedAt: 200,
      };
      await extractTool(
        active,
        'opendesign_present',
        { target: 'artifact', studio: 'tv', projectId: 'tv-proj-ig', storyId: 'story-1' },
        { artifact: v2 },
        'https://example.test',
      );
      await active.writes;
      assert.equal(loaded.artifacts.length, 1);
      assert.equal(loaded.artifacts[0]?.revision, 'rev-2');
      assert.match(loaded.artifacts[0]?.url ?? '', /rev=rev-2/);

      // Persist & verify service.list('tv-proj-ig') finds the conversation linked by the interactive artifact
      const stored = await service.list('tv-proj-ig');
      assert.equal(stored.length, 1);
      assert.equal(stored[0]?.id, chat.id);
    } finally {
      clearTimeout(active.timer);
    }
  } finally {
    await service.close();
  }
}));

test('SuperAgentConversations strips om_dpt_ tokens on persist and re-signs cloud design artifact URLs on read (OPEND-8724)', () => fixture(async store => {
  const projectId = 'cb02aaf6-648a-5198-819c-a149f809bc04';
  const expiredToken = 'om_dpt_eyJpYXQiOjE3OTgwMDAzOTksImV4cCI6MTc5ODAwMzk5OX0.expiredsig';
  let signSeq = 0;
  const designs = designProjectsFor(store.directory);
  designs.setStores({
    records: {
      list: async () => [],
      read: async () => null,
      save: async () => {},
      remove: async () => {},
      versions: async () => ({ currentVersionId: null, versions: [] }),
      addVersion: async () => undefined,
      setCurrentVersion: async () => {},
      comments: async () => [],
      saveComments: async () => {},
      readReceipt: async () => null,
      writeReceipt: async () => {},
      withLock: fn => fn(),
    },
    files: {
      snapshot: async () => ({ revision: '1', files: [] }),
      revision: async () => '1',
      read: async () => null,
      create: async () => ({}),
      commit: async () => ({ revision: '1', files: [] }),
      retain: async () => ({}),
      remove: async () => {},
      directory: () => undefined,
    },
    exports: {
      save: async () => ({}),
      read: async () => null,
      latest: async () => null,
      removeProject: async () => {},
    },
    previewBase: id => {
      signSeq += 1;
      return `https://preview.example.test/motion-api/design/raw/${id}/~t/om_dpt_fresh_${signSeq}.sig/`;
    },
    local: false,
  });

  const service = new SuperAgentConversations(store);
  try {
    const created = await service.create({
      engine: 'codex',
      model: 'default',
      intent: 'design',
      initialArtifact: {
        id: `design:${projectId}`,
        kind: 'design-project',
        title: 'Kai Wen Portfolio',
        projectId,
        scenario: 'prototype',
        entry: 'index.html',
        revision: '1',
        url: `${designRoutes.raw(projectId, 'index.html')}?rev=1#hero`,
      },
    });
    const chatFile = path.join(store.directory, 'super-agent', 'chats', `${created.id}.json`);

    // 0. create() immediately returns a freshly signed URL while disk storage strips om_dpt_.
    assert.equal(
      created.artifacts[0]?.url,
      `https://preview.example.test/motion-api/design/raw/${projectId}/~t/om_dpt_fresh_1.sig/index.html?rev=1#hero`,
    );
    const createdRaw = await readFile(chatFile, 'utf8');
    assert.doesNotMatch(createdRaw, /om_dpt_/);

    // 1. Reading the chat mints a fresh signed om_dpt_ token for the artifact (preserving query + hash).
    const firstRead = await service.get(created.id);
    assert.equal(
      firstRead.artifacts[0]?.url,
      `https://preview.example.test/motion-api/design/raw/${projectId}/~t/om_dpt_fresh_2.sig/index.html?rev=1#hero`,
    );

    // 2. Updating the chat (which loads via get() with a signed URL and saves via saveChat()) strips
    //    short-lived om_dpt_ tokens back to canonical raw path while preserving ?rev=1#hero.
    await service.update(created.id, { pinned: true });
    const persistedRaw = await readFile(chatFile, 'utf8');
    const persisted = JSON.parse(persistedRaw) as { artifacts: Array<{ url?: string; title?: string }> };
    assert.equal(persisted.artifacts[0]?.url, `${designRoutes.raw(projectId, 'index.html')}?rev=1#hero`);
    assert.doesNotMatch(persistedRaw, /om_dpt_/);

    // 3. Legacy stored rows that still contain an expired om_dpt_ token are also re-signed on read.
    persisted.artifacts[0]!.url =
      `https://preview.example.test/motion-api/design/raw/${projectId}/~t/${expiredToken}/slides/deck.html?rev=7#slide-2`;
    await writeFile(chatFile, JSON.stringify(persisted));
    const legacyRead = await service.get(created.id);
    assert.equal(
      legacyRead.artifacts[0]?.url,
      `https://preview.example.test/motion-api/design/raw/${projectId}/~t/om_dpt_fresh_4.sig/slides/deck.html?rev=7#slide-2`,
    );
  } finally {
    await service.close();
  }
}));
