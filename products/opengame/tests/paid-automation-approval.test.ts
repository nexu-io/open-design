import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
// These tests exercise the HTTP protocol of a locally started server directly. undici's fetch is the
// implementation behind Node's global fetch.
import { fetch } from 'undici';
import { createAutomationHost } from '../gateway/automation-host.ts';
import { contentBatchesFor } from '../gateway/content-batch.ts';
import { gatewayFor } from '../gateway/service.ts';
import { SuperAgentConversations, superAgentConversations } from '../gateway/super-agent.ts';
import { transcriptsFor } from '../gateway/transcription.ts';
import { triggersFor } from '../gateway/triggers.ts';
import { pluginRoot } from '../hyperframes.ts';
import { Phase1Service } from '../phase1.ts';
import { startServer } from '../server.ts';
import type { GenerationJob } from '../shared/gateway.ts';
import type { TranscriptionJob } from '../shared/transcript.ts';
import { getKernelTool } from '../shared/opendesign-kernel-tools.ts';
import { normalizeToolInput, phase1Tools } from '../shared/phase1-tools.ts';
import { publicToolName } from '../shared/public-names.mjs';
import { parseDryRunFlag } from '../shared/tool-input-error.ts';
import { paidMediaAction } from '../gateway/paid-media-action.ts';
import { runtimeEnv } from '../shared/runtime-env.ts';
import { fixture } from './fixtures.ts';

/** The live process environment, through the runtime environment module. */
const processEnv = runtimeEnv.source;

type ToolCall = { name: string; args: Record<string, unknown> };

function automationCall(kernel: boolean, kind: string, input: Record<string, unknown>): ToolCall {
  if (!kernel) return { name: 'openmotion_assets_use', args: { action: kind, [kind]: input } };
  const { command, requestId, ...params } = input;
  if (kind === 'transcript') {
    const { projectId, ...rest } = params;
    return { name: 'opendesign_studio_action', args: { studio: 'motion', action: 'captions', projectId, requestId, params: { command, ...rest } } };
  }
  return { name: 'opendesign_automation', args: { kind, command, ...(requestId ? { requestId } : {}), params } };
}

for (const kernel of [false, true]) {
  for (const mode of ['forbid', 'decline', 'auto', 'approve', 'fail-fast', 'turn-forbid'] as const) {
    test(`Paid automation submissions: ${kernel ? 'Kernel v2' : 'Phase 1'}, ${mode}`, async t => fixture(async store => {
      const priorAutomation = processEnv.OPENDESIGN_ENABLE_AUTOMATION;
      processEnv.OPENDESIGN_ENABLE_AUTOMATION = '1';
      const origin = () => 'http://127.0.0.1:4173';
      const phase1 = new Phase1Service(store, pluginRoot, {
        origin, nativeUrl: () => undefined, openProject: async () => {}, mutation: async task => task(), cancel: async () => {},
      });
      const gateway = gatewayFor(store);
      const transcripts = transcriptsFor(store);
      const batches = contentBatchesFor(store);
      const triggers = triggersFor(store);
      let submissions = 0;
      // Observe the real domain dispatch at the provider submission boundary;
      // no credentials, network requests or generation workers are involved.
      const mediaSubmit = t.mock.method(gateway, 'submit', async () => {
        submissions++;
        return { id: randomUUID(), state: 'queued', phase: 'Queued', modality: 'image', model: { id: 'fixture:image' } } as GenerationJob;
      });
      const transcriptSubmit = t.mock.method(transcripts, 'submit', async () => {
        submissions++;
        return { id: randomUUID(), state: 'queued', phase: 'Queued' } as TranscriptionJob;
      });
      const argumentsForMedia = { action: 'generate', model: 'fixture:image', modality: 'image', prompt: 'Fixture illustration', requestId: 'fixture-generation' };
      const batchInput = {
        title: 'Fixture batch',
        mode: 'mcp-pipeline' as const,
        pipeline: [{ id: 'image', tool: 'openmotion_assets_use', arguments: argumentsForMedia }],
        items: [{ id: 'a', label: 'A' }],
      };
      const target = { kind: 'mcp-tool' as const, tool: 'openmotion_assets_use', arguments: argumentsForMedia };
      const { run } = await phase1.call('openmotion_assets_use', {
        action: 'scenario', scenario: { command: 'create', scenarioId: 'black-friday', title: 'Fixture scenario', requestId: 'fixture-scenario' },
      });
      const { batch } = await batches.create(batchInput);
      const failed = await batches.create({
        ...batchInput, autoStart: true, wait: true,
      }, {
        callMcpTool: async () => { throw new Error('Fixture failure'); },
        runAgentOptimization: async () => { throw new Error('Unexpected agent launch'); },
      });
      assert.equal(failed.batch.state, 'failed');
      const manual = await triggers.create({ kind: 'manual', name: 'Fixture manual', target });
      const disabled = await triggers.create({ kind: 'schedule', name: 'Fixture disabled', target, enabled: false, intervalSeconds: 60 });
      const cases = [
        { kind: 'scenario', input: { command: 'generate', runId: run.id, expectedRevision: run.revision, requestId: 'fixture-scenario-generate', stepId: 'product-images', modality: 'image', model: 'fixture:image', prompt: 'Fixture photo' } },
        { kind: 'transcript', input: { command: 'submit', projectId: store.projectId, sourcePath: 'fixture.wav', requestId: 'fixture-transcript' } },
        { kind: 'batch', input: { command: 'create', ...batchInput, autoStart: true, wait: true } },
        { kind: 'batch', input: { command: 'start', batchId: batch.id, wait: true } },
        { kind: 'batch', input: { command: 'retry_failed', batchId: failed.batch.id, wait: true } },
        { kind: 'trigger', input: { command: 'fire', triggerId: manual.trigger.id, wait: true } },
        { kind: 'trigger', input: { command: 'create', kind: 'schedule', name: 'Fixture enabled', target, intervalSeconds: 60 } },
        { kind: 'trigger', input: { command: 'update', triggerId: disabled.trigger.id, enabled: true } },
      ];
      const approved = mode === 'auto' || mode === 'approve';
      const interactive = mode === 'decline' || mode === 'approve';
      let completedCalls = 0;
      let chatId = '';
      const manager = new SuperAgentConversations(store, {
        resolveAgent: async () => '/usr/local/bin/claude',
        runClaude: async ({ mcpConfigPath, onEvent }) => {
          const config = JSON.parse(await readFile(mcpConfigPath, 'utf8'));
          const relay = config.mcpServers.openmotion;
          let id = 0;
          const callTool = ({ name, args }: ToolCall) => fetch(relay.url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...relay.headers },
            signal: AbortSignal.timeout(10_000),
            body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } }),
          }).then(response => response.json()) as Promise<any>;

          for (const { kind, input } of cases) {
            const before = submissions;
            // In the interactive case the dispatch must remain blocked until the
            // approval has been answered, including before a durable schedule is enabled.
            const pending = callTool(automationCall(kernel, kind, input));
            if (interactive) {
              const deadline = Date.now() + 5_000;
              let approval = (await manager.get(chatId)).approvals[0];
              while (!approval && Date.now() < deadline) {
                await delay(10);
                approval = (await manager.get(chatId)).approvals[0];
              }
              assert.ok(approval, kind + '.' + input.command);
              assert.equal(approval.kind, 'generation');
              assert.equal(submissions, before);
              await manager.answer(chatId, approval.id, approved);
            }
            const response = await pending;
            assert.equal(Boolean(response.result?.isError), !approved, JSON.stringify(response));
            if (kind === 'trigger' && input.command !== 'fire') {
              const scheduled = (await triggers.list()).triggers.find(trigger => trigger.name === (input.command === 'create' ? 'Fixture enabled' : 'Fixture disabled'));
              assert.equal(scheduled?.enabled ?? false, approved);
              // Scheduled executions are measured separately; consent for a
              // registration does not persist as approval of future paid work.
              if (scheduled?.enabled) {
                await triggers.tick(createAutomationHost({ store, origin, phase1: () => phase1, runtimeRoot: pluginRoot }), scheduled.nextRunAt);
                await triggers.update(scheduled.id, { enabled: false });
              }
              assert.equal(submissions - before, mode === 'auto' ? 1 : 0, kind + '.' + input.command);
            } else {
              assert.equal(submissions - before, approved ? 1 : 0, kind + '.' + input.command);
            }
            assert.equal((await manager.get(chatId)).approvals.length, 0);
            completedCalls++;
          }
          // Read-only commands must remain usable even when generation is forbidden.
          for (const kind of ['scenario', 'batch', 'trigger']) {
            const response = await callTool(automationCall(kernel, kind, { command: 'list' }));
            assert.equal(Boolean(response.result?.isError), false, JSON.stringify(response));
          }
          const beforeDrafts = submissions;
          for (const [kind, input] of [
            ['batch', { command: 'create', ...batchInput, autoStart: false }],
            ['trigger', { command: 'create', kind: 'schedule', name: 'Fixture draft', target, enabled: false }],
            ['trigger', { command: 'update', triggerId: manual.trigger.id, enabled: false }],
            ['trigger', { command: 'update', triggerId: manual.trigger.id, name: 'Fixture renamed' }],
          ] as const) {
            const response = await callTool(automationCall(kernel, kind, input));
            assert.equal(Boolean(response.result?.isError), false, JSON.stringify(response));
          }
          assert.equal(submissions, beforeDrafts);
          await onEvent({ type: 'assistant', message: { content: [{ type: 'text', text: 'Finished fixture.' }] } });
        },
      });
      try {
        await manager.updatePreferences(mode === 'forbid' ? { paidGenerationPolicy: 'forbid' }
          : mode === 'auto' || mode === 'turn-forbid' ? { paidGenerationPolicy: 'auto' }
            : { autoMultimodalGeneration: false });
        const chat = await manager.create({ engine: 'claude', permissionMode: 'auto' });
        chatId = chat.id;
        await manager.start(chat.id, {
          text: 'Run fixture automation',
          requestId: 'fixture-turn',
          ...(mode === 'fail-fast' ? { failFastOnApproval: true } : {}),
          ...(mode === 'turn-forbid' ? { paidGenerationPolicy: 'forbid' as const } : {}),
        }, { origin: origin(), phase1: () => phase1 });
        const final = await manager.waitForChat(chat.id, AbortSignal.timeout(30_000));
        assert.equal(final.state, 'idle', final.error);
        assert.equal(completedCalls, cases.length);
        assert.equal(mediaSubmit.mock.callCount(), mode === 'auto' ? 7 : mode === 'approve' ? 5 : 0);
        assert.equal(transcriptSubmit.mock.callCount(), approved ? 1 : 0);
      } finally {
        if (priorAutomation === undefined) delete processEnv.OPENDESIGN_ENABLE_AUTOMATION;
        else processEnv.OPENDESIGN_ENABLE_AUTOMATION = priorAutomation;
        await manager.close();
        await batches.close();
        await triggers.close();
        await gateway.close();
        await transcripts.close();
      }
    }));
  }
}

test('Headless child conversations use the launch authorization and live workspace policy without waiting', () => fixture(async store => {
  const manager = superAgentConversations(store);
  const origin = () => 'http://127.0.0.1:4173';
  let submissions = 0;
  const phase1 = {
    call: async () => { submissions++; return {}; },
  } as unknown as Phase1Service;
  let response: any;
  manager.options.resolveAgent = async () => '/usr/local/bin/claude';
  manager.options.runClaude = async ({ mcpConfigPath, onEvent }) => {
    const config = JSON.parse(await readFile(mcpConfigPath, 'utf8'));
    const relay = config.mcpServers.openmotion;
    response = await (await fetch(relay.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...relay.headers },
      signal: AbortSignal.timeout(5_000),
      body: JSON.stringify({
        jsonrpc: '2.0', id: 1, method: 'tools/call',
        params: { name: 'openmotion_assets_use', arguments: { action: 'generate', model: 'fixture:image', modality: 'image', prompt: 'Fixture illustration' } },
      }),
    })).json();
    await onEvent({ type: 'assistant', message: { content: [{ type: 'text', text: 'Finished fixture.' }] } });
  };
  try {
    for (const [policy, paidRunApproved, allowed] of [
      ['forbid', true, false],
      ['forbid', false, false],
      ['ask', false, false],
      ['ask', true, true],
      ['auto', false, true],
    ] as const) {
      await manager.updatePreferences({ paidGenerationPolicy: policy });
      const before = submissions;
      response = undefined;
      const host = createAutomationHost({ store, origin, phase1: () => phase1, paidRunApproved });
      const child = await host.runSuperAgentTurn({ kind: 'super-agent', engine: 'claude', prompt: 'Generate fixture art' }, {});
      const chat = await manager.get(child.chatId);
      assert.equal(chat.state, 'idle', chat.error);
      assert.equal(chat.approvals.length, 0);
      assert.equal(Boolean(response?.result?.isError), !allowed);
      assert.equal(submissions - before, allowed ? 1 : 0);
    }
  } finally {
    await manager.close();
  }
}));

test('Webhook runs never generate; manual launches authorize only their current execution', async t => fixture(async store => {
  const running = await startServer(store, 0, { editor: false });
  const origin = `http://127.0.0.1:${(running.server.address() as { port: number }).port}`;
  const manager = superAgentConversations(store);
  const gateway = gatewayFor(store);
  const submit = t.mock.method(gateway, 'submit', async () => ({
    id: randomUUID(), state: 'queued', phase: 'Queued', modality: 'image', model: { id: 'fixture:image' },
  } as GenerationJob));
  try {
    const { trigger, webhookSecret } = await triggersFor(store).create({
      name: 'Fixture webhook',
      kind: 'webhook',
      target: {
        kind: 'mcp-tool', tool: 'openmotion_assets_use',
        arguments: { action: 'generate', model: 'fixture:image', modality: 'image', prompt: 'Fixture illustration', requestId: 'fixture-webhook' },
      },
    });
    assert.ok(webhookSecret);
    const list = await fetch(`${origin}/motion-api/triggers`, { headers: { 'Sec-Fetch-Site': 'same-origin' } });
    const manualToken = list.headers.get('X-OpenMotion-Manual-Token');
    assert.ok(manualToken);
    for (const [policy, manual, allowed] of [
      ['forbid', false, false],
      ['forbid', true, false],
      ['ask', false, false],
      ['ask', true, true],
      ['auto', false, false],
      ['auto', true, true],
    ] as const) {
      await manager.updatePreferences({ paidGenerationPolicy: policy });
      const before = submit.mock.callCount();
      const response = await fetch(`${origin}/motion-api/triggers/${trigger.id}/${manual ? 'manual' : 'fire'}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: origin,
          ...(manual ? { 'X-OpenMotion-Manual-Token': manualToken } : { Authorization: `Bearer ${webhookSecret}` }),
        },
        body: JSON.stringify({ wait: true }),
      });
      assert.equal(response.status, 200);
      const { run } = await response.json() as any;
      assert.equal(run.state, allowed ? 'completed' : 'failed', `${policy}/${manual ? 'manual' : 'webhook'}: ${run.error}`);
      assert.equal(submit.mock.callCount() - before, allowed ? 1 : 0);
    }
  } finally {
    await running.close();
  }
}));

test('Scheduled runs need the auto workspace policy because nobody approved them', async t => fixture(async store => {
  const manager = superAgentConversations(store);
  const gateway = gatewayFor(store);
  const submit = t.mock.method(gateway, 'submit', async () => ({
    id: randomUUID(), state: 'queued', phase: 'Queued', modality: 'image', model: { id: 'fixture:image' },
  } as GenerationJob));
  const phase1 = new Phase1Service(store, pluginRoot, {
    origin: () => 'http://127.0.0.1:4173', nativeUrl: () => undefined, openProject: async () => {}, mutation: async task => task(), cancel: async () => {},
  });
  const triggers = triggersFor(store);
  const host = createAutomationHost({ store, origin: () => 'http://127.0.0.1:4173', phase1: () => phase1 });
  {
    const { trigger } = await triggers.create({
      name: 'Fixture schedule',
      kind: 'manual',
      target: {
        kind: 'mcp-tool', tool: 'openmotion_assets_use',
        arguments: { action: 'generate', model: 'fixture:image', modality: 'image', prompt: 'Fixture illustration', requestId: 'fixture-schedule' },
      },
    });
    const reasons = { forbid: 'paid_generation_forbidden', ask: 'paid_generation_needs_approval', auto: undefined } as const;
    for (const [policy, allowed] of [['forbid', false], ['ask', false], ['auto', true]] as const) {
      await manager.updatePreferences({ paidGenerationPolicy: policy });
      const before = submit.mock.callCount();
      const { run } = await triggers.fire(trigger.id, {}, host, 'schedule', { wait: true });
      assert.equal(run.state, allowed ? 'completed' : 'failed', `${policy}: ${run.error}`);
      assert.equal(submit.mock.callCount() - before, allowed ? 1 : 0);
      // The recorded reason lets Studio explain the refusal; a later success clears it.
      assert.equal(run.errorCode, reasons[policy], policy);
      const { runs } = await triggers.runs(trigger.id, 1);
      assert.equal(runs[0]?.errorCode, reasons[policy], policy);
      assert.equal((await triggers.get(trigger.id)).lastRunErrorCode, reasons[policy], policy);
    }
  }
}));

test('Webhook runs refuse paid sub-actions and pipelines even under the auto policy', async t => fixture(async store => {
  const priorAutomation = processEnv.OPENDESIGN_ENABLE_AUTOMATION;
  processEnv.OPENDESIGN_ENABLE_AUTOMATION = '1';
  const origin = () => 'http://127.0.0.1:4173';
  const phase1 = new Phase1Service(store, pluginRoot, {
    origin, nativeUrl: () => undefined, openProject: async () => {}, mutation: async task => task(), cancel: async () => {},
  });
  const manager = superAgentConversations(store);
  let submissions = 0;
  t.mock.method(gatewayFor(store), 'submit', async () => {
    submissions++;
    return { id: randomUUID(), state: 'queued', phase: 'Queued', modality: 'image', model: { id: 'fixture:image' } } as GenerationJob;
  });
  t.mock.method(transcriptsFor(store), 'submit', async () => {
    submissions++;
    return { id: randomUUID(), state: 'queued', phase: 'Queued' } as TranscriptionJob;
  });
  try {
    await manager.updatePreferences({ paidGenerationPolicy: 'auto' });
    const { run } = await phase1.call('openmotion_assets_use', {
      action: 'scenario', scenario: { command: 'create', scenarioId: 'black-friday', title: 'Fixture scenario', requestId: 'fixture-webhook-scenario' },
    });
    const scenario = { action: 'scenario', scenario: { command: 'generate', runId: run.id, expectedRevision: run.revision, requestId: 'fixture-webhook-generate', stepId: 'product-images', modality: 'image', model: 'fixture:image', prompt: 'Fixture photo' } };
    const transcript = { action: 'transcript', transcript: { command: 'submit', projectId: store.projectId, sourcePath: 'fixture.wav', requestId: 'fixture-webhook-transcript' } };
    const triggers = triggersFor(store);
    const host = createAutomationHost({ store, origin, phase1: () => phase1, runtimeRoot: pluginRoot });
    const targets = [
      { kind: 'mcp-tool' as const, tool: 'openmotion_assets_use', arguments: scenario },
      { kind: 'mcp-tool' as const, tool: 'openmotion_assets_use', arguments: transcript },
      {
        kind: 'content-batch' as const,
        batchInput: { title: 'Fixture webhook batch', mode: 'mcp-pipeline' as const, items: [{ id: 'a', label: 'A' }], pipeline: [{ id: 'scenario', tool: 'openmotion_assets_use', arguments: scenario }] },
      },
    ];
    for (const target of targets) {
      const { trigger } = await triggers.create({ name: 'Fixture webhook', kind: 'webhook', target });
      const { run: fired } = await triggers.fire(trigger.id, {}, host, 'webhook', { wait: true });
      const label = target.kind === 'mcp-tool' ? `${target.tool}` : 'content-batch';
      if (target.kind === 'content-batch') {
        assert.equal((fired.output as { state?: string })?.state, 'failed', label);
      } else {
        assert.equal(fired.state, 'failed', label);
        assert.equal(fired.errorCode, 'webhook_paid_generation', label);
        const summary = await triggers.get(trigger.id);
        assert.equal(summary.lastRunState, 'failed', label);
        assert.equal(summary.lastRunErrorCode, 'webhook_paid_generation', label);
      }
      assert.equal(submissions, 0, label);
    }
  } finally {
    if (priorAutomation === undefined) delete processEnv.OPENDESIGN_ENABLE_AUTOMATION;
    else processEnv.OPENDESIGN_ENABLE_AUTOMATION = priorAutomation;
  }
}));

function recordOf(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function automationActionAt1200(kind: unknown, input: Record<string, unknown>): string | undefined {
  const command = typeof input.command === 'string' ? input.command.trim() : undefined;
  if (kind === 'scenario' && command === 'generate') return 'scenario';
  if (kind === 'transcript' && command === 'submit') return 'transcript';
  if (kind === 'batch' && (command === 'start' || command === 'retry_failed'
    || (command === 'create' && Boolean(input.autoStart)))) return 'batch';
  if (kind === 'trigger' && (command === 'fire'
    || (command === 'create' && input.enabled !== false)
    || (command === 'update' && input.enabled !== false
      && (input.enabled !== undefined || input.target !== undefined || input.intervalSeconds !== undefined)))) return 'trigger';
}

/** The classifier as merged in #1200, which compared the public tool names directly. */
function paidMediaActionAt1200(tool: string, rawArgs: Record<string, unknown>): string | undefined {
  const name = publicToolName(tool);
  const definition = getKernelTool(name) ?? phase1Tools.find(entry => entry.name === name);
  const args = normalizeToolInput(definition?.inputSchema, rawArgs);
  if (name === 'opendesign_capability_run'
    || (name === 'openmotion_capability_run' && (args.action === undefined || args.action === 'run'))) {
    return parseDryRunFlag(args.dryRun) ? undefined : 'capability';
  }
  if (name === 'openmotion_media_use' && args.action === 'generate') return 'generation';
  if (name === 'openmotion_assets_use' || name === 'openmotion_assets') {
    if (args.action === 'generate') return 'generation';
    if (typeof args.action === 'string') return automationActionAt1200(args.action, recordOf(args[args.action]));
  }
  if (name === 'opendesign_automation') {
    return automationActionAt1200(args.kind, { ...recordOf(args.params), command: args.command });
  }
  if (name === 'opendesign_studio_action' && args.studio === 'motion' && args.action === 'captions') {
    return automationActionAt1200('transcript', recordOf(args.params));
  }
}

/** The result or the thrown error, so invalid input is compared too. */
function outcome(run: () => unknown): unknown {
  try {
    return { value: run() };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

test('paid media classification is unchanged after moving product tool names to the public-name registry', () => {
  const tools = [
    'openmotion_capability_run', 'motion_capability_run', 'opendesign_capability_run',
    'openmotion_media_use', 'motion_media_use',
    'openmotion_assets_use', 'motion_assets_use', 'openmotion_assets', 'motion_assets',
    'openmotion_get_session', 'design_get_session', 'openmotion_render', 'motion_render',
    'opendesign_automation', 'opendesign_studio_action', 'opendesign_project_write',
    'openmotion_', 'motion_', 'openmotion', 'capability_run', 'media_use', 'assets', '',
  ];
  const argsList: Record<string, unknown>[] = [
    {},
    { action: 'run' }, { action: 'run', dryRun: true }, { action: 'run', dryRun: 'false' }, { action: 'list' },
    { action: 'generate' }, { action: 'generate', model: 'fixture:image', modality: 'image', prompt: 'x' },
    { action: 'scenario', scenario: { command: 'generate' } },
    { action: 'transcript', transcript: { command: 'submit' } },
    { action: 'batch', batch: { command: 'create', autoStart: true } },
    { action: 'batch', batch: { command: 'create' } },
    { action: 'trigger', trigger: { command: 'update', enabled: false } },
    { action: 'trigger', trigger: { command: 'update', target: 'x' } },
    { kind: 'trigger', command: 'fire', params: {} },
    { kind: 'batch', command: 'retry_failed' },
    { studio: 'motion', action: 'captions', params: { command: 'submit' } },
    { studio: 'design', action: 'captions', params: { command: 'submit' } },
  ];
  let compared = 0;
  for (const tool of tools) {
    for (const args of argsList) {
      assert.deepEqual(
        outcome(() => paidMediaAction(tool, args)),
        outcome(() => paidMediaActionAt1200(tool, args)),
        `${tool} ${JSON.stringify(args)}`,
      );
      compared += 1;
    }
  }
  assert.equal(compared, tools.length * argsList.length);
  // The product-named tools still classify as before.
  assert.equal(paidMediaAction('openmotion_capability_run', {}), 'capability');
  assert.equal(paidMediaAction('openmotion_media_use', { action: 'generate' }), 'generation');
  assert.equal(paidMediaAction('openmotion_assets', { action: 'generate' }), 'generation');
  assert.equal(paidMediaAction('motion_assets_use', { action: 'batch', batch: { command: 'start' } }), 'batch');
});
