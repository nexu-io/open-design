import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WorkspaceStore } from '../workspace.ts';
import { Phase1Service } from '../phase1.ts';
import { rpc } from '../mcp.ts';
import { dispatchKernelTool } from '../kernel-dispatcher.ts';
import { mcpHttpFor } from '../gateway/mcp-http.ts';
import { gatewayFor } from '../gateway/service.ts';
import { MCP_HTTP_PATH } from '../shared/mcp-http.ts';
import {
  OPENDESIGN_KERNEL_TOOLS,
  evaluateKernelGates,
  inferGameTuneSubAction,
  kernelInstructions,
  kernelToolAnnotations,
} from '../shared/opendesign-kernel-tools.ts';
import {
  classifySuperAgentTool,
  normalizeOpenMotionToolName,
  resolveCanonicalGameToolAction,
} from '../shared/super-agent.ts';
import {
  SuperAgentConversations,
  extractActionCardFromTool,
  extractTuningCardFromTool,
} from '../gateway/super-agent.ts';
import type { AssetAgentRpc } from '../gateway/asset-chat.ts';
import { gameProjectsFor } from '../game-projects.ts';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));

const RUNNABLE_HTML = [
  '<!doctype html>',
  '<html lang="en">',
  '<head><meta charset="utf-8"><title>Orbital Dash</title></head>',
  '<body>',
  '<canvas id="game" width="960" height="540"></canvas>',
  '<script>',
  'const state = { x: 100, y: 100, score: 0, speed: 240, gravity: 820 };',
  'window.__omGame = {',
  '  getState: () => ({ phase: "playing", players: [{ id: "p1", x: state.x, y: state.y }], score: state.score }),',
  '  runSelfTests: () => ({ passed: true, checks: ["boot"] }),',
  '};',
  'function step() { state.x += 1; }',
  'step();',
  '</script>',
  '</body>',
  '</html>',
].join('\n');

const TUNING_JSON = JSON.stringify({
  schemaVersion: 1,
  values: [
    { id: 'gravity', label: 'Gravity', type: 'number', value: 820, min: 300, max: 1600, step: 10 },
    { id: 'moveSpeed', label: 'Move Speed', type: 'number', value: 240, min: 100, max: 500, step: 10 },
    { id: 'assistMode', label: 'Assist Mode', type: 'boolean', value: false },
  ],
  presets: [
    { id: 'snappy', label: 'Snappy', values: { gravity: 1120, moveSpeed: 320 } },
    { id: 'floaty', label: 'Floaty', values: { gravity: 540, moveSpeed: 210 } },
  ],
}, null, 2);

async function createIsolatedHarness(t: test.TestContext) {
  const prevTemplateSource = process.env.APP_TEMPLATE_SOURCE;
  const prevTelemetry = process.env.APP_TELEMETRY;
  process.env.APP_TEMPLATE_SOURCE = 'repository';
  process.env.APP_TELEMETRY = '0';
  const dir = await mkdtemp(path.join(os.tmpdir(), 'kernel-v2-game-parity-'));
  t.after(async () => {
    if (prevTemplateSource === undefined) delete process.env.APP_TEMPLATE_SOURCE;
    else process.env.APP_TEMPLATE_SOURCE = prevTemplateSource;
    if (prevTelemetry === undefined) delete process.env.APP_TELEMETRY;
    else process.env.APP_TELEMETRY = prevTelemetry;
    await rm(dir, { recursive: true, force: true });
  });
  const store = new WorkspaceStore(dir);
  gatewayFor(store).options.detect = async () => [
    { id: 'codex', label: 'Codex', installed: true, authenticated: true, imageGeneration: true, available: true, reason: 'fixture' },
  ];
  const phase1 = new Phase1Service(store, repoRoot, {
    origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: task => task(),
    cancel: async (_pid, jobId) => ({ id: jobId, state: 'cancelled' }),
  });
  return { dir, store, phase1 };
}

test('Retrying a game duplicate with a top-level requestId reopens the same copy', async t => {
  const { phase1 } = await createIsolatedHarness(t);
  const source = await phase1.callKernel('opendesign_project_write', {
    action: 'create', studio: 'game', prompt: 'Make a jumping game.',
  }) as { game: { id: string } };
  const args = { action: 'duplicate', studio: 'game', projectId: source.game.id, requestId: 'retry-game-copy' };
  const copy = await phase1.callKernel('opendesign_project_write', args) as typeof source;
  const replay = await phase1.callKernel('opendesign_project_write', args) as typeof source;
  assert.notEqual(copy.game.id, source.game.id);
  assert.equal(replay.game.id, copy.game.id);
  await assert.rejects(phase1.callKernel('opendesign_project_write', {
    ...args, params: { requestId: 'conflicting-id' },
  }), /Conflicting requestId/);
});

type ScriptedCall = {
  step: string;
  tool: string;
  arguments: Record<string, unknown> | ((ctx: { gameId: string }) => Record<string, unknown>);
};

type StepSnapshot = {
  step: string;
  ok: boolean;
  intent?: string;
  title?: string;
  buildPhase?: string;
  hasActiveGameArtifact: boolean;
  hasPresentedAt: boolean;
  hasPlayableRevision: boolean;
  tuningAction?: string;
  tuningFocusIds?: string[];
  tuningPresetCount?: number;
};

async function runScriptedSuperAgentArm(
  t: test.TestContext,
  calls: readonly ScriptedCall[],
  options: {
    attachedGameId?: string;
    promptText?: string;
  } = {},
) {
  const { dir, store, phase1 } = await createIsolatedHarness(t);
  t.mock.method(gameProjectsFor(dir) as any, 'runBrowser', async () => ({
    clients: [{ assertions: [{ name: 'selfTest:boot', passed: true }] }],
  }));
  const snapshots: StepSnapshot[] = [];
  let gameId = options.attachedGameId ?? '';
  let serviceRef!: SuperAgentConversations;
  let chatId = '';

  class ScriptedCodexRpc {
    onNotification: (msg: any) => void;
    private idx = 0;

    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) {
      this.onNotification = onNotification;
    }

    private emitNext() {
      if (this.idx >= calls.length) {
        this.onNotification({
          method: 'turn/completed',
          params: { turn: { id: 'turn-parity-1', status: 'completed' } },
        });
        return;
      }
      const current = calls[this.idx]!;
      const rpcId = 1000 + this.idx;
      const args = typeof current.arguments === 'function' ? current.arguments({ gameId }) : current.arguments;
      this.onNotification({
        id: rpcId,
        method: 'item/tool/call',
        params: {
          callId: `call-${this.idx}-${current.step}`,
          tool: current.tool,
          arguments: args,
        },
      });
    }

    async request(method: string) {
      if (method === 'initialize') return {};
      if (method === 'thread/start' || method === 'thread/resume') return { thread: { id: 'thread-parity' } };
      if (method === 'turn/start') {
        queueMicrotask(() => this.emitNext());
        return { turn: { id: 'turn-parity-1' } };
      }
      return {};
    }

    send(payload: any) {
      if (typeof payload?.id !== 'number' || payload.id < 1000) return;
      const completedIdx = payload.id - 1000;
      const stepSpec = calls[completedIdx];
      this.idx = completedIdx + 1;
      void (async () => {
        const text = payload?.result?.contentItems?.[0]?.text;
        let parsed: any;
        try { parsed = typeof text === 'string' ? JSON.parse(text) : undefined; } catch { /* ignore */ }
        if (!gameId && parsed) {
          const resolvedId = parsed.game?.id ?? parsed.id ?? parsed.projectId;
          if (typeof resolvedId === 'string' && resolvedId) gameId = resolvedId;
        }
        const snap = await serviceRef.get(chatId);
        const artifact = gameId ? snap.artifacts.find(item => item.id === `game:${gameId}`) : undefined;
        const toolMsg = snap.messages.find(m => m.id === `tool:call-${completedIdx}-${stepSpec?.step}`);
        snapshots.push({
          step: stepSpec?.step ?? `step-${completedIdx}`,
          ok: payload?.result?.success === true,
          intent: snap.intent,
          title: snap.title,
          buildPhase: artifact?.buildPhase,
          hasActiveGameArtifact: Boolean(gameId && snap.activeArtifactId === `game:${gameId}`),
          hasPresentedAt: artifact?.presentedAt !== undefined,
          hasPlayableRevision: Boolean(artifact?.playableRevision),
          tuningAction: toolMsg?.toolEvent?.tuningCard?.action,
          tuningFocusIds: toolMsg?.toolEvent?.tuningCard?.focusIds,
          tuningPresetCount: toolMsg?.toolEvent?.tuningCard?.presets?.length,
        });
        this.emitNext();
      })();
    }

    close() {}
  }

  serviceRef = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/codex',
    rpc: ScriptedCodexRpc as unknown as typeof AssetAgentRpc,
  });

  const chat = await serviceRef.create({
    engine: 'codex',
    permissionMode: 'auto',
  });
  chatId = chat.id;

  await serviceRef.start(
    chatId,
    {
      requestId: `req-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      text: options.promptText ?? 'Build an orbital dash arcade game',
      ...(options.attachedGameId
        ? {
            attachments: [{
              id: options.attachedGameId,
              kind: 'game-project',
              title: 'Draft Game',
            }],
          }
        : {}),
    },
    {
      origin: 'http://127.0.0.1:4173',
      phase1: () => phase1,
    },
  );

  t.after(() => serviceRef.close());
  const finalChat = await serviceRef.waitForChat(chatId);
  return { dir, store, phase1, service: serviceRef, chatId, gameId, snapshots, finalChat };
}

test('Anti-regression #1: Kernel v2 game forgiveness resolves common LLM flat/nested slips in 1 call and returns 1-hop recovery hints on invalid inputs', async t => {
  const { dir, phase1 } = await createIsolatedHarness(t);

  // Confirm all CI Kernel gates still pass with flat playtest audit fields included.
  const gateReport = evaluateKernelGates(OPENDESIGN_KERNEL_TOOLS, kernelInstructions());
  assert.equal(gateReport.ok, true, `Kernel gates violated: ${JSON.stringify(gateReport.violations)}`);
  assert.equal(gateReport.baseToolCount, 15);

  // 1. Create game & write runnable files + tuning.json using legacy/flat slips (id alias, params.files, top-level replaceAll/deletePaths).
  const created: any = await phase1.callKernel('opendesign_project_write', {
    action: 'create',
    studio: 'game',
    prompt: 'Orbital dash reflex arcade game',
    orientation: 'landscape',
  });
  const gameId = created.game.id as string;

  // Slip: set_status with `id` alias and `status` nested inside `params`.
  const building: any = await phase1.callKernel('opendesign_project_write', {
    action: 'set_status',
    studio: 'game',
    id: gameId,
    params: { status: 'building' },
  });
  assert.equal(building.status, 'building');

  // Slip: file_write with `id` alias, `files` inside `params`, and top-level `replaceAll`.
  const written: any = await phase1.callKernel('opendesign_file_write', {
    action: 'write',
    studio: 'game',
    id: gameId,
    replaceAll: false,
    params: {
      files: [
        { path: 'index.html', content: RUNNABLE_HTML },
        { path: 'tuning.json', content: TUNING_JSON },
        { path: 'stale.txt', content: 'remove me' },
      ],
    },
  });
  assert.equal(written.studio, 'game');

  // Slip: delete stale file using `files: []` + top-level `deletePaths` (legacy openmotion_game_write_files habit).
  const cleaned: any = await phase1.callKernel('opendesign_file_write', {
    action: 'write',
    studio: 'game',
    projectId: gameId,
    files: [],
    deletePaths: ['stale.txt'],
  });
  assert.equal(cleaned.studio, 'game');

  // Slip: update_meta with flat `description` & `controls` (legacy habit) + `id` alias + stray `i18n.default` string.
  const meta: any = await phase1.callKernel('opendesign_project_write', {
    action: 'update_meta',
    studio: 'game',
    id: gameId,
    title: 'Orbital Dash',
    description: 'High-speed orbital dodging arcade',
    controls: 'Arrow keys to dodge',
    i18n: {
      default: 'en',
      'zh-CN': { title: '轨道冲刺', description: '高速轨道躲避', controls: '方向键躲避' },
    },
  });
  assert.equal(meta.title, 'Orbital Dash');
  assert.equal(meta.description, 'High-speed orbital dodging arcade');
  assert.equal(meta.controls, 'Arrow keys to dodge');
  assert.equal(meta.i18n?.['zh-CN']?.title, '轨道冲刺');
  assert.equal(meta.i18n?.default, undefined);

  // Explicit `params: null`, blank optional controls, and mixed-case `Default: "en"` hint work consistently.
  const metaNormalized: any = await phase1.callKernel('opendesign_project_write', {
    action: 'update_meta',
    studio: 'game',
    projectId: gameId,
    title: 'Orbital Dash',
    description: 'High-speed orbital dodging arcade',
    controls: '   ',
    params: null,
    i18n: { Default: 'en', 'zh-CN': { title: '轨道冲刺' } },
  });
  assert.equal(metaNormalized.description, 'High-speed orbital dodging arcade');
  assert.equal(metaNormalized.controls, 'Arrow keys to dodge');
  assert.equal(metaNormalized.i18n?.['zh-CN']?.title, '轨道冲刺');
  assert.equal(metaNormalized.i18n?.Default, undefined);

  // Reject object-valued `i18n.default` / `DEFAULT`, `__proto__` locale key,
  // conflicting top-level vs params description, and description on create (game and non-game).
  await assert.rejects(
    phase1.callKernel('opendesign_project_write', {
      action: 'update_meta',
      studio: 'game',
      projectId: gameId,
      params: { i18n: { default: { title: 'Invalid locale key' } } },
    }),
    /Invalid metadata locale or translation/i,
  );
  await assert.rejects(
    phase1.callKernel('opendesign_project_write', {
      action: 'update_meta',
      studio: 'game',
      projectId: gameId,
      params: { i18n: { default: 'en', DEFAULT: { title: 'Invalid uppercase default' } } },
    }),
    /Invalid metadata locale or translation/i,
  );
  const protoPayload = JSON.parse(JSON.stringify({
    action: 'update_meta',
    studio: 'game',
    projectId: gameId,
    title: 'Orbital Dash',
  }));
  protoPayload.i18n = JSON.parse('{"default":"en","__proto__":{"title":"x"}}');
  await assert.rejects(
    phase1.callKernel('opendesign_project_write', protoPayload),
    /Invalid metadata locale or translation/i,
  );
  await assert.rejects(
    phase1.callKernel('opendesign_project_write', {
      action: 'update_meta',
      studio: 'game',
      projectId: gameId,
      description: 'Top-level description',
      params: { description: 'Conflicting nested description' },
    }),
    /Conflicting top-level and params values/i,
  );
  await assert.rejects(
    phase1.callKernel('opendesign_project_write', {
      action: 'create',
      studio: 'game',
      prompt: 'Another game',
      description: 'Should not be passed on create',
    }),
    /action="update_meta"/i,
  );
  await assert.rejects(
    phase1.callKernel('opendesign_project_write', {
      action: 'create',
      studio: 'design',
      scenario: 'prototype',
      title: 'Demo',
      description: 'Not supported on design create',
    }),
    /only supported on studio="game" action="update_meta"/i,
  );

  // Slip: tune with empty params -> unambiguously infers `get` (read-only).
  assert.equal(inferGameTuneSubAction({}), 'get');
  const tuneGet: any = await phase1.callKernel('opendesign_studio_action', {
    studio: 'game',
    projectId: gameId,
    action: 'tune',
  });
  assert.equal(tuneGet.action, 'get');
  assert.equal(tuneGet.state.available, true);

  // Slip: tune with omitted subAction + misplaced top-level `patch` & `note` -> infers `apply_draft` in 1 hop.
  const tuneDraft: any = await phase1.callKernel('opendesign_studio_action', {
    studio: 'game',
    id: gameId,
    action: 'tune',
    patch: { gravity: 980 },
    note: 'Tighter drop arc',
  });
  assert.equal(tuneDraft.action, 'apply_draft');
  assert.equal(tuneDraft.applied.gravity, 980);

  // Slip: tune with omitted subAction + `presets` inside `params` -> infers `propose_presets` in 1 hop.
  const tunePresets: any = await phase1.callKernel('opendesign_studio_action', {
    studio: 'game',
    projectId: gameId,
    action: 'tune',
    params: {
      presets: {
        arcade: { label: 'Arcade', values: { gravity: 1100, moveSpeed: 300 } },
        zen: { label: 'Zen', values: { gravity: 600, moveSpeed: 190 } },
      },
      presetId: 'arcade',
    },
  });
  assert.equal(tunePresets.action, 'propose_presets');
  assert.equal(tunePresets.state.activePreset, 'arcade');

  // Slip: tune with misplaced top-level `subAction: 'commit'` -> succeeds and writes tuning.json.
  const tuneCommit: any = await phase1.callKernel('opendesign_studio_action', {
    studio: 'game',
    projectId: gameId,
    action: 'tune',
    subAction: 'commit',
  });
  assert.equal(tuneCommit.action, 'commit');
  const savedTuning = JSON.parse(await readFile(path.join(dir, 'games', gameId, 'tuning.json'), 'utf8'));
  assert.equal(savedTuning.values.find((v: any) => v.id === 'gravity')?.value, 1100);

  // Slip: export with top-level `format: 'zip'` -> hoists cleanly and succeeds in 1 hop.
  const exported: any = await phase1.callKernel('opendesign_studio_action', {
    studio: 'game',
    projectId: gameId,
    action: 'export',
    format: 'zip',
  });
  assert.equal(exported.studio, 'game');
  assert.equal(exported.format, 'zip');
  assert.equal(exported.passed, true);

  // Verify flat playtest audit options (`query`, `containerAudit`, `audioAudit`, `personaAudit`) are accepted by schema validation.
  const verifySchema = OPENDESIGN_KERNEL_TOOLS.find(tool => tool.name === 'opendesign_verify')!.inputSchema as any;
  for (const field of ['query', 'containerAudit', 'audioAudit', 'personaAudit']) {
    assert.ok(Object.hasOwn(verifySchema.properties, field), `opendesign_verify should expose flat ${field}`);
  }

  // 2. Ambiguous / invalid calls MUST fail with crisp 1-hop recovery metadata (`expectedSchema` + `availableActions` + `retrySafe: true`).
  await assert.rejects(
    phase1.callKernel('opendesign_studio_action', {
      studio: 'game',
      projectId: gameId,
      action: 'tune',
      params: { note: 'ambiguous without patch or subAction' },
    }),
    (err: any) =>
      err?.code === 'INVALID_ARGUMENT'
      && Boolean(err?.expectedSchema?.properties?.subAction)
      && Array.isArray(err?.availableActions)
      && err.availableActions.includes('apply_draft')
      && err?.retrySafe === true,
  );

  await assert.rejects(
    phase1.callKernel('opendesign_studio_action', {
      studio: 'game',
      projectId: gameId,
      action: 'tune',
      params: { subAction: 'apply_draft', presetId: 'nonexistent-preset' },
    }),
    (err: any) =>
      err?.code === 'GAME_TUNING_PRESET_NOT_FOUND'
      && Boolean(err?.expectedSchema?.properties?.subAction)
      && err?.retrySafe === true,
  );

  await assert.rejects(
    phase1.callKernel('opendesign_studio_action', {
      studio: 'game',
      projectId: gameId,
      action: 'trailer',
      params: {},
    }),
    (err: any) =>
      err?.code === 'INVALID_ARGUMENT'
      && Boolean(err?.expectedSchema?.properties?.subAction)
      && Array.isArray(err?.availableActions)
      && err.availableActions.includes('start')
      && err.availableActions.includes('status')
      && err?.retrySafe === true,
  );

  await assert.rejects(
    phase1.callKernel('opendesign_studio_action', {
      studio: 'game',
      projectId: gameId,
      action: 'export',
      format: 'invalid_channel',
    }),
    (err: any) =>
      err?.code === 'INVALID_ARGUMENT'
      && Boolean(err?.expectedSchema?.properties?.format)
      && Array.isArray(err?.availableActions)
      && err.availableActions.includes('playable')
      && err?.retrySafe === true,
  );

  await assert.rejects(
    phase1.callKernel('opendesign_project_write', {
      action: 'set_status',
      studio: 'game',
      projectId: gameId,
    }),
    (err: any) =>
      err?.code === 'INVALID_ARGUMENT'
      && Array.isArray(err?.availableActions)
      && err.availableActions.includes('ready')
      && err?.retrySafe === true,
  );

  await assert.rejects(
    phase1.callKernel('opendesign_file_write', {
      action: 'write',
      studio: 'game',
      projectId: gameId,
    }),
    (err: any) => err?.code === 'INVALID_ARGUMENT' && Boolean(err?.expectedSchema) && err?.retrySafe === true,
  );
});

test('Security parity: forgiveness never weakens HTTP scope="read", explicit studio, delete redline, or contradictory control rejections', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'kernel-v2-game-sec-'));
  const store = new WorkspaceStore(dir);
  const gateway = mcpHttpFor(store);
  let origin = '';
  let backendCalls = 0;

  const phase1 = new Phase1Service(store, repoRoot, {
    origin: () => origin,
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: task => task(),
    cancel: async (_pid, jobId) => ({ id: jobId, state: 'cancelled' }),
  });

  const server = http.createServer((req, res) => {
    void gateway.handle(req, res, {
      previewOrigin: origin,
      env: { ...process.env, OPENDESIGN_MCP_KERNEL: 'v2' },
      invokePhase1: async payload => {
        backendCalls += 1;
        return dispatchKernelTool(phase1, payload.name, payload.arguments ?? {});
      },
    });
  });

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  t.after(async () => {
    await gateway.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  });

  const readToken = await gateway.tokenStore.create('Read Only', 'read', `${origin}${MCP_HTTP_PATH}`);

  // Annotation parity checks
  assert.equal(kernelToolAnnotations('opendesign_studio_action', { studio: 'game', projectId: 'g1', action: 'tune' })?.readOnlyHint, true);
  assert.equal(kernelToolAnnotations('opendesign_studio_action', { studio: 'game', projectId: 'g1', action: 'tune', params: { patch: { gravity: 900 } } })?.readOnlyHint, false);
  assert.equal(kernelToolAnnotations('opendesign_studio_action', { studio: 'game', projectId: 'g1', action: 'tune', patch: { gravity: 900 } })?.readOnlyHint, false);
  assert.equal(kernelToolAnnotations('opendesign_studio_action', { studio: 'game', projectId: 'g1', action: 'tune', subAction: 'get', params: { subAction: 'commit' } })?.readOnlyHint, false);

  const callHttp = async (name: string, args: Record<string, unknown>) => {
    const res = await fetch(`${origin}${MCP_HTTP_PATH}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${readToken.token}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    return res.json();
  };

  // HTTP scope="read" MUST block misplaced top-level tune mutations and contradictory subActions with 0 backend invocations.
  const callsBefore = backendCalls;
  for (const args of [
    { studio: 'game', projectId: 'g1', action: 'tune', patch: { gravity: 900 } },
    { studio: 'game', projectId: 'g1', action: 'tune', presets: { a: { label: 'A', values: { gravity: 900 } } } },
    { studio: 'game', projectId: 'g1', action: 'tune', params: { patch: { gravity: 900 } } },
    { studio: 'game', projectId: 'g1', action: 'tune', subAction: 'get', params: { subAction: 'commit' } },
  ]) {
    const reply = await callHttp('opendesign_studio_action', args);
    assert.equal(reply.error?.code, -32003, `Read token must block ${JSON.stringify(args)}`);
  }
  assert.equal(backendCalls, callsBefore, 'Blocked tune writes must execute 0 backend calls');

  // Contradictory control fields, contradictory status, and missing explicit studio MUST fail cleanly.
  await assert.rejects(
    dispatchKernelTool(phase1, 'opendesign_studio_action', {
      studio: 'game',
      projectId: 'g1',
      action: 'tune',
      subAction: 'get',
      params: { subAction: 'commit' },
    }),
    (err: any) => err?.code === 'INVALID_ARGUMENT',
  );
  await assert.rejects(
    dispatchKernelTool(phase1, 'opendesign_project_write', {
      action: 'set_status',
      studio: 'game',
      projectId: 'g1',
      status: 'building',
      params: { status: 'ready' },
    }),
    (err: any) => err?.code === 'INVALID_ARGUMENT',
  );
  await assert.rejects(
    dispatchKernelTool(phase1, 'opendesign_studio_action', {
      projectId: 'g1',
      action: 'tune',
      patch: { gravity: 900 },
    }),
    /studio/i,
  );
  await assert.rejects(
    dispatchKernelTool(phase1, 'opendesign_project_write', {
      action: 'delete',
      studio: 'game',
      projectId: 'g1',
    }),
    (err: any) => err?.code === 'INVALID_ARGUMENT' && err?.validation_rule === 'invalid_enum',
  );
});

test('Anti-regression #2 (A/B Parity): Legacy 40-tool vs Kernel v2 15-tool game lifecycles produce identical preview cards, build stages, tuning cards, and final state', async t => {
  const legacyCalls: ScriptedCall[] = [
    {
      step: 'create',
      tool: 'openmotion_game_create',
      arguments: { prompt: 'Orbital dash arcade', orientation: 'landscape' },
    },
    {
      step: 'set_building',
      tool: 'openmotion_game_set_status',
      arguments: ({ gameId }) => ({ id: gameId, status: 'building' }),
    },
    {
      step: 'write_design_note',
      tool: 'openmotion_game_write_files',
      arguments: ({ gameId }) => ({ id: gameId, files: [{ path: 'design/plan.md', content: '# Plan\nSimple orbital dash.' }] }),
    },
    {
      step: 'write_runnable_and_tuning',
      tool: 'openmotion_game_write_files',
      arguments: ({ gameId }) => ({
        id: gameId,
        files: [
          { path: 'index.html', content: RUNNABLE_HTML },
          { path: 'tuning.json', content: TUNING_JSON },
        ],
      }),
    },
    {
      step: 'validate',
      tool: 'openmotion_game_validate',
      arguments: ({ gameId }) => ({ id: gameId }),
    },
    {
      step: 'tune_get',
      tool: 'openmotion_game_tune',
      arguments: ({ gameId }) => ({ id: gameId, action: 'get' }),
    },
    {
      step: 'tune_apply_draft',
      tool: 'openmotion_game_tune',
      arguments: ({ gameId }) => ({ id: gameId, action: 'apply_draft', patch: { gravity: 960 }, focusIds: ['gravity'], note: 'Snappier fall' }),
    },
    {
      step: 'tune_propose_presets',
      tool: 'openmotion_game_tune',
      arguments: ({ gameId }) => ({
        id: gameId,
        action: 'propose_presets',
        presets: {
          crisp: { label: 'Crisp', values: { gravity: 1080, moveSpeed: 310 } },
          relaxed: { label: 'Relaxed', values: { gravity: 580, moveSpeed: 200 } },
        },
        presetId: 'crisp',
      }),
    },
    {
      step: 'tune_commit',
      tool: 'openmotion_game_tune',
      arguments: ({ gameId }) => ({ id: gameId, action: 'commit', note: 'Saved crisp feel' }),
    },
    {
      step: 'tune_reset',
      tool: 'openmotion_game_tune',
      arguments: ({ gameId }) => ({ id: gameId, action: 'reset' }),
    },
    {
      step: 'update_meta',
      tool: 'openmotion_game_update_meta',
      arguments: ({ gameId }) => ({ id: gameId, title: 'Orbital Dash', description: 'Dodge orbital hazards', controls: 'Arrows to move' }),
    },
    {
      step: 'playtest',
      tool: 'openmotion_game_playtest',
      arguments: ({ gameId }) => ({ id: gameId, requireSelfTests: true }),
    },
    {
      step: 'set_ready',
      tool: 'openmotion_game_set_status',
      arguments: ({ gameId }) => ({ id: gameId, status: 'ready' }),
    },
    {
      step: 'present',
      tool: 'openmotion_present_artifact',
      arguments: ({ gameId }) => ({ kind: 'game-project', projectId: gameId }),
    },
    {
      step: 'publish',
      tool: 'openmotion_game_publish',
      arguments: ({ gameId }) => ({ id: gameId }),
    },
  ];

  const kernelV2Calls: ScriptedCall[] = [
    {
      step: 'create',
      tool: 'opendesign_project_write',
      arguments: { action: 'create', studio: 'game', prompt: 'Orbital dash arcade', orientation: 'landscape' },
    },
    {
      step: 'set_building',
      tool: 'opendesign_project_write',
      arguments: ({ gameId }) => ({ action: 'set_status', studio: 'game', projectId: gameId, status: 'building' }),
    },
    {
      step: 'write_design_note',
      tool: 'opendesign_file_write',
      arguments: ({ gameId }) => ({ action: 'write', studio: 'game', projectId: gameId, files: [{ path: 'design/plan.md', content: '# Plan\nSimple orbital dash.' }] }),
    },
    {
      step: 'write_runnable_and_tuning',
      tool: 'opendesign_file_write',
      arguments: ({ gameId }) => ({
        action: 'write',
        studio: 'game',
        projectId: gameId,
        files: [
          { path: 'index.html', content: RUNNABLE_HTML },
          { path: 'tuning.json', content: TUNING_JSON },
        ],
      }),
    },
    {
      step: 'validate',
      tool: 'opendesign_verify',
      arguments: ({ gameId }) => ({ studio: 'game', projectId: gameId, verifier: 'validate' }),
    },
    {
      step: 'tune_get',
      tool: 'opendesign_studio_action',
      // Exercises inferred read-only `get` when params omitted!
      arguments: ({ gameId }) => ({ studio: 'game', projectId: gameId, action: 'tune' }),
    },
    {
      step: 'tune_apply_draft',
      tool: 'opendesign_studio_action',
      // Exercises inferred `apply_draft` when subAction omitted!
      arguments: ({ gameId }) => ({ studio: 'game', projectId: gameId, action: 'tune', params: { patch: { gravity: 960 }, focusIds: ['gravity'], note: 'Snappier fall' } }),
    },
    {
      step: 'tune_propose_presets',
      tool: 'opendesign_studio_action',
      // Exercises inferred `propose_presets` when subAction omitted!
      arguments: ({ gameId }) => ({
        studio: 'game',
        projectId: gameId,
        action: 'tune',
        params: {
          presets: {
            crisp: { label: 'Crisp', values: { gravity: 1080, moveSpeed: 310 } },
            relaxed: { label: 'Relaxed', values: { gravity: 580, moveSpeed: 200 } },
          },
          presetId: 'crisp',
        },
      }),
    },
    {
      step: 'tune_commit',
      tool: 'opendesign_studio_action',
      arguments: ({ gameId }) => ({ studio: 'game', projectId: gameId, action: 'tune', params: { subAction: 'commit', note: 'Saved crisp feel' } }),
    },
    {
      step: 'tune_reset',
      tool: 'opendesign_studio_action',
      arguments: ({ gameId }) => ({ studio: 'game', projectId: gameId, action: 'tune', params: { subAction: 'reset' } }),
    },
    {
      step: 'update_meta',
      tool: 'opendesign_project_write',
      arguments: ({ gameId }) => ({ action: 'update_meta', studio: 'game', projectId: gameId, title: 'Orbital Dash', params: { description: 'Dodge orbital hazards', controls: 'Arrows to move' } }),
    },
    {
      step: 'playtest',
      tool: 'opendesign_verify',
      arguments: ({ gameId }) => ({ studio: 'game', projectId: gameId, verifier: 'playtest', requireSelfTests: true }),
    },
    {
      step: 'set_ready',
      tool: 'opendesign_project_write',
      arguments: ({ gameId }) => ({ action: 'set_status', studio: 'game', projectId: gameId, status: 'ready' }),
    },
    {
      step: 'present',
      tool: 'opendesign_present',
      arguments: ({ gameId }) => ({ target: 'artifact', studio: 'game', projectId: gameId }),
    },
    {
      step: 'publish',
      tool: 'opendesign_publish',
      arguments: ({ gameId }) => ({ target: 'local_market', studio: 'game', projectId: gameId }),
    },
  ];

  const [armLegacy, armKernelV2] = await Promise.all([
    runScriptedSuperAgentArm(t, legacyCalls),
    runScriptedSuperAgentArm(t, kernelV2Calls),
  ]);

  assert.equal(armLegacy.finalChat.state, 'idle');
  assert.equal(armKernelV2.finalChat.state, 'idle');
  assert.equal(armLegacy.snapshots.length, legacyCalls.length);
  assert.equal(armKernelV2.snapshots.length, kernelV2Calls.length);

  // Every single step must succeed (100% call success rate in both arms) and match identically on all UI-driving signals.
  assert.deepEqual(armKernelV2.snapshots, armLegacy.snapshots);

  // Spot-check key milestone transitions so deepEqual cannot pass vacuously.
  const byStep = new Map(armKernelV2.snapshots.map(s => [s.step, s]));
  assert.equal(byStep.get('set_building')?.buildPhase, 'building');
  assert.equal(byStep.get('set_building')?.hasActiveGameArtifact, true);
  assert.equal(byStep.get('set_building')?.hasPresentedAt, false);
  assert.equal(byStep.get('validate')?.buildPhase, 'playable_preview');
  assert.equal(byStep.get('validate')?.hasPresentedAt, true);
  assert.equal(byStep.get('validate')?.hasPlayableRevision, true);
  assert.equal(byStep.get('tune_get')?.tuningAction, undefined);
  assert.equal(byStep.get('tune_apply_draft')?.tuningAction, 'apply_draft');
  assert.deepEqual(byStep.get('tune_apply_draft')?.tuningFocusIds, ['gravity']);
  assert.equal(byStep.get('tune_propose_presets')?.tuningAction, 'propose_presets');
  assert.equal(byStep.get('tune_propose_presets')?.tuningPresetCount, 2);
  assert.equal(byStep.get('tune_commit')?.tuningAction, 'commit');
  assert.equal(byStep.get('tune_reset')?.tuningAction, 'reset');
  assert.equal(byStep.get('update_meta')?.title, 'Orbital Dash');
  assert.equal(byStep.get('set_ready')?.buildPhase, 'ready');
  assert.equal(byStep.get('present')?.buildPhase, 'ready');
  assert.equal(byStep.get('publish')?.buildPhase, 'ready');

  // Verify final persisted game state matches across both workspaces.
  const [legacyGame, kernelGame] = await Promise.all([
    gameProjectsFor(armLegacy.dir).get(armLegacy.gameId),
    gameProjectsFor(armKernelV2.dir).get(armKernelV2.gameId),
  ]);
  assert.equal(kernelGame.status, 'published');
  assert.equal(kernelGame.status, legacyGame.status);
  assert.equal(kernelGame.title, legacyGame.title);
  assert.equal(kernelGame.description, legacyGame.description);
  assert.equal(kernelGame.controls, legacyGame.controls);
  assert.equal(armKernelV2.finalChat.intent, 'game');
  assert.equal(armKernelV2.finalChat.activeArtifactId, `game:${armKernelV2.gameId}`);
});

test('End-of-turn stop() leaves unverified game revisions building for Kernel v2 and Legacy', async t => {
  // Neither arm runs the required self-test playtest.
  const legacyCalls: ScriptedCall[] = [
    { step: 'create', tool: 'openmotion_game_create', arguments: { prompt: 'Auto promote parity' } },
    { step: 'building', tool: 'openmotion_game_set_status', arguments: ({ gameId }) => ({ id: gameId, status: 'building' }) },
    { step: 'write', tool: 'openmotion_game_write_files', arguments: ({ gameId }) => ({ id: gameId, files: [{ path: 'index.html', content: RUNNABLE_HTML }] }) },
  ];
  const kernelCalls: ScriptedCall[] = [
    { step: 'create', tool: 'opendesign_project_write', arguments: { action: 'create', studio: 'game', prompt: 'Auto promote parity' } },
    { step: 'building', tool: 'opendesign_project_write', arguments: ({ gameId }) => ({ action: 'set_status', studio: 'game', projectId: gameId, status: 'building' }) },
    { step: 'write', tool: 'opendesign_file_write', arguments: ({ gameId }) => ({ action: 'write', studio: 'game', projectId: gameId, files: [{ path: 'index.html', content: RUNNABLE_HTML }] }) },
  ];

  const [armLegacy, armKernel] = await Promise.all([
    runScriptedSuperAgentArm(t, legacyCalls),
    runScriptedSuperAgentArm(t, kernelCalls),
  ]);

  const legacyGame = await gameProjectsFor(armLegacy.dir).get(armLegacy.gameId);
  const kernelGame = await gameProjectsFor(armKernel.dir).get(armKernel.gameId);
  assert.equal(legacyGame.status, 'building');
  assert.equal(kernelGame.status, 'building');

  const legacyArt = armLegacy.finalChat.artifacts.find(a => a.id === `game:${armLegacy.gameId}`);
  const kernelArt = armKernel.finalChat.artifacts.find(a => a.id === `game:${armKernel.gameId}`);
  assert.equal(legacyArt?.buildPhase, 'building');
  assert.equal(kernelArt?.buildPhase, 'building');
});

test('Kernel v2 draft reuse, ACP-prefixed tool normalization, tuning card fallback, and provider action card parity', async t => {
  // 1. Draft reuse via opendesign_project_write(action="create", studio="game") when a draft game is already attached.
  const { dir, store, phase1 } = await createIsolatedHarness(t);
  const existingDraft = await gameProjectsFor(dir).create({ prompt: 'Initial placeholder draft', multiplayer: false });
  let serviceRef!: SuperAgentConversations;
  let chatId = '';
  let createToolOutput: any;

  class ReuseRpc {
    onNotification: (msg: any) => void;
    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) {
      this.onNotification = onNotification;
    }
    async request(method: string) {
      if (method === 'initialize') return {};
      if (method === 'thread/start' || method === 'thread/resume') return { thread: { id: 'thread-reuse' } };
      if (method === 'turn/start') {
        queueMicrotask(() => {
          this.onNotification({
            id: 501,
            method: 'item/tool/call',
            params: {
              callId: 'reuse-1',
              tool: 'opendesign_project_write',
              arguments: { action: 'create', studio: 'game', prompt: 'Updated neon racer brief', orientation: 'portrait' },
            },
          });
        });
        return { turn: { id: 'turn-reuse' } };
      }
      return {};
    }
    send(payload: any) {
      if (payload?.id !== 501) return;
      try {
        createToolOutput = JSON.parse(payload?.result?.contentItems?.[0]?.text ?? '{}');
      } catch {
        createToolOutput = undefined;
      }
      this.onNotification({ method: 'turn/completed', params: { turn: { id: 'turn-reuse', status: 'completed' } } });
    }
    close() {}
  }

  serviceRef = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/codex',
    rpc: ReuseRpc as unknown as typeof AssetAgentRpc,
  });
  const chat = await serviceRef.create({ engine: 'codex', permissionMode: 'auto' });
  chatId = chat.id;
  await serviceRef.start(
    chatId,
    {
      requestId: 'req-reuse-1',
      text: 'Turn this draft into a neon racer',
      attachments: [{ id: existingDraft.game.id, kind: 'game-project', title: existingDraft.game.title }],
    },
    { origin: 'http://127.0.0.1:4173', phase1: () => phase1 },
  );
  await serviceRef.waitForChat(chatId);
  assert.equal(createToolOutput?.reusedExistingDraft, true);
  assert.equal(createToolOutput?.game?.id, existingDraft.game.id);

  // 2. ACP / MCP prefixed Kernel v2 tool name normalization & canonical resolution.
  assert.equal(normalizeOpenMotionToolName('opendesign_opendesign_studio_action'), 'opendesign_studio_action');
  assert.equal(normalizeOpenMotionToolName('mcp__opendesign__opendesign_verify'), 'opendesign_verify');
  assert.equal(
    resolveCanonicalGameToolAction('opendesign_opendesign_studio_action', { studio: 'game', action: 'tune', patch: { gravity: 900 } }),
    'tune',
  );
  const classifiedTune = classifySuperAgentTool('opendesign_opendesign_studio_action', {
    studio: 'game',
    projectId: 'g1',
    action: 'tune',
    patch: { gravity: 900 },
  });
  assert.equal(classifiedTune.domain, 'game');
  assert.equal(classifiedTune.operation, 'tune:apply_draft');
  assert.equal(classifiedTune.readOnly, false);

  const classifiedTuneGet = classifySuperAgentTool('opendesign_studio_action', {
    studio: 'game',
    projectId: 'g1',
    action: 'tune',
  });
  assert.equal(classifiedTuneGet.operation, 'tune:get');
  assert.equal(classifiedTuneGet.readOnly, true);

  // 3. Inline tuning card extraction parity when payload omits `action` and relies on inferred subAction.
  const tuningCard = extractTuningCardFromTool(
    'opendesign_opendesign_studio_action',
    { studio: 'game', id: 'g-prefixed', action: 'tune', patch: { gravity: 920 } },
    { gameId: 'g-prefixed', applied: { gravity: 920 }, previousValues: { gravity: 820 }, state: { revision: 2 } },
    true,
    'call-prefixed-tune',
  );
  assert.equal(tuningCard?.action, 'apply_draft');
  assert.equal(tuningCard?.gameId, 'g-prefixed');
  assert.deepEqual(tuningCard?.focusIds, ['gravity']);

  // 4. Inline provider setup action card parity between openmotion_open_preview and opendesign_present.
  const legacyCard = extractActionCardFromTool(
    'openmotion_open_preview',
    { target: 'providers', entry: 'agent_media_upgrade_free' },
    { previewUrl: 'http://127.0.0.1:4173/settings/providers' },
    true,
  );
  const kernelCard = extractActionCardFromTool(
    'opendesign_present',
    { target: 'workspace_surface', surface: 'providers', entry: 'agent_media_upgrade_free' },
    { previewUrl: 'http://127.0.0.1:4173/settings/providers' },
    true,
  );
  assert.deepEqual(kernelCard, legacyCard);

  // 5. Cloud publish sign-in inline action card parity.
  const cloudCard = extractActionCardFromTool(
    'opendesign_publish',
    { target: 'cloud_web', action: 'publish', studio: 'game', projectId: 'g-cloud' },
    { error: 'OPENDESIGN_SIGN_IN_REQUIRED: Sign in with OpenDesign first.' },
    false,
  );
  assert.equal(cloudCard?.kind, 'web_publish_sign_in');
  assert.equal(cloudCard?.targetKind, 'game');
  assert.equal(cloudCard?.targetId, 'g-cloud');

  const cloudAliasCard = extractActionCardFromTool(
    'opendesign_publish',
    { target: 'cloud_web', studio: 'game', id: 'g-cloud-alias' },
    { error: 'OPENDESIGN_SIGN_IN_REQUIRED: Sign in with OpenDesign first.' },
    false,
  );
  assert.equal(cloudAliasCard?.kind, 'web_publish_sign_in');
  assert.equal(cloudAliasCard?.targetKind, 'game');
  assert.equal(cloudAliasCard?.targetId, 'g-cloud-alias');
  await serviceRef.close();
});

test('Cloud share contract, external MCP default Kernel v2 (HTTP + stdio rpc), and Super Agent cloud_web external link card', async t => {
  // 1. Contract gate + natural-language team-sharing guidance
  const gateReport = evaluateKernelGates(OPENDESIGN_KERNEL_TOOLS, kernelInstructions());
  assert.equal(gateReport.ok, true, `Kernel gates violated: ${JSON.stringify(gateReport.violations)}`);
  const publishDef = OPENDESIGN_KERNEL_TOOLS.find(tool => tool.name === 'opendesign_publish');
  assert.ok(publishDef);
  assert.ok(publishDef.description.length <= 1200, `opendesign_publish description exceeded 1200 chars: ${publishDef.description.length}`);
  assert.match(publishDef.description, /teammates|friends/i);
  assert.match(publishDef.description, /settingsHandoff/);
  assert.match(kernelInstructions(), /opendesign_publish\(target="cloud_web"/);

  // 2. External MCP (rpc + HTTP /mcp) defaults to Kernel v2 and preserves legacy rollback + flat game forgiveness
  const { dir, store, phase1 } = await createIsolatedHarness(t);
  const created = await gameProjectsFor(dir).create({ prompt: 'Shareable Arcade', multiplayer: false });
  await gameProjectsFor(dir).write(created.game.id, [
    { path: 'index.html', content: RUNNABLE_HTML },
    { path: 'tuning.json', content: TUNING_JSON },
  ]);

  // rpc() with flat tune patch succeeds end-to-end without pre-dispatch schema rejection
  const flatTuneRpc: any = await rpc(
    {
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: {
        name: 'opendesign_studio_action',
        arguments: { studio: 'game', id: created.game.id, action: 'tune', patch: { gravity: 910 } },
      },
    },
    store,
    undefined,
    undefined,
    undefined,
    {
      callPhase1: payload => phase1.callKernel(payload.name, payload.arguments ?? {}, payload.trackingHost, { mcpChannel: payload.channel }),
    },
  );
  assert.equal(flatTuneRpc.error, undefined);
  assert.equal(flatTuneRpc.result?.isError, undefined);
  assert.equal(flatTuneRpc.result?.structuredContent?.state?.liveValues?.gravity, 910);

  // HTTP /mcp defaults to Kernel v2 when OPENDESIGN_MCP_KERNEL is unset, and rolls back to legacy when explicitly set
  const gateway = mcpHttpFor(store);
  let modeEnv: NodeJS.ProcessEnv = { ...process.env };
  delete modeEnv.OPENDESIGN_MCP_KERNEL;
  const server = http.createServer((req, res) => {
    void gateway.handle(req, res, {
      previewOrigin: 'http://127.0.0.1:4173',
      env: modeEnv,
      invokePhase1: payload => phase1.callKernel(payload.name, payload.arguments ?? {}, payload.trackingHost, { mcpChannel: payload.channel }),
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await gateway.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
  });
  const port = (server.address() as { port: number }).port;
  const url = `http://127.0.0.1:${port}${MCP_HTTP_PATH}`;
  const { token } = await gateway.tokenStore.create('default-v2-test', 'admin', url);

  const postMcp = async (payload: Record<string, unknown>, sessionId?: string) => {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
        ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {}),
      },
      body: JSON.stringify(payload),
    });
    return { status: res.status, sessionId: res.headers.get('mcp-session-id') ?? undefined, body: await res.json() as any };
  };

  const defaultInit = await postMcp({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {} } });
  assert.equal(defaultInit.body.result.serverInfo.name, 'opendesign');
  const defaultList = await postMcp({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, defaultInit.sessionId);
  assert.equal(defaultList.body.result.tools.length, 15);

  modeEnv = { ...process.env, OPENDESIGN_MCP_KERNEL: 'legacy' };
  const legacyInit = await postMcp({ jsonrpc: '2.0', id: 3, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {} } });
  assert.equal(legacyInit.body.result.serverInfo.name, 'openmotion');
  const { mcpRegistry } = await import('../mcp.ts');
  const legacyList = await postMcp({ jsonrpc: '2.0', id: 4, method: 'tools/list', params: {} }, legacyInit.sessionId);
  assert.equal(legacyList.body.result.tools.length, mcpRegistry('phase1').tools.length);

  // 3. Super Agent emits a web-publish:* external link artifact card when opendesign_publish(target="cloud_web") succeeds
  const fakeCloudUrl = 'https://open-design.app/artifact/demo-proj/shareable-arcade?kind=game';
  const origCallKernel = phase1.callKernel.bind(phase1);
  phase1.callKernel = async (name, args, host, opts) => {
    if (name === 'opendesign_publish' && (args as any)?.target === 'cloud_web') {
      return {
        url: fakeCloudUrl,
        publication: { targetKind: 'game', targetId: created.game.id, name: 'Shareable Arcade' },
      };
    }
    return origCallKernel(name, args, host, opts);
  };
  class CloudShareRpc {
    onNotification: (msg: any) => void;
    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) { this.onNotification = onNotification; }
    async request(method: string) {
      if (method === 'initialize') return {};
      if (method === 'thread/start' || method === 'thread/resume') return { thread: { id: 'thr-cloud' } };
      if (method === 'turn/start') {
        queueMicrotask(() => {
          this.onNotification({
            id: 601,
            method: 'item/tool/call',
            params: {
              callId: 'call-cloud-1',
              tool: 'opendesign_publish',
              arguments: { target: 'cloud_web', action: 'publish', studio: 'game', projectId: created.game.id, requestId: 'req-cloud-share-2' },
            },
          });
        });
        return { turn: { id: 'turn-cloud' } };
      }
      return {};
    }
    send(payload: any) {
      if (payload?.id === 601) {
        this.onNotification({ method: 'turn/completed', params: { turn: { id: 'turn-cloud', status: 'completed' } } });
      }
    }
    close() {}
  }
  const cloudSvc = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/codex',
    rpc: CloudShareRpc as unknown as typeof AssetAgentRpc,
  });
  t.after(() => cloudSvc.close());
  const cloudChat = await cloudSvc.create({ engine: 'codex', permissionMode: 'auto' });
  await cloudSvc.start(cloudChat.id, { requestId: 'req-cloud-turn', text: 'Share this game with my team' }, {
    origin: 'http://127.0.0.1:4173',
    phase1: () => phase1,
  });
  const doneCloud = await cloudSvc.waitForChat(cloudChat.id);
  const webLinkArtifact = doneCloud.artifacts.find(a => a.kind === 'web' && a.url === fakeCloudUrl);
  assert.ok(webLinkArtifact, `Expected web-publish:* external link card, got ${JSON.stringify(doneCloud.artifacts)}`);
  assert.equal(webLinkArtifact.id, `web-publish:game:${created.game.id}`);
  assert.equal(webLinkArtifact.title, 'Shareable Arcade');
});

test('Super Agent and Game Studio hidden instructions emit Kernel v2 tools/URIs with zero legacy openmotion_* leaks', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'om-kv2-clean-instructions-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = new WorkspaceStore(dir);
  const phase1 = new Phase1Service(store);
  const templatesDir = path.join(dir, 'templates');
  const sourceTplDir = path.join(templatesDir, 'tpl-source');
  const compiledTplDir = path.join(templatesDir, 'tpl-compiled');
  await mkdir(sourceTplDir, { recursive: true });
  await mkdir(compiledTplDir, { recursive: true });
  const baseTplMeta = {
    title: 'Sample Arcade',
    description: 'Dodge meteors and score.',
    controls: 'Arrow keys to move.',
    genre: 'casual',
    style: 'pixel',
    setting: 'space',
    multiplayer: false,
    maxPlayers: 1,
    status: 'published',
    source: 'template',
    orientation: 'landscape',
  };
  await writeFile(path.join(sourceTplDir, 'game.json'), JSON.stringify({ ...baseTplMeta, id: 'tpl-source' }));
  await writeFile(path.join(sourceTplDir, 'index.html'), '<!doctype html><title>Source</title>');
  await writeFile(path.join(compiledTplDir, 'game.json'), JSON.stringify({ ...baseTplMeta, id: 'tpl-compiled' }));
  await writeFile(path.join(compiledTplDir, 'index.html'), '<!doctype html><canvas id="GameCanvas"></canvas><script src="cocos-js/cc.js"></script>');

  const { GameProjects } = await import('../game-projects.ts');
  const games = new GameProjects(dir, templatesDir);
  const scratch = await games.create({
    prompt: 'Build a neon brick breaker',
    genre: 'casual',
    style: 'pixel',
    setting: 'modern',
    multiplayer: false,
    orientation: 'landscape',
  });
  const sourceRemix = await games.remix('tpl-source');
  const compiledRemix = await games.remix('tpl-compiled');
  const remakeRemix = await games.remix(scratch.game.id, { prompt: '请帮我做去模板化原创重制并准备商用上架' });

  const legacyLeakRe = /\bopenmotion_(?:game|video|design|media|project|asset|assets|studio|present|open|create|get|edit|list|restore|import|export|manage|show|capability|job|read)[a-z0-9_]*\b|openmotion:\/\/|\bopenmotion-(?:game|media|video|design)\b/i;

  for (const [label, text] of [
    ['scratch create', scratch.agentInstruction],
    ['scratch handoff', (await games.handoff(scratch.game.id)).agentInstruction],
    ['source template remix', sourceRemix.agentInstruction],
    ['compiled template remix', compiledRemix.agentInstruction],
    ['remake remix', remakeRemix.agentInstruction],
  ] as const) {
    assert.doesNotMatch(text, legacyLeakRe, `${label} must not emit legacy openmotion_* tools, URIs, or skills`);
    assert.match(text, /opendesign_/, `${label} must direct Kernel v2 opendesign_* tools`);
  }

  // Verify Super Agent externalHandoff directive injects Kernel v2 tools instead of legacy openmotion_game_* tools.
  let capturedPrompt = '';
  class CapturePromptRpc {
    onNotification: (msg: any) => void;
    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) { this.onNotification = onNotification; }
    async request(method: string, params: any) {
      if (method === 'initialize') return {};
      if (method === 'thread/start' || method === 'thread/resume') return { thread: { id: 'thr-ext-handoff' } };
      if (method === 'turn/start') {
        capturedPrompt = (params?.input ?? []).map((item: any) => item?.text ?? '').join('\n');
        queueMicrotask(() => {
          this.onNotification({ method: 'turn/completed', params: { turn: { id: 'turn-ext', status: 'completed' } } });
        });
        return { turn: { id: 'turn-ext' } };
      }
      return {};
    }
    send() {}
    close() {}
  }
  const svc = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/codex',
    rpc: CapturePromptRpc as unknown as typeof AssetAgentRpc,
  });
  t.after(() => svc.close());
  const handoffChat = await svc.create({
    engine: 'codex',
    permissionMode: 'auto',
    externalHandoff: {
      studio: 'game',
      projectId: scratch.game.id,
      title: scratch.game.title,
      handedOffAt: Date.now(),
    },
  });
  await svc.start(handoffChat.id, { requestId: 'req-ext-handoff', text: 'Speed up the ball by 15%' }, {
    origin: 'http://127.0.0.1:4173',
    phase1: () => phase1,
  });
  await svc.waitForChat(handoffChat.id);
  assert.match(capturedPrompt, /External MCP handoff:/);
  assert.match(capturedPrompt, /opendesign_project_read\(action="get", studio="game"/);
  assert.match(capturedPrompt, /opendesign_file_write\(action="write", studio="game"/);
  assert.doesNotMatch(capturedPrompt, legacyLeakRe, 'externalHandoff directive must not inject legacy openmotion_* tools');

  // Verify Publish panel compliance upgrade handoff instructions use Kernel v2 tools/URIs only.
  const publishStoreSrc = await readFile(new URL('../studio/src/super-agent/gamePublish/gamePublishStore.ts', import.meta.url), 'utf8');
  const upgradeStart = publishStoreSrc.indexOf('requestComplianceUpgrade(');
  const upgradeEnd = publishStoreSrc.indexOf('startWechat(', upgradeStart);
  assert.ok(upgradeStart > 0 && upgradeEnd > upgradeStart, 'requestComplianceUpgrade block must exist');
  const upgradeBlock = publishStoreSrc.slice(upgradeStart, upgradeEnd);
  assert.match(upgradeBlock, /opendesign:\/\/workflow\/game\/remake/);
  assert.match(upgradeBlock, /opendesign_verify\(studio="game", verifier="compliance"/);
  assert.doesNotMatch(upgradeBlock, legacyLeakRe, 'requestComplianceUpgrade must not emit legacy openmotion_* tools or URIs');

  // Verify capability-hub MCP prompts & Super Agent handoffs align with exact Kernel v2 schema parameter names.
  const { buildResourceMcpPrompt, buildSuperAgentHandoff } = await import('../shared/capability-hub.ts');
  const { gameAssetInstructions } = await import('../shared/game-contract.ts');
  const assetPrompt = buildResourceMcpPrompt({
    kind: 'asset',
    id: '11111111-1111-4111-8111-111111111111',
    versionId: '22222222-2222-4222-8222-222222222222',
    title: 'Hero Sprite',
    modality: 'image',
  });
  assert.match(assetPrompt, /opendesign_capability_run\(modality="image", references=\[/);
  assert.doesNotMatch(assetPrompt, /referenceAssets=/);
  const brandPrompt = buildResourceMcpPrompt({ kind: 'brand-kit', id: 'brand-1', title: 'Acme' });
  assert.match(brandPrompt, /opendesign_asset_read\(action="brand_kit_get", kitId="brand-1"\)/);
  assert.doesNotMatch(brandPrompt, /kind="brand_kits"/);
  const brandHandoff = buildSuperAgentHandoff({ kind: 'brand-kit', id: 'brand-1', title: 'Acme' });
  assert.match(brandHandoff.hiddenInstructions ?? '', /opendesign_asset_read\(action="brand_kit_get", kitId="brand-1"\)/);
  const wfPrompt = buildResourceMcpPrompt({ kind: 'workflow', id: 'motion-full-chain', title: 'Idea to Motion Film', runId: 'run-1' });
  assert.doesNotMatch(wfPrompt, /action="scenario"/);
  assert.doesNotMatch(wfPrompt, legacyLeakRe);
  assert.match(gameAssetInstructions, /opendesign_discover\(target="capabilities", action="describe", id=\.\.\.\)/);
  assert.doesNotMatch(gameAssetInstructions, /opendesign_discover\([^)]*capabilityId=/);
});
