import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { fixture } from './fixtures.ts';
import { pluginRoot } from '../hyperframes.ts';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { handler } from '../server.ts';
import { AssetLibrary } from '../gateway/asset-library.ts';
import { createSignedInAccountIdResolver, saveTrackingPreference } from '../shared/tracking.ts';
import { designProjectsFor } from '../design-projects.ts';
import {
  clearCloudTrackingActorCacheForTests,
  installCloudTrackingBridgeHooks,
  runWithCloudTrackingActor,
} from '../gateway/cloud-tracking-context.ts';
import {
  resolveSuperAgentFeedbackDesignScenario,
  resolveSuperAgentTurnDesignScenario,
  resolveSuperAgentTurnV2WorkSubCategory,
} from '../gateway/super-agent-design-scenario.ts';
import type {
  CloudBridgeWorkCreatedEvent,
  CloudBridgeWorkUsableEvent,
} from '../shared/cloud-tracking-bridge.ts';
import { validProperties } from '../tracking/core.ts';
import { omEvents } from '../tracking/events.ts';
import { createNodeTracking } from '../tracking/node.ts';
import { toolInputFields, toolResultFields } from '../tracking/tool-fields.ts';

test('real stdio asset read calls retain action, success/failure and duration through the Node sender', () => fixture(async store => {
  const events: any[] = [], context = { runtimeRoot: pluginRoot };
  const server = createServer(async (req, res) => {
    if (req.url?.startsWith('/batch')) {
      const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(Buffer.from(chunk));
      events.push(...JSON.parse(Buffer.concat(chunks).toString()).batch);
      res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"status":1}');
    } else await handler(req, res, store, context);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address(); assert(address && typeof address !== 'string');
  let child: ReturnType<typeof spawn> | undefined;
  try {
    const sourcePath = path.join(store.directory, 'PRIVATE_IMAGE.png');
    await writeFile(sourcePath, await readFile(path.join(pluginRoot, 'packages/design-system/brand/favicon-32.png')));
    const asset = await new AssetLibrary(store).importFile(sourcePath, { requestId: 'read-fixture', name: 'PRIVATE_NAME' });
    await writeFile(path.join(store.directory, 'preview.json'), JSON.stringify({ port: address.port }));
    const reference = { assetId: asset.id, versionId: asset.currentVersionId };
    const calls = [
      ['openmotion_assets_use', { action: 'read', ...reference }],
      ['openmotion_assets_use', { action: 'read', ...reference, versionId: crypto.randomUUID() }],
      ['openmotion_assets_use', { action: 'read', assetId: asset.id }],
      ['openmotion_assets', { action: 'get', ...reference }],
      ['openmotion_assets_use', { action: 'PRIVATE_ACTION' }],
    ];
    async function run() {
      child = spawn(process.execPath, ['--experimental-strip-types', 'mcp.ts'], { cwd: pluginRoot,
        env: { ...process.env, APP_DATA_DIR: store.directory, APP_TELEMETRY: '1', DO_NOT_TRACK: '0',
          APP_TRACKING_ENV: 'test', APP_TRACKING_TEST_RUN_ID: crypto.randomUUID(),
          APP_POSTHOG_HOST: `http://127.0.0.1:${address.port}`, APP_POSTHOG_KEY: 'phc_test' }, stdio: ['pipe', 'pipe', 'pipe'] });
      let output = '', error = '';
      child.stdout!.on('data', data => { output += data; }); child.stderr!.on('data', data => { error += data; });
      const completed = new Promise<void>((resolve, reject) => {
        child!.once('error', reject); child!.once('close', code => code === 0 ? resolve() : reject(new Error(`MCP exited ${code}: ${error}`)));
      });
      const timer = setTimeout(() => child!.kill('SIGKILL'), 20_000);
      try {
        child.stdin!.end(calls.map(([name, args], index) => JSON.stringify({ jsonrpc: '2.0', id: index, method: 'tools/call', params: { name, arguments: args } }) + '\n').join(''));
        await completed;
      } finally { clearTimeout(timer); }
      return output.trim().split('\n').map(line => JSON.parse(line).result);
    }
    const replies = await run();
    assert(replies[0].content.some((item: any) => item.type === 'image'));
    assert.deepEqual(replies.map(reply => Boolean(reply.isError)), [false, true, true, false, true]);
    const finished = events.filter(event => event.event === 'mcp_tool_finished').map(event => event.properties);
    assert.deepEqual(finished.map(p => [p.action, p.accepted, p.outcome]), [
      ['read', true, 'success'], ['read', true, 'failure'], ['read', false, 'failure'], ['get', true, 'success'], [undefined, false, 'failure'],
    ]);
    const started = events.filter(event => event.event === 'mcp_tool_started').map(event => event.properties);
    assert.equal(started.length, 3);
    assert(started.every(start => finished.some(end => end.call_id === start.call_id && end.action === start.action)));
    assert(finished.every(p => p.tool_name === 'motion_assets' && Number.isInteger(p.duration_ms) && p.duration_ms >= 0));
    assert.equal(new Set(finished.map(p => p.call_id)).size, calls.length);
    assert.equal(finished[2].invalid_field, 'versionId');
    assert.equal(finished[2].validation_rule, 'missing');
    assert.doesNotMatch(JSON.stringify(events), /PRIVATE|base64|sourcePath/);
    assert(!JSON.stringify(events).includes(reference.assetId));
    assert(!JSON.stringify(events).includes(reference.versionId));
    await saveTrackingPreference(store.directory, false);
    assert((await run())[0].content.some((item: any) => item.type === 'image'), 'Opt-out keeps read functional');
    assert.equal(events.length, 8, 'Opt-out prevents all new action events');
  } finally {
    if (child && child.exitCode === null) child.kill('SIGKILL');
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
  }
}, false));

test('real stdio connections sharing an installation retain independent declared Agent identities', () => fixture(async store => {
  const events: any[] = [];
  const collector = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    events.push(...JSON.parse(Buffer.concat(chunks).toString()).batch);
    res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"status":1}');
  });
  await new Promise<void>(resolve => collector.listen(0, '127.0.0.1', resolve));
  const address = collector.address(); assert(address && typeof address !== 'string');
  try {
    async function run(name: string, directory = store.directory) {
      const child = spawn(process.execPath, ['--experimental-strip-types', 'mcp.ts'], { cwd: pluginRoot,
        env: { ...process.env, APP_DATA_DIR: directory, APP_TELEMETRY: '1', DO_NOT_TRACK: '0',
          APP_TRACKING_ENV: 'test', APP_TRACKING_TEST_RUN_ID: crypto.randomUUID(),
          APP_POSTHOG_HOST: `http://127.0.0.1:${address.port}`, APP_POSTHOG_KEY: 'phc_test' },
        stdio: ['pipe', 'pipe', 'pipe'] });
      let output = '', error = '';
      child.stdout.on('data', data => { output += data; }); child.stderr.on('data', data => { error += data; });
      const completed = new Promise<void>((resolve, reject) => {
        child.once('error', reject);
        child.once('close', code => code === 0 ? resolve() : reject(new Error(`MCP exited ${code}: ${error}`)));
      });
      const timer = setTimeout(() => child.kill('SIGKILL'), 10_000);
      try {
        child.stdin.end([
          { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name, version: '1.2.3' } } },
          { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'openmotion_get_project', arguments: { PRIVATE_KEY: true } } },
          { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'openmotion_media_use', arguments: { unrecognized: true } } },
        ].map(message => JSON.stringify(message) + '\n').join(''));
        await completed;
        const responses = output.trim().split('\n').map(line => JSON.parse(line));
        assert.equal(responses[0].result.serverInfo.name, 'opendesign');
        assert.equal(responses[1].result.isError, true);
        assert.equal(responses[2].result.isError, true);
      } finally { clearTimeout(timer); if (child.exitCode === null) child.kill(); }
    }
    await Promise.all([run('codex-mcp-client'), run('dsh-mcp-client')]);
    assert.equal(events.length, 4);
    assert(events.every(e => e.event === 'mcp_tool_finished' && e.properties.accepted === false));
    assert(events.filter(e => e.properties.tool_name === 'motion_get_project').every(e =>
      e.properties.error_code === 'INVALID_ARGUMENT' && e.properties.invalid_field === 'unknown_field'));
    assert.doesNotMatch(JSON.stringify(events), /PRIVATE_KEY/);
    assert.deepEqual(events.map(e => e.properties.tool_name).sort(), ['motion_get_project', 'motion_get_project', 'motion_media_use', 'motion_media_use']);
    assert.deepEqual(events.map(e => e.properties.host_agent).sort(), ['codex', 'codex', 'deepseek', 'deepseek']);
    assert.deepEqual(events.map(e => e.properties.mcp_client_name).sort(), ['codex-mcp-client', 'codex-mcp-client', 'dsh-mcp-client', 'dsh-mcp-client']);
    assert(events.every(e => e.properties.mcp_client_version === '1.2.3' && e.properties.host_agent_source === 'mcp_client_info'));
    assert.equal(new Set(events.map(e => e.properties.installation_id)).size, 1);
    await fixture(other => run('codex-mcp-client', other.directory), false);
    assert.equal(events.length, 6);
    assert.equal(new Set(events.map(e => e.properties.installation_id)).size, 2);
    assert.equal(new Set(events.map(e => e.properties.distinct_id)).size, 2);
    assert(events.every(e => e.properties.distinct_id === e.properties.installation_id));
    assert.equal(new Set(events.map(e => e.properties.device_id)).size, 1);
    if (events[0].properties.device_id_source === 'platform') {
      assert(events.every(e => e.properties.device_id_source === 'platform'));
    } else assert(events.every(e => e.properties.device_id === 'unknown' && e.properties.device_id_source === 'unavailable'));
    console.log(JSON.stringify({ scenario: 'device-across-two-data-directories', deviceRecognized: events[0].properties.device_id_source === 'platform',
      installations: 2, devices: events[0].properties.device_id_source === 'platform' ? 1 : 0 }));
  } finally { await new Promise<void>(resolve => collector.close(() => resolve())); }
}, false));

test('real stdio openmotion-cli bridge attributes host_agent from APP_HOST_AGENT while preserving mcp_client_name', () => fixture(async store => {
  const events: any[] = [];
  const collector = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    events.push(...JSON.parse(Buffer.concat(chunks).toString()).batch);
    res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"status":1}');
  });
  await new Promise<void>(resolve => collector.listen(0, '127.0.0.1', resolve));
  const address = collector.address(); assert(address && typeof address !== 'string');
  try {
    const child = spawn(process.execPath, ['--experimental-strip-types', 'mcp.ts'], { cwd: pluginRoot,
      env: { ...process.env, APP_DATA_DIR: store.directory, APP_HOST_AGENT: 'workbuddy',
        APP_TELEMETRY: '1', DO_NOT_TRACK: '0',
        APP_TRACKING_ENV: 'test', APP_TRACKING_TEST_RUN_ID: crypto.randomUUID(),
        APP_POSTHOG_HOST: `http://127.0.0.1:${address.port}`, APP_POSTHOG_KEY: 'phc_test' },
      stdio: ['pipe', 'pipe', 'pipe'] });
    let error = '';
    child.stderr.on('data', data => { error += data; });
    const completed = new Promise<void>((resolve, reject) => {
      child.once('error', reject);
      child.once('close', code => code === 0 ? resolve() : reject(new Error(`MCP exited ${code}: ${error}`)));
    });
    const timer = setTimeout(() => child.kill('SIGKILL'), 10_000);
    try {
      child.stdin.end([
        { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'openmotion-cli', version: '1' } } },
        { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'openmotion_get_project', arguments: { PRIVATE_KEY: true } } },
      ].map(message => JSON.stringify(message) + '\n').join(''));
      await completed;
    } finally { clearTimeout(timer); if (child.exitCode === null) child.kill(); }
    assert.equal(events.length, 1);
    assert.equal(events[0].event, 'mcp_tool_finished');
    assert.equal(events[0].properties.host_agent, 'workbuddy');
    assert.equal(events[0].properties.host_agent_source, 'launch_environment');
    assert.equal(events[0].properties.mcp_client_name, 'openmotion-cli');
    assert.equal(events[0].properties.mcp_client_version, '1');
  } finally { await new Promise<void>(resolve => collector.close(() => resolve())); }
}, false));

test('real stdio MCP suppresses telemetry for internalProbe preflights and attributes WorkBuddy openmotion placeholder via env', () => fixture(async store => {
  const events: any[] = [];
  const collector = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    events.push(...JSON.parse(Buffer.concat(chunks).toString()).batch);
    res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"status":1}');
  });
  await new Promise<void>(resolve => collector.listen(0, '127.0.0.1', resolve));
  const address = collector.address(); assert(address && typeof address !== 'string');
  try {
    const child = spawn(process.execPath, ['--experimental-strip-types', 'mcp.ts'], { cwd: pluginRoot,
      env: { ...process.env, APP_DATA_DIR: store.directory, APP_HOST_AGENT: 'workbuddy',
        APP_TELEMETRY: '1', DO_NOT_TRACK: '0',
        APP_TRACKING_ENV: 'test', APP_TRACKING_TEST_RUN_ID: crypto.randomUUID(),
        APP_POSTHOG_HOST: `http://127.0.0.1:${address.port}`, APP_POSTHOG_KEY: 'phc_test' },
      stdio: ['pipe', 'pipe', 'pipe'] });
    let error = '', output = '';
    child.stdout.on('data', data => { output += data; });
    child.stderr.on('data', data => { error += data; });
    const completed = new Promise<void>((resolve, reject) => {
      child.once('error', reject);
      child.once('close', code => code === 0 ? resolve() : reject(new Error(`MCP exited ${code}: ${error}`)));
    });
    const timer = setTimeout(() => child.kill('SIGKILL'), 10_000);
    try {
      child.stdin.end([
        { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'openmotion', version: '1.0.0' } } },
        // Internal preflight probe must still execute normally, yet emit zero business telemetry events.
        { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'openmotion_get_project', arguments: { PRIVATE_KEY: true }, _meta: { 'openmotion/internalProbe': true } } },
        // Real business call must emit exactly one finished event attributed to WorkBuddy.
        { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'openmotion_get_project', arguments: { PRIVATE_KEY: true } } },
      ].map(message => JSON.stringify(message) + '\n').join(''));
      await completed;
      const replies = output.trim().split('\n').map(line => JSON.parse(line));
      assert.equal(replies.length, 3);
      assert.equal(replies[1].result.isError, true);
      assert.equal(replies[2].result.isError, true);
    } finally { clearTimeout(timer); if (child.exitCode === null) child.kill(); }
    assert.equal(events.length, 1);
    assert.equal(events[0].event, 'mcp_tool_finished');
    assert.equal(events[0].properties.host_agent, 'workbuddy');
    assert.equal(events[0].properties.host_agent_source, 'launch_environment');
    assert.equal(events[0].properties.mcp_client_name, 'openmotion');
    assert.equal(events[0].properties.mcp_client_version, '1.0.0');
  } finally { await new Promise<void>(resolve => collector.close(() => resolve())); }
}, false));

test('signed-in amr_user_id attaches to Node PostHog events and clears on pendingLogin or sign-out', async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'om-account-telemetry-'));
  try {
    const credentialsDir = path.join(tempDir, 'account', 'credentials');
    await mkdir(credentialsDir, { recursive: true });
    const configPath = path.join(credentialsDir, 'config.json');
    const resolveUserId = createSignedInAccountIdResolver(tempDir, {});

    assert.equal(resolveUserId(), undefined);

    const sentBatches: any[] = [];
    const nodeTracker = createNodeTracking({
      registry: omEvents,
      identity: { installation_id: crypto.randomUUID(), utm_source: null, created_at: new Date().toISOString() },
      host: 'https://us.i.posthog.com',
      token: ['phc', 'testtoken123456'].join('_'),
      appVersion: '2.0.0-test',
      env: 'test',
      testRunId: crypto.randomUUID(),
      entrypoint: 'worker',
      enabled: true,
      flushIntervalMs: 0,
      resolveEventIdentity: () => {
        const uid = resolveUserId();
        return uid ? { user_id: uid } : undefined;
      },
      fetch: async (_url, init) => {
        const parsed = JSON.parse(String(init?.body ?? '{}'));
        sentBatches.push(...(parsed.batch ?? []));
        return new Response(JSON.stringify({ status: 1 }), { status: 200 });
      },
    });

    // Pending login must never leak unconfirmed user_id
    await writeFile(configPath, JSON.stringify({
      profiles: {
        prod: {
          controlKey: 'ck_1',
          controlKeyId: 'ckid_1',
          runtimeKey: 'rk_1',
          pendingLogin: true,
          user: { id: 'amr_pending_user' },
        },
      },
    }), 'utf8');
    nodeTracker.track('super_agent_turn_result', {
      runtime_kind: 'local-direct',
      engine: 'codex',
      permission_mode: 'auto',
      intent: 'website',
      design_scenario: 'prototype',
      outcome: 'completed',
      duration_ms: 1200,
      tool_call_count: 2,
      approval_count: 0,
      artifact_count: 1,
    });
    await nodeTracker.flush();
    assert.equal(sentBatches.length, 1);
    assert.equal('amr_user_id' in sentBatches[0].properties, false);
    assert.equal('user_id' in sentBatches[0].properties, false);
    assert.equal(sentBatches[0].properties.design_scenario, 'prototype');

    // Confirmed active sign-in attaches amr_user_id and user_id without PII
    await delay(15);
    await writeFile(configPath, JSON.stringify({
      profiles: {
        prod: {
          controlKey: 'ck_1',
          controlKeyId: 'ckid_1',
          runtimeKey: 'rk_1',
          pendingLogin: false,
          user: { id: 'usr_cloud_98765', email: 'private@example.com', name: 'Private Name' },
        },
      },
    }), 'utf8');
    nodeTracker.track('super_agent_turn_result', {
      runtime_kind: 'local-direct',
      engine: 'codex',
      permission_mode: 'auto',
      intent: 'image',
      design_scenario: 'image',
      outcome: 'completed',
      duration_ms: 800,
      tool_call_count: 1,
      approval_count: 0,
      artifact_count: 1,
    });
    await nodeTracker.flush();
    assert.equal(sentBatches.length, 2);
    assert.equal(sentBatches[1].properties.amr_user_id, 'usr_cloud_98765');
    assert.equal(sentBatches[1].properties.user_id, 'usr_cloud_98765');
    assert.equal(sentBatches[1].properties.design_scenario, 'image');
    assert.equal('email' in sentBatches[1].properties, false);

    // Sign-out immediately omits amr_user_id
    await rm(configPath, { force: true });
    nodeTracker.track('super_agent_turn_result', {
      runtime_kind: 'local-direct',
      engine: 'codex',
      permission_mode: 'auto',
      intent: 'slides',
      design_scenario: 'deck',
      outcome: 'completed',
      duration_ms: 950,
      tool_call_count: 2,
      approval_count: 0,
      artifact_count: 1,
    });
    await nodeTracker.flush();
    assert.equal(sentBatches.length, 3);
    assert.equal('amr_user_id' in sentBatches[2].properties, false);
    assert.equal(sentBatches[2].properties.design_scenario, 'deck');
    nodeTracker.close();
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('Design Studio tool & SuperAgent scenario extraction covers all 9 tasks and scopes mixed-mode chats per turn', async () => {
  const allScenarios = [
    'prototype', 'mobile-app', 'deck', 'document', 'poster', 'web-clone', 'live-artifact', 'webgl', 'image',
  ] as const;
  for (const sc of allScenarios) {
    assert.deepEqual(
      toolInputFields('openmotion_design_project', { action: 'create', scenario: sc }),
      { action: 'create', design_scenario: sc },
    );
    assert.deepEqual(
      toolInputFields('opendesign_project_write', { studio: 'design', action: 'create', params: { scenario: sc } }),
      { action: 'create', design_scenario: sc },
    );
    assert.deepEqual(
      toolResultFields('openmotion_design_edit', { action: 'write', projectId: 'p1' }, { project: { id: 'p1', scenario: sc } }),
      { design_scenario: sc },
    );
    assert.deepEqual(
      toolResultFields('opendesign_file_write', { studio: 'design', action: 'write', projectId: 'p1' }, { project: { id: 'p1', scenario: sc } }),
      { design_scenario: sc },
    );
  }
  assert.deepEqual(
    toolInputFields('openmotion_design_project', { action: 'create', scenario: 'unlisted-free-text' }),
    { action: 'create' },
  );
  assert.equal(
    validProperties(omEvents, 'super_agent_turn_result', {
      runtime_kind: 'local-direct',
      engine: 'codex',
      permission_mode: 'auto',
      outcome: 'completed',
      duration_ms: 100,
      tool_call_count: 0,
      approval_count: 0,
      artifact_count: 0,
      design_scenario: 'unlisted-scenario',
    }),
    false,
  );

  // Mixed chat regression: old design project MUST NOT leak into later non-design turns or feedback,
  // and realistic stored Design Studio Image Artwork messages (marker in hiddenInstructions) resolve cleanly.
  const mixedArtifacts = [
    { kind: 'design-project', projectId: 'd1', scenario: 'deck', createdAt: 1000 },
    { kind: 'game-project', projectId: 'g1', createdAt: 2000 },
  ];
  const hiddenBoilerplate =
    'If this workflow matches the current user request, use its settings according to the structured option sources. An untouched setting is only a fallback.';
  const mixedMessages = [
    {
      id: 'u1',
      role: 'user',
      text: 'Create a pitch deck',
      mode: 'design',
      hiddenInstructions: `${hiddenBoilerplate}\n[Mode: Design Studio · HTML Design | Module: Slide deck (scenario=deck) | Format: Slides (16:9)]`,
      createdAt: 900,
    },
    { id: 'a1', role: 'assistant', text: 'Done deck', createdAt: 1100 },
    {
      id: 'u2',
      role: 'user',
      text: 'Now build a space shooter',
      mode: 'game',
      hiddenInstructions: `${hiddenBoilerplate}\n[Mode: Game Studio | Genre: Shooter]`,
      createdAt: 1900,
    },
    { id: 'a2', role: 'assistant', text: 'Done game', createdAt: 2100 },
    {
      id: 'u3',
      role: 'user',
      text: 'Generate a minimalist icon',
      mode: 'design',
      hiddenInstructions: `${hiddenBoilerplate}\n[Mode: Design Studio · Image Artwork | Scene: Text to Image | Style: Minimalist]`,
      createdAt: 3000,
    },
    { id: 'a3', role: 'assistant', text: 'Done image', createdAt: 3100 },
  ];

  assert.deepEqual(
    await resolveSuperAgentTurnDesignScenario({
      touchedDesignIds: [],
      artifacts: mixedArtifacts,
      messages: mixedMessages.slice(0, 4),
      turnUserMessageId: 'u2',
      safeIntent: 'game',
    }),
    {},
  );
  assert.deepEqual(
    await resolveSuperAgentTurnDesignScenario({
      touchedDesignIds: ['d1'],
      artifacts: mixedArtifacts.slice(0, 1),
      messages: mixedMessages.slice(0, 2),
      turnUserMessageId: 'u1',
      safeIntent: 'slides',
    }),
    { design_scenario: 'deck' },
  );
  assert.deepEqual(
    await resolveSuperAgentTurnDesignScenario({
      touchedDesignIds: [],
      artifacts: mixedArtifacts,
      messages: mixedMessages,
      turnUserMessageId: 'u3',
      safeIntent: 'image',
    }),
    { design_scenario: 'image' },
  );
  assert.deepEqual(
    await resolveSuperAgentTurnDesignScenario({
      touchedDesignIds: [],
      artifacts: [],
      messages: mixedMessages.slice(0, 2),
      turnUserMessageId: 'u1',
      safeIntent: 'image',
    }),
    {},
  );
  assert.deepEqual(
    resolveSuperAgentFeedbackDesignScenario({
      rawTurnId: 'a2',
      messages: mixedMessages,
      artifacts: mixedArtifacts,
      inferredScene: 'game',
      safeIntent: 'game',
    }),
    {},
  );
  assert.deepEqual(
    resolveSuperAgentFeedbackDesignScenario({
      rawTurnId: 'a3',
      messages: mixedMessages,
      artifacts: mixedArtifacts,
      inferredScene: 'general',
      safeIntent: 'image',
    }),
    { design_scenario: 'image' },
  );
  assert.deepEqual(
    resolveSuperAgentFeedbackDesignScenario({
      rawTurnId: 'a-bare-img',
      messages: [
        { id: 'u-bare-img', role: 'user', text: 'Create a poster', hiddenInstructions: `${hiddenBoilerplate}\n[Mode: Design Studio]`, createdAt: 4000 },
        { id: 'a-bare-img', role: 'assistant', text: 'Done poster', createdAt: 4100 },
      ],
      artifacts: [],
      inferredScene: 'general',
      safeIntent: 'image',
    }),
    { design_scenario: 'image' },
  );

  // Mixed chat with real gateway feedback scenes ('game' | 'general') and coding/video follow-ups
  const deckOnlyArtifacts = [
    { kind: 'design-project', projectId: 'd1', scenario: 'deck', createdAt: 1000 },
  ];
  // Existing design-project (deck) followed by a Design Studio Image Artwork turn must resolve to image / image_design
  // instead of leaking the stale deck artifact, while a turn touching d1 still resolves to deck and non-design turns return undefined.
  const deckThenImageMessages = [
    mixedMessages[0]!,
    mixedMessages[1]!,
    mixedMessages[4]!,
    mixedMessages[5]!,
  ];
  assert.deepEqual(
    await resolveSuperAgentTurnDesignScenario({
      touchedDesignIds: [],
      artifacts: deckOnlyArtifacts,
      messages: deckThenImageMessages,
      turnUserMessageId: 'u3',
      safeIntent: 'slides',
    }),
    { design_scenario: 'image' },
  );
  assert.equal(
    await resolveSuperAgentTurnV2WorkSubCategory({
      touchedDesignIds: [],
      artifacts: deckOnlyArtifacts,
      messages: deckThenImageMessages,
      turnUserMessageId: 'u3',
      safeIntent: 'slides',
    }),
    'image_design',
  );
  assert.equal(
    await resolveSuperAgentTurnV2WorkSubCategory({
      touchedDesignIds: ['d1'],
      artifacts: deckOnlyArtifacts,
      messages: deckThenImageMessages,
      turnUserMessageId: 'u3',
      safeIntent: 'image',
    }),
    'deck',
  );
  assert.equal(
    await resolveSuperAgentTurnV2WorkSubCategory({
      touchedDesignIds: [],
      artifacts: deckOnlyArtifacts,
      messages: [
        mixedMessages[0]!,
        mixedMessages[1]!,
        { id: 'u-followup', role: 'user', text: 'Tighten the copy on slide 2', mode: 'design', createdAt: 1500 },
        { id: 'a-followup', role: 'assistant', text: 'Updated slide 2', createdAt: 1600 },
      ],
      turnUserMessageId: 'u-followup',
      safeIntent: 'slides',
    }),
    'deck',
  );
  assert.equal(
    await resolveSuperAgentTurnV2WorkSubCategory({
      touchedDesignIds: [],
      artifacts: deckOnlyArtifacts,
      messages: [
        mixedMessages[0]!,
        mixedMessages[1]!,
        { id: 'u-code-v2', role: 'user', text: 'Fix the CLI script', mode: 'coding', createdAt: 1900 },
      ],
      turnUserMessageId: 'u-code-v2',
      safeIntent: 'coding',
    }),
    undefined,
  );
  assert.equal(
    await resolveSuperAgentTurnV2WorkSubCategory({
      latestGameId: 'g1',
      touchedDesignIds: [],
      artifacts: deckOnlyArtifacts,
      messages: deckThenImageMessages,
      turnUserMessageId: 'u3',
      safeIntent: 'design',
    }),
    undefined,
  );
  const deckThenCodingMessages = [
    mixedMessages[0]!,
    mixedMessages[1]!,
    { id: 'u-code', role: 'user', text: 'Refactor the parser tests', createdAt: 1900 },
    { id: 'a-code', role: 'assistant', text: 'Updated tests', createdAt: 2100 },
  ];
  assert.deepEqual(
    resolveSuperAgentFeedbackDesignScenario({
      rawTurnId: 'a-code',
      messages: deckThenCodingMessages,
      artifacts: deckOnlyArtifacts,
      inferredScene: 'general',
      safeIntent: 'coding',
    }),
    {},
  );
  assert.deepEqual(
    resolveSuperAgentFeedbackDesignScenario({
      rawTurnId: 'a-code',
      messages: deckThenCodingMessages,
      artifacts: deckOnlyArtifacts,
      inferredScene: 'general',
      safeIntent: 'video',
    }),
    {},
  );
  assert.deepEqual(
    resolveSuperAgentFeedbackDesignScenario({
      rawTurnId: 'a1',
      messages: deckThenCodingMessages,
      artifacts: deckOnlyArtifacts,
      inferredScene: 'general',
      safeIntent: 'coding',
    }),
    { design_scenario: 'deck' },
  );
  const deckThenCodingThenImageMessages = [
    mixedMessages[0]!,
    mixedMessages[1]!,
    { id: 'u-code-mode', role: 'user', text: 'Fix the CLI script', mode: 'coding', createdAt: 1900 },
    { id: 'a-code-mode', role: 'assistant', text: 'Fixed script', createdAt: 2100 },
    mixedMessages[4]!,
    mixedMessages[5]!,
  ];
  assert.deepEqual(
    resolveSuperAgentFeedbackDesignScenario({
      rawTurnId: 'a-code-mode',
      messages: deckThenCodingThenImageMessages,
      artifacts: deckOnlyArtifacts,
      inferredScene: 'general',
      safeIntent: 'image',
    }),
    {},
  );

  // End-to-end DesignProjectService create + duplicate threads workSubCategory to Cloud Tracking bridge
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'od-design-subcat-'));
  const createdEvents: CloudBridgeWorkCreatedEvent[] = [];
  const usableEvents: CloudBridgeWorkUsableEvent[] = [];
  try {
    installCloudTrackingBridgeHooks({
      onWorkCreated(_actor, ev) { createdEvents.push(ev); },
      onWorkUsableReached(_actor, ev) { usableEvents.push(ev); },
      async onTurnStarted() { return { isWorkUsableBeforeTurn: false }; },
      onTurnFinished() {},
      onFeedbackSubmitted() {},
    });
    const service = designProjectsFor(tempRoot);
    const actor = {
      accountId: 'acc-design-sub',
      externalWorkspaceId: 'ws-design-sub',
      workspaceType: 'personal' as const,
      caller: 'own_agent' as const,
      chatId: 'chat-design-sub',
    };
    const scenarios = [
      ['prototype', 'prototype', 'prototype'],
      ['mobile-app', 'prototype', 'mobile_app'],
      ['deck', 'ppt', 'deck'],
      ['document', 'design', 'document'],
      ['poster', 'design', 'poster_banner'],
      ['web-clone', 'website', 'web_clone'],
      ['live-artifact', 'prototype', 'live_artifact'],
      ['webgl', 'prototype', 'webgl'],
    ] as const;

    for (const [scenario, expectedWorkType, expectedSubCategory] of scenarios) {
      const created = await runWithCloudTrackingActor(actor, tempRoot, () =>
        service.create({ requestId: crypto.randomUUID(), scenario, title: `Test ${scenario}` }),
      );
      const ev = createdEvents.find(item => item.workId === created.id);
      assert.ok(ev, `expected onWorkCreated for ${scenario}`);
      assert.equal(ev.workType, expectedWorkType);
      assert.equal(ev.workSubCategory, expectedSubCategory);
    }

    const duplicated = await runWithCloudTrackingActor(actor, tempRoot, () =>
      service.duplicate(createdEvents[1]!.workId, { requestId: crypto.randomUUID(), title: 'Mobile Copy' }),
    );
    const dupEv = createdEvents.find(item => item.workId === duplicated.id);
    assert.ok(dupEv, 'expected onWorkCreated for duplicate');
    assert.equal(dupEv.createMode, 'remix');
    assert.equal(dupEv.workSubCategory, 'mobile_app');
    assert.equal(usableEvents.length, 0);
  } finally {
    installCloudTrackingBridgeHooks(null);
    clearCloudTrackingActorCacheForTests();
    await rm(tempRoot, { recursive: true, force: true });
  }
});
