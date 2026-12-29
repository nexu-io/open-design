import assert from 'node:assert/strict';
import test from 'node:test';
import type { AttachmentRef, ModelSelection } from '@powerformer-internal/pilot-sdk';
import {
  ENTRY_MODES,
  isEntryMode,
  isMountableProjectId,
  PROJECT_CATEGORIES,
  projectMountPath,
} from '../shared/agent-projects.ts';
import {
  composerTurnOptions,
  renderTurnContext,
  resolveTurnClarificationGuard,
  TURN_CONTEXT_MAX_BYTES,
  TURN_CONTEXT_MAX_OPTIONS,
  withTurnContextWorkspaceDefaults,
  type TurnContextProject,
  type WorkspaceDefaultModelEntry,
} from '../shared/agent-turn-context.ts';
import { GAMEPLAY_SCREENSHOTS_MAX, normalizeGameplayScreenshots, parseGameplayScreenshotPath } from '../shared/game-contract.ts';
import type { PilotMediaPolicy, SuperAgentChat, SuperAgentContextTag } from '../shared/super-agent.ts';
import { formatTurnContext } from '../gateway/cloud/pilot/input.ts';
import {
  runPilotTurn,
  type PilotInputClient,
  type PilotInputState,
  type PilotSessions,
  type PilotTurn,
  type PilotTurnDeps,
} from '../gateway/cloud/pilot/run.ts';
import { pilotTurnIdentity } from '../gateway/cloud/pilot/turn-identity.ts';
import {
  filterWorkspaceDefaultModels,
  setProcessWorkspaceDefaultMediaModelsResolver,
} from '../gateway/cloud/pilot/workspace-defaults.ts';

const bytes = (text: string) => Buffer.byteLength(text, 'utf8');

const game = (id: string, extra: Partial<TurnContextProject> = {}): TurnContextProject => ({
  studio: 'game', category: 'game', id, title: `Game ${id}`,
  mount: { path: projectMountPath(id, 'ro'), writable: false, ownership: 'owned' }, ...extra,
});

test('mount paths name the project by its own ID and separate writable projects from references', () => {
  assert.equal(projectMountPath('game_8f2a', 'rw'), '/workspace/projects/game_8f2a/');
  assert.equal(projectMountPath('3c1b-uuid', 'ro'), '/workspace/refs/3c1b-uuid/');
  assert.equal(isMountableProjectId('../etc'), false);
  assert.equal(isMountableProjectId('x'.repeat(129)), false);
  assert.throws(() => projectMountPath('a/b', 'rw'));
});

test('a turn without projects renders only the entry mode', () => {
  assert.equal(renderTurnContext({ entryMode: 'super-agent' }),
    '<opendesign_turn_context><entry_mode>super-agent</entry_mode></opendesign_turn_context>');
});

test('selecting a studio does not also select the engine named on its display chip', () => {
  const chip = { kind: 'mode', label: 'AI video', source: 'explicit' } as const;
  assert.deepEqual(composerTurnOptions({ mode: 'motion', contextTags: [chip] }), [{ ...chip, label: 'motion' }]);
  assert.deepEqual(composerTurnOptions({ contextTags: [chip] }), [{ ...chip, source: 'default' }]);
});

test('the options sent with the turn follow the entry mode, escaped, trimmed and capped', () => {
  const option = (label: string) => ({ kind: 'param', label, source: 'explicit' } as const);
  assert.equal(renderTurnContext({ entryMode: 'game', options: [option('Platformer'), option(' Pixel <art> '), option('')] }),
    '<opendesign_turn_context><entry_mode>game</entry_mode><requested_options><option>Platformer</option>'
    + '<option>Pixel &lt;art&gt;</option></requested_options></opendesign_turn_context>');
  const many = renderTurnContext({ entryMode: 'game', options: Array.from({ length: 100 }, (_, index) => option(`o${index}`)) });
  assert.equal(many.match(/<option>/g)?.length, TURN_CONTEXT_MAX_OPTIONS);
  const withProject = renderTurnContext({ entryMode: 'game', options: [option('9:16')], active: game('game_1') });
  assert.match(withProject, /^<opendesign_turn_context>\n  <entry_mode>game<\/entry_mode>\n  <requested_options><option>9:16<\/option><\/requested_options>\n  <active_project /);
});

test('long fallback options leave room for explicit selections and the rest of the turn context', () => {
  const options = [
    ...Array.from({ length: 20 }, () => ({ kind: 'param' as const, label: '&'.repeat(600) })),
    { kind: 'param' as const, label: 'https://example.test/' + 'page/'.repeat(100), source: 'explicit' as const, optionKey: 'webReferenceUrl' },
  ];
  for (const active of [undefined, game('g', { description: 'long description '.repeat(400) })]) {
    const block = renderTurnContext({ entryMode: 'website', options, active });
    assert.ok(bytes(block) <= TURN_CONTEXT_MAX_BYTES);
    assert.ok(block.includes(options.at(-1)!.label));
  }
});

test('the active project and references render in the agreed shape', () => {
  const block = renderTurnContext({
    entryMode: 'super-agent',
    active: { studio: 'design', category: 'slides', id: 'design_3c1b', title: 'Neon Drift deck',
      mount: { path: '/workspace/projects/design_3c1b/', writable: true }, status: 'draft' },
    references: [game('game_8f2a', { controls: 'Arrows to drift', screenshots: ['assets/cover.png', 'assets/playtest-shot-1.png'],
      description: 'Neon racing.', selfTest: 'verified' })],
  });
  assert.equal(block, [
    '<opendesign_turn_context>',
    '  <entry_mode>super-agent</entry_mode>',
    '  <active_project studio="design" category="slides" id="design_3c1b">',
    '    <title>Neon Drift deck</title>',
    '    <mount writable="true">/workspace/projects/design_3c1b/</mount>',
    '    <status>draft</status>',
    '  </active_project>',
    '  <referenced_projects>',
    '    <project studio="game" category="game" id="game_8f2a">',
    '      <title>Game game_8f2a</title>',
    '      <mount writable="false" access="owned">/workspace/refs/game_8f2a/</mount>',
    '      <self_test>verified</self_test>',
    '      <controls>Arrows to drift</controls>',
    '      <screenshots>/workspace/refs/game_8f2a/assets/cover.png, /workspace/refs/game_8f2a/assets/playtest-shot-1.png</screenshots>',
    '      <description>Neon racing.</description>',
    '    </project>',
    '  </referenced_projects>',
    '</opendesign_turn_context>',
  ].join('\n'));
});

test('text is escaped and unmounted projects list no mount or screenshots', () => {
  const block = renderTurnContext({ entryMode: 'motion',
    active: { studio: 'motion', category: 'motion', id: 'm1', title: 'A & B <"x">', screenshots: ['assets/a.png'] } });
  assert.match(block, /<title>A &amp; B &lt;&quot;x&quot;&gt;<\/title>/);
  assert.doesNotMatch(block, /<mount|<screenshots/);
});

test('references keep the first five by relevance, listed by ID', () => {
  const block = renderTurnContext({ entryMode: 'game', references: ['f', 'a', 'e', 'b', 'd', 'c'].map(id => game(id)) });
  assert.deepEqual([...block.matchAll(/ id="(\w)"/g)].map(match => match[1]), ['a', 'b', 'd', 'e', 'f']);
});

test('over budget, descriptions are cut first and controls next; everything else stays', () => {
  const references = ['a', 'b', 'c', 'd', 'e'].map(id => game(id, {
    title: '标'.repeat(60), controls: 'c'.repeat(400), description: '长'.repeat(2000), screenshots: ['assets/1.png', 'assets/2.png', 'assets/3.png', 'assets/4.png'],
  }));
  const block = renderTurnContext({ entryMode: 'super-agent', references });
  assert.ok(bytes(block) <= TURN_CONTEXT_MAX_BYTES, `${bytes(block)} bytes`);
  assert.equal(block.match(/<mount /g)?.length, 5);
  assert.equal(block.match(/assets\/\d\.png/g)?.length, 15);
  assert.match(block, /<title>(标){40}<\/title>/);
  assert.ok((block.match(/<controls>(c+)<\/controls>/)?.[1].length ?? 160) <= 160);
  assert.ok(!block.includes('<description>' + '长'.repeat(2000)));
});

test('descriptions are dropped before any controls are removed', () => {
  const references = ['a', 'b', 'c', 'd', 'e'].map(id => game(id, { controls: 'c'.repeat(150), description: 'd'.repeat(1500) }));
  const block = renderTurnContext({ entryMode: 'super-agent', references });
  assert.ok(bytes(block) <= TURN_CONTEXT_MAX_BYTES);
  assert.equal(block.match(/<controls>/g)?.length, 5);
});

test('gameplay screenshot paths require safe project-relative assets/ images, deduplicate, cap to 3, and accept legacy screenshotPath', () => {
  assert.equal(GAMEPLAY_SCREENSHOTS_MAX, 3);
  assert.equal(parseGameplayScreenshotPath('assets/playtest-shot-1.png'), 'assets/playtest-shot-1.png');
  assert.equal(parseGameplayScreenshotPath('./assets/sub/shot.webp'), 'assets/sub/shot.webp');
  assert.equal(parseGameplayScreenshotPath('../assets/shot.png'), null);
  assert.equal(parseGameplayScreenshotPath('/assets/shot.png'), null);
  assert.equal(parseGameplayScreenshotPath('https://example.com/assets/shot.png'), null);
  assert.equal(parseGameplayScreenshotPath('assets/playtests/internal.png'), null);
  assert.equal(parseGameplayScreenshotPath('assets/.hidden/shot.png'), null);
  assert.equal(parseGameplayScreenshotPath('index.html'), null);
  assert.equal(parseGameplayScreenshotPath('assets/notes.txt'), null);

  assert.deepEqual(
    normalizeGameplayScreenshots(
      ['./assets/shot-1.png', 'assets/shot-1.png', 'assets/shot-2.jpg', 'assets/shot-3.webp', 'assets/shot-4.png'],
      'assets/legacy.png',
    ),
    ['assets/shot-1.png', 'assets/shot-2.jpg', 'assets/shot-3.webp'],
  );
  assert.deepEqual(normalizeGameplayScreenshots(undefined, 'assets/legacy-only.png', { strict: true }), ['assets/legacy-only.png']);
  assert.throws(() => normalizeGameplayScreenshots(['../escape.png'], undefined, { strict: true }), /assets\//);
});

test('read-only public snapshot references render access="public_snapshot"', () => {
  const block = renderTurnContext({
    entryMode: 'design',
    active: { studio: 'design', category: 'poster', id: 'poster_1', title: 'Launch Poster',
      mount: { path: '/workspace/projects/poster_1/', writable: true } },
    references: [game('tpl_drift', {
      mount: { path: projectMountPath('tpl_drift', 'ro'), writable: false, ownership: 'public_snapshot' },
      screenshots: ['assets/cover.png'],
    })],
  });
  assert.match(block, /<active_project studio="design" category="poster" id="poster_1">/);
  assert.match(block, /<mount writable="false" access="public_snapshot">\/workspace\/refs\/tpl_drift\/<\/mount>/);
});

test('fine-grained entry modes and document project category render cleanly into turn context (OPEND-6587)', () => {
  const fineGrainedModes = [
    'slides',
    'document',
    'poster',
    'website',
    'visualization',
    'coding',
    'research',
    'image',
    'audio',
    'brand',
  ] as const;

  for (const mode of fineGrainedModes) {
    assert.ok(ENTRY_MODES.includes(mode), `ENTRY_MODES must include ${mode}`);
    assert.equal(isEntryMode(mode), true);
    assert.equal(
      renderTurnContext({ entryMode: mode }),
      `<opendesign_turn_context><entry_mode>${mode}</entry_mode></opendesign_turn_context>`,
    );
  }
  assert.equal(isEntryMode('unknown-mode'), false);
  assert.ok(PROJECT_CATEGORIES.includes('document'));

  const docBlock = renderTurnContext({
    entryMode: 'document',
    options: [{ kind: 'param', label: 'Document', source: 'explicit' }],
    active: {
      studio: 'design',
      category: 'document',
      id: 'doc_q3',
      title: 'Q3 Review',
      mount: { path: '/workspace/projects/doc_q3/', writable: true },
    },
  });
  assert.match(docBlock, /<entry_mode>document<\/entry_mode>/);
  assert.match(docBlock, /<requested_options><option>Document<\/option><\/requested_options>/);
  assert.match(docBlock, /<active_project studio="design" category="document" id="doc_q3">/);
});

test('optional <clarification> guard renders only when set and survives over-budget trimming', () => {
  assert.equal(renderTurnContext({ entryMode: 'game' }), '<opendesign_turn_context><entry_mode>game</entry_mode></opendesign_turn_context>');
  assert.equal(
    renderTurnContext({ entryMode: 'super-agent', clarification: 'no_card' }),
    '<opendesign_turn_context><entry_mode>super-agent</entry_mode><clarification>no_card</clarification></opendesign_turn_context>',
  );
  const overBudget = renderTurnContext({
    entryMode: 'game',
    clarification: 'forbid',
    references: ['a', 'b', 'c', 'd', 'e'].map(id => game(id, { controls: 'c'.repeat(200), description: 'd'.repeat(2000) })),
  });
  assert.ok(bytes(overBudget) <= TURN_CONTEXT_MAX_BYTES);
  assert.match(overBudget, /<entry_mode>game<\/entry_mode>\n  <clarification>forbid<\/clarification>/);
});

test('resolveTurnClarificationGuard locks eval, failFast, direct track, coding, publish, project, attachment, compaction, and follow-up turns to forbid', () => {
  assert.equal(resolveTurnClarificationGuard({ supportsChoiceCard: true }), undefined);
  assert.equal(resolveTurnClarificationGuard({ supportsChoiceCard: false }), 'no_card');
  assert.equal(resolveTurnClarificationGuard({}), 'no_card');
  for (const guard of [
    { isEval: true },
    { failFastOnApproval: true },
    { isDirectTrack: true },
    { isCoding: true },
    { isPublishTurn: true },
    { hasActiveOrReferencedProjects: true },
    { hasAttachments: true },
    { isFollowUpTurn: true },
    { hasCompactedHistory: true },
  ]) {
    assert.equal(resolveTurnClarificationGuard({ ...guard, supportsChoiceCard: true }), 'forbid');
    assert.equal(resolveTurnClarificationGuard({ ...guard, supportsChoiceCard: false }), 'forbid');
  }
});

test('writable <outputs> explicitly separates the outputs folder from game and design projects (OPEND-6890)', () => {
  const xml = renderTurnContext({
    entryMode: 'super-agent',
    outputs: { path: '/workspace/projects/_outputs/', access: 'rw' },
  });
  assert.match(xml, /<outputs path="\/workspace\/projects\/_outputs\/">/);
  assert.match(xml, /NOT a game or design project/);
  assert.match(xml, /cannot be passed as projectId/);
  assert.match(xml, /opendesign_project_write\(action="create"\)/);
});

test('composerTurnOptions strips unselected default media models and model-specific params while keeping explicit selections (OPEND-8683)', () => {
  const autoTags = [
    { kind: 'mode', optionKey: 'mode', label: 'Video', source: 'explicit' },
    { kind: 'param', optionKey: 'videoModelId', label: 'Seedance 2.6', source: 'default' },
    { kind: 'param', optionKey: 'videoParams.resolution', label: '1080p', source: 'default' },
    { kind: 'param', optionKey: 'videoParams.aspect_ratio', label: '9:16', source: 'explicit' },
    { kind: 'param', optionKey: 'imageModelId', label: 'Auto', source: 'explicit' },
    { kind: 'param', optionKey: 'imageParams.quality', label: 'high', source: 'default' },
    { kind: 'param', optionKey: 'motionDuration', label: '15s', source: 'default' },
  ] as const;

  const filtered = composerTurnOptions({ mode: 'motion', contextTags: autoTags });
  assert.deepEqual(
    filtered.map(tag => [tag.optionKey, tag.source, tag.label]),
    [
      ['mode', 'explicit', 'motion'],
      ['videoParams.aspect_ratio', 'explicit', '9:16'],
      ['imageModelId', 'explicit', 'Auto'],
      ['motionDuration', 'default', '15s'],
    ],
  );

  const xml = renderTurnContext({ entryMode: 'motion', options: filtered });
  assert.doesNotMatch(xml, /Seedance 2\.6/);
  assert.doesNotMatch(xml, /1080p/);
  assert.doesNotMatch(xml, /imageParams\.quality/);
  assert.match(xml, /<option key="videoParams\.aspect_ratio">9:16<\/option>/);
  assert.match(xml, /<default_options><option key="motionDuration">15s<\/option><\/default_options>/);
});

test('renderTurnContext renders <workspace_default_models> safely, escapes labels, filters invalid IDs, and survives over-budget trimming', () => {
  const xml = renderTurnContext({
    entryMode: 'super-agent',
    workspaceDefaults: [
      { modality: 'image', modelId: 'gpt-image-2.6-sunburst', label: 'GPT Image <2.6> & Sunburst' },
      { modality: 'video', modelId: 'bad model id with spaces', label: 'Ignored' },
      { modality: 'audio', modelId: 'elevenlabs-v3' },
    ],
  });
  assert.match(xml, /<workspace_default_models>/);
  assert.match(
    xml,
    /<model modality="image" id="gpt-image-2\.6-sunburst">GPT Image &lt;2\.6&gt; &amp; Sunburst<\/model>/,
  );
  assert.match(xml, /<model modality="audio" id="elevenlabs-v3" \/>/);
  assert.doesNotMatch(xml, /bad model id/);

  // Empty or all-invalid workspaceDefaults produces no <workspace_default_models> block
  assert.equal(
    renderTurnContext({
      entryMode: 'super-agent',
      workspaceDefaults: [{ modality: 'image', modelId: 'invalid id!' }],
    }),
    '<opendesign_turn_context><entry_mode>super-agent</entry_mode></opendesign_turn_context>',
  );

  // Survives over-budget reference trimming
  const overBudget = renderTurnContext({
    entryMode: 'super-agent',
    workspaceDefaults: [{ modality: 'image', modelId: 'gpt-image-2.6-sunburst', label: 'GPT Image 2.6 Sunburst' }],
    references: ['a', 'b', 'c', 'd', 'e'].map(id => game(id, { controls: 'c'.repeat(200), description: 'd'.repeat(2000) })),
  });
  assert.ok(bytes(overBudget) <= TURN_CONTEXT_MAX_BYTES);
  assert.match(overBudget, /<model modality="image" id="gpt-image-2\.6-sunburst">GPT Image 2\.6 Sunburst<\/model>/);
});

class RecordingPilotClient implements PilotInputClient {
  readonly sends: Array<{ sessionId: string; requestId: string; text: string }> = [];
  failFirstNotFound = false;

  createSession(): never { throw new Error('unused'); }
  getSession(): never { throw new Error('unused'); }
  events(): never { throw new Error('unused'); }
  async readHistory() { return { items: [], next: null }; }
  cancel(_sessionId: string, requestId = 'cancel') {
    return { requestId, execute: async () => ({ commandId: `cmd-${requestId}` }) };
  }
  sendInput(
    sessionId: string,
    text: string,
    requestId = 'req',
    _options?: {
      model?: ModelSelection;
      attachments?: readonly AttachmentRef[];
      mcpToken?: string;
      mcpRefreshToken?: string;
      mcpTokenExpiresIn?: number;
      mediaPolicy?: PilotMediaPolicy;
    },
  ) {
    return {
      requestId,
      execute: async () => {
        this.sends.push({ sessionId, requestId, text });
        if (this.failFirstNotFound && this.sends.length === 1) {
          throw Object.assign(new Error('not_found'), { code: 'not_found', uncertain: false });
        }
        return { commandId: `cmd-${requestId}` };
      },
    };
  }
  async getInput(_sessionId: string, requestId: string): Promise<PilotInputState> {
    return { requestId, state: 'processing', finalCursor: null, reason: null };
  }
  async waitForInput(_sessionId: string, requestId: string): Promise<PilotInputState> {
    return { requestId, state: 'completed', finalCursor: 'c-1', reason: null };
  }
}

const WS_DEFAULTS: readonly WorkspaceDefaultModelEntry[] = [
  { modality: 'image', modelId: 'gpt-image-2.6-sunburst', label: 'GPT Image 2.6 Sunburst' },
  { modality: 'video', modelId: 'magi-2', label: 'Magi-2' },
  { modality: 'audio', modelId: 'elevenlabs-v3', label: 'ElevenLabs V3' },
];

function makePilotChat(
  mode: 'super-agent' | 'image' | 'design' | 'audio' | 'motion' = 'super-agent',
  contextTags?: readonly SuperAgentContextTag[],
): SuperAgentChat {
  return {
    id: 'chat-ws-defaults',
    title: 'Dog stickers',
    engine: 'pilot',
    permissionMode: 'default',
    createdAt: 0,
    updatedAt: 0,
    state: 'running',
    messages: [
      {
        id: 'm-1',
        role: 'user',
        text: 'Make 9 dog stickers',
        createdAt: 0,
        mode,
        ...(contextTags ? { contextTags: [...contextTags] } : {}),
      },
    ],
    artifacts: [],
    approvals: [],
  } as SuperAgentChat;
}

function makePilotTurnDeps(
  pilot: RecordingPilotClient,
  resolveDefaults?: PilotTurnDeps['resolveWorkspaceDefaultMediaModels'],
): PilotTurnDeps {
  let sessionCount = 1;
  const sessions: PilotSessions = {
    async ensureSession() { return { sessionId: 's-1', fresh: false, projects: [] }; },
    async rebuildSession() {
      sessionCount += 1;
      return { sessionId: `s-${sessionCount}`, fresh: true, projects: [] };
    },
    async sessionSummary() { return 'Earlier summary.'; },
    createPilotClient: () => pilot,
    async mountAttachments() {},
    async remountProject() {},
  };
  return {
    sessions,
    readGame: async () => { throw new Error('unused'); },
    persist: async () => {},
    signal: new AbortController().signal,
    sendDeadlineMs: 100,
    resolveWorkspaceDefaultMediaModels: resolveDefaults,
  };
}

test('filterWorkspaceDefaultModels suppresses only explicitly overridden modalities (including Auto and modelId), never default tags', () => {
  assert.deepEqual(
    filterWorkspaceDefaultModels(WS_DEFAULTS, [
      { kind: 'param', optionKey: 'imageModelId', label: 'Seedream 5.0', source: 'default' },
    ]),
    WS_DEFAULTS,
  );
  assert.deepEqual(
    filterWorkspaceDefaultModels(WS_DEFAULTS, [
      { kind: 'param', optionKey: 'imageModelId', label: 'Auto', source: 'explicit' },
    ]).map(d => d.modality),
    ['video', 'audio'],
  );
  assert.deepEqual(
    filterWorkspaceDefaultModels(WS_DEFAULTS, [
      { kind: 'param', optionKey: 'videoModelId', label: 'Wan 2.7', source: 'explicit' },
    ]).map(d => d.modality),
    ['image', 'audio'],
  );
  assert.deepEqual(
    filterWorkspaceDefaultModels(WS_DEFAULTS, [
      { kind: 'param', optionKey: 'modelId', label: 'Custom', source: 'explicit' },
    ]),
    [],
  );
});

test('runPilotTurn injects entitled <workspace_default_models>, respects explicit overrides/forbid, memoizes rebuilds, and fails open', async () => {
  for (const mode of ['super-agent', 'image', 'design', 'audio', 'motion'] as const) {
    const pilot = new RecordingPilotClient();
    const turn: PilotTurn = {
      chat: makePilotChat(mode, [{ kind: 'param', optionKey: 'imageModelId', label: 'Seedream 5.0 Pro', source: 'default' }]),
      turnUserMessageId: 'm-1',
    };
    const result = await runPilotTurn(
      turn,
      { requestId: `req-${mode}`, text: 'Make 9 dog stickers', mediaPolicy: { version: 1, mode: 'auto' } },
      makePilotTurnDeps(pilot, async () => WS_DEFAULTS),
    );
    assert.equal(result.state, 'idle');
    assert.match(pilot.sends[0].text, /<model modality="image" id="gpt-image-2\.6-sunburst">GPT Image 2\.6 Sunburst<\/model>/);
    assert.doesNotMatch(pilot.sends[0].text, /Seedream 5\.0 Pro/, `mode=${mode} must preserve OPEND-8683`);
  }

  // Explicit Auto suppresses only image default
  const overridePilot = new RecordingPilotClient();
  await runPilotTurn(
    {
      chat: makePilotChat('image', [{ kind: 'param', optionKey: 'imageModelId', label: 'Auto', source: 'explicit' }]),
      turnUserMessageId: 'm-1',
    },
    { requestId: 'req-override', text: 'Generate sticker', mediaPolicy: { version: 1, mode: 'auto' } },
    makePilotTurnDeps(overridePilot, async () => WS_DEFAULTS),
  );
  assert.doesNotMatch(overridePilot.sends[0].text, /modality="image"/);
  assert.match(overridePilot.sends[0].text, /<model modality="video" id="magi-2">Magi-2<\/model>/);

  // Forbid skips workspace default lookup
  const forbidPilot = new RecordingPilotClient();
  let forbidCalls = 0;
  await runPilotTurn(
    { chat: makePilotChat('super-agent') },
    { requestId: 'req-forbid', text: 'Pure code canvas', mediaPolicy: { version: 1, mode: 'forbid' } },
    makePilotTurnDeps(forbidPilot, async () => { forbidCalls += 1; return WS_DEFAULTS; }),
  );
  assert.equal(forbidCalls, 0);
  assert.doesNotMatch(forbidPilot.sends[0].text, /<workspace_default_models>/);

  // Rebuild memoizes once per turn; resolver errors fail open
  const rebuildPilot = new RecordingPilotClient();
  rebuildPilot.failFirstNotFound = true;
  let rebuildCalls = 0;
  const rebuildRes = await runPilotTurn(
    { chat: makePilotChat('super-agent') },
    { requestId: 'req-rebuild', text: 'Generate stickers', mediaPolicy: { version: 1, mode: 'auto' } },
    makePilotTurnDeps(rebuildPilot, async () => { rebuildCalls += 1; return [WS_DEFAULTS[0]]; }),
  );
  assert.equal(rebuildRes.state, 'idle');
  assert.equal(rebuildPilot.sends.length, 2);
  assert.equal(rebuildCalls, 1);

  const failingPilot = new RecordingPilotClient();
  const failRes = await runPilotTurn(
    { chat: makePilotChat('super-agent') },
    { requestId: 'req-fail', text: 'Generate stickers', mediaPolicy: { version: 1, mode: 'auto' } },
    makePilotTurnDeps(failingPilot, async () => { throw new Error('upstream timeout'); }),
  );
  assert.equal(failRes.state, 'idle');
  assert.doesNotMatch(failingPilot.sends[0].text, /<workspace_default_models>/);
});

test('withTurnContextWorkspaceDefaults drops advisory defaults before squeezing explicit options and pilotTurnIdentity isolates by local owner', async () => {
  const normal = withTurnContextWorkspaceDefaults(WS_DEFAULTS, () =>
    formatTurnContext(
      'super-agent', undefined, [],
      [{ kind: 'param', optionKey: 'style', label: 'Anime', source: 'explicit' }],
      'forbid', { path: '/workspace/projects/_outputs/', access: 'rw' },
    ),
  );
  assert.ok(bytes(normal) <= TURN_CONTEXT_MAX_BYTES);
  assert.match(normal, /<model modality="image" id="gpt-image-2\.6-sunburst">GPT Image 2\.6 Sunburst<\/model>/);

  const manyOptions: SuperAgentContextTag[] = Array.from({ length: 50 }, (_, i) => ({
    kind: 'param', optionKey: `opt_${i}`, label: `value-${'x'.repeat(65)}-${i}`, source: 'explicit',
  }));
  const tight = withTurnContextWorkspaceDefaults(WS_DEFAULTS, () =>
    formatTurnContext('super-agent', undefined, [], manyOptions, 'forbid', { path: '/workspace/projects/_outputs/', access: 'rw' }),
  );
  assert.ok(bytes(tight) <= TURN_CONTEXT_MAX_BYTES, `got ${bytes(tight)} bytes`);
  assert.doesNotMatch(tight, /<workspace_default_models>/);
  assert.match(tight, /opt_49/);

  const wsA = '00000000-0000-4000-8000-00000000000a';
  const u1 = '00000000-0000-4000-8000-000000000001';
  const seenOwners: Array<{ workspaceId: string; userId: string }> = [];
  setProcessWorkspaceDefaultMediaModelsResolver(async owner => { seenOwners.push(owner); return [WS_DEFAULTS[0]]; });
  try {
    const id = pilotTurnIdentity(`/data/ws/${wsA}/u/${u1}`, '/data', { workspace: 'ext-ws', actor: 'ext-actor' } as never);
    assert.deepEqual(await id.resolveWorkspaceDefaultMediaModels?.(), [WS_DEFAULTS[0]]);
    assert.deepEqual(seenOwners, [{ workspaceId: wsA, userId: u1 }]);
  } finally {
    setProcessWorkspaceDefaultMediaModelsResolver(undefined);
  }
  assert.equal(pilotTurnIdentity(`/data/ws/${wsA}/u/${u1}`, '/data').resolveWorkspaceDefaultMediaModels, undefined);
});
