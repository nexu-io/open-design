import { TurnTiming } from '../gateway/super-agent-timing.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  artifactToSuperAgentIntent,
  classifySuperAgentTool,
  designScenarioToSuperAgentIntent,
  detectIntentFromPrompt,
  inferSuperAgentIntent,
  modeToSuperAgentIntent,
  normalizeSuperAgentIntent,
  resolveArtifactChatIntent,
  resolveProjectMutationIntentFromTool,
  summarizeSuperAgentChat,
  superAgentChatPresentation,
  superAgentIntentMeta,
  type SuperAgentArtifact,
  type SuperAgentChat,
  type SuperAgentIntent,
} from '../shared/super-agent.ts';
import { SuperAgentConversations } from '../gateway/super-agent.ts';
import { Phase1Service } from '../phase1.ts';
import { fixture } from './fixtures.ts';

test('classifySuperAgentTool does not default studio-less opendesign_studio_action to motion', () => {
  // Missing studio with empty, unknown, or ambiguous actions must stay workspace (never motion)
  assert.equal(classifySuperAgentTool('opendesign_studio_action', {}).domain, 'workspace');
  assert.equal(classifySuperAgentTool('opendesign_studio_action', { action: 'unknown_action' }).domain, 'workspace');
  assert.equal(classifySuperAgentTool('opendesign_studio_action', { action: 'export' }).domain, 'workspace');

  // Unambiguous studio-less actions infer their true domain and readOnly flags
  assert.equal(classifySuperAgentTool('opendesign_studio_action', { action: 'canvas' }).domain, 'motion');
  assert.equal(classifySuperAgentTool('opendesign_studio_action', { action: 'work_round' }).domain, 'motion');
  assert.equal(classifySuperAgentTool('opendesign_studio_action', { action: 'captions' }).domain, 'motion');
  assert.equal(
    classifySuperAgentTool('opendesign_studio_action', { action: 'export', params: { subAction: 'request' } }).domain,
    'motion',
  );
  assert.equal(
    classifySuperAgentTool('opendesign_studio_action', { action: 'export', params: { format: 'pdf' } }).domain,
    'design',
  );

  for (const gameAction of ['capture_cover', 'trailer', 'tune', 'customize', 'search_game_props', 'import_game_prop']) {
    assert.equal(
      classifySuperAgentTool('opendesign_studio_action', { action: gameAction }).domain,
      'game',
      `expected ${gameAction} to infer game domain`,
    );
  }
  assert.equal(classifySuperAgentTool('opendesign_studio_action', { action: 'search_game_props' }).readOnly, true);
  assert.equal(
    classifySuperAgentTool('opendesign_studio_action', { action: 'customize', params: { subAction: 'get' } }).readOnly,
    true,
  );
  assert.equal(
    classifySuperAgentTool('opendesign_studio_action', { action: 'customize', params: { subAction: 'save' } }).readOnly,
    false,
  );
  assert.equal(classifySuperAgentTool('opendesign_studio_action', { action: 'comments' }).domain, 'design');
  assert.equal(
    classifySuperAgentTool('opendesign_studio_action', { action: 'comments', params: { action: 'list' } }).readOnly,
    true,
  );
  assert.equal(classifySuperAgentTool('opendesign_studio_action', { action: 'open_in' }).domain, 'design');
  assert.equal(classifySuperAgentTool('opendesign_studio_action', { action: 'open_in' }).readOnly, true);

  // Explicit studio always takes precedence
  assert.equal(classifySuperAgentTool('opendesign_studio_action', { studio: 'design', action: 'export' }).domain, 'design');
  assert.equal(classifySuperAgentTool('opendesign_studio_action', { studio: 'game', action: 'export' }).domain, 'game');
  assert.equal(classifySuperAgentTool('opendesign_studio_action', { studio: 'motion', action: 'export' }).domain, 'motion');

  // Read-only Motion tools remain readOnly: true
  assert.equal(classifySuperAgentTool('opendesign_catalog', { studio: 'motion', kind: 'templates', action: 'list' }).readOnly, true);
  assert.equal(classifySuperAgentTool('opendesign_project_read', { studio: 'motion', action: 'list' }).readOnly, true);
  assert.equal(classifySuperAgentTool('opendesign_file_read', { studio: 'motion', path: 'index.html' }).readOnly, true);
  assert.equal(classifySuperAgentTool('opendesign_verify', { studio: 'motion', verifier: 'lint' }).readOnly, true);
});

test('design scenarios and intents map deck, document, poster, and prototype cleanly without collapsing document into slides', () => {
  assert.equal(normalizeSuperAgentIntent('deck'), 'slides');
  assert.equal(normalizeSuperAgentIntent('PPT'), 'slides');
  assert.equal(normalizeSuperAgentIntent('document'), 'document');
  assert.equal(normalizeSuperAgentIntent('doc'), 'document');
  assert.equal(normalizeSuperAgentIntent('poster'), 'poster');
  assert.equal(normalizeSuperAgentIntent('motion'), 'video');
  assert.equal(normalizeSuperAgentIntent('media'), 'video');
  assert.equal(normalizeSuperAgentIntent('unknown-intent'), undefined);

  assert.equal(modeToSuperAgentIntent('deck'), 'slides');
  assert.equal(modeToSuperAgentIntent('document'), 'document');
  assert.equal(modeToSuperAgentIntent('poster'), 'poster');
  assert.equal(modeToSuperAgentIntent('website'), 'website');
  assert.equal(modeToSuperAgentIntent('motion'), 'video');

  assert.equal(designScenarioToSuperAgentIntent('deck'), 'slides');
  assert.equal(designScenarioToSuperAgentIntent('slides'), 'slides');
  assert.equal(designScenarioToSuperAgentIntent('document'), 'document');
  assert.equal(designScenarioToSuperAgentIntent('poster'), 'poster');
  assert.equal(designScenarioToSuperAgentIntent('prototype'), 'website');
  assert.equal(designScenarioToSuperAgentIntent('mobile-app'), 'website');

  assert.equal(artifactToSuperAgentIntent({ kind: 'design-project', scenario: 'document', title: 'Q3 Report' }), 'document');
  assert.equal(artifactToSuperAgentIntent({ kind: 'design-project', scenario: 'deck', title: 'Pitch' }), 'slides');
  assert.equal(artifactToSuperAgentIntent({ kind: 'design-project', scenario: 'poster', title: 'Launch Poster' }), 'poster');
  assert.equal(artifactToSuperAgentIntent({ kind: 'design-project', scenario: 'prototype', title: 'Landing' }), 'website');

  assert.equal(
    detectIntentFromPrompt('[Mode: Design Studio · HTML Design | Module: Document] Q3 report'),
    'document',
  );
  assert.equal(
    detectIntentFromPrompt('[Mode: Design Studio · HTML Design | Module: Poster] Autumn concert poster'),
    'poster',
  );
  assert.equal(
    detectIntentFromPrompt('edit this', [{ id: 'd1', kind: 'design-project', title: 'Report', scenario: 'document' }]),
    'document',
  );
  assert.equal(
    detectIntentFromPrompt('edit this', [{ id: 'p1', kind: 'design-project', title: 'Poster', scenario: 'poster' }]),
    'poster',
  );

  assert.deepEqual(superAgentIntentMeta('document'), { icon: 'file-text-line', tone: 'audio', label: 'Document' });
  assert.deepEqual(superAgentIntentMeta('poster'), { icon: 'file-image-line', tone: 'image', label: 'Poster' });

  // Supporting assets do not hijack document or poster primary project intents
  assert.equal(
    resolveArtifactChatIntent('document', { kind: 'asset-image', title: 'Chart illustration' }),
    undefined,
  );
  assert.equal(
    resolveArtifactChatIntent('poster', { kind: 'asset-image', title: 'Background photo' }),
    undefined,
  );
  // Explicit primary project artifact transitions document -> video
  assert.equal(
    resolveArtifactChatIntent('document', { kind: 'motion-project', title: 'Promo video' }),
    'video',
  );
});

test('inferSuperAgentIntent ignores read-only and failed Motion tools and follows the latest delivered primary project artifact', () => {
  const readOnlyAndFailedMessages: SuperAgentChat['messages'] = [
    { id: 'u1', role: 'user', text: 'Summarize Q3 metrics', createdAt: 1 },
    {
      id: 't1',
      role: 'tool',
      text: 'catalog',
      createdAt: 2,
      toolEvent: {
        callId: 'c1',
        tool: 'opendesign_catalog',
        label: 'Browsed templates',
        status: 'completed',
        domain: 'motion',
        operation: 'templates:list',
        readOnly: true,
        startedAt: 2,
      },
    },
    {
      id: 't2',
      role: 'tool',
      text: 'project_read',
      createdAt: 3,
      toolEvent: {
        callId: 'c2',
        tool: 'opendesign_project_read',
        label: 'Listed projects',
        status: 'completed',
        domain: 'motion',
        operation: 'list',
        readOnly: true,
        startedAt: 3,
      },
    },
    {
      id: 't3',
      role: 'tool',
      text: 'verify',
      createdAt: 4,
      toolEvent: {
        callId: 'c3',
        tool: 'opendesign_verify',
        label: 'Linted motion composition',
        status: 'completed',
        domain: 'motion',
        operation: 'lint',
        readOnly: true,
        startedAt: 4,
      },
    },
    {
      id: 't4',
      role: 'tool',
      text: 'project_write failed',
      createdAt: 5,
      toolEvent: {
        callId: 'c4',
        tool: 'opendesign_project_write',
        label: 'Created project',
        status: 'failed',
        domain: 'motion',
        operation: 'create',
        readOnly: false,
        startedAt: 5,
      },
    },
    {
      id: 't5',
      role: 'tool',
      text: 'studio_action running',
      createdAt: 6,
      toolEvent: {
        callId: 'c5',
        tool: 'opendesign_studio_action',
        label: 'Ran studio action',
        status: 'running',
        domain: 'motion',
        operation: 'canvas',
        readOnly: false,
        startedAt: 6,
      },
    },
    {
      id: 't6',
      role: 'tool',
      text: 'studio_action no studio',
      createdAt: 7,
      toolEvent: {
        callId: 'c6',
        tool: 'opendesign_studio_action',
        label: 'Ran studio action',
        status: 'completed',
        domain: 'workspace',
        operation: 'action',
        readOnly: false,
        startedAt: 7,
      },
    },
  ];

  // Unlabeled chat must stay 'chat' (not 'video') when only read-only, failed, running, or studio-less tools ran
  assert.equal(
    inferSuperAgentIntent({
      intent: 'chat',
      artifacts: [],
      messages: readOnlyAndFailedMessages,
      title: 'Q3',
    }),
    'chat',
  );

  // Every fine-grained mode preserves its initial intent under read-only and failed Motion tool activity
  for (const modeIntent of ['slides', 'document', 'poster', 'website', 'visualization'] as const) {
    assert.equal(
      inferSuperAgentIntent({
        intent: modeIntent,
        artifacts: [],
        messages: readOnlyAndFailedMessages,
        title: 'Task',
      }),
      modeIntent,
    );
  }

  // Turn 1 document + Turn 2 motion-project follows latest primary artifact ('video') while preserving both artifacts
  const docArtifact: SuperAgentArtifact = {
    id: 'design:doc-1',
    kind: 'design-project',
    projectId: 'doc-1',
    scenario: 'document',
    title: 'Q3 Review',
    createdAt: 100,
    updatedAt: 100,
  };
  const motionArtifact: SuperAgentArtifact = {
    id: 'motion:mot-1',
    kind: 'motion-project',
    projectId: 'mot-1',
    title: 'Q3 Promo Video',
    createdAt: 200,
    updatedAt: 200,
  };
  assert.equal(
    inferSuperAgentIntent({
      intent: 'document',
      artifacts: [docArtifact, motionArtifact],
      messages: [{ id: 'u1', role: 'user', text: 'Q3 review then promo video', createdAt: 1 }],
      title: 'Q3 Review',
    }),
    'video',
  );

  // If Turn 3 later updates the earlier document artifact, latest updatedAt wins back ('document')
  assert.equal(
    inferSuperAgentIntent({
      intent: 'video',
      artifacts: [{ ...docArtifact, updatedAt: 300 }, motionArtifact],
      messages: [{ id: 'u1', role: 'user', text: 'Update Q3 report', createdAt: 1 }],
      title: 'Q3 Review',
    }),
    'document',
  );

  // Research mode preserves 'research' on HTML design-project delivery, but migrates to 'video' on motion-project delivery
  const baseChat: SuperAgentChat = {
    id: 'c-res',
    title: 'Research',
    intent: 'research',
    engine: 'codex',
    permissionMode: 'auto',
    state: 'idle',
    messages: [{ id: 'u1', role: 'user', text: 'Compare tools', createdAt: 1, contextTags: [{ kind: 'mode', label: 'Research', icon: 'book-open-line' }] }],
    artifacts: [docArtifact],
    approvals: [],
    createdAt: 1,
    updatedAt: 1,
  };
  assert.equal(inferSuperAgentIntent(baseChat), 'research');
  assert.equal(superAgentChatPresentation(baseChat).intent, 'research');
  assert.equal(
    inferSuperAgentIntent({ ...baseChat, artifacts: [docArtifact, motionArtifact] }),
    'video',
  );
  assert.equal(
    superAgentChatPresentation({ ...baseChat, artifacts: [docArtifact, motionArtifact] }).intent,
    'video',
  );

  // resolveProjectMutationIntentFromTool blocks read-only, running, failed, and archive calls
  assert.equal(
    resolveProjectMutationIntentFromTool(
      { tool: 'opendesign_catalog', domain: 'motion', operation: 'templates:list', readOnly: true, status: 'completed' },
      { studio: 'motion', kind: 'templates', action: 'list' },
    ),
    undefined,
  );
  assert.equal(
    resolveProjectMutationIntentFromTool(
      { tool: 'opendesign_project_write', domain: 'motion', operation: 'create', readOnly: false, status: 'failed' },
      { studio: 'motion', action: 'create' },
    ),
    undefined,
  );
  assert.equal(
    resolveProjectMutationIntentFromTool(
      { tool: 'opendesign_project_write', domain: 'motion', operation: 'create', readOnly: false, status: 'running' },
      { studio: 'motion', action: 'create' },
    ),
    undefined,
  );
  assert.equal(
    resolveProjectMutationIntentFromTool(
      { tool: 'opendesign_project_write', domain: 'motion', operation: 'archive', readOnly: false, status: 'completed' },
      { studio: 'motion', action: 'archive' },
    ),
    undefined,
  );
  assert.equal(
    resolveProjectMutationIntentFromTool(
      { tool: 'opendesign_project_write', domain: 'motion', operation: 'create', readOnly: false, status: 'completed' },
      { studio: 'motion', action: 'create' },
    ),
    'video',
  );
});

test('SuperAgentConversations normalizes create/update intents and guards process-state intent during tool.started, read-only, and failed calls', () => fixture(async store => {
  const phase1 = new Phase1Service(store);
  const service = new SuperAgentConversations(store);
  const runtime = { origin: 'http://127.0.0.1:4173', phase1: () => phase1 };

  const createActive = (chat: SuperAgentChat) => {
    const active: any = {
      chat,
      stopped: false,
      stage: 'turn',
      inFlightTools: new Set(),
      approvals: new Map(),
      done: Promise.resolve(),
      finish: () => {},
      timer: setTimeout(() => {}, 60_000),
      writes: Promise.resolve(),
      timing: new TurnTiming(),
      turnStartedAt: Date.now(),
      turnIndex: 1,
      isResume: false,
      runtime,
      attachedDesignComments: [],
    };
    clearTimeout(active.timer);
    return active;
  };
  const drainActive = async (active: any) => {
    if (active.persistTimer) {
      clearTimeout(active.persistTimer);
      active.persistTimer = undefined;
    }
    await active.writes.catch(() => {});
  };

  try {
    // 1. Incoming intent normalization on create() and update()
    const createdDeck = await service.create({ intent: 'deck' as SuperAgentIntent });
    assert.equal(createdDeck.intent, 'slides');
    const createdDoc = await service.create({ intent: 'document' });
    assert.equal(createdDoc.intent, 'document');
    const createdPoster = await service.create({ intent: 'poster' });
    assert.equal(createdPoster.intent, 'poster');
    const updatedToPoster = await service.update(createdDeck.id, { intent: 'poster' });
    assert.equal(updatedToPoster.intent, 'poster');
    const updatedFromDeckAlias = await service.update(createdDeck.id, { intent: 'deck' as SuperAgentIntent });
    assert.equal(updatedFromDeckAlias.intent, 'slides');

    // 2. Process-state guard via remote event handler (Cloud Pilot tool.started / tool.finished path)
    for (const initialIntent of ['slides', 'document', 'poster', 'website', 'visualization'] as const) {
      const chat = await service.create({ intent: initialIntent });
      const active = createActive(chat);

      const { handle } = (service as any).runEventHandler(active, runtime);

      // tool.started for Motion write must NEVER mutate chat.intent while running
      await handle({
        type: 'tool.started',
        callId: 'm-start-1',
        tool: 'opendesign_project_write',
        args: { studio: 'motion', action: 'create', title: 'Draft Video' },
      });
      assert.equal(active.chat.intent, initialIntent, `${initialIntent}: tool.started must not change intent`);

      // tool.finished with ok: false must NEVER mutate chat.intent
      await handle({
        type: 'tool.finished',
        callId: 'm-start-1',
        tool: 'opendesign_project_write',
        args: { studio: 'motion', action: 'create', title: 'Draft Video' },
        ok: false,
        output: { error: 'motion unavailable' },
      });
      assert.equal(active.chat.intent, initialIntent, `${initialIntent}: failed motion write must not change intent`);

      // Read-only Motion catalog, project_read, and verify completing with ok: true must NEVER mutate chat.intent
      for (const [idx, call] of [
        { tool: 'opendesign_catalog', args: { studio: 'motion', kind: 'templates', action: 'list' } },
        { tool: 'opendesign_project_read', args: { studio: 'motion', action: 'list' } },
        { tool: 'opendesign_verify', args: { studio: 'motion', projectId: 'm1', verifier: 'lint' } },
        { tool: 'opendesign_studio_action', args: {} },
        { tool: 'opendesign_studio_action', args: { action: 'export' } },
      ].entries()) {
        const callId = `ro-${idx}`;
        await handle({ type: 'tool.started', callId, tool: call.tool, args: call.args });
        assert.equal(active.chat.intent, initialIntent, `${initialIntent}: ${call.tool} started must not change intent`);
        await handle({ type: 'tool.finished', callId, tool: call.tool, args: call.args, ok: true, output: { ok: true } });
        assert.equal(active.chat.intent, initialIntent, `${initialIntent}: ${call.tool} finished must not change intent`);
      }

      // Terminal inference preserves initial intent when no primary project was delivered
      assert.equal(inferSuperAgentIntent(active.chat), initialIntent);
      assert.equal(summarizeSuperAgentChat(active.chat).intent, initialIntent);
      await drainActive(active);
    }

    // 3. Explicit cross-mode delivery: start in document -> deliver document (Turn 1) -> deliver motion-project (Turn 2)
    const crossChat = await service.create({ intent: 'document' });
    const crossActive = createActive(crossChat);
    const { handle: handleCross } = (service as any).runEventHandler(crossActive, runtime);

    // Turn 1: deliver document design-project
    await handleCross({
      type: 'tool.started',
      callId: 'doc-create',
      tool: 'opendesign_project_write',
      args: { studio: 'design', action: 'create', scenario: 'document', title: 'Q3 Review' },
    });
    await handleCross({
      type: 'tool.finished',
      callId: 'doc-create',
      tool: 'opendesign_project_write',
      args: { studio: 'design', action: 'create', scenario: 'document', title: 'Q3 Review' },
      ok: true,
      output: {
        project: {
          id: 'doc-1',
          title: 'Q3 Review',
          scenario: 'document',
          entry: 'index.html',
          revision: 'rev-1',
        },
      },
    });
    assert.equal(crossActive.chat.intent, 'document');
    assert.equal(inferSuperAgentIntent(crossActive.chat), 'document');
    assert.equal(crossActive.chat.artifacts.length, 1);
    assert.equal(crossActive.chat.artifacts[0].id, 'design:doc-1');

    // Ensure Turn 2 timestamp is strictly newer than Turn 1
    crossActive.chat.artifacts[0].updatedAt -= 1000;
    if (crossActive.chat.artifacts[0].presentedAt) crossActive.chat.artifacts[0].presentedAt -= 1000;

    // Turn 2: user explicitly asks for a Motion video; stays 'document' on tool.started, migrates to 'video' on delivery
    await handleCross({
      type: 'tool.started',
      callId: 'mot-create',
      tool: 'opendesign_project_write',
      args: { studio: 'motion', action: 'create', title: 'Q3 Promo' },
    });
    assert.equal(crossActive.chat.intent, 'document');

    await handleCross({
      type: 'tool.finished',
      callId: 'mot-create',
      tool: 'opendesign_project_write',
      args: { studio: 'motion', action: 'create', title: 'Q3 Promo' },
      ok: true,
      output: {
        projectId: 'mot-1',
        revision: 'm-rev-1',
        project: { title: 'Q3 Promo' },
      },
    });
    assert.equal(crossActive.chat.intent, 'video');
    assert.equal(inferSuperAgentIntent(crossActive.chat), 'video');
    assert.equal(summarizeSuperAgentChat(crossActive.chat).intent, 'video');
    // Earlier document artifact is preserved alongside the new motion-project artifact
    assert.deepEqual(
      crossActive.chat.artifacts.map((a: SuperAgentArtifact) => a.id),
      ['design:doc-1', 'motion:mot-1'],
    );
    await drainActive(crossActive);

    // 4. Start directly in document mode (no Turn 1 doc artifact) and explicitly deliver a motion-project -> migrates to 'video'
    const directCrossChat = await service.create({ intent: 'document' });
    const directCrossActive = createActive(directCrossChat);
    const { handle: handleDirectCross } = (service as any).runEventHandler(directCrossActive, runtime);
    await handleDirectCross({
      type: 'tool.started',
      callId: 'direct-mot-1',
      tool: 'opendesign_project_write',
      args: { studio: 'motion', action: 'create', title: 'Direct Promo' },
    });
    assert.equal(directCrossActive.chat.intent, 'document');
    await handleDirectCross({
      type: 'tool.finished',
      callId: 'direct-mot-1',
      tool: 'opendesign_project_write',
      args: { studio: 'motion', action: 'create', title: 'Direct Promo' },
      ok: true,
      output: { projectId: 'mot-direct-1', revision: 'rev-1', project: { title: 'Direct Promo' } },
    });
    assert.equal(directCrossActive.chat.intent, 'video');
    assert.equal(inferSuperAgentIntent(directCrossActive.chat), 'video');
    await drainActive(directCrossActive);

    // 5. Adapter callbacks (ACP / Pi / CLI): onToolStarted and failed/read-only onToolFinished never mutate intent
    const adapterChat = await service.create({ intent: 'poster' });
    const adapterActive = createActive(adapterChat);
    const callbacks = (service as any).makeAdapterCallbacks(adapterActive, runtime);
    callbacks.onToolStarted({
      callId: 'a1',
      tool: 'opendesign_project_write',
      label: 'Created project',
      status: 'running',
      domain: 'motion',
      operation: 'create',
      readOnly: false,
      startedAt: Date.now(),
    });
    assert.equal(adapterActive.chat.intent, 'poster');
    await callbacks.onToolFinished(
      {
        callId: 'a1',
        tool: 'opendesign_project_write',
        label: 'Created project',
        status: 'failed',
        domain: 'motion',
        operation: 'create',
        readOnly: false,
        startedAt: Date.now(),
      },
      { error: 'failed' },
      { studio: 'motion', action: 'create' },
    );
    assert.equal(adapterActive.chat.intent, 'poster');
    await callbacks.onToolFinished(
      {
        callId: 'a2',
        tool: 'opendesign_catalog',
        label: 'Browsed templates',
        status: 'completed',
        domain: 'motion',
        operation: 'templates:list',
        readOnly: true,
        startedAt: Date.now(),
      },
      { templates: [] },
      { studio: 'motion', kind: 'templates', action: 'list' },
    );
    assert.equal(adapterActive.chat.intent, 'poster');
    await drainActive(adapterActive);
  } finally {
    await service.close();
  }
}));

test('Cloud Pilot remote event stream resets thinking phase, upgrades draft tool metadata, strips JSON summaries, and avoids coding downgrade (OPEND-6920)', () => fixture(async store => {
  const phase1 = new Phase1Service(store);
  const service = new SuperAgentConversations(store);
  const runtime = { origin: 'http://127.0.0.1:4173', phase1: () => phase1 };

  const chat = await service.create({ engine: 'pilot', runtimeId: 'service:pilot', intent: 'chat' });
  chat.messages.push({ id: 'u1', role: 'user', text: 'Build an interactive tile-matching experience', createdAt: Date.now() - 2000 });
  const active: any = {
    chat,
    stopped: false,
    stage: 'turn',
    runtimeId: 'service:pilot',
    inFlightTools: new Set(),
    approvals: new Map(),
    done: Promise.resolve(),
    finish: () => {},
    timer: setTimeout(() => {}, 60_000),
    writes: Promise.resolve(),
    timing: new TurnTiming(),
    turnStartedAt: Date.now() - 2000,
    turnIndex: 1,
    isResume: false,
    runtime,
    attachedDesignComments: [],
  };
  clearTimeout(active.timer);

  try {
    const { handle } = (service as any).runEventHandler(active, runtime);

    // 1. Streaming commentary settles back to thinking when no tool is running yet
    await handle({ type: 'message.delta', messageId: 'p:0', delta: 'Planning the build.' });
    assert.equal(active.chat.turnActivity?.phase, 'streaming');
    await handle({ type: 'message.complete', messageId: 'p:0', text: 'Planning the build.', phase: 'commentary' });
    assert.equal(active.chat.turnActivity?.phase, 'thinking');
    assert.equal(active.chat.messages.find((m: any) => m.id === 'p:0')?.phase, 'commentary');

    // 2. Empty-args draft tool.started upgrades label, category, and inputPreview once args hydrate and finish
    await handle({ type: 'tool.started', callId: 'c-create', tool: 'opendesign_project_write' });
    const draftCard = active.chat.messages.find((m: any) => m.id === 'tool:c-create')?.toolEvent;
    assert.equal(draftCard?.label, 'Updated project');
    assert.equal(active.chat.turnActivity?.phase, 'tool');

    await handle({
      type: 'tool.started',
      callId: 'c-create',
      tool: 'opendesign_project_write',
      args: { studio: 'game', action: 'create', prompt: 'Tile match' },
    });
    const hydratedCard = active.chat.messages.find((m: any) => m.id === 'tool:c-create')?.toolEvent;
    assert.equal(hydratedCard?.label, 'Created interactive game project');
    assert.equal(hydratedCard?.startedAt, draftCard?.startedAt, 'hydrating args preserves original startedAt');
    assert.equal(active.chat.turnActivity?.label, 'Created interactive game project');

    await handle({
      type: 'tool.finished',
      callId: 'c-create',
      tool: 'opendesign_project_write',
      args: { studio: 'game', action: 'create', prompt: 'Tile match' },
      ok: true,
      output: { ok: true, game: { id: 'g-tile', title: 'Tile Match' } },
      summary: '{"ok":true,"game":{"id":"g-tile","title":"Tile Match"}}',
    });
    const finishedCreate = active.chat.messages.find((m: any) => m.id === 'tool:c-create')?.toolEvent;
    assert.equal(finishedCreate?.label, 'Created interactive game project');
    assert.equal(finishedCreate?.summary, 'Tile Match', 'human summary beats raw JSON summary');
    assert.equal(active.chat.turnActivity?.phase, 'thinking', 'last finished tool resets activity phase to thinking');
    assert.equal(active.chat.turnActivity?.activeToolName, undefined);
    assert.equal(active.chat.turnActivity?.label, undefined);

    // 3. Concurrent tools keep phase='tool' until the last running tool finishes, and capture_cover upgrades category
    await handle({ type: 'tool.started', callId: 'c-cover', tool: 'opendesign_studio_action' });
    await handle({ type: 'tool.started', callId: 'c-bash', tool: 'bash' });
    await handle({
      type: 'tool.finished',
      callId: 'c-cover',
      tool: 'opendesign_studio_action',
      args: { studio: 'game', action: 'capture_cover', projectId: 'g-tile' },
      ok: true,
      output: { ok: true },
    });
    assert.equal(active.chat.messages.find((m: any) => m.id === 'tool:c-cover')?.toolEvent?.label, 'Captured game cover');
    assert.equal(active.chat.messages.find((m: any) => m.id === 'tool:c-cover')?.toolEvent?.category, 'file_write');
    assert.equal(active.chat.turnActivity?.phase, 'tool', 'sibling running tool keeps phase=tool');

    await handle({
      type: 'tool.finished',
      callId: 'c-bash',
      tool: 'bash',
      args: { command: 'node verify.mjs' },
      ok: true,
      output: 'All checks passed',
      summary: 'All checks passed',
    });
    assert.equal(active.chat.messages.find((m: any) => m.id === 'tool:c-bash')?.toolEvent?.command, 'node verify.mjs');
    assert.equal(active.chat.turnActivity?.phase, 'thinking');

    // Bracketed error prefixes must not be mistaken for raw JSON arrays
    await handle({
      type: 'tool.finished',
      callId: 'c-media-err',
      tool: 'generate_media',
      ok: false,
      output: '[media_error:quota] Out of credit',
      summary: '[media_error:quota] Out of credit',
    });
    assert.equal(
      active.chat.messages.find((m: any) => m.id === 'tool:c-media-err')?.toolEvent?.summary,
      '[media_error:quota] Out of credit',
    );

    // 4. Cloud Pilot sandbox bash/edit_file must never downgrade a neutral cloud chat into 'coding'
    const neutralPilotChat = await service.create({ engine: 'pilot', runtimeId: 'service:pilot', intent: 'chat' });
    neutralPilotChat.messages.push({ id: 'u-n1', role: 'user', text: 'Create something interactive', createdAt: Date.now() - 1000 });
    const neutralActive: any = { ...active, chat: neutralPilotChat, writes: Promise.resolve(), persistTimer: undefined };
    const { handle: handleNeutral } = (service as any).runEventHandler(neutralActive, runtime);
    await handleNeutral({ type: 'tool.started', callId: 'n-bash', tool: 'bash' });
    await handleNeutral({
      type: 'tool.finished',
      callId: 'n-bash',
      tool: 'bash',
      args: { command: 'ls /workspace/projects' },
      ok: true,
      output: 'index.html',
      summary: 'index.html',
    });
    await handleNeutral({
      type: 'tool.finished',
      callId: 'n-edit',
      tool: 'edit_file',
      args: { path: 'index.html', old_string: 'a', new_string: 'b' },
      ok: true,
      output: 'ok',
    });
    assert.equal(neutralActive.chat.intent, 'chat');
    assert.equal(inferSuperAgentIntent(neutralActive.chat), 'chat');

    // Explicit coding mode on Pilot still stays coding
    assert.equal(
      inferSuperAgentIntent({
        intent: 'coding',
        engine: 'pilot',
        runtimeId: 'service:pilot',
        artifacts: [],
        messages: [{ id: 'u-code', role: 'user', text: 'Debug parser', mode: 'coding', createdAt: 1 }],
      }),
      'coding',
    );

    if (active.persistTimer) clearTimeout(active.persistTimer);
    if (neutralActive.persistTimer) clearTimeout(neutralActive.persistTimer);
    await active.writes.catch(() => {});
    await neutralActive.writes.catch(() => {});
  } finally {
    await service.close();
  }
}));
