import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { rpc } from '../mcp.ts';
import { GameError } from '../shared/game-error.ts';
import { sanitizeTracertProperties } from '../tracking/node.ts';
import { Phase1Service } from '../phase1.ts';
import { pluginRoot } from '../hyperframes.ts';
import { WorkspaceStore } from '../workspace.ts';
import { createTracker, validProperties, type PendingEvent } from '../tracking/core.ts';
import { mcpRawToolNames, mcpToolNames, omEvents } from '../tracking/events.ts';
import {
  resolveCanonicalMcpToolName,
  resolveKernelToolStudioId,
  toolFailureDimensions,
  toolFinishedFields,
  toolInputFields,
} from '../tracking/tool-fields.ts';
import {
  OPENDESIGN_KERNEL_TOOLS,
  opendesignAutomationTool,
  opendesignShowVideoTool,
} from '../shared/opendesign-kernel-tools.ts';
import { OPENDESIGN_KERNEL_ALL_TOOL_NAMES } from '../shared/opendesign-kernel-tool-names.ts';
import { mapKernelPhase1Tracking, isProviderSetupOpenTool, providerSetupOpenedFields } from '../shared/tracking.ts';
import {
  extractSkillsFromText,
  isCompletedExportToolResult,
  isOpenDesignMcpTool,
  stripMcpToolPrefix,
} from '../shared/session-trace-common.ts';

async function withTrackedStore(
  fn: (ctx: { store: WorkspaceStore; events: PendingEvent[]; flush: () => Promise<void> }) => Promise<void>,
) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'om-kernel-v2-telemetry-'));
  const events: PendingEvent[] = [];
  const tracking = createTracker({
    registry: omEvents,
    entrypoint: 'mcp',
    enabled: true,
    flushIntervalMs: 0,
    send: async batch => {
      events.push(...batch);
      return 'accepted';
    },
  });
  const store = new WorkspaceStore(dir);
  store.tracking = tracking;
  try {
    await fn({
      store,
      events,
      flush: async () => {
        while (tracking.pending() > 0) await tracking.flush();
      },
    });
  } finally {
    tracking.close();
    await rm(dir, { recursive: true, force: true });
  }
}

test('schema-telemetry contract: every Kernel v2 top-level input field is registered in invalidFields and all v2 tools are in mcpToolNames/mcpRawToolNames', () => {
  const allowedInvalidFields = new Set<string>(toolFailureDimensions.invalid_field);
  for (const tool of [...OPENDESIGN_KERNEL_TOOLS, opendesignAutomationTool, opendesignShowVideoTool]) {
    assert.ok((mcpToolNames as readonly string[]).includes(tool.name), `Missing mcpToolNames entry: ${tool.name}`);
    assert.ok(mcpRawToolNames.includes(tool.name), `Missing mcpRawToolNames entry: ${tool.name}`);
    const props = (tool.inputSchema as { properties?: Record<string, unknown> }).properties ?? {};
    for (const key of Object.keys(props)) {
      assert.ok(allowedInvalidFields.has(key), `Missing invalidFields entry for ${tool.name}.${key}`);
    }
  }
  assert.equal(OPENDESIGN_KERNEL_ALL_TOOL_NAMES.length, 18);
});

test('game customization telemetry only records declared actions', () => {
  const customization = { theme: 'private-theme' };
  for (const subAction of ['get', 'save']) {
    assert.deepEqual(toolInputFields('openmotion_game_customize', { subAction, customization }), { action: subAction });
  }
  assert.deepEqual(toolInputFields('openmotion_game_customize', { subAction: 'private-action' }), {});
  assert.deepEqual(toolInputFields('opendesign_studio_action', {
    studio: 'game', action: 'customize', params: { subAction: 'save', customization },
  }), { action: 'customize' });
});

test('Plan A canonical resolver maps every Kernel v2 Game, Design, Motion, and Media operation deterministically', () => {
  const cases: Array<[string, Record<string, unknown>, string, string | undefined]> = [
    // Game funnel & editing
    ['opendesign_studio_action', { studio: 'game', action: 'customize', params: { subAction: 'save' } }, 'motion_game_customize', 'game'],
    ['opendesign_project_write', { studio: 'game', action: 'create', prompt: 'space shooter' }, 'motion_game_create', 'game'],
    ['opendesign_project_write', { studio: 'game', action: 'duplicate', projectId: 'g-1' }, 'motion_game_create', 'game'],
    ['opendesign_project_write', { studio: 'game', action: 'update_meta', projectId: 'g-1', title: 'New' }, 'motion_game_update_meta', 'game'],
    ['opendesign_project_write', { studio: 'game', action: 'set_status', projectId: 'g-1', status: 'ready' }, 'motion_game_set_status', 'game'],
    ['opendesign_project_read', { studio: 'game', action: 'get', projectId: 'g-1' }, 'motion_game_get', 'game'],
    ['opendesign_project_read', { studio: 'game', action: 'list' }, 'motion_game_get', 'game'],
    ['opendesign_file_read', { studio: 'game', projectId: 'g-1', path: 'index.html' }, 'motion_game_read_file', 'game'],
    ['opendesign_file_read', { studio: 'game', projectId: 'g-1' }, 'motion_game_get', 'game'],
    ['opendesign_file_write', { studio: 'game', action: 'write', projectId: 'g-1' }, 'motion_game_write_files', 'game'],
    ['opendesign_verify', { studio: 'game', projectId: 'g-1', verifier: 'validate' }, 'motion_game_validate', 'game'],
    ['opendesign_verify', { studio: 'game', projectId: 'g-1', verifier: 'playtest' }, 'motion_game_playtest', 'game'],
    ['opendesign_verify', { studio: 'game', projectId: 'g-1', verifier: 'simulate' }, 'motion_game_simulate', 'game'],
    ['opendesign_studio_action', { studio: 'game', projectId: 'g-1', action: 'capture_cover' }, 'motion_game_capture_cover', 'game'],
    ['opendesign_studio_action', { studio: 'game', projectId: 'g-1', action: 'trailer' }, 'motion_game_trailer', 'game'],
    ['opendesign_publish', { target: 'local_market', projectId: 'g-1' }, 'motion_game_publish', 'game'],
    ['opendesign_publish', { target: 'wechat_minigame', projectId: 'g-1', action: 'status' }, 'motion_game_wechat', 'game'],
    ['opendesign_present', { target: 'artifact', studio: 'game', projectId: 'g-1' }, 'motion_open_preview', 'game'],
    // Design studio
    ['opendesign_project_write', { studio: 'design', action: 'create', scenario: 'landing-page' }, 'motion_design_project', 'design'],
    ['opendesign_file_write', { studio: 'design', action: 'write', projectId: 'd-1' }, 'motion_design_edit', 'design'],
    ['opendesign_studio_action', { studio: 'design', action: 'comments', projectId: 'd-1' }, 'motion_design_comments', 'design'],
    ['opendesign_catalog', { kind: 'design_systems', action: 'list' }, 'motion_design_catalog', 'design'],
    ['opendesign_catalog', { kind: 'scenarios', action: 'list' }, 'motion_design_catalog', 'design'],
    ['opendesign_catalog', { kind: 'craft', action: 'get', id: 'color' }, 'motion_design_catalog', 'design'],
    ['opendesign_verify', { studio: 'design', projectId: 'd-1', verifier: 'check' }, 'motion_design_project', 'design'],
    ['opendesign_verify', { studio: 'design', projectId: 'd-1', verifier: 'verify' }, 'motion_design_verify', 'design'],
    ['opendesign_publish', { target: 'cloud_web', studio: 'design', projectId: 'd-1', action: 'deploy' }, 'motion_design_project', 'design'],
    // Motion studio
    ['opendesign_project_write', { studio: 'motion', action: 'create', projectType: 'natural_language' }, 'motion_create_project', 'motion'],
    ['opendesign_project_write', { studio: 'motion', action: 'restore_version', projectId: 'm-1' }, 'motion_restore_version', 'motion'],
    ['opendesign_project_write', { studio: 'motion', action: 'archive', projectId: 'm-1' }, 'motion_manage_project', 'motion'],
    ['opendesign_project_read', { studio: 'motion', action: 'versions', projectId: 'm-1' }, 'motion_list_versions', 'motion'],
    ['opendesign_file_write', { studio: 'motion', action: 'write', projectId: 'm-1' }, 'motion_edit_project', 'motion'],
    ['opendesign_file_write', { studio: 'motion', action: 'import_asset', projectId: 'm-1', items: [{ itemId: '1', sourcePath: '/a.png' }] }, 'motion_import_assets', 'motion'],
    ['opendesign_studio_action', { studio: 'motion', action: 'export', projectId: 'm-1' }, 'motion_export_request', 'motion'],
    ['opendesign_studio_action', { studio: 'motion', action: 'export', projectId: 'm-1', params: { subAction: 'cancel', exportJobId: 'j-1' } }, 'motion_export_cancel', 'motion'],
    ['opendesign_studio_action', { studio: 'motion', action: 'work_round', projectId: 'm-1', params: { subAction: 'begin' } }, 'motion_open_preview', 'motion'],
    ['opendesign_studio_action', { studio: 'motion', action: 'archive', projectId: 'm-1' }, 'motion_project_archive', 'motion'],
    ['opendesign_job_write', { studio: 'motion', action: 'cancel', jobId: 'j-1' }, 'motion_export_cancel', 'motion'],
    ['opendesign_show_video', { projectId: 'm-1', workId: randomUUID() }, 'motion_show_video', 'motion'],
    // Media & shared
    ['opendesign_discover', { target: 'capabilities', action: 'list' }, 'motion_capability_discover', 'media'],
    ['opendesign_capability_run', { requestId: 'req-1', capabilityId: 'text-to-image' }, 'motion_capability_run', 'media'],
    ['opendesign_job_read', { action: 'list' }, 'motion_job_manage', 'media'],
    ['opendesign_job_read', { action: 'status', jobId: 'j-1' }, 'motion_job_manage', undefined],
    ['opendesign_job_write', { action: 'resume', jobId: 'j-1' }, 'motion_job_manage', 'media'],
    ['opendesign_asset_read', { action: 'list' }, 'motion_asset_manage', 'media'],
    ['opendesign_asset_write', { action: 'import' }, 'motion_asset_manage', 'media'],
    ['opendesign_present', { target: 'workspace_surface', surface: 'providers' }, 'motion_open_preview', undefined],
    ['opendesign_show_templates', {}, 'motion_show_template_recommendations', undefined],
    // Fallback when unmappable or missing studio
    ['opendesign_project_write', { action: 'create' }, 'opendesign_project_write', undefined],
    ['opendesign_project_read', { action: 'list' }, 'opendesign_project_read', undefined],
    ['opendesign_publish', { target: 'cloud_web', studio: 'game', projectId: 'g-1' }, 'opendesign_publish', 'game'],
    ['opendesign_catalog', { kind: 'workflows', action: 'get', id: 'game/start' }, 'opendesign_catalog', 'game'],
    ['opendesign_automation', { kind: 'scenario', command: 'list' }, 'opendesign_automation', undefined],
  ];

  for (const [rawTool, args, expectedTool, expectedStudio] of cases) {
    assert.equal(
      resolveCanonicalMcpToolName(rawTool, args),
      expectedTool,
      `canonical tool mismatch for ${rawTool}(${JSON.stringify(args)})`,
    );
    assert.equal(
      resolveKernelToolStudioId(rawTool, args),
      expectedStudio,
      `studio_id mismatch for ${rawTool}(${JSON.stringify(args)})`,
    );
  }
});

test('rpc() emits Plan A canonical mcp_tool_started/finished + game_id/status + provider_setup_opened in Kernel v2 mode', () => withTrackedStore(async ({ store, events, flush }) => {
  const createdGameId = randomUUID();
  const reqId = randomUUID();
  const callPhase1 = async ({ name, arguments: args }: { name: string; arguments: any }) => {
    if (name === 'opendesign_project_write' && args.action === 'create') {
      return { studio: 'game', id: createdGameId, game: { id: createdGameId, status: 'draft' } };
    }
    if (name === 'opendesign_project_write' && args.action === 'set_status') {
      return { id: createdGameId, status: 'failed', studio: 'game' };
    }
    if (name === 'opendesign_verify') {
      return { ok: true, id: args.projectId };
    }
    if (name === 'opendesign_publish' && args.target === 'local_market') {
      return { id: args.projectId, game: { id: args.projectId, status: 'published' } };
    }
    if (name === 'opendesign_capability_run') {
      return { capabilityId: 'text-to-image', executorKind: 'model', dryRun: true, modality: 'image' };
    }
    if (name === 'opendesign_present' && args.target === 'workspace_surface' && args.surface === 'providers') {
      return { previewUrl: 'http://127.0.0.1:4310/settings/providers' };
    }
    return { ok: true };
  };

  // 1. Game create via v2
  const r1: any = await rpc(
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'opendesign_project_write',
        arguments: { action: 'create', studio: 'game', prompt: 'retro arcade shooter' },
      },
    },
    store,
    undefined,
    undefined,
    undefined,
    { kernelMode: 'v2', callPhase1 },
  );
  assert.equal(Boolean(r1.result?.isError), false);

  // 2. Game set_status to 'failed' (GameCard lifecycle status must NOT mark tool outcome as failure)
  const r2: any = await rpc(
    {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'opendesign_project_write',
        arguments: { action: 'set_status', studio: 'game', projectId: createdGameId, status: 'failed' },
      },
    },
    store,
    undefined,
    undefined,
    undefined,
    { kernelMode: 'v2', callPhase1 },
  );
  assert.equal(Boolean(r2.result?.isError), false);

  // 3. Game playtest via opendesign_verify
  const r3: any = await rpc(
    {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'opendesign_verify',
        arguments: { studio: 'game', projectId: createdGameId, verifier: 'playtest' },
      },
    },
    store,
    undefined,
    undefined,
    undefined,
    { kernelMode: 'v2', callPhase1 },
  );
  assert.equal(Boolean(r3.result?.isError), false);

  // 4. Local market publish via opendesign_publish
  const r4: any = await rpc(
    {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'opendesign_publish',
        arguments: { target: 'local_market', projectId: createdGameId },
      },
    },
    store,
    undefined,
    undefined,
    undefined,
    { kernelMode: 'v2', callPhase1 },
  );
  assert.equal(Boolean(r4.result?.isError), false);

  // 5. Capability dryRun via opendesign_capability_run
  const r5: any = await rpc(
    {
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'opendesign_capability_run',
        arguments: { requestId: reqId, capabilityId: 'text-to-image', modality: 'image', dryRun: true },
      },
    },
    store,
    undefined,
    undefined,
    undefined,
    { kernelMode: 'v2', callPhase1 },
  );
  assert.equal(Boolean(r5.result?.isError), false);

  // 6. Providers surface via opendesign_present triggers provider_setup_opened
  const r6: any = await rpc(
    {
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: {
        name: 'opendesign_present',
        arguments: { target: 'workspace_surface', surface: 'providers', entry: 'agent_game_publish_signed_out' },
      },
    },
    store,
    undefined,
    undefined,
    undefined,
    { kernelMode: 'v2', callPhase1 },
  );
  assert.equal(Boolean(r6.result?.isError), false);

  // 7. Validation failure (missing studio on opendesign_project_write): 0 started, 1 finished with fallback tool_name
  const r7: any = await rpc(
    {
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: {
        name: 'opendesign_project_write',
        arguments: { action: 'create' },
      },
    },
    store,
    undefined,
    undefined,
    undefined,
    { kernelMode: 'v2', callPhase1 },
  );
  assert.equal(r7.result?.isError, true);

  // 8. Internal probe must emit 0 events
  await rpc(
    {
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: {
        name: 'opendesign_discover',
        arguments: { target: 'workspace' },
        _meta: { 'openmotion/internalProbe': true },
      },
    },
    store,
    undefined,
    undefined,
    undefined,
    { kernelMode: 'v2', callPhase1 },
  );

  // 9. Legacy v1 call inside v2 runtime still reports kernel_version='v1'
  const r9: any = await rpc(
    {
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params: {
        name: 'openmotion_game_validate',
        arguments: { id: createdGameId },
      },
    },
    store,
    undefined,
    undefined,
    undefined,
    { kernelMode: 'v2', callPhase1 },
  );
  assert.equal(Boolean(r9.result?.isError), false);

  await flush();

  const started = events.filter(e => e.event === 'mcp_tool_started');
  const finished = events.filter(e => e.event === 'mcp_tool_finished');
  const setupOpened = events.filter(e => e.event === 'provider_setup_opened');

  assert.equal(started.length, 7, '6 valid v2 calls + 1 valid legacy call; validation failure and probe excluded');
  assert.equal(finished.length, 8, '7 non-probe v2 calls + 1 legacy call; probe excluded');
  assert.equal(setupOpened.length, 1);
  assert.equal(setupOpened[0].properties.entry_from, 'agent_game_publish_signed_out');
  assert.equal(setupOpened[0].properties.studio_id, 'game');

  // Verify every finished event matches strict Plan A fields
  const [fCreate, fStatus, fPlaytest, fPublish, fCap, fPresent, fInvalid, fLegacy] = finished.map(e => e.properties);

  assert.equal(fCreate.tool_name, 'motion_game_create');
  assert.equal(fCreate.raw_tool_name, 'opendesign_project_write');
  assert.equal(fCreate.kernel_version, 'v2');
  assert.equal(fCreate.studio_id, 'game');
  assert.equal(fCreate.game_id, createdGameId);
  assert.equal(fCreate.game_status, 'draft');
  assert.equal(fCreate.outcome, 'success');

  assert.equal(fStatus.tool_name, 'motion_game_set_status');
  assert.equal(fStatus.raw_tool_name, 'opendesign_project_write');
  assert.equal(fStatus.outcome, 'success');
  assert.equal(fStatus.game_status, 'failed');

  assert.equal(fPlaytest.tool_name, 'motion_game_playtest');
  assert.equal(fPlaytest.raw_tool_name, 'opendesign_verify');
  assert.equal(fPlaytest.action, 'playtest');
  assert.equal(fPlaytest.game_id, createdGameId);

  assert.equal(fPublish.tool_name, 'motion_game_publish');
  assert.equal(fPublish.raw_tool_name, 'opendesign_publish');
  assert.equal(fPublish.target, 'local_market');
  assert.equal(fPublish.game_id, createdGameId);
  assert.equal(fPublish.game_status, 'published');

  assert.equal(fCap.tool_name, 'motion_capability_run');
  assert.equal(fCap.raw_tool_name, 'opendesign_capability_run');
  assert.equal(fCap.capability_id, 'text-to-image');
  assert.equal(fCap.executor_kind, 'model');
  assert.equal(fCap.dry_run, true);
  assert.equal(fCap.modality, 'image');
  assert.equal(fCap.operation_id, reqId);
  assert.equal(fCap.studio_id, 'media');

  assert.equal(fPresent.tool_name, 'motion_open_preview');
  assert.equal(fPresent.raw_tool_name, 'opendesign_present');
  assert.equal(fPresent.target, 'workspace_surface');

  assert.equal(fInvalid.tool_name, 'opendesign_project_write');
  assert.equal(fInvalid.raw_tool_name, 'opendesign_project_write');
  assert.equal(fInvalid.kernel_version, 'v2');
  assert.equal(fInvalid.accepted, false);
  assert.equal(fInvalid.outcome, 'failure');
  assert.equal(fInvalid.error_code, 'INVALID_ARGUMENT');
  assert.equal(fInvalid.invalid_field, 'studio');

  assert.equal(fLegacy.tool_name, 'motion_game_validate');
  assert.equal(fLegacy.raw_tool_name, 'openmotion_game_validate');
  assert.equal(fLegacy.kernel_version, 'v1');
  assert.equal(fLegacy.studio_id, 'game');
  assert.equal(fLegacy.game_id, createdGameId);

  // Started & finished call_id and tool_name match 1:1 for all accepted calls
  for (const s of started) {
    const match = finished.find(f => f.properties.call_id === s.properties.call_id);
    assert.ok(match, `Missing finished event for call_id ${s.properties.call_id}`);
    assert.equal(match.properties.tool_name, s.properties.tool_name);
    assert.equal(match.properties.raw_tool_name, s.properties.raw_tool_name);
    assert.equal(match.properties.kernel_version, s.properties.kernel_version);
  }

  // Every event satisfies the strict registry validator
  for (const ev of events) {
    assert.equal(validProperties(omEvents, ev.event, ev.properties), true, `Invalid event properties for ${ev.event}`);
  }
}));

test('Playtest MCP errors keep their wire contract and distinguish acceptance, stale results and browser faults', () => withTrackedStore(async ({ store, events, flush }) => {
  const projectId = randomUUID();
  const cases = [
    ['GAME_SELF_TEST_FAILED', 422, 'partial'],
    ['VERSION_CONFLICT', 409, 'cancelled'],
    ['GAME_SAVE_CONFLICT', 409, 'cancelled'],
    ['GAME_BROWSER_BUSY', 409, 'failure'],
    ['GAME_BROWSER_UNAVAILABLE', 503, 'failure'],
    ['GAME_BROWSER_LAUNCH_FAILED', 500, 'failure'],
    ['GAME_BROWSER_EXECUTION_FAILED', 500, 'failure'],
  ] as const;
  for (const kernelMode of ['legacy', 'v2'] as const) {
    const params = kernelMode === 'legacy'
      ? { name: 'openmotion_game_playtest', arguments: { id: projectId, requireSelfTests: true } }
      : { name: 'opendesign_verify', arguments: { studio: 'game', projectId, verifier: 'playtest' } };
    for (const [code, status, outcome] of cases) {
      const message = 'PRIVATE game diagnostics';
      const error = new GameError(message, status, code, false);
      const reply: any = await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params }, store, undefined, undefined, undefined, {
        kernelMode, callPhase1: async () => { throw error; },
      });
      assert.equal(reply.result.isError, true);
      assert.deepEqual(reply.result.structuredContent.error, { code, message, applied: false });
      await flush();
      const [finished, ...extra] = events.splice(0).filter(e => e.event === 'mcp_tool_finished');
      assert.ok(finished);
      assert.equal(extra.length, 0);
      assert.ok(validProperties(omEvents, finished.event, finished.properties));
      const fields = sanitizeTracertProperties(finished.properties);
      assert.equal(fields.tool_name, 'motion_game_playtest');
      assert.equal(fields.accepted, true);
      assert.equal(fields.game_id, projectId);
      assert.equal(fields.outcome, outcome);
      assert.equal(fields.error_code, code);
      assert.doesNotMatch(JSON.stringify(fields), /PRIVATE/);
    }
  }
}));

test('Worker errors use bounded game codes without changing unrelated tools or successful results', () => {
  const failure = (tool: string, code: string) => toolFinishedFields(tool, tool, {}, undefined, {
    isError: true, error: new GameError('private', 409, code, false),
  });
  for (const tool of ['motion_game_playtest', 'motion_game_validate', 'motion_game_set_status', 'motion_game_publish']) {
    assert.deepEqual(failure(tool, 'GAME_SELF_TEST_FAILED'), { outcome: 'partial', error_code: 'GAME_SELF_TEST_FAILED' });
  }
  assert.deepEqual(failure('motion_game_playtest', 'VERSION_CONFLICT'), { outcome: 'cancelled', error_code: 'VERSION_CONFLICT' });
  assert.deepEqual(failure('motion_edit_project', 'VERSION_CONFLICT'), { outcome: 'failure', error_code: 'VERSION_CONFLICT' });
  assert.deepEqual(failure('motion_game_playtest', 'GAME_BROWSER_EXECUTION_FAILED'), { outcome: 'failure', error_code: 'GAME_BROWSER_EXECUTION_FAILED' });
  assert.deepEqual(failure('motion_game_playtest', 'PRIVATE_CODE'), { outcome: 'failure', error_code: 'TOOL_FAILED' });
  const legacy = { tool_name: 'motion_game_playtest', call_id: randomUUID(), accepted: true, duration_ms: 1, outcome: 'failure', error_code: 'TOOL_FAILED' };
  assert.ok(validProperties(omEvents, 'mcp_tool_finished', legacy));
  assert.ok(!validProperties(omEvents, 'mcp_tool_finished', { ...legacy, error_code: 'PRIVATE_CODE' }));
  assert.deepEqual(toolFinishedFields('openmotion_game_playtest', 'motion_game_playtest', {}, {
    error: { code: 'GAME_SELF_TEST_FAILED' }, replayed: true,
  }), { outcome: 'success', replayed: true });
});

test('rpc() records failure outcome when authorizeToolCall throws JSON-RPC error in Kernel v2', () => withTrackedStore(async ({ store, events, flush }) => {
  const reply: any = await rpc(
    {
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: {
        name: 'opendesign_publish',
        arguments: { target: 'local_market', projectId: 'game-auth-1' },
      },
    },
    store,
    undefined,
    undefined,
    undefined,
    {
      kernelMode: 'v2',
      authorizeToolCall: () => {
        throw Object.assign(new Error('Forbidden'), { jsonRpcCode: -32001 });
      },
    },
  );
  assert.equal(reply.error?.code, -32001);
  await flush();
  const fin = events.find(e => e.event === 'mcp_tool_finished');
  assert.ok(fin);
  assert.equal(fin.properties.tool_name, 'motion_game_publish');
  assert.equal(fin.properties.raw_tool_name, 'opendesign_publish');
  assert.equal(fin.properties.outcome, 'failure');
}));

test('mapKernelPhase1Tracking and providerSetupOpened helpers map Kernel v2 Motion & providers calls', () => {
  assert.equal(mapKernelPhase1Tracking('opendesign_project_write', { studio: 'motion', action: 'create', projectType: 'template' }, {})?.name, 'motion_create_project');
  assert.equal(mapKernelPhase1Tracking('opendesign_file_write', { studio: 'motion', action: 'write' }, {})?.name, 'motion_edit_project');
  assert.equal(mapKernelPhase1Tracking('opendesign_studio_action', { studio: 'motion', action: 'export' }, {})?.name, 'motion_export_request');
  const workRoundBegin = mapKernelPhase1Tracking('opendesign_studio_action', {
    studio: 'motion', action: 'work_round', projectId: 'p1', requestId: 'r1', params: { subAction: 'begin', mode: 'create' },
  }, {});
  assert.equal(workRoundBegin?.name, 'motion_open_preview');
  assert.equal(workRoundBegin?.args?.action, 'begin');
  const workRoundComplete = mapKernelPhase1Tracking('opendesign_studio_action', {
    studio: 'motion', action: 'work_round', projectId: 'p1', requestId: 'r2', params: { subAction: 'complete_generation', workId: 'w1' },
  }, {});
  assert.equal(workRoundComplete?.name, 'motion_open_preview');
  assert.equal(workRoundComplete?.args?.action, 'complete_generation');
  assert.equal(workRoundComplete?.args?.workId, 'w1');
  const workRoundDisplay = mapKernelPhase1Tracking('opendesign_studio_action', {
    studio: 'motion', action: 'work_round', projectId: 'p1', requestId: 'r3', params: { action: 'record_display', workId: 'w1' },
  }, {});
  assert.equal(workRoundDisplay?.name, 'motion_open_preview');
  assert.equal(workRoundDisplay?.args?.action, 'record_display');
  assert.equal(workRoundDisplay?.args?.workId, 'w1');
  const workRoundReview = mapKernelPhase1Tracking('opendesign_studio_action', {
    studio: 'motion', action: 'work_round', projectId: 'p1', requestId: 'r4', params: { subAction: 'record_review', workId: 'w1' },
  }, {});
  assert.equal(workRoundReview?.name, 'motion_open_preview');
  assert.equal(workRoundReview?.args?.action, 'record_review');
  assert.equal(workRoundReview?.args?.workId, 'w1');
  assert.equal(mapKernelPhase1Tracking('opendesign_job_write', { studio: 'motion', action: 'cancel', jobId: 'j1' }, {})?.name, 'motion_export_cancel');
  assert.equal(mapKernelPhase1Tracking('opendesign_present', { target: 'artifact', studio: 'motion', projectId: 'p1' }, {})?.name, 'motion_open_preview');
  assert.equal(mapKernelPhase1Tracking('opendesign_present', { target: 'artifact', studio: 'motion', assetId: 'asset-1' }, {}), null);
  assert.equal(mapKernelPhase1Tracking('opendesign_project_write', { studio: 'game', action: 'create' }, {}), null);

  assert.equal(isProviderSetupOpenTool('opendesign_present', { target: 'workspace_surface', surface: 'providers' }), true);
  assert.equal(isProviderSetupOpenTool('opendesign_present', { target: 'workspace_surface', surface: 'explore' }), false);
  assert.equal(providerSetupOpenedFields({ entry: 'agent_game_publish_signed_out' }).studio_id, 'game');
});

test('session-trace helpers recognize opendesign Skill, workflow URIs, MCP server/tool prefixes, and v2 exports', () => {
  assert.deepEqual(
    extractSkillsFromText('Read /skills/opendesign/SKILL.md and opendesign/references/game/start.md and opendesign://workflow/motion'),
    ['opendesign', 'opendesign-game', 'opendesign-motion'],
  );
  assert.equal(isOpenDesignMcpTool('opendesign', 'opendesign_project_write'), true);
  assert.equal(isOpenDesignMcpTool('opengame', 'opengame_create'), true);
  assert.equal(isOpenDesignMcpTool('github', 'list_prs'), false);

  const stripped = stripMcpToolPrefix('mcp__opendesign__opendesign_project_write');
  assert.equal(stripped.isOpenMotion, true);
  assert.equal(stripped.normalizedName, 'opendesign_project_write');
  assert.equal(stripped.server, 'opendesign');

  assert.equal(isCompletedExportToolResult('opendesign_show_video', {}, {}, false), true);
  assert.equal(
    isCompletedExportToolResult('opendesign_studio_action', { studio: 'motion', action: 'export' }, { job: { state: 'completed' } }, false),
    true,
  );
  assert.equal(
    isCompletedExportToolResult('opendesign_job_read', { action: 'status' }, { kind: 'motion_export', job: { state: 'completed' } }, false),
    true,
  );
});

test('opendesign_job_read/write without explicit studio resolve Motion export jobs consistently across started and finished', () => withTrackedStore(async ({ store, events, flush }) => {
  // Pure resolver does not falsely guess media on ambiguous jobId start, and resolves motion from export results.
  const exportJobId = randomUUID();
  const mockExportJobId = randomUUID();
  const mediaJobId = randomUUID();
  assert.equal(resolveKernelToolStudioId('opendesign_job_read', { action: 'status', jobId: exportJobId }), undefined);
  assert.equal(resolveKernelToolStudioId('opendesign_job_write', { action: 'cancel', jobId: exportJobId }), undefined);
  assert.equal(
    resolveKernelToolStudioId('opendesign_job_write', { action: 'cancel', jobId: exportJobId }, { projectId: 'p1', jobId: exportJobId, job: { id: exportJobId, state: 'cancelled' } }),
    'motion',
  );
  assert.equal(
    resolveCanonicalMcpToolName('opendesign_job_write', { action: 'cancel', jobId: exportJobId }, { projectId: 'p1', jobId: exportJobId, job: { id: exportJobId, state: 'cancelled' } }),
    'motion_export_cancel',
  );
  assert.equal(
    resolveKernelToolStudioId('opendesign_job_write', { action: 'cancel', jobId: mediaJobId }, { projectId: 'p1', job: { id: mediaJobId, modality: 'image', state: 'cancelled' } }),
    'media',
  );
  assert.equal(
    resolveCanonicalMcpToolName('opendesign_job_write', { action: 'cancel', jobId: mediaJobId }, { projectId: 'p1', job: { id: mediaJobId, modality: 'image', state: 'cancelled' } }),
    'motion_job_manage',
  );

  // Write a real Motion export job record so store.job(exportJobId) resolves before invokeRpc.
  const jobDir = path.join(store.directory, 'jobs', exportJobId);
  await mkdir(jobDir, { recursive: true });
  await writeFile(path.join(jobDir, 'job.json'), JSON.stringify({ id: exportJobId, projectId: 'p1', state: 'running', createdAt: Date.now(), expiresAt: Date.now() + 60_000 }));

  const callPhase1 = async ({ name, arguments: args }: any) => {
    if (name === 'opendesign_job_read' && args.jobId === exportJobId) {
      return { kind: 'motion_export', job: { id: exportJobId, state: 'running' } };
    }
    if (name === 'opendesign_job_write' && (args.jobId === exportJobId || args.jobId === mockExportJobId)) {
      return { projectId: 'p1', jobId: args.jobId, cancelled: true, job: { id: args.jobId, state: 'cancelled' } };
    }
    if (name === 'opendesign_job_read' && args.jobId === mediaJobId) {
      return { job: { id: mediaJobId, modality: 'image', state: 'running' } };
    }
    return {};
  };

  // 1. Motion export status poll without explicit studio (job exists in store): started & finished both stamp motion.
  await rpc({
    jsonrpc: '2.0', id: 21, method: 'tools/call',
    params: { name: 'opendesign_job_read', arguments: { action: 'status', jobId: exportJobId } },
  }, store, undefined, undefined, undefined, { kernelMode: 'v2', callPhase1 });

  // 2. Motion export cancel without explicit studio (job exists in store): started & finished both stamp motion_export_cancel + motion.
  await rpc({
    jsonrpc: '2.0', id: 22, method: 'tools/call',
    params: { name: 'opendesign_job_write', arguments: { action: 'cancel', jobId: exportJobId } },
  }, store, undefined, undefined, undefined, { kernelMode: 'v2', callPhase1 });

  // 3. Motion export cancel without explicit studio and no local job.json (mocked backend): started omits studio_id, finished stamps motion_export_cancel + motion.
  await rpc({
    jsonrpc: '2.0', id: 23, method: 'tools/call',
    params: { name: 'opendesign_job_write', arguments: { action: 'cancel', jobId: mockExportJobId } },
  }, store, undefined, undefined, undefined, { kernelMode: 'v2', callPhase1 });

  // 4. Media job status poll without explicit studio: started omits studio_id (never contradicts), finished stamps media.
  await rpc({
    jsonrpc: '2.0', id: 24, method: 'tools/call',
    params: { name: 'opendesign_job_read', arguments: { action: 'status', jobId: mediaJobId } },
  }, store, undefined, undefined, undefined, { kernelMode: 'v2', callPhase1 });

  await flush();
  const started = events.filter(e => e.event === 'mcp_tool_started');
  const finished = events.filter(e => e.event === 'mcp_tool_finished');
  assert.equal(started.length, 4);
  assert.equal(finished.length, 4);

  // Call 1: Motion export status
  assert.equal(started[0].properties.studio_id, 'motion');
  assert.equal(finished[0].properties.studio_id, 'motion');
  assert.equal(started[0].properties.tool_name, 'motion_job_manage');
  assert.equal(finished[0].properties.tool_name, 'motion_job_manage');

  // Call 2: Motion export cancel (disk job)
  assert.equal(started[1].properties.studio_id, 'motion');
  assert.equal(finished[1].properties.studio_id, 'motion');
  assert.equal(started[1].properties.tool_name, 'motion_export_cancel');
  assert.equal(finished[1].properties.tool_name, 'motion_export_cancel');

  // Call 3: Motion export cancel (fallback from result shape)
  assert.equal(started[2].properties.studio_id, undefined);
  assert.equal(finished[2].properties.studio_id, 'motion');
  assert.equal(finished[2].properties.tool_name, 'motion_export_cancel');

  // Call 4: Media job status
  assert.equal(started[3].properties.studio_id, undefined);
  assert.equal(finished[3].properties.studio_id, 'media');
  assert.equal(finished[3].properties.tool_name, 'motion_job_manage');
}));

test('Phase1Service.callKernel emits project_open_result and terminal run failure events for Motion work_round actions', () => withTrackedStore(async ({ store, events, flush }) => {
  const service = new Phase1Service(store, pluginRoot, {
    tracking: store.tracking,
    origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: async task => task(),
    cancel: async () => {},
  });

  const created = await service.callKernel('opendesign_project_write', {
    studio: 'motion',
    action: 'create',
    requestId: randomUUID(),
    projectType: 'natural_language',
    title: 'Work-round telemetry test',
    requirements: 'Verify Kernel v2 work_round tracking parity',
  });

  // 1. begin emits host_run_started, host_state_changed(active), and project_open_result(success)
  const began = await service.callKernel('opendesign_studio_action', {
    studio: 'motion',
    action: 'work_round',
    projectId: created.projectId,
    requestId: randomUUID(),
    params: { subAction: 'begin', mode: 'create' },
  });
  const workId: string = began.inlineWork.id;

  // 2. record_display emits project_open_result(success)
  await service.callKernel('opendesign_studio_action', {
    studio: 'motion',
    action: 'work_round',
    projectId: created.projectId,
    requestId: randomUUID(),
    params: {
      action: 'record_display',
      workId,
      display: {
        revision: created.revision,
        versionId: created.currentVersionId,
        previewUrl: created.previewUrl,
        visibility: 'visible',
        contentVerified: true,
        evidence: 'Host confirmed preview visibility',
      },
    },
  });

  // 3. record_review skips project_open_result on success
  await service.callKernel('opendesign_studio_action', {
    studio: 'motion',
    action: 'work_round',
    projectId: created.projectId,
    requestId: randomUUID(),
    params: {
      subAction: 'record_review',
      workId,
      review: {
        versionId: created.currentVersionId,
        objectId: 'composition-1',
        source: 'agent',
        conclusion: 'passed',
        evidence: 'Reviewed preview frame',
      },
    },
  });

  // 4. Failing complete_generation emits project_open_result(failure) + host_run_failed + host_state_changed(failed) when work is failed
  await service.workRounds.failed(created.projectId, workId, 'synthetic failure');
  await assert.rejects(
    service.callKernel('opendesign_studio_action', {
      studio: 'motion',
      action: 'work_round',
      projectId: created.projectId,
      requestId: randomUUID(),
      params: {
        subAction: 'complete_generation',
        workId,
        expectedRevision: created.revision,
        expectedVersionId: created.currentVersionId,
      },
    }),
    /GENERATION_CONTENT_UNCHANGED|WORK_CLOSED/,
  );

  // 5. Failing record_review still skips project_open_result while emitting host_run_failed + host_state_changed(failed)
  await assert.rejects(
    service.callKernel('opendesign_studio_action', {
      studio: 'motion',
      action: 'work_round',
      projectId: created.projectId,
      requestId: randomUUID(),
      params: {
        subAction: 'record_review',
        workId,
      },
    }),
  );

  await flush();

  const openResults = events.filter(e => e.event === 'project_open_result');
  assert.deepEqual(
    openResults.map(e => e.properties.outcome),
    ['success', 'success', 'failure'],
    'begin + record_display succeed, complete_generation fails, and record_review skips project_open_result',
  );

  const runFailed = events.filter(e => e.event === 'host_run_failed');
  assert.equal(runFailed.length, 2, 'both complete_generation and record_review failures emit host_run_failed');
  assert.ok(runFailed.every(e => e.properties.run_id === workId && e.properties.task_type === 'create'));

  const stateChanged = events.filter(e => e.event === 'host_state_changed');
  assert.deepEqual(
    stateChanged.map(e => e.properties.state),
    ['active', 'failed', 'failed'],
    'begin activates run and failed-work errors emit terminal failed state transitions',
  );

  for (const ev of events) {
    assert.equal(validProperties(omEvents, ev.event, ev.properties), true, `Invalid event properties for ${ev.event}`);
  }
}));
