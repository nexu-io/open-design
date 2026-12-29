import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fixture } from './fixtures.ts';
import { clearLocalAgentResolveCache, codexDetailUpstreamCode, generateCodexImage, sanitizeCodexErrorDetail } from '../gateway/agents.ts';
import { gatewayFor, ModelGateway } from '../gateway/service.ts';
import { withErrorMeta } from '../gateway/network.ts';
import { mediaUse, resetBalanceLowRecords } from '../gateway/media-use.ts';
import { capabilityDiscover, capabilityRun, jobManage } from '../gateway/capability-center.ts';
import { assetOperation } from '../gateway/asset-operations.ts';
import { createTracker, validProperties } from '../tracking/core.ts';
import { omEvents } from '../tracking/events.ts';
import type { HostContext } from '../tracking/host.ts';
import {
  extractCodexExitCode,
  extractUpstreamErrorCode,
  mediaGenerationError,
  mediaGenerationErrorCategory,
} from '../tracking/tool-fields.ts';

const png1x1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=',
  'base64',
);

const availableCodexAgent = () => [{
  id: 'codex',
  label: 'Codex',
  installed: true,
  authenticated: true,
  imageGeneration: true,
  available: true,
  reason: 'Local Codex is authenticated and image generation is enabled',
}];

const codexHost: HostContext = {
  host_agent: 'codex',
  host_agent_source: 'mcp_client_info',
  mcp_client_name: 'codex-mcp-client',
};

const makeNonCodexHost = (agent: HostContext['host_agent']): HostContext => ({
  host_agent: agent,
  host_agent_source: 'mcp_client_info',
  mcp_client_name: agent,
});

function fakeTracker() {
  const events: any[] = [];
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
  return { tracking, events };
}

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

test('Codex circuit breaker trips immediately on 1st definitive unavailability error and fast-fails queued bursts', () => fixture(async store => {
  for (const upstreamCode of [
    'codex_proxy_auth_required',
    'codex_auth_required',
    'codex_forbidden',
    'codex_tool_unsupported',
  ] as const) {
    const { tracking, events } = fakeTracker();
    let codexExecCalls = 0;
    const gateway = new ModelGateway(store, {
      tracking,
      maxConcurrentJobs: 1,
      detect: async () => availableCodexAgent(),
      codex: async () => {
        codexExecCalls++;
        throw withErrorMeta(new Error(`Codex failed: ${upstreamCode}`), {
          upstreamCode,
          errorSource: 'local',
          exitCode: 1,
        });
      },
    });
    try {
      const jobs = [];
      for (let i = 0; i < 4; i++) {
        jobs.push(await gateway.submit(
          { modality: 'image', model: 'codex:image-generation', prompt: `Burst ${upstreamCode} ${i}`, library: {} },
          codexHost,
          { entrySurface: 'mcp_assets_use' },
        ));
      }
      await gateway.tick();
      await Promise.all([...gateway.active.values()].map(t => t.done));

      assert.equal(codexExecCalls, 1, `${upstreamCode}: should stop queued burst after 1st definitive failure`);
      assert.equal(gateway.codexCircuitStatus().open, true, `${upstreamCode}: circuit should be open`);
      assert.equal(gateway.codexCircuitStatus().lastFailureCode, upstreamCode);

      for (let i = 0; i < jobs.length; i++) {
        const persisted = await gateway.getJob(jobs[i].id);
        assert.equal(persisted.state, 'failed', `${upstreamCode}: job ${i} should be failed`);
        if (i > 0) {
          assert.match(persisted.error ?? '', /^CODEX_IMAGE_CIRCUIT_OPEN:/, `${upstreamCode}: queued job ${i} should fail fast with circuit-open message`);
          assert.equal(persisted.errorCode, 'PROVIDER_UNAVAILABLE');
        }
      }

      // Subsequent submit while circuit is open rejects fast with CODEX_IMAGE_CIRCUIT_OPEN.
      await assert.rejects(
        gateway.submit({ modality: 'image', model: 'codex:image-generation', prompt: 'After open', library: {} }, codexHost),
        /CODEX_IMAGE_CIRCUIT_OPEN:.*OpenDesign Plus/i,
      );
      assert.equal(codexExecCalls, 1, `${upstreamCode}: submit rejection must never spawn codex exec`);

      while (tracking.pending() > 0) await tracking.flush();
      const results = events.filter(e => e.event === 'media_generation_result');
      const firstResult = results.find(e => e.properties.job_id === jobs[0].id);
      assert.equal(firstResult?.properties.upstream_error_code, upstreamCode);
      assert.equal(firstResult?.properties.codex_exit_code, 1);
      for (let i = 1; i < jobs.length; i++) {
        const fastFailed = results.find(e => e.properties.job_id === jobs[i].id);
        assert.equal(fastFailed?.properties.upstream_error_code, 'codex_circuit_open');
        assert.equal(fastFailed?.properties.error_code, 'PROVIDER_UNAVAILABLE');
        assert.equal(fastFailed?.properties.failure_phase, 'precheck');
      }
      const rejected = events.find(e => e.event === 'media_generation_rejected' && e.properties.rejection_reason === 'CODEX_CIRCUIT_OPEN');
      assert.ok(rejected, `${upstreamCode}: subsequent submit should record CODEX_CIRCUIT_OPEN rejection`);
      assert.equal(rejected.properties.rejection_category, 'provider_unavailable');
    } finally {
      await gateway.close();
    }
  }
}));

test('Codex circuit breaker trips after 2 consecutive runtime failures within window and resets on success, non-breaker failure, recheck, configureProvider, cooldown, or restart', () => fixture(async store => {
  let mode: 'exit_nonzero' | 'network' | 'safety' | 'ok' = 'exit_nonzero';
  let codexExecCalls = 0;
  let fakeNow = 1_700_000_000_000;
  const gateway = new ModelGateway(store, {
    maxConcurrentJobs: 1,
    codexCircuitCooldownMs: 60_000,
    now: () => fakeNow,
    detect: async () => availableCodexAgent(),
    codex: async () => {
      codexExecCalls++;
      if (mode === 'ok') return png1x1;
      if (mode === 'safety') {
        throw withErrorMeta(new Error('Rejected by safety policy'), {
          upstreamCode: 'content_policy_violation',
          errorSource: 'local',
        });
      }
      if (mode === 'network') {
        throw withErrorMeta(new Error('CODEX_IMAGE_NETWORK_ERROR'), {
          upstreamCode: 'codex_network_error',
          errorSource: 'local',
          exitCode: 1,
        });
      }
      throw withErrorMeta(new Error('Codex image generation exited (2)'), {
        upstreamCode: 'codex_exit_nonzero',
        errorSource: 'local',
        exitCode: 2,
      });
    },
  });

  try {
    // 1. Non-breaker failure (content_policy_violation) does not trip and resets a prior runtime failure streak.
    mode = 'exit_nonzero';
    const preStreak = await gateway.submit({ modality: 'image', model: 'codex:image-generation', prompt: 'Pre-streak', library: {} }, codexHost);
    await gateway.tick();
    await Promise.all([...gateway.active.values()].map(t => t.done));
    assert.equal((await gateway.getJob(preStreak.id)).state, 'failed');
    assert.equal(gateway.codexCircuitStatus().consecutiveFailures, 1);

    mode = 'safety';
    const safeJob = await gateway.submit({ modality: 'image', model: 'codex:image-generation', prompt: 'Safety test', library: {} }, codexHost);
    await gateway.tick();
    await Promise.all([...gateway.active.values()].map(t => t.done));
    assert.equal((await gateway.getJob(safeJob.id)).state, 'failed');
    assert.equal(gateway.codexCircuitStatus().open, false);
    assert.equal(gateway.codexCircuitStatus().consecutiveFailures, 0, 'non-breaker failure must break consecutive failure streak');

    // 1b. A single runtime failure decays once the failure window elapses.
    mode = 'exit_nonzero';
    await gateway.submit({ modality: 'image', model: 'codex:image-generation', prompt: 'Window decay 1', library: {} }, codexHost);
    await gateway.tick();
    await Promise.all([...gateway.active.values()].map(t => t.done));
    assert.equal(gateway.codexCircuitStatus().consecutiveFailures, 1);
    fakeNow += 61_000;
    await gateway.submit({ modality: 'image', model: 'codex:image-generation', prompt: 'Window decay 2', library: {} }, codexHost);
    await gateway.tick();
    await Promise.all([...gateway.active.values()].map(t => t.done));
    assert.equal(gateway.codexCircuitStatus().open, false, 'stale prior failure outside window must not trip circuit');
    assert.equal(gateway.codexCircuitStatus().consecutiveFailures, 1);

    // 2. Subsequent success resets count to 0.
    mode = 'ok';
    const ok1 = await gateway.submit({ modality: 'image', model: 'codex:image-generation', prompt: 'Recover once', library: {} }, codexHost);
    await gateway.tick();
    await Promise.all([...gateway.active.values()].map(t => t.done));
    assert.equal((await gateway.getJob(ok1.id)).state, 'completed');
    assert.equal(gateway.codexCircuitStatus().open, false);
    assert.equal(gateway.codexCircuitStatus().consecutiveFailures, 0);

    // 3. Two consecutive runtime failures (exit_nonzero -> network) trip circuit and stop remaining burst jobs.
    codexExecCalls = 0;
    mode = 'exit_nonzero';
    const burst = [];
    for (let i = 0; i < 4; i++) {
      fakeNow += 1;
      burst.push(await gateway.submit({ modality: 'image', model: 'codex:image-generation', prompt: `Runtime burst ${i}`, library: {} }, codexHost));
    }
    // 1st job fails -> count=1, circuit stays closed.
    await gateway.tick();
    await Promise.all([...gateway.active.values()].map(t => t.done));
    assert.equal(codexExecCalls, 1);
    assert.equal(gateway.codexCircuitStatus().open, false);

    // 2nd job fails with codex_network_error -> count=2, circuit opens & immediately fast-fails burst[2] and burst[3].
    mode = 'network';
    await gateway.tick();
    await Promise.all([...gateway.active.values()].map(t => t.done));
    assert.equal(codexExecCalls, 2);
    assert.equal(gateway.codexCircuitStatus().open, true);
    assert.equal(gateway.codexCircuitStatus().lastFailureCode, 'codex_network_error');
    assert.equal((await gateway.getJob(burst[2].id)).state, 'failed');
    assert.match((await gateway.getJob(burst[2].id)).error ?? '', /^CODEX_IMAGE_CIRCUIT_OPEN:/);
    assert.equal((await gateway.getJob(burst[3].id)).state, 'failed');
    assert.match((await gateway.getJob(burst[3].id)).error ?? '', /^CODEX_IMAGE_CIRCUIT_OPEN:/);

    // 4. Cooldown expiration automatically resets circuit (deterministic via injected clock).
    fakeNow += 59_999;
    assert.equal(gateway.codexCircuitStatus().open, true);
    fakeNow += 1;
    assert.equal(gateway.codexCircuitStatus().open, false);
    assert.equal(gateway.codexCircuitStatus().consecutiveFailures, 0);

    // 5. Re-trip and verify explicit provider recheck (`status(true)`) resets circuit.
    mode = 'exit_nonzero';
    for (let i = 0; i < 2; i++) {
      await gateway.submit({ modality: 'image', model: 'codex:image-generation', prompt: `Retrip A ${i}`, library: {} }, codexHost);
      await gateway.tick();
      await Promise.all([...gateway.active.values()].map(t => t.done));
    }
    assert.equal(gateway.codexCircuitStatus().open, true);
    const refreshedStatus = await gateway.status(true);
    assert.equal(gateway.codexCircuitStatus().open, false);
    assert.equal(refreshedStatus.providers.find(p => p.id === 'codex')?.available, true);

    // 6. Re-trip: rejected `configureProvider` must NOT reset circuit, valid `configureProvider` does.
    for (let i = 0; i < 2; i++) {
      await gateway.submit({ modality: 'image', model: 'codex:image-generation', prompt: `Retrip B ${i}`, library: {} }, codexHost);
      await gateway.tick();
      await Promise.all([...gateway.active.values()].map(t => t.done));
    }
    assert.equal(gateway.codexCircuitStatus().open, true);
    await assert.rejects(gateway.configureProvider('codex', { apiKey: 'sk-invalid-for-codex' }), /no API key/i);
    assert.equal(gateway.codexCircuitStatus().open, true, 'failed configureProvider must not clear open circuit');
    await gateway.configureProvider('codex', { enabled: true });
    assert.equal(gateway.codexCircuitStatus().open, false);

    // 7. Process restart (fresh ModelGateway instance) starts with a clean closed circuit.
    for (let i = 0; i < 2; i++) {
      await gateway.submit({ modality: 'image', model: 'codex:image-generation', prompt: `Retrip C ${i}`, library: {} }, codexHost);
      await gateway.tick();
      await Promise.all([...gateway.active.values()].map(t => t.done));
    }
    assert.equal(gateway.codexCircuitStatus().open, true);
  } finally {
    await gateway.close();
  }
  const restarted = new ModelGateway(store, { detect: async () => availableCodexAgent() });
  try {
    assert.equal(restarted.codexCircuitStatus().open, false);
    assert.equal(restarted.codexCircuitStatus().consecutiveFailures, 0);
  } finally {
    await restarted.close();
  }
}));

test('Codex circuit open returns actionable upgrade and settings handoffs across inspect, job status, and capabilityRun', t => withTelemetryEnvUnlocked(() => fixture(async store => {
  resetBalanceLowRecords();
  const gateway = gatewayFor(store);
  gateway.options.maxConcurrentJobs = 1;
  gateway.options.detect = async () => availableCodexAgent();
  gateway.options.codex = async () => {
    throw withErrorMeta(new Error('401 Unauthorized'), {
      upstreamCode: 'codex_auth_required',
      errorSource: 'local',
      exitCode: 1,
    });
  };
  t.after(() => gateway.close());

  let accountState: 'signed-out' | 'signed-in' = 'signed-out';
  let accountPlan: 'free' | 'go' = 'free';
  t.mock.method(gateway.account, 'summary', async () => ({
    state: accountState,
    plan: accountState === 'signed-in' ? accountPlan : undefined,
    billingUnavailable: false,
  }));
  t.mock.method(gateway.account, 'mediaModels', async () => []);

  // Trip the Codex circuit breaker via a single auth failure.
  const job = await gateway.submit(
    { modality: 'image', model: 'codex:image-generation', prompt: 'Hero banner', library: {} },
    codexHost,
    { entrySurface: 'mcp_assets_use' },
  );
  await gateway.tick();
  await Promise.all([...gateway.active.values()].map(entry => entry.done));
  assert.equal(gateway.codexCircuitStatus().open, true);

  // Signed-out inspect + job status return settingsHandoff (agent_media_signed_out) and codexRecovery.
  const signedOutInspect: any = await mediaUse(store, { action: 'inspect', modality: 'image' }, undefined, codexHost);
  assert.equal(signedOutInspect.providers.find((p: any) => p.id === 'codex')?.available, false);
  assert.match(signedOutInspect.providers.find((p: any) => p.id === 'codex')?.reason ?? '', /^CODEX_IMAGE_CIRCUIT_OPEN:/);
  assert.equal(signedOutInspect.settingsHandoff?.arguments?.entry, 'agent_media_signed_out');
  assert.equal(signedOutInspect.codexRecovery?.code, 'CODEX_IMAGE_CIRCUIT_OPEN');
  assert.equal(signedOutInspect.codexRecovery?.paused, true);

  const signedOutStatus: any = await jobManage(store, { action: 'status', jobId: job.id }, undefined, 'mcp', codexHost, 'mcp_stdio');
  assert.equal(signedOutStatus.codexRecovery?.code, 'CODEX_IMAGE_CIRCUIT_OPEN');
  assert.equal(signedOutStatus.settingsHandoff?.arguments?.entry, 'agent_media_signed_out');
  assert.equal(Object.hasOwn(signedOutStatus, 'upgrade'), false);

  // Signed-in Free account gets OpenDesign Plus upgrade link + deduplicated _upgradeLinkResult on MCP polls, and nothing on GUI polls.
  accountState = 'signed-in';
  accountPlan = 'free';
  const guiStatus: any = await assetOperation(store, { action: 'status', jobId: job.id }, undefined, undefined, 'gui', codexHost);
  assert.equal(Object.hasOwn(guiStatus, 'codexRecovery'), false);
  assert.equal(Object.hasOwn(guiStatus, 'upgrade'), false);
  assert.equal(Object.hasOwn(guiStatus, '_upgradeLinkResult'), false);

  const freeFirstPoll: any = await assetOperation(store, { action: 'status', jobId: job.id }, undefined, undefined, 'mcp', codexHost, 'mcp_stdio');
  assert.equal(freeFirstPoll.codexRecovery?.code, 'CODEX_IMAGE_CIRCUIT_OPEN');
  assert.equal(freeFirstPoll.settingsHandoff?.arguments?.entry, 'agent_media_upgrade_free');
  assert.equal(freeFirstPoll.upgrade?.plan, 'plus');
  assert.equal(freeFirstPoll._upgradeLinkResult?.entry_from, 'agent_media_upgrade_free');

  const freeSecondPoll: any = await jobManage(store, { action: 'status', jobId: job.id }, undefined, 'mcp', codexHost, 'mcp_stdio');
  assert.equal(freeSecondPoll.upgrade?.entryId, freeFirstPoll.upgrade?.entryId);
  assert.equal(Object.hasOwn(freeSecondPoll, '_upgradeLinkResult'), false, 'second poll must deduplicate _upgradeLinkResult');

  // capabilityRun dryRun and live reject with CODEX_IMAGE_CIRCUIT_OPEN when targeting codex:image-generation.
  await assert.rejects(
    capabilityRun(store, { capabilityId: 'text-to-image', model: 'codex:image-generation', prompt: 'Hero', dryRun: true }, undefined, 'mcp', codexHost),
    { message: /^CODEX_IMAGE_CIRCUIT_OPEN:/ },
  );
  await assert.rejects(
    capabilityRun(store, { capabilityId: 'text-to-image', prompt: 'Hero', requestId: 'cap-circuit-open' }, undefined, 'mcp', codexHost),
    { message: /^CODEX_IMAGE_CIRCUIT_OPEN:/ },
  );
})));

test('cross-host silent auto-routing skips codex:image-generation for non-Codex hosts while preserving Codex host, explicit opt-in, and explicit model calls', t => fixture(async store => {
  const gateway = gatewayFor(store);
  gateway.options.detect = async () => availableCodexAgent();
  gateway.options.codex = async () => png1x1;
  t.after(() => gateway.close());
  t.mock.method(gateway.account, 'summary', async () => ({ state: 'signed-out', billingUnavailable: false }));

  // 1. Non-Codex hosts without explicit opt-in do NOT auto-pick codex:image-generation.
  for (const agent of ['grok-build', 'qoder', 'deepseek', 'antigravity', 'claude', 'opencode', 'cursor', 'workbuddy'] as const) {
    const host = makeNonCodexHost(agent);
    const status = await gateway.status(false, { host });
    const imageCap = status.capabilities.find(c => c.modality === 'image');
    assert.equal(imageCap?.available, false, `${agent}: image capability should not silently auto-enable via codex`);
    assert.equal(imageCap?.selectedModelId, undefined, `${agent}: should not auto-select codex:image-generation`);

    await assert.rejects(
      gateway.submit({ modality: 'image', prompt: 'Pixel knight', library: {} }, host),
      /Selected model is unavailable.*OpenDesign Plus/i,
    );

    const inspected: any = await mediaUse(store, { action: 'inspect', modality: 'image' }, undefined, host);
    assert.equal(inspected.providers.find((p: any) => p.id === 'codex')?.available, false, `${agent}: inspect should not expose codex as auto-available`);
    assert.equal(inspected.settingsHandoff?.arguments?.entry, 'agent_media_signed_out');

    const modelsRes: any = await mediaUse(store, { action: 'models', modality: 'image' }, undefined, host);
    assert.deepEqual(modelsRes.providers, [], `${agent}: default models discovery should exclude codex`);
    assert.equal(modelsRes.setupRequired, true);

    const discovered: any = await capabilityDiscover(store, { action: 'list', modality: 'image' }, undefined, 'mcp', host);
    const t2i = discovered.capabilities.find((c: any) => c.id === 'text-to-image');
    assert.equal(t2i?.available, false, `${agent}: text-to-image should not auto-route to codex`);
    assert.equal(t2i?.compatibleModelCount, 0);

    await assert.rejects(
      capabilityRun(store, { capabilityId: 'text-to-image', prompt: 'Pixel knight', requestId: `req-${agent}` }, undefined, 'mcp', host),
      /CAPABILITY_UNAVAILABLE:.*OpenDesign Plus/i,
    );
  }

  // 2. Explicit model: 'codex:image-generation' STILL works on non-Codex hosts without opt-in.
  const claudeHost = makeNonCodexHost('claude');
  const explicitModels: any = await mediaUse(store, { action: 'models', provider: 'codex', modality: 'image' }, undefined, claudeHost);
  assert.deepEqual(explicitModels.providers, ['codex']);

  const explicitSubmit = await gateway.submit(
    { modality: 'image', model: 'codex:image-generation', prompt: 'Explicit codex on claude', library: {} },
    claudeHost,
  );
  assert.equal(explicitSubmit.model.id, 'codex:image-generation');
  const explicitCapRun: any = await capabilityRun(
    store,
    { capabilityId: 'text-to-image', model: 'codex:image-generation', prompt: 'Explicit cap codex', requestId: 'req-claude-explicit' },
    undefined,
    'mcp',
    claudeHost,
  );
  assert.equal(explicitCapRun.selectedModel, 'codex:image-generation');

  // 3. Codex host (and unspecified host) keeps full backward compatibility for auto-routing.
  const codexStatus = await gateway.status(false, { host: codexHost });
  assert.equal(codexStatus.capabilities.find(c => c.modality === 'image')?.selectedModelId, 'codex:image-generation');
  const codexInspect: any = await mediaUse(store, { action: 'inspect', modality: 'image' }, undefined, codexHost);
  assert.equal(codexInspect.providers.find((p: any) => p.id === 'codex')?.available, true);
  const codexDiscovered: any = await capabilityDiscover(store, { action: 'list', modality: 'image' }, undefined, 'mcp', codexHost);
  assert.equal(codexDiscovered.capabilities.find((c: any) => c.id === 'text-to-image')?.available, true);
  assert.equal(codexDiscovered.capabilities.find((c: any) => c.id === 'text-to-image')?.recommendedModel, 'codex:image-generation');

  // 4. Explicit saved routes.image = 'codex:image-generation' unlocks auto-routing on non-Codex hosts.
  await gateway.setRoute('image', 'codex:image-generation');
  const routedStatus = await gateway.status(false, { host: claudeHost });
  assert.equal(routedStatus.capabilities.find(c => c.modality === 'image')?.selectedModelId, 'codex:image-generation');
  const routedCapRun: any = await capabilityRun(
    store,
    { capabilityId: 'text-to-image', prompt: 'Saved route codex', requestId: 'req-claude-route', dryRun: true },
    undefined,
    'mcp',
    claudeHost,
  );
  assert.equal(routedCapRun.selectedModel, 'codex:image-generation');

  // Clear route and verify explicit `configureProvider('codex', { enabled: true })` also unlocks auto-routing on non-Codex hosts.
  await gateway.setRoute('image', null);
  assert.equal((await gateway.status(false, { host: claudeHost })).capabilities.find(c => c.modality === 'image')?.available, false);
  await gateway.configureProvider('codex', { enabled: true });
  assert.equal((await gateway.status(false, { host: claudeHost })).capabilities.find(c => c.modality === 'image')?.selectedModelId, 'codex:image-generation');
  const enabledInspect: any = await mediaUse(store, { action: 'inspect', modality: 'image' }, undefined, claudeHost);
  assert.equal(enabledInspect.providers.find((p: any) => p.id === 'codex')?.available, true);
}));

test('fine-grained Codex stderr classification maps network, forbidden, tool unsupported, and sandbox errors and propagates bounded codex_exit_code telemetry', { skip: process.platform === 'win32' }, () => fixture(async store => {
  // 1. Direct classification unit assertions for all new closed enum buckets.
  for (const [sample, expectedCode, expectedError, expectedCategory] of [
    ['connect ECONNREFUSED 127.0.0.1:7890', 'codex_network_error', 'NETWORK_ERROR', 'network_download'],
    ['request failed: ETIMEDOUT while connecting', 'codex_network_error', 'NETWORK_ERROR', 'network_download'],
    ['getaddrinfo ENOTFOUND api.openai.com', 'codex_network_error', 'NETWORK_ERROR', 'network_download'],
    ['read ECONNRESET during upload', 'codex_network_error', 'NETWORK_ERROR', 'network_download'],
    ['TLS handshake failed: self-signed certificate in certificate chain', 'codex_network_error', 'NETWORK_ERROR', 'network_download'],
    ['proxy connection failed to upstream host', 'codex_network_error', 'NETWORK_ERROR', 'network_download'],
    ['TypeError: fetch failed', 'codex_network_error', 'NETWORK_ERROR', 'network_download'],
    ['HTTP 403 Forbidden from image service', 'codex_forbidden', 'PROVIDER_UNAVAILABLE', 'provider_unavailable'],
    ['error: unsupported_country_region_territory', 'codex_forbidden', 'PROVIDER_UNAVAILABLE', 'provider_unavailable'],
    ['OpenAI services are not available in your region', 'codex_forbidden', 'PROVIDER_UNAVAILABLE', 'provider_unavailable'],
    ['permission denied for image tool on workspace account', 'codex_forbidden', 'PROVIDER_UNAVAILABLE', 'provider_unavailable'],
    ['image_generation tool is not supported by custom proxy', 'codex_tool_unsupported', 'PROVIDER_UNAVAILABLE', 'provider_unavailable'],
    ['400 Bad Request: unsupported tool type', 'codex_tool_unsupported', 'PROVIDER_UNAVAILABLE', 'provider_unavailable'],
    ['Responses API is not supported on this endpoint', 'codex_tool_unsupported', 'PROVIDER_UNAVAILABLE', 'provider_unavailable'],
    ['spawn ENOENT codex-helper', 'codex_sandbox_error', 'PROVIDER_UNAVAILABLE', 'provider_unavailable'],
    ['Error: EACCES: permission denied, open /tmp/x', 'codex_sandbox_error', 'PROVIDER_UNAVAILABLE', 'provider_unavailable'],
    ['bwrap: sandbox setup failed', 'codex_sandbox_error', 'PROVIDER_UNAVAILABLE', 'provider_unavailable'],
    ['cmd.exe wrapper failed to execute', 'codex_sandbox_error', 'PROVIDER_UNAVAILABLE', 'provider_unavailable'],
  ] as const) {
    const code = codexDetailUpstreamCode(sample, 'codex_exit_nonzero');
    assert.equal(code, expectedCode, `codexDetailUpstreamCode(${sample})`);
    const err = withErrorMeta(new Error(sample), { upstreamCode: code, errorSource: 'local', exitCode: 1 });
    assert.equal(mediaGenerationError(err, 'generating'), expectedError, `mediaGenerationError(${sample})`);
    assert.equal(mediaGenerationErrorCategory(expectedError, 'generating', 'byok_agent'), expectedCategory, `category(${sample})`);
  }

  // 2. End-to-end subprocess + ModelGateway telemetry check: stderr is classified, raw stderr never leaks to telemetry, and bounded codex_exit_code is emitted.
  const prevBin = process.env.CODEX_BIN;
  const fakeCodex = path.join(store.directory, 'fake-codex-stderr-diag');
  try {
    await writeFile(fakeCodex, `#!${process.execPath}
process.stdin.resume();
process.stdin.on('end', () => {
  process.stderr.write('Error: HTTP 403 Forbidden (unsupported_country_region_territory) SECRET_STDERR_MARKER_XYZ\\n');
  process.exit(42);
});
`);
    await chmod(fakeCodex, 0o755);
    process.env.CODEX_BIN = fakeCodex;
    clearLocalAgentResolveCache();

    const directWork = path.join(store.directory, 'codex-direct-403');
    await mkdir(directWork, { recursive: true });
    await assert.rejects(
      generateCodexImage('Test region block', directWork, new AbortController().signal),
      (err: any) => extractUpstreamErrorCode(err) === 'codex_forbidden'
        && extractCodexExitCode(err) === 42
        && mediaGenerationError(err, 'generating') === 'PROVIDER_UNAVAILABLE',
    );

    const { tracking, events } = fakeTracker();
    const gateway = new ModelGateway(store, {
      tracking,
      detect: async () => availableCodexAgent(),
    });
    try {
      const job = await gateway.submit(
        { modality: 'image', model: 'codex:image-generation', prompt: 'Telemetry check', library: {} },
        codexHost,
        { entrySurface: 'mcp_assets_use' },
      );
      await gateway.tick();
      await Promise.all([...gateway.active.values()].map(entry => entry.done));
      while (tracking.pending() > 0) await tracking.flush();

      const resultEvent = events.find(e => e.event === 'media_generation_result' && e.properties.job_id === job.id);
      assert.ok(resultEvent, 'expected media_generation_result event');
      assert.equal(resultEvent.properties.upstream_error_code, 'codex_forbidden');
      assert.equal(resultEvent.properties.codex_exit_code, 42);
      assert.equal(resultEvent.properties.error_code, 'PROVIDER_UNAVAILABLE');
      assert.equal(resultEvent.properties.error_category, 'provider_unavailable');
      assert.doesNotMatch(JSON.stringify(resultEvent), /SECRET_STDERR_MARKER_XYZ/, 'raw stderr must never enter telemetry');
      assert.equal(validProperties(omEvents, 'media_generation_result', resultEvent.properties), true);
    } finally {
      await gateway.close();
    }

    // 3. Telemetry schema bounds check for codex_exit_code.
    const baseResultProps = {
      modality: 'image',
      job_id: crypto.randomUUID(),
      job_state: 'failed',
      asset_count: 0,
    };
    assert.equal(validProperties(omEvents, 'media_generation_result', { ...baseResultProps, codex_exit_code: 1 }), true);
    assert.equal(validProperties(omEvents, 'media_generation_result', { ...baseResultProps, codex_exit_code: 137 }), true);
    assert.equal(validProperties(omEvents, 'media_generation_result', { ...baseResultProps, codex_exit_code: -1073741819 }), true);
    assert.equal(validProperties(omEvents, 'media_generation_result', { ...baseResultProps, codex_exit_code: '1' }), false);
    assert.equal(validProperties(omEvents, 'media_generation_result', { ...baseResultProps, codex_exit_code: 1.5 }), false);
    assert.equal(validProperties(omEvents, 'media_generation_result', { ...baseResultProps, codex_exit_code: 9_999_999_999 }), false);
  } finally {
    if (prevBin === undefined) delete process.env.CODEX_BIN;
    else process.env.CODEX_BIN = prevBin;
    clearLocalAgentResolveCache();
  }
}));

test('Codex circuit invariants: retry_save outputs survive breaker drain, 2-worker generation isolation, concurrent poll dedupe, post-cooldown notice, and capabilityRun recovery error fields', t => withTelemetryEnvUnlocked(() => fixture(async store => {
  resetBalanceLowRecords();
  let fakeNow = 1_700_000_000_000;
  const gateway = gatewayFor(store);
  gateway.options.now = () => fakeNow;
  gateway.options.codexCircuitCooldownMs = 60_000;
  gateway.options.maxConcurrentJobs = 2;
  gateway.options.detect = async () => availableCodexAgent();
  t.after(() => gateway.close());

  let accountState: 'signed-out' | 'signed-in' = 'signed-in';
  t.mock.method(gateway.account, 'summary', async () => ({
    state: accountState,
    plan: accountState === 'signed-in' ? 'free' : undefined,
    billingUnavailable: false,
  }));
  t.mock.method(gateway.account, 'mediaModels', async () => []);

  // 1. Seed a Codex job with retained local output (`retry_save`) + a normal queued Codex job + a failing trigger job.
  const { AssetLibrary } = await import('../gateway/asset-library.ts');
  const { createHash } = await import('node:crypto');
  const retainedJob = await gateway.submit({ modality: 'image', model: 'codex:image-generation', prompt: 'Already generated', library: {} }, codexHost);
  const workDir = path.join(gateway.root, 'work', retainedJob.id);
  await mkdir(workDir, { recursive: true });
  const imgName = `${retainedJob.id}-1.png`;
  await writeFile(path.join(workDir, imgName), png1x1);
  const sha = createHash('sha256').update(png1x1).digest('hex');
  await writeFile(path.join(workDir, 'outputs.json'), JSON.stringify([{
    path: `assets/generated/${imgName}`,
    sha256: sha,
    bytes: png1x1.length,
    mimeType: 'image/png',
  }]));
  // Mark retainedJob as failed/savePending so retrySave queues it as attemptKind='retry_save'.
  const persistedRetained = await gateway.getJob(retainedJob.id);
  persistedRetained.state = 'failed';
  persistedRetained.phase = 'save_failed';
  persistedRetained.savePending = true;
  await writeFile(path.join(gateway.root, 'jobs', `${retainedJob.id}.json`), JSON.stringify(persistedRetained));
  await gateway.retrySave(retainedJob.id);
  assert.equal((await gateway.getJob(retainedJob.id)).attemptKind, 'retry_save');

  // Submit a trigger job that opens the breaker and an extra normal queued Codex job.
  gateway.options.maxConcurrentJobs = 1;
  let releaseSecond: (() => void) | undefined;
  let callIdx = 0;
  gateway.options.codex = async () => {
    callIdx++;
    throw withErrorMeta(new Error('403 Forbidden'), { upstreamCode: 'codex_forbidden', errorSource: 'local', exitCode: 1 });
  };
  fakeNow += 1;
  const triggerJob = await gateway.submit({ modality: 'image', model: 'codex:image-generation', prompt: 'Trip breaker', library: {} }, codexHost);
  fakeNow += 1;
  const innocentQueued = await gateway.submit({ modality: 'image', model: 'codex:image-generation', prompt: 'Should fast fail', library: {} }, codexHost);

  // Claim & finish triggerJob (or retainedJob first since FIFO): drain ticks until triggerJob trips breaker.
  for (let i = 0; i < 4; i++) {
    await gateway.tick();
    await Promise.all([...gateway.active.values()].map(entry => entry.done));
  }
  assert.equal(gateway.codexCircuitStatus().open, true, 'breaker should open after triggerJob');
  const retainedAfter = await gateway.getJob(retainedJob.id);
  assert.equal(retainedAfter.state, 'completed', 'retry_save job must survive circuit drain and complete saving');
  assert.ok((retainedAfter.libraryAssets?.length ?? 0) > 0, 'retained output must be saved into AssetLibrary');
  const library = new AssetLibrary(store);
  const savedAsset = await library.get(retainedAfter.libraryAssets![0].assetId);
  assert.equal(savedAsset.modality, 'image');
  assert.equal((await gateway.getJob(innocentQueued.id)).state, 'failed');
  assert.match((await gateway.getJob(innocentQueued.id)).error ?? '', /^CODEX_IMAGE_CIRCUIT_OPEN:/);
  assert.equal(callIdx, 1, 'triggerJob should be the only codex exec invocation');

  // 2. Concurrent status polls for the same circuit-failed job deduplicate entryId and _upgradeLinkResult.
  let upgradeCalls = 0;
  t.mock.method(gateway.account, 'upgradeLink', async (entryId: string) => {
    upgradeCalls++;
    await delay(15);
    return { url: `https://opendesign.ai/billing?entry=${entryId}` };
  });
  const [pollA, pollB]: any[] = await Promise.all([
    assetOperation(store, { action: 'status', jobId: innocentQueued.id }, undefined, undefined, 'mcp', codexHost, 'mcp_stdio'),
    jobManage(store, { action: 'status', jobId: innocentQueued.id }, undefined, 'mcp', codexHost, 'mcp_stdio'),
  ]);
  assert.equal(upgradeCalls, 1, 'concurrent status polls must invoke upgradeLink only once');
  assert.equal(pollA.upgrade?.entryId, pollB.upgrade?.entryId, 'concurrent status polls must share one entryId');
  const emittedCount = Number(Boolean(pollA._upgradeLinkResult)) + Number(Boolean(pollB._upgradeLinkResult));
  assert.equal(emittedCount, 1, 'concurrent status polls must emit _upgradeLinkResult exactly once');

  // 3. capabilityRun rejection while circuit is open carries structured codexRecovery + settingsHandoff on the error.
  await assert.rejects(
    capabilityRun(store, { capabilityId: 'text-to-image', model: 'codex:image-generation', prompt: 'Blocked run', requestId: 'cap-open-handoff' }, undefined, 'mcp', codexHost),
    (err: any) => err.code === 'CODEX_IMAGE_CIRCUIT_OPEN'
      && err.applied === false
      && err.codexRecovery?.code === 'CODEX_IMAGE_CIRCUIT_OPEN'
      && err.codexRecovery?.paused === true
      && err.settingsHandoff?.arguments?.entry === 'agent_media_upgrade_free',
  );

  // 4. Unrelated content_policy_violation Codex failure does NOT get codexRecovery even while circuit is open.
  const policyJobId = crypto.randomUUID();
  const policyJob = {
    ...persistedRetained,
    id: policyJobId,
    state: 'failed',
    phase: 'failed',
    savePending: false,
    error: 'Rejected by safety policy',
    errorCode: 'CONTENT_BLOCKED',
    lastErrorCode: 'CONTENT_BLOCKED',
  };
  await writeFile(path.join(gateway.root, 'jobs', `${policyJobId}.json`), JSON.stringify(policyJob));
  const policyStatus: any = await jobManage(store, { action: 'status', jobId: policyJobId }, undefined, 'mcp', codexHost, 'mcp_stdio');
  assert.equal(Object.hasOwn(policyStatus, 'codexRecovery'), false, 'unrelated safety failure must not attach codexRecovery');

  // 4b. Save-only failure (or missing errorCode) also does NOT get codexRecovery while circuit is open.
  const saveFailedJobId = crypto.randomUUID();
  const saveFailedJob = {
    ...persistedRetained,
    id: saveFailedJobId,
    state: 'failed',
    phase: 'save_failed',
    savePending: true,
    error: 'Disk full during save',
    errorCode: undefined,
    lastErrorCode: undefined,
  };
  await writeFile(path.join(gateway.root, 'jobs', `${saveFailedJobId}.json`), JSON.stringify(saveFailedJob));
  const saveFailedStatus: any = await jobManage(store, { action: 'status', jobId: saveFailedJobId }, undefined, 'mcp', codexHost, 'mcp_stdio');
  assert.equal(Object.hasOwn(saveFailedStatus, 'codexRecovery'), false, 'save-only failure must not attach codexRecovery');

  // 5. After cooldown expires, polling historical fast-failed job reports paused=false without a stale cooldown message or new upgrade link.
  fakeNow += 61_000;
  assert.equal(gateway.codexCircuitStatus().open, false);
  const postCooldownStatus: any = await jobManage(store, { action: 'status', jobId: innocentQueued.id }, undefined, 'mcp', codexHost, 'mcp_stdio');
  assert.equal(postCooldownStatus.codexRecovery?.paused, false);
  assert.match(postCooldownStatus.codexRecovery?.message ?? '', /cooldown has ended/i);
  assert.doesNotMatch(postCooldownStatus.codexRecovery?.message ?? '', /\d+m cooldown/i);
  assert.equal(Object.hasOwn(postCooldownStatus, 'upgrade'), false, 'expired cooldown should not generate a live upgrade push');

  // 6. Two-worker concurrency + generation isolation:
  //    (a) Job A fails and opens circuit; user resets via status(true); stale in-flight Job B fails -> must NOT re-open circuit.
  gateway.options.maxConcurrentJobs = 2;
  let failA!: () => void;
  let failB!: () => void;
  let startedCount = 0;
  let bothStarted!: () => void;
  const bothStartedPromise = new Promise<void>(r => { bothStarted = r; });
  gateway.options.codex = async (prompt: string) => {
    startedCount++;
    if (startedCount === 2) bothStarted();
    await new Promise<void>(r => {
      if (prompt.includes('WorkerA')) failA = r;
      else failB = r;
    });
    throw withErrorMeta(new Error('403 Forbidden'), { upstreamCode: 'codex_forbidden', errorSource: 'local', exitCode: 1 });
  };
  await gateway.submit({ modality: 'image', model: 'codex:image-generation', prompt: 'WorkerA', library: {} }, codexHost);
  await gateway.submit({ modality: 'image', model: 'codex:image-generation', prompt: 'WorkerB', library: {} }, codexHost);
  await gateway.tick();
  await bothStartedPromise;
  failA();
  // Wait for WorkerA to finish and open the circuit.
  while (!gateway.codexCircuitStatus().open) await delay(5);
  // Explicit user recheck resets circuit and bumps generation while WorkerB is still in flight.
  await gateway.status(true);
  assert.equal(gateway.codexCircuitStatus().open, false);
  failB();
  await Promise.all([...gateway.active.values()].map(entry => entry.done));
  assert.equal(gateway.codexCircuitStatus().open, false, 'stale in-flight job from before reset must not re-open breaker');

  //    (b) Two workers: Job C fails and opens circuit, while in-flight Job D succeeds -> closes breaker.
  startedCount = 0;
  let bothStarted2!: () => void;
  const bothStarted2Promise = new Promise<void>(r => { bothStarted2 = r; });
  let failC!: () => void;
  let succeedD!: () => void;
  gateway.options.codex = async (prompt: string) => {
    startedCount++;
    if (startedCount === 2) bothStarted2();
    if (prompt.includes('WorkerC')) {
      await new Promise<void>(r => { failC = r; });
      throw withErrorMeta(new Error('403 Forbidden'), { upstreamCode: 'codex_forbidden', errorSource: 'local', exitCode: 1 });
    }
    await new Promise<void>(r => { succeedD = r; });
    return png1x1;
  };
  await gateway.submit({ modality: 'image', model: 'codex:image-generation', prompt: 'WorkerC', library: {} }, codexHost);
  await gateway.submit({ modality: 'image', model: 'codex:image-generation', prompt: 'WorkerD', library: {} }, codexHost);
  await gateway.tick();
  await bothStarted2Promise;
  failC();
  while (!gateway.codexCircuitStatus().open) await delay(5);
  succeedD();
  await Promise.all([...gateway.active.values()].map(entry => entry.done));
  assert.equal(gateway.codexCircuitStatus().open, false, 'in-flight Codex success must close an open breaker');
  void releaseSecond;
})));

test('Codex trust boundary: prompt-echo replies keep retry and never trip breaker, safety 403 / temporary outage do not trip, stderr secrets never leak into job.error, and other/unknown/GUI host routing matches contract', { skip: process.platform === 'win32' }, () => fixture(async store => {
  // 1. Structured safety 403, text-only safety 403, and temporary image_generation outages must NOT map to immediate breaker codes.
  assert.equal(
    codexDetailUpstreamCode('safety blocked', 'codex_exit_nonzero', { status: 403, code: 'content_policy_violation' }),
    'content_policy_violation',
  );
  assert.equal(
    codexDetailUpstreamCode('safety blocked', 'codex_exit_nonzero', { status: 403, code: 'safety_blocked' }),
    'content_policy_violation',
  );
  assert.equal(
    codexDetailUpstreamCode('Your request was rejected by our safety system', 'codex_exit_nonzero', { status: 403 }),
    'content_policy_violation',
  );
  assert.equal(
    codexDetailUpstreamCode('image_generation temporarily unavailable, retry shortly', 'codex_exit_nonzero'),
    'codex_exit_nonzero',
  );
  assert.equal(
    codexDetailUpstreamCode('image_generation is not available right now', 'codex_exit_nonzero'),
    'codex_exit_nonzero',
  );
  assert.equal(
    codexDetailUpstreamCode('image_generation is currently disabled', 'codex_exit_nonzero'),
    'codex_exit_nonzero',
  );
  assert.equal(
    codexDetailUpstreamCode('image_generation is not supported at the moment', 'codex_exit_nonzero'),
    'codex_exit_nonzero',
  );
  // Full home-directory paths (including spaces, parentheses, apostrophes) are completely redacted.
  for (const sample of [
    `Failed reading ${['', 'Users', 'Alice Smith', 'private (draft)', 'secret.png'].join('/')}`,
    `Failed reading ${['', 'Users', "Bob O'Brien", 'private', 'secret.png'].join('/')}`,
  ]) {
    const redacted = sanitizeCodexErrorDetail(sample);
    for (const leak of ['Alice', 'Smith', 'Bob', 'Brien', 'draft', 'private', 'secret.png']) {
      assert.equal(redacted.includes(leak), false, `sanitizeCodexErrorDetail must not leak ${leak}`);
    }
  }

  // 2. Real subprocess prompt-echo replies: must retry once (2 attempts) and stay `codex_empty_output` (never trip circuit immediately).
  const prevBin = process.env.CODEX_BIN;
  const fakeBin = path.join(store.directory, 'fake-codex-trust');
  const callsLog = path.join(store.directory, 'fake-codex-calls.log');
  try {
    await writeFile(fakeBin, `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
fs.appendFileSync(${JSON.stringify(callsLog)}, '1\\n');
process.stdin.resume();
process.stdin.on('end', () => {
  const mode = process.env.TRUST_MODE || 'echo';
  if (mode === 'stderr_secret') {
    const fakeHomePath = ['', 'Users', 'alice_dev', '.nvm', 'codex'].join('/');
    const fakeUrl = 'http://' + 'alice' + ':' + 'redaction-pass-99' + '@corp-proxy.internal:8080/v1?sig=' + 'redaction-sig-xyz';
    process.stderr.write('Error: Proxy connection failed ' + fakeUrl + ' from ' + fakeHomePath + '\\n');
    process.exit(1);
  }
  if (mode === 'multi_image_echo') {
    const png = Buffer.from(${JSON.stringify(png1x1.toString('base64'))}, 'base64');
    fs.writeFileSync(path.join(process.cwd(), 'variant-a.png'), png);
    fs.writeFileSync(path.join(process.cwd(), 'variant-b.png'), png);
    process.stdout.write(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'Two variants of the forbidden forest are ready.' } }) + '\\n');
    process.exit(0);
  }
  const reply = process.env.ECHO_REPLY || 'The forbidden forest scene is ready.';
  process.stdout.write(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: reply } }) + '\\n');
  process.exit(0);
});
`);
    await chmod(fakeBin, 0o755);
    process.env.CODEX_BIN = fakeBin;
    clearLocalAgentResolveCache();

    for (const reply of [
      'The forbidden forest scene is ready.',
      'Here is your neon 403 error page illustration.',
      'Access denied poster done.',
      'I created the SSL certificate badge concept.',
      'I drew the command not found terminal meme.',
      'Here is your poster that says UNAUTHORIZED ACCESS ONLY.',
      'Created a login screen; you are not logged in yet.',
      'login required sign illustration complete.',
      'personal engine key required is printed on the sign.',
      'The item is unavailable in this retro shop scene.',
    ]) {
      process.env.TRUST_MODE = 'echo';
      process.env.ECHO_REPLY = reply;
      await writeFile(callsLog, '');
      const work = path.join(store.directory, `work-echo-${crypto.randomUUID()}`);
      await mkdir(work, { recursive: true });
      await assert.rejects(
        generateCodexImage(reply, work, new AbortController().signal),
        (err: any) => extractUpstreamErrorCode(err) === 'codex_empty_output',
      );
      const attempts = (await (await import('node:fs/promises')).readFile(callsLog, 'utf8')).trim().split('\n').filter(Boolean).length;
      assert.equal(attempts, 2, `prompt echo "${reply}" must keep its automatic single retry`);
    }

    // Multiple-image echo must stay `codex_multiple_images` and never trigger `codex_forbidden`.
    process.env.TRUST_MODE = 'multi_image_echo';
    const workMulti = path.join(store.directory, `work-multi-${crypto.randomUUID()}`);
    await mkdir(workMulti, { recursive: true });
    await assert.rejects(
      generateCodexImage('two variants of the forbidden forest', workMulti, new AbortController().signal),
      (err: any) => extractUpstreamErrorCode(err) === 'codex_multiple_images',
    );

    // 3. Real subprocess stderr with proxy creds, signed query, and local home username must never leak to job.error or MCP status.
    process.env.TRUST_MODE = 'stderr_secret';
    const gw = new ModelGateway(store, { detect: async () => availableCodexAgent() });
    try {
      const job = await gw.submit({ modality: 'image', model: 'codex:image-generation', prompt: 'Draw a cat', library: {} }, codexHost);
      await gw.tick();
      await Promise.all([...gw.active.values()].map(entry => entry.done));
      const failed = await gw.getJob(job.id);
      assert.equal(failed.state, 'failed');
      assert.match(failed.error ?? '', /^CODEX_IMAGE_NETWORK_ERROR:/);
      for (const secret of ['redaction-pass-99', 'redaction-sig-xyz', 'alice_dev', 'corp-proxy.internal']) {
        assert.equal((failed.error ?? '').includes(secret), false, `job.error must never leak ${secret}`);
      }
    } finally {
      await gw.close();
    }
  } finally {
    delete process.env.TRUST_MODE;
    delete process.env.ECHO_REPLY;
    if (prevBin === undefined) delete process.env.CODEX_BIN;
    else process.env.CODEX_BIN = prevBin;
    clearLocalAgentResolveCache();
  }

  // 4. Host routing contract for `other`, `unknown`, and unspecified (Studio GUI) hosts.
  const gwHost = new ModelGateway(store, { detect: async () => availableCodexAgent() });
  try {
    const otherStatus = await gwHost.status(false, { host: makeNonCodexHost('other') });
    assert.equal(otherStatus.capabilities.find(c => c.modality === 'image')?.available, false, 'unrecognized external host ("other") must not silently auto-route to Codex');
    const unknownStatus = await gwHost.status(false, { host: { host_agent: 'unknown', host_agent_source: 'unknown' } });
    assert.equal(unknownStatus.capabilities.find(c => c.modality === 'image')?.selectedModelId, 'codex:image-generation', 'unknown host keeps backward-compatible auto-routing');
    const guiStatus = await gwHost.status(false);
    assert.equal(guiStatus.capabilities.find(c => c.modality === 'image')?.selectedModelId, 'codex:image-generation', 'Studio GUI (no host) keeps auto-routing');
  } finally {
    await gwHost.close();
  }
}));

test('paid OpenDesign account and opendesign API key outrank local Codex for default image routing while preserving explicit routes and Free/Go fallback', t => fixture(async store => {
  const gateway = gatewayFor(store);
  gateway.options.detect = async () => availableCodexAgent();
  t.after(() => gateway.close());

  const accountImageModels = [
    {
      id: 'account:gpt-image-2.6-flare',
      provider: 'account' as const,
      modelId: 'gpt-image-2.6-flare',
      label: 'GPT Image 2.6 Flare',
      modality: 'image' as const,
      mode: 'text-to-image',
      source: 'live' as const,
      supportsImageReference: true,
    },
    {
      id: 'account:seedream-5.0-flash',
      provider: 'account' as const,
      modelId: 'seedream-5.0-flash',
      label: 'Seedream 5.0 Flash',
      modality: 'image' as const,
      mode: 'text-to-image',
      source: 'live' as const,
      supportsImageReference: true,
    },
  ];

  let accountSummary: { state: 'signed-in' | 'signed-out'; plan?: string; billingUnavailable?: boolean } = {
    state: 'signed-in',
    plan: 'plus',
    billingUnavailable: false,
  };
  let liveAccountModels = accountImageModels;
  t.mock.method(gateway.account, 'summary', async () => accountSummary);
  t.mock.method(gateway.account, 'mediaModels', async () => liveAccountModels);
  t.mock.method(gateway.account, 'entitledLiveMediaModelIds', async () => []);

  // 1. Paid member + local Codex on Codex host, no explicit route -> account wins (Plan A: seedream-5.0-flash).
  const paidStatus = await gateway.status(false, { host: codexHost });
  const paidImageCap = paidStatus.capabilities.find(c => c.modality === 'image');
  assert.equal(paidImageCap?.selectedModelId, 'account:seedream-5.0-flash');
  assert.equal(paidImageCap?.modelIds[0], 'account:seedream-5.0-flash');
  const paidSubmit = await gateway.submit({ modality: 'image', prompt: 'Paid member default', library: {} }, codexHost);
  assert.equal(paidSubmit.model.id, 'account:seedream-5.0-flash');

  // 2. Paid member + explicit model: 'codex:image-generation' -> explicit model still wins.
  const explicitModelSubmit = await gateway.submit(
    { modality: 'image', model: 'codex:image-generation', prompt: 'Explicit Codex call', library: {} },
    codexHost,
  );
  assert.equal(explicitModelSubmit.model.id, 'codex:image-generation');

  // 3. Paid member + explicit saved routes.image = 'codex:image-generation' -> explicit route still wins.
  await gateway.setRoute('image', 'codex:image-generation');
  const explicitRouteStatus = await gateway.status(false, { host: codexHost });
  assert.equal(explicitRouteStatus.capabilities.find(c => c.modality === 'image')?.selectedModelId, 'codex:image-generation');
  const explicitRouteSubmit = await gateway.submit({ modality: 'image', prompt: 'Explicit saved route', library: {} }, codexHost);
  assert.equal(explicitRouteSubmit.model.id, 'codex:image-generation');
  await gateway.setRoute('image', null);

  // 4. OpenDesign API key configured alongside paid account + Codex -> account (rank 0) still beats opendesign (rank 1) > codex (rank 2).
  await gateway.configureProvider('opendesign', { apiKey: 'od-key-priority-test', baseUrl: 'https://cloud.example' });
  gateway.options.fetcher = (async () => Response.json({
    models: [
      { model: 'gpt-image-2.6-flare', kind: 'image', capabilities: { edits: true } },
      { model: 'seedream-5.0-flash', kind: 'image', capabilities: { edits: true } },
    ],
  })) as Fetcher;
  await gateway.listModels({ provider: 'opendesign' });
  const bothOfficialStatus = await gateway.status(false, { host: codexHost });
  assert.equal(bothOfficialStatus.capabilities.find(c => c.modality === 'image')?.selectedModelId, 'account:seedream-5.0-flash');

  // 5. Signed-out + OpenDesign API key + Codex on Codex host -> opendesign beats codex.
  accountSummary = { state: 'signed-out' };
  liveAccountModels = [];
  const odKeyStatus = await gateway.status(false, { host: codexHost });
  assert.equal(odKeyStatus.capabilities.find(c => c.modality === 'image')?.selectedModelId, 'opendesign:seedream-5.0-flash');
  const odKeySubmit = await gateway.submit({ modality: 'image', prompt: 'OD key default', library: {} }, codexHost);
  assert.equal(odKeySubmit.model.id, 'opendesign:seedream-5.0-flash');

  // Disable opendesign key so we can test Free/Go and signed-out Codex fallback cleanly.
  await gateway.configureProvider('opendesign', { enabled: false });

  // 6. Free/Go member (mediaEntitlement === 'not-included', image not entitled) + Codex on Codex host -> falls back to codex.
  accountSummary = { state: 'signed-in', plan: 'free', billingUnavailable: false };
  liveAccountModels = accountImageModels;
  const freeStatus = await gateway.status(false, { host: codexHost });
  assert.equal(freeStatus.capabilities.find(c => c.modality === 'image')?.selectedModelId, 'codex:image-generation');
  const freeSubmit = await gateway.submit({ modality: 'image', prompt: 'Free member fallback', library: {} }, codexHost);
  assert.equal(freeSubmit.model.id, 'codex:image-generation');

  // 7. Signed-in with unknown entitlement (billingUnavailable: true, e.g. fresh sign-in with 403 billing read)
  //    must NOT outrank a working local Codex default.
  accountSummary = { state: 'signed-in', billingUnavailable: true };
  liveAccountModels = accountImageModels;
  const unknownEntitlementStatus = await gateway.status(false, { host: codexHost });
  assert.equal(unknownEntitlementStatus.capabilities.find(c => c.modality === 'image')?.selectedModelId, 'codex:image-generation');
  const unknownEntitlementSubmit = await gateway.submit({ modality: 'image', prompt: 'Unknown entitlement fallback', library: {} }, codexHost);
  assert.equal(unknownEntitlementSubmit.model.id, 'codex:image-generation');

  // 8. Signed-out + no opendesign key + Codex on Codex host -> still auto-selects codex.
  accountSummary = { state: 'signed-out' };
  liveAccountModels = [];
  const signedOutStatus = await gateway.status(false, { host: codexHost });
  assert.equal(signedOutStatus.capabilities.find(c => c.modality === 'image')?.selectedModelId, 'codex:image-generation');

  // 9. Non-image modalities (e.g. audio with both AtlasCloud and OpenDesign keys) keep existing BYOK precedence.
  await gateway.configureProvider('atlascloud', { apiKey: 'atlas-key-audio-test', enabled: true });
  await gateway.configureProvider('opendesign', { apiKey: 'od-key-priority-test', baseUrl: 'https://cloud.example', enabled: true });
  gateway.options.fetcher = (async () => Response.json({
    models: [
      { model: 'seedream-5.0-flash', kind: 'image', capabilities: { edits: true } },
      { model: 'elevenlabs-v3', kind: 'audio', capabilities: { text_to_speech: true } },
    ],
  })) as Fetcher;
  await gateway.listModels({ provider: 'opendesign' });
  const dualProviderStatus = await gateway.status(false, { host: codexHost });
  assert.equal(dualProviderStatus.capabilities.find(c => c.modality === 'image')?.selectedModelId, 'opendesign:seedream-5.0-flash');
  assert.equal(dualProviderStatus.capabilities.find(c => c.modality === 'audio')?.selectedModelId, 'atlascloud:suno/chirp-v4');
}));

test('timeout-triggered Codex circuit-open fast-fail classifies as PROVIDER_UNAVAILABLE instead of TIMEOUT', () => fixture(async store => {
  const { tracking, events } = fakeTracker();
  let codexExecCalls = 0;
  const gateway = new ModelGateway(store, {
    tracking,
    maxConcurrentJobs: 1,
    codexCircuitCooldownMs: 60_000,
    detect: async () => availableCodexAgent(),
    codex: async () => {
      codexExecCalls++;
      throw withErrorMeta(new Error('Codex image generation timed out after 180s'), {
        upstreamCode: 'timeout',
        errorSource: 'local',
      });
    },
  });

  try {
    const jobs = [];
    for (let i = 0; i < 3; i++) {
      jobs.push(await gateway.submit({ modality: 'image', model: 'codex:image-generation', prompt: `Timeout burst ${i}`, library: {} }, codexHost));
    }
    for (let step = 0; step < 8; step++) {
      await gateway.tick();
      await Promise.all([...gateway.active.values()].map(t => t.done));
      const states = await Promise.all(jobs.map(j => gateway.getJob(j.id).then(r => r.state)));
      if (states.every(s => s === 'failed')) break;
    }

    assert.equal(codexExecCalls, 2, '2 consecutive timeouts should trip circuit and stop queued job 3');
    while (tracking.pending() > 0) await tracking.flush();
    const results = events.filter(e => e.event === 'media_generation_result');
    for (const id of [jobs[0].id, jobs[1].id]) {
      const timedOut = results.find(e => e.properties.job_id === id);
      assert.equal(timedOut?.properties.upstream_error_code, 'timeout');
      assert.equal(timedOut?.properties.error_code, 'TIMEOUT');
      assert.equal(timedOut?.properties.failure_phase, 'generating');
    }
    const fastFailed = results.find(e => e.properties.job_id === jobs[2].id);
    assert.equal(fastFailed?.properties.upstream_error_code, 'codex_circuit_open');
    assert.equal(fastFailed?.properties.error_code, 'PROVIDER_UNAVAILABLE');
    assert.equal(fastFailed?.properties.error_category, 'provider_unavailable');
    assert.equal(fastFailed?.properties.failure_phase, 'precheck');

    // Also verify message-only fallback when upstreamCode metadata is absent.
    assert.equal(
      mediaGenerationError(
        new Error('CODEX_IMAGE_CIRCUIT_OPEN: Local Codex image generation is paused due to repeated failures (timeout) (5m cooldown).'),
        'precheck',
      ),
      'PROVIDER_UNAVAILABLE',
    );
  } finally {
    await gateway.close();
  }
}));
