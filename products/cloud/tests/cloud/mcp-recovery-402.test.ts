import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, it } from 'node:test';
import { CloudError } from '../../src/contracts/errors.ts';
import { balanceStopResult, isBalanceRefusal, isFailedBalanceJob } from '../../src/mcp/media-balance-result.ts';
import {
  MCP_RECOVERY_CLOCK_OFFSET_KEY,
  MCP_RECOVERY_OUTBOX_CHANNEL,
  MCP_RECOVERY_OUTBOX_KEY,
  MCP_RECOVERY_RETRY_ZSET_KEY,
  McpRecoveryReporter,
  mcpRecoveryRelayReporter,
  mcpRecoveryReporterFromConfig,
  type McpRecoveryEvent,
  type McpRecoveryRedis,
} from '../../src/services/mcp-recovery-reporter.ts';
import { renderPrometheusMetrics, resetMetricsForTests } from '../../src/observability/metrics.ts';
import {
  buildCloudBalanceLowGuidance,
  clearMediaBalanceCircuit,
  isInsufficientBalanceError,
  isMediaBalanceCircuitOpen,
  isWalletInsufficientBalanceCode,
  resetMediaBalanceCircuitForTests,
  tripMediaBalanceCircuit,
} from '../../src/services/media-balance-circuit.ts';
import {
  GatewayError,
  hasSpendableWalletBalance,
  isWalletBalanceDepleted,
} from '../../src/services/model-gateway.ts';
import { processMediaGenerateJob, type PlatformModelGateway } from '../../src/workers/media-generate.ts';
import { createLogger } from '../../src/infra/logger.ts';
import { createFakeDb, InMemoryStorage, JID_A, WID_A } from './worker-media-fixtures.ts';

/**
 * Minimal in-memory emulator of the atomic Lua transition in `McpRecoveryReporter`
 * so multi-pod single-winner election can be verified deterministically without a live Redis server.
 */
function createSharedRecoveryRedis(): McpRecoveryRedis {
  const store = new Map<string, string>();
  return {
    async get(key: string): Promise<string | null> {
      return store.get(key) ?? null;
    },
    async eval(_script: string, _numkeys: number, ...args: (string | number)[]): Promise<unknown> {
      const key = String(args[0]);
      const event = String(args[1]);
      const newId = String(args[2]);
      const at = Number(args[3]);
      const roundTtl = Number(args[4]);
      const jobCreatedAt = Number(args[6] ?? 0);
      const skewMs = Number(args[7] ?? 1000);
      const raw = store.get(key);
      const state = raw ? (JSON.parse(raw) as { id: string; blockedAtMs: number; clearedAtMs?: number; still402AtMs?: number }) : null;

      if (event === 'blocked') {
        if (state) {
          if (
            jobCreatedAt > 0
            && (jobCreatedAt + skewMs < state.blockedAtMs || (state.clearedAtMs !== undefined && jobCreatedAt + skewMs < state.clearedAtMs))
          ) {
            return ['noop', state.id, '0'];
          }
          if (state.clearedAtMs !== undefined && at <= state.clearedAtMs) {
            return ['noop', state.id, String(state.clearedAtMs)];
          }
          if (state.clearedAtMs === undefined && at - state.blockedAtMs <= roundTtl * 1000) {
            return ['noop', state.id, String(state.blockedAtMs)];
          }
        }
        store.set(key, JSON.stringify({ id: newId, blockedAtMs: at }));
        return ['emit', newId, String(at)];
      }
      if (!state) return ['noop', '', '0'];
      if (event === 'cleared') {
        if (state.clearedAtMs !== undefined || at + skewMs < state.blockedAtMs) {
          return ['noop', state.id, String(state.clearedAtMs ?? 0)];
        }
        const emittedAt = Math.max(at, state.blockedAtMs);
        state.clearedAtMs = emittedAt;
        store.set(key, JSON.stringify(state));
        return ['emit', state.id, String(emittedAt)];
      }
      if (event === 'still_402') {
        if (jobCreatedAt > 0 && jobCreatedAt + skewMs < state.blockedAtMs) {
          return ['noop', state.id, '0'];
        }
        if (state.still402AtMs !== undefined || at + skewMs < state.blockedAtMs) {
          return ['noop', state.id, String(state.still402AtMs ?? 0)];
        }
        if (state.clearedAtMs !== undefined && at > state.clearedAtMs) {
          return ['noop', state.id, '0'];
        }
        const emittedAt = Math.max(at, state.blockedAtMs);
        state.still402AtMs = emittedAt;
        store.set(key, JSON.stringify(state));
        return ['emit', state.id, String(emittedAt)];
      }
      return ['noop', '', '0'];
    },
  };
}

afterEach(() => {
  resetMediaBalanceCircuitForTests();
});

describe('OPEND-8250 MCP 402 guidance, balance circuit, and AMR recovery reporting', () => {
  it('builds a clickable attributed top-up URL and stops external MCP batches on both sync 402 and failed async jobs', () => {
    const guidance = buildCloudBalanceLowGuidance({
      modality: 'image',
      entrySurface: 'mcp_assets_use',
      host: 'cursor',
    });
    assert.equal(guidance.retryable, false);
    assert.equal(guidance.reason, 'insufficient_balance');
    assert.match(guidance.topupUrl, /^https:\/\/open-design\.ai\/cloud\/dashboard\?billing=recharge/);
    assert.equal(guidance.topupLink, guidance.topupUrl);
    assert.equal(guidance.topup.url, guidance.topupUrl);

    const syncError = new CloudError('FORBIDDEN', guidance.message, {
      status: 402,
      applied: false,
      retryable: false,
      details: {
        retryable: false,
        reason: guidance.reason,
        instruction: guidance.instruction,
        topupUrl: guidance.topupUrl,
        topupLink: guidance.topupLink,
        topup: guidance.topup,
      },
    });
    assert.equal(isBalanceRefusal(syncError), true);
    const syncStop = balanceStopResult(undefined, syncError);
    assert.equal(syncStop.isError, true);
    const syncErr = (syncStop.structuredContent as { error: Record<string, unknown> }).error;
    assert.equal(syncErr.status, 402);
    assert.equal(syncErr.stopBatch, true);
    assert.equal(syncErr.retryable, false);
    assert.equal((syncErr.details as Record<string, unknown>).topupUrl, guidance.topupUrl);

    const asyncJob = {
      id: randomUUID(),
      state: 'failed',
      modality: 'video',
      errorCode: 'insufficient_balance',
      outcomeUnknown: false,
      savePending: false,
      retryable: false,
    };
    assert.equal(isFailedBalanceJob(asyncJob), true);
    assert.equal(isFailedBalanceJob({ ...asyncJob, outcomeUnknown: true }), false);
    assert.equal(isFailedBalanceJob({ ...asyncJob, retryable: true }), false);
    assert.equal(isFailedBalanceJob({ ...asyncJob, savePending: true }), false);

    const asyncStop = balanceStopResult({ job: asyncJob });
    const asyncErr = (asyncStop.structuredContent as { error: Record<string, unknown> }).error;
    assert.equal(asyncErr.stopBatch, true);
    assert.match(String((asyncErr.details as Record<string, unknown>).topupUrl), /billing=recharge/);

    // Signup grant, quota, past-due, and plan entitlement codes are excluded from strict wallet recovery.
    assert.equal(isInsufficientBalanceError('INSUFFICIENT_BALANCE'), true);
    assert.equal(isInsufficientBalanceError('SIGNUP_GRANT_EXHAUSTED'), false);
    assert.equal(isInsufficientBalanceError('TIER_MODEL_NOT_ENTITLED'), false);
    assert.equal(isInsufficientBalanceError('PLAN_NOT_INCLUDED'), false);
    assert.equal(isWalletInsufficientBalanceCode('INSUFFICIENT_BALANCE'), true);
    assert.equal(isWalletInsufficientBalanceCode('QUOTA_EXCEEDED'), false);
    assert.equal(isWalletInsufficientBalanceCode('BILLING_PAST_DUE'), false);
    assert.equal(isWalletInsufficientBalanceCode('SIGNUP_GRANT_EXHAUSTED'), false);
    assert.equal(
      hasSpendableWalletBalance({ plan: 'plus', mediaEntitlement: 'included', hasBalance: true, hasWalletBalance: false }),
      false,
    );
    assert.equal(
      hasSpendableWalletBalance({ plan: 'free', mediaEntitlement: 'not-included', hasBalance: true, hasWalletBalance: true }),
      false,
    );
    assert.equal(
      isWalletBalanceDepleted({ plan: 'plus', mediaEntitlement: 'included', hasBalance: true, hasWalletBalance: false }),
      true,
    );
    assert.equal(
      isBalanceRefusal(new GatewayError('insufficient_balance', 'out of credits', { status: 402, retryable: false })),
      true,
    );
  });

  it('sends strict 4-field payloads with only x-opengame-service-token and elects a single cleared winner across pods', async () => {
    const sharedRedis = createSharedRecoveryRedis();
    const sent: Array<{ url: string; headers: Record<string, string>; body: McpRecoveryEvent }> = [];
    const fetcher: typeof fetch = async (input, init) => {
      const headers = new Headers(init?.headers);
      sent.push({
        url: String(input),
        headers: Object.fromEntries(headers.entries()),
        body: JSON.parse(String(init?.body)) as McpRecoveryEvent,
      });
      return new Response(null, { status: 204 });
    };

    let clockMs = 1_750_000_000_000;
    const podA = new McpRecoveryReporter({
      baseUrl: 'http://amr-api.internal:18080/',
      serviceToken: 'opengame-service-token-1234567890abcdef',
      redis: sharedRedis,
      fetcher,
      now: () => clockMs,
      retryDelaysMs: [0, 0, 0],
    });
    const podB = new McpRecoveryReporter({
      baseUrl: 'http://amr-api.internal:18080',
      serviceToken: 'opengame-service-token-1234567890abcdef',
      redis: sharedRedis,
      fetcher,
      now: () => clockMs,
      retryDelaysMs: [0, 0, 0],
    });

    // Initial block on Pod A; duplicate block on Pod B in the same round is suppressed.
    const firstBlocked = await podA.reportBlocked('ws_amr_a', clockMs);
    const dupBlocked = await podB.reportBlocked('ws_amr_a', clockMs + 500);
    assert.ok(firstBlocked);
    assert.equal(dupBlocked, null);
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.url, 'http://amr-api.internal:18080/api/internal/billing/mcp-recovery');
    assert.deepEqual(Object.keys(sent[0]!.body).sort(), ['observedAtMs', 'outcome', 'recoveryId', 'workspaceId']);
    assert.equal(sent[0]!.headers['x-opengame-service-token'], 'opengame-service-token-1234567890abcdef');
    assert.equal(sent[0]!.headers['x-opentv-pilot-service-token'], undefined);
    assert.equal(sent[0]!.headers.authorization, undefined);

    // Workspace B recharge never clears Workspace A.
    const wsBClear = await podB.reportClearedIfBlocked('ws_amr_b', clockMs + 1000);
    assert.equal(wsBClear, null);
    assert.equal(await podA.hasActiveBlockedRound('ws_amr_a'), true);

    // Confirmed erroneous still_402 reported once per round.
    clockMs += 2_000;
    const denied1 = await podB.reportStill402('ws_amr_a', clockMs);
    const denied2 = await podA.reportStill402('ws_amr_a', clockMs + 100);
    assert.ok(denied1);
    assert.equal(denied1.recoveryId, firstBlocked.recoveryId);
    assert.equal(denied2, null);

    // Racing non-charging probes across Pod A (t+5s) and Pod B (t+36s): strictly ONE cleared winner with first timestamp.
    clockMs += 3_000;
    const firstClearAt = clockMs;
    const [resA, resB] = await Promise.all([
      podA.reportCleared('ws_amr_a', firstClearAt),
      podB.reportCleared('ws_amr_a', firstClearAt + 31_000),
    ]);
    const winners = [resA, resB].filter((item): item is McpRecoveryEvent => item !== null);
    assert.equal(winners.length, 1);
    assert.equal(winners[0]!.recoveryId, firstBlocked.recoveryId);
    assert.equal(winners[0]!.observedAtMs, firstClearAt);
    assert.equal(winners[0]!.outcome, 'cleared');

    // Subsequent probe after clearance emits nothing.
    assert.equal(await podB.reportCleared('ws_amr_a', firstClearAt + 35_000), null);
    assert.equal(sent.length, 3);
    assert.deepEqual(
      sent.map((item) => item.body.outcome),
      ['blocked', 'still_402', 'cleared'],
    );
  });

  it('fails fast on 400/401, retries 503 up to 3 times preserving exact observedAtMs and recoveryId, and stops once stale', async () => {
    let clockMs = 1_750_000_000_000;
    const recoveryId = randomUUID();
    const attempts: McpRecoveryEvent[] = [];

    // 400 and 401 never retry.
    for (const status of [400, 401]) {
      let calls = 0;
      const reporter = new McpRecoveryReporter({
        baseUrl: 'http://amr-api.internal:18080',
        serviceToken: 'opengame-service-token-1234567890abcdef',
        fetcher: async () => {
          calls += 1;
          return new Response(null, { status });
        },
        now: () => clockMs,
        retryDelaysMs: [1, 1, 1],
      });
      const ok = await reporter.sendEvent({
        workspaceId: 'ws_amr_failfast',
        recoveryId,
        observedAtMs: clockMs,
        outcome: 'blocked',
      });
      assert.equal(ok, false);
      assert.equal(calls, 1);
    }

    // 503 retries and preserves identical observedAtMs & recoveryId across all attempts.
    let callCount = 0;
    const retryReporter = new McpRecoveryReporter({
      baseUrl: 'http://amr-api.internal:18080',
      serviceToken: 'opengame-service-token-1234567890abcdef',
      fetcher: async (_url, init) => {
        callCount += 1;
        attempts.push(JSON.parse(String(init?.body)) as McpRecoveryEvent);
        clockMs += 500;
        return new Response(null, { status: callCount < 3 ? 503 : 204 });
      },
      now: () => clockMs,
      retryDelaysMs: [0, 0, 0],
    });
    const initialObservedAt = clockMs;
    const delivered = await retryReporter.sendEvent({
      workspaceId: 'ws_amr_retry',
      recoveryId,
      observedAtMs: initialObservedAt,
      outcome: 'cleared',
    });
    assert.equal(delivered, true);
    assert.equal(attempts.length, 3);
    assert.deepEqual(
      attempts.map((a) => [a.recoveryId, a.observedAtMs, a.outcome]),
      [
        [recoveryId, initialObservedAt, 'cleared'],
        [recoveryId, initialObservedAt, 'cleared'],
        [recoveryId, initialObservedAt, 'cleared'],
      ],
    );

    // Late report from prior round A can still be delivered after round B without mutating recoveryId/observedAtMs.
    const outOfOrder: McpRecoveryEvent[] = [];
    const lateReporter = new McpRecoveryReporter({
      baseUrl: 'http://amr-api.internal:18080',
      serviceToken: 'opengame-service-token-1234567890abcdef',
      fetcher: async (_url, init) => {
        outOfOrder.push(JSON.parse(String(init?.body)) as McpRecoveryEvent);
        return new Response(null, { status: 204 });
      },
      now: () => clockMs,
    });
    const roundAId = randomUUID();
    const roundBId = randomUUID();
    assert.equal(
      await lateReporter.sendEvent({ workspaceId: 'ws_amr_order', recoveryId: roundBId, observedAtMs: clockMs - 5_000, outcome: 'blocked' }),
      true,
    );
    assert.equal(
      await lateReporter.sendEvent({ workspaceId: 'ws_amr_order', recoveryId: roundAId, observedAtMs: clockMs - 15_000, outcome: 'blocked' }),
      true,
    );
    assert.equal(outOfOrder[0]!.recoveryId, roundBId);
    assert.equal(outOfOrder[1]!.recoveryId, roundAId);
    assert.equal(outOfOrder[1]!.observedAtMs, clockMs - 15_000);
  });

  it('synchronizes the 60s workspace balance circuit and disables reporting cleanly when service token is absent', async () => {
    const now = 1_750_000_000_000;
    await tripMediaBalanceCircuit('ws-local-1', { now, ttlMs: 60_000 });
    assert.equal(await isMediaBalanceCircuitOpen('ws-local-1', { now: now + 30_000 }), true);
    assert.equal(await isMediaBalanceCircuitOpen('ws-local-1', { now: now + 61_000 }), false);
    await tripMediaBalanceCircuit('ws-local-1', { now, ttlMs: 60_000 });
    await clearMediaBalanceCircuit('ws-local-1');
    assert.equal(await isMediaBalanceCircuitOpen('ws-local-1', { now: now + 1_000 }), false);

    assert.equal(
      mcpRecoveryReporterFromConfig({
        AMR_API_INTERNAL_URL: undefined,
        OPENGAME_INTERNAL_API_TOKEN: 'opengame-service-token-1234567890abcdef',
      }),
      undefined,
    );
    assert.equal(
      mcpRecoveryReporterFromConfig({
        AMR_API_INTERNAL_URL: 'http://amr-api.internal:18080',
        OPENGAME_INTERNAL_API_TOKEN: undefined,
      }),
      undefined,
    );
    assert.ok(
      mcpRecoveryReporterFromConfig({
        AMR_API_INTERNAL_URL: 'http://amr-api.internal:18080',
        OPENGAME_INTERNAL_API_TOKEN: 'opengame-service-token-1234567890abcdef',
      }),
    );
  });

  it('tolerates minor cross-pod clock skew on cleared, ignores stale pre-recharge jobs, and drains detached reports', async () => {
    const sharedRedis = createSharedRecoveryRedis();
    const sent: McpRecoveryEvent[] = [];
    let clockMs = 1_750_000_200_000;
    const reporter = new McpRecoveryReporter({
      baseUrl: 'http://amr-api.internal:18080',
      serviceToken: 'opengame-service-token-1234567890abcdef',
      redis: sharedRedis,
      fetcher: async (_url, init) => {
        sent.push(JSON.parse(String(init?.body)) as McpRecoveryEvent);
        return new Response(null, { status: 204 });
      },
      now: () => clockMs,
      retryDelaysMs: [0],
    });

    const blocked = await reporter.reportBlocked('ws_skew', clockMs);
    assert.ok(blocked);
    // Stale job created before blockedAtMs cannot fire still_402.
    assert.equal(await reporter.reportStill402('ws_skew', clockMs + 500, { jobCreatedAtMs: clockMs - 5_000 }), null);
    // Cross-pod cleared timestamp 200ms behind blockedAtMs (within <=1s skew) still succeeds and clamps to blockedAtMs.
    const cleared = await reporter.reportCleared('ws_skew', clockMs - 200, { detachDelivery: true });
    assert.ok(cleared);
    assert.equal(cleared.observedAtMs, clockMs);
    await reporter.drain(1_000);
    // Stale job created before clearedAtMs (beyond <=1s NTP skew tolerance) cannot reopen a new blocked round.
    assert.equal(await reporter.reportBlocked('ws_skew', clockMs + 2_000, { jobCreatedAtMs: clockMs - 2_000 }), null);
    assert.deepEqual(sent.map((e) => e.outcome), ['blocked', 'cleared']);
  });

  it('reports blocked and verified still_402 from async media-generate workers while excluding signup-grant and post-debt refusals', async () => {
    const sharedRedis = createSharedRecoveryRedis();
    const reported: McpRecoveryEvent[] = [];
    let clockMs = Date.now();
    const mcpRecovery = new McpRecoveryReporter({
      baseUrl: 'http://amr-api.internal:18080',
      serviceToken: 'opengame-service-token-1234567890abcdef',
      redis: sharedRedis,
      fetcher: async (_url, init) => {
        reported.push(JSON.parse(String(init?.body)) as McpRecoveryEvent);
        return new Response(null, { status: 204 });
      },
      now: () => clockMs,
      retryDelaysMs: [0],
    });

    const runWorkerRejection = async (opts: {
      requireSignupGrant?: boolean;
      hasBalanceAfterCheck: boolean;
      externalWorkspaceId?: string;
      caller?: 'external_client' | 'user';
      errorCode?: string;
      createdAtMs?: number;
    }) => {
      const storage = new InMemoryStorage();
      const jobRow = {
        id: JID_A,
        workspaceId: WID_A,
        projectId: null,
        kind: 'media_generate',
        state: 'running',
        stage: 'queued',
        claimToken: 'claim',
        remoteId: null,
        requestId: randomUUID(),
        createdAt: new Date(opts.createdAtMs ?? clockMs),
        inputPayload: {
          ...(opts.requireSignupGrant ? { requireSignupGrant: true } : {}),
          caller: opts.caller ?? 'external_client',
          modality: 'image',
          mode: 'text-to-image',
          modelId: 'seedream-5.0',
          prompt: 'hello world',
          parameters: {},
          assetName: 'test',
          references: [],
          externalWorkspaceId: opts.externalWorkspaceId ?? 'ws_amr_worker_1',
          appUserId: 'usr_amr_1',
          attemptNo: 1,
        },
      };
      const db = createFakeDb({
        selectQueue: [[{ id: WID_A, externalWorkspaceId: opts.externalWorkspaceId ?? 'ws_amr_worker_1', workspaceType: 'personal' }]],
        onUpdate: () => [jobRow],
      });
      const gateway: PlatformModelGateway = {
        providerId: 'opendesign',
        listMediaModels: async () => [],
        getBillingSummary: async () => ({
          plan: 'plus',
          mediaEntitlement: 'included',
          hasBalance: opts.hasBalanceAfterCheck,
          hasWalletBalance: opts.hasBalanceAfterCheck,
          balanceUsd: opts.hasBalanceAfterCheck ? '10.00' : '0.00',
          walletBalanceUsd: opts.hasBalanceAfterCheck ? '10.00' : '0.00',
        }),
        uploadReference: async () => ({ remoteAssetId: 'ref-1' }),
        submitTask: async () => {
          throw new GatewayError(opts.errorCode ?? 'insufficient_balance', 'Insufficient balance', { status: 402, retryable: false });
        },
        pollTask: async () => ({ remoteTaskId: 'r-1', status: 'failed' }),
        downloadOutput: async () => new ReadableStream(),
      };

      await assert.rejects(
        () =>
          processMediaGenerateJob(
            {
              db,
              storage,
              eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
              logger: createLogger({ level: 'error' }),
              workerId: 'worker-test-1',
              gateway,
              mcpRecovery,
            },
            'generate_media',
            { jobId: JID_A, workspaceId: WID_A },
          ),
        /Insufficient balance/,
      );
    };

    // 1. Signup-grant-only, non-MCP (Studio web), and quota/past-due 402s never emit MCP recovery events.
    await runWorkerRejection({ requireSignupGrant: true, hasBalanceAfterCheck: false });
    await runWorkerRejection({ errorCode: 'QUOTA_EXCEEDED', hasBalanceAfterCheck: true });
    await runWorkerRejection({ errorCode: 'BILLING_PAST_DUE', hasBalanceAfterCheck: true });
    await runWorkerRejection({ caller: 'user', hasBalanceAfterCheck: false });
    assert.equal(reported.length, 0);
    await clearMediaBalanceCircuit(WID_A);
    assert.equal(await isMediaBalanceCircuitOpen(WID_A), false);

    // 2. First external MCP wallet 402 trips the circuit and emits `blocked`.
    await runWorkerRejection({ hasBalanceAfterCheck: false });
    assert.equal(reported.length, 1);
    assert.equal(reported[0]!.outcome, 'blocked');
    assert.equal(reported[0]!.workspaceId, 'ws_amr_worker_1');
    assert.equal(await isMediaBalanceCircuitOpen(WID_A), true);

    // 3. Stale pre-recharge job (created before blockedAtMs) cannot trigger `still_402` even after recharge.
    clockMs += 1_000;
    await runWorkerRejection({ hasBalanceAfterCheck: true, createdAtMs: clockMs - 10_000 });
    assert.equal(reported.length, 1);

    // 4. New job when balance is still <= 0 (e.g. post-debt insufficient balance) does NOT emit `still_402`.
    clockMs += 1_000;
    await runWorkerRejection({ hasBalanceAfterCheck: false, createdAtMs: clockMs });
    assert.equal(reported.length, 1);

    // 5. New post-block job when non-charging wallet balance check confirms positive balance emits `still_402` once.
    clockMs += 1_000;
    await runWorkerRejection({ hasBalanceAfterCheck: true, createdAtMs: clockMs });
    assert.equal(reported.length, 2);
    assert.equal(reported[1]!.outcome, 'still_402');
    assert.equal(reported[1]!.recoveryId, reported[0]!.recoveryId);

    // 6. Duplicate erroneous 402 in the same round is deduplicated.
    clockMs += 1_000;
    await runWorkerRejection({ hasBalanceAfterCheck: true, createdAtMs: clockMs });
    assert.equal(reported.length, 2);
  });

  it('applies clock-skew tolerance to stale-job checks and rejects pre-clear blocked events after clear', async () => {
    const sent: McpRecoveryEvent[] = [];
    let nowMs = 1_750_000_000_000;
    let idSeq = 0;
    const ids = [
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
    ];
    const reporter = new McpRecoveryReporter({
      baseUrl: 'http://amr-api.internal.svc.cluster.local:18080',
      serviceToken: 'svc-token',
      now: () => nowMs,
      randomId: () => ids[idSeq++] ?? 'cccccccc-cccc-4ccc-8ccc-ccccccccccc3',
      fetcher: async (_url, init) => {
        sent.push(JSON.parse(String(init?.body)) as McpRecoveryEvent);
        return new Response(null, { status: 204 });
      },
    });

    const blocked = await reporter.reportBlocked('ws_skew_1', nowMs);
    assert.equal(blocked?.recoveryId, ids[0]);

    // A job created 500ms before blockedAtMs (within 1s NTP skew tolerance) is NOT treated as stale.
    assert.equal(await reporter.isStaleJobForRound('ws_skew_1', nowMs - 500), false);
    // A job created 1,500ms before blockedAtMs (beyond 1s skew tolerance) IS stale and ignored.
    assert.equal(await reporter.isStaleJobForRound('ws_skew_1', nowMs - 1_500), true);
    assert.equal(await reporter.reportStill402('ws_skew_1', nowMs + 200, { jobCreatedAtMs: nowMs - 1_500 }), null);
    assert.equal(sent.length, 1);

    // Within-skew job can still report still_402 once.
    const still = await reporter.reportStill402('ws_skew_1', nowMs + 300, { jobCreatedAtMs: nowMs - 500 });
    assert.equal(still?.outcome, 'still_402');
    assert.equal(sent.length, 2);

    // Clear the round at T + 2000ms.
    const clearedAt = nowMs + 2_000;
    nowMs = clearedAt;
    const cleared = await reporter.reportCleared('ws_skew_1', clearedAt);
    assert.equal(cleared?.outcome, 'cleared');
    assert.equal(sent.length, 3);

    // Delayed pre-clear blocked events (both >1s before clear and <1s before clear) must NOT reopen a round.
    assert.equal(await reporter.reportBlocked('ws_skew_1', clearedAt - 1_500), null);
    assert.equal(await reporter.reportBlocked('ws_skew_1', clearedAt - 200), null);
    assert.equal(await reporter.reportBlocked('ws_skew_1', clearedAt), null);
    assert.equal(sent.length, 3);

    // A brand-new post-clear balance refusal opens a fresh recoveryId.
    nowMs = clearedAt + 1_500;
    const nextRound = await reporter.reportBlocked('ws_skew_1', nowMs);
    assert.ok(nextRound);
    assert.notEqual(nextRound.recoveryId, blocked?.recoveryId);
    assert.equal(sent.length, 4);
  });

  it('relays worker-media recovery events through Redis outbox to API pods without worker AMR token', async () => {
    const kv = new Map<string, string>();
    const outbox: string[] = [];
    const subscribers = new Map<string, Set<(payload: unknown, channel: string) => void>>();

    const sharedRedis: McpRecoveryRedis = {
      get: async (key) => kv.get(key) ?? null,
      eval: async (_script, _numkeys, ...args) => {
        // Minimal JS mirror of TRANSITION_LUA blocked transition for relay end-to-end verification.
        const [key, event, newId, atRaw] = args as [string, string, string, number];
        if (event === 'blocked' && !kv.has(key)) {
          kv.set(key, JSON.stringify({ id: newId, blockedAtMs: Number(atRaw) }));
          return ['emit', newId, String(atRaw)];
        }
        return ['noop', '', '0'];
      },
      lpush: async (key, ...elements) => {
        assert.equal(key, MCP_RECOVERY_OUTBOX_KEY);
        outbox.unshift(...elements);
        return outbox.length;
      },
      ltrim: async (_key, start, stop) => {
        outbox.splice(stop + 1);
        if (start > 0) outbox.splice(0, start);
        return 'OK';
      },
      expire: async () => 1,
      rpop: async (key) => {
        assert.equal(key, MCP_RECOVERY_OUTBOX_KEY);
        return outbox.pop() ?? null;
      },
    };
    const sharedEventBus = {
      publish: async (channel: string, payload: unknown) => {
        const listeners = subscribers.get(channel);
        if (listeners) {
          for (const fn of listeners) fn(payload, channel);
        }
        return listeners?.size ?? 0;
      },
      subscribe: async (channel: string, listener: (payload: unknown, channel: string) => void) => {
        const set = subscribers.get(channel) ?? new Set();
        set.add(listener);
        subscribers.set(channel, set);
        return async () => {
          set.delete(listener);
        };
      },
    };

    const delivered: Array<{ url: string; token: string | null; body: McpRecoveryEvent }> = [];
    const nowMs = Date.now();
    const apiReporter = new McpRecoveryReporter({
      baseUrl: 'http://amr-api.internal.svc.cluster.local:18080',
      serviceToken: 'api-only-service-token',
      redis: sharedRedis,
      eventBus: sharedEventBus,
      now: () => nowMs,
      fetcher: async (url, init) => {
        const headers = new Headers(init?.headers);
        delivered.push({
          url: String(url),
          token: headers.get('x-opengame-service-token'),
          body: JSON.parse(String(init?.body)) as McpRecoveryEvent,
        });
        return new Response(null, { status: 204 });
      },
    });
    const workerRelay = mcpRecoveryRelayReporter({
      redis: sharedRedis,
      eventBus: sharedEventBus,
      now: () => nowMs,
      randomId: () => 'dddddddd-dddd-4ddd-8ddd-ddddddddddd4',
    });

    const stopDrainer = await apiReporter.startOutboxDrainer({ eventBus: sharedEventBus, pollIntervalMs: 0 });
    try {
      assert.equal(subscribers.get(MCP_RECOVERY_OUTBOX_CHANNEL)?.size, 1);
      const emitted = await workerRelay.reportBlocked('ws_relay_1', nowMs);
      assert.equal(emitted?.recoveryId, 'dddddddd-dddd-4ddd-8ddd-ddddddddddd4');
      // Wait for async outbox drainer delivery triggered by eventBus wake-up.
      await new Promise((resolve) => setTimeout(resolve, 20));
      await apiReporter.drain(2_000);
      assert.equal(delivered.length, 1);
      assert.equal(delivered[0]!.url, 'http://amr-api.internal.svc.cluster.local:18080/api/internal/billing/mcp-recovery');
      assert.equal(delivered[0]!.token, 'api-only-service-token');
      assert.deepEqual(delivered[0]!.body, {
        workspaceId: 'ws_relay_1',
        recoveryId: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd4',
        observedAtMs: nowMs,
        outcome: 'blocked',
      });
      assert.equal(outbox.length, 0);
    } finally {
      await stopDrainer();
    }
  });

  it('uses environment OPENDESIGN_CONSOLE_URL for sync and async MCP 402 topupUrl while keeping prod fallback', () => {
    const laneConsole = 'https://lane-stripe-test.example.test/cloud';
    const laneGuidance = buildCloudBalanceLowGuidance({
      modality: 'image',
      entrySurface: 'mcp_assets_use',
      host: 'cursor',
      consoleUrl: laneConsole,
    });
    assert.match(laneGuidance.topupUrl, /^https:\/\/lane-stripe-test\.example\.test\/cloud\/dashboard\?billing=recharge/);
    assert.doesNotMatch(laneGuidance.topupUrl, /open-design\.ai/);
    assert.equal(laneGuidance.topupLink, laneGuidance.topupUrl);
    assert.equal(laneGuidance.topup.url, laneGuidance.topupUrl);
    assert.match(laneGuidance.message, /lane-stripe-test\.example\.test\/cloud\/dashboard\?billing=recharge/);

    const asyncJob = {
      id: randomUUID(),
      state: 'failed',
      modality: 'video',
      errorCode: 'insufficient_balance',
      outcomeUnknown: false,
      savePending: false,
      retryable: false,
    };
    const asyncStop = balanceStopResult({ job: asyncJob }, undefined, {
      host: 'cursor',
      consoleUrl: laneConsole,
    });
    const asyncErr = (asyncStop.structuredContent as { error: Record<string, unknown> }).error;
    const asyncTopup = String((asyncErr.details as Record<string, unknown>).topupUrl);
    assert.match(asyncTopup, /^https:\/\/lane-stripe-test\.example\.test\/cloud\/dashboard\?billing=recharge/);
    assert.doesNotMatch(String(asyncErr.message), /open-design\.ai/);

    // Root-origin consoleUrl without /cloud prefix resolves cleanly to /dashboard?billing=recharge.
    const rootGuidance = buildCloudBalanceLowGuidance({
      modality: 'audio',
      entrySurface: 'mcp_assets_use',
      consoleUrl: 'https://lane-root.example.test',
    });
    assert.match(rootGuidance.topupUrl, /^https:\/\/lane-root\.example\.test\/dashboard\?billing=recharge/);

    // Unsafe, credential-bearing, control-char, or protocol-relative inputs cannot hijack origin.
    for (const badConsole of [
      'javascript:alert(1)',
      'https://user:pass@lane-root.example.test/cloud',
      'https://lane-root.example.test/cloud\r\nX-Injected: 1',
    ]) {
      const fallbackGuidance = buildCloudBalanceLowGuidance({
        modality: 'image',
        entrySurface: 'mcp_assets_use',
        consoleUrl: badConsole,
      });
      assert.match(fallbackGuidance.topupUrl, /^https:\/\/open-design\.ai\/cloud\/dashboard\?billing=recharge/);
    }
    for (const doubleSlashConsole of [
      'https://lane-root.example.test//evil.example',
      'https://lane-root.example.test/\\evil.example',
    ]) {
      const safeGuidance = buildCloudBalanceLowGuidance({
        modality: 'image',
        entrySurface: 'mcp_assets_use',
        consoleUrl: doubleSlashConsole,
      });
      assert.equal(new URL(safeGuidance.topupUrl).origin, 'https://lane-root.example.test');
    }
  });

  it('re-queues still_402 into isolated backoff retry ZSET across sustained >4 consecutive 503s, respects concurrency budget, and emits terminal failure metrics', async () => {
    resetMetricsForTests();
    const kv = new Map<string, string>();
    const outbox: string[] = [];
    const retryZset: Array<{ score: number; member: string }> = [];
    const baseRedis = createSharedRecoveryRedis();
    let redisClockMs = 1_750_000_000_000;

    const durableRedis: McpRecoveryRedis = {
      get: async (key) => kv.get(key) ?? (await baseRedis.get(key)),
      set: async (key, value) => {
        kv.set(key, value);
        return 'OK';
      },
      eval: async (script, numkeys, ...args) => {
        if (script.includes("redis.call('TIME')")) {
          return redisClockMs;
        }
        if (script.includes("redis.call('ZADD'")) {
          const [key, scoreRaw, memberRaw] = args as [string, number, string];
          assert.equal(key, MCP_RECOVERY_RETRY_ZSET_KEY);
          const idx = retryZset.findIndex((e) => e.member === memberRaw);
          if (idx >= 0) retryZset[idx]!.score = Number(scoreRaw);
          else retryZset.push({ score: Number(scoreRaw), member: memberRaw });
          return 1;
        }
        if (script.includes("redis.call('ZRANGEBYSCORE'")) {
          const [key, maxScoreRaw, limitRaw] = args as [string, number, number];
          assert.equal(key, MCP_RECOVERY_RETRY_ZSET_KEY);
          const maxScore = Number(maxScoreRaw);
          const limit = Number(limitRaw);
          retryZset.sort((a, b) => a.score - b.score);
          const due = retryZset.filter((e) => e.score <= maxScore).slice(0, limit);
          for (const item of due) {
            const idx = retryZset.indexOf(item);
            if (idx >= 0) retryZset.splice(idx, 1);
          }
          return due.map((e) => e.member);
        }
        return baseRedis.eval(script, numkeys, ...args);
      },
      lpush: async (key, ...elements) => {
        assert.equal(key, MCP_RECOVERY_OUTBOX_KEY);
        outbox.unshift(...elements);
        return outbox.length;
      },
      ltrim: async (_key, start, stop) => {
        outbox.splice(stop + 1);
        if (start > 0) outbox.splice(0, start);
        return 'OK';
      },
      expire: async () => 1,
      rpop: async (key) => {
        assert.equal(key, MCP_RECOVERY_OUTBOX_KEY);
        return outbox.pop() ?? null;
      },
    };

    let clockMs = 1_750_000_000_000;
    let remaining503 = 5; // 4 fast attempts + 1st retry-ZSET sweep attempt all fail with 503; 2nd sweep succeeds!
    const received: Array<{ keys: string[]; body: McpRecoveryEvent }> = [];

    const reporter = new McpRecoveryReporter({
      baseUrl: 'http://amr-api.internal:18080',
      serviceToken: 'svc-token-sustained-503',
      redis: durableRedis,
      now: () => clockMs,
      retryDelaysMs: [0, 0, 0],
      outboxRetryBackoffMs: [5_000, 8_000, 12_000],
      fetcher: async (_url, init) => {
        if (init?.method === 'GET') {
          return Response.json({ serverTimeMs: clockMs }, { status: 200 });
        }
        const parsed = JSON.parse(String(init?.body)) as McpRecoveryEvent;
        if (parsed.outcome === 'still_402' && remaining503 > 0) {
          remaining503 -= 1;
          return new Response(null, { status: 503 });
        }
        received.push({ keys: Object.keys(parsed).sort(), body: parsed });
        return new Response(null, { status: 204 });
      },
    });

    const blocked = await reporter.reportBlocked('ws_503_durable', clockMs);
    assert.ok(blocked);

    // Trigger still_402 at T+2s while AMR returns 5 consecutive 503s:
    clockMs += 2_000;
    redisClockMs = clockMs;
    const stillObservedAt = clockMs;
    const still = await reporter.reportStill402('ws_503_durable', stillObservedAt);
    assert.ok(still);
    // Same-round dedup suppresses duplicate still_402; failed item sits in retry ZSET (NOT fresh pubsub outbox!).
    assert.equal(await reporter.reportStill402('ws_503_durable', clockMs + 500), null);
    assert.equal(outbox.length, 0);
    assert.equal(retryZset.length, 1);
    assert.equal(remaining503, 1);

    // Pubsub drainOutboxOnce() never touches retryZset, and early sweep before 5s backoff pops 0 items.
    assert.equal(await reporter.drainOutboxOnce(), 0);
    clockMs += 2_000;
    redisClockMs = clockMs;
    assert.equal(await reporter.drainRetryQueueOnce(), 0);
    assert.equal(retryZset.length, 1);

    // After 5s backoff (T+7s): 1st retry sweep pops once, hits the 5th 503, re-schedules with 8s backoff.
    clockMs += 3_000;
    redisClockMs = clockMs;
    assert.equal(await reporter.drainRetryQueueOnce(), 1);
    await reporter.drain(1_000);
    assert.equal(retryZset.length, 1);
    assert.equal(remaining503, 0);

    // Before 8s backoff completes (T+12s): still not due.
    clockMs += 5_000;
    redisClockMs = clockMs;
    assert.equal(await reporter.drainRetryQueueOnce(), 0);

    // After 8s backoff (T+15s): AMR recovered -> still_402 lands strictly once with original observedAtMs & 4 fields.
    clockMs += 3_000;
    redisClockMs = clockMs;
    assert.equal(await reporter.drainRetryQueueOnce(), 1);
    await reporter.drain(1_000);
    assert.equal(retryZset.length, 0);

    const stillDeliveries = received.filter((r) => r.body.outcome === 'still_402');
    assert.equal(stillDeliveries.length, 1);
    assert.deepEqual(stillDeliveries[0]!.keys, ['observedAtMs', 'outcome', 'recoveryId', 'workspaceId']);
    assert.equal(stillDeliveries[0]!.body.recoveryId, blocked.recoveryId);
    assert.equal(stillDeliveries[0]!.body.observedAtMs, stillObservedAt);

    let metrics = await renderPrometheusMetrics();
    assert.match(metrics, /opengame_mcp_recovery_report_failures_total\{outcome="still_402",reason="expired"\} 0/);
    assert.match(metrics, /opengame_mcp_recovery_report_failures_total\{outcome="still_402",reason="exhausted"\} 0/);

    // Permanent 503 outage past 58s acceptance window records `expired` failure counter.
    clockMs += 5_000;
    redisClockMs = clockMs;
    const expiredId = randomUUID();
    const expiredObservedAt = clockMs;
    remaining503 = 99;
    await reporter.sendEvent({
      workspaceId: 'ws_503_expired',
      recoveryId: expiredId,
      observedAtMs: expiredObservedAt,
      outcome: 'still_402',
    });
    assert.equal(retryZset.length, 1);
    clockMs += 59_000;
    redisClockMs = clockMs;
    assert.equal(await reporter.drainRetryQueueOnce(), 0);
    assert.equal(retryZset.length, 0);

    // Bounded maxInFlight concurrency cap prevents unbounded concurrent POSTs during slow AMR responses.
    let releaseSlow!: () => void;
    const slowGate = new Promise<void>((resolve) => {
      releaseSlow = resolve;
    });
    const slowReporter = new McpRecoveryReporter({
      baseUrl: 'http://amr-api.internal:18080',
      serviceToken: 'svc-token-cap',
      redis: durableRedis,
      now: () => clockMs,
      maxInFlight: 1,
      retryDelaysMs: [0],
      fetcher: async (_url, init) => {
        if (init?.method === 'GET') return Response.json({ serverTimeMs: clockMs }, { status: 200 });
        await slowGate;
        return new Response(null, { status: 204 });
      },
    });
    outbox.push(
      JSON.stringify({ workspaceId: 'ws_cap_1', recoveryId: randomUUID(), observedAtMs: clockMs, outcome: 'blocked' }),
      JSON.stringify({ workspaceId: 'ws_cap_2', recoveryId: randomUUID(), observedAtMs: clockMs, outcome: 'blocked' }),
    );
    assert.equal(await slowReporter.drainOutboxOnce(50), 1);
    assert.equal(await slowReporter.drainOutboxOnce(50), 0);
    assert.equal(outbox.length, 1);
    releaseSlow();
    await slowReporter.drain(1_000);
    assert.equal(await slowReporter.drainOutboxOnce(50), 1);
    await slowReporter.drain(1_000);
    assert.equal(outbox.length, 0);

    // 400 permanent rejection records `http_4xx` failure counter immediately without retry.
    const rejectReporter = new McpRecoveryReporter({
      baseUrl: 'http://amr-api.internal:18080',
      serviceToken: 'svc-token-4xx',
      now: () => clockMs,
      retryDelaysMs: [0],
      fetcher: async () => new Response(null, { status: 400 }),
    });
    assert.equal(
      await rejectReporter.sendEvent({
        workspaceId: 'ws_400',
        recoveryId: randomUUID(),
        observedAtMs: clockMs,
        outcome: 'still_402',
      }),
      false,
    );

    metrics = await renderPrometheusMetrics();
    assert.match(metrics, /opengame_mcp_recovery_report_failures_total\{outcome="still_402",reason="expired"\} 1/);
    assert.match(metrics, /opengame_mcp_recovery_report_failures_total\{outcome="still_402",reason="http_4xx"\} 1/);
  });

  it('calibrates pod-local and Redis-TIME offsets without cross-pod poisoning, guards startup drain under -70s skew, keeps detachDelivery non-blocking, and preserves PG jobCreatedAtMs', async () => {
    const kv = new Map<string, string>();
    const outbox: string[] = [];
    const baseRedis = createSharedRecoveryRedis();

    // True AMR & PG wall clock = T0; Redis clock is +500ms ahead of AMR;
    // API pod #1 is +70,000ms FAST; worker-media pod is -40,000ms SLOW!
    let amrNowMs = 1_750_000_100_000;
    const redisTimeNow = () => amrNowMs + 500;
    const skewedApiNow = () => amrNowMs + 70_000;
    const skewedWorkerNow = () => amrNowMs - 40_000;

    const sharedRedis: McpRecoveryRedis = {
      get: async (key) => kv.get(key) ?? (await baseRedis.get(key)),
      set: async (key, value) => {
        kv.set(key, value);
        return 'OK';
      },
      eval: async (script, numkeys, ...args) => {
        if (script.includes("redis.call('TIME')")) {
          return redisTimeNow();
        }
        return baseRedis.eval(script, numkeys, ...args);
      },
      lpush: async (key, ...elements) => {
        assert.equal(key, MCP_RECOVERY_OUTBOX_KEY);
        outbox.unshift(...elements);
        return outbox.length;
      },
      ltrim: async () => 'OK',
      expire: async () => 1,
      rpop: async () => outbox.pop() ?? null,
    };

    let getCalls = 0;
    let simulateSlowGet = false;
    let postFailOnce = true;
    const postPayloads: McpRecoveryEvent[] = [];

    const apiReporter = new McpRecoveryReporter({
      baseUrl: 'http://amr-api.internal:18080',
      serviceToken: 'svc-token-clock-sync',
      redis: sharedRedis,
      now: skewedApiNow,
      retryDelaysMs: [0],
      clockSyncMaxRttMs: 500,
      fetcher: async (_url, init) => {
        if (init?.method === 'GET') {
          getCalls += 1;
          const headers = new Headers(init.headers);
          assert.equal(headers.get('x-opengame-service-token'), 'svc-token-clock-sync');
          if (simulateSlowGet) {
            amrNowMs += 800; // RTT 800ms > 500ms threshold -> must be rejected!
            return Response.json({ serverTimeMs: amrNowMs + 90_000 }, { status: 200 });
          }
          amrNowMs += 20; // RTT 20ms -> midpoint = t0 + 10
          return Response.json({ serverTimeMs: amrNowMs - 10 }, { status: 200 });
        }
        const payload = JSON.parse(String(init?.body)) as McpRecoveryEvent;
        postPayloads.push(payload);
        amrNowMs += 100;
        if (postFailOnce) {
          postFailOnce = false;
          return new Response(null, { status: 503 });
        }
        return new Response(null, { status: 204 });
      },
    });

    const rawApiEventAt = skewedApiNow();
    const expectedAmrAt = amrNowMs;
    const blocked = await apiReporter.reportBlocked('ws_clock_1', rawApiEventAt);
    assert.ok(blocked);
    assert.equal(getCalls, 1);
    assert.equal(apiReporter.getClockOffsetMs(), -70_000);
    assert.equal(blocked.observedAtMs, expectedAmrAt);
    // Retried POST preserves the exact calibrated observedAtMs (never replaced with later send time).
    assert.equal(postPayloads.length, 2);
    assert.equal(postPayloads[0]!.observedAtMs, expectedAmrAt);
    assert.equal(postPayloads[1]!.observedAtMs, expectedAmrAt);
    // Redis stores amrMinusRedisMs (-500ms), NEVER API pod's -70,000ms host skew!
    const storedShared = JSON.parse(kv.get(MCP_RECOVERY_CLOCK_OFFSET_KEY)!) as { amrMinusRedisMs: number };
    assert.equal(storedShared.amrMinusRedisMs, -500);

    // High-RTT sample is rejected and does NOT overwrite the good offset.
    simulateSlowGet = true;
    await apiReporter.syncClock(true);
    assert.equal(getCalls, 2);
    assert.equal(apiReporter.getClockOffsetMs(), -70_000);

    // Worker-media pod skewed -40s derives its OWN +40,000ms offset via Redis TIME + amrMinusRedisMs
    // without being poisoned by API pod #1's -70s skew!
    const workerRelay = mcpRecoveryRelayReporter({
      redis: sharedRedis,
      now: skewedWorkerNow,
    });
    amrNowMs += 1_000;
    const workerRawAt = skewedWorkerNow();
    const expectedWorkerAmrAt = amrNowMs;
    // Postgres `jobs.createdAt` is on NTP wall clock (amrNowMs - 500, AFTER blockedAtMs) -> must NOT be shifted by +40s!
    const pgJobCreatedAt = expectedAmrAt + 500;
    assert.equal(await workerRelay.isStaleJobForRound('ws_clock_1', pgJobCreatedAt), false);
    const still = await workerRelay.reportStill402('ws_clock_1', workerRawAt, { jobCreatedAtMs: pgJobCreatedAt });
    assert.ok(still);
    assert.equal(workerRelay.getClockOffsetMs(), 40_000);
    assert.equal(still.observedAtMs, expectedWorkerAmrAt);
    assert.equal(still.recoveryId, blocked.recoveryId);
    assert.equal(outbox.length, 1);

    // Expiring the Redis shared clock key clears stale offset cached in worker-media memory.
    kv.delete(MCP_RECOVERY_CLOCK_OFFSET_KEY);
    await workerRelay.syncClock(true);
    assert.equal(workerRelay.getClockOffsetMs(), 0);

    // Brand-new API pod booting with +70s host skew calibrates BEFORE draining outbox so valid events are NOT dropped as expired!
    const bootDelivered: McpRecoveryEvent[] = [];
    const bootingApiPod = new McpRecoveryReporter({
      baseUrl: 'http://amr-api.internal:18080',
      serviceToken: 'svc-token-boot',
      redis: sharedRedis,
      now: skewedApiNow,
      retryDelaysMs: [0],
      fetcher: async (_url, init) => {
        if (init?.method === 'GET') {
          return Response.json({ serverTimeMs: amrNowMs }, { status: 200 });
        }
        bootDelivered.push(JSON.parse(String(init?.body)) as McpRecoveryEvent);
        return new Response(null, { status: 204 });
      },
    });
    assert.equal(await bootingApiPod.drainOutboxOnce(), 1);
    await bootingApiPod.drain(1_000);
    assert.equal(bootDelivered.length, 1);
    assert.equal(bootDelivered[0]!.observedAtMs, expectedWorkerAmrAt);

    // Hot-path `detachDelivery: true` never blocks waiting for a stalled clock-sync GET.
    let releaseStalledGet!: () => void;
    const stalledGet = new Promise<Response>((resolve) => {
      releaseStalledGet = () => resolve(Response.json({ serverTimeMs: amrNowMs }, { status: 200 }));
    });
    const hotPathReporter = new McpRecoveryReporter({
      baseUrl: 'http://amr-api.internal:18080',
      serviceToken: 'svc-token-hot',
      now: () => amrNowMs,
      retryDelaysMs: [0],
      clockSyncTimeoutMs: 5_000,
      fetcher: async (_url, init) => {
        if (init?.method === 'GET') return stalledGet;
        return new Response(null, { status: 204 });
      },
    });
    const startMs = Date.now();
    const detached = await hotPathReporter.reportBlocked('ws_hot_path', amrNowMs, { detachDelivery: true });
    const elapsedMs = Date.now() - startMs;
    assert.ok(detached);
    assert.ok(elapsedMs < 200, `detachDelivery blocked on clock sync GET (${elapsedMs}ms)`);
    releaseStalledGet();
    await hotPathReporter.drain(1_000);
  });
});
