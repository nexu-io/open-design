import { TurnTiming } from '../gateway/super-agent-timing.ts';
import { classifyRenderFailure } from '../shared/render-failure.ts';
import test from 'node:test';
import { legacyToolName } from '../shared/public-names.mjs';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createTracker, deviceContext, validProperties } from '../tracking/core.ts';
import { createNodeTracking, createPosthogSender, createTracertSender, loadIdentity, parsePosthogEndpoint, parseTracertEndpoint, TRACERT_EVENT_BYTES } from '../tracking/node.ts';
import { APP_COMMIT, normalizeAppCommit, resolveAppCommit, resolveFullAppCommit } from '../shared/build-info.ts';
import { buildUnifiedAiGenerationEvent, deliverSessionEventsInChunks, loadSessionTrackingContext } from '../shared/session-trace-common.ts';
import { omEvents, studioEvents, superAgentFeedbackReasons } from '../tracking/events.ts';
import { SUPER_AGENT_FEEDBACK_REASONS } from '../shared/super-agent.ts';
import { assetActions, gameResultStatusIsLifecycle, gameToolFields, superAgentError, superAgentErrorAttribution, superAgentErrorCodes, superAgentErrorSignature, superAgentFailedStages, toolFailureFields, toolInputFields, webLoginStages } from '../tracking/tool-fields.ts';
import { closeTracking, createAppTracking, resolvePosthogConfig, resolveTracertConfig, saveTrackingPreference, trackingError } from '../shared/tracking.ts';
import { Phase1Service } from '../phase1.ts';
import { cancelExport, renderNext, technicalCheckResult, trackExportTerminal } from '../server.ts';
import { TaskLedger } from '../tracking/task-ledger.ts';
import { pluginRoot } from '../hyperframes.ts';
import { fixture } from './fixtures.ts';
import { phase1Tools, validateInput } from '../shared/phase1-tools.ts';
import { toolNames } from '../tracking/events.ts';
import { identifyHost } from '../tracking/host.ts';
import { transport } from './http.ts';
import { mcpHttpFor } from '../gateway/mcp-http.ts';
import type { PendingEvent } from '../tracking/core.ts';

function packet(): PendingEvent {
  return { event: 'ui_click', event_id: crypto.randomUUID(), occurred_at: new Date().toISOString(), entrypoint: 'studio',
    ...deviceContext(), properties: { page_name: 'home', area: 'workspace', element: 'new_creation' } };
}
const core = (send: Parameters<typeof createTracker>[0]['send'], maxQueue = 64) =>
  createTracker({ registry: omEvents, entrypoint: 'mcp', enabled: true, flushIntervalMs: 0, maxQueue, send });

async function withTelemetryEnvUnlocked<T>(fn: () => Promise<T>): Promise<T> {
  const prevTelemetry = process.env.APP_TELEMETRY;
  const prevDnt = process.env.DO_NOT_TRACK;
  delete process.env.APP_TELEMETRY;
  delete process.env.DO_NOT_TRACK;
  try {
    return await fn();
  } finally {
    if (prevTelemetry === undefined) delete process.env.APP_TELEMETRY;
    else process.env.APP_TELEMETRY = prevTelemetry;
    if (prevDnt === undefined) delete process.env.DO_NOT_TRACK;
    else process.env.DO_NOT_TRACK = prevDnt;
  }
}

test('Studio event types reject Node-only events and invalid semantic fields', () => {
  execFileSync(process.execPath, [path.join(pluginRoot, 'node_modules/typescript/bin/tsc'),
    '--noEmit', '--strict', '--allowImportingTsExtensions', '--module', 'ESNext', '--moduleResolution', 'Bundler',
    '--target', 'ES2022', '--lib', 'ES2023,DOM', '--skipLibCheck', path.join(pluginRoot, 'tests/tracking-types.ts')],
  { cwd: pluginRoot, stdio: 'pipe' });
});

test('Motion editor events admit only closed categories, bounded project identities and bounded counts', () => {
  const projectId = crypto.randomUUID(), exportId = crypto.randomUUID();
  const settings = { origin: 'export_panel', format: 'mp4', quality: 'standard', resolution: '1080p', fps: '30' };
  const valid: Array<[string, Record<string, unknown>]> = [
    ['studio_edit_result', { outcome: 'success', edit_kind: 'move', surface: 'canvas', project_id: 'project' }],
    ['studio_load_result', { load_id: exportId, outcome: 'success', duration_ms: 10, embedded: false, project_scope: 'default' }],
    ['ui_click', { page_name: 'studio', area: 'header', element: 'export', interaction_method: 'pointer', project_scope: 'managed', project_id: projectId }],
    ['ui_click', { page_name: 'studio', area: 'project_drawer', element: 'language_change', option: 'pt-BR' }],
    ['ui_click', { page_name: 'studio', area: 'settings', element: 'theme_toggle', option: 'dark', interaction_method: 'pointer' }],
    ['studio_export_request_result', { export_id: exportId, outcome: 'rejected', ...settings, error_code: 'FFMPEG_MISSING' }],
    ['studio_export_result', { export_id: exportId, job_state: 'failed', duration_ms: 1200, ...settings, error_code: 'RENDER_FAILED', project_id: projectId }],
    ['studio_notice_shown', { notice: 'ffmpeg_missing' }],
    ['studio_edit_result', { outcome: 'success', edit_kind: 'timeline_trim', surface: 'timeline', project_scope: 'managed', project_id: projectId }],
    ['studio_edit_result', { outcome: 'failure', edit_kind: 'other', surface: 'other', error_code: 'CONFLICT' }],
    ['studio_history_step_result', { action: 'redo', outcome: 'unavailable', interaction_method: 'keyboard' }],
    ['studio_asset_import_result', { outcome: 'partial', entry_point: 'assets_drop', requested_count: 3, added_count: 2, failed_count: 1, error_category: 'too_large' }],
    ['studio_export_request_result', { export_id: exportId, outcome: 'unknown', ...settings, error_code: 'INVALID_RESPONSE' }],
    ['studio_asset_import_result', { outcome: 'unknown', entry_point: 'assets_button', requested_count: 3, added_count: 0, failed_count: 0, unknown_count: 2, pending_count: 1 }],
  ];
  for (const [event, properties] of valid) {
    assert.equal(validProperties(studioEvents, event, properties), true, event);
    // Every new event is Studio-produced and so admitted by the browser ingress registry.
    assert.deepEqual((omEvents as Record<string, { producers: readonly string[] }>)[event].producers, ['studio'], event);
  }
  const invalid: Array<[string, Record<string, unknown>]> = [
    ['studio_edit_result', { outcome: 'success', edit_kind: 'move', surface: 'canvas', project_id: 'a-private-project-title' }],
    ['studio_edit_result', { outcome: 'success', edit_kind: 'move', surface: 'canvas', project_name: 'Launch film' }],
    ['studio_edit_result', { outcome: 'success', edit_kind: 'Edit layer style', surface: 'canvas' }],
    ['studio_edit_result', { outcome: 'success', edit_kind: 'move' }],
    ['studio_export_request_result', { export_id: exportId, outcome: 'accepted', ...settings, composition: 'scenes/intro.html' }],
    ['studio_export_request_result', { export_id: 'demo_2026-11-10_10-00-00', outcome: 'accepted', ...settings }],
    ['studio_export_request_result', { export_id: exportId, outcome: 'rejected', ...settings, error_code: 'ENOENT /srv/a/b' }],
    ['studio_export_result', { export_id: exportId, job_state: 'completed', duration_ms: 1, ...settings, filename: 'out.mp4' }],
    ['studio_export_result', { export_id: exportId, job_state: 'completed', duration_ms: 1, ...settings, fps: 30 }],
    ['studio_asset_import_result', { outcome: 'failure', entry_point: 'assets_button', requested_count: 1, added_count: 0, failed_count: 1, error_category: 'clip.mov too large' }],
    ['studio_asset_import_result', { outcome: 'success', entry_point: 'assets_button', requested_count: -1, added_count: 0, failed_count: 0 }],
    ['studio_history_step_result', { action: 'undo', outcome: 'success', label: 'Undid: Move Title' }],
    ['studio_notice_shown', { notice: 'ffmpeg_missing', command: 'brew install ffmpeg' }],
    ['ui_click', { page_name: 'studio', area: 'header', element: 'export', option: 'My private folder' }],
    ['ui_click', { page_name: 'studio', area: 'assets', element: 'asset_search', query: 'invoice' }],
  ];
  for (const [event, properties] of invalid) assert.equal(validProperties(studioEvents, event, properties), false, JSON.stringify(properties));
  // The worker's terminal event stays worker-only; Studio cannot submit it.
  assert.equal(Object.hasOwn(studioEvents, 'export_result'), false);
});

test('editor dimensions are closed buckets and a bounded template id, never raw values', () => {
  const exportId = crypto.randomUUID();
  const settings = { origin: 'export_panel', format: 'mp4', quality: 'standard', resolution: 'auto', fps: '30' };
  const request = { export_id: exportId, outcome: 'accepted', ...settings };
  const result = { export_id: exportId, job_state: 'completed', duration_ms: 900, ...settings };
  const load = { load_id: exportId, outcome: 'success', duration_ms: 10, embedded: false };
  const ok = (event: string, properties: Record<string, unknown>) => assert.equal(validProperties(studioEvents, event, properties), true, JSON.stringify(properties));
  const no = (event: string, properties: Record<string, unknown>) => assert.equal(validProperties(studioEvents, event, properties), false, JSON.stringify(properties));

  for (const bucket of ['lt_15s', '15_60s', '1_3min', '3_10min', 'gt_10min', 'unknown']) {
    ok('studio_export_request_result', { ...request, video_duration_bucket: bucket });
    ok('studio_export_result', { ...result, video_duration_bucket: bucket });
  }
  for (const raw of [42.5, '42.5', '42s', 'long']) no('studio_export_result', { ...result, video_duration_bucket: raw });
  no('studio_export_result', { ...result, video_duration_seconds: 42 });

  for (const bucket of ['0', '1_5', '6_20', '21_50', 'gt_50', 'unknown']) {
    ok('studio_load_result', { ...load, clip_count_bucket: bucket, asset_count_bucket: bucket });
    ok('studio_export_request_result', { ...request, clip_count_bucket: bucket, asset_count_bucket: bucket });
  }
  for (const bucket of ['1', '2_5', '6_20', 'gt_20', 'unknown']) ok('studio_load_result', { ...load, composition_count_bucket: bucket });
  no('studio_load_result', { ...load, clip_count_bucket: 37 });
  no('studio_load_result', { ...load, asset_count_bucket: '37' });
  no('studio_load_result', { ...load, composition_count_bucket: '0' });
  no('studio_load_result', { ...load, project_bytes: 1024 });
  // The terminal event describes the render, not the project: scale stays on the request.
  no('studio_export_result', { ...result, clip_count_bucket: '1_5' });
  // The events are still valid when a dimension is simply absent.
  ok('studio_load_result', load); ok('studio_export_request_result', request); ok('studio_export_result', result);

  const click = { page_name: 'studio', area: 'templates', element: 'copy_template' };
  const copied = { host_product: 'codex', copy_status: 'clipboard_written' };
  for (const id of ['product-promo', 'hf-moment-M1147', 'hf-block-ai-chat-reveal', 'a', 'A1', 'x'.repeat(64)]) {
    ok('ui_click', { ...click, template_id: id });
    ok('template_instruction_copy_result', { ...copied, page_name: 'studio', template_id: id });
    ok('studio_load_result', { ...load, template_id: id });
    ok('studio_export_request_result', { ...request, template_id: id });
    ok('studio_export_result', { ...result, template_id: id });
  }
  for (const id of ['', 'x'.repeat(65), 'Launch Film', 'launch_film', 'a.b', 'a/b', '../etc', 'https://x.test/t', 'a--b', '-a', 'a-', 'café', 'a\nb', 7]) {
    no('ui_click', { ...click, template_id: id });
    no('studio_export_result', { ...result, template_id: id });
  }
  no('ui_click', { ...click, template_title: 'Product Promo' });
  no('template_instruction_copy_result', { ...copied, template_author: 'someone' });
  no('ui_click', { ...click, element: 'template_category', option: 'my-private-category' });
  ok('ui_click', { ...click, element: 'template_category', option: 'featured' });
  // No host field was added to the load event: the Studio page does not know its host.
  no('studio_load_result', { ...load, host_product: 'codex' });
});

test('tool dimensions use only the published actions, defaults and schema field names', () => {
  assert.deepEqual([...assetActions], phase1Tools.find(tool => tool.name === 'openmotion_assets_use')!.inputSchema.properties.action.enum);
  for (const tool of phase1Tools) {
    const schema = tool.inputSchema as { properties: { action?: { enum: string[] } } };
    for (const action of schema.properties.action?.enum ?? []) {
      assert.equal(toolInputFields(tool.name, { action, prompt: 'PRIVATE_PROMPT' }).action, action);
    }
    for (const action of ['PRIVATE_ACTION', 42, ['read']]) assert.equal(toolInputFields(tool.name, { action }).action, undefined);
  }
  assert.deepEqual(toolInputFields('openmotion_export_request', {}), { action: 'request' });
  assert.deepEqual(toolInputFields('openmotion_open_preview', {}), { action: 'open', target: 'project' });
  assert.deepEqual(toolInputFields('openmotion_open_preview', { action: 'begin', target: 'PRIVATE' }), { action: 'begin' });
  assert.equal(toolInputFields('openmotion_assets', { action: 'read' }).action, undefined);
  assert.equal(toolInputFields('openmotion_media_use', { action: 'read' }).action, undefined);
  for (const event of ['mcp_tool_started', 'mcp_tool_finished', 'webmcp_tool_started', 'webmcp_tool_finished']) {
    const web = event.startsWith('webmcp');
    const fields = { tool_name: web ? 'openmotion_assets_use' : 'motion_assets', call_id: crypto.randomUUID(),
      ...(web ? { transport: 'webmcp' } : { accepted: true }),
      ...(event.endsWith('finished') ? { outcome: 'success', duration_ms: 12 } : {}) };
    assert(validProperties(omEvents, event, fields), 'Existing events without action remain valid');
    for (const action of assetActions) assert(validProperties(omEvents, event, { ...fields, action }));
    for (const action of ['PRIVATE_ACTION', 42, ['read']]) assert(!validProperties(omEvents, event, { ...fields, action }));
    assert(!validProperties(omEvents, event, { ...fields, action: 'read', data: 'PRIVATE_BASE64' }));
  }
  const edit = phase1Tools.find(tool => tool.name === 'openmotion_edit_project')!.inputSchema;
  const args = { projectId: 'project', requestId: 'request', expectedRevision: 'a'.repeat(64), expectedVersionId: 'v1' };
  for (const [files, field, rule] of [
    [[{ content: 'PRIVATE_SOURCE' }], 'files[].path', 'missing'],
    [[{ path: 'index.html', content: 'PRIVATE_SOURCE', PRIVATE_KEY: 1 }], 'unknown_field', 'unknown_field'],
  ] as const) {
    assert.throws(() => validateInput(edit, { ...args, files }), error => {
      const normalized = toolFailureFields(error);
      assert.deepEqual(normalized, { error_code: 'INVALID_ARGUMENT', invalid_field: field, validation_rule: rule });
      const result = { call_id: crypto.randomUUID(), tool_name: 'openmotion_edit_project', transport: 'webmcp', outcome: 'failure', duration_ms: 1 };
      assert(validProperties(studioEvents, 'webmcp_tool_finished', { ...result, ...normalized }));
      assert(!validProperties(studioEvents, 'webmcp_tool_finished', { ...result, ...normalized, invalid_field: 'PRIVATE_KEY' }));
      assert(!validProperties(studioEvents, 'webmcp_tool_finished', { ...result, ...normalized, error_code: 'PRIVATE_ERROR' }));
      return true;
    });
  }
});

test('clip selection failures retain their field and rule without logging clip names', () => {
  const failure = { code: 'INVALID_ARGUMENT', invalid_field: 'animation', validation_rule: 'invalid_enum', availableAnimations: ['private'] };
  assert.deepEqual(toolFailureFields(failure), { error_code: 'INVALID_ARGUMENT', invalid_field: 'animation', validation_rule: 'invalid_enum' });
});

test('nested tool inputs identify missing fields and invalid operation or command names', () => {
  const schema = phase1Tools.find(tool => tool.name === 'openmotion_assets_use')!.inputSchema;
  for (const [args, field, rule] of [
    [{}, 'action', 'missing'],
    [{ unknown: true }, 'action', 'missing'],
    [{ action: 'brand_kit', brandKit: { operation: 'PRIVATE_VALUE' } }, 'brandKit.operation', 'invalid_enum'],
    [{ action: 'brand_kit', brandKit: {} }, 'brandKit.operation', 'missing'],
    [{ action: 'brand_kit', brandKit: { operation: 'retry' } }, 'brandKit.kitId', 'missing'],
    [{ action: 'brand_kit', brandKit: [] }, 'brandKit', 'invalid_type'],
    [{ action: 'transcript', transcript: { command: 'PRIVATE_VALUE' } }, 'transcript.command', 'invalid_enum'],
    [{ action: 'transcript', transcript: { command: 'get', projectId: 'project' } }, 'transcript.transcriptId', 'missing'],
  ] as const) {
    assert.throws(() => validateInput(schema, args), error => {
      assert.deepEqual(toolFailureFields(error), { error_code: 'INVALID_ARGUMENT', invalid_field: field, validation_rule: rule });
      return true;
    });
  }
});

test('review comment tracking keeps closed action and error fields without review content', () => {
  const schema = phase1Tools.find(tool => tool.name === 'openmotion_manage_project')!.inputSchema;
  assert.deepEqual(toolInputFields('openmotion_manage_project', { action: 'comments', text: 'PRIVATE_COMMENT' }), { action: 'comments' });
  for (const [args, field, rule] of [
    [{ operation: 'PRIVATE_OPERATION' }, 'operation', 'invalid_enum'],
    [{ expectedCommentRevision: 0 }, 'expectedCommentRevision', 'out_of_range'],
    [{ anchor: { scope: 'frame', compositionPath: 'index.html', time: -1 } }, 'anchor.time', 'out_of_range'],
    [{ anchor: { scope: 'element', compositionPath: 'index.html', element: { handle: 'PRIVATE_HANDLE', sourceFile: 'index.html', label: 'PRIVATE_LABEL', tagName: 'h1', PRIVATE_KEY: true } } }, 'unknown_field', 'unknown_field'],
    [{ anchor: { scope: 'frame', compositionPath: 'index.html', annotation: { version: 1, coordinateSpace: 'normalized', width: 640, height: 360, marks: [{ kind: 'pen', points: [{ x: 2, y: 0 }] }] } } }, 'anchor.annotation.marks[].points[].x', 'out_of_range'],
  ] as const) {
    assert.throws(() => validateInput(schema, { action: 'comments', projectId: 'project', ...args }), error => {
      assert.deepEqual(toolFailureFields(error), { error_code: 'INVALID_ARGUMENT', invalid_field: field, validation_rule: rule });
      assert(!JSON.stringify(toolFailureFields(error)).includes('PRIVATE'));
      return true;
    });
  }
  for (const code of ['COMMENT_TARGET_NOT_FOUND', 'COMMENT_NOT_FOUND', 'COMMENT_CONFLICT', 'COMMENT_LIMIT']) {
    const normalized = toolFailureFields(new Error(`${code}: PRIVATE_COMMENT`));
    assert.deepEqual(normalized, { error_code: code });
    assert(validProperties(omEvents, 'mcp_tool_finished', { tool_name: legacyToolName('openmotion_manage_project'), accepted: true, call_id: crypto.randomUUID(), action: 'comments', outcome: 'failure', duration_ms: 1, ...normalized }));
  }
});

test('scenario type-discriminated refs/outputs and skillId failures keep granular telemetry fields and SKILL_NOT_FOUND', () => {
  const assetsSchema = phase1Tools.find(tool => tool.name === 'openmotion_assets_use')!.inputSchema;
  const skillSchema = phase1Tools.find(tool => tool.name === 'openmotion_get_skill')!.inputSchema;
  const runId = crypto.randomUUID();
  const baseScenario = { runId, expectedRevision: 1, requestId: 'req-1' };

  for (const [schema, toolName, args, field, rule] of [
    [assetsSchema, legacyToolName('openmotion_assets_use'), { action: 'scenario', scenario: { command: 'add_pool', ...baseScenario, items: [{ source: 'agent', ref: { type: 'asset' } }] } }, 'scenario.items[].ref.assetId', 'missing'],
    [assetsSchema, legacyToolName('openmotion_assets_use'), { action: 'scenario', scenario: { command: 'add_pool', ...baseScenario, items: [{ source: 'agent', ref: { type: 'unknown' } }] } }, 'scenario.items[].ref.type', 'invalid_enum'],
    [assetsSchema, legacyToolName('openmotion_assets_use'), { action: 'scenario', scenario: { command: 'add_iteration', ...baseScenario, stepId: 'step-1', iteration: { source: 'agent', outputs: [{ type: 'pool' }] } } }, 'scenario.iteration.outputs[].poolItemId', 'missing'],
    [skillSchema, legacyToolName('openmotion_get_skill'), {}, 'skillId', 'missing'],
  ] as const) {
    assert.throws(() => validateInput(schema, args), error => {
      const normalized = toolFailureFields(error);
      assert.deepEqual(normalized, { error_code: 'INVALID_ARGUMENT', invalid_field: field, validation_rule: rule });
      assert(validProperties(omEvents, 'mcp_tool_finished', { tool_name: toolName, accepted: false, call_id: crypto.randomUUID(), outcome: 'failure', duration_ms: 1, ...normalized }));
      return true;
    });
  }

  const skillNotFound = toolFailureFields(Object.assign(new Error('SKILL_NOT_FOUND: PRIVATE'), { code: 'SKILL_NOT_FOUND' }));
  assert.deepEqual(skillNotFound, { error_code: 'SKILL_NOT_FOUND' });
  assert(validProperties(omEvents, 'mcp_tool_finished', { tool_name: 'motion_get_skill', accepted: true, call_id: crypto.randomUUID(), outcome: 'failure', duration_ms: 5, ...skillNotFound }));
});

test('bounded queue rejects private properties, preserves UUID/time on retries and serializes flushes', async () => {
  const batches: PendingEvent[][] = []; let attempts = 0;
  const tracker = core(async events => { batches.push(structuredClone([...events])); return ++attempts === 1 ? 'retry' : 'accepted'; }, 2);
  const event = packet();
  assert.equal(tracker.ingest({ ...event, properties: { ...event.properties, prompt: 'private text' } }), 'invalid');
  assert.equal(tracker.ingest({ ...event, device_id: crypto.randomUUID() }), 'invalid');
  assert.equal(tracker.ingest({ ...event, occurred_at: 123 }), 'invalid');
  assert.equal(tracker.ingest({ ...event, device_timezone: 'not/a/timezone' }), 'invalid');
  assert.equal(tracker.ingest(event), 'queued');
  assert.equal(tracker.ingest(event), 'duplicate');
  assert.equal(tracker.ingest(packet()), 'queued');
  assert.equal(tracker.ingest(packet()), 'full');
  const first = tracker.flush(); assert.equal(tracker.flush(), first);
  assert.equal(await first, 'retry'); assert.equal(tracker.pending(), 2);
  assert.equal(await tracker.flush(), 'accepted'); assert.deepEqual(batches[0], batches[1]);
  assert.equal(tracker.pending(), 0); tracker.close();
});

test('opting out aborts the in-flight request, erases the queue and prevents later reports', async () => {
  let aborted = false, sends = 0;
  const tracker = core(async (_events, signal) => { sends++; return new Promise(resolve => {
    signal.addEventListener('abort', () => { aborted = true; resolve('retry'); }, { once: true });
  }); });
  tracker.ingest(packet()); const pending = tracker.flush(); tracker.setEnabled(false);
  assert.equal(await pending, 'disabled'); assert.equal(aborted, true); assert.equal(tracker.pending(), 0);
  assert.equal(tracker.ingest(packet()), 'disabled'); assert.equal(await tracker.flush(), 'disabled'); assert.equal(sends, 1);
});

test('concurrent identity creation has one winner, keeps its first source and fails closed on corruption', () => fixture(async store => {
  const directory = path.join(store.directory, 'tracking');
  const identities = await Promise.all(Array.from({ length: 20 }, () => loadIdentity(directory, 'alice')));
  assert.equal(new Set(identities.map(value => value.installation_id)).size, 1);
  assert.equal((await loadIdentity(directory, 'bob')).utm_source, 'alice');
  assert.deepEqual(await readdir(directory), ['identity.json']);
  await writeFile(path.join(directory, 'identity.json'), JSON.stringify({ installation_id: identities[0].installation_id, created_at: identities[0].created_at }));
  await assert.rejects(loadIdentity(directory), /INVALID_IDENTITY/);
  await writeFile(path.join(directory, 'identity.json'), '{}');
  await assert.rejects(loadIdentity(directory), /INVALID_IDENTITY/);
  await assert.rejects(loadIdentity(directory, 'https://private.example'), /INVALID_SOURCE/);
}, false));

test('PostHog adapter uses public ingest only, privacy fields and real receipt semantics', async () => {
  const identity = { installation_id: crypto.randomUUID(), utm_source: 'alice', created_at: new Date().toISOString() };
  const options = { identity, appVersion: '0.0.0', env: 'test' as const, host: 'https://us.i.posthog.com', token: 'phc_test' };
  assert.throws(() => createPosthogSender({ ...options, token: 'phx_private' }), /PUBLIC_PROJECT/);
  assert.throws(() => createPosthogSender({ ...options, host: 'http://example.com' }), /INVALID_INGEST/);
  assert.throws(() => createPosthogSender({ ...options, host: 'https://user:secret@example.com' }), /INVALID_INGEST/);
  const event = packet(); const seen: any[] = []; let response = new Response('{"status":1}');
  const sender = createPosthogSender({ ...options, fetch: async (url, init) => {
    assert.equal(String(url), 'https://us.i.posthog.com/batch/'); seen.push(JSON.parse(String(init?.body))); return response;
  } });
  assert.equal(await sender([event], new AbortController().signal), 'accepted');
  const data = seen[0].batch[0];
  assert.equal(data.uuid, event.event_id); assert.equal(data.timestamp, event.occurred_at);
  assert.equal(data.properties.distinct_id, identity.installation_id);
  assert.equal(data.properties.device_id, 'unknown'); assert.equal(data.properties.device_id_source, 'unavailable');
  assert.equal(data.properties.utm_source, 'alice'); assert.equal(data.properties.event_schema_version, 1);
  assert.equal(data.properties.$ip, '0.0.0.0'); assert.equal(data.properties.$geoip_disable, true);
  assert.equal(data.properties.$process_person_profile, false);
  response = new Response('{"status":"Ok"}'); assert.equal(await sender([event], new AbortController().signal), 'accepted');
  response = new Response('{"status":1,"quota_limited":["events"]}'); assert.equal(await sender([event], new AbortController().signal), 'retry');
  response = new Response('{}', { status: 429 }); assert.equal(await sender([event], new AbortController().signal), 'retry');
  response = new Response('{}', { status: 400 }); assert.equal(await sender([event], new AbortController().signal), 'drop');
  response = new Response('not json'); assert.equal(await sender([event], new AbortController().signal), 'retry');
  assert.equal(trackingError(new Error('private user prompt and /local/path')), 'TOOL_FAILED');
  const enriched: any[] = [];
  const geoip = createPosthogSender({ ...options, geoip: true, fetch: async (_url, init) => { enriched.push(JSON.parse(String(init?.body))); return Response.json({ status: 'Ok' }); } });
  await geoip([event], new AbortController().signal);
  assert.equal(enriched[0].batch[0].properties.$geoip_disable, false);
  assert.equal(Object.hasOwn(enriched[0].batch[0].properties, '$ip'), false);
});

test('all application versions report in development, test and production environments', async t => {
  const identity = { installation_id: crypto.randomUUID(), utm_source: null, created_at: new Date().toISOString() };
  let bodies: any[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: any, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body))); return Response.json({ status: 'Ok' });
  });
  for (const appVersion of ['0.6.4', '0.6.4-test.8', '0.6.4-test.42.2', '0.6.4-local.1', '0.6.4-beta.1']) {
    for (const env of ['development', 'test', 'production'] as const) {
      bodies = [];
      const options = { registry: omEvents, identity, appVersion, env, entrypoint: 'mcp' as const, enabled: true,
        flushIntervalMs: 0, host: 'https://us.i.posthog.com', token: 'phc_test' };
      const tracking = createNodeTracking(options);
      try {
        assert.equal(tracking.enabled(), true); assert.equal(tracking.ingest(packet()), 'queued');
        assert.equal(await tracking.flush(), 'accepted');
        assert.equal(await createPosthogSender(options)([packet()], new AbortController().signal), 'accepted');
        assert.equal(bodies.length, 2);
        for (const body of bodies) {
          assert.equal(body.batch[0].properties.app_version, appVersion);
          assert.equal(body.batch[0].properties.env, env);
        }
      } finally { tracking.close(); }
    }
  }
});

test('browser ingress rejects forged identity, worker events and oversized batches', () => fixture(async store => {
  const events: PendingEvent[] = [], tracking = core(async batch => { events.push(...batch); return 'accepted'; });
  const request = transport(store, { tracking });
  const config = await (await request('/motion-api/tracking')).json(); assert.deepEqual(config, { enabled: true });
  const send = (data: unknown) => request('/motion-api/tracking', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
  const event = packet(); assert.equal((await send({ events: [event] })).status, 200);
  assert.equal((await send({ events: [event] })).status, 200);
  for (const data of [
    { events: [{ ...packet(), properties: { ...packet().properties, distinct_id: 'forged' } }] },
    { events: [{ ...packet(), utm_source: 'forged' }] },
    { events: [{ ...packet(), entrypoint: 'worker' }] },
    { events: [{ ...packet(), event: 'mcp_tool_started', properties: { tool_name: 'motion_get_project', call_id: crypto.randomUUID(), accepted: true } }] },
    { events: [{ ...packet(), event: 'export_result', properties: { job_id: crypto.randomUUID(), job_state: 'completed', duration_ms: 100, technical_check: 'passed' } }] },
    { events: Array.from({ length: 17 }, packet) },
    { events: [packet()], token: 'forged' },
  ]) assert.equal((await send(data)).status, 400);
  assert.equal((await send({ events: [packet()], padding: 'x'.repeat(65536) })).status, 400);
  await tracking.flush(); assert.equal(events.length, 1); tracking.close();
  assert.equal((await send({ events: [packet()] })).status, 200); assert.equal(tracking.pending(), 0);
}, false));

test('browser ingress admits manual I/O pairs and rejects private or incomplete recovery properties', () => fixture(async store => {
  const events: PendingEvent[] = [], tracking = core(async batch => { events.push(...batch); return 'accepted'; });
  const request = transport(store, { tracking });
  const send = (event: string, properties: Record<string, unknown>) => request('/motion-api/tracking', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ events: [{ ...packet(), event, properties }] }),
  });
  const shared = { action: 'download_render', attempt_id: crypto.randomUUID() };
  const result = { ...shared, outcome: 'unknown', file_status: 'available', delivery_status: 'browser_save_requested' };
  assert.equal((await send('studio_io_action', shared)).status, 200);
  assert.equal((await send('studio_io_result', result)).status, 200);
  for (const properties of [
    { ...result, file_name: 'PRIVATE_FILE' }, { ...result, path: 'PRIVATE_PATH' }, { ...result, error: 'PRIVATE_ERROR' },
    { ...result, action: 'automatic_refresh' }, { ...result, attempt_id: 'PRIVATE_TASK_ID' },
    { ...result, outcome: 'saved' }, { ...result, delivery_status: 'saved' }, { ...result, requested_count: -1 },
    { action: 'recheck_file', outcome: 'unknown' }, { ...shared },
  ]) assert.equal((await send('studio_io_result', properties)).status, 400);
  await tracking.flush();
  assert.deepEqual(events.map(event => [event.event, event.properties]), [['studio_io_action', shared], ['studio_io_result', result]]);
  tracking.close();
}, false));

test('domain events follow real commits, skip replay and retain safe failure without source contents', () => fixture(async store => {
  assert.deepEqual([...toolNames].sort(), [...new Set(phase1Tools.map(tool => legacyToolName(tool.name)))].sort());
  const events: PendingEvent[] = [], tracking = core(async batch => { events.push(...batch); return 'accepted'; });
  const service = new Phase1Service(store, pluginRoot, { tracking, origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => undefined, openProject: async () => {}, mutation: async task => task(), cancel: async () => {} });
  await service.call('openmotion_open_preview', { target: 'templates' });
  const args = { requestId: crypto.randomUUID(), projectType: 'natural_language', title: 'PRIVATE_TITLE', requirements: 'PRIVATE_PROMPT' };
  const created = await service.call('motion_create_project', args);
  assert.equal((await service.call('motion_create_project', args)).replayed, true);
  const edit = { projectId: created.projectId, requestId: crypto.randomUUID(), expectedRevision: created.revision,
    expectedVersionId: created.version.versionId, files: [{ path: 'private.txt', content: 'PRIVATE_SOURCE' }] };
  await service.call('motion_edit_project', edit);
  await assert.rejects(service.call('motion_edit_project', { ...edit, requestId: crypto.randomUUID() }), /VERSION_CONFLICT/);
  await tracking.flush();
  assert.deepEqual(events.map(event => [event.event, event.properties.outcome]), [
    ['project_create_result', 'success'], ['project_edit_result', 'success'], ['project_edit_result', 'failure'],
  ]);
  assert.equal(events[2].properties.error_code, 'VERSION_CONFLICT');
  assert.equal(events[0].properties.creation_route, 'natural_language');
  const { inlineWork } = await service.call('openmotion_open_preview', {
    projectId: created.projectId, action: 'begin', mode: 'modify', requestId: crypto.randomUUID(),
  });
  await service.workRounds.failed(created.projectId, inlineWork.id, 'PRIVATE_FAILURE');
  await assert.rejects(service.call('openmotion_edit_project', {
    ...edit, workId: inlineWork.id, requestId: crypto.randomUUID(),
  }), /WORK_CLOSED/);
  await tracking.flush();
  assert.equal(events.filter(event => event.event === 'project_edit_result').at(-1)?.properties.error_code, 'WORK_CLOSED');
  assert.equal(events.find(event => event.event === 'host_run_failed')?.properties.error_code, 'WORK_CLOSED');
  assert.doesNotMatch(JSON.stringify(events), /PRIVATE_|private\.txt/); tracking.close();
}, false));

test('DO_NOT_TRACK creates no identity and sends nothing', () => fixture(async store => {
  const before = process.env.DO_NOT_TRACK; process.env.DO_NOT_TRACK = '1';
  try {
    const tracking = await createAppTracking(store.directory, 'mcp');
    assert.equal(tracking.enabled(), false); assert.equal(tracking.ingest(packet()), 'disabled');
    await closeTracking(tracking);
    await assert.rejects(readFile(path.join(store.directory, 'tracking', 'identity.json')), /ENOENT/);
  } finally { if (before === undefined) delete process.env.DO_NOT_TRACK; else process.env.DO_NOT_TRACK = before; }
}, false));

test('default configuration reports without opt-in; saved opt-out covers runtimes, restart and re-enable', t => fixture(async store => {
  const keys = ['APP_TELEMETRY', 'DO_NOT_TRACK', 'APP_POSTHOG_HOST', 'APP_POSTHOG_KEY', 'APP_TRACKING_ENV', 'APP_TRACKING_TEST_RUN_ID'];
  const before = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  const bodies: any[] = [];
  const tracertBodies: any[] = [];
  t.mock.method(globalThis, 'fetch', async (url: any, init: RequestInit) => {
    const parsed = JSON.parse(String(init.body));
    if (String(url).includes('/t/events')) {
      tracertBodies.push(parsed);
      return Response.json({
        schema_version: 1,
        request_id: 'req-default',
        results: parsed.batch.map((item: any, index: number) => ({ index, id: item.id, status: 'accepted' })),
      });
    }
    bodies.push(parsed);
    return Response.json({ status: 'Ok' });
  });
  const runtimes: Awaited<ReturnType<typeof createAppTracking>>[] = [];
  try {
    for (const key of keys) delete process.env[key];
    process.env.APP_TRACKING_ENV = 'test'; process.env.APP_TRACKING_TEST_RUN_ID = crypto.randomUUID();
    const mcp = await createAppTracking(store.directory, 'mcp'), worker = await createAppTracking(store.directory, 'worker'); runtimes.push(mcp, worker);
    assert.equal(mcp.enabled(), true); assert.equal(worker.enabled(), true);
    mcp.ingest(packet()); assert.equal(await mcp.flush(), 'accepted');
    assert.equal(bodies.length, 1);
    assert.equal(tracertBodies.length, 1);
    assert.equal(bodies[0].batch[0].properties.$geoip_disable, false);
    assert.equal(tracertBodies[0].spmA, 3);
    assert.equal(tracertBodies[0].batch[0].id, bodies[0].batch[0].uuid);
    const request = transport(store, { tracking: worker });
    mcp.ingest(packet()); worker.ingest(packet());
    const set = (enabled: unknown) => request('/motion-api/tracking/preferences', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled }) });
    assert.equal((await set('false')).status, 400);
    assert.equal((await set(false)).status, 200);
    assert.equal(await mcp.flush(), 'disabled'); assert.equal(await worker.flush(), 'disabled');
    assert.equal(mcp.pending(), 0); assert.equal(worker.pending(), 0);
    assert.equal(bodies.length, 1); assert.equal(tracertBodies.length, 1);
    const restarted = await createAppTracking(store.directory, 'mcp'); runtimes.push(restarted);
    assert.equal(restarted.enabled(), false); assert.equal(restarted.ingest(packet()), 'disabled');
    for (let cycle = 0; cycle < 2; cycle++) {
      assert.equal((await set(true)).status, 200);
      for (const runtime of runtimes) {
        assert.equal(runtime.enabled(), true); assert.equal(runtime.ingest(packet()), 'queued');
        assert.equal(await runtime.flush(), 'accepted');
      }
      assert.equal(bodies.length, 1 + (cycle + 1) * runtimes.length);
      assert.equal(tracertBodies.length, 1 + (cycle + 1) * runtimes.length);
      assert.equal((await set(false)).status, 200);
      for (const runtime of runtimes) {
        assert.equal(runtime.ingest(packet()), 'disabled'); assert.equal(await runtime.flush(), 'disabled');
      }
    }
    assert.equal((await set(true)).status, 200);
    assert.equal(new Set(bodies.flatMap(body => body.batch.map((event: any) => event.properties.installation_id))).size, 1);
    assert.equal(new Set(tracertBodies.flatMap(body => body.batch.map((event: any) => event.identity.anonymous_id))).size, 1);
    assert.equal(restarted.enabled(), true);
    process.env.APP_TELEMETRY = '0'; assert.equal(restarted.ingest(packet()), 'disabled');
    assert.equal((await set(true)).status, 403); delete process.env.APP_TELEMETRY;
    await writeFile(path.join(store.directory, 'tracking/preferences.json'), 'corrupted');
    assert.equal(restarted.ingest(packet()), 'disabled');
  } finally {
    for (const runtime of runtimes) runtime.close();
    for (const key of keys) { if (before[key] === undefined) delete process.env[key]; else process.env[key] = before[key]; }
  }
}, false));

test('cancelled and unfinished exports are unreviewed technical checks, not errors', () => {
  const base = { id: crypto.randomUUID(), revision: 'a'.repeat(64), createdAt: 0, expiresAt: 0 };
  assert.equal(technicalCheckResult({ ...base, state: 'cancelled' }), 'unreviewed');
  assert.equal(technicalCheckResult({ ...base, state: 'pending' }), 'unreviewed');
  assert.equal(technicalCheckResult({ ...base, state: 'failed' }), 'unreviewed', 'a render failure without a report is not a technical-check error');
  assert.equal(technicalCheckResult({ ...base, state: 'failed', verification: { status: 'failed' } }), 'fail');
  assert.equal(technicalCheckResult({ ...base, state: 'completed' }), 'error', 'a completed job without a report is unexpected');
  assert.equal(technicalCheckResult({ ...base, state: 'completed', verification: { status: 'passed' } }), 'pass');
});

test('repeated MCP cancels leave one terminal export result and one ledger outcome', () => fixture(async store => {
  const events: PendingEvent[] = [], tracking = core(async batch => { events.push(...batch); return 'accepted'; });
  const service = new Phase1Service(store, pluginRoot, { tracking, origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => undefined, openProject: async () => {}, mutation: async task => task(),
    cancel: (projectId, jobId) => cancelExport(store, projectId, jobId, tracking) });
  try {
    const current = await store.get();
    const job = await store.requestExport(current.revision);
    const args = { projectId: store.projectId, jobId: job.id };
    const [first, second] = await Promise.all([crypto.randomUUID(), crypto.randomUUID()].map(requestId =>
      service.call('openmotion_export_cancel', { ...args, requestId })));
    assert.equal(first.job.state, 'cancelled');
    assert.deepEqual(second.job, first.job);
    await tracking.flush();
    assert.equal(events.filter(event => event.event === 'export_result').length, 1);
    assert.equal(events.filter(event => event.event === 'task_terminal').length, 1);
    assert.equal(events.filter(event => event.event === 'export_cancel_result').length, 2);
    assert.equal((await new TaskLedger(store.directory).snapshot())[job.id].outcome, 'cancelled');
  } finally { tracking.close(); }
}));

test('worker reports a real terminal render failure once, separately from queue acceptance', () => fixture(async store => {
  const events: PendingEvent[] = [], tracking = core(async batch => { events.push(...batch); return 'accepted'; });
  const host = identifyHost({ name: 'dsh-mcp-client', version: '0.0.1' });
  const current = await store.get(), job = await store.requestExport(current.revision, { trackingHost: host });
  assert.equal(job.state, 'pending'); assert.equal(tracking.pending(), 0);
  await writeFile(path.join(store.snapshotDirectory(job.id), 'index.html'), '<html><body>Invalid composition for a failure test</body></html>');
  await renderNext(store, pluginRoot, tracking);
  assert.equal((await store.job(job.id))!.state, 'failed');
  await renderNext(store, pluginRoot, tracking);
  await tracking.flush();
  const terminal = events.filter(event => event.event === 'export_result');
  assert.equal(terminal.length, 1); assert.equal(terminal[0].entrypoint, 'worker'); assert.equal(terminal[0].properties.job_state, 'failed');
  assert.deepEqual(terminal[0].host_context, host);
  assert.equal(events.filter(event => event.event === 'task_terminal').length, 1);
  const queue = events.filter(event => ['queue_snapshot', 'worker_heartbeat'].includes(event.event));
  assert.deepEqual(queue, [], 'queue_snapshot and worker_heartbeat are no longer emitted by the local worker');
  assert.equal(events.filter(event => event.event === 'check_completed').length, 0, 'legacy exports have no version-bound quality check');
  assert.equal((await store.get()).revision, current.revision);
  assert.equal(terminal[0].properties.technical_check, 'unknown');
  assert.equal(terminal[0].properties.failure_stage, 'lint');
  assert.equal(terminal[0].properties.error_code, 'EXPORT_LINT_FAILED');
  assert.equal(events.find(event => event.event === 'task_terminal')?.properties.error_code, 'EXPORT_LINT_FAILED');
  assert.equal((await store.job(job.id))?.failureStage, 'lint'); tracking.close();
}));

test('an interrupted export is closed by the worker tick with one unknown terminal outcome', () => fixture(async store => {
  const events: PendingEvent[] = [], tracking = core(async batch => { events.push(...batch); return 'accepted'; });
  const current = await store.get(), job = await store.requestExport(current.revision);
  await store.saveJob({ ...(await store.job(job.id))!, expiresAt: Date.now() - 1 });
  await renderNext(store, pluginRoot, tracking);
  await renderNext(store, pluginRoot, tracking);
  await tracking.flush();
  const terminal = events.filter(event => event.event === 'task_terminal');
  assert.equal(terminal.length, 1, 'a second tick does not claim the same outcome again');
  assert.equal(terminal[0].entrypoint, 'worker');
  assert.equal(terminal[0].properties.outcome, 'unknown');
  assert.equal(terminal[0].properties.error_code, 'EXPORT_DEADLINE_EXCEEDED');
  const exportResults = events.filter(event => event.event === 'export_result');
  assert.equal(exportResults.length, 1);
  assert.equal(exportResults[0].properties.error_code, 'EXPORT_DEADLINE_EXCEEDED');
  assert.equal(exportResults[0].properties.failure_stage, 'queued');
  assert.equal(terminal[0].properties.applied, 'unknown');
  assert.ok(terminal[0].properties.terminal_at);
  assert.equal((await store.job(job.id))!.state, 'failed');
  assert.equal((await new TaskLedger(store.directory).snapshot())[job.id].outcome, 'unknown');
  tracking.close();
}));

test('a status read captures an interrupted worker as a single export result', () => fixture(async store => {
  const events: PendingEvent[] = [], tracking = core(async batch => { events.push(...batch); return 'accepted'; });
  store.tracking = tracking;
  try {
    const current = await store.get(), job = await store.requestExport(current.revision);
    assert.equal((await store.claimExport())?.id, job.id);
    await store.saveJob({ ...(await store.job(job.id))!, stage: 'rendering', workerPid: undefined });
    assert.equal((await store.status(job.id)).exportJob?.state, 'failed');
    await renderNext(store, pluginRoot, tracking);
    await tracking.flush();
    const results = events.filter(event => event.event === 'export_result');
    assert.equal(results.length, 1);
    assert.equal(results[0].properties.job_id, job.id);
    assert.equal(results[0].properties.failure_stage, 'render');
    assert.equal(results[0].properties.error_code, 'EXPORT_WORKER_INTERRUPTED');
    assert.equal(events.find(event => event.event === 'task_terminal')?.properties.outcome, 'unknown');
  } finally { tracking.close(); }
}));

test('a claimed export past its deadline is closed once and not restated by its worker', () => fixture(async store => {
  const events: PendingEvent[] = [], tracking = core(async batch => { events.push(...batch); return 'accepted'; });
  const current = await store.get(), job = await store.requestExport(current.revision);
  // This process owns the render, so nothing can abort it when its accepted deadline passes.
  assert.equal((await store.claimExport())!.state, 'running');
  await store.saveJob({ ...(await store.job(job.id))!, expiresAt: Date.now() - 1 });
  await renderNext(store, pluginRoot, tracking);
  const final = (await store.job(job.id))!;
  assert.equal(final.state, 'failed');
  assert.equal(final.observedOutcome, 'unknown');
  const closed = (await new TaskLedger(store.directory).snapshot())[job.id];
  assert.equal(closed.outcome, 'unknown');
  await tracking.flush();
  // The worker that held the job still reaches its own terminal path after that reconciliation.
  await trackExportTerminal(store, final, tracking);
  await tracking.flush();
  const terminal = events.filter(event => event.event === 'task_terminal');
  assert.equal(terminal.length, 1, 'only the reconciliation owner states the terminal outcome');
  assert.equal(terminal[0].properties.outcome, 'unknown');
  assert.equal((await new TaskLedger(store.directory).snapshot())[job.id].terminal_at, closed.terminal_at, 'the recorded terminal time does not move');
  tracking.close();
}));

test('template library events: the search keyword is the only free text and stays bounded', () => {
  const id = '4f6d1c2e-8a3b-4c5d-9e7f-0a1b2c3d4e5f';
  const search = { search_id: id, query_length: 6, result_count: 1, outcome: 'success' };
  const ok = (event: string, properties: Record<string, unknown>) => assert.equal(validProperties(studioEvents, event, properties), true, JSON.stringify(properties));
  const no = (event: string, properties: Record<string, unknown>) => assert.equal(validProperties(studioEvents, event, properties), false, JSON.stringify(properties));
  ok('template_search_result', { ...search, search_keyword: 'saas 发布会 launch', page_name: 'studio', area: 'template_discovery' });
  for (const search_keyword of ['', ' padded ', 'x'.repeat(101), 'line\nbreak', 42]) no('template_search_result', { ...search, search_keyword });
  no('template_search_result', { query_length: 6, result_count: 1, outcome: 'success' });
  // No other template event accepts text: an option is a slug and a title is not a field at all.
  no('ui_click', { page_name: 'studio', area: 'template_discovery', element: 'filter_option', filter_value: 'Two Words' });
  no('ui_click', { page_name: 'studio', area: 'template_card', element: 'open_detail', title: 'Private title' });
  no('ui_click', { page_name: 'studio', area: 'template_discovery', element: 'category_select', search_keyword: 'x' });
  no('ui_click', { page_name: 'studio', area: 'template_card', element: 'open_detail', template_id: 'https://example.com/a' });
  ok('ui_click', { page_name: 'studio', area: 'template_card', element: 'open_detail', template_id: 'motion-e6ac921a-f56f-4170-a2be-938cec5d028b', placement: 'related', position: 1 });
  ok('surface_view', { page_name: 'studio', area: 'template_detail', element: 'detail', detail_view_id: id, detail_mode: 'modal', placement: 'random' });
  ok('surface_view', { page_name: 'studio', area: 'template_card', element: 'card', template_id: 'hf-moment-M1147', placement: 'catalog', position: 12, sort: 'duration', applied_filter_count: 0 });
  ok('template_filter_result', { action: 'sort_change', result_count: 0, outcome: 'success', sort: 'reverse' });
  ok('resource_download_result', { resource_kind: 'motion_guide', download_attempt_id: id, delivery_status: 'fetch_failed', error_code: 'HTTP_404' });
  no('resource_download_result', { resource_kind: 'motion_guide', download_attempt_id: id, delivery_status: 'saved_to_disk' });
});

test('provider setup handoff tracks MCP entries exclusively without counting WebMCP HTTP calls', () => fixture(async store => {
  const { startServer } = await import('../server.ts');
  const { rpc } = await import('../mcp.ts');
  const events: PendingEvent[] = [];
  const tracking = createTracker({ registry: omEvents, entrypoint: 'mcp', enabled: true, flushIntervalMs: 0, maxQueue: 64,
    send: async batch => { events.push(...batch); return 'accepted'; } });
  const running = await startServer(store, 0, { editor: false });
  const address = running.server.address();
  assert.ok(address && typeof address !== 'string');
  await writeFile(path.join(store.directory, 'preview.json'), JSON.stringify({ port: address.port }));
  store.tracking = tracking;
  try {
    // WebMCP / direct HTTP phase1 calls must never emit the MCP-only provider_setup_opened event.
    const http = transport(store, { tracking, runtimeRoot: pluginRoot });
    const webmcp = await http('/motion-api/phase1/call', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'openmotion_open_preview', arguments: { target: 'providers', entry: 'agent_media_upgrade_go' } }),
    });
    assert.equal(webmcp.status, 200);
    const webmcpUrl = new URL((await webmcp.json()).previewUrl);
    assert.equal(webmcpUrl.searchParams.has('entry_from'), false);
    assert.equal(webmcpUrl.searchParams.get('provider'), 'account');

    await rpc({ jsonrpc: '2.0', id: 'init', method: 'initialize', params: { clientInfo: { name: 'codex-mcp-client', version: '1.2.3' } } }, store);
    await rpc({ jsonrpc: '2.0', id: 'p1', method: 'tools/call', params: { name: 'openmotion_open_preview', arguments: { target: 'providers' } } }, store);
    await rpc({ jsonrpc: '2.0', id: 'p2', method: 'tools/call', params: { name: 'openmotion_open_preview', arguments: { target: 'providers', entry: 'agent_media_upgrade_free', presentation: 'now', embedded: false } } }, store);
    const badProvider: any = await rpc({ jsonrpc: '2.0', id: 'p2b', method: 'tools/call', params: { name: 'openmotion_open_preview', arguments: { target: 'providers', projectId: 'project', entry: 'agent_media_upgrade_free' } } }, store);
    assert.equal(badProvider.result.isError, true);
    const badTemplate: any = await rpc({ jsonrpc: '2.0', id: 'p3', method: 'tools/call', params: { name: 'openmotion_open_preview', arguments: { target: 'templates', entry: 'agent_media_signed_out' } } }, store);
    assert.equal(badTemplate.result.isError, true);
    const badProject: any = await rpc({ jsonrpc: '2.0', id: 'p4', method: 'tools/call', params: { name: 'openmotion_open_preview', arguments: { target: 'project', action: 'begin', entry: 'agent_media_signed_out' } } }, store);
    assert.equal(badProject.result.isError, true);

    await tracking.flush();
    const opened = events.filter(event => event.event === 'provider_setup_opened');
    assert.equal(opened.length, 2);
    assert.deepEqual(opened[0].properties, { entry_from: 'agent_providers', presentation: 'foreground', embedded: true });
    assert.deepEqual(opened[1].properties, { entry_from: 'agent_media_upgrade_free', presentation: 'now', embedded: false });
    assert.equal(opened[1].host_context?.host_agent, 'codex');
    assert.equal(Object.hasOwn(studioEvents, 'provider_setup_opened'), false);
    assert.equal(validProperties(studioEvents, 'page_view', { page_name: 'settings', view_id: crypto.randomUUID(), embedded: true, has_project: false, settings_section: 'providers', entry_from: 'agent_media_upgrade_go' }), true);
    assert.equal(validProperties(studioEvents, 'ui_click', { page_name: 'settings', area: 'account', element: 'manage_subscription', entry_from: 'agent_media_upgrade_go' }), true);
    assert.equal(validProperties(studioEvents, 'ui_click', { page_name: 'settings', area: 'account', element: 'manage_subscription', entry_from: 'PRIVATE_PROMPT' }), false);
  } finally {
    await running.close();
    tracking.close();
  }
}));

test('upgrade links track one result per stdio and HTTP MCP inspect, excluding WebMCP calls', t => withTelemetryEnvUnlocked(() => fixture(async store => {
  const { rpc } = await import('../mcp.ts');
  const { gatewayFor } = await import('../gateway/service.ts');
  const { attributedEntryIdFor, PRODUCT_ID } = await import('../shared/product-identity.ts');
  const events: PendingEvent[] = [];
  const tracking = core(async batch => { events.push(...batch); return 'accepted'; });
  store.tracking = tracking;
  const gateway = gatewayFor(store);
  gateway.options.detect = async () => [];
  let plan = 'free';
  t.mock.method(gateway.account, 'summary', async () => ({ state: 'signed-in', plan, billingUnavailable: false }));
  const http = transport(store, { tracking, runtimeRoot: pluginRoot });
  const { token } = await mcpHttpFor(store).tokenStore.create('MCP tracking fixture', 'write', 'http://localhost:4173/mcp');
  const callPhase1 = async (payload: unknown) => {
    const response = await http('/motion-api/phase1/call', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
    assert.equal(response.status, 200);
    return response.json();
  };
  const inspect = (id: string) => rpc({ jsonrpc: '2.0', id, method: 'tools/call',
    params: { name: 'openmotion_media_use', arguments: { action: 'inspect' } } }, store, undefined, undefined, undefined, { callPhase1 });
  const upgradeEvents = () => events.filter(event => event.event === 'upgrade_link_result');
  const fetcher = t.mock.fn(async () => { throw new Error('Must not request account intents'); });
  gateway.account.options.fetcher = fetcher;
  const checkUpgrade = (upgrade: { url: string; entryId: string }, expected: { channel: 'mcp_stdio' | 'mcp_http'; host: string; touchpoint: string }) => {
    const parsed = new URL(upgrade.url);
    assert.equal(parsed.origin, 'https://open-design.ai');
    assert.equal(parsed.pathname, '/pricing/');
    assert.equal(parsed.searchParams.get('od_origin'), PRODUCT_ID);
    assert.equal(parsed.searchParams.get('od_entry_id'), attributedEntryIdFor(PRODUCT_ID, upgrade.entryId));
    assert.equal(parsed.searchParams.get('od_entry_source'), expected.touchpoint);
    assert.ok(Number.isFinite(Date.parse(parsed.searchParams.get('od_entry_at') ?? '')));
    assert.equal(parsed.searchParams.get('od_placement_id'), `${expected.channel}__${expected.host}__unknown__all`);
    assert.equal(fetcher.mock.callCount(), 0);
  };
  try {
    await rpc({ jsonrpc: '2.0', id: 'init', method: 'initialize', params: { clientInfo: { name: 'codex-mcp-client', version: '1.2.3' } } }, store);
    for (const tier of ['free', 'go']) {
      plan = tier;
      const before = upgradeEvents().length;
      const web: any = await callPhase1({ name: 'openmotion_media_use', arguments: { action: 'inspect' } });
      assert.ok(web.upgrade);
      checkUpgrade(web.upgrade, { channel: 'mcp_stdio', host: 'unknown', touchpoint: `agent_media_upgrade_${tier}` });
      assert.equal(Object.hasOwn(web, '_upgradeLinkResult'), false);
      await tracking.flush();
      assert.equal(upgradeEvents().length, before);

      const remote = await http('/mcp', { method: 'POST', headers: { 'content-type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({
        jsonrpc: '2.0', id: tier, method: 'tools/call', params: { name: 'openmotion_media_use', arguments: { action: 'inspect' } },
      }) });
      assert.equal(remote.status, 200);
      const remoteResult: any = await remote.json();
      assert.ok(remoteResult.result.structuredContent.upgrade);
      checkUpgrade(remoteResult.result.structuredContent.upgrade, { channel: 'mcp_http', host: 'codex', touchpoint: `agent_media_upgrade_${tier}` });
      assert.equal(Object.hasOwn(remoteResult.result.structuredContent, '_upgradeLinkResult'), false);
      assert.doesNotMatch(remoteResult.result.content[0].text, /_upgradeLinkResult/);
      await tracking.flush();
      assert.equal(upgradeEvents().length, before + 1);
      assert.deepEqual(upgradeEvents().at(-1)!.properties, {
        entry_from: `agent_media_upgrade_${tier}`,
        outcome: 'success',
        entry_id: remoteResult.result.structuredContent.upgrade.entryId,
        channel: 'mcp_http',
        studio_id: 'unknown',
        modality: 'all',
      });

      const result: any = await inspect(tier);
      assert.ok(result.result.structuredContent.upgrade);
      checkUpgrade(result.result.structuredContent.upgrade, { channel: 'mcp_stdio', host: 'codex', touchpoint: `agent_media_upgrade_${tier}` });
      assert.equal(Object.hasOwn(result.result.structuredContent, '_upgradeLinkResult'), false);
      assert.doesNotMatch(result.result.content[0].text, /_upgradeLinkResult/);
      await tracking.flush();
      assert.equal(upgradeEvents().length, before + 2);
      const event = upgradeEvents().at(-1)!;
      assert.deepEqual(event.properties, {
        entry_from: `agent_media_upgrade_${tier}`,
        outcome: 'success',
        entry_id: result.result.structuredContent.upgrade.entryId,
        channel: 'mcp_stdio',
        studio_id: 'unknown',
        modality: 'all',
      });
      assert.equal(event.host_context?.host_agent, 'codex');
    }
    for (const action of ['providers', 'list']) {
      plan = 'free';
      const before = upgradeEvents().length;
      const discovered: any = await rpc({ jsonrpc: '2.0', id: `discover-${action}`, method: 'tools/call',
        params: { name: 'openmotion_capability_discover', arguments: { action } } }, store, undefined, undefined, undefined, { callPhase1 });
      assert.ok(discovered.result.structuredContent.upgrade, action);
      checkUpgrade(discovered.result.structuredContent.upgrade, { channel: 'mcp_stdio', host: 'codex', touchpoint: 'agent_media_upgrade_free' });
      assert.equal(Object.hasOwn(discovered.result.structuredContent, '_upgradeLinkResult'), false, action);
      assert.doesNotMatch(discovered.result.content[0].text, /_upgradeLinkResult/, action);
      await tracking.flush();
      assert.equal(upgradeEvents().length, before + 1, action);
      assert.equal(upgradeEvents().at(-1)!.properties.entry_id, discovered.result.structuredContent.upgrade.entryId, action);
      assert.equal(upgradeEvents().at(-1)!.properties.channel, 'mcp_stdio', action);
    }
    const counted = upgradeEvents().length;
    plan = 'plus';
    const included: any = await inspect('plus');
    assert.equal(Object.hasOwn(included.result.structuredContent, 'upgrade'), false);
    await tracking.flush();
    assert.equal(upgradeEvents().length, counted);

    plan = 'go';
    t.mock.method(gateway.account, 'upgradeLink', () => { throw new Error('private-account-error'); });
    const webFailure: any = await callPhase1({ name: 'openmotion_media_use', arguments: { action: 'inspect' } });
    assert.equal(Object.hasOwn(webFailure, 'upgrade'), false);
    assert.equal(Object.hasOwn(webFailure, '_upgradeLinkResult'), false);
    await tracking.flush();
    assert.equal(upgradeEvents().length, counted);
    const failed: any = await inspect('failed');
    assert.equal(failed.result.isError, undefined);
    assert.equal(Object.hasOwn(failed.result.structuredContent, 'upgrade'), false);
    assert.equal(Object.hasOwn(failed.result.structuredContent, '_upgradeLinkResult'), false);
    assert.deepEqual(failed.result.structuredContent.settingsHandoff.arguments, { target: 'providers', entry: 'agent_media_upgrade_go' });
    await tracking.flush();
    assert.equal(upgradeEvents().length, counted + 1);
    assert.deepEqual(upgradeEvents()[counted].properties, {
      entry_from: 'agent_media_upgrade_go',
      outcome: 'failure',
      channel: 'mcp_stdio',
      studio_id: 'unknown',
      modality: 'all',
    });
    assert.equal(Object.hasOwn(studioEvents, 'upgrade_link_result'), false);
    assert.deepEqual(omEvents.upgrade_link_result.producers, ['mcp']);
    assert.equal(validProperties(omEvents, 'upgrade_link_result', { entry_from: 'agent_media_upgrade_free', outcome: 'success', entry_id: crypto.randomUUID(), channel: 'mcp_stdio', studio_id: 'unknown', modality: 'all' }), true);
    assert.equal(validProperties(omEvents, 'upgrade_link_result', { entry_from: 'agent_media_balance_low', outcome: 'success', entry_id: crypto.randomUUID(), channel: 'mcp_http', studio_id: 'motion', modality: 'video' }), true);
    for (const properties of [
      { entry_from: 'agent_media_signed_out', outcome: 'failure' },
      { entry_from: 'agent_media_upgrade_free', outcome: 'failure', entry_id: 'private-id' },
      { entry_from: 'agent_media_upgrade_go', outcome: 'success', url: 'https://private.invalid' },
      { entry_from: 'agent_media_upgrade_go', outcome: 'failure', account_id: 'private-account' },
      { entry_from: 'agent_media_upgrade_go' }, { outcome: 'failure' },
    ]) assert.equal(validProperties(omEvents, 'upgrade_link_result', properties), false);
  } finally {
    await gateway.close();
    tracking.close();
  }
})));

for (const plan of ['free', 'go'] as const) {
  test(`${plan} provider discovery strips upgrade metadata on every transport and tracks once per MCP call`, t => withTelemetryEnvUnlocked(() => fixture(async store => {
    const { rpc } = await import('../mcp.ts');
    const { gatewayFor } = await import('../gateway/service.ts');
    const { buildOpenMotionWebMcpTools } = await import('../shared/webmcp-tools.ts');
    const { attributedEntryIdFor, PRODUCT_ID } = await import('../shared/product-identity.ts');
    const events: PendingEvent[] = [];
    const tracking = core(async batch => { events.push(...batch); return 'accepted'; });
    store.tracking = tracking;
    const gateway = gatewayFor(store);
    gateway.options.detect = async () => [];
    t.mock.method(gateway.account, 'summary', async () => ({ state: 'signed-in', plan, billingUnavailable: false }));
    const http = transport(store, { tracking, runtimeRoot: pluginRoot });
    const payload = { name: 'openmotion_capability_discover', arguments: { action: 'providers' } };
    const callPhase1 = async (body: unknown) => {
      const response = await http('/motion-api/phase1/call', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      assert.equal(response.status, 200);
      return response.json();
    };
    const visibleUpgrade = (value: any, expectedChannel: 'mcp_stdio' | 'mcp_http') => {
      assert.ok(value.upgrade);
      assert.equal(value.upgrade.plan, 'plus');
      const parsed = new URL(value.upgrade.url);
      assert.equal(parsed.origin, 'https://open-design.ai');
      assert.equal(parsed.pathname, '/pricing/');
      assert.equal(parsed.searchParams.get('od_origin'), PRODUCT_ID);
      assert.equal(parsed.searchParams.get('od_entry_id'), attributedEntryIdFor(PRODUCT_ID, value.upgrade.entryId));
      assert.equal(parsed.searchParams.get('od_entry_source'), `agent_media_upgrade_${plan}`);
      assert.equal(parsed.searchParams.get('od_placement_id')?.split('__')[0], expectedChannel);
      assert.equal(Object.hasOwn(value, '_upgradeLinkResult'), false);
    };
    const upgradeEvents = () => events.filter(event => event.event === 'upgrade_link_result');
    try {
      visibleUpgrade(await callPhase1(payload), 'mcp_stdio');
      const webTool = buildOpenMotionWebMcpTools(http).find(tool => tool.name === payload.name)!;
      visibleUpgrade(await webTool.execute(payload.arguments), 'mcp_stdio');
      await tracking.flush();
      assert.equal(upgradeEvents().length, 0);

      const remote = await http('/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
        jsonrpc: '2.0', id: plan, method: 'tools/call', params: payload,
      }) });
      assert.equal(remote.status, 200);
      const remoteResult: any = await remote.json();
      visibleUpgrade(remoteResult.result.structuredContent, 'mcp_http');
      assert.doesNotMatch(remoteResult.result.content[0].text, /_upgradeLinkResult/);
      await tracking.flush();
      assert.equal(upgradeEvents().length, 1);
      assert.deepEqual(upgradeEvents()[0].properties, {
        entry_from: `agent_media_upgrade_${plan}`,
        outcome: 'success',
        entry_id: remoteResult.result.structuredContent.upgrade.entryId,
        channel: 'mcp_http',
        studio_id: 'unknown',
        modality: 'all',
      });

      await rpc({ jsonrpc: '2.0', id: 'init', method: 'initialize', params: { clientInfo: { name: 'codex-mcp-client', version: '1.2.3' } } }, store);
      const result: any = await rpc({ jsonrpc: '2.0', id: plan, method: 'tools/call', params: payload }, store,
        undefined, undefined, undefined, { callPhase1 });
      visibleUpgrade(result.result.structuredContent, 'mcp_stdio');
      assert.deepEqual(JSON.parse(result.result.content[0].text), result.result.structuredContent);
      await tracking.flush();
      assert.equal(upgradeEvents().length, 2);
      assert.deepEqual(upgradeEvents()[1].properties, {
        entry_from: `agent_media_upgrade_${plan}`,
        outcome: 'success',
        entry_id: result.result.structuredContent.upgrade.entryId,
        channel: 'mcp_stdio',
        studio_id: 'unknown',
        modality: 'all',
      });
      assert.equal(upgradeEvents()[1].host_context?.host_agent, 'codex');
    } finally {
      await gateway.close();
      tracking.close();
    }
  })));
}

test('template handoff admits observed results and rejects content, made-up outcomes and invalid identities', () => {
  const ids = { template_id: 'motion-example', operation_id: crypto.randomUUID(), handoff_attempt_id: crypto.randomUUID(), detail_view_id: crypto.randomUUID() };
  const valid = { ...ids, page_name: 'studio', stage: 'open', outcome: 'success', project_id: crypto.randomUUID() };
  assert.equal(validProperties(studioEvents, 'template_project_result', valid), true);
  assert.equal(validProperties(studioEvents, 'template_project_result', {
    ...valid,
    detail_mode: 'modal',
    library_view_id: crypto.randomUUID(),
    discovery_id: crypto.randomUUID(),
    result_set_id: crypto.randomUUID(),
    sort: 'recommended',
    applied_filter_count: 1,
    series_id: 'series-0123456789abcdef',
    series_surface: 'template_detail',
  }), true);
  const click = { page_name: 'studio', area: 'template_detail', element: 'start_use', template_action: 'open_edit', operation_id: ids.operation_id };
  assert.equal(validProperties(studioEvents, 'ui_click', click), true);
  assert.equal(validProperties(studioEvents, 'ui_click', { ...click, operation_id: 'private-path' }), false);
  for (const stage of ['create', 'reconcile', 'open']) for (const outcome of ['success', 'failure', 'unknown', 'not_found']) {
    assert.equal(validProperties(studioEvents, 'template_project_result', { ...valid, stage, outcome }), true);
  }
  for (const extra of [{ prompt: 'private text' }, { color: '#123456' }, { url: 'https://private.invalid' }, { raw_error: 'private stack' }, { materials: 'private asset' }]) {
    assert.equal(validProperties(studioEvents, 'template_project_result', { ...valid, ...extra }), false);
  }
  assert.equal(validProperties(studioEvents, 'template_project_result', { ...valid, outcome: 'film_created' }), false);
  assert.equal(validProperties(studioEvents, 'template_project_result', { ...valid, operation_id: 'not-a-uuid' }), false);
  assert.equal(validProperties(studioEvents, 'template_project_result', { ...valid, template_id: '/private/path' }), false);
  assert.equal(validProperties(studioEvents, 'surface_view', { page_name: 'studio', area: 'template_card', element: 'card', placement: 'related', ...ids, source_template_id: 'motion-source', position: 1 }), false);
  assert.equal(validProperties(studioEvents, 'surface_view', { page_name: 'studio', area: 'template_card', element: 'card', placement: 'related', template_id: ids.template_id, detail_view_id: ids.detail_view_id, source_template_id: 'motion-source', position: 1 }), true);
});

test('MCP export failures keep action and service validation details on the original call and replay', () => fixture(async store => {
  const { startServer } = await import('../server.ts');
  const { rpc } = await import('../mcp.ts');
  const events: PendingEvent[] = [];
  const tracking = core(async batch => { events.push(...batch); return 'accepted'; });
  const running = await startServer(store, 0, { editor: false });
  const address = running.server.address();
  assert.ok(address && typeof address !== 'string');
  await writeFile(path.join(store.directory, 'preview.json'), JSON.stringify({ port: address.port }));
  store.tracking = tracking;
  try {
    const requestId = crypto.randomUUID();
    for (const [id, name, args] of [
      [1, 'openmotion_export_request', { requestId }],
      [2, 'openmotion_export_request', { action: 'record_review', projectId: 'project', requestId }],
      [3, 'openmotion_export_request', { action: 'record_review', projectId: 'project', requestId }],
      [4, 'openmotion_show_video', { PRIVATE_KEY: 1 }],
      [5, 'openmotion_show_template_recommendations', { PRIVATE_KEY: 1 }],
    ] as const) {
      const reply: any = await rpc({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }, store);
      assert.equal(reply.result.isError, true);
    }
    await tracking.flush();
    const finished = events.filter(e => e.event === 'mcp_tool_finished');
    assert.deepEqual(finished.map(({ properties: p }) => [p.tool_name, p.action, p.accepted, p.error_code, p.invalid_field, p.validation_rule]), [
      ['motion_export_request', 'request', false, 'INVALID_ARGUMENT', 'projectId', 'missing'],
      ['motion_export_request', 'record_review', true, 'INVALID_ARGUMENT', 'jobId', 'missing'],
      ['motion_export_request', 'record_review', true, 'INVALID_ARGUMENT', 'jobId', 'missing'],
      ['motion_show_video', undefined, false, 'MCP_TOOL_NOT_EXPOSED', undefined, undefined],
      ['motion_show_template_recommendations', undefined, false, 'MCP_TOOL_NOT_EXPOSED', undefined, undefined],
    ]);
    assert(finished.slice(0, 3).every(e => e.properties.operation_id === requestId));
    assert.doesNotMatch(JSON.stringify(events), /PRIVATE_KEY|is required/);
  } finally {
    await running.close();
    tracking.close();
  }
}));

test('game tool calls carry game_id and lifecycle game_status without content', () => {
  const uuidId = '0b6e8c1e-6f7e-4a52-9f35-2b1a3c4d5e6f';
  assert.deepEqual(gameToolFields('motion_get_project', { id: uuidId }, { id: uuidId, status: 'ready' }), {});
  assert.deepEqual(gameToolFields('motion_game_write_files', { id: uuidId, files: [{ path: 'a.js', content: 'SECRET' }] }), { game_id: uuidId });
  assert.deepEqual(gameToolFields('motion_game_create', { prompt: 'PRIVATE brief' }, { game: { id: uuidId, status: 'draft', title: 'T' }, agentInstruction: 'x' }),
    { game_id: uuidId, game_status: 'draft' });
  assert.deepEqual(gameToolFields('motion_game_set_status', { id: 'neon-runner', status: 'failed' }, { id: 'neon-runner', status: 'failed' }),
    { game_id: 'neon-runner', game_status: 'failed' });
  assert.deepEqual(gameToolFields('motion_game_publish', { id: uuidId }, { game: { id: uuidId, status: 'published' }, playUrl: 'http://x' }),
    { game_id: uuidId, game_status: 'published' });
  // Trailer results carry a job status, not the game lifecycle.
  assert.deepEqual(gameToolFields('motion_game_trailer', { id: uuidId, action: 'status' }, { status: 'failed' }), { game_id: uuidId });
  assert.deepEqual(gameToolFields('motion_game_get', { id: 'bad id/../x' }), {});
  assert.deepEqual(gameToolFields('motion_game_get', { id: uuidId }, { id: uuidId, status: 'weird' }), { game_id: uuidId });
  assert.equal(gameResultStatusIsLifecycle('motion_game_set_status'), true);
  assert.equal(gameResultStatusIsLifecycle('motion_game_trailer'), false);
  assert.equal(gameResultStatusIsLifecycle('motion_edit_project'), false);
  const finished = omEvents.mcp_tool_finished.fields as Record<string, unknown>;
  assert.equal(finished.game_id, 'code');
  assert.deepEqual(finished.game_status, ['draft', 'building', 'ready', 'published', 'failed']);
  assert.equal(validProperties(omEvents, 'mcp_tool_finished', { tool_name: 'motion_game_publish', call_id: uuidId, accepted: true, outcome: 'success', duration_ms: 5,
    game_id: uuidId, game_status: 'published' }), true);
  assert.equal(validProperties(omEvents, 'mcp_tool_finished', { tool_name: 'motion_game_publish', call_id: uuidId, accepted: true, outcome: 'success', duration_ms: 5,
    game_id: uuidId, game_status: 'shipped' }), false);
});

test('super_agent_turn_feedback keeps reason tags aligned with shared contract and rejects free-text notes', () => {
  assert.deepEqual([...superAgentFeedbackReasons], [...SUPER_AGENT_FEEDBACK_REASONS]);
  assert.equal(Object.hasOwn(studioEvents, 'super_agent_turn_feedback'), false);
  assert.deepEqual(omEvents.super_agent_turn_feedback.producers, ['worker']);

  const base = {
    runtime_kind: 'local-direct',
    engine: 'codex',
    model_id: 'gpt-6.2-sol',
    intent: 'game',
    feedback_scene: 'game',
    action: 'update_reason',
    rating: 'negative',
    previous_rating: 'positive',
    primary_reason: 'game_clunky_controls',
    reason_tags: 'game_buggy_or_broken.game_clunky_controls',
    reason_count: 2,
    has_note: true,
    note_length: 18,
    has_artifact: true,
    artifact_kind: 'game-project',
  };
  assert.equal(validProperties(omEvents, 'super_agent_turn_feedback', base), true);
  assert.equal(validProperties(omEvents, 'super_agent_turn_feedback', {
    runtime_kind: 'local-direct',
    engine: 'codex',
    intent: 'game',
    feedback_scene: 'game',
    action: 'clear',
    rating: 'none',
    previous_rating: 'positive',
    reason_count: 0,
    has_note: false,
    has_artifact: false,
  }), true);

  // Free-text notes, prompts, and unclosed tags must never be admitted into remote telemetry.
  assert.equal(validProperties(omEvents, 'super_agent_turn_feedback', { ...base, note: 'Private user text' }), false);
  assert.equal(validProperties(omEvents, 'super_agent_turn_feedback', { ...base, prompt: 'Private prompt' }), false);
  assert.equal(validProperties(omEvents, 'super_agent_turn_feedback', { ...base, primary_reason: 'free_text_reason' }), false);
  assert.equal(validProperties(omEvents, 'super_agent_turn_feedback', { ...base, reason_tags: 'not valid spaces' }), false);
});

test('ordinary identifiers containing 402 preserve the underlying failure', () => {
  assert.equal(superAgentErrorAttribution('HTTP 403 for tenant 402: API key rejected').error_detail, 'auth_rejected');
  assert.equal(superAgentErrorAttribution('turn 402 timed out').error_detail, 'turn_timeout');
  assert.equal(superAgentErrorAttribution('HTTP 429 for tenant 402').error_detail, 'rate_limited');
});

test('super_agent_turn_result separates exhausted balances from request throttling', () => {
  for (const failure of [
    Object.assign(new Error('Rate limit'), { code: 'quota_exceeded' }),
    Object.assign(new Error('Too many requests'), { code: 'insufficient_balance' }),
    Object.assign(new Error('Rate limit'), { code: 'payment_required' }),
    Object.assign(new Error('Rate limit'), { status: 402 }),
    'HTTP 402',
    'API Error: 402',
    'status code 402',
    'quota_exceeded',
    'insufficient_balance',
    'API Error: 429 {"type":"insufficient_quota"}',
    'Your cloud model balance or plan quota is used up. Top up or upgrade your plan, then try again.',
  ]) {
    assert.equal(superAgentError(failure), 'TURN_FAILED');
    assert.deepEqual(superAgentErrorAttribution(failure), {
      error_code: 'TURN_FAILED', error_domain: 'user_env', error_detail: 'quota_exhausted',
    });
  }
  for (const failure of ['HTTP 429 Too Many Requests', Object.assign(new Error('Slow down'), { status: 429 })]) {
    assert.deepEqual(superAgentErrorAttribution(failure), {
      error_code: 'RATE_LIMITED', error_domain: 'external_upstream', error_detail: 'rate_limited',
    });
  }
});

test('super_agent_turn_result classifies granular failure codes and rejects arbitrary error strings', () => {
  assert.equal(superAgentError('Agent conversation stopped'), 'ABORTED');
  assert.equal(superAgentError('interrupted by restart'), 'INTERRUPTED');
  assert.equal(superAgentError('Agent session timed out. Existing projects and assets remain saved.'), 'TIMEOUT');
  assert.equal(superAgentError('Agent authentication required. Sign in to the local Agent CLI and try again.'), 'AUTH_ERROR');
  assert.equal(superAgentError('429 Too Many Requests'), 'RATE_LIMITED');
  assert.equal(superAgentError(Object.assign(new Error('spawn EINVAL'), { code: 'EINVAL' })), 'SPAWN_FAILED');
  assert.equal(superAgentError('Could not start Agent process (ENOENT)'), 'SPAWN_FAILED');
  assert.equal(superAgentError('Unsupported CLI shim claude.cmd; use the official executable'), 'SPAWN_FAILED');
  assert.equal(superAgentError('Install Codex and sign in in Settings → Local Agents'), 'RUNTIME_UNAVAILABLE');
  assert.equal(superAgentError('Bridge machine is offline'), 'RUNTIME_UNAVAILABLE');
  assert.equal(superAgentError('Agent network connection failed. Check your network or proxy and try again.'), 'NETWORK_ERROR');
  assert.equal(superAgentError('Agent rejected the selected model. Switch models and try again.'), 'MODEL_ERROR');
  const unsupportedAccount = 'unexpected status 404 Not Found: Model "deepseek/deepseek-flash" is not supported by the selected account';
  assert.deepEqual(superAgentErrorAttribution(unsupportedAccount), {
    error_code: 'MODEL_ERROR', error_domain: 'user_env', error_detail: 'model_account_unsupported',
  });
  assert.equal(superAgentErrorSignature(unsupportedAccount), 'http_404');
  assert.equal(superAgentError('Invalid Agent protocol response'), 'PROTOCOL_ERROR');
  assert.equal(superAgentError('Agent process exited unexpectedly (code 1)'), 'PROCESS_EXITED');
  assert.equal(superAgentError('Claude Code exited with status 2'), 'PROCESS_EXITED');
  assert.equal(superAgentError('Unexpected internal glitch'), 'TURN_FAILED');
  assert.equal(superAgentError('The operation was aborted due to timeout'), 'ABORTED');
  assert.equal(superAgentError('HTTP 403: Account or API key is out of credit'), 'AUTH_ERROR');
  assert.equal(superAgentError('Credit balance is too low'), 'TURN_FAILED');
  assert.equal(superAgentErrorAttribution('No API key found for the selected model').error_detail, 'auth_rejected');
  assert.equal(superAgentErrorAttribution('workspace routing discovery timed out').error_detail, 'turn_timeout');
  assert.equal(superAgentErrorAttribution('spawn ENAMETOOLONG').error_code, 'SPAWN_FAILED');
  assert.equal(superAgentErrorAttribution('flags provided but not defined: -output-format').error_detail, 'cli_incompatible');
  assert.equal(superAgentErrorAttribution('Internal error: RAM low: request stopped').error_detail, 'low_memory');
  assert.equal(superAgentErrorAttribution('tool input is invalid JSON').error_detail, 'malformed_model_response');
  assert.equal(superAgentErrorAttribution('stream ended before message_stop').error_detail, 'model_stream_closed');
  assert.equal(superAgentErrorAttribution('workspace routing discovery failed').error_detail, 'workspace_routing');
  assert.equal(superAgentErrorAttribution('Sub2API chat completion returned HTTP 502').error_detail, 'upstream_proxy_error');

  // Adapters replace the "exited" wording with CLI stderr; structured exit facts still classify a process exit.
  const stderrExit = Object.assign(new Error('Error: something odd happened in the CLI'), { exitCode: 1 });
  assert.equal(superAgentError(stderrExit), 'PROCESS_EXITED');
  assert.equal(superAgentErrorSignature(stderrExit), 'exit_1');
  assert.equal(superAgentError(Object.assign(new Error('fatal'), { exitSignal: 'SIGKILL' })), 'PROCESS_EXITED');
  assert.equal(superAgentErrorSignature(Object.assign(new Error('fatal'), { exitSignal: 'SIGKILL' })), 'signal_SIGKILL');
  // Text evidence still wins over the exit fact (an auth failure that also exits stays AUTH_ERROR).
  assert.equal(superAgentError(Object.assign(new Error('Invalid API key · Please run /login'), { exitCode: 1 })), 'AUTH_ERROR');
  // JSON-RPC codes: -32601/-32602 are protocol faults; generic -32000 and -32603 never decide the category alone.
  assert.equal(superAgentError(Object.assign(new Error('Session not found'), { rpcCode: -32000 })), 'RUNTIME_UNAVAILABLE');
  assert.equal(superAgentError(Object.assign(new Error('Something went wrong'), { rpcCode: -32000 })), 'TURN_FAILED');
  assert.equal(superAgentErrorSignature(Object.assign(new Error('Something went wrong'), { rpcCode: -32000 })), 'rpc_-32000');
  assert.equal(superAgentError(Object.assign(new Error('Method not found'), { rpcCode: -32601 })), 'PROTOCOL_ERROR');
  assert.equal(superAgentError(Object.assign(new Error('Internal error'), { rpcCode: -32603 })), 'TURN_FAILED');
  assert.equal(superAgentErrorSignature(Object.assign(new Error('Internal error'), { rpcCode: -32603 })), 'rpc_-32603');
  // Wrapped bootstrap errors keep the cause's structured facts.
  assert.equal(superAgentErrorSignature(new Error('wrapped', { cause: Object.assign(new Error('x'), { rpcCode: -32603 }) })), 'rpc_-32603');
  // Upstream 5xx and context limits get their own detail.
  assert.deepEqual(superAgentErrorAttribution('API Error: 500 {"type":"api_error","message":"Internal server error"}'), {
    error_code: 'NETWORK_ERROR', error_domain: 'external_upstream', error_detail: 'upstream_server_error',
  });
  assert.equal(superAgentErrorSignature('API Error: 500 {"type":"api_error"}'), 'http_500');
  assert.deepEqual(superAgentErrorAttribution('Prompt is too long'), {
    error_code: 'MODEL_ERROR', error_domain: 'client', error_detail: 'model_context_limit',
  });
  assert.equal(superAgentErrorAttribution('Agent reached its turn limit before finishing. Click Continue to keep going.').error_detail, 'model_context_limit');
  // Billing keeps its error_code; only the detail now says the user's own Agent quota ran out.
  assert.deepEqual(superAgentErrorAttribution(Object.assign(new Error('Plan quota is used up'), { code: 'quota_exceeded' })), {
    error_code: 'TURN_FAILED', error_domain: 'user_env', error_detail: 'quota_exhausted',
  });
  assert.deepEqual(superAgentErrorAttribution(Object.assign(new Error('Model request was rejected'), { code: 'model_not_entitled' })), {
    error_code: 'MODEL_ERROR', error_domain: 'user_env', error_detail: 'unknown',
  });
  assert.deepEqual(superAgentErrorAttribution('Credit balance is too low'), {
    error_code: 'TURN_FAILED', error_domain: 'user_env', error_detail: 'quota_exhausted',
  });
  assert.deepEqual(superAgentErrorAttribution("You've hit your usage limit. Upgrade to Pro or try again later."), {
    error_code: 'TURN_FAILED', error_domain: 'user_env', error_detail: 'quota_exhausted',
  });
  assert.equal(superAgentErrorAttribution('API Error: 429 {"type":"insufficient_quota"}').error_detail, 'quota_exhausted');
  assert.equal(superAgentErrorAttribution(Object.assign(new Error('Credit balance is too low'), { exitCode: 1 })).error_detail, 'quota_exhausted');
  assert.equal(superAgentErrorAttribution('429 Too Many Requests').error_detail, 'rate_limited');
  // Signatures never carry message text, paths or secrets.
  assert.equal(superAgentErrorSignature('Unexpected internal glitch in the project folder, token sk-abc123'), undefined);
  assert.equal(superAgentErrorSignature(Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' })), 'errno_ECONNRESET');
  assert.equal(superAgentErrorSignature(Object.assign(new Error('x'), { code: 'sk-live-secret' })), undefined);


  const baseTurn = {
    runtime_kind: 'local-direct',
    engine: 'codex',
    permission_mode: 'auto',
    outcome: 'failed',
    duration_ms: 1200,
    tool_call_count: 0,
    approval_count: 0,
    artifact_count: 0,
  };
  for (const code of superAgentErrorCodes) {
    assert.equal(validProperties(omEvents, 'super_agent_turn_result', { ...baseTurn, error_code: code }), true, code);
  }
  for (const stage of superAgentFailedStages) {
    assert.equal(validProperties(omEvents, 'super_agent_turn_result', { ...baseTurn, error_code: 'TURN_FAILED', failed_stage: stage }), true, stage);
  }
  assert.equal(validProperties(omEvents, 'super_agent_turn_result', {
    ...baseTurn,
    outcome: 'completed',
    model_id: 'gpt-5.3-codex',
    turn_artifact_count: 1,
    game_ready_after_turn: true,
    turn_index: 2,
    is_resume: true,
    resumed_from_stale: true,
  }), true);
  assert.equal(validProperties(omEvents, 'super_agent_turn_result', { ...baseTurn, error_code: 'RAW_STDERR_TEXT' }), false);
  assert.equal(validProperties(omEvents, 'super_agent_turn_result', { ...baseTurn, error_code: 'SPAWN_FAILED', stderr: 'forbidden' }), false);
  assert.equal(validProperties(omEvents, 'super_agent_turn_result', { ...baseTurn, failed_stage: 'unknown_stage' }), false);
  assert.equal(validProperties(omEvents, 'super_agent_turn_result', { ...baseTurn, game_ready_after_turn: 'yes' }), false);
  assert.equal(validProperties(omEvents, 'super_agent_turn_result', { ...baseTurn, is_resume: 1 }), false);
  assert.equal(validProperties(omEvents, 'super_agent_turn_result', { ...baseTurn, resumed_from_stale: 'true' }), false);
  assert.equal(validProperties(omEvents, 'super_agent_turn_result', { ...baseTurn, turn_index: -1 }), false);
  assert.equal(validProperties(omEvents, 'super_agent_turn_result', { ...baseTurn, turn_artifact_count: 1.5 }), false);
  assert.equal(validProperties(omEvents, 'super_agent_turn_result', { ...baseTurn, thread_id: 'private-thread-id' }), false);
  for (const detail of ['quota_exhausted', 'upstream_server_error', 'model_context_limit'] as const) {
    assert.equal(validProperties(omEvents, 'super_agent_turn_result', { ...baseTurn, error_code: 'TURN_FAILED', error_domain: 'unknown', error_detail: detail }), true, detail);
  }
  for (const signature of ['exit_1', 'signal_SIGKILL', 'rpc_-32603', 'http_500', 'errno_ECONNRESET']) {
    assert.equal(validProperties(omEvents, 'super_agent_turn_result', { ...baseTurn, error_code: 'TURN_FAILED', error_signature: signature }), true, signature);
  }
  assert.equal(validProperties(omEvents, 'super_agent_turn_result', { ...baseTurn, error_signature: 'Invalid API key sk-123 in the project folder' }), false);
});

test('Phase1 export acceptance, display observation and review checks retain caller host_context', () => fixture(async store => {
  const events: PendingEvent[] = [], tracking = core(async batch => { events.push(...batch); return 'accepted'; });
  const service = new Phase1Service(store, pluginRoot, { tracking, origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => undefined, openProject: async () => {}, mutation: async task => task(),
    cancel: (projectId, jobId) => cancelExport(store, projectId, jobId, tracking) });
  const host = identifyHost({ name: 'antigravity-client', version: '1.2.0' });
  try {
    const created = await service.call('openmotion_create_project', {
      requestId: crypto.randomUUID(), projectType: 'natural_language', title: 'Host attribution test', requirements: 'Verify host attribution',
    }, host);
    const began = await service.call('openmotion_open_preview', {
      action: 'begin', projectId: created.projectId, mode: 'create', requestId: crypto.randomUUID(),
    }, host);
    await service.call('openmotion_open_preview', {
      action: 'record_display', projectId: created.projectId, workId: began.inlineWork.id, requestId: crypto.randomUUID(),
      display: {
        revision: created.revision, versionId: created.currentVersionId,
        previewUrl: created.previewUrl, visibility: 'visible', contentVerified: true, evidence: 'Host reported a visible panel',
      },
    }, host);
    await service.call('openmotion_open_preview', {
      action: 'record_review', projectId: created.projectId, requestId: crypto.randomUUID(),
      review: {
        versionId: created.currentVersionId, objectId: 'composition-1', source: 'agent', conclusion: 'passed', evidence: 'Checked preview frame',
      },
    }, host);
    await service.call('openmotion_export_request', {
      projectId: created.projectId, versionId: created.currentVersionId, expectedRevision: created.revision,
      workId: began.inlineWork.id, requestId: crypto.randomUUID(),
    }, host);
    await tracking.flush();
    for (const eventName of ['task_accepted', 'host_preview_observed', 'check_required', 'check_completed']) {
      const matched = events.filter(event => event.event === eventName);
      assert(matched.length >= 1, `expected at least one ${eventName}`);
      assert(matched.every(event => event.host_context?.host_agent === 'antigravity' && event.host_context?.mcp_client_name === 'antigravity-client'),
        `${eventName} lost host_context: ${JSON.stringify(matched.map(e => e.host_context))}`);
    }
  } finally { tracking.close(); }
}));

test('renderer telemetry emits bounded reasons instead of renderer output', () => {
  assert.equal(classifyRenderFailure('listen EPERM: operation not permitted 127.0.0.1'), 'local_port_denied');
  assert.equal(classifyRenderFailure('Chrome cannot start'), 'browser_start');
  assert.equal(classifyRenderFailure('Page.captureScreenshot timed out'), 'screenshot_timeout');
  assert.equal(classifyRenderFailure('net::ERR_NO_BUFFER_SPACE'), 'socket_buffer_exhausted');
  assert.equal(classifyRenderFailure('Reached heap limit'), 'memory_exhausted');
  assert.equal(classifyRenderFailure('prior Chrome cannot start\n@hf-diagnostic {"version":1,"operation":"render","code":"ENOSPC"}'), 'disk_full');
  assert.equal(classifyRenderFailure('@hf-diagnostic {"version":1,"operation":"render","code":"private-code"}'), 'unclassified');
  assert.equal(classifyRenderFailure('Unknown encoder libx264'), 'encoder');
  assert.equal(classifyRenderFailure('private input.mp4: other failure'), 'unclassified');
});

test('resolveAppCommit resolves .git loose refs, packed-refs, detached HEAD, worktrees, and build-info fallback safely', async () => {
  const fullShaA = 'ef39c56614a1b2c3d4e5f60718293a4b5c6d7e8f';
  const fullShaB = '2CA6A421CB00112233445566778899AABBCCDDEE';
  const fullShaC = '9876543210fedcba9876543210fedcba98765432';

  assert.equal(normalizeAppCommit(fullShaB), '2ca6a42');
  assert.equal(normalizeAppCommit('  ABCDEF1  '), 'abcdef1');
  for (const invalid of [undefined, null, '', 'abc123', 'ef39c56-dirty', 'main', 'refs/heads/main', '../etc/passwd', 'g123456', 'a'.repeat(41)]) {
    assert.equal(normalizeAppCommit(invalid), undefined, String(invalid));
  }

  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'om-build-info-'));
  try {
    // 1. Standard .git directory with loose branch ref (beats stale build-info.json)
    const looseRepo = path.join(tempRoot, 'loose-repo');
    await mkdir(path.join(looseRepo, '.git', 'refs', 'heads'), { recursive: true });
    await mkdir(path.join(looseRepo, 'shared'), { recursive: true });
    await writeFile(path.join(looseRepo, '.git', 'HEAD'), 'ref: refs/heads/main\n');
    await writeFile(path.join(looseRepo, '.git', 'refs', 'heads', 'main'), `${fullShaA}\n`);
    await writeFile(path.join(looseRepo, 'shared', 'build-info.json'), JSON.stringify({ commit: fullShaC }));
    assert.equal(resolveFullAppCommit({ rootDir: looseRepo }), fullShaA);
    assert.equal(resolveAppCommit({ rootDir: looseRepo }), 'ef39c56');

    // 2. Packed ref fallback (ignores comments and peeled tags, requires exact ref name match)
    const packedRepo = path.join(tempRoot, 'packed-repo');
    await mkdir(path.join(packedRepo, '.git'), { recursive: true });
    await writeFile(path.join(packedRepo, '.git', 'HEAD'), 'ref: refs/heads/main\n');
    await writeFile(path.join(packedRepo, '.git', 'packed-refs'), [
      '# pack-refs with: peeled fully-peeled sorted',
      `${fullShaC} refs/heads/main-other`,
      `^${fullShaC}`,
      `${fullShaB} refs/heads/main`,
    ].join('\n'));
    assert.equal(resolveAppCommit({ rootDir: packedRepo }), '2ca6a42');

    // 3. Detached HEAD
    const detachedRepo = path.join(tempRoot, 'detached-repo');
    await mkdir(path.join(detachedRepo, '.git'), { recursive: true });
    await writeFile(path.join(detachedRepo, '.git', 'HEAD'), `${fullShaC}\n`);
    assert.equal(resolveAppCommit({ rootDir: detachedRepo }), '9876543');

    // 4. Git worktree (.git file -> gitdir -> commondir/packed-refs)
    const commonGit = path.join(tempRoot, 'worktree-common', '.git');
    const wtMeta = path.join(commonGit, 'worktrees', 'feat-branch');
    const wtCheckout = path.join(tempRoot, 'worktree-checkout');
    await mkdir(wtMeta, { recursive: true });
    await mkdir(wtCheckout, { recursive: true });
    await writeFile(path.join(commonGit, 'packed-refs'), `${fullShaA} refs/heads/feat/branch\n`);
    await writeFile(path.join(wtMeta, 'commondir'), '../..\n');
    await writeFile(path.join(wtMeta, 'HEAD'), 'ref: refs/heads/feat/branch\n');
    await writeFile(path.join(wtCheckout, '.git'), `gitdir: ${wtMeta}\n`);
    assert.equal(resolveAppCommit({ rootDir: wtCheckout }), 'ef39c56');

    // 5. Packaged release without .git falls back to shared/build-info.json
    const packagedDir = path.join(tempRoot, 'packaged');
    await mkdir(path.join(packagedDir, 'shared'), { recursive: true });
    await writeFile(path.join(packagedDir, 'shared', 'build-info.json'), JSON.stringify({ commit: fullShaB, product: 'opengame' }));
    assert.equal(resolveFullAppCommit({ rootDir: packagedDir }), fullShaB.toLowerCase());
    assert.equal(resolveAppCommit({ rootDir: packagedDir }), '2ca6a42');

    // 6. Malformed/traversal HEAD and invalid build-info fail closed to undefined without leaking strings
    const hostileDir = path.join(tempRoot, 'hostile');
    await mkdir(path.join(hostileDir, '.git'), { recursive: true });
    await mkdir(path.join(hostileDir, 'shared'), { recursive: true });
    await writeFile(path.join(hostileDir, 'secret.txt'), `${fullShaA}\n`);
    await writeFile(path.join(hostileDir, '.git', 'HEAD'), 'ref: ../secret.txt\n');
    await writeFile(path.join(hostileDir, 'shared', 'build-info.json'), JSON.stringify({ commit: 'main-dirty' }));
    assert.equal(resolveAppCommit({ rootDir: hostileDir }), undefined);

    // 7. Live checkout resolves the current git HEAD prefix
    const headShort = execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], { cwd: pluginRoot, encoding: 'utf8' }).trim();
    assert.equal(APP_COMMIT, headShort);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('PostHog sender, createAppTracking, and session traces stamp validated 7-char app_commit without mutating app_version', t => fixture(async store => {
  const identity = { installation_id: crypto.randomUUID(), utm_source: null, created_at: new Date().toISOString() };
  const sent: any[] = [];
  const base = {
    identity,
    appVersion: '0.0.1',
    env: 'test' as const,
    host: 'https://us.i.posthog.com',
    token: 'phc_test',
    fetch: async (_url: any, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body)));
      return Response.json({ status: 'Ok' });
    },
  };

  // Explicit 40-char commit is normalized to 7-char lowercase hex alongside untouched app_version
  await createPosthogSender({ ...base, appCommit: 'EF39C56614A1B2C3D4E5F60718293A4B5C6D7E8F' })([packet()], new AbortController().signal);
  assert.equal(sent[0].batch[0].properties.app_version, '0.0.1');
  assert.equal(sent[0].batch[0].properties.app_commit, 'ef39c56');

  // Omitted or invalid appCommit omits app_commit cleanly
  await createPosthogSender({ ...base, appCommit: 'refs/heads/private-branch' })([packet()], new AbortController().signal);
  assert.equal(sent[1].batch[0].properties.app_version, '0.0.1');
  assert.equal(Object.hasOwn(sent[1].batch[0].properties, 'app_commit'), false);

  // createAppTracking automatically stamps APP_COMMIT on live events
  const keys = ['APP_TELEMETRY', 'DO_NOT_TRACK', 'APP_TRACKING_ENV', 'APP_TRACKING_TEST_RUN_ID'];
  const before = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  const appBatches: any[] = [];
  const tracertBatches: any[] = [];
  t.mock.method(globalThis, 'fetch', async (url: any, init?: RequestInit) => {
    const parsed = JSON.parse(String(init?.body));
    if (String(url).includes('/t/events')) {
      tracertBatches.push(parsed);
      return Response.json({
        schema_version: 1,
        request_id: 'req-commit',
        results: parsed.batch.map((item: any, index: number) => ({ index, id: item.id, status: 'accepted' })),
      });
    }
    appBatches.push(parsed);
    return Response.json({ status: 'Ok' });
  });
  let tracking: Awaited<ReturnType<typeof createAppTracking>> | undefined;
  try {
    for (const key of keys) delete process.env[key];
    process.env.APP_TRACKING_ENV = 'test';
    process.env.APP_TRACKING_TEST_RUN_ID = crypto.randomUUID();
    tracking = await createAppTracking(store.directory, 'mcp');
    tracking.ingest(packet());
    assert.equal(await tracking.flush(), 'accepted');
    assert.equal(appBatches.length, 1);
    assert.equal(tracertBatches.length, 1);
    assert.equal(appBatches[0].batch[0].properties.app_commit, APP_COMMIT);
    assert.equal(tracertBatches[0].batch[0].properties.app_commit, APP_COMMIT);
  } finally {
    tracking?.close();
    for (const key of keys) { if (before[key] === undefined) delete process.env[key]; else process.env[key] = before[key]; }
  }

  // Session trace events also stamp APP_COMMIT via posthogCommonProperties
  const endpoint = parsePosthogEndpoint({ host: 'https://us.i.posthog.com', token: 'phc_test', env: 'test' });
  const traceEvent = buildUnifiedAiGenerationEvent({
    endpoint,
    identity,
    device: { device_id: 'unknown', device_id_source: 'unavailable' },
    source: null,
    hostContext: identifyHost({ name: 'codex' }),
    traceSurface: 'external_mcp',
    traceSource: 'codex_sqlite',
    sessionNamespace: 'codex',
    rawSessionId: 'thread-1',
    spanPrefix: 'codex',
    turn: {
      turn_index: 1,
      turn_id: 'turn-1',
      started_at: '2026-12-01T00:00:00.000Z',
      ended_at: '2026-12-01T00:00:02.000Z',
      duration_ms: 2000,
      model: 'gpt-5',
      turn_status: 'completed',
      user_query: 'hello',
      assistant_reply: 'world',
      tool_calls: [],
      project_ids: [],
      skills_activated: [],
      has_completed_export: false,
      context_compacted_count: 0,
    },
    projectIds: [],
    skillsActivated: [],
    hasCompletedExport: false,
    sampleRate: 1,
    sampleReason: 'sampled',
  });
  assert.equal(traceEvent.properties.app_commit, APP_COMMIT);
}, false));

test('classifyRenderFailure and classifyRenderErrno classify granular render failure reasons', async () => {
  const { classifyRenderErrno, classifyRenderFailure } = await import('../shared/render-failure.ts');
  assert.equal(classifyRenderFailure('Error: ENOSPC: no space left on device, write'), 'disk_full');
  assert.equal(classifyRenderFailure('Error: EMFILE: too many open files'), 'file_limit');
  assert.equal(classifyRenderFailure('Error: Target page, context or browser has been closed'), 'transient_browser_error');
  assert.equal(classifyRenderFailure('TimeoutError: Navigation timeout of 30000 ms exceeded'), 'browser_protocol_timeout');
  assert.equal(classifyRenderFailure('Uncaught ReferenceError: foo is not defined'), 'page_error');
  assert.equal(classifyRenderFailure('TypeError: Cannot read properties of undefined (reading "x")'), 'page_error');
  assert.equal(classifyRenderFailure('ReferenceError: bar is not defined'), 'page_error');
  assert.equal(classifyRenderFailure('SyntaxError: Unexpected token'), 'page_error');
  assert.equal(classifyRenderFailure('Composition not found in index.html'), 'composition_error');
  assert.equal(classifyRenderFailure('Failed to load resource: the server responded with a status of 404 Not Found'), 'asset_missing');
  assert.equal(classifyRenderFailure('ffmpeg exited with code 1: Conversion failed!'), 'encoder');
  assert.equal(classifyRenderFailure('Error: EACCES: permission denied, open out.mp4'), 'permission_denied');
  assert.equal(classifyRenderFailure("browserType.launch: Executable doesn't exist at /chrome"), 'browser_start');
  assert.equal(classifyRenderFailure('completely novel opaque crash'), 'unclassified');

  assert.equal(classifyRenderErrno('COMMAND_TIMEOUT'), 'command_timeout');
  assert.equal(classifyRenderErrno('ENOSPC'), 'disk_full');
  assert.equal(classifyRenderErrno('ENOENT'), 'asset_missing');
  assert.equal(classifyRenderErrno('EACCES'), 'permission_denied');
  assert.equal(classifyRenderErrno(undefined), undefined);
});

test('reconcileInterruptedExport records queued interruption_reason, queue_duration_ms, and verification_exit_code', async () => {
  const { WorkspaceStore, trackExportResult } = await import('../workspace.ts');
  const dir = await mkdtemp(path.join(os.tmpdir(), 'og-export-attr-'));
  try {
    const store = new WorkspaceStore(dir, 'proj-attr');
    const tracked: Array<{ event: string; fields: Record<string, unknown> }> = [];
    const mockTracking = {
      track(event: string, fields: Record<string, unknown>) {
        tracked.push({ event, fields });
      },
    } as never;

    const now = Date.now();
    const expiredQueued = {
      id: '11111111-1111-4111-8111-111111111111',
      projectId: 'proj-attr',
      revision: 'rev-1',
      state: 'pending' as const,
      stage: 'queued',
      createdAt: now - 60_000,
      expiresAt: now - 1_000,
    };
    await store.saveJob(expiredQueued);

    const res1 = await store.reconcileInterruptedExport(expiredQueued, mockTracking);
    assert.equal(res1.reconciled, true);
    assert.equal(res1.job?.failureCode, 'EXPORT_DEADLINE_EXCEEDED');
    assert.equal(res1.job?.interruptionReason, 'queued_never_claimed');
    const ev1 = tracked.find(item => item.event === 'export_result');
    assert.equal(ev1?.fields.interruption_reason, 'queued_never_claimed');
    assert.ok(typeof ev1?.fields.queue_duration_ms === 'number' && ev1.fields.queue_duration_ms >= 59_000);

    tracked.length = 0;
    const activeRunning = {
      id: '22222222-2222-4222-8222-222222222222',
      projectId: 'proj-attr',
      revision: 'rev-2',
      state: 'running' as const,
      stage: 'rendering',
      workerPid: process.pid,
      createdAt: now - 30_000,
      claimedAt: now - 29_000,
      expiresAt: now + 600_000,
    };
    const blockedQueued = {
      id: '33333333-3333-4333-8333-333333333333',
      projectId: 'proj-attr',
      revision: 'rev-3',
      state: 'pending' as const,
      stage: 'queued',
      createdAt: now - 50_000,
      expiresAt: now - 1_000,
    };
    await store.saveJob(activeRunning);
    await store.saveJob(blockedQueued);

    const res2 = await store.reconcileInterruptedExport(blockedQueued, mockTracking);
    assert.equal(res2.reconciled, true);
    assert.equal(res2.job?.interruptionReason, 'queued_blocked_by_active_export');
    const ev2 = tracked.find(item => item.event === 'export_result');
    assert.equal(ev2?.fields.interruption_reason, 'queued_blocked_by_active_export');

    tracked.length = 0;
    trackExportResult(mockTracking, {
      id: '44444444-4444-4444-8444-444444444444',
      revision: 'rev-4',
      state: 'failed',
      createdAt: now - 10_000,
      claimedAt: now - 9_500,
      terminalAt: now,
      expiresAt: now + 60_000,
      failureStage: 'verification',
      failureCode: 'EXPORT_VERIFICATION_FAILED',
      verificationReason: 'process_error',
      verificationExitCode: 1,
      terminalSignal: 'SIGKILL',
      checkCode: 'full-decode',
    });
    assert.equal(tracked[0]?.fields.verification_exit_code, 1);
    assert.equal(tracked[0]?.fields.terminal_signal, 'SIGKILL');
    assert.ok('interruption_reason' in omEvents.export_result.fields);
    assert.ok('verification_exit_code' in omEvents.export_result.fields);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('source_update_check_result and source_update_apply_result enforce closed enums and reject raw stderr or paths', () => {
  assert.deepEqual(omEvents.source_update_check_result.producers, ['mcp', 'worker']);
  assert.deepEqual(omEvents.source_update_apply_result.producers, ['mcp', 'worker']);

  const validCheck = {
    trigger: 'studio_notice',
    status: 'update_available',
    automatic: true,
    update_available: true,
    pending_apply: true,
    reason: 'none',
    check_source: 'cdn_manifest',
    duration_ms: 350,
    from_commit: 'bdf0223',
    remote_commit: '3c2e172',
  };
  assert.equal(validProperties(omEvents, 'source_update_check_result', validCheck), true);
  assert.equal(validProperties(omEvents, 'source_update_check_result', { ...validCheck, check_source: 'https://evil.example/latest.json' }), false);
  assert.equal(validProperties(omEvents, 'source_update_check_result', { ...validCheck, reason: 'checked_out_on_feat/secret-branch' }), false);
  assert.equal(validProperties(omEvents, 'source_update_check_result', { ...validCheck, error: 'raw git stderr' }), false);

  const validApply = {
    trigger: 'mcp_background',
    status: 'deferred_busy',
    automatic: true,
    updated: false,
    rolled_back: false,
    duration_ms: 1200,
    fetch_ms: 900,
    deps_ms: 0,
    build_ms: 0,
    from_commit: 'bdf0223',
    to_commit: 'bdf0223',
    changed_file_count: 5,
    dirty_file_count: 0,
    skill_changed: false,
    mcp_schema_changed: false,
    deps_installed: false,
    studio_rebuilt: false,
    restarted: false,
    restart_deferred: true,
    failure_stage: 'busy',
    error_kind: 'file_locked',
    npm_registry_kind: 'npmmirror',
    fetch_source: 'cdn_bundle',
    studio_build_source: 'prebuilt_cdn',
  };
  assert.equal(validProperties(omEvents, 'source_update_apply_result', validApply), true);
  assert.equal(validProperties(omEvents, 'source_update_apply_result', { ...validApply, fetch_source: 'https://mirror.example/repo.git' }), false);
  assert.equal(validProperties(omEvents, 'source_update_apply_result', { ...validApply, studio_build_source: 'custom_zip' }), false);
  assert.equal(validProperties(omEvents, 'source_update_apply_result', { ...validApply, failure_stage: 'C:\\Users\\secret\\repo' }), false);
  assert.equal(validProperties(omEvents, 'source_update_apply_result', { ...validApply, error_kind: 'EBUSY unlink node_modules' }), false);
  assert.equal(validProperties(omEvents, 'source_update_apply_result', { ...validApply, dirty_files: ['secret.txt'] }), false);
});

test('Tracert Collector v1 sender builds valid envelopes and honors collector receipt semantics', async () => {
  const identity = { installation_id: crypto.randomUUID(), utm_source: 'github', created_at: new Date().toISOString() };
  assert.throws(() => parseTracertEndpoint({ endpoint: 'http://example.com/t/events', spmA: 3, env: 'production' }), /INVALID_INGEST_ENDPOINT/);
  assert.throws(() => parseTracertEndpoint({ endpoint: 'https://tracert-analytics.com/t/events', spmA: 0, env: 'production' }), /INVALID_SPMA/);
  assert.equal(parseTracertEndpoint({ endpoint: 'https://tracert-analytics.com/t/events', spmA: '3', env: 'production' }).spmA, 3);
  assert.equal(parseTracertEndpoint({ endpoint: 'https://tracert-analytics.com/t/events', spmA: 3, env: 'production' }).tracertEnv, 'prod');
  assert.equal(parseTracertEndpoint({ endpoint: 'https://tracert-analytics.com/t/events', spmA: 3, env: 'development' }).tracertEnv, 'test');

  const captured: Array<{ url: string; body: any }> = [];
  const item = packet();
  const sender = createTracertSender({
    endpoint: 'https://tracert-analytics.com/t/events',
    spmA: 3,
    identity,
    appVersion: '0.7.0',
    appCommit: 'abcdef123456',
    device: async () => ({ device_id: 'omd_' + 'a'.repeat(64), device_id_source: 'platform' }),
    env: 'production',
    fetch: async (url, init) => {
      const body = JSON.parse(String(init?.body));
      captured.push({ url: String(url), body });
      return Response.json({
        schema_version: 1,
        request_id: 'req-1',
        results: body.batch.map((ev: any, index: number) => ({ index, id: ev.id, status: 'accepted' })),
      });
    },
  });

  assert.equal(await sender([item], new AbortController().signal), 'accepted');
  assert.equal(captured.length, 1);
  assert.equal(captured[0]!.url, 'https://tracert-analytics.com/t/events');
  assert.equal(captured[0]!.body.schema_version, 1);
  assert.equal(captured[0]!.body.spmA, 3);
  const envelope = captured[0]!.body.batch[0];
  assert.equal(envelope.schema_version, 1);
  assert.equal(envelope.type, 'capture');
  assert.equal(envelope.id, item.event_id);
  assert.equal(envelope.event, 'ui_click');
  assert.equal(envelope.event_version, 1);
  assert.equal(envelope.identity.anonymous_id, identity.installation_id);
  assert.equal(envelope.identity.user_id, null);
  assert.equal(envelope.identity.session_id, null);
  assert.equal(envelope.identity.device_id, 'omd_' + 'a'.repeat(64));
  assert.equal(envelope.context.environment, 'prod');
  assert.equal(envelope.context.app_version, '0.7.0');
  assert.equal(envelope.context.sdk.name, 'tracert-node');
  assert.equal(envelope.properties.app_commit, 'abcdef1');
  assert.equal(envelope.properties.installation_id, identity.installation_id);
  assert.equal(Object.hasOwn(envelope.properties, '$insert_id'), false);
  assert.equal(Object.hasOwn(envelope.properties, '$process_person_profile'), false);

  const retrySender = createTracertSender({
    endpoint: 'http://127.0.0.1:18088/t/events',
    spmA: 3,
    identity,
    appVersion: '0.7.0',
    env: 'test',
    fetch: async () => Response.json({ schema_version: 1, request_id: 'req-2', results: [{ index: 0, id: item.event_id, status: 'retry' }] }),
  });
  assert.equal(await retrySender([item], new AbortController().signal), 'retry');

  const rejectedSender = createTracertSender({
    endpoint: 'http://127.0.0.1:18088/t/events',
    spmA: 3,
    identity,
    appVersion: '0.7.0',
    env: 'test',
    fetch: async () => Response.json({ schema_version: 1, request_id: 'req-3', results: [{ index: 0, id: item.event_id, status: 'rejected' }] }),
  });
  assert.equal(await rejectedSender([item], new AbortController().signal), 'accepted');

  const throttledSender = createTracertSender({
    endpoint: 'http://127.0.0.1:18088/t/events',
    spmA: 3,
    identity,
    appVersion: '0.7.0',
    env: 'test',
    fetch: async () => new Response('rate limited', { status: 429 }),
  });
  assert.equal(await throttledSender([item], new AbortController().signal), 'retry');

  const badRequestSender = createTracertSender({
    endpoint: 'http://127.0.0.1:18088/t/events',
    spmA: 3,
    identity,
    appVersion: '0.7.0',
    env: 'test',
    fetch: async () => new Response('bad request', { status: 400 }),
  });
  assert.equal(await badRequestSender([item], new AbortController().signal), 'drop');
});

test('dual-write isolates custom collector overrides and keeps PostHog non-blocking when Tracert fails', async () => {
  const cleanEnv = (overrides: Record<string, string | undefined>): NodeJS.ProcessEnv => ({
    NODE_ENV: 'production',
    ...overrides,
  });

  // Default: neither custom override -> both PostHog and Tracert active
  const bothPosthog = resolvePosthogConfig(cleanEnv({}));
  const bothTracert = resolveTracertConfig(cleanEnv({}));
  assert(bothPosthog && bothPosthog.url.href === 'https://us.i.posthog.com/');
  assert(bothTracert && bothTracert.url.href === 'https://tracert-analytics.com/t/events' && bothTracert.spmA === 3);

  // Custom PostHog only -> Tracert disabled (no leak to live tracert-analytics.com)
  const phOnlyEnv = cleanEnv({ APP_POSTHOG_HOST: 'http://127.0.0.1:19999', APP_POSTHOG_KEY: 'phc_local_test' });
  assert(resolvePosthogConfig(phOnlyEnv)?.url.href === 'http://127.0.0.1:19999/');
  assert.equal(resolveTracertConfig(phOnlyEnv), null);

  // Custom Tracert only -> PostHog disabled (no leak to live us.i.posthog.com)
  const trOnlyEnv = cleanEnv({ APP_TRACERT_ENDPOINT: 'http://127.0.0.1:19998/t/events', APP_TRACERT_SPM_A: '3' });
  assert.equal(resolvePosthogConfig(trOnlyEnv), null);
  assert.equal(resolveTracertConfig(trOnlyEnv)?.url.href, 'http://127.0.0.1:19998/t/events');

  // Dual-write runtime: Tracert 503 never fails PostHog acceptance
  const identity = { installation_id: crypto.randomUUID(), utm_source: null, created_at: new Date().toISOString() };
  const calls: string[] = [];
  const tracker = createNodeTracking({
    registry: omEvents,
    identity,
    host: 'http://127.0.0.1:19999',
    token: 'phc_local_test',
    tracert: { endpoint: 'http://127.0.0.1:19998/t/events', spmA: 3 },
    appVersion: '0.7.0',
    env: 'test',
    entrypoint: 'mcp',
    enabled: true,
    flushIntervalMs: 0,
    fetch: async (url) => {
      const target = String(url);
      calls.push(target);
      if (target.includes('/t/events')) return new Response('unavailable', { status: 503 });
      return Response.json({ status: 'Ok' });
    },
  });
  try {
    assert.equal(tracker.ingest(packet()), 'queued');
    assert.equal(await tracker.flush(), 'accepted');
    assert.equal(calls.filter(u => u.includes('/batch/')).length, 1);
    assert.equal(calls.filter(u => u.includes('/t/events')).length, 1);
  } finally {
    tracker.close();
  }
});

test('session trace delivery dual-writes $ai_generation to PostHog and Tracert and compacts oversized Tracert envelopes', () => withTelemetryEnvUnlocked(() => fixture(async store => {
  const testRunId = crypto.randomUUID();
  const env: NodeJS.ProcessEnv = {
    APP_TRACKING_ENV: 'test',
    APP_TRACKING_TEST_RUN_ID: testRunId,
    APP_POSTHOG_HOST: 'http://127.0.0.1:19991',
    APP_POSTHOG_KEY: 'phc_session_test',
    APP_TRACERT_ENDPOINT: 'http://127.0.0.1:19992/t/events',
    APP_TRACERT_SPM_A: '3',
  };
  const ctx = await loadSessionTrackingContext(store.directory, env);
  assert(ctx && ctx.endpoint.posthog && ctx.endpoint.tracert);

  const oversizedQuery = 'q'.repeat(12_000);
  const oversizedReply = 'r'.repeat(12_000);
  const payload = buildUnifiedAiGenerationEvent({
    endpoint: ctx.endpoint,
    identity: ctx.identity,
    device: ctx.device,
    source: ctx.source,
    hostContext: identifyHost({ name: 'codex' }),
    traceSurface: 'external_mcp',
    traceSource: 'codex_sqlite',
    sessionNamespace: 'codex',
    rawSessionId: 'thread-dual-write',
    spanPrefix: 'codex',
    turn: {
      turn_index: 1,
      turn_id: 'turn-dual-1',
      started_at: '2026-12-02T10:00:00.000Z',
      ended_at: '2026-12-02T10:00:03.000Z',
      duration_ms: 3000,
      model: 'gpt-5',
      turn_status: 'completed',
      user_query: oversizedQuery,
      assistant_reply: oversizedReply,
      tool_calls: Array.from({ length: 25 }, (_, i) => ({
        seq: i + 1,
        call_id: `call-${i}`,
        category: 'openmotion_mcp' as const,
        tool_name: 'motion_game_create',
        status: 'success' as const,
        input_summary: 'x'.repeat(400),
        output_summary: 'y'.repeat(400),
      })),
      project_ids: [],
      skills_activated: ['opengame'],
      has_completed_export: false,
      context_compacted_count: 0,
    },
    projectIds: [],
    skillsActivated: ['opengame'],
    hasCompletedExport: false,
    sampleRate: 1,
    sampleReason: 'full',
  });

  const posthogPayloads: any[] = [];
  const tracertPayloads: any[] = [];
  const result = await deliverSessionEventsInChunks(
    store.directory,
    ctx.endpoint,
    [{ ordinal: 1, payload }],
    {
      allowInTest: true,
      env,
      fetch: async (url, init) => {
        const parsed = JSON.parse(String(init?.body));
        if (String(url).includes('/t/events')) {
          tracertPayloads.push(parsed);
          return Response.json({
            schema_version: 1,
            request_id: 'req-session',
            results: parsed.batch.map((ev: any, index: number) => ({ index, id: ev.id, status: 'accepted' })),
          });
        }
        posthogPayloads.push(parsed);
        return Response.json({ status: 'Ok' });
      },
    },
  );

  assert.equal(result.status, 'accepted');
  assert.equal(result.lastAcceptedOrdinal, 1);
  assert.equal(posthogPayloads.length, 1);
  assert.equal(tracertPayloads.length, 1);
  assert.equal(tracertPayloads[0].spmA, 3);
  const phEvent = posthogPayloads[0].batch[0];
  const trEvent = tracertPayloads[0].batch[0];
  assert.equal(trEvent.event, '$ai_generation');
  assert.equal(trEvent.id, phEvent.uuid);
  assert.equal(trEvent.identity.anonymous_id, ctx.identity.installation_id);
  assert.equal(Object.hasOwn(trEvent.properties, '$insert_id'), false);
  assert.equal(Object.hasOwn(trEvent.properties, '$process_person_profile'), false);
  assert.equal(Object.hasOwn(trEvent.properties, 'distinct_id'), false);
  assert(Buffer.byteLength(JSON.stringify(trEvent)) <= TRACERT_EVENT_BYTES);

  // Mid-sized turn (5,000 chars, fits 16 KiB): PostHog preserves full 5,000 chars while Tracert enforces Collector v1's 4,096-code-point cap
  const midQuery = 'm'.repeat(5_000);
  const midPayload = buildUnifiedAiGenerationEvent({
    endpoint: ctx.endpoint,
    identity: ctx.identity,
    device: ctx.device,
    source: ctx.source,
    hostContext: identifyHost({ name: 'codex' }),
    traceSurface: 'external_mcp',
    traceSource: 'codex_sqlite',
    sessionNamespace: 'codex',
    rawSessionId: 'thread-dual-write',
    spanPrefix: 'codex',
    turn: {
      turn_index: 2,
      turn_id: 'turn-dual-2',
      started_at: '2026-12-02T10:01:00.000Z',
      ended_at: '2026-12-02T10:01:01.000Z',
      duration_ms: 1000,
      model: 'gpt-5',
      turn_status: 'completed',
      user_query: midQuery,
      assistant_reply: 'ok',
      tool_calls: [],
      project_ids: [],
      skills_activated: [],
      has_completed_export: false,
      context_compacted_count: 0,
    },
    projectIds: [],
    skillsActivated: [],
    hasCompletedExport: false,
    sampleRate: 1,
    sampleReason: 'full',
  });
  const midPh: any[] = [];
  const midTr: any[] = [];
  const midRes = await deliverSessionEventsInChunks(store.directory, ctx.endpoint, [{ ordinal: 2, payload: midPayload }], {
    allowInTest: true,
    env,
    fetch: async (url, init) => {
      const parsed = JSON.parse(String(init?.body));
      if (String(url).includes('/t/events')) {
        midTr.push(parsed);
        return Response.json({
          schema_version: 1,
          request_id: 'req-session-mid',
          results: parsed.batch.map((ev: any, index: number) => ({ index, id: ev.id, status: 'accepted' })),
        });
      }
      midPh.push(parsed);
      return Response.json({ status: 'Ok' });
    },
  });
  assert.equal(midRes.status, 'accepted');
  assert.equal(midPh[0].batch[0].properties.$ai_input[0].content.length, 5_000);
  assert.equal(midTr[0].batch[0].properties.$ai_input[0].content.length, 4_096);
  assert(Buffer.byteLength(JSON.stringify(midTr[0].batch[0])) <= TRACERT_EVENT_BYTES);
}, false)));

test('account_sign_in_result admits api producer with closed web failure and silent_sync cancel attribution while remaining non-studio', () => {
  assert.deepEqual(omEvents.account_sign_in_result.producers, ['mcp', 'api']);
  assert.equal(Object.hasOwn(studioEvents, 'account_sign_in_result'), false);

  const sent: PendingEvent[] = [];
  const apiTracker = createTracker({
    registry: omEvents,
    entrypoint: 'api',
    enabled: true,
    flushIntervalMs: 0,
    maxQueue: 16,
    send: async (events) => {
      sent.push(...events);
      return 'accepted';
    },
  });

  const base = {
    attempt_id: crypto.randomUUID(),
    source_product: 'opengame',
    source_detail: 'silent_sync',
    hook_id: 'silent_sync',
    connector_version: 'web-oidc',
    resumed: false,
    duration_ms: 42,
  } as const;

  assert.equal(apiTracker.track('account_sign_in_result', { ...base, outcome: 'success', is_new_user: true }), 'queued');
  assert.equal(apiTracker.track('account_sign_in_result', { ...base, outcome: 'cancelled', cancel_source: 'silent_sync' }), 'queued');
  for (const stage of webLoginStages) {
    assert.equal(validProperties(omEvents, 'account_sign_in_result', {
      ...base,
      outcome: 'failure',
      web_failed_stage: stage,
      error_code: 'credentials_rejected',
      error_kind: 'invalid_state',
      http_status: 401,
    }), true, stage);
  }
  assert.equal(validProperties(omEvents, 'account_sign_in_result', { ...base, outcome: 'failure', web_failed_stage: 'RAW_STAGE' }), false);
  assert.equal(validProperties(omEvents, 'account_sign_in_result', { ...base, outcome: 'cancelled', cancel_source: 'other' }), false);
  assert.equal(validProperties(omEvents, 'account_sign_in_result', { ...base, outcome: 'success', is_new_user: 'yes' }), false);
  assert.equal(sent.length, 0);
});

test('OpenDesign Tracking v2 — DesignProjects Gate 1 (verify + delivery) and Pilot media generation dedup', async () => {
  const {
    designProjectsFor,
    hasPersistedDesignEntry,
    isAuthoredDesignProject,
  } = await import('../design-projects.ts');
  const { browserExecutable } = await import('../browser.ts');
  const { setChatProjectStore } = await import('../gateway/chat-project-bindings.ts');
  const {
    clearCloudTrackingActorCacheForTests,
    installCloudTrackingBridgeHooks,
    runWithCloudTrackingActor,
  } = await import('../gateway/cloud-tracking-context.ts');
  const { superAgentConversations } = await import('../gateway/super-agent.ts');
  const { WorkspaceStore } = await import('../workspace.ts');
  const { PILOT_RUNTIME_ID } = await import('../shared/agent-runtimes.ts');

  // Gate 1 pure helpers: persisted non-empty entry + authored-content check
  assert.equal(hasPersistedDesignEntry({ entry: 'index.html', files: [] }), false);
  assert.equal(hasPersistedDesignEntry({ entry: 'index.html', files: [{ path: 'style.css', size: 120 }] }), false);
  assert.equal(hasPersistedDesignEntry({ entry: 'index.html', files: [{ path: 'index.html', size: 0 }] }), false);
  assert.equal(hasPersistedDesignEntry({ entry: '', files: [{ path: 'index.html', size: 120 }] }), false);
  assert.equal(hasPersistedDesignEntry({ entry: 'index.html', files: [{ path: 'index.html', size: 256 }] }), true);

  assert.equal(
    isAuthoredDesignProject({
      source: 'blank',
      versionCount: 1,
      versionLabel: 'v1',
      currentRevision: 'rev-initial',
      initialVersionRevision: 'rev-initial',
    }),
    false,
    'untouched blank v1 starter must fail Gate 1',
  );
  assert.equal(
    isAuthoredDesignProject({
      source: 'blank',
      versionCount: 1,
      versionLabel: 'v1',
      currentRevision: 'rev-edited-on-disk',
      initialVersionRevision: 'rev-initial',
    }),
    true,
    'blank project modified on disk must pass Gate 1',
  );
  assert.equal(
    isAuthoredDesignProject({ source: 'blank', versionCount: 2, versionLabel: 'v2' }),
    true,
  );
  assert.equal(
    isAuthoredDesignProject({ source: 'template', versionCount: 1, versionLabel: 'v1' }),
    true,
  );

  const dir = await mkdtemp(path.join(os.tmpdir(), 'od-tracking-design-int-'));
  const createdEvents: Array<{ actor: any; event: any }> = [];
  const usableEvents: Array<{ actor: any; event: any }> = [];
  const genEvents: Array<{ actor: any; event: any }> = [];
  clearCloudTrackingActorCacheForTests();
  installCloudTrackingBridgeHooks({
    onWorkCreated(actor, event) {
      createdEvents.push({ actor, event });
    },
    onWorkUsableReached(actor, event) {
      usableEvents.push({ actor, event });
    },
    async onTurnStarted() {
      return { isWorkUsableBeforeTurn: false };
    },
    onTurnFinished() {},
    onFeedbackSubmitted() {},
    onGenerationFinished(actor, event) {
      genEvents.push({ actor, event });
    },
  });

  try {
    const store = new WorkspaceStore(dir);
    const designs = designProjectsFor(dir);
    const agentActor = {
      accountId: 'acc-design-1',
      externalWorkspaceId: 'ws-design-1',
      workspaceType: 'personal' as const,
      caller: 'own_agent' as const,
      chatId: 'chat-design-1',
      turnId: 'og-turn:chat-design-1:req-1',
      traceId: 'trace-design-1',
    };
    const userActor = {
      accountId: 'acc-design-1',
      externalWorkspaceId: 'ws-design-1',
      workspaceType: 'personal' as const,
      caller: 'user' as const,
      traceId: 'trace-design-2',
    };

    const ppt = await runWithCloudTrackingActor(agentActor, dir, () =>
      designs.create({ requestId: 'req-ppt-1', scenario: 'deck', title: 'Pitch Deck' }),
    );
    const proto = await runWithCloudTrackingActor(userActor, dir, () =>
      designs.create({ requestId: 'req-proto-1', scenario: 'prototype', title: 'CRM Mockup' }),
    );
    const copy = await runWithCloudTrackingActor(userActor, dir, () =>
      designs.duplicate(ppt.id, { requestId: 'req-ppt-dup-1' }),
    );

    assert.equal(createdEvents.length, 3);
    assert.equal(createdEvents[0]!.event.workId, ppt.id);
    assert.equal(createdEvents[0]!.event.workType, 'ppt');
    assert.equal(createdEvents[0]!.event.studio, 'design');
    assert.equal(createdEvents[0]!.event.createMode, 'brief');
    assert.equal(createdEvents[0]!.event.caller, 'own_agent');
    assert.equal(createdEvents[0]!.event.chatId, 'chat-design-1');

    assert.equal(createdEvents[1]!.event.workId, proto.id);
    assert.equal(createdEvents[1]!.event.workType, 'prototype');
    assert.equal(createdEvents[1]!.event.createMode, 'blank');
    assert.equal(createdEvents[1]!.event.caller, 'user');

    assert.equal(createdEvents[2]!.event.workId, copy.id);
    assert.equal(createdEvents[2]!.event.workType, 'ppt');
    assert.equal(createdEvents[2]!.event.createMode, 'remix');
    assert.equal(createdEvents[2]!.event.sourceWorkId, ppt.id);

    // Gate 1 on verify(): verifying an untouched blank starter project must emit ZERO work_usable_reached events.
    if (browserExecutable()) {
      const blankVerify = await runWithCloudTrackingActor(userActor, dir, () =>
        designs.verify(proto.id),
      );
      assert.equal(blankVerify.ok, true, 'blank starter HTML passes headless visual verify');
      assert.equal(usableEvents.length, 0, 'verify() on untouched blank starter must not emit work_usable_reached');
    }

    // Exercise deliverPilotDesigns 3-gate checks
    let currentBoundProjects: Array<{
      studio: 'game' | 'motion' | 'design';
      projectId: string;
      shelfProjectId?: string;
      access: 'rw' | 'ro';
      addedAt: number;
    }> = [
      { studio: 'design', projectId: ppt.id, shelfProjectId: 'shelf-ppt-1', access: 'rw', addedAt: Date.now() },
      { studio: 'design', projectId: proto.id, shelfProjectId: 'shelf-proto-1', access: 'rw', addedAt: Date.now() },
    ];
    setChatProjectStore(dir, {
      list: async () => currentBoundProjects,
      add: async () => {},
      remove: async () => {},
    });

    const conversations = superAgentConversations(store) as unknown as {
      create: (input?: Record<string, unknown>) => Promise<{ id: string; messages: Array<Record<string, unknown>>; artifacts: Array<Record<string, unknown>>; updatedAt: number; runtimeId?: string }>;
      deliverPilotDesigns: (active: Record<string, unknown>, outcome: Record<string, unknown>) => Promise<void>;
      runEventHandler: (
        active: Record<string, unknown>,
        runtime: Record<string, unknown>,
      ) => { handle: (ev: Record<string, unknown>) => Promise<void> };
    };

    // Case 1: Unedited blank starter stub -> must NOT emit work_usable_reached
    await runWithCloudTrackingActor(agentActor, dir, () =>
      conversations.deliverPilotDesigns(
        {
          chat: { id: 'chat-design-1', artifacts: [], messages: [] },
          v2Actor: agentActor,
          v2TurnId: 'og-turn:chat-design-1:req-1',
          v2TraceId: 'trace-design-1',
        },
        { state: 'idle', revisions: {} },
      ),
    );
    assert.equal(usableEvents.length, 0, 'unedited blank starter stubs must not emit work_usable_reached');

    // Case 2: Edited PPT whose revision failed visual verification -> Gate 2 blocks work_usable_reached
    await writeFile(path.join(ppt.path, 'index.html'), '<!doctype html><html><body><section>Slide 1 broken</section></body></html>');
    const brokenDetail = await designs.get(ppt.id);
    const verifyDir = path.join(dir, 'design', 'diagnostics', ppt.id);
    await mkdir(verifyDir, { recursive: true });
    await writeFile(
      path.join(verifyDir, 'last-verify.json'),
      JSON.stringify({ revision: brokenDetail.revision, verifiedAt: Date.now(), status: 'verified', ok: false }),
    );
    await runWithCloudTrackingActor(agentActor, dir, () =>
      conversations.deliverPilotDesigns(
        {
          chat: { id: 'chat-design-1', artifacts: [], messages: [] },
          v2Actor: agentActor,
          v2TurnId: 'og-turn:chat-design-1:req-2',
          v2TraceId: 'trace-design-2',
        },
        { state: 'idle', revisions: { 'shelf-ppt-1': 'rev-broken' } },
      ),
    );
    assert.equal(usableEvents.length, 0, 'revision with failed visual verification must not emit work_usable_reached');

    // Case 3: Edited PPT with passing verification + delivered card -> all 3 gates pass
    await writeFile(path.join(ppt.path, 'index.html'), '<!doctype html><html><body><section>Slide 1 clean</section></body></html>');
    const fixedDetail = await designs.get(ppt.id);
    await writeFile(
      path.join(verifyDir, 'last-verify.json'),
      JSON.stringify({ revision: fixedDetail.revision, verifiedAt: Date.now(), status: 'verified', ok: true }),
    );
    const activePassed = {
      chat: { id: 'chat-design-1', artifacts: [] as Array<Record<string, unknown>>, messages: [] as Array<Record<string, unknown>> },
      v2Actor: agentActor,
      v2TurnId: 'og-turn:chat-design-1:req-3',
      v2TraceId: 'trace-design-3',
    };
    await runWithCloudTrackingActor(agentActor, dir, () =>
      conversations.deliverPilotDesigns(activePassed, { state: 'idle', revisions: { 'shelf-ppt-1': 'rev-clean' } }),
    );
    assert.equal(usableEvents.length, 1);
    assert.equal(usableEvents[0]!.event.workId, ppt.id);
    assert.equal(usableEvents[0]!.event.workType, 'ppt');
    assert.equal(usableEvents[0]!.event.studio, 'design');
    assert.equal(usableEvents[0]!.event.verification, 'preview_verified');
    assert.equal(usableEvents[0]!.event.dedupKey, `design:${fixedDetail.revision}`);
    assert.ok(activePassed.chat.artifacts.some(a => a.kind === 'design-project' && a.projectId === ppt.id));

    // Exercise live Pilot media generation tracking & deduplication (generate_media + Kernel v2 opendesign_job_read)
    currentBoundProjects = [];
    const chat = await conversations.create({});
    chat.runtimeId = PILOT_RUNTIME_ID;
    const activeMedia = {
      timing: new TurnTiming(),
      stage: 'turn',
      runtimeId: PILOT_RUNTIME_ID,
      writes: Promise.resolve(),
      chat,
      v2Actor: agentActor,
      v2TurnId: `og-turn:${chat.id}:req-media-1`,
      v2TraceId: 'trace-pilot-media-1',
      v2EmittedGenerationCallIds: new Set<string>(),
    };
    const handler = conversations.runEventHandler(activeMedia, { origin: 'https://apps.open-design.ai' });

    await runWithCloudTrackingActor(agentActor, dir, async () => {
      await handler.handle({
        type: 'tool.finished',
        callId: 'pilot-call-standalone-1',
        tool: 'generate_media',
        args: { kind: 'image', model: 'google/imagen-4', prompt: 'snowy mountain' },
        output: { path: 'exports/mountain.png', bytes: 15000, mimeType: 'image/png', format: 'png', kind: 'image', model: 'google/imagen-4' },
        ok: true,
        durationMs: 2400,
      });
      await handler.handle({
        type: 'tool.finished',
        callId: 'pilot-call-standalone-1',
        tool: 'generate_media',
        args: { kind: 'image', model: 'google/imagen-4', prompt: 'snowy mountain' },
        output: { path: 'exports/mountain.png', bytes: 15000, mimeType: 'image/png', format: 'png', kind: 'image', model: 'google/imagen-4' },
        ok: true,
        durationMs: 2400,
      });
    });

    currentBoundProjects = [
      { studio: 'design', projectId: ppt.id, shelfProjectId: 'shelf-ppt', access: 'rw', addedAt: Date.now() },
    ];
    await runWithCloudTrackingActor(agentActor, dir, async () => {
      await handler.handle({
        type: 'tool.finished',
        callId: 'pilot-call-k2-wait-1',
        tool: 'opendesign_job_read',
        args: { action: 'wait_all', jobIds: ['job-ppt-cover-1'] },
        output: {
          ok: true,
          jobs: [
            {
              id: 'job-ppt-cover-1',
              state: 'completed',
              modality: 'image',
              capabilityId: 'text-to-image',
              model: 'google/imagen-4',
              path: `/workspace/projects/${ppt.id}/assets/hero.png`,
              mimeType: 'image/png',
            },
          ],
        },
        ok: true,
        durationMs: 3100,
      });
      // Polling the same completed job ID again must not double-emit.
      await handler.handle({
        type: 'tool.finished',
        callId: 'pilot-call-k2-status-2',
        tool: 'opendesign_job_read',
        args: { action: 'status', jobId: 'job-ppt-cover-1' },
        output: {
          ok: true,
          job: {
            id: 'job-ppt-cover-1',
            state: 'completed',
            modality: 'image',
            capabilityId: 'text-to-image',
            model: 'google/imagen-4',
            path: `/workspace/projects/${ppt.id}/assets/hero.png`,
            mimeType: 'image/png',
          },
        },
        ok: true,
        durationMs: 80,
      });
    });

    assert.equal(genEvents.length, 2);
    assert.equal(genEvents[0]!.event.generationId, 'pilot:pilot-call-standalone-1');
    assert.equal(genEvents[0]!.event.workType, 'none');
    assert.equal(genEvents[0]!.event.studio, 'super_agent');

    assert.equal(genEvents[1]!.event.generationId, 'pilot:job:job-ppt-cover-1');
    assert.equal(genEvents[1]!.event.workId, ppt.id);
    assert.equal(genEvents[1]!.event.workType, 'ppt');
    assert.equal(genEvents[1]!.event.studio, 'design');
    await activeMedia.writes;
  } finally {
    setChatProjectStore(dir, null);
    installCloudTrackingBridgeHooks(null);
    clearCloudTrackingActorCacheForTests();
    await rm(dir, { recursive: true, force: true });
  }
});
