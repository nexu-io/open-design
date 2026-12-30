import test from 'node:test';
import assert from 'node:assert/strict';
import type { SettledEvent } from '@powerformer-internal/pilot-sdk';
import { PILOT_MESSAGES, pilotInputRequestId } from '../gateway/cloud/pilot/run.ts';
import {
  clearCloudTrackingActorCacheForTests,
  installCloudTrackingBridgeHooks,
  rememberCloudTrackingActorForDir,
} from '../gateway/cloud-tracking-context.ts';
import { SuperAgentConversations } from '../gateway/super-agent.ts';
import {
  classifySuperAgentV2TurnFailure,
  pilotFailureWithCode,
  resolveSuperAgentFailedStage,
  resolveSuperAgentTurnFailureTelemetry,
} from '../gateway/super-agent-failure-attribution.ts';
import type { PilotAccess } from '../gateway/cloud/pilot/authorization.ts';
import type { CloudBridgeTurnFinishedEvent } from '../shared/cloud-tracking-bridge.ts';
import { runtimeEnv } from '../shared/runtime-env.ts';
import type { AmrPilotGrant } from '../src/auth/amr-pilot-auth.ts';
import { renderPrometheusMetrics, resetMetricsForTests } from '../src/observability/metrics.ts';
import { superAgentError, superAgentErrorAttribution } from '../tracking/tool-fields.ts';
import { fixture } from './fixtures.ts';

type InputRecord = {
  state: 'processing' | 'failed';
  reason: string | null;
  finalCursor: string | null;
  error?: { code: string; message: string; retryable: boolean };
};

function createAttributionPilotStub() {
  const inputs = new Map<string, InputRecord>();
  const streamEvents: SettledEvent[] = [];
  const waiters = new Set<() => void>();
  const wakeAll = () => {
    for (const wake of waiters) wake();
  };
  const awaitChange = (signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
    const wake = () => {
      waiters.delete(wake);
      resolve();
    };
    waiters.add(wake);
    signal?.addEventListener('abort', () => {
      waiters.delete(wake);
      reject(Object.assign(new Error('aborted'), { code: 'aborted' }));
    }, { once: true });
  });

  const client = {
    listModels: async () => ({ models: [{ provider: 'vela', id: 'model-a', label: 'Model A', default: true }] }),
    getSession: async (sessionId: string) => ({ sessionId, mounts: [] }),
    createSession: (_config: unknown, requestId = 'session') => ({
      requestId,
      execute: async () => ({ sessionId: 's-attr-1' }),
    }),
    sendInput: (_sessionId: string, _text: string, requestId = 'input') => ({
      requestId,
      execute: async () => {
        if (!inputs.has(requestId)) inputs.set(requestId, { state: 'processing', reason: null, finalCursor: null });
        return { commandId: `cmd-${requestId}` };
      },
    }),
    cancel: (_sessionId: string, requestId = 'cancel-1') => ({
      requestId,
      execute: async () => ({ commandId: `cmd-${requestId}` }),
    }),
    getInput: async (_sessionId: string, requestId: string) => {
      const held = inputs.get(requestId);
      if (!held) throw Object.assign(new Error('not_found'), { code: 'not_found' });
      return { requestId, ...held };
    },
    waitForInput: async (_sessionId: string, requestId: string, signal?: AbortSignal) => {
      for (;;) {
        const held = inputs.get(requestId);
        if (!held) throw Object.assign(new Error('not_found'), { code: 'not_found' });
        if (held.state !== 'processing') return { requestId, ...held };
        await awaitChange(signal);
      }
    },
    async *events(_sessionId: string, { after, signal }: { after?: string | null; signal?: AbortSignal } = {}) {
      let idx = after ? streamEvents.findIndex(e => e.cursor === after) + 1 : 0;
      for (;;) {
        while (idx < streamEvents.length) yield { kind: 'settled' as const, event: streamEvents[idx++] };
        try {
          await awaitChange(signal);
        } catch {
          // fail-open: stream closes cleanly when the turn abort signal cancels polling.
          return;
        }
      }
    },
    readHistory: async (_sessionId: string, { after }: { after?: string | null } = {}) => {
      const start = after ? streamEvents.findIndex(e => e.cursor === after) + 1 : 0;
      return { items: streamEvents.slice(start), next: null };
    },
  };

  return {
    client,
    inputs,
    pushToolTurn(callId: string, filePath: string) {
      const usage = { input: 1, output: 1, total: 2, cost: 0 };
      const c1 = String(streamEvents.length + 1);
      const c2 = String(streamEvents.length + 2);
      streamEvents.push(
        {
          v: 1,
          cursor: c1,
          type: 'assistant',
          entryId: Number(c1),
          text: `Inspecting ${filePath}.`,
          calls: [{ id: callId, name: 'opendesign_read', arguments: { path: filePath } }],
          usage,
          outcome: 'tool-calls',
        } as SettledEvent,
        {
          v: 1,
          cursor: c2,
          type: 'tool',
          entryId: Number(c2),
          callId,
          name: 'opendesign_read',
          text: 'ok',
          outcome: 'ok',
        } as SettledEvent,
      );
      wakeAll();
    },
    failInput(requestId: string, reason: string, error?: InputRecord['error']) {
      inputs.set(requestId, { state: 'failed', reason, finalCursor: null, error });
      wakeAll();
    },
  };
}

async function waitUntil(check: () => boolean, label: string) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

async function withCloudAttributionService(
  t: test.TestContext,
  store: any,
  stub: ReturnType<typeof createAttributionPilotStub>,
  run: (ctx: {
    service: SuperAgentConversations;
    runtime: { origin: string; phase1: () => never; pilotAccess: PilotAccess };
    turns: CloudBridgeTurnFinishedEvent[];
  }) => Promise<void>,
) {
  const prevMode = runtimeEnv.raw('deploymentMode');
  runtimeEnv.set('deploymentMode', 'cloud');
  const turns: CloudBridgeTurnFinishedEvent[] = [];
  installCloudTrackingBridgeHooks({
    onWorkCreated() {},
    onWorkUsableReached() {},
    onTurnStarted: async () => ({ isWorkUsableBeforeTurn: false }),
    onTurnFinished: (_actor, event) => { turns.push(event); },
    onFeedbackSubmitted() {},
  });
  rememberCloudTrackingActorForDir(store.directory, {
    accountId: 'pilot-author',
    externalWorkspaceId: null,
    workspaceType: 'personal',
  });
  t.after(() => {
    installCloudTrackingBridgeHooks(null);
    clearCloudTrackingActorCacheForTests();
    runtimeEnv.set('deploymentMode', prevMode);
  });

  const grant: AmrPilotGrant = {
    id: 'grant-attr-1',
    sessionId: 'amr-session-1',
    bearerToken: 'amr-token-1',
    issuedAt: '2026-12-01T00:00:00.000Z',
    expiresAt: '2099-01-01T00:00:00.000Z',
  };
  const lease = { client: stub.client as any, grant, revoke: async () => {}, release: () => {} };
  const pilotAccess: PilotAccess = {
    sessionKey: 'session-1',
    open: async () => lease,
    adopt: async () => lease,
    discard: async () => {},
  };
  const service = new SuperAgentConversations(store, { pilotStopConfirmMs: 60 });
  const runtime = { origin: 'http://127.0.0.1:4173', phase1: () => { throw new Error('unused'); }, pilotAccess };
  try {
    await run({ service, runtime, turns });
  } finally {
    await service.close();
  }
}

test('resolveSuperAgentFailedStage and classifySuperAgentV2TurnFailure separate mid-turn model errors from pre-turn runtime_start', () => {
  const errWithCode = pilotFailureWithCode('Service unavailable', 'model_service_error');
  assert.equal((errWithCode as Error & { code?: string }).code, 'model_service_error');

  const midStage = resolveSuperAgentFailedStage({
    turnOutcome: 'failed',
    activeStage: 'session',
    errorCode: 'MODEL_ERROR',
    turnToolCallCount: 18,
    turnChangedFileCount: 2,
    capturedTurnMessages: [{ role: 'assistant' }, { role: 'tool' }],
  });
  assert.equal(midStage, 'turn');

  const midAttribution = superAgentErrorAttribution(new Error('502 model_service_error: service temporarily unavailable'));
  assert.deepEqual(
    classifySuperAgentV2TurnFailure({
      failedStage: midStage,
      errorAttribution: midAttribution,
      isTimeout: false,
      turnToolFailureCount: 0,
      pilotReason: 'model_error',
    }),
    { stage: 'model', code: 'model_error', category: 'upstream' },
  );

  const preStage = resolveSuperAgentFailedStage({
    turnOutcome: 'failed',
    activeStage: 'resolve',
    errorCode: 'RUNTIME_UNAVAILABLE',
    turnToolCallCount: 0,
    turnChangedFileCount: 0,
    capturedTurnMessages: [],
  });
  assert.equal(preStage, 'resolve');
  assert.deepEqual(
    classifySuperAgentV2TurnFailure({
      failedStage: preStage,
      errorAttribution: { error_code: 'RUNTIME_UNAVAILABLE', error_domain: 'unknown', error_detail: 'runtime_unavailable' },
      isTimeout: false,
      turnToolFailureCount: 0,
      pilotReason: 'pilot_unavailable',
    }),
    { stage: 'runtime_start', code: 'runtime_unavailable', category: 'infra' },
  );

  const telemetry = resolveSuperAgentTurnFailureTelemetry({
    turnOutcome: 'failed',
    activeStage: 'session',
    turnToolCallCount: 3,
    turnToolFailureCount: 0,
    turnChangedFileCount: 0,
    capturedTurnMessages: [{ role: 'tool' }],
    errorAttribution: midAttribution,
    isTimeout: false,
    pilotReason: 'model_error',
    chatId: 'chat-unit',
    turnId: 'turn-unit',
    engine: 'codex',
    runtimeId: 'cloud-pilot',
    modelId: 'vela/gpt-5.6-luna',
    error: '502 model_service_error',
  });
  assert.deepEqual(telemetry, {
    failedStage: 'turn',
    v2Outcome: 'failure',
    v2FailureStage: 'model',
    v2FailureCode: 'model_error',
    v2FailureCategory: 'upstream',
  });
});

const topUp = { code: 'quota_exceeded', canContinue: false, guidance: 'top_up' } as const;
const upgrade = { code: 'model_not_entitled', canContinue: false, guidance: 'upgrade' } as const;

for (const [reason, code, isCommitFailure, message, recovery] of [
  ['shelf_commit_failed', 'mount_fenced', true],
  ['shelf_commit_failed', 'uncommitted_changes_lost', true],
  ['mount_fenced', 'shelf_commit_failed', true],
  ['uncommitted_changes_lost', 'shelf_commit_failed', true],
  ['SHELF_COMMIT_FAILED', 'mount_fenced', false],
  [' shelf_commit_failed ', 'mount_fenced', false],
  ['mount_fenced', 'SHELF_COMMIT_FAILED', false],
  ['mount_fenced', ' shelf_commit_failed ', false],
  ['quota_exceeded', 'shelf_commit_failed', true, PILOT_MESSAGES.quotaExceeded, topUp],
  ['insufficient_balance', 'shelf_commit_failed', true, PILOT_MESSAGES.quotaExceeded, topUp],
  ['model_not_entitled', 'shelf_commit_failed', true, PILOT_MESSAGES.modelNotEntitled, upgrade],
] as const) {
  test(`Pilot "${reason}" / "${code}" preserves recovery and matches shelf failures exactly`, t => fixture(async store => {
    resetMetricsForTests();
    const stub = createAttributionPilotStub();
    await withCloudAttributionService(t, store, stub, async ({ service, runtime, turns }) => {
      const chat = await service.create({ engine: 'codex', model: 'vela/model-a' });
      const requestId = pilotInputRequestId(chat.id, 'commit-failure');
      await service.start(chat.id, { requestId: 'commit-failure', text: 'Update the project' }, runtime);
      await waitUntil(() => stub.inputs.has(requestId), 'Pilot holds input');
      stub.pushToolTurn('call-1', 'index.html');
      await waitUntil(
        () => Boolean(service.active.get(chat.id)?.chat.messages.some(m => m.role === 'tool' && m.toolEvent?.status === 'completed')),
        'tool completed before commit',
      );
      stub.failInput(requestId, reason, { code, message: 'private diagnostic', retryable: false });
      const result = await service.waitForChat(chat.id);
      assert.equal(result.error, message ?? (isCommitFailure ? PILOT_MESSAGES.saveUnconfirmed : PILOT_MESSAGES.turnFailed));
      assert.deepEqual(result.pilotFailure, recovery);
      const expected = isCommitFailure
        ? ['failure', 'delivery', 'shelf_commit_failed', 'infra']
        : ['failure', 'model', 'model_error', 'upstream'];
      assert.deepEqual(turns.map(turn => [turn.outcome, turn.failureStage, turn.failureCode, turn.failureCategory]), [expected]);
      const metrics = await renderPrometheusMetrics();
      const samples = [...metrics.matchAll(/^opengame_super_agent_turns_total\{studio="\w+",outcome="failed",reason="(\w+)"\} ([1-9]\d*)$/gm)];
      assert.deepEqual(samples.map(match => [match[1], match[2]]), [[isCommitFailure ? 'shelf_commit_failed' : 'turn_failed', '1']]);
    });
  }));
}

for (const [reason, expectedRawCode] of [
  ['model_error', 'MODEL_ERROR'],
  ['upstream_unavailable', 'NETWORK_ERROR'],
  ['stream_error', 'NETWORK_ERROR'],
  ['model_not_found', 'MODEL_ERROR'],
] as const) {
  test(`mid-turn Pilot ${reason} after tool execution attributes to model/upstream instead of runtime_start`, t => fixture(async store => {
    resetMetricsForTests();
    const stub = createAttributionPilotStub();
    const warnCalls: Array<Record<string, unknown>> = [];
    t.mock.method(console, 'warn', (...args: unknown[]) => {
      if (args[0] === '[super-agent] Turn failed' && args[1] && typeof args[1] === 'object') {
        warnCalls.push(args[1] as Record<string, unknown>);
      }
    });
    await withCloudAttributionService(t, store, stub, async ({ service, runtime, turns }) => {
      const chat = await service.create({ engine: 'codex', model: 'vela/model-a' });
      const requestId = pilotInputRequestId(chat.id, `mid-${reason}`);
      await service.start(chat.id, { requestId: `mid-${reason}`, text: 'Update index.html after inspecting it' }, runtime);
      await waitUntil(() => stub.inputs.has(requestId), 'Pilot holds mid-turn input');
      stub.pushToolTurn('call-1', 'index.html');
      await waitUntil(
        () => Boolean(service.active.get(chat.id)?.chat.messages.some(m => m.role === 'tool' && m.toolEvent?.status === 'completed')),
        'tool completion recorded during turn',
      );
      stub.failInput(requestId, reason);
      const chatAfter = await service.waitForChat(chat.id);
      assert.equal(chatAfter.state, 'failed');
      assert.equal(turns.length, 1);
      assert.deepEqual(
        [turns[0].outcome, turns[0].failureStage, turns[0].failureCode, turns[0].failureCategory, turns[0].toolCallCount],
        ['failure', 'model', 'model_error', 'upstream', 1],
      );
      assert.equal(warnCalls.length, 1);
      assert.deepEqual(
        {
          pilotReason: warnCalls[0].pilotReason,
          rawErrCode: warnCalls[0].rawErrCode,
          failedStage: warnCalls[0].failedStage,
          v2FailureStage: warnCalls[0].v2FailureStage,
          v2FailureCode: warnCalls[0].v2FailureCode,
          v2FailureCategory: warnCalls[0].v2FailureCategory,
          toolCallCount: warnCalls[0].toolCallCount,
        },
        {
          pilotReason: reason,
          rawErrCode: expectedRawCode,
          failedStage: 'turn',
          v2FailureStage: 'model',
          v2FailureCode: 'model_error',
          v2FailureCategory: 'upstream',
          toolCallCount: 1,
        },
      );
    });
  }));
}

test('pre-turn pilot_unavailable keeps runtime_start while mid-turn 502 model_service_error maps to model/upstream', t => fixture(async store => {
  resetMetricsForTests();
  const stub = createAttributionPilotStub();
  await withCloudAttributionService(t, store, stub, async ({ service, runtime, turns }) => {
    const preChat = await service.create({ engine: 'codex', model: 'vela/model-a' });
    stub.failInput(pilotInputRequestId(preChat.id, 'pre-unavail'), 'pilot_unavailable');
    await service.start(preChat.id, { requestId: 'pre-unavail', text: 'Create a game' }, runtime);
    const preAfter = await service.waitForChat(preChat.id);
    assert.equal(preAfter.state, 'failed');
    assert.deepEqual(
      [turns[0].outcome, turns[0].failureStage, turns[0].failureCode, turns[0].failureCategory],
      ['failure', 'runtime_start', 'runtime_unavailable', 'infra'],
    );

    const midChat = await service.create({ engine: 'codex', model: 'vela/model-a' });
    const reqMid = pilotInputRequestId(midChat.id, 'mid-502');
    await service.start(midChat.id, { requestId: 'mid-502', text: 'Refine gameplay' }, runtime);
    await waitUntil(() => stub.inputs.has(reqMid), 'Pilot holds mid-turn input');
    stub.pushToolTurn('call-2', 'main.js');
    await waitUntil(() => Boolean(service.active.get(midChat.id)?.chat.messages.some(m => m.role === 'tool')), 'tool recorded');
    await service.stop(midChat.id, new Error('502 model_service_error: service temporarily unavailable'), 'failed');
    assert.equal(turns.length, 2);
    assert.deepEqual(
      [turns[1].outcome, turns[1].failureStage, turns[1].failureCode, turns[1].failureCategory],
      ['failure', 'model', 'model_error', 'upstream'],
    );
  });
}));

test('wrapper preserves outer code over cause, skills_unavailable keeps runtime/infra, and model_account_unsupported maps to entitlement_required', () => {
  const wrappedModelErr = pilotFailureWithCode(new Error(PILOT_MESSAGES.turnFailed), 'model_error');
  assert.equal(superAgentError(wrappedModelErr), 'MODEL_ERROR');
  assert.equal(superAgentErrorAttribution(wrappedModelErr).error_code, 'MODEL_ERROR');

  const wrappedOverCause = pilotFailureWithCode(
    Object.assign(new Error('raw inner failure', { cause: Object.assign(new Error('cause'), { code: 'ECONNRESET', status: 502 }) })),
    'model_error',
  );
  // Outer `code` overrides inner cause code so Pilot classification is never masked by wrapped cause fields.
  const wrappedOuter = Object.assign(
    new Error(PILOT_MESSAGES.turnFailed, { cause: Object.assign(new Error('upstream'), { code: 'ECONNRESET', status: 502 }) }),
    { code: 'model_error' },
  );
  assert.equal(superAgentError(wrappedOverCause), 'MODEL_ERROR');
  assert.equal(superAgentError(wrappedOuter), 'MODEL_ERROR');

  const skillsErr = Object.assign(
    new Error(PILOT_MESSAGES.temporarilyUnavailable, { cause: Object.assign(new Error('503 Unavailable'), { status: 503 }) }),
    { code: 'skills_unavailable' },
  );
  const skillsAttribution = superAgentErrorAttribution(skillsErr);
  assert.equal(skillsAttribution.error_code, 'RUNTIME_UNAVAILABLE');
  assert.equal(skillsAttribution.error_detail, 'runtime_unavailable');
  assert.deepEqual(
    classifySuperAgentV2TurnFailure({
      failedStage: 'session',
      errorAttribution: skillsAttribution,
      isTimeout: false,
      turnToolFailureCount: 0,
      pilotFailure: { code: 'skills_unavailable', canContinue: true },
    }),
    { stage: 'runtime_start', code: 'runtime_unavailable', category: 'infra' },
  );

  const accountUnsupported = superAgentErrorAttribution(new Error('This model is not supported by the selected account'));
  assert.deepEqual(accountUnsupported, {
    error_code: 'MODEL_ERROR',
    error_domain: 'user_env',
    error_detail: 'model_account_unsupported',
  });
  assert.deepEqual(
    classifySuperAgentV2TurnFailure({
      failedStage: 'session',
      errorAttribution: accountUnsupported,
      isTimeout: false,
      turnToolFailureCount: 0,
    }),
    { stage: 'model', code: 'entitlement_required', category: 'user' },
  );
  assert.deepEqual(
    classifySuperAgentV2TurnFailure({
      failedStage: 'turn',
      errorAttribution: accountUnsupported,
      isTimeout: false,
      turnToolFailureCount: 1,
      pilotReason: 'model_error',
    }),
    { stage: 'model', code: 'entitlement_required', category: 'user' },
  );
});

test('mid-turn bridge offline and spawn ENOENT stay in runtime_start/infra while keeping failedStage turn in warning log', t => fixture(async store => {
  resetMetricsForTests();
  const stub = createAttributionPilotStub();
  const warnCalls: Array<Record<string, unknown>> = [];
  t.mock.method(console, 'warn', (...args: unknown[]) => {
    if (args[0] === '[super-agent] Turn failed' && args[1] && typeof args[1] === 'object') {
      warnCalls.push(args[1] as Record<string, unknown>);
    }
  });
  await withCloudAttributionService(t, store, stub, async ({ service, runtime, turns }) => {
    const bridgeChat = await service.create({ engine: 'codex', model: 'vela/model-a' });
    const reqBridge = pilotInputRequestId(bridgeChat.id, 'mid-bridge');
    await service.start(bridgeChat.id, { requestId: 'mid-bridge', text: 'Inspect files' }, runtime);
    await waitUntil(() => stub.inputs.has(reqBridge), 'Pilot holds mid-turn input');
    stub.pushToolTurn('call-b', 'index.html');
    await waitUntil(() => Boolean(service.active.get(bridgeChat.id)?.chat.messages.some(m => m.role === 'tool')), 'tool recorded');
    await service.stop(bridgeChat.id, new Error('Bridge machine is offline'), 'failed');

    const enoentChat = await service.create({ engine: 'codex', model: 'vela/model-a' });
    const reqEnoent = pilotInputRequestId(enoentChat.id, 'mid-enoent');
    await service.start(enoentChat.id, { requestId: 'mid-enoent', text: 'Inspect files' }, runtime);
    await waitUntil(() => stub.inputs.has(reqEnoent), 'Pilot holds mid-turn input');
    stub.pushToolTurn('call-e', 'game.js');
    await waitUntil(() => Boolean(service.active.get(enoentChat.id)?.chat.messages.some(m => m.role === 'tool')), 'tool recorded');
    await service.stop(enoentChat.id, Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }), 'failed');

    const skillsChat = await service.create({ engine: 'codex', model: 'vela/model-a' });
    await service.start(skillsChat.id, { requestId: 'pre-skills', text: 'Start' }, runtime);
    await waitUntil(() => stub.inputs.has(pilotInputRequestId(skillsChat.id, 'pre-skills')), 'Pilot holds skills turn');
    await service.stop(
      skillsChat.id,
      Object.assign(new Error(PILOT_MESSAGES.temporarilyUnavailable), { code: 'skills_unavailable' }),
      'failed',
    );

    assert.deepEqual(
      classifySuperAgentV2TurnFailure({
        failedStage: 'finalize',
        errorAttribution: { error_code: 'RUNTIME_UNAVAILABLE', error_domain: 'unknown', error_detail: 'runtime_unavailable' },
        isTimeout: false,
        turnToolFailureCount: 1,
      }),
      { stage: 'runtime_start', code: 'runtime_unavailable', category: 'infra' },
    );
    assert.deepEqual(
      classifySuperAgentV2TurnFailure({
        failedStage: 'finalize',
        errorAttribution: { error_code: 'SPAWN_FAILED', error_domain: 'user_env', error_detail: 'local_env_broken' },
        isTimeout: false,
        turnToolFailureCount: 1,
      }),
      { stage: 'runtime_start', code: 'sandbox_start_failed', category: 'infra' },
    );

    assert.equal(turns.length, 3);
    assert.deepEqual(
      [turns[0].outcome, turns[0].failureStage, turns[0].failureCode, turns[0].failureCategory],
      ['failure', 'runtime_start', 'runtime_unavailable', 'infra'],
    );
    assert.deepEqual(
      [turns[1].outcome, turns[1].failureStage, turns[1].failureCode, turns[1].failureCategory],
      ['failure', 'runtime_start', 'sandbox_start_failed', 'infra'],
    );
    assert.deepEqual(
      [turns[2].outcome, turns[2].failureStage, turns[2].failureCode, turns[2].failureCategory],
      ['failure', 'runtime_start', 'runtime_unavailable', 'infra'],
    );
    assert.equal(warnCalls.length, 3);
    assert.equal(warnCalls[0].failedStage, 'turn');
    assert.equal(warnCalls[0].rawErrCode, 'RUNTIME_UNAVAILABLE');
    assert.equal(warnCalls[1].failedStage, 'turn');
    assert.equal(warnCalls[1].rawErrCode, 'SPAWN_FAILED');
    assert.equal(warnCalls[2].rawErrCode, 'RUNTIME_UNAVAILABLE');
  });
}));
