import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  OPENDESIGN_KERNEL_TOOLS,
  OPENDESIGN_OPTIONAL_EXTENSION_NAMES,
  opendesignAutomationTool,
  opendesignShowVideoTool,
  evaluateKernelGates,
  kernelInstructions,
  kernelToolAnnotations,
} from '../shared/opendesign-kernel-tools.ts';
import { phase1Tools, phase1McpCapabilities, phase1TransportTool, validateInput } from '../shared/phase1-tools.ts';
import { STUDIO_SPECS, describeStudio, summarizeStudioSpecs } from '../shared/registries/studio-registry.ts';
import { KERNEL_GATE_LIMITS } from '../shared/registries/types.ts';
import { GAME_ASSETS_RESOURCE_ID } from '../shared/prism-game-assets.ts';
import { resetModelCatalogCacheForTests } from '../gateway/model-catalog.ts';
import {
  resolveIdempotencyScope,
  semanticIdempotencyHash,
  semanticOperationKeyForLegacyTool,
} from '../shared/idempotency-key.ts';
import { applyProtocolEnvelope, normalizePlayableUrls } from '../shared/protocol-envelope.ts';
import {
  buildStructuredToolFields,
  classifySuperAgentTool,
  gameValidationPassed,
  resolveStructuredToolEventMeta,
} from '../shared/super-agent.ts';
import { WorkspaceStore } from '../workspace.ts';
import { Phase1Service } from '../phase1.ts';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));

async function createIsolatedService(t: test.TestContext) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'opendesign-unit-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = new WorkspaceStore(dir);
  const phase1 = new Phase1Service(store, repoRoot, {
    origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: task => task(),
    cancel: async (_pid, jobId) => ({ id: jobId, state: 'cancelled' }),
  });
  return { dir, store, phase1 };
}

test('OpenDesign Kernel v2 (Arm B) satisfies all CI budget gates including instructions <= 2 KB, zero oneOf, and tool-level readOnlyHint on job_read', () => {
  const report = evaluateKernelGates(OPENDESIGN_KERNEL_TOOLS, kernelInstructions());
  assert.equal(report.ok, true, `Unexpected violations: ${JSON.stringify(report.violations)}`);
  assert.equal(report.baseToolCount, 15);
  assert.ok(report.maxSingleToolBytes <= KERNEL_GATE_LIMITS.maxSingleToolBytes);
  assert.ok(report.totalPayloadBytes <= KERNEL_GATE_LIMITS.maxTotalPayloadBytes);
  assert.ok(report.instructionsBytes <= KERNEL_GATE_LIMITS.maxInstructionsBytes);
  const jobRead = OPENDESIGN_KERNEL_TOOLS.find(t => t.name === 'opendesign_job_read');
  const jobWrite = OPENDESIGN_KERNEL_TOOLS.find(t => t.name === 'opendesign_job_write');
  assert.equal(jobRead?.annotations.readOnlyHint, true);
  assert.equal(jobWrite?.annotations.readOnlyHint, false);
  assert.equal(OPENDESIGN_KERNEL_TOOLS.some(t => t.name === 'opendesign_automation'), false, 'automation must be optional outside 15 base slots');

  const legacyBytes = Buffer.byteLength(JSON.stringify(phase1Tools));
  const reduction = 1 - report.totalPayloadBytes / legacyBytes;
  assert.ok(reduction > 0.75, `Expected >75% reduction, got ${(reduction * 100).toFixed(1)}% (${report.totalPayloadBytes} vs ${legacyBytes})`);

  // Keep shared/mcp-profiles.json opendesign.tools strictly in sync with OPENDESIGN_KERNEL_TOOLS.
  const profiles = JSON.parse(readFileSync(new URL('../shared/mcp-profiles.json', import.meta.url), 'utf8'));
  assert.deepEqual(profiles.opendesign.tools, OPENDESIGN_KERNEL_TOOLS.map(t => t.name));
});

test('evaluateKernelGates rejects tool count overflow, single-tool bloat, description bloat, total payload overflow, instructions bloat, and oneOf schemas', () => {
  // 16th tool triggers max_base_tools
  const extra = [...OPENDESIGN_KERNEL_TOOLS, { ...OPENDESIGN_KERNEL_TOOLS[0], name: 'opendesign_extra' }];
  const overCount = evaluateKernelGates(extra);
  assert.equal(overCount.ok, false);
  assert.ok(overCount.violations.some(v => v.rule === 'max_base_tools'));

  // Oversized single tool triggers max_single_tool_bytes
  const bloatedTool = OPENDESIGN_KERNEL_TOOLS.map((t, i) =>
    i === 0 ? { ...t, inputSchema: { type: 'object', properties: { pad: { type: 'string', description: 'x'.repeat(KERNEL_GATE_LIMITS.maxSingleToolBytes + 100) } } } } : t,
  );
  const overSingle = evaluateKernelGates(bloatedTool);
  assert.equal(overSingle.ok, false);
  assert.ok(overSingle.violations.some(v => v.rule === 'max_single_tool_bytes' && v.tool === 'opendesign_discover'));

  // Regular description > 700 triggers max_description_chars
  const longRegular = OPENDESIGN_KERNEL_TOOLS.map(t =>
    t.name === 'opendesign_studio_action' ? { ...t, description: 'a'.repeat(705) } : t,
  );
  const overDesc = evaluateKernelGates(longRegular);
  assert.equal(overDesc.ok, false);
  assert.ok(overDesc.violations.some(v => v.rule === 'max_description_chars' && v.tool === 'opendesign_studio_action'));

  // Redline tool <= 1200 passes, > 1200 fails
  const longRedline = OPENDESIGN_KERNEL_TOOLS.map(t =>
    t.name === 'opendesign_capability_run' ? { ...t, description: 'r'.repeat(1205) } : t,
  );
  assert.equal(evaluateKernelGates(longRedline).ok, false);

  // Oversized initialize.instructions > 2 KB triggers max_instructions_bytes
  const overInstructions = evaluateKernelGates(OPENDESIGN_KERNEL_TOOLS, 'i'.repeat(2100));
  assert.equal(overInstructions.ok, false);
  assert.ok(overInstructions.violations.some(v => v.rule === 'max_instructions_bytes'));

  // Schema with oneOf triggers no_oneof_schema
  const withOneOf = OPENDESIGN_KERNEL_TOOLS.map((t, i) =>
    i === 0 ? { ...t, inputSchema: { type: 'object', oneOf: [{ required: ['target'] }] } } : t,
  );
  const oneOfReport = evaluateKernelGates(withOneOf);
  assert.equal(oneOfReport.ok, false);
  assert.ok(oneOfReport.violations.some(v => v.rule === 'no_oneof_schema' && v.tool === 'opendesign_discover'));
});

test('StudioRegistry declarations stay in sync with Kernel verifiers and actions', () => {
  const summaries = summarizeStudioSpecs();
  assert.deepEqual(summaries.map(s => s.id), ['game', 'design', 'motion', 'tv']);
  for (const spec of STUDIO_SPECS) {
    const described = describeStudio(spec.id);
    assert.ok(described);
    assert.equal(described.filePolicy.concurrency, spec.filePolicy.concurrency);
  }
});

test('Semantic idempotency hash decouples from tool name while preserving project vs library domain isolation', () => {
  const payload = { requestId: 'req-1', title: 'Hello', projectType: 'natural_language', requirements: 'Demo' };
  const hLegacy = semanticIdempotencyHash({
    operationKey: semanticOperationKeyForLegacyTool('motion_create_project'),
    scope: resolveIdempotencyScope(undefined, 'motion'),
    payload,
  });
  const hSemantic = semanticIdempotencyHash({
    operationKey: 'motion.project.create',
    scope: 'workspace:motion',
    payload,
  });
  assert.equal(hLegacy, hSemantic);

  const projectScope = semanticIdempotencyHash({
    operationKey: 'media.generate',
    scope: resolveIdempotencyScope('proj-a', 'library'),
    payload: { prompt: 'castle' },
  });
  const libraryScope = semanticIdempotencyHash({
    operationKey: 'media.generate',
    scope: resolveIdempotencyScope(undefined, 'library'),
    payload: { prompt: 'castle' },
  });
  assert.notEqual(projectScope, libraryScope, 'project-scoped and library-scoped hashes must remain isolated');
});

test('Phase1Service.writeRequest replays semantically identical Kernel and Legacy calls and blocks conflicting reuse', async t => {
  const { phase1 } = await createIsolatedService(t);
  let invocations = 0;
  const args = { requestId: 'sem-req-001', projectId: 'proj-alpha', value: 42 };

  const first = await phase1.writeRequest('motion_edit_project', args, async () => {
    invocations += 1;
    return { saved: true, run: invocations };
  });
  assert.equal(invocations, 1);
  assert.equal(first.saved, true);

  // Retry using semantic operation key directly must replay without re-executing
  const second = await phase1.writeRequest('motion.file.write', args, async () => {
    invocations += 1;
    return { saved: true, run: invocations };
  });
  assert.equal(invocations, 1);
  assert.equal(second.replayed, true);

  // Same requestId under a different projectId scope MUST throw REQUEST_ID_CONFLICT
  await assert.rejects(
    phase1.writeRequest('motion.file.write', { ...args, projectId: 'proj-beta' }, async () => ({ saved: true })),
    /REQUEST_ID_CONFLICT/,
  );
  assert.equal(invocations, 1);
});

test('Protocol envelope strips _upgradeLinkResult unconditionally and normalizes playable URLs', () => {
  const tracked: unknown[] = [];
  const res = applyProtocolEnvelope(
    {
      ok: true,
      playUrl: '/motion-api/games/g1/play',
      game: { roomInviteUrlPattern: '/api/games/g1/play?room={room}' },
      _upgradeLinkResult: { plan: 'free', url: 'https://opendesign.example/upgrade' },
      _inlineMedia: { video: 'data:video/mp4;base64,AAA' },
    },
    {
      envelope: 'playable_url',
      previewOrigin: 'http://localhost:4173',
      onUpgradeLink: item => tracked.push(item),
    },
  );
  const visible = res.visible as Record<string, any>;
  assert.equal('_upgradeLinkResult' in visible, false);
  assert.equal('_inlineMedia' in visible, false);
  assert.equal(tracked.length, 1);
  assert.equal(visible.playUrl, 'http://localhost:4173/motion-api/games/g1/play');
  assert.equal(visible.game.roomInviteUrlPattern, 'http://localhost:4173/api/games/g1/play?room={room}');
  assert.deepEqual(res.inlineMedia, { video: 'data:video/mp4;base64,AAA' });
  assert.equal(normalizePlayableUrls(null, 'http://localhost:4173'), null);
});

test('Structured SuperAgentToolEvent isolates verify:validate vs verify:simulate healKeys and readOnly semantics', () => {
  const validateMeta = resolveStructuredToolEventMeta('opendesign_verify', { verifier: 'validate' });
  const simulateMeta = resolveStructuredToolEventMeta('opendesign_verify', { verifier: 'simulate' });
  const playtestMeta = resolveStructuredToolEventMeta('opendesign_verify', { verifier: 'playtest' });

  assert.equal(validateMeta.healKey, 'verify:validate');
  assert.equal(simulateMeta.healKey, 'verify:simulate');
  assert.equal(playtestMeta.healKey, 'verify:playtest');
  assert.notEqual(validateMeta.healKey, simulateMeta.healKey);

  // Legacy openmotion_game_validate shares the exact same semantic healKey as Kernel verify:validate
  const legacyValidateMeta = resolveStructuredToolEventMeta('openmotion_game_validate', {});
  assert.equal(legacyValidateMeta.healKey, validateMeta.healKey);

  assert.equal(gameValidationPassed('opendesign_verify', { passed: false }, { verifier: 'validate' }), false);
  assert.equal(gameValidationPassed('opendesign_verify', { passed: true }, { verifier: 'validate' }), true);
  assert.equal(gameValidationPassed('opendesign_verify', { passed: true }, { verifier: 'simulate' }), undefined);

  const classified = classifySuperAgentTool('opendesign_file_write', {
    action: 'write',
    studio: 'design',
    files: [{ path: 'index.html', content: '<h1>Hi</h1>' }],
  });
  assert.equal(classified.category, 'file_edit');
  assert.equal(classified.readOnly, false);
  assert.equal(classified.domain, 'design');
  assert.equal(classified.fileOp?.path, 'index.html');

  const fields = buildStructuredToolFields(classified, false, { verifier: 'validate' });
  assert.deepEqual(fields.validation, { passed: false, verifier: 'validate' });

  // Tool-level job read/write split and publish/wechat boundaries
  assert.equal(kernelToolAnnotations('opendesign_job_read', { action: 'status' })?.readOnlyHint, true);
  assert.equal(kernelToolAnnotations('opendesign_job_write', { action: 'cancel' })?.readOnlyHint, false);
  assert.equal(kernelToolAnnotations('opendesign_publish', { target: 'wechat_minigame', action: 'status' })?.readOnlyHint, true);
  assert.equal(kernelToolAnnotations('opendesign_publish', { target: 'wechat_minigame', action: 'upload' })?.readOnlyHint, false);
});

test('Kernel 1-hop schema recovery, explicit studio enforcement, flat create params, and declarative filePolicy locks work cleanly', async t => {
  const { phase1 } = await createIsolatedService(t);

  // Missing required create field returns expectedSchema
  await assert.rejects(
    phase1.callKernel('opendesign_project_write', { action: 'create', studio: 'game' }),
    (err: any) => err.code === 'INVALID_CREATE_PARAMS' && Boolean(err.expectedSchema?.properties?.prompt),
  );

  // Design create with flat fields (no nested params required)
  const designCreated: any = await phase1.callKernel('opendesign_project_write', {
    action: 'create',
    studio: 'design',
    requestId: 'd-create-1',
    scenario: 'prototype',
    title: 'Lock Test',
  });
  const designId = designCreated.project?.id ?? designCreated.id;

  // Design create supports poster, document, and slides/ppt aliases while rejecting invalid scenario enums
  const posterCreated: any = await phase1.callKernel('opendesign_project_write', {
    action: 'create',
    studio: 'design',
    requestId: 'd-create-poster',
    scenario: 'poster',
    title: 'Campaign Poster',
  });
  assert.equal(posterCreated.project?.scenario, 'poster');

  const docCreated: any = await phase1.callKernel('opendesign_project_write', {
    action: 'create',
    studio: 'design',
    requestId: 'd-create-doc',
    scenario: 'document',
    title: 'Architecture Doc',
  });
  assert.equal(docCreated.project?.scenario, 'document');

  const slidesAliasCreated: any = await phase1.callKernel('opendesign_project_write', {
    action: 'create',
    studio: 'design',
    requestId: 'd-create-slides-alias',
    scenario: 'slides',
    title: 'Slides Deck',
  });
  assert.equal(slidesAliasCreated.project?.scenario, 'deck');

  await assert.rejects(
    phase1.callKernel('opendesign_project_write', {
      action: 'create',
      studio: 'design',
      requestId: 'd-create-invalid',
      scenario: 'spaceship',
      title: 'Invalid Scenario',
    }),
    /scenario/i,
  );

  // Missing explicit studio on file_write MUST fail at validation boundary (no cross-store scan)
  await assert.rejects(
    phase1.callKernel('opendesign_file_write', {
      action: 'write',
      projectId: designId,
      files: [{ path: 'index.html', content: '<html></html>' }],
    }),
    /studio/i,
  );

  // Design write with explicit studio but without expectedRevision declares requiredLockFields
  await assert.rejects(
    phase1.callKernel('opendesign_file_write', {
      action: 'write',
      studio: 'design',
      projectId: designId,
      files: [{ path: 'index.html', content: '<html></html>' }],
    }),
    (err: any) => err.code === 'VERSION_CONFLICT' && Array.isArray(err.requiredLockFields) && err.requiredLockFields.includes('expectedRevision'),
  );

  // Motion create with flat fields (no nested params required) & write without expectedVersionId
  const motionCreated: any = await phase1.callKernel('opendesign_project_write', {
    action: 'create',
    studio: 'motion',
    requestId: 'm-create-1',
    projectType: 'natural_language',
    title: 'Lock Motion',
    requirements: 'Short opener',
  });
  await assert.rejects(
    phase1.callKernel('opendesign_file_write', {
      action: 'write',
      studio: 'motion',
      projectId: motionCreated.projectId,
      requestId: 'm-write-1',
      expectedRevision: motionCreated.revision,
      files: [{ path: 'index.html', content: '<html></html>' }],
    }),
    (err: any) =>
      err.code === 'VERSION_CONFLICT'
      && Array.isArray(err.requiredLockFields)
      && err.requiredLockFields.includes('expectedRevision')
      && err.requiredLockFields.includes('expectedVersionId'),
  );

  // Invalid design comments payload returns expectedSchema for 1-hop recovery
  await assert.rejects(
    phase1.callKernel('opendesign_studio_action', {
      studio: 'design',
      projectId: designId,
      action: 'comments',
      params: { subAction: 'create', text: 'Missing anchor payload' },
    }),
    (err: any) => err.code === 'INVALID_COMMENT_PARAMS' && Boolean(err.expectedSchema?.properties?.anchor),
  );

  // WeChat action is rejected on opendesign_studio_action (must use opendesign_publish)
  await assert.rejects(
    phase1.callKernel('opendesign_studio_action', {
      studio: 'game',
      projectId: 'demo-1',
      action: 'wechat',
      params: { subAction: 'status' },
    }),
    /action|wechat/i,
  );
});

test('phase1TransportTool preserves protocol 1 downgrade safety against older backends lacking kernelTools', () => {
  // Modern backend advertising kernelTools negotiates opendesign_* cleanly
  assert.equal(
    phase1TransportTool({ mcp: phase1McpCapabilities }, 'opendesign_discover'),
    'opendesign_discover',
  );
  // Older backend advertising only protocol 1 + legacy tools returns undefined for opendesign_*
  const oldBackendHealth = { mcp: { protocol: 1, tools: phase1Tools.map(t => t.name) } };
  assert.equal(phase1TransportTool(oldBackendHealth, 'opendesign_discover'), undefined);
  assert.equal(phase1TransportTool(oldBackendHealth, 'openmotion_get_project'), 'openmotion_get_project');
});

test('local Kernel v2 game creation replays the original receipt and preserves later edits', async t => {
  const { phase1, dir } = await createIsolatedService(t);
  const create = (fields: Record<string, unknown>) => phase1.callKernel('opendesign_project_write', {
    action: 'create', studio: 'game', prompt: 'A racing game', ...fields,
  }) as Promise<any>;
  const requestId = 'kernel-game-replay';
  const created = await create({ requestId, title: '  Star Racer  ' });
  assert.equal(created.title, 'Star Racer');
  assert.equal(created.game.title, created.title);
  const project = { studio: 'game', projectId: created.game.id };
  await phase1.callKernel('opendesign_project_write', { ...project, action: 'update_meta', title: 'Final Lap' });
  const replay = await create({ requestId, params: { title: 'Star Racer' } });
  assert.deepEqual(JSON.parse(JSON.stringify(replay)), JSON.parse(JSON.stringify(created)));
  const current: any = await phase1.callKernel('opendesign_project_read', { ...project, action: 'get' });
  assert.equal(current.title, 'Final Lap');
  for (const changed of [{ title: 'Other' }, {}, { title: 'Star Racer', prompt: 'A different brief' }]) {
    await assert.rejects(create({ requestId, ...changed }), { status: 409 });
  }

  const untitled = await create({ requestId: 'kernel-game-no-title' });
  assert.equal(untitled.game.title, 'A racing game');
  assert.equal(Object.hasOwn(untitled, 'title'), false);
  const stored = JSON.parse(readFileSync(path.join(dir, 'games', untitled.game.id, 'game.json'), 'utf8'));
  assert.equal(stored.createRequest, '3aaa19ecfa9213170ee81cd36850e807', 'existing untitled creation fingerprint');
  const blank = await create({ requestId: 'kernel-game-no-title', title: ' ' });
  assert.equal(blank.game.id, untitled.game.id);
  assert.equal(Object.hasOwn(blank, 'title'), false);
});

test('OpenDesign single top-level Skill references serve Kernel v2 workflow resources and game create accepts flat fields', async t => {
  const { readWorkflowResource } = await import('../shared/workflow.ts');
  for (const [uri, expectedDoc] of [
    ['opendesign://workflow/game/start', 'skills/opendesign/references/game/start.md'],
    ['opendesign://workflow/design/start', 'skills/opendesign/references/design/start.md'],
    ['opendesign://workflow/motion/start', 'skills/opendesign/references/motion/start.md'],
    ['opendesign://workflow/media/start', 'skills/opendesign/references/media/start.md'],
  ] as const) {
    const res = await readWorkflowResource(uri, '/unused');
    const body = JSON.parse(res.text);
    assert.equal(body.documentId, expectedDoc);
    assert.equal(body.toolSurface, 'opendesign_v2');
    assert.doesNotMatch(body.content, /\bopenmotion_[a-z_]+\b/);
  }
  // L2 guides and Motion sub-workflows under opendesign:// carry Kernel v2 toolSurface + bridge hint.
  for (const uri of ['opendesign://workflow/game/wechat', 'opendesign://workflow/game/taptap', 'opendesign://workflow/director/start']) {
    const res = await readWorkflowResource(uri, '/unused');
    const body = JSON.parse(res.text);
    assert.equal(body.toolSurface, 'opendesign_v2', uri);
    assert.match(body.readNext, /Kernel v2 session: use the 15 opendesign_\* tools/, uri);
    assert.ok(Array.isArray(body.workflows) && body.workflows.includes('motion'), uri);
  }
  // Stale deleted inline chat button prose must not exist in WeChat workflow or L1 game guide.
  const wechatDoc = JSON.parse((await readWorkflowResource('opendesign://workflow/game/wechat', '/unused')).text);
  assert.doesNotMatch(wechatDoc.content, /Choose the \.key file under your message|panel on the right only shows the steps|QR code is shown under this message/i);
  assert.match(wechatDoc.content, /opendesign_publish\(target="wechat_minigame"/);
  // Xiaohongshu workflow Step 4 adaptation steps must use Kernel v2 tools with no raw openmotion_game_* calls.
  const xhsDoc = JSON.parse((await readWorkflowResource('opendesign://workflow/game/xiaohongshu', '/unused')).text);
  assert.equal(xhsDoc.documentId, 'skills/openmotion-game/references/xiaohongshu-minitool-publish.md');
  assert.equal(xhsDoc.toolSurface, 'opendesign_v2');
  const xhsWorkflowIdx = xhsDoc.content.indexOf('## Agent adaptation & submission prep workflow');
  assert.ok(xhsWorkflowIdx >= 0, 'expected Agent adaptation workflow section in xiaohongshu-minitool-publish.md');
  const xhsAdaptationSection = xhsDoc.content.slice(xhsWorkflowIdx);
  assert.match(xhsAdaptationSection, /opendesign_verify\(studio="game", verifier="validate"\)/);
  assert.match(xhsAdaptationSection, /opendesign_verify\(studio="game", verifier="playtest"\)/);
  assert.match(xhsAdaptationSection, /opendesign_project_write\(action="set_status", studio="game", status="ready"\)/);
  assert.doesNotMatch(xhsAdaptationSection, /\bopenmotion_game_[a-z_]+\b/);
  assert.doesNotMatch(xhsAdaptationSection, /\bopenmotion_[a-z_]+\b/);
  const legacyGame = JSON.parse((await readWorkflowResource('openmotion://workflow/game/start', '/unused')).text);
  assert.equal(legacyGame.documentId, 'skills/openmotion-game/SKILL.md');
  assert.equal(legacyGame.toolSurface, undefined);

  const dir = await mkdtemp(path.join(os.tmpdir(), 'od-game-title-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = new WorkspaceStore(dir);
  const phase1 = new Phase1Service(store, process.cwd(), {
    origin: () => 'http://127.0.0.1:4310',
    nativeUrl: id => `http://127.0.0.1:4310/projects/${id}`,
    openProject: async () => {},
    mutation: async fn => fn(),
    cancel: async () => false,
  });
  // Motion workflow catalog listing includes motion/start.
  const motionCatalog: any = await phase1.callKernel('opendesign_catalog', {
    kind: 'workflows',
    action: 'list',
    studio: 'motion',
  });
  assert.ok(motionCatalog.items.some((item: any) => item.id === 'motion/start'));

  const created: any = await phase1.callKernel('opendesign_project_write', {
    action: 'create',
    studio: 'game',
    title: 'Neon Parry Test',
    prompt: 'Portrait neon parry rhythm game',
    orientation: 'portrait',
  });
  assert.equal(created.studio, 'game');
  assert.equal(created.title, 'Neon Parry Test');
  const createdGameId = created.projectId ?? created.game?.id ?? created.id;
  assert.ok(createdGameId);

  // WeChat params.step="appid" returns wire-safe expectedSchema + availableActions 1-hop recovery.
  await assert.rejects(
    phase1.callKernel('opendesign_publish', {
      target: 'wechat_minigame',
      action: 'confirm',
      studio: 'game',
      projectId: createdGameId,
      params: { step: 'appid' },
    }),
    (err: any) =>
      err.code === 'INVALID_STEP'
      && /set_appid/.test(err.message)
      && Array.isArray(err.availableActions)
      && err.availableActions.includes('set_appid')
      && Array.isArray(err.expectedSchema?.confirm?.step),
  );
  // Top-level step="appid" validation error also includes 1-hop recovery hint from schema.description.
  await assert.rejects(
    phase1.callKernel('opendesign_publish', {
      target: 'wechat_minigame',
      action: 'confirm',
      studio: 'game',
      projectId: createdGameId,
      step: 'appid',
    }),
    (err: any) => err.code === 'INVALID_ARGUMENT' && /set_appid/.test(err.message),
  );

  // Flat playableAd=false and orientation updates propagate through opendesign_project_write(update_meta).
  const adDraft = await phase1.callKernel('opendesign_project_write', {
    action: 'create',
    studio: 'game',
    prompt: 'Idle cultivation progression game',
    orientation: 'portrait',
    playableAd: true,
    requestId: 'req-ad-draft-1',
  }) as any;
  const adDraftId = adDraft?.projectId ?? adDraft?.game?.id ?? adDraft?.id;
  assert.equal(adDraft?.game?.playableAd ?? adDraft?.playableAd, true);
  const updated = await phase1.callKernel('opendesign_project_write', {
    action: 'update_meta',
    studio: 'game',
    projectId: adDraftId,
    playableAd: false,
    orientation: 'landscape',
    genre: 'story',
    requestId: 'req-ad-clear-1',
  }) as any;
  assert.equal(updated.playableAd, false);
  assert.equal(updated.orientation, 'landscape');
  assert.equal(updated.genre, 'story');
});

test('ensureEditor safely preserves busy legacy daemon (HTTP 409) when opendesign_* is called', { skip: process.platform !== 'darwin' }, async t => {
  const { createServer } = await import('node:http');
  const { randomBytes } = await import('node:crypto');
  const { mkdir, realpath, writeFile } = await import('node:fs/promises');
  const { ensureEditor } = await import('../editor-runtime.ts');
  const data = await realpath(await mkdtemp(path.join(os.tmpdir(), 'od-busy-legacy-')));
  t.after(() => rm(data, { recursive: true, force: true }));
  const runtimeDir = path.join(data, '.editor-runtime');
  await mkdir(runtimeDir, { recursive: true, mode: 0o700 });
  const token = randomBytes(32).toString('hex');
  let shutdownAttempts = 0;
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/editor-api/health') {
      res.end(JSON.stringify({
        service: 'opendesign-editor',
        protocol: 1,
        version: '0.6.4',
        build: 'legacy-build',
        instanceId: 'legacy-busy-1',
        pid: process.pid,
        dataDirectory: data,
        mcp: { protocol: 1, tools: ['openmotion_get_project'] },
      }));
      return;
    }
    if (req.url === '/editor-api/shutdown') {
      shutdownAttempts += 1;
      res.writeHead(409);
      res.end(JSON.stringify({ error: 'Editor has active work' }));
      return;
    }
    res.writeHead(404);
    res.end('{}');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  });
  const port = (server.address() as { port: number }).port;
  await writeFile(path.join(runtimeDir, 'runtime.json'), JSON.stringify({
    service: 'opendesign-editor',
    protocol: 1,
    version: '0.6.4',
    build: 'legacy-build',
    instanceId: 'legacy-busy-1',
    pid: process.pid,
    dataDirectory: data,
    endpoint: `http://127.0.0.1:${port}/`,
    token,
  }), { mode: 0o600 });

  await assert.rejects(
    ensureEditor(data, 'opendesign_discover'),
    (err: any) => err.code === 'EDITOR_RUNTIME_INCOMPATIBLE' && /active work/i.test(err.message),
  );
  assert.equal(shutdownAttempts, 1, 'should attempt safe /editor-api/shutdown once and stop cleanly on HTTP 409');
});

test('ensureEditor waits for a delayed retired legacy daemon to remove runtime.json and starts v2 replacement', { skip: process.platform !== 'darwin' }, async t => {
  const { createServer } = await import('node:http');
  const { randomBytes } = await import('node:crypto');
  const { mkdir, realpath, writeFile } = await import('node:fs/promises');
  const { ensureEditor } = await import('../editor-runtime.ts');
  const data = await realpath(await mkdtemp(path.join(os.tmpdir(), 'od-retire-delayed-')));
  t.after(() => rm(data, { recursive: true, force: true }));
  const runtimeDir = path.join(data, '.editor-runtime');
  await mkdir(runtimeDir, { recursive: true, mode: 0o700 });
  const legacyToken = randomBytes(32).toString('hex');
  const v2Token = randomBytes(32).toString('hex');
  let shutdownAttempts = 0;
  let healthCallsAfterShutdown = 0;
  let startedCount = 0;
  let shutdownAccepted = false;

  const legacyServer = createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/editor-api/health') {
      if (shutdownAccepted) healthCallsAfterShutdown += 1;
      res.end(JSON.stringify({
        service: 'opendesign-editor',
        protocol: 1,
        version: '0.6.4',
        build: 'legacy-build',
        instanceId: 'legacy-idle-1',
        pid: process.pid,
        dataDirectory: data,
        mcp: { protocol: 1, tools: ['openmotion_get_project'] },
      }));
      return;
    }
    if (req.url === '/editor-api/shutdown') {
      shutdownAttempts += 1;
      shutdownAccepted = true;
      res.end(JSON.stringify({ stopping: true }));
      // Keep answering health for 300ms (multiple 100ms ensureEditor iterations) before removing runtime.json.
      setTimeout(() => {
        void rm(path.join(runtimeDir, 'runtime.json'), { force: true }).finally(() => {
          legacyServer.closeAllConnections();
          legacyServer.close();
        });
      }, 300);
      return;
    }
    res.writeHead(404);
    res.end('{}');
  });
  await new Promise<void>(resolve => legacyServer.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    legacyServer.closeAllConnections();
    await new Promise<void>(resolve => legacyServer.close(() => resolve()));
  });

  const v2Server = createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/editor-api/health') {
      res.end(JSON.stringify({
        service: 'opendesign-editor',
        protocol: 1,
        version: '0.6.5',
        build: 'v2-build',
        instanceId: 'v2-fresh-1',
        pid: process.pid,
        dataDirectory: data,
        mcp: phase1McpCapabilities,
      }));
      return;
    }
    res.writeHead(404);
    res.end('{}');
  });
  await new Promise<void>(resolve => v2Server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    v2Server.closeAllConnections();
    await new Promise<void>(resolve => v2Server.close(() => resolve()));
  });

  const legacyPort = (legacyServer.address() as { port: number }).port;
  const v2Port = (v2Server.address() as { port: number }).port;
  await writeFile(path.join(runtimeDir, 'runtime.json'), JSON.stringify({
    service: 'opendesign-editor',
    protocol: 1,
    version: '0.6.4',
    build: 'legacy-build',
    instanceId: 'legacy-idle-1',
    pid: process.pid,
    dataDirectory: data,
    endpoint: `http://127.0.0.1:${legacyPort}/`,
    token: legacyToken,
  }), { mode: 0o600 });

  const resolved = await ensureEditor(data, 'opendesign_discover', {
    retirementTimeoutMs: 3_000,
    startDaemon: async () => {
      startedCount += 1;
      await writeFile(path.join(runtimeDir, 'runtime.json'), JSON.stringify({
        service: 'opendesign-editor',
        protocol: 1,
        version: '0.6.5',
        build: 'v2-build',
        instanceId: 'v2-fresh-1',
        pid: process.pid,
        dataDirectory: data,
        endpoint: `http://127.0.0.1:${v2Port}/`,
        token: v2Token,
      }), { mode: 0o600 });
    },
  });

  assert.equal(resolved.instanceId, 'v2-fresh-1');
  assert.equal(shutdownAttempts, 1, 'should send /editor-api/shutdown only once');
  assert.ok(healthCallsAfterShutdown >= 1, 'must continue waiting across health polls while legacy daemon finishes exiting');
  assert.equal(startedCount, 1, 'should start the v2 replacement daemon once runtime.json disappears');
});

test('ensureEditor rejects with EDITOR_RUNTIME_INCOMPATIBLE if retired legacy daemon never exits before deadline', { skip: process.platform !== 'darwin' }, async t => {
  const { createServer } = await import('node:http');
  const { randomBytes } = await import('node:crypto');
  const { mkdir, realpath, writeFile } = await import('node:fs/promises');
  const { ensureEditor } = await import('../editor-runtime.ts');
  const data = await realpath(await mkdtemp(path.join(os.tmpdir(), 'od-retire-timeout-')));
  t.after(() => rm(data, { recursive: true, force: true }));
  const runtimeDir = path.join(data, '.editor-runtime');
  await mkdir(runtimeDir, { recursive: true, mode: 0o700 });
  const token = randomBytes(32).toString('hex');
  let shutdownAttempts = 0;

  const stuckServer = createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/editor-api/health') {
      res.end(JSON.stringify({
        service: 'opendesign-editor',
        protocol: 1,
        version: '0.6.4',
        build: 'legacy-build',
        instanceId: 'legacy-stuck-1',
        pid: process.pid,
        dataDirectory: data,
        mcp: { protocol: 1, tools: ['openmotion_get_project'] },
      }));
      return;
    }
    if (req.url === '/editor-api/shutdown') {
      shutdownAttempts += 1;
      res.end(JSON.stringify({ stopping: true }));
      return;
    }
    res.writeHead(404);
    res.end('{}');
  });
  await new Promise<void>(resolve => stuckServer.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    stuckServer.closeAllConnections();
    await new Promise<void>(resolve => stuckServer.close(() => resolve()));
  });

  const port = (stuckServer.address() as { port: number }).port;
  await writeFile(path.join(runtimeDir, 'runtime.json'), JSON.stringify({
    service: 'opendesign-editor',
    protocol: 1,
    version: '0.6.4',
    build: 'legacy-build',
    instanceId: 'legacy-stuck-1',
    pid: process.pid,
    dataDirectory: data,
    endpoint: `http://127.0.0.1:${port}/`,
    token,
  }), { mode: 0o600 });

  await assert.rejects(
    ensureEditor(data, 'opendesign_discover', { retirementTimeoutMs: 250 }),
    (err: any) => err?.code === 'EDITOR_RUNTIME_INCOMPATIBLE',
  );
  assert.equal(shutdownAttempts, 1);
});

test('Brand Kit read and write dispatch forward operation field cleanly', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'od-brandkit-dispatch-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = new WorkspaceStore(dir);
  const phase1 = new Phase1Service(store, process.cwd(), {
    origin: () => 'http://127.0.0.1:4310',
    nativeUrl: id => `http://127.0.0.1:4310/projects/${id}`,
    openProject: async () => {},
    mutation: async fn => fn(),
    cancel: async () => false,
  });

  const listed: any = await phase1.callKernel('opendesign_asset_read', { action: 'brand_kit_list' });
  assert.ok(Array.isArray(listed.kits), 'brand_kit_list should return kits array');

  await assert.rejects(
    phase1.callKernel('opendesign_asset_read', { action: 'brand_kit_get', kitId: 'missing-kit-id' }),
    (err: any) => !/Unknown Brand Kit operation/i.test(err?.message ?? ''),
    'brand_kit_get must invoke operation="get" rather than throwing Unknown Brand Kit operation',
  );

  await assert.rejects(
    phase1.callKernel('opendesign_asset_write', { action: 'brand_kit_write', requestId: 'bk-missing-op' }),
    (err: any) => err?.code === 'INVALID_ARGUMENT',
    'brand_kit_write without operation must fail with INVALID_ARGUMENT',
  );

  await assert.rejects(
    phase1.callKernel('opendesign_asset_write', {
      action: 'brand_kit_write',
      operation: 'edit',
      kitId: 'missing-kit-id',
      requestId: 'bk-edit-1',
      params: { name: 'Renamed' },
    }),
    (err: any) => !/Unknown Brand Kit operation/i.test(err?.message ?? ''),
    'brand_kit_write with top-level operation must invoke brandKitOperation with that operation',
  );
});

test('opendesign_file_write rejects deletes on game/motion and opendesign_file_read slices game files by offset/length', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'od-file-slice-deletes-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = new WorkspaceStore(dir);
  const phase1 = new Phase1Service(store, process.cwd(), {
    origin: () => 'http://127.0.0.1:4310',
    nativeUrl: id => `http://127.0.0.1:4310/projects/${id}`,
    openProject: async () => {},
    mutation: async fn => fn(),
    cancel: async () => false,
  });

  const createdGame: any = await phase1.callKernel('opendesign_project_write', {
    action: 'create',
    studio: 'game',
    title: 'Slice Test',
    prompt: 'Simple game for file slicing test',
  });
  const gameId = createdGame.id ?? createdGame.game?.id;

  await phase1.callKernel('opendesign_file_write', {
    action: 'write',
    studio: 'game',
    projectId: gameId,
    requestId: 'gw-1',
    files: [{ path: 'notes.txt', content: '0123456789abcdef' }],
  });

  // deletes on game must be explicitly rejected rather than silently dropped
  await assert.rejects(
    phase1.callKernel('opendesign_file_write', {
      action: 'write',
      studio: 'game',
      projectId: gameId,
      requestId: 'gw-del',
      files: [{ path: 'notes.txt', content: 'updated' }],
      deletes: ['old.js'],
    }),
    (err: any) => err?.code === 'UNSUPPORTED_FIELD',
  );

  // deletes on motion must also be explicitly rejected rather than silently dropped
  await assert.rejects(
    phase1.callKernel('opendesign_file_write', {
      action: 'write',
      studio: 'motion',
      projectId: 'm-1',
      requestId: 'mw-del',
      expectedRevision: 'a'.repeat(64),
      expectedVersionId: 'ver-1',
      files: [{ path: 'index.html', content: '<html/>' }],
      deletes: ['old.html'],
    }),
    (err: any) => err?.code === 'UNSUPPORTED_FIELD',
  );

  // offset/length on game file_read must return the requested slice
  const slice1: any = await phase1.callKernel('opendesign_file_read', {
    studio: 'game',
    projectId: gameId,
    path: 'notes.txt',
    offset: 4,
    length: 6,
  });
  assert.equal(slice1.content, '456789');
  assert.equal(slice1.offset, 4);
  assert.equal(slice1.bytes, 6);
  assert.equal(slice1.totalBytes, 16);
  assert.equal(slice1.nextOffset, 10);

  const slice2: any = await phase1.callKernel('opendesign_file_read', {
    studio: 'game',
    projectId: gameId,
    path: 'notes.txt',
    offset: 10,
    length: 100,
  });
  assert.equal(slice2.content, 'abcdef');
  assert.equal(slice2.nextOffset, null);
});

test('opendesign_publish(target="cloud_web") forwards studio/projectId to targetKind/targetId across game, motion, design, and preserves explicit overrides with 0 live cloud calls', async t => {
  const { writeFile } = await import('node:fs/promises');
  const { WebPublishService } = await import('../gateway/web-publish.ts');
  const { approvePublishCall } = await import('./publish-approval-fixture.ts');
  const { dispatchKernelTool: dispatch } = await import('../kernel-dispatcher.ts');
  const { dir, store, phase1 } = await createIsolatedService(t);

  const recordedCommands: Array<{ cmd: string; args: string[] }> = [];
  const catalogByProject = new Map<string, { schemaVersion: 1; revision: number; files: Array<Record<string, unknown>> }>();
  let versionCounter = 0;
  const mockAccount = {
    async readLocalSessionState() { return { signedIn: true, identity: 'kernel-publish-test' }; },
    async isSignedIn() { return true; },
    async listWorkspaces() {
      return [{
        workspaceId: 'ws_mock_1',
        workspaceName: 'Mock Workspace',
        workspaceType: 'personal' as const,
        workspaceMemberId: 'member_mock_1',
        role: 'owner',
        isDefault: true,
        memberStatus: 'active',
        lifecycleState: 'active',
      }];
    },
    async runWithEnv(args: string[]) {
      const cmd = args.slice(0, 2).join(' ');
      recordedCommands.push({ cmd, args: [...args] });
      if (cmd === 'team-projects ensure-private') return JSON.stringify({ projectId: args[2], ok: true });
      if (cmd === 'team-projects register-resource') return JSON.stringify({ ok: true });
      if (cmd === 'team-projects get') {
        const projectId = args[2];
        const state = catalogByProject.get(projectId) ?? { schemaVersion: 1 as const, revision: 0, files: [] };
        return JSON.stringify({
          projectId,
          workspaceId: 'ws_mock_1',
          ownerMemberId: 'member_mock_1',
          resourceId: `root-${projectId}`,
          metadata: state.revision > 0 || state.files.length > 0 ? { _commentFiles: state } : {},
        });
      }
      if (cmd === 'team-projects upsert') {
        const projectId = args[2];
        const metaIdx = args.indexOf('--metadata-json');
        const payload = JSON.parse(args[metaIdx + 1]) as {
          _commentFiles?: {
            resourceId: string;
            versionId: string;
            files: Array<Record<string, unknown>>;
          };
        };
        const current = catalogByProject.get(projectId) ?? { schemaVersion: 1 as const, revision: 0, files: [] };
        if (payload._commentFiles) {
          catalogByProject.set(projectId, {
            schemaVersion: 1,
            revision: current.revision + 1,
            files: payload._commentFiles.files.map(item => ({
              ...item,
              resourceId: payload._commentFiles!.resourceId,
              versionId: payload._commentFiles!.versionId,
            })),
          });
        }
        return JSON.stringify({ projectId, ok: true });
      }
      if (cmd === 'resource push') {
        versionCounter += 1;
        return JSON.stringify({ id: `ver_${versionCounter}` });
      }
      if (cmd === 'share publish') {
        const projectId = args[args.indexOf('--project-id') + 1];
        const slug = args[args.indexOf('--slug') + 1];
        const versionId = args[args.indexOf('--version-id') + 1];
        return JSON.stringify({
          status: 'published',
          slug,
          version: versionCounter,
          publishedAt: 1_700_100_000_000 + versionCounter,
          snapshot: { versionId },
          url: `https://open-design.app/artifact/${projectId}/${slug}`,
        });
      }
      if (cmd === 'share stop') return JSON.stringify({ status: 'stopped', slug: args[2] });
      if (cmd === 'share get') return JSON.stringify({ status: 'published' });
      throw new Error(`Unexpected mock account command: ${args.join(' ')}`);
    },
  };
  const mockWebPublishService = new WebPublishService(dir, mockAccount);

  const dispatchKernelTool: typeof dispatch = (phase, name, args, options) => {
    if (args.action !== 'publish' && args.action !== 'unpublish') return dispatch(phase, name, args, options);
    return approvePublishCall(
      params => dispatch(phase, name, { ...args, params }, options),
      args.params ?? {}, dir, 'kernel-publish-test',
    );
  };

  // 1. Game studio: publish -> status -> unpublish with top-level studio + projectId
  const createdGame: any = await phase1.callKernel('opendesign_project_write', {
    action: 'create',
    studio: 'game',
    title: 'Cloud Publish Game',
    prompt: 'Arcade space dodge game',
  });
  const gameId = createdGame.id ?? createdGame.game?.id;
  await phase1.callKernel('opendesign_file_write', {
    action: 'write',
    studio: 'game',
    projectId: gameId,
    requestId: 'pub-game-write-1',
    files: [{ path: 'index.html', content: '<!doctype html><html><body><canvas id="c"></canvas></body></html>' }],
  });

  const gamePub: any = await dispatchKernelTool(
    phase1,
    'opendesign_publish',
    { target: 'cloud_web', action: 'publish', studio: 'game', projectId: gameId, requestId: 'pub-game-1' },
    { webPublishService: mockWebPublishService },
  );
  assert.equal(gamePub.publication.targetKind, 'game');
  assert.equal(gamePub.publication.targetId, gameId);
  assert.equal(gamePub.publication.status, 'published');
  assert.match(gamePub.url, /^https:\/\/open-design\.app\/artifact\//);

  const gameStatus: any = await dispatchKernelTool(
    phase1,
    'opendesign_publish',
    { target: 'cloud_web', action: 'status', studio: 'game', projectId: gameId },
    { webPublishService: mockWebPublishService },
  );
  assert.equal(gameStatus.targetKind, 'game');
  assert.equal(gameStatus.targetId, gameId);
  assert.equal(gameStatus.active?.status, 'published');

  const gameUnpub: any = await dispatchKernelTool(
    phase1,
    'opendesign_publish',
    { target: 'cloud_web', action: 'unpublish', studio: 'game', projectId: gameId, requestId: 'unpub-game-1' },
    { webPublishService: mockWebPublishService },
  );
  assert.equal(gameUnpub.publication.status, 'stopped');

  // 2. Motion studio: publish -> status -> unpublish with top-level studio + projectId
  const createdMotion: any = await phase1.callKernel('opendesign_project_write', {
    action: 'create',
    studio: 'motion',
    requestId: 'pub-motion-create-1',
    projectType: 'natural_language',
    title: 'Cloud Publish Motion',
    requirements: 'Short opener animation',
  });
  const motionId = createdMotion.projectId;
  const motionPub: any = await dispatchKernelTool(
    phase1,
    'opendesign_publish',
    { target: 'cloud_web', action: 'publish', studio: 'motion', projectId: motionId, requestId: 'pub-motion-1' },
    { webPublishService: mockWebPublishService },
  );
  assert.equal(motionPub.publication.targetKind, 'motion');
  assert.equal(motionPub.publication.targetId, motionId);
  assert.equal(motionPub.publication.status, 'published');

  const motionStatus: any = await dispatchKernelTool(
    phase1,
    'opendesign_publish',
    { target: 'cloud_web', action: 'status', studio: 'motion', projectId: motionId },
    { webPublishService: mockWebPublishService },
  );
  assert.equal(motionStatus.targetKind, 'motion');
  assert.equal(motionStatus.active?.status, 'published');

  const motionUnpub: any = await dispatchKernelTool(
    phase1,
    'opendesign_publish',
    { target: 'cloud_web', action: 'unpublish', studio: 'motion', projectId: motionId, requestId: 'unpub-motion-1' },
    { webPublishService: mockWebPublishService },
  );
  assert.equal(motionUnpub.publication.status, 'stopped');

  // 3. Explicit params.targetKind / params.targetId override top-level studio / projectId
  const htmlFile = path.join(dir, 'standalone-override.html');
  await writeFile(htmlFile, '<!doctype html><html><body><h1>Standalone</h1></body></html>', 'utf8');
  const htmlPub: any = await dispatchKernelTool(
    phase1,
    'opendesign_publish',
    {
      target: 'cloud_web',
      action: 'publish',
      studio: 'game',
      projectId: gameId,
      requestId: 'pub-html-override-1',
      params: { targetKind: 'html', targetId: 'custom-html-override', sourcePath: htmlFile },
    },
    { webPublishService: mockWebPublishService },
  );
  assert.equal(htmlPub.publication.targetKind, 'html');
  assert.equal(htmlPub.publication.targetId, 'custom-html-override');

  // 4. Design studio always routes through the production dispatchDesignTool deploy pipeline even with injected webPublishService
  const createdDesign: any = await phase1.callKernel('opendesign_project_write', {
    action: 'create',
    studio: 'design',
    requestId: 'pub-design-create-1',
    scenario: 'prototype',
    title: 'Cloud Publish Design',
  });
  const designId = createdDesign.project.id;
  const designPub: any = await dispatchKernelTool(
    phase1,
    'opendesign_publish',
    { target: 'cloud_web', action: 'publish', studio: 'design', projectId: designId, requestId: 'pub-design-1' },
    { webPublishService: mockWebPublishService },
  );
  assert.equal('publication' in designPub, false, 'design publish must route through dispatchDesignTool deploy envelope, not raw WebPublishService');
  assert.equal(designPub.deployment.targetKind, 'design');
  assert.equal(designPub.deployment.targetId, designId);
  assert.equal(designPub.deployment.status, 'published');
  assert.match(designPub.url, /^https:\/\/open-design\.app\/artifact\//);

  const designStatus: any = await dispatchKernelTool(
    phase1,
    'opendesign_publish',
    { target: 'cloud_web', action: 'status', studio: 'design', projectId: designId },
    { webPublishService: mockWebPublishService },
  );
  assert.equal(designStatus.targetKind, 'design');
  assert.equal(designStatus.targetId, designId);
  assert.equal(designStatus.active?.status, 'published');

  const designUnpub: any = await dispatchKernelTool(
    phase1,
    'opendesign_publish',
    { target: 'cloud_web', action: 'unpublish', studio: 'design', projectId: designId, requestId: 'unpub-design-1' },
    { webPublishService: mockWebPublishService },
  );
  assert.equal(designUnpub.deployment.targetKind, 'design');
  assert.equal(designUnpub.deployment.targetId, designId);
  assert.equal(designUnpub.deployment.status, 'stopped');

  const listed: any = await dispatchKernelTool(
    phase1,
    'opendesign_publish',
    { target: 'cloud_web', action: 'list' },
    { webPublishService: mockWebPublishService },
  );
  assert.ok(listed.publications.length >= 4);
  assert.ok(recordedCommands.some(entry => entry.cmd === 'share publish'));
  assert.ok(recordedCommands.some(entry => entry.cmd === 'share stop'));
  void store;
});

test('opendesign_discover forwards modality/query/offset/limit/refresh on capabilities and modality on providers for settingsHandoff/upgrade parity', async t => {
  const { gatewayFor } = await import('../gateway/service.ts');
  const { store, phase1 } = await createIsolatedService(t);

  const gateway = gatewayFor(store);
  gateway.options.detect = async () => [
    { id: 'codex', label: 'Codex', installed: true, authenticated: true, imageGeneration: true, available: true, reason: 'fixture' },
  ];
  // Mock a signed-in Free account whose plan does not include media so modality-specific upgrades trigger cleanly.
  t.mock.method(gateway.account, 'summary', async () => ({
    state: 'signed-in' as const,
    plan: 'free' as const,
    billingUnavailable: false,
  }));
  t.mock.method(gateway.account, 'mediaModels', async () => []);
  t.mock.method(gateway.account, 'upgradeLink', async (entryId: string, meta?: { modality?: string }) => ({
    url: `https://open-design.ai/t/mock-${entryId}?modality=${meta?.modality ?? 'all'}`,
  }));

  // 1. Capabilities modality filter
  const audioCaps: any = await phase1.callKernel('opendesign_discover', {
    target: 'capabilities',
    action: 'list',
    modality: 'audio',
  });
  assert.ok(audioCaps.capabilities.length > 0);
  assert.ok(audioCaps.capabilities.every((cap: any) => cap.modality === 'audio'));
  assert.equal(audioCaps.settingsHandoff?.arguments?.entry, 'agent_media_upgrade_free');
  assert.match(audioCaps.upgrade?.url ?? '', /modality=audio/);

  // 2. Capabilities case-insensitive query filtering across id, title, summary, category, modality
  const bgCaps: any = await phase1.callKernel('opendesign_discover', {
    target: 'capabilities',
    action: 'list',
    query: 'BACKGROUND',
  });
  assert.ok(bgCaps.capabilities.some((cap: any) => cap.id === 'remove-background'));
  assert.ok(bgCaps.capabilities.length < 5);

  const categoryCaps: any = await phase1.callKernel('opendesign_discover', {
    target: 'capabilities',
    action: 'list',
    query: 'AUDIO-VOICE',
    offset: 1,
    limit: 2,
  });
  assert.equal(categoryCaps.offset, 1);
  assert.equal(categoryCaps.limit, 2);
  assert.equal(categoryCaps.capabilities.length, 2);
  assert.ok(categoryCaps.total >= 3);
  assert.ok(categoryCaps.capabilities.every((cap: any) => cap.category === 'audio-voice'));

  const emptyCaps: any = await phase1.callKernel('opendesign_discover', {
    target: 'capabilities',
    action: 'list',
    query: 'definitely-no-capability-matches-xyz',
  });
  assert.equal(emptyCaps.total, 0);
  assert.deepEqual(emptyCaps.capabilities, []);
  assert.equal(emptyCaps.hasMore, false);

  // 3. target="providers" forwards modality so audio/video/3d populate upgrade & settingsHandoff even when Codex image is available
  const imgProviders: any = await phase1.callKernel('opendesign_discover', {
    target: 'providers',
    modality: 'image',
  });
  assert.equal(imgProviders.upgrade, undefined);
  assert.equal(imgProviders.settingsHandoff?.arguments?.entry, undefined);

  const audioProviders: any = await phase1.callKernel('opendesign_discover', {
    target: 'providers',
    modality: 'audio',
  });
  assert.equal(audioProviders.settingsHandoff?.arguments?.entry, 'agent_media_upgrade_free');
  assert.match(audioProviders.upgrade?.url ?? '', /modality=audio/);

  const videoProviders: any = await phase1.callKernel('opendesign_discover', {
    target: 'providers',
    modality: 'video',
  });
  assert.equal(videoProviders.settingsHandoff?.arguments?.entry, 'agent_media_upgrade_free');
  assert.match(videoProviders.upgrade?.url ?? '', /modality=video/);

  const spatialProviders: any = await phase1.callKernel('opendesign_discover', {
    target: 'providers',
    modality: '3d',
  });
  assert.equal(spatialProviders.settingsHandoff?.arguments?.entry, 'agent_media_upgrade_free');
  assert.ok(typeof spatialProviders.upgrade?.url === 'string' && spatialProviders.upgrade.url.length > 0);
});

test('opendesign_project_read(studio="motion", workId) mirrors phase1 inline work reads and conflict checks', async t => {
  const { phase1 } = await createIsolatedService(t);

  const motionA: any = await phase1.callKernel('opendesign_project_write', {
    action: 'create',
    studio: 'motion',
    requestId: 'work-read-create-a',
    projectType: 'natural_language',
    title: 'Work Round Project A',
    requirements: 'Animated launch opener',
  });
  const motionB: any = await phase1.callKernel('opendesign_project_write', {
    action: 'create',
    studio: 'motion',
    requestId: 'work-read-create-b',
    projectType: 'natural_language',
    title: 'Work Round Project B',
    requirements: 'Second project',
  });

  const begun: any = await phase1.callKernel('opendesign_studio_action', {
    studio: 'motion',
    projectId: motionA.projectId,
    action: 'work_round',
    requestId: 'work-round-begin-1',
    params: { subAction: 'begin', mode: 'create' },
  });
  const workId = begun.inlineWork.id;
  assert.ok(workId);

  const workRead: any = await phase1.callKernel('opendesign_project_read', {
    action: 'get',
    studio: 'motion',
    projectId: motionA.projectId,
    workId,
  });
  assert.equal(workRead.studio, 'motion');
  assert.equal(workRead.projectId, motionA.projectId);
  assert.equal(workRead.inlineWork.id, workId);
  assert.equal(workRead.inlineWork.projectId, motionA.projectId);
  assert.equal(workRead.inlineWork.mode, 'create');

  // Combining workId with expectedRevision or exportJobId must fail with INVALID_ARGUMENT
  await assert.rejects(
    phase1.callKernel('opendesign_project_read', {
      action: 'get',
      studio: 'motion',
      projectId: motionA.projectId,
      workId,
      expectedRevision: motionA.revision,
    }),
    (err: any) => err?.code === 'INVALID_ARGUMENT' && err?.invalid_field === 'workId',
  );
  await assert.rejects(
    phase1.callKernel('opendesign_project_read', {
      action: 'get',
      studio: 'motion',
      projectId: motionA.projectId,
      workId,
      exportJobId: '00000000-0000-0000-0000-000000000001',
    }),
    (err: any) => err?.code === 'INVALID_ARGUMENT' && err?.invalid_field === 'workId',
  );

  // Reading Project A's workId under Project B must fail with WORK_NOT_FOUND
  await assert.rejects(
    phase1.callKernel('opendesign_project_read', {
      action: 'get',
      studio: 'motion',
      projectId: motionB.projectId,
      workId,
    }),
    /WORK_NOT_FOUND/,
  );

  // Mismatched sessionId must fail with PROJECT_SESSION_MISMATCH on both workId and standard project reads (matching Phase 1)
  await assert.rejects(
    phase1.callKernel('opendesign_project_read', {
      action: 'get',
      studio: 'motion',
      projectId: motionA.projectId,
      sessionId: motionB.sessionId,
      workId,
    }),
    /PROJECT_SESSION_MISMATCH/,
  );
  await assert.rejects(
    phase1.callKernel('opendesign_project_read', {
      action: 'get',
      studio: 'motion',
      projectId: motionA.projectId,
      sessionId: motionB.sessionId,
    }),
    /PROJECT_SESSION_MISMATCH/,
  );
  await assert.rejects(
    phase1.call('openmotion_get_project', {
      projectId: motionA.projectId,
      sessionId: motionB.sessionId,
      workId,
    }),
    /PROJECT_SESSION_MISMATCH/,
  );
  const v1WorkRead: any = await phase1.call('openmotion_get_project', {
    projectId: motionA.projectId,
    workId,
  });
  assert.equal(v1WorkRead.projectId, motionA.projectId);
  assert.equal(v1WorkRead.inlineWork.id, workId);
  assert.equal('studio' in v1WorkRead, false, 'legacy v1 openmotion_get_project must keep v1 envelope without studio');
});

test('opendesign_job_read & opendesign_job_write support Motion export listing and strictly isolate cross-project status and cancel', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'opendesign-job-iso-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = new WorkspaceStore(dir);
  const cancelCalls: Array<{ projectId: string; jobId: string }> = [];
  const phase1 = new Phase1Service(store, repoRoot, {
    origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: task => task(),
    cancel: async (projectId, jobId) => {
      cancelCalls.push({ projectId, jobId });
      return { id: jobId, projectId, state: 'cancelled' };
    },
  });

  const motionA: any = await phase1.callKernel('opendesign_project_write', {
    action: 'create',
    studio: 'motion',
    requestId: 'job-iso-create-a',
    projectType: 'natural_language',
    title: 'Export Project A',
    requirements: 'Project A video',
  });
  const motionB: any = await phase1.callKernel('opendesign_project_write', {
    action: 'create',
    studio: 'motion',
    requestId: 'job-iso-create-b',
    projectType: 'natural_language',
    title: 'Export Project B',
    requirements: 'Project B video',
  });

  const jobAId = '11111111-1111-4111-8111-111111111111';
  const jobB1Id = '22222222-2222-4222-8222-222222222221';
  const jobB2Id = '22222222-2222-4222-8222-222222222222';
  const now = Date.now();
  await store.saveJob({
    id: jobAId,
    projectId: motionA.projectId,
    versionId: motionA.currentVersionId,
    revision: motionA.revision,
    state: 'pending',
    stage: 'queued',
    createdAt: now - 3000,
    expiresAt: now + 600_000,
  });
  await store.saveJob({
    id: jobB1Id,
    projectId: motionB.projectId,
    versionId: motionB.currentVersionId,
    revision: motionB.revision,
    state: 'pending',
    stage: 'queued',
    createdAt: now - 2000,
    expiresAt: now + 600_000,
  });
  await store.saveJob({
    id: jobB2Id,
    projectId: motionB.projectId,
    versionId: motionB.currentVersionId,
    revision: motionB.revision,
    state: 'pending',
    stage: 'queued',
    createdAt: now - 1000,
    expiresAt: now + 600_000,
  });

  // 1. Listing Motion exports scoped to Project A returns only Project A's job
  const listA: any = await phase1.callKernel('opendesign_job_read', {
    action: 'list',
    studio: 'motion',
    projectId: motionA.projectId,
  });
  assert.equal(listA.kind, 'motion_export');
  assert.deepEqual(listA.jobs.map((j: any) => j.id), [jobAId]);

  // 2. Listing Motion exports across workspace (no projectId) respects newest-first order and limit
  const listAll: any = await phase1.callKernel('opendesign_job_read', {
    action: 'list',
    studio: 'motion',
    limit: 2,
  });
  assert.equal(listAll.kind, 'motion_export');
  assert.deepEqual(listAll.jobs.map((j: any) => j.id), [jobB2Id, jobB1Id]);

  // 3. Owner status succeeds
  const statusA: any = await phase1.callKernel('opendesign_job_read', {
    action: 'status',
    studio: 'motion',
    projectId: motionA.projectId,
    jobId: jobAId,
  });
  assert.equal(statusA.kind, 'motion_export');
  assert.equal(statusA.job.id, jobAId);

  // 4. Cross-project status (with or without explicit studio) MUST strictly fail with EXPORT_NOT_FOUND
  for (const args of [
    { action: 'status', studio: 'motion', projectId: motionB.projectId, jobId: jobAId },
    { action: 'status', projectId: motionB.projectId, jobId: jobAId },
  ]) {
    await assert.rejects(
      phase1.callKernel('opendesign_job_read', args),
      /EXPORT_NOT_FOUND/,
    );
  }

  // 5. Cross-project cancel (with or without explicit studio) MUST strictly fail with EXPORT_NOT_FOUND and execute 0 cancel calls
  for (const [idx, args] of [
    { action: 'cancel', studio: 'motion', projectId: motionB.projectId, jobId: jobAId, requestId: 'x-cancel-1' },
    { action: 'cancel', projectId: motionB.projectId, jobId: jobAId, requestId: 'x-cancel-2' },
  ].entries()) {
    await assert.rejects(
      phase1.callKernel('opendesign_job_write', args),
      /EXPORT_NOT_FOUND/,
      `cross-project cancel case ${idx} must fail with EXPORT_NOT_FOUND`,
    );
  }
  assert.equal(cancelCalls.length, 0, 'Cross-project cancel must never invoke backend cancel');

  // 6. Owner cancel succeeds cleanly
  const cancelled: any = await phase1.callKernel('opendesign_job_write', {
    action: 'cancel',
    studio: 'motion',
    projectId: motionA.projectId,
    jobId: jobAId,
    requestId: 'owner-cancel-1',
  });
  assert.equal(cancelled.projectId, motionA.projectId);
  assert.equal(cancelCalls.length, 1);
  assert.deepEqual(cancelCalls[0], { projectId: motionA.projectId, jobId: jobAId });
});

test('kernel catalogs cover texture downloads and source-only audio packs', async t => {
  const { store, phase1 } = await createIsolatedService(t);
  resetModelCatalogCacheForTests();
  const previousEnv = process.env.APP_PRISM_ASSETS_ENV;
  process.env.APP_PRISM_ASSETS_ENV = 'dev';
  t.after(() => {
    if (previousEnv === undefined) delete process.env.APP_PRISM_ASSETS_ENV;
    else process.env.APP_PRISM_ASSETS_ENV = previousEnv;
    resetModelCatalogCacheForTests();
  });
  const entries = [
    { kind: 'textures', assetType: 'texture', ids: ['red-brick', 'cobblestone'] },
    { kind: 'audio', assetType: 'audio', ids: ['interface-sounds', 'footsteps'] },
  ] as const;
  const textureUrl = 'https://dl.polyhaven.org/file/ph-assets/Textures/png/1k/red-brick.png';
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGP4DwQACfsD/fteaysAAAAASUVORK5CYII=', 'base64');
  const assets = entries.flatMap(({ assetType, ids }) => ids.map(id => ({
    id, name: id, categoryId: assetType, assetType, provider: 'kenney',
    license: 'CC0 1.0', sourceUrl: `https://kenney.nl/assets/${id}`,
    ...(id === 'red-brick' ? { downloadUrl: textureUrl, downloadable: true } : {}),
  })));
  t.mock.method(globalThis, 'fetch', async (input: string | URL) => {
    const url = new URL(input);
    if (url.href === textureUrl) return new Response(png);
    if (url.pathname.includes(GAME_ASSETS_RESOURCE_ID)) {
      return Response.json({
        resourceId: GAME_ASSETS_RESOURCE_ID, environment: 'dev', channel: 'default',
        publicationId: '846ae052-daaf-4983-886f-e24336a4a25a', defaultLocale: 'en',
        content: { en: { pageId: 'game-assets', assets } },
      });
    }
    return Response.json({ results: [] });
  });

  for (const { kind, assetType, ids } of entries) {
    const list: any = await phase1.callKernel('opendesign_catalog', { kind, action: 'list' });
    assert.deepEqual(list.models.map(({ id, dimension }) => [id, dimension]), ids.map(id => [`cms:${id}`, assetType]));
    const search: any = await phase1.callKernel('opendesign_catalog', { kind, action: 'search', query: ids[0] });
    assert.deepEqual(search.models.map(({ id }) => id), [`cms:${ids[0]}`]);
  }

  const { superAgentConversations } = await import('../gateway/super-agent.ts');
  const conversation = await superAgentConversations(store).create();
  const params = { conversationId: conversation.id };
  const acquired: any = await phase1.callKernel('opendesign_asset_write', {
    action: 'acquire_catalog', catalogId: 'cms:red-brick', dimension: 'texture', params,
  });
  assert.equal(acquired.artifact.kind, 'workspace-file');
  const savedFile = path.join(store.directory, 'super-agent', 'work', conversation.id, acquired.artifact.filePath);
  assert.deepEqual(readFileSync(savedFile), png);

  const audio: any = await phase1.callKernel('opendesign_catalog', { kind: 'audio', action: 'search', query: 'footsteps' });
  assert.equal(audio.models[0].downloadable, false);
  assert.equal(audio.models[0].sourceUrl, 'https://kenney.nl/assets/footsteps');
  await assert.rejects(phase1.callKernel('opendesign_catalog', {
    kind: 'audio', action: 'get', id: audio.models[0].id,
  }), /source-only.*sourceUrl/);
  await assert.rejects(phase1.callKernel('opendesign_asset_write', {
    action: 'acquire_catalog', catalogId: audio.models[0].id, dimension: 'audio', params,
  }), /CMS asset not directly downloadable/);
});

test('opendesign_catalog fixes workflow documentId round-trip, opendesign skill lookup, design referencePath without studio, game skills list, and motion templates search', async t => {
  const { designCatalog } = await import('../shared/design-catalog.ts');
  const { TemplateCatalog } = await import('../prism-templates.ts');
  const { dir, phase1 } = await createIsolatedService(t);

  // 1. workflows list -> documentId aligns with opendesignStartSkillByDomain and round-trips through workflows get
  const wfList: any = await phase1.callKernel('opendesign_catalog', {
    kind: 'workflows',
    action: 'list',
  });
  const byId = new Map<string, any>(wfList.items.map((item: any) => [item.id, item]));
  assert.equal(byId.get('game/start')?.documentId, 'skills/opendesign/references/game/start.md');
  assert.equal(byId.get('design/start')?.documentId, 'skills/opendesign/references/design/start.md');
  assert.equal(byId.get('motion/start')?.documentId, 'skills/opendesign/references/motion/start.md');
  assert.equal(byId.get('media/start')?.documentId, 'skills/opendesign/references/media/start.md');

  for (const item of [byId.get('game/start'), byId.get('design/start'), byId.get('motion/start'), byId.get('media/start'), byId.get('game/gates')]) {
    assert.ok(item, 'expected workflow item');
    const fetched: any = await phase1.callKernel('opendesign_catalog', {
      kind: 'workflows',
      action: 'get',
      id: item.documentId,
    });
    assert.equal(fetched.documentId, item.documentId);
    assert.ok(typeof fetched.content === 'string' && fetched.content.length > 50);
  }

  // 2. skills get for 'opendesign' succeeds offline and missing skill uses Kernel v2 error hints
  const opendesignSkill: any = await phase1.callKernel('opendesign_catalog', {
    kind: 'skills',
    action: 'get',
    id: 'opendesign',
  });
  assert.equal(opendesignSkill.id, 'opendesign');
  assert.equal(opendesignSkill.source, 'workflow');
  assert.match(opendesignSkill.instructions, /# OpenDesign/);

  await assert.rejects(
    phase1.callKernel('opendesign_catalog', { kind: 'skills', action: 'get', id: 'nonexistent-v2-skill' }),
    (err: any) =>
      err?.code === 'SKILL_NOT_FOUND'
      && /opendesign_catalog/.test(err.message)
      && /opendesign:\/\/workflow/.test(err.message)
      && !/openmotion_list_skills/.test(err.message),
  );

  // Legacy TemplateCatalog.skillDetail still preserves legacy hint when kernelMode is legacy
  const legacyCatalog = new TemplateCatalog(dir, { source: 'cms' });
  await assert.rejects(
    legacyCatalog.skillDetail('nonexistent-legacy-skill', { kernelMode: 'legacy' }),
    (err: any) => err?.code === 'SKILL_NOT_FOUND' && /openmotion_list_skills/.test(err.message),
  );

  // 3. skills get with referencePath when studio is omitted reads the Design skill reference (not SKILL.md)
  const dCat = designCatalog();
  const sampleDesignSkill = dCat.skills().map(s => dCat.skill(s.id)).find(d => d && d.references.length > 0)!;
  assert.ok(sampleDesignSkill, 'expected at least one design skill with references');
  const refPath = sampleDesignSkill.references[0];
  const expectedRefContent = dCat.skillReference(sampleDesignSkill.id, refPath);
  const fetchedRef: any = await phase1.callKernel('opendesign_catalog', {
    kind: 'skills',
    action: 'get',
    id: sampleDesignSkill.id,
    referencePath: refPath,
  });
  assert.equal(fetchedRef.studio, 'design');
  assert.equal(fetchedRef.id, sampleDesignSkill.id);
  assert.equal(fetchedRef.referencePath, refPath);
  assert.equal(fetchedRef.content, expectedRefContent);

  // 4. skills list with studio="game" returns Game-domain skills & workflows without dumping 157 Design skills
  const gameSkills: any = await phase1.callKernel('opendesign_catalog', {
    kind: 'skills',
    action: 'list',
    studio: 'game',
  });
  assert.equal(gameSkills.studio, 'game');
  assert.equal('design' in gameSkills, false, 'studio="game" must not dump Design skills');
  assert.equal('motion' in gameSkills, false, 'studio="game" must not dump Motion skills');
  assert.ok(gameSkills.skills.some((s: any) => s.id === 'opendesign'));
  assert.ok(gameSkills.skills.some((s: any) => s.id === 'openmotion-game'));
  assert.ok(gameSkills.workflows.some((w: any) => w.id === 'game/start'));

  // 5. templates search with studio="motion" applies query and limit filtering
  const motionSearch: any = await phase1.callKernel('opendesign_catalog', {
    kind: 'templates',
    action: 'search',
    studio: 'motion',
    query: 'product',
    limit: 2,
  });
  assert.equal(motionSearch.studio, 'motion');
  assert.ok(Array.isArray(motionSearch.templates));
  assert.ok(motionSearch.templates.length <= 2);
  assert.ok(motionSearch.total >= motionSearch.templates.length);
  assert.equal('indexPath' in motionSearch, false, 'motion templates search must return filtered templates, not raw indexPath');

  const motionMiss: any = await phase1.callKernel('opendesign_catalog', {
    kind: 'templates',
    action: 'search',
    studio: 'motion',
    query: 'unmatched-template-query-zzz-999',
    limit: 5,
  });
  assert.equal(motionMiss.total, 0);
  assert.deepEqual(motionMiss.templates, []);

  // 6. Truncated catalog lists return full un-truncated total and working cursor pagination
  const fullDesignSkills = dCat.skills();
  assert.ok(fullDesignSkills.length > 10);
  const designSkillsPage1: any = await phase1.callKernel('opendesign_catalog', {
    kind: 'skills',
    action: 'list',
    studio: 'design',
    limit: 5,
  });
  assert.equal(designSkillsPage1.total, fullDesignSkills.length);
  assert.equal(designSkillsPage1.skills.length, 5);
  assert.equal(designSkillsPage1.nextCursor, '5');
  const designSkillsPage2: any = await phase1.callKernel('opendesign_catalog', {
    kind: 'skills',
    action: 'list',
    studio: 'design',
    limit: 5,
    cursor: designSkillsPage1.nextCursor,
  });
  assert.equal(designSkillsPage2.total, fullDesignSkills.length);
  assert.equal(designSkillsPage2.skills.length, 5);
  assert.equal(designSkillsPage2.nextCursor, '10');
  assert.deepEqual(
    designSkillsPage2.skills.map((s: any) => s.id),
    fullDesignSkills.slice(5, 10).map(s => s.id),
  );

  const fullSystems = dCat.systems();
  assert.ok(fullSystems.length > 10);
  const systemsPage1: any = await phase1.callKernel('opendesign_catalog', {
    kind: 'design_systems',
    action: 'list',
    limit: 4,
  });
  assert.equal(systemsPage1.total, fullSystems.length);
  assert.equal(systemsPage1.systems.length, 4);
  assert.equal(systemsPage1.nextCursor, '4');
  const systemsPage2: any = await phase1.callKernel('opendesign_catalog', {
    kind: 'design_systems',
    action: 'list',
    limit: 4,
    cursor: systemsPage1.nextCursor,
  });
  assert.equal(systemsPage2.total, fullSystems.length);
  assert.equal(systemsPage2.systems.length, 4);
  assert.deepEqual(
    systemsPage2.systems.map((s: any) => s.id),
    fullSystems.slice(4, 8).map(s => s.id),
  );

  const gameSkillsPage1: any = await phase1.callKernel('opendesign_catalog', {
    kind: 'skills',
    action: 'list',
    studio: 'game',
    limit: 2,
  });
  assert.equal(gameSkillsPage1.total, gameSkills.skills.length);
  assert.equal(gameSkillsPage1.workflowsTotal, gameSkills.workflows.length);
  assert.equal(gameSkillsPage1.skills.length, 2);
  assert.ok(gameSkillsPage1.workflows.length <= 2);
  assert.equal(gameSkillsPage1.nextCursor, '2');
  const gameSkillsPage2: any = await phase1.callKernel('opendesign_catalog', {
    kind: 'skills',
    action: 'list',
    studio: 'game',
    limit: 2,
    cursor: gameSkillsPage1.nextCursor,
  });
  assert.equal(gameSkillsPage2.total, gameSkills.skills.length);
  assert.equal(gameSkillsPage2.workflowsTotal, gameSkills.workflows.length);
  assert.deepEqual(
    gameSkillsPage2.skills.map((s: any) => s.id),
    gameSkills.skills.slice(2, 4).map((s: any) => s.id),
  );

  const allSkillsTruncated: any = await phase1.callKernel('opendesign_catalog', {
    kind: 'skills',
    action: 'list',
    limit: 3,
  });
  assert.equal(allSkillsTruncated.design.length, 3);
  assert.equal(allSkillsTruncated.designTotal, fullDesignSkills.length);
  assert.equal(allSkillsTruncated.designNextCursor, '3');
  assert.equal(allSkillsTruncated.game.total, gameSkills.skills.length);
  assert.equal(allSkillsTruncated.game.workflowsTotal, gameSkills.workflows.length);
  assert.ok(allSkillsTruncated.game.skills.length <= 3);
  assert.ok(allSkillsTruncated.game.workflows.length <= 3);
});

test('OpenDesign Kernel v2 slims design catalog get responses and applies design systems server-side via acquire_catalog', async t => {
  const { phase1 } = await createIsolatedService(t);

  // 1. templates get omits raw entryContent by default, serving a file only when referencePath is requested.
  const tplSlim: any = await phase1.callKernel('opendesign_catalog', {
    studio: 'design',
    kind: 'templates',
    action: 'get',
    id: 'dashboard',
  });
  assert.equal(tplSlim.template.id, 'dashboard');
  assert.equal('dir' in tplSlim.template, false);
  assert.equal('entryContent' in tplSlim, false);
  assert.ok(Array.isArray(tplSlim.files) && tplSlim.files.some((f: any) => f.path === 'example.html' && f.size > 0));
  assert.match(tplSlim.hint, /templateId="dashboard"/);

  const tplExplicit: any = await phase1.callKernel('opendesign_catalog', {
    studio: 'design',
    kind: 'templates',
    action: 'get',
    id: 'dashboard',
    referencePath: 'example.html',
  });
  assert.equal(tplExplicit.referencePath, 'example.html');
  assert.match(tplExplicit.referenceContent, /<html|<!DOCTYPE/i);

  // 2. design_systems get omits raw tokensCss and full designMd by default, serving explicit referencePath only.
  const sysSlim: any = await phase1.callKernel('opendesign_catalog', {
    studio: 'design',
    kind: 'design_systems',
    action: 'get',
    id: 'stripe',
  });
  assert.equal(sysSlim.system.id, 'stripe');
  assert.equal('tokensCss' in sysSlim.system, false);
  assert.equal('designMd' in sysSlim.system, false);
  assert.deepEqual(sysSlim.system.files, ['DESIGN.md', 'tokens.css']);
  assert.ok(sysSlim.system.tokenSummary && sysSlim.system.tokenSummary.totalTokens > 0);
  assert.match(sysSlim.system.installHint, /design-system:stripe/);

  const sysTokens: any = await phase1.callKernel('opendesign_catalog', {
    studio: 'design',
    kind: 'design_systems',
    action: 'get',
    id: 'stripe',
    referencePath: 'tokens.css',
  });
  assert.equal(sysTokens.referencePath, 'tokens.css');
  assert.match(sysTokens.content, /:root/);

  // 3. acquire_catalog(catalogId="design-system:<id>", params={ projectId }) writes files directly on disk without echoing CSS/markdown.
  const created: any = await phase1.callKernel('opendesign_project_write', {
    studio: 'design',
    action: 'create',
    requestId: 'kernel-design-create-1',
    params: { scenario: 'prototype', title: 'Local Kernel Design' },
  });
  const projectId = created.project.id as string;
  const customHtml = '<!doctype html><html><head><title>Keep Me</title></head><body><main>Kernel Custom</main></body></html>';
  const written: any = await phase1.callKernel('opendesign_file_write', {
    studio: 'design',
    action: 'write',
    projectId,
    requestId: 'kernel-design-write-1',
    expectedRevision: created.project.revision,
    files: [{ path: 'index.html', content: customHtml }],
  });

  const applied: any = await phase1.callKernel('opendesign_asset_write', {
    action: 'acquire_catalog',
    catalogId: 'design-system:stripe',
    requestId: 'kernel-design-apply-1',
    params: { projectId, expectedRevision: written.project.revision },
  });
  assert.equal(applied.catalogId, 'design-system:stripe');
  assert.equal(applied.projectId, projectId);
  assert.equal(applied.designSystemId, 'stripe');
  assert.ok(applied.files.includes('DESIGN.md'));
  assert.ok(applied.files.includes('tokens.css'));
  assert.ok(applied.files.includes('index.html'));
  assert.equal(applied.linkedEntry, 'index.html');
  assert.ok(typeof applied.revision === 'string' && applied.revision.length > 0);
  assert.equal('tokensCss' in applied, false);
  assert.equal('designMd' in applied, false);
  assert.ok(JSON.stringify(applied).length < 1_000);

  const indexRead: any = await phase1.callKernel('opendesign_file_read', {
    studio: 'design',
    projectId,
    path: 'index.html',
  });
  assert.match(indexRead.content, /Kernel Custom/);
  assert.match(indexRead.content, /href="\.\/tokens\.css"/);

  const tokensRead: any = await phase1.callKernel('opendesign_file_read', {
    studio: 'design',
    projectId,
    path: 'tokens.css',
  });
  assert.match(tokensRead.content, /:root/);

  await assert.rejects(
    () => phase1.callKernel('opendesign_asset_write', {
      action: 'acquire_catalog',
      catalogId: 'design-system:stripe',
      params: {},
    }),
    /projectId/,
  );
});

test('opendesign://workflow/game/start matches gameStyles contract and single-player authoring constraint', async () => {
  const { readWorkflowResource } = await import('../shared/workflow.ts');
  const { gameStyles } = await import('../shared/game-contract.ts');
  const doc = JSON.parse((await readWorkflowResource('opendesign://workflow/game/start', '/unused')).text);
  for (const style of gameStyles) {
    assert.match(doc.content, new RegExp(`"${style}"`), `game/start should list valid style "${style}"`);
  }
  assert.doesNotMatch(doc.content, /style\??:\s*"2d"/i, 'game/start must not document invalid style "2d"');
  assert.doesNotMatch(doc.content, /multiplayer\?|explicitly requested multiplayer/i, 'game/start must not promise multiplayer authoring');
  assert.match(doc.content, /single-player only/i, 'game/start should state single-player authoring explicitly');
});

test('every opendesign://workflow/* resource adapts legacy tool names and URIs without mutating openmotion:// resources', async () => {
  const { createHash } = await import('node:crypto');
  const { readWorkflowResource, workflowResources, adaptWorkflowForOpendesignKernel } = await import('../shared/workflow.ts');
  const opendesignWorkflows = workflowResources('opendesign').filter(r => r.uri.startsWith('opendesign://workflow/'));
  assert.ok(opendesignWorkflows.length >= 80);

  const schemaByTool = new Map(
    [...OPENDESIGN_KERNEL_TOOLS, opendesignAutomationTool, opendesignShowVideoTool].map(tool => [tool.name, tool.inputSchema]),
  );
  const validKernelTools = new Set([
    ...OPENDESIGN_KERNEL_TOOLS.map(tool => tool.name),
    ...OPENDESIGN_OPTIONAL_EXTENSION_NAMES,
  ]);
  const studioScopedTools = new Set([
    'opendesign_project_read',
    'opendesign_project_write',
    'opendesign_file_read',
    'opendesign_file_write',
    'opendesign_verify',
    'opendesign_studio_action',
  ]);
  const targetScopedTools = new Set([
    'opendesign_present',
    'opendesign_publish',
    'opendesign_discover',
  ]);

  const parseTopLevelArgs = (argText: string) => {
    let s = argText.trim();
    if (s.startsWith('{')) {
      let depth = 0;
      let end = -1;
      for (let i = 0; i < s.length; i++) {
        if (s[i] === '{') depth++;
        else if (s[i] === '}') {
          depth--;
          if (depth === 0) { end = i; break; }
        }
      }
      s = end > 0 ? s.slice(1, end) : s.slice(1);
    }
    const entries: Array<{ key: string; literal?: string }> = [];
    let depth = 0;
    let start = 0;
    let quote: string | null = null;
    const parts: string[] = [];
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (quote) {
        if (ch === quote && s[i - 1] !== '\\') quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") { quote = ch; continue; }
      if (ch === '{' || ch === '[' || ch === '(') depth++;
      else if (ch === '}' || ch === ']' || ch === ')') depth = Math.max(0, depth - 1);
      else if (ch === ',' && depth === 0) {
        parts.push(s.slice(start, i).trim());
        start = i + 1;
      }
    }
    parts.push(s.slice(start).trim());
    for (const part of parts) {
      if (!part || part === '...') continue;
      const m = /^([a-zA-Z_][a-zA-Z0-9_]*)\??(?:\s*[=:]\s*"([^"]+)"|\s*[=:]|$)/.exec(part);
      if (m) entries.push({ key: m[1], ...(m[2] !== undefined ? { literal: m[2] } : {}) });
    }
    return entries;
  };

  for (const resource of opendesignWorkflows) {
    const res = await readWorkflowResource(resource.uri, '/unused');
    const body = JSON.parse(res.text);
    assert.equal(body.toolSurface, 'opendesign_v2', resource.uri);
    assert.equal(
      body.contentHash,
      createHash('sha256').update(body.content).digest('hex'),
      `${resource.uri} contentHash must match adapted content`,
    );
    const content = String(body.content ?? '');
    const readNext = String(body.readNext ?? '');
    assert.doesNotMatch(content, /\bopenmotion_[a-z0-9_*]+/, `${resource.uri} content leaked legacy tool`);
    assert.doesNotMatch(readNext, /\bopenmotion_[a-z0-9_*]+/, `${resource.uri} readNext leaked legacy tool`);
    assert.doesNotMatch(content, /\b(?:openmotion|opengame):\/\//i, `${resource.uri} content leaked legacy URI`);
    assert.doesNotMatch(readNext, /\b(?:openmotion|opengame):\/\//i, `${resource.uri} readNext leaked legacy URI`);
    for (const match of content.matchAll(/\b(opendesign_[a-z0-9_]+)\b/g)) {
      assert.ok(validKernelTools.has(match[1]), `${resource.uri} referenced non-existent Kernel v2 tool "${match[1]}"`);
    }
    for (const match of content.matchAll(/\b(opendesign_[a-z0-9_]+)\(([^)\n]{1,300})\)/g)) {
      const [, tool, args] = match;
      const schema = schemaByTool.get(tool) as { properties?: Record<string, { enum?: string[] }> } | undefined;
      if (!schema?.properties) continue;
      const entries = parseTopLevelArgs(args);
      const keys = entries.map(e => e.key);
      for (const entry of entries) {
        assert.ok(
          Object.hasOwn(schema.properties, entry.key),
          `${resource.uri} call ${tool}(${args}) has unknown top-level property "${entry.key}"`,
        );
        const propEnum = schema.properties[entry.key]?.enum;
        if (entry.literal && Array.isArray(propEnum) && !args.includes(`"${entry.literal}"|`)) {
          assert.ok(
            propEnum.includes(entry.literal),
            `${resource.uri} call ${tool}(${args}) has invalid ${entry.key}="${entry.literal}" (allowed: ${propEnum.join(', ')})`,
          );
        }
      }
      if (studioScopedTools.has(tool)) {
        assert.ok(keys.includes('studio'), `${resource.uri} studio-scoped call ${tool}(${args}) is missing studio`);
      }
      if (targetScopedTools.has(tool)) {
        assert.ok(keys.includes('target'), `${resource.uri} target-scoped call ${tool}(${args}) is missing target`);
      }
    }

    // Validate every documented JSON argument template (fenced and inline) against shipped Kernel v2 schemas.
    const sanitizePlaceholders = (val: unknown): unknown => {
      if (typeof val === 'string') {
        if (val === '<new-uuid>' || val === 'A' || val === 'A1' || val === 'B' || val === 'B1') {
          return '00000000-0000-4000-8000-000000000001';
        }
        return val.replace(/<[^>]+>/g, 'sample-id');
      }
      if (Array.isArray(val)) return val.map(sanitizePlaceholders);
      if (val && typeof val === 'object') {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
          if ((k === 'assetId' || k === 'versionId' || k === 'parentVersionId' || k === 'conversationId') && typeof v === 'string') {
            out[k] = '00000000-0000-4000-8000-000000000001';
          } else {
            out[k] = sanitizePlaceholders(v);
          }
        }
        return out;
      }
      return val;
    };
    const jsonCandidates = [
      ...[...content.matchAll(/```json\n([\s\S]*?)```/g)].map(m => m[1].trim()),
      ...[...content.matchAll(/`(\{[^`\n]+\})`/g)].map(m => m[1].trim()),
    ];
    for (const raw of jsonCandidates) {
      let parsed: unknown;
      try { parsed = JSON.parse(raw); } catch { continue; }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      const obj = parsed as Record<string, unknown>;
      assert.ok(
        !['generate', 'models', 'inspect', 'transcript', 'search_models', 'browse_models', 'acquire_model'].includes(String(obj.action ?? '')),
        `${resource.uri} leaked legacy action="${String(obj.action)}" in JSON template: ${raw.slice(0, 120)}`,
      );
      let targetTool: string | null = null;
      let targetArgs: unknown = obj;
      if (typeof obj.tool === 'string' && obj.arguments && typeof obj.arguments === 'object') {
        targetTool = obj.tool;
        targetArgs = obj.arguments;
      } else if ('requestId' in obj && ('model' in obj || 'capabilityId' in obj)) {
        targetTool = 'opendesign_capability_run';
      } else if (typeof obj.target === 'string' && ['studios', 'capabilities', 'providers', 'models', 'automation', 'workspace'].includes(obj.target)) {
        targetTool = 'opendesign_discover';
      } else if (typeof obj.kind === 'string' && ['templates', 'skills', 'design_systems', 'models_2d', 'models_3d', 'textures', 'audio', 'workflows', 'community'].includes(obj.kind)) {
        targetTool = 'opendesign_catalog';
      } else if (obj.action === 'status' && 'jobId' in obj) {
        targetTool = 'opendesign_job_read';
      }
      if (!targetTool) continue;
      const toolSchema = schemaByTool.get(targetTool);
      assert.ok(toolSchema, `${resource.uri} JSON template references unknown tool ${targetTool}`);
      assert.doesNotThrow(
        () => validateInput(toolSchema as any, sanitizePlaceholders(targetArgs)),
        `${resource.uri} JSON template failed ${targetTool} validateInput: ${raw.slice(0, 140)}`,
      );
    }
  }

  // Targeted semantic adaptation checks across studios and multi-purpose legacy tools.
  const v2Flow = JSON.parse((await readWorkflowResource('opendesign://workflow/game/flow', '/unused')).text);
  assert.match(v2Flow.content, /\{"tool":"opendesign_project_write","arguments":\{"action":"create","studio":"game",/);
  assert.match(v2Flow.content, /opendesign_project_write\(action="set_status", studio="game", status="ready"\)/);
  assert.match(v2Flow.content, /opendesign_publish\(target="cloud_web", action="publish", studio="game"\)/);
  assert.match(v2Flow.content, /opendesign_studio_action\(studio="game", action="trailer"\)` \(`params: \{ subAction: "start" \| "status" \}`\)/);
  const legacyFlow = JSON.parse((await readWorkflowResource('openmotion://workflow/game/flow', '/unused')).text);
  assert.match(legacyFlow.content, /"tool":"openmotion_game_create"/);
  assert.equal(legacyFlow.toolSurface, undefined);

  const v2Native = JSON.parse((await readWorkflowResource('opendesign://workflow/production/native', '/unused')).text);
  assert.match(v2Native.content, /opendesign_file_read\(\{studio:"motion",projectId,path,offset,length\}\)/);
  assert.match(v2Native.content, /opendesign_present\(\{target:"artifact",studio:"motion",projectId\}\)/);
  assert.match(v2Native.content, /opendesign_studio_action\(\{studio:"motion",action:"export",projectId,requestId,params:\{subAction:"request",versionId,expectedRevision,audio\}\}\)/);
  assert.match(v2Native.content, /opendesign_file_write\(\{action:"import_asset",studio:"motion",projectId,requestId,expectedRevision,expectedVersionId,items:/);

  const v2DesignExport = JSON.parse((await readWorkflowResource('opendesign://workflow/design/export', '/unused')).text);
  assert.match(v2DesignExport.content, /opendesign_studio_action\(studio="design", action="export"\)/);
  assert.match(v2DesignExport.content, /opendesign_studio_action\(studio="design", action="import"\)/);
  assert.match(v2DesignExport.content, /opendesign_studio_action\(studio="design", action="open_in"\)/);

  for (const providerUri of [
    'opendesign://workflow/media/fal',
    'opendesign://workflow/media/account',
    'opendesign://workflow/media/compatible',
    'opendesign://workflow/media/atlascloud',
    'opendesign://workflow/media/codex',
  ]) {
    const providerDoc = JSON.parse((await readWorkflowResource(providerUri, '/unused')).text);
    assert.doesNotMatch(providerDoc.content, /\{"action":"generate","requestId":/, providerUri);
    assert.doesNotMatch(providerDoc.content, /\{"action":"models",/, providerUri);
  }
  const v2Compatible = JSON.parse((await readWorkflowResource('opendesign://workflow/media/compatible', '/unused')).text);
  assert.match(v2Compatible.content, /\{"target":"capabilities","action":"list","modality":"audio"\}/);
  assert.match(v2Compatible.content, /\{"capabilityId":"asr-transcribe","projectId":/);
  const v2Audio = JSON.parse((await readWorkflowResource('opendesign://workflow/game/audio', '/unused')).text);
  assert.match(v2Audio.content, /\{"target":"providers","modality":"audio"\}/);

  const v2Sourcing = JSON.parse((await readWorkflowResource('opendesign://workflow/game/sourcing', '/unused')).text);
  assert.match(v2Sourcing.content, /opendesign_catalog\(kind="models_2d"\|"models_3d"\|"textures"\|"audio", action="search"\|"list"\)/);
  assert.match(v2Sourcing.content, /\{"kind":"models_3d","action":"search","query":"low-poly lighthouse"\}/);
  assert.match(v2Sourcing.content, /\{"kind":"models_3d","action":"list","query":"lighthouse"\}/);
  assert.match(v2Sourcing.content, /opendesign_asset_write\(action="acquire_catalog"/);

  const v2Jobs = JSON.parse((await readWorkflowResource('opendesign://workflow/media/jobs', '/unused')).text);
  assert.match(v2Jobs.content, /`opendesign_present` \(`target: "workspace_surface", surface: "providers"`/);
  assert.doesNotMatch(v2Jobs.content, /`opendesign_capability_run` \(`action: "run"/);

  const v2Taptap = JSON.parse((await readWorkflowResource('opendesign://workflow/game/taptap', '/unused')).text);
  assert.match(v2Taptap.content, /opendesign_present\(target: "workspace_surface", surface: "providers", entry: "agent_media_upgrade_free"\)/);
  assert.match(v2Taptap.content, /opendesign_asset_write\(action="import", sourcePath=/);

  const v2Wechat = JSON.parse((await readWorkflowResource('opendesign://workflow/game/wechat', '/unused')).text);
  assert.match(v2Wechat.content, /### Tool mapping \(Kernel v2\)/);
  assert.doesNotMatch(v2Wechat.content, /Legacy \(`openmotion_\*`\)/);
  const legacyWechat = JSON.parse((await readWorkflowResource('openmotion://workflow/game/wechat', '/unused')).text);
  assert.match(legacyWechat.content, /Legacy \(`openmotion_\*`\)/);

  // Empty-arguments JSON produces valid JSON without a trailing comma, and unknown legacy tools fail fast.
  assert.deepEqual(
    JSON.parse(adaptWorkflowForOpendesignKernel('{"tool":"openmotion_game_create","arguments":{}}')),
    { tool: 'opendesign_project_write', arguments: { action: 'create', studio: 'game' } },
  );
  assert.throws(
    () => adaptWorkflowForOpendesignKernel('Call openmotion_nonexistent_tool next.'),
    /Unmapped legacy workflow tool/,
  );
});

test('kernel-dispatcher routes studio="tv" across discover, project_read, verify, job_read/write, and present', async t => {
  const { dispatchKernelTool } = await import('../kernel-dispatcher.ts');
  const { computeTvQuoteFingerprint } = await import('../gateway/pilot/pilot-tv-kernel.ts');
  const { phase1 } = await createIsolatedService(t);

  const graph = {
    aspectRatio: '9:16',
    nodes: [
      { id: 'n1', type: 'script', data: { prompt: 'Opening scene' } },
      { id: 'n2', type: 'image', data: { prompt: 'Key visual', aspectRatio: '9:16', model: 'nano-banana-3' } },
    ],
    edges: [{ id: 'e1', source: 'n1', target: 'n2' }],
  };
  const jobState: Record<string, string> = { 'job-tv-1': 'queued' };
  const tvPort: import('../gateway/pilot/pilot-tv-kernel.ts').PilotTvPort = {
    async listProjects() {
      return { projects: [{ projectId: 'p1', canvasId: 'c1', name: 'Demo', revision: '2', nodeCount: 2, edgeCount: 1, embedPath: '/opentv-app/projects/p1/canvas/c1?cloud=1&embed=studio' }] };
    },
    async getCanvas() {
      return { projectId: 'p1', canvasId: 'c1', name: 'Demo', revision: '2', aspectRatio: '9:16', graph, embedPath: '/opentv-app/projects/p1/canvas/c1?cloud=1&embed=studio' };
    },
    async createProject(_a, input) {
      return { projectId: 'p1', canvasId: 'c1', name: input.name, revision: '1', embedPath: '/opentv-app/projects/p1/canvas/c1?cloud=1&embed=studio' };
    },
    async authorCanvas(_a, input) {
      return { requestId: input.requestId, projectId: 'p1', canvasId: 'c1', revision: '3', nodeCount: 2, edgeCount: 1, embedPath: '/opentv-app/projects/p1/canvas/c1?cloud=1&embed=studio', graph };
    },
    async previewQuote(_a, input) {
      const fp = computeTvQuoteFingerprint({ projectId: 'p1', canvasId: 'c1', expectedRevision: '2', batchId: input.batchId, graph });
      return { quoteId: `${fp}sig`, inputFingerprint: fp, baselineCost: '50', retakeCap: '10', confirmed: false, canvasId: 'c1', expectedRevision: '2', batchId: input.batchId };
    },
    async getQuoteStatus() {
      return null;
    },
    async executeStageProduce() {
      throw new Error('must not be called without confirmation');
    },
    async listJobs() {
      return { jobs: [{ jobId: 'job-tv-1', runId: 'run-1', projectId: 'p1', canvasId: 'c1', status: jobState['job-tv-1'] }] };
    },
    async getJob(_a, input) {
      return { jobId: input.jobId, runId: 'run-1', projectId: 'p1', canvasId: 'c1', status: jobState[input.jobId] ?? 'queued' };
    },
    async cancelJob(_a, input) {
      jobState[input.jobId] = 'cancelled';
      return { jobId: input.jobId, runId: 'run-1', projectId: 'p1', canvasId: 'c1', status: 'cancelled' };
    },
  };

  const discoverTv = (await dispatchKernelTool(phase1, 'opendesign_discover', { target: 'studios', action: 'describe', id: 'tv' }, { tvPort })) as Record<string, any>;
  assert.equal(discoverTv.id, 'tv');
  assert.equal(discoverTv.actions.length, 6);
  assert.equal(discoverTv.verifiers.length, 2);

  const readOneHop = (await dispatchKernelTool(phase1, 'opendesign_project_read', { action: 'get', studio: 'tv', projectId: 'p1', nodeId: 'n2' }, { tvPort })) as Record<string, any>;
  assert.equal(readOneHop.view, 'one_hop');
  assert.equal(readOneHop.neighbors.length, 1);

  const verified = (await dispatchKernelTool(phase1, 'opendesign_verify', { studio: 'tv', projectId: 'p1', verifier: 'canvas_audit' }, { tvPort })) as Record<string, any>;
  assert.equal(verified.passed, true);

  const jobRead = (await dispatchKernelTool(phase1, 'opendesign_job_read', { studio: 'tv', action: 'status', jobId: 'job-tv-1' }, { tvPort })) as Record<string, any>;
  assert.equal(jobRead.job.status, 'queued');

  const jobCancel = (await dispatchKernelTool(phase1, 'opendesign_job_write', { studio: 'tv', action: 'cancel', jobId: 'job-tv-1', requestId: 'req-c1' }, { tvPort })) as Record<string, any>;
  assert.equal(jobCancel.job.status, 'cancelled');

  const presented = (await dispatchKernelTool(phase1, 'opendesign_present', { target: 'artifact', studio: 'tv', projectId: 'p1' }, { tvPort })) as Record<string, any>;
  assert.equal(presented.artifact.kind, 'web');
  assert.match(presented.previewUrl, /\/opentv-app\/projects\/p1\/canvas\/c1\?cloud=1&embed=studio$/);
});

test('OPEND-9271: opendesign_capability_run description and capability validation messages guide reference-image, audio prompt, and output schema usage within Kernel gates', async () => {
  const { defaultCapabilities, checkCapabilityGenerateInput } = await import('../shared/capability-registry.ts');
  const capRun = OPENDESIGN_KERNEL_TOOLS.find(t => t.name === 'opendesign_capability_run');
  assert.ok(capRun);
  assert.match(capRun.description, /image-edit/i);
  assert.match(capRun.description, /sound-effects\/music.*top-level prompt/i);
  assert.match(capRun.description, /parameters\.text/i);
  assert.match(capRun.description, /output:\{aspect_ratio,resolution\}/i);

  // Must remain well inside Kernel gate limits.
  const gates = evaluateKernelGates(OPENDESIGN_KERNEL_TOOLS, kernelInstructions());
  assert.equal(gates.ok, true, JSON.stringify(gates.violations));

  // Missing prompt on sound-effects / music gives actionable top-level prompt guidance (not parameters.text).
  const sfxCap = defaultCapabilities.find(c => c.id === 'sound-effects')!;
  const musicCap = defaultCapabilities.find(c => c.id === 'music')!;
  assert.throws(
    () => checkCapabilityGenerateInput(sfxCap, { prompt: '   ' }, 'mcp'),
    /prompt is required for capability sound-effects.*top-level prompt.*parameters\.text/i,
  );
  assert.throws(
    () => checkCapabilityGenerateInput(musicCap, { prompt: '' }, 'mcp'),
    /prompt is required for capability music.*top-level prompt.*parameters\.text/i,
  );
});
