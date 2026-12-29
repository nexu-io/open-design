import assert from 'node:assert/strict';
import test from 'node:test';
import { upsertLiveMediaJobOnTurn, type LiveMediaTurnState } from '../../gateway/cloud/pilot/live-media-coordinator.ts';
import { mergeLiveMediaJob } from '../../gateway/cloud/pilot/live-media-state.ts';
import {
  createPilotMediaTurnObserver,
  type ObservedMediaJobEvent,
  type ObservedRemoteMediaTask,
} from '../../gateway/cloud/pilot/media-observer.ts';
import { createPilotMediaPollCoordinator } from '../../gateway/cloud/pilot/media-poll-coordinator.ts';
import { createCloudBridgeMediaObserver } from '../../src/services/cloud-media-observer.ts';
import { GatewayError, type GatewayCallContext } from '../../src/services/model-gateway.ts';

function flushMicrotasks(): Promise<void> {
  return new Promise(resolve => setImmediate(resolve));
}

test('createCloudBridgeMediaObserver: singleflight coalesces concurrent cold lookups, isolates per-caller AbortSignal, and uses LRU eviction', async () => {
  let nowMs = 1_700_000_000_000;
  let membershipCalls = 0;
  let lookupCalls = 0;
  let observeCalls = 0;
  let releaseLookup!: () => void;
  const lookupGate = new Promise<void>(resolve => { releaseLookup = resolve; });

  const observer = createCloudBridgeMediaObserver({
    now: () => nowMs,
    identityTtlMs: 15_000,
    cacheLimit: 2,
    authStore: {
      findMembership: async (workspaceId, userId) => {
        membershipCalls += 1;
        return {
          workspace: { externalWorkspaceId: `ext-${workspaceId}` },
          user: { oidcSub: `sub-${userId}` },
        } as never;
      },
    },
    amrIdentity: {
      lookupIdentity: async (oidcSub, opts) => {
        lookupCalls += 1;
        if (lookupCalls === 1) await lookupGate;
        return {
          kind: 'ok',
          data: {
            active: true,
            authUserId: `auth-${oidcSub}`,
            appUserId: `app-${oidcSub}`,
            workspace: {
              workspaceId: opts?.externalWorkspaceId,
              workspaceMemberId: `mem-${oidcSub}`,
              role: 'owner',
              lifecycleState: 'active',
            },
          },
        } as never;
      },
    },
    observeMediaTask: async (_ctx: GatewayCallContext, input) => {
      observeCalls += 1;
      return { remoteTaskId: input.remoteTaskId, status: 'running', stage: 'generating' };
    },
  });

  const ownerA = { workspaceId: 'ws-a', userId: 'u-a' };

  // 1. Pre-aborted signal never invokes authStore, amrIdentity, or observeMediaTask.
  const preAborted = new AbortController();
  preAborted.abort();
  await assert.rejects(
    () => observer(ownerA, { endpoint: 'audio', remoteTaskId: 't-pre', signal: preAborted.signal }),
    (err: Error) => err.name === 'AbortError',
  );
  assert.equal(membershipCalls, 0);
  assert.equal(lookupCalls, 0);
  assert.equal(observeCalls, 0);

  // 2. Four concurrent cold polls for the same owner coalesce into 1 membership + 1 identity lookup.
  // Aborting one caller mid-flight rejects only that caller and skips its AMR call without breaking siblings.
  const abortOne = new AbortController();
  const p1 = observer(ownerA, { endpoint: 'audio', remoteTaskId: 't1' });
  const p2 = observer(ownerA, { endpoint: 'audio', remoteTaskId: 't2' });
  const p3 = observer(ownerA, { endpoint: 'audio', remoteTaskId: 't3', signal: abortOne.signal });
  const p4 = observer(ownerA, { endpoint: 'audio', remoteTaskId: 't4' });

  await flushMicrotasks();
  assert.equal(membershipCalls, 1);
  assert.equal(lookupCalls, 1);

  abortOne.abort();
  await assert.rejects(() => p3, (err: Error) => err.name === 'AbortError');

  releaseLookup();
  const [r1, r2, r4] = await Promise.all([p1, p2, p4]);
  assert.equal(r1?.status, 'running');
  assert.equal(r2?.status, 'running');
  assert.equal(r4?.status, 'running');
  assert.equal(membershipCalls, 1);
  assert.equal(lookupCalls, 1);
  assert.equal(observeCalls, 3, 'Aborted caller must NOT issue an AMR media request');

  // 3. O(1) LRU eviction (cacheLimit=2): insert B, touch A (making B oldest), insert C -> B evicted, A stays cached!
  const ownerB = { workspaceId: 'ws-b', userId: 'u-b' };
  const ownerC = { workspaceId: 'ws-c', userId: 'u-c' };
  await observer(ownerB, { endpoint: 'audio', remoteTaskId: 'tb1' });
  assert.equal(lookupCalls, 2);

  // Touch ownerA (cache hit refreshes recency).
  await observer(ownerA, { endpoint: 'audio', remoteTaskId: 'ta-hit' });
  assert.equal(lookupCalls, 2);

  // Insert ownerC -> evicts ownerB (LRU), retains ownerA.
  await observer(ownerC, { endpoint: 'audio', remoteTaskId: 'tc1' });
  assert.equal(lookupCalls, 3);

  // ownerA is still cached (no new lookup); ownerB was evicted (triggers new lookup).
  await observer(ownerA, { endpoint: 'audio', remoteTaskId: 'ta-still-hot' });
  assert.equal(lookupCalls, 3);
  await observer(ownerB, { endpoint: 'audio', remoteTaskId: 'tb-miss' });
  assert.equal(lookupCalls, 4);
});

test('createCloudBridgeMediaObserver + turn observer: transient DB/identity 503 errors stay retryable and never permanently disable polling', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let attempt = 0;
  let observeCalls = 0;

  const cloudObserver = createCloudBridgeMediaObserver({
    authStore: {
      findMembership: async () => {
        attempt += 1;
        if (attempt === 1) {
          throw new Error('PG connection pool temporarily exhausted');
        }
        return {
          workspace: { externalWorkspaceId: 'ext-ws-retry' },
          user: { oidcSub: 'sub-retry' },
        } as never;
      },
    },
    amrIdentity: {
      lookupIdentity: async () => {
        if (attempt === 2) {
          throw Object.assign(new Error('Identity service 503'), { status: 503 });
        }
        return {
          kind: 'ok',
          data: {
            active: true,
            authUserId: 'auth-retry',
            appUserId: 'app-retry',
            workspace: {
              workspaceId: 'ext-ws-retry',
              workspaceMemberId: 'mem-retry',
              role: 'member',
              lifecycleState: 'active',
            },
          },
        } as never;
      },
    },
    observeMediaTask: async (_ctx, input) => {
      observeCalls += 1;
      return { remoteTaskId: input.remoteTaskId, status: 'succeeded', completedAtMs: Date.now() };
    },
  });

  const owner = { workspaceId: 'ws-retry', userId: 'u-retry' };
  const events: ObservedMediaJobEvent[] = [];
  const turnObserver = createPilotMediaTurnObserver({
    coordinator: createPilotMediaPollCoordinator(),
    random: () => 0.5,
    onUpdates: batch => events.push(...batch),
    observeTask: input => cloudObserver(owner, input),
  });

  try {
    turnObserver.watch({ jobKey: 'job-retry', remoteTaskId: 'amr-retry-1', endpoint: 'audio' });

    // Poll 1 (t=1000ms): transient DB failure rejects -> backoff, observer stays enabled, 0 AMR calls.
    t.mock.timers.tick(1_000);
    await flushMicrotasks();
    assert.equal(turnObserver.isDisabled(), false);
    assert.equal(observeCalls, 0);

    // Poll 2 (+1500ms backoff): transient AMR identity 503 rejects -> backoff, observer stays enabled, 0 AMR calls.
    t.mock.timers.tick(1_500);
    await flushMicrotasks();
    assert.equal(turnObserver.isDisabled(), false);
    assert.equal(observeCalls, 0);

    // Poll 3 (+3000ms backoff): identity succeeds -> AMR polled -> remote_ready emitted!
    t.mock.timers.tick(3_000);
    await flushMicrotasks();
    await flushMicrotasks();
    assert.equal(turnObserver.isDisabled(), false);
    assert.equal(observeCalls, 1);
    assert.equal(events.length, 1);
    assert.equal(events[0]?.stage, 'remote_ready');
  } finally {
    turnObserver.stop();
  }
});

test('createPilotMediaTurnObserver: slot-by-slot dispatch eliminates batch head-of-line blocking', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const emitted: ObservedMediaJobEvent[] = [];
  const resolvers = new Map<string, (value: ObservedRemoteMediaTask) => void>();
  const startedOrder: string[] = [];

  const observer = createPilotMediaTurnObserver({
    coordinator: createPilotMediaPollCoordinator(),
    maxConcurrency: 2,
    random: () => 0.5,
    onUpdates: batch => emitted.push(...batch),
    observeTask: async ({ remoteTaskId }) => {
      startedOrder.push(remoteTaskId);
      return new Promise<ObservedRemoteMediaTask>(resolve => {
        resolvers.set(remoteTaskId, resolve);
      });
    },
  });

  try {
    observer.watch({ jobKey: 'slow', remoteTaskId: 'task-slow', endpoint: 'audio' });
    observer.watch({ jobKey: 'fast', remoteTaskId: 'task-fast', endpoint: 'audio' });
    observer.watch({ jobKey: 'queued-3', remoteTaskId: 'task-third', endpoint: 'audio' });

    // Initial tick launches slow + fast (cap=2); third waits.
    t.mock.timers.tick(1_000);
    await flushMicrotasks();
    assert.deepEqual(startedOrder, ['task-slow', 'task-fast']);

    // Resolve ONLY fast while slow stays hanging: fast must flush immediately AND task-third must launch immediately!
    resolvers.get('task-fast')!({ remoteTaskId: 'task-fast', status: 'succeeded', completedAtMs: Date.now() });
    await flushMicrotasks();
    await flushMicrotasks();

    assert.equal(emitted.length, 1);
    assert.equal(emitted[0]?.remoteTaskId, 'task-fast');
    assert.equal(emitted[0]?.stage, 'remote_ready');
    assert.deepEqual(startedOrder, ['task-slow', 'task-fast', 'task-third']);

    // Resolve task-third while task-slow STILL hangs.
    resolvers.get('task-third')!({ remoteTaskId: 'task-third', status: 'succeeded', completedAtMs: Date.now() });
    await flushMicrotasks();
    await flushMicrotasks();
    assert.equal(emitted.length, 2);
    assert.equal(emitted[1]?.remoteTaskId, 'task-third');
  } finally {
    observer.stop();
  }
});

test('createPilotMediaPollCoordinator: enforces pod-wide concurrency cap, shared 5xx cooldown + single half-open probe, and isolates single-tenant 401/403', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });

  // 1. Pod-wide global concurrency cap across 2 independent turns (each turn cap=4, pod cap=3).
  const podCapCoordinator = createPilotMediaPollCoordinator({ maxConcurrency: 3 });
  let podInFlight = 0;
  let podMaxInFlight = 0;
  const pending: Array<() => void> = [];
  const makeObserve = () => async ({ remoteTaskId }: { remoteTaskId: string }): Promise<ObservedRemoteMediaTask> => {
    podInFlight += 1;
    podMaxInFlight = Math.max(podMaxInFlight, podInFlight);
    try {
      await new Promise<void>(resolve => { pending.push(resolve); });
      return { remoteTaskId, status: 'succeeded', completedAtMs: Date.now() };
    } finally {
      podInFlight -= 1;
    }
  };
  const turn1 = createPilotMediaTurnObserver({ coordinator: podCapCoordinator, maxConcurrency: 4, onUpdates: () => {}, observeTask: makeObserve() });
  const turn2 = createPilotMediaTurnObserver({ coordinator: podCapCoordinator, maxConcurrency: 4, onUpdates: () => {}, observeTask: makeObserve() });
  try {
    for (let i = 1; i <= 3; i += 1) {
      turn1.watch({ jobKey: `t1-${i}`, remoteTaskId: `r1-${i}`, endpoint: 'audio' });
      turn2.watch({ jobKey: `t2-${i}`, remoteTaskId: `r2-${i}`, endpoint: 'audio' });
    }
    t.mock.timers.tick(1_000);
    await flushMicrotasks();
    assert.equal(podInFlight, 3, 'Pod-wide concurrency must cap combined turns at 3');
    assert.equal(podMaxInFlight, 3);
    while (pending.length > 0) {
      pending.shift()!();
      await flushMicrotasks();
    }
    assert.equal(podMaxInFlight, 3);
    assert.equal(podCapCoordinator.getStats().inFlight, 0);
  } finally {
    turn1.stop();
    turn2.stop();
  }

  // 2. Shared upstream 503 cooldown pauses sibling turns without disabling them, then recovers via single half-open probe.
  const sharedBreaker = createPilotMediaPollCoordinator({
    maxConcurrency: 8,
    circuitThreshold: 2,
    cooldownBaseMs: 5_000,
    cooldownMaxMs: 30_000,
  });
  let upstreamHealthy = false;
  let probeCount = 0;
  const healthyEvents: ObservedMediaJobEvent[] = [];

  const turnA = createPilotMediaTurnObserver({
    coordinator: sharedBreaker,
    maxConcurrency: 2,
    random: () => 0.5,
    onUpdates: () => {},
    observeTask: async ({ remoteTaskId }) => {
      probeCount += 1;
      if (!upstreamHealthy) throw new GatewayError('provider_error', 'AMR 503', { status: 503 });
      return { remoteTaskId, status: 'succeeded', completedAtMs: Date.now() };
    },
  });
  const turnB = createPilotMediaTurnObserver({
    coordinator: sharedBreaker,
    maxConcurrency: 2,
    random: () => 0.5,
    onUpdates: batch => healthyEvents.push(...batch),
    observeTask: async ({ remoteTaskId }) => {
      probeCount += 1;
      if (!upstreamHealthy) throw new GatewayError('provider_error', 'AMR 503', { status: 503 });
      return { remoteTaskId, status: 'succeeded', completedAtMs: Date.now() };
    },
  });

  try {
    // Trigger 2 consecutive 503s from turnA to trip pod-wide cooldown (5000ms).
    turnA.watch({ jobKey: 'a1', remoteTaskId: 'ra1', endpoint: 'audio' });
    turnA.watch({ jobKey: 'a2', remoteTaskId: 'ra2', endpoint: 'audio' });
    t.mock.timers.tick(1_000);
    await flushMicrotasks();
    assert.equal(probeCount, 2);
    assert.ok(sharedBreaker.cooldownUntilMs(Date.now()) > Date.now());

    // Turn B starts during cooldown: it defers cleanly without firing doomed upstream requests or disabling itself.
    turnB.watch({ jobKey: 'b1', remoteTaskId: 'rb1', endpoint: 'audio' });
    t.mock.timers.tick(1_000);
    await flushMicrotasks();
    assert.equal(probeCount, 2, 'Sibling turn must respect pod-wide cooldown');
    assert.equal(turnB.isDisabled(), false);

    // Upstream recovers; once 5000ms cooldown elapses, half-open probe succeeds and clears breaker so turnB completes!
    upstreamHealthy = true;
    t.mock.timers.tick(5_000);
    await flushMicrotasks();
    await flushMicrotasks();
    t.mock.timers.tick(1_500);
    await flushMicrotasks();
    await flushMicrotasks();
    assert.equal(sharedBreaker.cooldownUntilMs(Date.now()), 0);
    assert.equal(healthyEvents.some(ev => ev.remoteTaskId === 'rb1' && ev.stage === 'remote_ready'), true);
  } finally {
    turnA.stop();
    turnB.stop();
  }

  // 3. Single-tenant 401/403 disables ONLY that turn and NEVER trips pod-wide cooldown for healthy turns.
  const isolatedCoordinator = createPilotMediaPollCoordinator({ circuitThreshold: 1, cooldownBaseMs: 10_000 });
  const revokedTurn = createPilotMediaTurnObserver({
    coordinator: isolatedCoordinator,
    warn: () => {},
    onUpdates: () => {},
    observeTask: async () => {
      throw new GatewayError('unauthorized', 'Forbidden', { status: 403 });
    },
  });
  const okEvents: ObservedMediaJobEvent[] = [];
  const okTurn = createPilotMediaTurnObserver({
    coordinator: isolatedCoordinator,
    onUpdates: batch => okEvents.push(...batch),
    observeTask: async ({ remoteTaskId }) => ({ remoteTaskId, status: 'succeeded', completedAtMs: Date.now() }),
  });
  try {
    revokedTurn.watch({ jobKey: 'rev', remoteTaskId: 't-rev', endpoint: 'audio' });
    t.mock.timers.tick(1_000);
    await flushMicrotasks();
    assert.equal(revokedTurn.isDisabled(), true);
    assert.equal(isolatedCoordinator.cooldownUntilMs(Date.now()), 0, 'Tenant 403 must never trip pod-wide breaker');

    okTurn.watch({ jobKey: 'ok', remoteTaskId: 't-ok', endpoint: 'audio' });
    t.mock.timers.tick(1_000);
    await flushMicrotasks();
    await flushMicrotasks();
    assert.equal(okEvents.length, 1);
    assert.equal(okEvents[0]?.stage, 'remote_ready');
  } finally {
    revokedTurn.stop();
    okTurn.stop();
  }
});

test('live-media-state: failure recovery into a new attempt clears stale progress when incoming progress is omitted', () => {
  const t0 = 1_700_000_000_000;
  const running = mergeLiveMediaJob(
    'job-progress-reset',
    undefined,
    {
      modality: 'video',
      title: 'Boss Cutscene',
      state: 'running',
      stage: 'generating',
      progress: 78,
      remoteTaskId: 'amr_old_1',
      remoteEndpoint: 'videos',
    },
    { source: 'pilot_progress', nowMs: t0 },
  );
  assert.equal(running.job.progress, 78);

  const failed = mergeLiveMediaJob(
    'job-progress-reset',
    running.job,
    { state: 'failed', stage: 'failed', errorSummary: 'Provider crashed' },
    { source: 'pilot_settled', nowMs: t0 + 2_000 },
  );
  assert.equal(failed.job.state, 'failed');
  assert.equal(failed.job.progress, 78);

  // New retry attempt without explicit progress must reset progress to undefined instead of retaining stale 78%.
  const retried = mergeLiveMediaJob(
    'job-progress-reset',
    failed.job,
    {
      state: 'running',
      stage: 'generating',
      attemptNo: 2,
      remoteTaskId: 'amr_new_2',
    },
    { source: 'pilot_progress', nowMs: t0 + 3_000 },
  );
  assert.equal(retried.job.state, 'running');
  assert.equal(retried.job.stage, 'generating');
  assert.equal(retried.job.progress, undefined, 'Fresh recovery attempt must clear stale progress from prior failed attempt');
  assert.equal(retried.job.errorSummary, undefined);

  // Recovery that DOES supply explicit progress preserves that incoming progress.
  const failedAgain = mergeLiveMediaJob(
    'job-progress-reset',
    { ...retried.job, progress: 65 },
    { state: 'failed', stage: 'failed' },
    { source: 'pilot_settled', nowMs: t0 + 5_000 },
  );
  const retriedWithProgress = mergeLiveMediaJob(
    'job-progress-reset',
    failedAgain.job,
    { state: 'running', stage: 'downloading', progress: 12 },
    { source: 'pilot_progress', nowMs: t0 + 6_000 },
  );
  assert.equal(retriedWithProgress.job.progress, 12);
});

test('live-media-state: new remoteTaskId at the same rank resets progress instead of keeping prior attempt progress', () => {
  const t0 = 1_700_000_000_000;
  const firstAttempt = mergeLiveMediaJob(
    'job-same-rank-retry',
    undefined,
    {
      modality: 'video',
      title: 'Title Reveal',
      state: 'running',
      stage: 'generating',
      progress: 78,
      remoteTaskId: 'amr_task_v1',
      remoteEndpoint: 'videos',
    },
    { source: 'pilot_progress', nowMs: t0 },
  );
  assert.equal(firstAttempt.job.progress, 78);

  // Authoritative replacement at the same rank with lower progress must reset 78 -> 5.
  const secondAttempt = mergeLiveMediaJob(
    'job-same-rank-retry',
    firstAttempt.job,
    {
      state: 'running',
      stage: 'generating',
      progress: 5,
      remoteTaskId: 'amr_task_v2',
    },
    { source: 'pilot_progress', nowMs: t0 + 1_000 },
  );
  assert.equal(secondAttempt.changed, true);
  assert.equal(secondAttempt.job.remoteTaskId, 'amr_task_v2');
  assert.equal(secondAttempt.job.stage, 'generating');
  assert.equal(secondAttempt.job.progress, 5, 'New upstream task at same rank must not keep prior attempt progress');

  // Authoritative replacement at the same rank with omitted progress clears prior progress to undefined.
  const thirdAttempt = mergeLiveMediaJob(
    'job-same-rank-retry',
    secondAttempt.job,
    {
      state: 'running',
      stage: 'generating',
      remoteTaskId: 'amr_task_v3',
    },
    { source: 'pilot_progress', nowMs: t0 + 2_000 },
  );
  assert.equal(thirdAttempt.job.remoteTaskId, 'amr_task_v3');
  assert.equal(thirdAttempt.job.progress, undefined, 'New upstream task without progress must clear prior percentage');

  // Authoritative replacement starting fresh in plain queued resets state/stage through grace window and clears progress.
  const freshQueuedAttempt = mergeLiveMediaJob(
    'job-same-rank-retry',
    { ...secondAttempt.job, progress: 64 },
    {
      state: 'queued',
      stage: 'queued',
      remoteTaskId: 'amr_task_v4',
    },
    { source: 'pilot_progress', nowMs: t0 + 3_000 },
  );
  assert.equal(freshQueuedAttempt.job.remoteTaskId, 'amr_task_v4');
  assert.equal(freshQueuedAttempt.job.state, 'running');
  assert.equal(freshQueuedAttempt.job.stage, 'submitting');
  assert.equal(freshQueuedAttempt.job.progress, undefined);
});

test('PilotMediaTurnObserver: non-retryable 4xx (400/422) drops only the bad task and never increments shared transient breaker', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const coordinator = createPilotMediaPollCoordinator({ circuitThreshold: 2, cooldownBaseMs: 10_000 });
  const polled: string[] = [];
  const events: ObservedMediaJobEvent[] = [];
  const warnings: string[] = [];

  const observer = createPilotMediaTurnObserver({
    coordinator,
    random: () => 0.5,
    warn: message => warnings.push(message),
    onUpdates: batch => events.push(...batch),
    observeTask: async ({ remoteTaskId }) => {
      polled.push(remoteTaskId);
      if (remoteTaskId === 'bad-400') {
        throw new GatewayError('invalid_request', 'Invalid OpenDesign task ID', { status: 400 });
      }
      if (remoteTaskId === 'bad-422') {
        throw new GatewayError('invalid_request', 'Unprocessable task query', { status: 422 });
      }
      return { remoteTaskId, status: 'succeeded', completedAtMs: Date.now() };
    },
  });

  try {
    observer.watch({ jobKey: 'j-400', remoteTaskId: 'bad-400', endpoint: 'audio' });
    observer.watch({ jobKey: 'j-422', remoteTaskId: 'bad-422', endpoint: 'audio' });
    observer.watch({ jobKey: 'j-ok', remoteTaskId: 'good-1', endpoint: 'audio' });

    t.mock.timers.tick(1_000);
    await flushMicrotasks();
    await flushMicrotasks();

    // Advance well past any retry backoff window to verify 400/422 tasks are never retried.
    t.mock.timers.tick(20_000);
    await flushMicrotasks();

    assert.deepEqual(
      polled.filter(id => id === 'bad-400'),
      ['bad-400'],
      'HTTP 400 task must be dropped immediately without retries',
    );
    assert.deepEqual(
      polled.filter(id => id === 'bad-422'),
      ['bad-422'],
      'HTTP 422 task must be dropped immediately without retries',
    );
    assert.equal(observer.isDisabled(), false, 'Per-task 400/422 must not disable the turn observer');
    assert.equal(observer.hasTasks(), false, 'Bad 4xx tasks and completed sibling should leave no watched tasks');
    assert.equal(coordinator.getStats().consecutiveFailures, 0, 'HTTP 400/422 must not increment shared breaker failures');
    assert.equal(coordinator.cooldownUntilMs(Date.now()), 0, 'HTTP 400/422 must not trigger shared pod cooldown');
    assert.equal(events.length, 1);
    assert.equal(events[0]?.remoteTaskId, 'good-1');
    assert.equal(events[0]?.stage, 'remote_ready');
    assert.equal(warnings.length, 2);
  } finally {
    observer.stop();
  }
});

test('live-media-state: failed-to-failed authoritative retry preserves new error details, finishedAt, and cancelled state', () => {
  const t0 = 1_700_000_000_000;
  const firstFailed = mergeLiveMediaJob(
    'job-double-fail',
    undefined,
    {
      modality: 'audio',
      title: 'Battle SFX',
      state: 'failed',
      stage: 'failed',
      progress: 72,
      remoteTaskId: 'amr_fail_1',
      remoteEndpoint: 'audio',
      finishedAt: t0 + 1_000,
      errorSummary: 'Initial provider timeout',
    },
    { source: 'pilot_settled', nowMs: t0 + 1_000 },
  );
  assert.equal(firstFailed.job.state, 'failed');
  assert.equal(firstFailed.job.finishedAt, t0 + 1_000);
  assert.equal(firstFailed.job.errorSummary, 'Initial provider timeout');

  // Authoritative failure for attempt 2 with a new remoteTaskId must record the new failure metadata instead of clearing it.
  const secondFailed = mergeLiveMediaJob(
    'job-double-fail',
    firstFailed.job,
    {
      state: 'failed',
      stage: 'failed',
      attemptNo: 2,
      remoteTaskId: 'amr_fail_2',
      finishedAt: t0 + 5_000,
      errorSummary: 'Upstream quota exhausted',
    },
    { source: 'pilot_settled', nowMs: t0 + 5_000 },
  );
  assert.equal(secondFailed.changed, true);
  assert.equal(secondFailed.job.state, 'failed');
  assert.equal(secondFailed.job.stage, 'failed');
  assert.equal(secondFailed.job.remoteTaskId, 'amr_fail_2');
  assert.equal(secondFailed.job.finishedAt, t0 + 5_000);
  assert.equal(secondFailed.job.errorSummary, 'Upstream quota exhausted');
  assert.equal(secondFailed.job.progress, undefined, 'Retried failed attempt must clear stale progress from attempt 1');

  // Cancelled retry via pilot_progress also records cancelled stage, superseded, finishedAt, and errorSummary.
  const cancelledRetry = mergeLiveMediaJob(
    'job-double-fail',
    secondFailed.job,
    {
      state: 'failed',
      stage: 'cancelled',
      attemptNo: 3,
      remoteTaskId: 'amr_fail_3',
      errorSummary: 'Cancelled by user',
    },
    { source: 'pilot_progress', nowMs: t0 + 8_000 },
  );
  assert.equal(cancelledRetry.job.state, 'failed');
  assert.equal(cancelledRetry.job.stage, 'cancelled');
  assert.equal(cancelledRetry.job.superseded, true);
  assert.equal(cancelledRetry.job.finishedAt, t0 + 8_000);
  assert.equal(cancelledRetry.job.errorSummary, 'Cancelled by user');
});

test('upsertLiveMediaJobOnTurn: stamps active.lastMediaCompletionAt on first completion to preserve #1307 queue lease ceiling', () => {
  const active: LiveMediaTurnState = { chat: {} };
  upsertLiveMediaJobOnTurn({
    active,
    rawKey: 'job-1',
    patch: { modality: 'image', title: 'Hero', state: 'running', stage: 'generating' },
    source: 'pilot_progress',
    publish: () => {},
  });
  assert.equal(active.lastMediaCompletionAt, undefined);

  upsertLiveMediaJobOnTurn({
    active,
    rawKey: 'job-1',
    patch: { state: 'completed', stage: 'completed' },
    source: 'pilot_settled',
    publish: () => {},
  });
  assert.equal(typeof active.lastMediaCompletionAt, 'number');
  const firstStamp = active.lastMediaCompletionAt!;

  // Duplicate completed update is a no-op and does not overwrite lastMediaCompletionAt.
  upsertLiveMediaJobOnTurn({
    active,
    rawKey: 'job-1',
    patch: { state: 'completed', stage: 'completed' },
    source: 'pilot_settled',
    publish: () => {},
  });
  assert.equal(active.lastMediaCompletionAt, firstStamp);
});
