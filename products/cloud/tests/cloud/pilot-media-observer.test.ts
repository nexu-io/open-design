import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CLOUD_QUEUE_CONFIRM_GRACE_MS,
  LOCAL_QUEUE_CONFIRM_GRACE_MS,
  mergeLiveMediaJob,
} from '../../gateway/cloud/pilot/live-media-state.ts';
import {
  computeMediaPollIntervalMs,
  createPilotMediaTurnObserver,
  getPilotMediaTaskObserver,
  setPilotMediaTaskObserver,
  type ObservedMediaJobEvent,
  type ObservedRemoteMediaTask,
} from '../../gateway/cloud/pilot/media-observer.ts';
import { createPilotMediaPollCoordinator } from '../../gateway/cloud/pilot/media-poll-coordinator.ts';
import {
  CLOUD_MEDIA_OBSERVER_IDENTITY_TTL_MS,
  createCloudBridgeMediaObserver,
} from '../../src/services/cloud-media-observer.ts';
import { GatewayError, type GatewayCallContext, type GatewayMediaTaskEndpoint } from '../../src/services/model-gateway.ts';
import { OpenDesignModelGateway } from '../../src/services/opendesign-adapter.ts';
import { MEDIA_TASK_ID_PATTERN } from '../../src/services/opendesign-media-observer.ts';

function flushMicrotasks(): Promise<void> {
  return new Promise(resolve => setImmediate(resolve));
}

test('live-media-state: neutral submitting start, grace-window queue confirmation, and immediate explicit queue reasons', () => {
  const t0 = 1_700_000_000_000;

  // Initial call start is always running/submitting, never queued or generating.
  const started = mergeLiveMediaJob(
    'req-audio-1',
    undefined,
    {
      modality: 'audio',
      capabilityId: 'sound-effects',
      title: 'Jump SFX',
      requestId: 'req-audio-1',
      remoteEndpoint: 'audio',
      state: 'queued',
      stage: 'queued',
    },
    { source: 'started', nowMs: t0 },
  );
  assert.equal(started.changed, true);
  assert.equal(started.job.state, 'running');
  assert.equal(started.job.stage, 'submitting');

  // HTTP 202 acceptance with plain queued stays submitting inside the 2000ms Cloud grace window.
  const accepted = mergeLiveMediaJob(
    'req-audio-1',
    started.job,
    {
      remoteTaskId: 'amr_task_1',
      remoteEndpoint: 'audio',
      state: 'queued',
      stage: 'queued',
    },
    { source: 'pilot_settled', nowMs: t0 + 200 },
  );
  assert.equal(accepted.changed, true);
  assert.equal(accepted.stageOrStateChanged, false);
  assert.equal(accepted.job.state, 'running');
  assert.equal(accepted.job.stage, 'submitting');
  assert.equal(accepted.job.remoteTaskId, 'amr_task_1');
  assert.equal(accepted.job.acceptedAt, t0 + 200);

  // AMR poll still queued before 2000ms grace elapses is a structural no-op (zero write amplification).
  const earlyPoll = mergeLiveMediaJob(
    'req-audio-1',
    accepted.job,
    { state: 'queued', stage: 'queued' },
    { source: 'amr_poll', nowMs: t0 + 1_200 },
  );
  assert.equal(earlyPoll.changed, false);
  assert.equal(earlyPoll.job, accepted.job);
  assert.equal(earlyPoll.job.updatedAt, t0 + 200);

  // Past 2000ms grace window, plain queued transitions honestly to state='queued', stage='queued'.
  const realQueue = mergeLiveMediaJob(
    'req-audio-1',
    accepted.job,
    { state: 'queued', stage: 'queued' },
    { source: 'amr_poll', nowMs: t0 + 200 + CLOUD_QUEUE_CONFIRM_GRACE_MS },
  );
  assert.equal(realQueue.changed, true);
  assert.equal(realQueue.stageOrStateChanged, true);
  assert.equal(realQueue.job.state, 'queued');
  assert.equal(realQueue.job.stage, 'queued');

  // Explicit concurrency_limit transitions immediately (0ms grace) even on first update.
  const immediateConcurrency = mergeLiveMediaJob(
    'req-vid-1',
    undefined,
    {
      modality: 'video',
      title: 'Intro Cutscene',
      state: 'queued',
      stage: 'queued_busy',
      queueReason: 'concurrency_limit',
      concurrencyLimit: 3,
    },
    { source: 'pilot_progress', nowMs: t0 },
  );
  assert.equal(immediateConcurrency.job.state, 'queued');
  assert.equal(immediateConcurrency.job.stage, 'queued_concurrency');
  assert.equal(immediateConcurrency.job.queueReason, 'concurrency_limit');
  assert.equal(immediateConcurrency.job.concurrencyLimit, 3);

  // Explicit server_busy transitions immediately (0ms grace).
  const immediateBusy = mergeLiveMediaJob(
    'req-vid-2',
    undefined,
    {
      modality: 'video',
      title: 'Outro Cutscene',
      state: 'queued',
      stage: 'queued_busy',
      queueReason: 'server_busy',
    },
    { source: 'amr_poll', nowMs: t0 },
  );
  assert.equal(immediateBusy.job.state, 'queued');
  assert.equal(immediateBusy.job.stage, 'queued_busy');
  assert.equal(immediateBusy.job.queueReason, 'server_busy');

  // Local ModelGateway uses 1500ms grace window.
  const localStart = mergeLiveMediaJob(
    'local-1',
    undefined,
    { modality: 'image', title: 'Sprite', state: 'queued', stage: 'queued' },
    { source: 'gateway_live', nowMs: t0 },
  );
  assert.equal(localStart.job.stage, 'submitting');
  const localBeforeGrace = mergeLiveMediaJob(
    'local-1',
    localStart.job,
    { state: 'queued', stage: 'queued' },
    { source: 'gateway_live', nowMs: t0 + LOCAL_QUEUE_CONFIRM_GRACE_MS - 1 },
  );
  assert.equal(localBeforeGrace.changed, false);
  const localAfterGrace = mergeLiveMediaJob(
    'local-1',
    localStart.job,
    { state: 'queued', stage: 'queued' },
    { source: 'gateway_live', nowMs: t0 + LOCAL_QUEUE_CONFIRM_GRACE_MS },
  );
  assert.equal(localAfterGrace.job.state, 'queued');
  assert.equal(localAfterGrace.job.stage, 'queued');

  // PR 2 forward-compatibility: `{ state: 'queued', stage: 'submitting' }` never emits invalid tuple
  // `{ state: 'queued', stage: 'submitting' }` on fresh jobs or authoritative recovery from `failed`.
  const freshSubmittingQueuedWithinGrace = mergeLiveMediaJob(
    'pr2-fresh-1',
    undefined,
    {
      modality: 'audio',
      title: 'PR2 Fresh Audio',
      remoteTaskId: 'amr_pr2_1',
      state: 'queued',
      stage: 'submitting',
      acceptedAt: t0,
    },
    { source: 'pilot_settled', nowMs: t0 + 500 },
  );
  assert.equal(freshSubmittingQueuedWithinGrace.job.state, 'running');
  assert.equal(freshSubmittingQueuedWithinGrace.job.stage, 'submitting');

  const freshSubmittingQueuedPastGrace = mergeLiveMediaJob(
    'pr2-fresh-2',
    undefined,
    {
      modality: 'audio',
      title: 'PR2 Delayed Audio',
      remoteTaskId: 'amr_pr2_2',
      state: 'queued',
      stage: 'submitting',
      acceptedAt: t0,
    },
    { source: 'pilot_settled', nowMs: t0 + CLOUD_QUEUE_CONFIRM_GRACE_MS + 100 },
  );
  assert.equal(freshSubmittingQueuedPastGrace.job.state, 'queued');
  assert.equal(freshSubmittingQueuedPastGrace.job.stage, 'queued');

  const failedJob = mergeLiveMediaJob(
    'pr2-recover',
    freshSubmittingQueuedWithinGrace.job,
    { state: 'failed', stage: 'failed', errorSummary: 'Transient error' },
    { source: 'pilot_settled', nowMs: t0 + 900 },
  ).job;
  assert.equal(failedJob.state, 'failed');

  const recoveredWithinGrace = mergeLiveMediaJob(
    'pr2-recover',
    failedJob,
    { state: 'queued', stage: 'submitting', attemptNo: 2, remoteTaskId: 'amr_pr2_retry_1' },
    { source: 'pilot_settled', nowMs: t0 + 1_200 },
  );
  assert.equal(recoveredWithinGrace.job.state, 'running');
  assert.equal(recoveredWithinGrace.job.stage, 'submitting');

  const recoveredPastGrace = mergeLiveMediaJob(
    'pr2-recover',
    failedJob,
    {
      state: 'queued',
      stage: 'submitting',
      attemptNo: 2,
      remoteTaskId: 'amr_pr2_retry_2',
      acceptedAt: t0,
    },
    { source: 'pilot_settled', nowMs: t0 + CLOUD_QUEUE_CONFIRM_GRACE_MS + 500 },
  );
  assert.equal(recoveredPastGrace.job.state, 'queued');
  assert.equal(recoveredPastGrace.job.stage, 'queued');
});

test('live-media-state: anti-downgrade, lateral transitions, 3D rig/retarget override, recovery, and no-op suppression', () => {
  const t0 = 1_700_000_000_000;

  const base = mergeLiveMediaJob(
    'job-3d',
    undefined,
    {
      modality: '3d',
      capabilityId: '3d-asset',
      title: 'Hero Mesh',
      remoteTaskId: 'amr_3d_base',
      remoteEndpoint: '3d',
      state: 'running',
      stage: 'base',
      progress: 40,
    },
    { source: 'pilot_progress', nowMs: t0 },
  ).job;

  // Late `started` event never downgrades an active job; metadata enrichment only.
  const lateStarted = mergeLiveMediaJob(
    'job-3d',
    base,
    { requestId: 'req-3d-1', state: 'running', stage: 'submitting', modality: 'image' },
    { source: 'started', nowMs: t0 + 100 },
  );
  assert.equal(lateStarted.changed, true);
  assert.equal(lateStarted.stageOrStateChanged, false);
  assert.equal(lateStarted.job.stage, 'base');
  assert.equal(lateStarted.job.modality, '3d');
  assert.equal(lateStarted.job.requestId, 'req-3d-1');

  // Late plain queued capability_run receipt never downgrades rank >= 1.
  const lateQueued = mergeLiveMediaJob(
    'job-3d',
    lateStarted.job,
    { state: 'queued', stage: 'queued' },
    { source: 'pilot_settled', nowMs: t0 + 5_000 },
  );
  assert.equal(lateQueued.changed, false);
  assert.equal(lateQueued.job.stage, 'base');

  // Generic `amr_poll` `generating` preserves existing specialized 3D `base` stage and enforces monotonic progress.
  const pollBackwardsProgress = mergeLiveMediaJob(
    'job-3d',
    lateStarted.job,
    { state: 'running', stage: 'generating', progress: 20 },
    { source: 'amr_poll', nowMs: t0 + 200 },
  );
  assert.equal(pollBackwardsProgress.changed, false);
  assert.equal(pollBackwardsProgress.job.stage, 'base');
  assert.equal(pollBackwardsProgress.job.progress, 40);

  const pollForwardProgress = mergeLiveMediaJob(
    'job-3d',
    lateStarted.job,
    { state: 'running', stage: 'generating', progress: 65 },
    { source: 'amr_poll', nowMs: t0 + 300 },
  );
  assert.equal(pollForwardProgress.changed, true);
  assert.equal(pollForwardProgress.stageOrStateChanged, false);
  assert.equal(pollForwardProgress.job.stage, 'base');
  assert.equal(pollForwardProgress.job.progress, 65);

  // Authoritative same-rank lateral swap `base <-> reconnecting`.
  const reconnecting = mergeLiveMediaJob(
    'job-3d',
    pollForwardProgress.job,
    { state: 'running', stage: 'reconnecting' },
    { source: 'pilot_progress', nowMs: t0 + 400 },
  );
  assert.equal(reconnecting.job.stage, 'reconnecting');
  const backToBase = mergeLiveMediaJob(
    'job-3d',
    reconnecting.job,
    { state: 'running', stage: 'base' },
    { source: 'pilot_progress', nowMs: t0 + 500 },
  );
  assert.equal(backToBase.job.stage, 'base');

  // Advisory AMR poll marks base step `remote_ready` with remoteCompletedAt.
  const remoteReady = mergeLiveMediaJob(
    'job-3d',
    backToBase.job,
    { state: 'running', stage: 'remote_ready', remoteCompletedAt: t0 + 1_000 },
    { source: 'amr_poll', nowMs: t0 + 1_000 },
  );
  assert.equal(remoteReady.job.stage, 'remote_ready');
  assert.equal(remoteReady.job.remoteCompletedAt, t0 + 1_000);

  // Authoritative Pilot 3D `rig` step with new remoteTaskId overrides advisory `remote_ready` and clears stale remoteCompletedAt.
  const rigStep = mergeLiveMediaJob(
    'job-3d',
    remoteReady.job,
    { state: 'running', stage: 'rig', remoteTaskId: 'amr_3d_rig', progress: 10 },
    { source: 'pilot_progress', nowMs: t0 + 1_500 },
  );
  assert.equal(rigStep.job.stage, 'rig');
  assert.equal(rigStep.job.remoteTaskId, 'amr_3d_rig');
  assert.equal(rigStep.job.remoteCompletedAt, undefined);
  assert.equal(rigStep.job.progress, 10);

  // Retarget advances over rig, then downloading cannot be mutated by advisory amr_poll.
  const retarget = mergeLiveMediaJob(
    'job-3d',
    rigStep.job,
    { state: 'running', stage: 'retarget', remoteTaskId: 'amr_3d_retarget' },
    { source: 'pilot_progress', nowMs: t0 + 2_000 },
  ).job;
  assert.equal(retarget.stage, 'retarget');

  const downloading = mergeLiveMediaJob(
    'job-3d',
    retarget,
    { state: 'running', stage: 'downloading', remoteCompletedAt: t0 + 2_500 },
    { source: 'pilot_progress', nowMs: t0 + 2_600 },
  ).job;
  const ignoredPollOnDownloading = mergeLiveMediaJob(
    'job-3d',
    downloading,
    { state: 'failed', stage: 'failed', errorSummary: 'Transient poll blip' },
    { source: 'amr_poll', nowMs: t0 + 2_700 },
  );
  assert.equal(ignoredPollOnDownloading.changed, false);
  assert.equal(ignoredPollOnDownloading.job.stage, 'downloading');

  // Advisory AMR failure can be overridden by explicit authoritative recovery or settled completion.
  const advisoryFailed = mergeLiveMediaJob(
    'job-recover',
    mergeLiveMediaJob('job-recover', undefined, { modality: 'audio', state: 'running', stage: 'submitting', remoteTaskId: 'amr_a1' }, { source: 'started', nowMs: t0 }).job,
    { state: 'failed', stage: 'failed', remoteCompletedAt: t0 + 900, errorSummary: 'Upstream failed' },
    { source: 'amr_poll', nowMs: t0 + 900 },
  ).job;
  assert.equal(advisoryFailed.state, 'failed');
  assert.equal(advisoryFailed.remoteCompletedAt, t0 + 900);

  // Advisory amr_poll never resurrects a failed job.
  const pollResurrect = mergeLiveMediaJob(
    'job-recover',
    advisoryFailed,
    { state: 'running', stage: 'generating' },
    { source: 'amr_poll', nowMs: t0 + 1_000 },
  );
  assert.equal(pollResurrect.changed, false);

  // Authoritative retry (attemptNo > 1) recovers cleanly.
  const recovered = mergeLiveMediaJob(
    'job-recover',
    advisoryFailed,
    { state: 'running', stage: 'generating', attemptNo: 2, remoteTaskId: 'amr_a2' },
    { source: 'pilot_settled', nowMs: t0 + 1_200 },
  );
  assert.equal(recovered.changed, true);
  assert.equal(recovered.job.state, 'running');
  assert.equal(recovered.job.stage, 'generating');
  assert.equal(recovered.job.errorSummary, undefined);
  assert.equal(recovered.job.finishedAt, undefined);
  assert.equal(recovered.job.remoteCompletedAt, undefined);

  // Explicit lateral transition queued -> queued_concurrency allowed for any source.
  const plainQueued = mergeLiveMediaJob(
    'job-q',
    undefined,
    { modality: 'video', state: 'queued', stage: 'queued', acceptedAt: t0 - 5_000 },
    { source: 'amr_poll', nowMs: t0 },
  ).job;
  assert.equal(plainQueued.stage, 'queued');
  const upgradedQueue = mergeLiveMediaJob(
    'job-q',
    plainQueued,
    { state: 'queued', stage: 'queued_concurrency', queueReason: 'concurrency_limit' },
    { source: 'amr_poll', nowMs: t0 + 500 },
  );
  assert.equal(upgradedQueue.job.stage, 'queued_concurrency');
  assert.equal(upgradedQueue.job.queueReason, 'concurrency_limit');
});

test('OpenDesignModelGateway.observeMediaTask: covers all 5 endpoints, Retry-After on 200 OK, task ID validation, single-shot no-retry, and PR2 fields', async () => {
  const requests: Array<{ url: string; method: string; headers: Record<string, string>; redirect?: RequestRedirect }> = [];
  let responder: (url: string) => Response = () => new Response('{}', { status: 200 });

  const gw = new OpenDesignModelGateway({
    apiUrl: 'https://amr-api.test',
    linkUrl: 'https://amr-link.test',
    internalToken: 'internal-secret-token',
    fetcher: async (url, init) => {
      const headersObj: Record<string, string> = {};
      if (init?.headers && typeof init.headers === 'object' && !Array.isArray(init.headers)) {
        for (const [k, v] of Object.entries(init.headers as Record<string, string>)) {
          headersObj[k.toLowerCase()] = v;
        }
      }
      const urlStr = typeof url === 'string' ? url : url instanceof URL ? url.toString() : url.url;
      requests.push({
        url: urlStr,
        method: init?.method ?? 'GET',
        headers: headersObj,
        redirect: init?.redirect,
      });
      return responder(urlStr);
    },
  });

  const ctx: GatewayCallContext = {
    workspaceId: 'ws-local-1',
    externalWorkspaceId: 'team_ext_1',
    externalUserId: 'auth_u1',
    appUserId: 'app_u1',
    amrWorkspaceMemberId: 'mem_1',
    amrWorkspaceRole: 'member',
    amrWorkspaceLifecycleState: 'active',
  };

  // All 5 endpoints + complex task IDs containing `.`, `:`, `~`, `-`, `_`
  const cases: Array<{ endpoint: GatewayMediaTaskEndpoint; id: string; body: Record<string, unknown>; retryAfter?: string }> = [
    {
      endpoint: 'audio',
      id: 'aud_task.1:v2~abc',
      body: {
        status: 'succeeded',
        created_at: '2026-12-19T08:00:00.000Z',
        started_at: '2026-12-19T08:00:00.500Z',
        completed_at: '2026-12-19T08:00:03.200Z',
      },
    },
    {
      endpoint: 'images',
      id: 'img-task_2',
      body: { status: 'queued', queue_reason: 'concurrency_limit' },
    },
    {
      endpoint: 'videos',
      id: 'vid:task.3',
      body: { status: 'running', phase: 'generating', progress: 42 },
      retryAfter: '4',
    },
    {
      endpoint: '3d',
      id: 'mesh_task-4',
      body: { status: 'running', phase: 'rigging', progress: 70 },
    },
    {
      endpoint: 'worlds',
      id: 'world_task~5',
      body: { status: 'failed', error: { code: 'provider_error', message: 'Upstream renderer crashed', retryable: true } },
    },
  ];

  for (const item of cases) {
    responder = () =>
      new Response(JSON.stringify(item.body), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          ...(item.retryAfter ? { 'Retry-After': item.retryAfter } : {}),
        },
      });
    const observed = await gw.observeMediaTask(ctx, { endpoint: item.endpoint, remoteTaskId: item.id });
    assert.equal(observed.remoteTaskId, item.id);
    if (item.endpoint === 'audio') {
      assert.equal(observed.status, 'succeeded');
      assert.equal(observed.createdAtMs, Date.parse('2026-12-19T08:00:00.000Z'));
      assert.equal(observed.startedAtMs, Date.parse('2026-12-19T08:00:00.500Z'));
      assert.equal(observed.completedAtMs, Date.parse('2026-12-19T08:00:03.200Z'));
    } else if (item.endpoint === 'images') {
      assert.equal(observed.status, 'queued');
      assert.equal(observed.queueReason, 'concurrency_limit');
    } else if (item.endpoint === 'videos') {
      assert.equal(observed.status, 'running');
      assert.equal(observed.stage, 'generating');
      assert.equal(observed.progress, 42);
      assert.equal(observed.retryAfterMs, 4_000, '200 OK Retry-After header must be parsed');
    } else if (item.endpoint === '3d') {
      assert.equal(observed.status, 'running');
      assert.equal(observed.stage, 'rig');
      assert.equal(observed.progress, 70);
    } else if (item.endpoint === 'worlds') {
      assert.equal(observed.status, 'failed');
      assert.equal(observed.errorCode, 'provider_error');
      assert.equal(observed.errorMessage, 'Upstream renderer crashed');
      assert.equal(observed.retryable, true);
    }
  }

  assert.equal(requests.length, 5);
  assert.equal(requests[0]?.url, 'https://amr-api.test/api/v1/media/audio/tasks/aud_task.1%3Av2~abc');
  assert.equal(requests[2]?.url, 'https://amr-api.test/api/v1/media/videos/tasks/vid%3Atask.3');
  assert.equal(requests[4]?.url, 'https://amr-api.test/api/v1/media/worlds/tasks/world_task~5');
  for (const req of requests) {
    assert.equal(req.method, 'GET');
    assert.equal(req.redirect, 'error');
    assert.equal(req.headers['x-internal-token'], 'internal-secret-token');
    assert.equal(req.headers['x-workspace-team-id'], 'team_ext_1');
    assert.equal(req.headers['x-workspace-member-id'], 'mem_1');
    assert.equal(req.headers['x-workspace-role'], 'member');
    assert.equal(req.headers['authorization'], undefined, 'NEVER attach Authorization Bearer on internal AMR calls');
  }

  // Invalid task IDs are rejected before any HTTP call.
  const countBeforeInvalid = requests.length;
  for (const badId of ['', '.', '..', '../secret', 'a/b', 'a?b=1', 'a#frag', '.leadingdot', '-leadingdash']) {
    assert.equal(MEDIA_TASK_ID_PATTERN.test(badId), false);
    await assert.rejects(
      () => gw.observeMediaTask(ctx, { endpoint: 'audio', remoteTaskId: badId }),
      (err: unknown) => err instanceof GatewayError && err.code === 'invalid_request' && err.status === 400,
    );
  }
  assert.equal(requests.length, countBeforeInvalid);

  // Single-shot: 503 fails immediately without 5x internal retries.
  let callsOn503 = 0;
  responder = () => {
    callsOn503 += 1;
    return new Response(JSON.stringify({ error: { code: 'provider_error' } }), {
      status: 503,
      headers: { 'Retry-After': '3' },
    });
  };
  await assert.rejects(
    () => gw.observeMediaTask(ctx, { endpoint: 'audio', remoteTaskId: 'task_503' }),
    (err: unknown) => err instanceof GatewayError && err.status === 503 && err.retryAfterMs === 3_000,
  );
  assert.equal(callsOn503, 1);
});

test('createCloudBridgeMediaObserver: fail-closed cross-workspace guard and 60s per-owner identity cache', async () => {
  let nowMs = 1_700_000_000_000;
  let membershipCalls = 0;
  let lookupCalls = 0;
  const observedCalls: Array<{ ctx: GatewayCallContext; endpoint: GatewayMediaTaskEndpoint; remoteTaskId: string }> = [];

  type MembershipStub = {
    workspace: { externalWorkspaceId: string | null };
    user: { oidcSub: string | null };
  } | null;
  type LookupStub =
    | {
        kind: 'ok';
        data: {
          active: boolean;
          authUserId: string;
          appUserId: string;
          workspace: {
            workspaceId: string;
            workspaceMemberId: string;
            role: 'owner' | 'admin' | 'member';
            lifecycleState: string;
          } | null;
        };
      }
    | { kind: 'inactive'; status: string };

  let currentMembership: MembershipStub = null;
  let currentLookup: LookupStub = { kind: 'inactive', status: 'revoked' };

  const observer = createCloudBridgeMediaObserver({
    authStore: {
      findMembership: async () => {
        membershipCalls += 1;
        return currentMembership as never;
      },
    },
    amrIdentity: {
      lookupIdentity: async () => {
        lookupCalls += 1;
        return currentLookup as never;
      },
    },
    observeMediaTask: async (ctx, input) => {
      observedCalls.push({ ctx, ...input });
      return { remoteTaskId: input.remoteTaskId, status: 'running', stage: 'generating' };
    },
    now: () => nowMs,
  });

  const owner = { workspaceId: 'ws-a', userId: 'user-a' };

  // 1. Missing membership -> null, zero AMR calls.
  currentMembership = null;
  assert.equal(await observer(owner, { endpoint: 'audio', remoteTaskId: 't1' }), null);
  assert.equal(lookupCalls, 0);
  assert.equal(observedCalls.length, 0);

  // 2. Missing externalWorkspaceId -> fail-closed null, NEVER calls lookupIdentity without externalWorkspaceId.
  currentMembership = { workspace: { externalWorkspaceId: '   ' }, user: { oidcSub: 'sub-1' } };
  assert.equal(await observer(owner, { endpoint: 'audio', remoteTaskId: 't1' }), null);
  assert.equal(lookupCalls, 0);

  // 3. Missing oidcSub -> fail-closed null.
  currentMembership = { workspace: { externalWorkspaceId: 'ext-ws-1' }, user: { oidcSub: '' } };
  assert.equal(await observer(owner, { endpoint: 'audio', remoteTaskId: 't1' }), null);
  assert.equal(lookupCalls, 0);

  // 4. Cross-workspace mismatch -> fail-closed null.
  currentMembership = { workspace: { externalWorkspaceId: 'ext-ws-1' }, user: { oidcSub: 'sub-1' } };
  currentLookup = {
    kind: 'ok',
    data: {
      active: true,
      authUserId: 'auth-1',
      appUserId: 'app-1',
      workspace: { workspaceId: 'ext-ws-OTHER', workspaceMemberId: 'mem-1', role: 'member', lifecycleState: 'active' },
    },
  };
  assert.equal(await observer(owner, { endpoint: 'audio', remoteTaskId: 't1' }), null);
  assert.equal(observedCalls.length, 0);

  // 5. Inactive account -> fail-closed null.
  currentLookup = {
    kind: 'ok',
    data: {
      active: false,
      authUserId: 'auth-1',
      appUserId: 'app-1',
      workspace: { workspaceId: 'ext-ws-1', workspaceMemberId: 'mem-1', role: 'member', lifecycleState: 'active' },
    },
  };
  assert.equal(await observer(owner, { endpoint: 'audio', remoteTaskId: 't1' }), null);
  assert.equal(observedCalls.length, 0);

  // 6. Missing workspaceMemberId -> fail-closed null.
  currentLookup = {
    kind: 'ok',
    data: {
      active: true,
      authUserId: 'auth-1',
      appUserId: 'app-1',
      workspace: { workspaceId: 'ext-ws-1', workspaceMemberId: '', role: 'member', lifecycleState: 'active' },
    },
  };
  assert.equal(await observer(owner, { endpoint: 'audio', remoteTaskId: 't1' }), null);
  assert.equal(observedCalls.length, 0);

  // 7. Valid verified identity -> succeeds and caches for 60s across 5 polls.
  const lookupsBeforeValid = lookupCalls;
  const membershipsBeforeValid = membershipCalls;
  currentLookup = {
    kind: 'ok',
    data: {
      active: true,
      authUserId: 'auth-1',
      appUserId: 'app-1',
      workspace: { workspaceId: 'ext-ws-1', workspaceMemberId: 'mem-1', role: 'owner', lifecycleState: 'active' },
    },
  };
  for (let i = 1; i <= 5; i += 1) {
    const res = await observer(owner, { endpoint: 'audio', remoteTaskId: `t-${i}` });
    assert.equal(res?.status, 'running');
  }
  assert.equal(membershipCalls - membershipsBeforeValid, 1);
  assert.equal(lookupCalls - lookupsBeforeValid, 1);
  assert.equal(observedCalls.length, 5);
  assert.equal(observedCalls[0]?.ctx.externalWorkspaceId, 'ext-ws-1');
  assert.equal(observedCalls[0]?.ctx.amrWorkspaceMemberId, 'mem-1');
  assert.equal(observedCalls[0]?.ctx.amrWorkspaceRole, 'owner');
  assert.equal(observedCalls[0]?.ctx.appUserId, 'app-1');

  // After 15s local TTL expires, identity is refreshed once.
  nowMs += CLOUD_MEDIA_OBSERVER_IDENTITY_TTL_MS + 1;
  await observer(owner, { endpoint: 'audio', remoteTaskId: 't-6' });
  assert.equal(lookupCalls - lookupsBeforeValid, 2);
});

test('createPilotMediaTurnObserver: 5 concurrent audio jobs obey concurrency cap=4, emit generating -> remote_ready without wait_all, and handle failed/cancelled', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const startNow = Date.now();
  const batches: Array<readonly ObservedMediaJobEvent[]> = [];
  const taskSteps = new Map<string, number>();
  let inFlight = 0;
  let maxObservedInFlight = 0;
  let pendingResolvers: Array<() => void> = [];

  const observer = createPilotMediaTurnObserver({
    coordinator: createPilotMediaPollCoordinator(),
    maxConcurrency: 4,
    random: () => 0.5,
    onUpdates: updates => {
      batches.push(updates);
    },
    observeTask: async ({ remoteTaskId, signal }) => {
      inFlight += 1;
      maxObservedInFlight = Math.max(maxObservedInFlight, inFlight);
      try {
        await new Promise<void>((resolve, reject) => {
          if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'));
          pendingResolvers.push(resolve);
        });
        const step = (taskSteps.get(remoteTaskId) ?? 0) + 1;
        taskSteps.set(remoteTaskId, step);
        if (remoteTaskId === 'aud-4' && step === 2) {
          return { remoteTaskId, status: 'failed', errorCode: 'provider_error', errorMessage: 'Audio synth failed' };
        }
        if (remoteTaskId === 'aud-5' && step === 2) {
          return { remoteTaskId, status: 'cancelled' };
        }
        if (step === 1) {
          return { remoteTaskId, status: 'running', stage: 'generating' };
        }
        return { remoteTaskId, status: 'succeeded', completedAtMs: startNow + 2_600 };
      } finally {
        inFlight -= 1;
      }
    },
  });

  try {
    for (let i = 1; i <= 5; i += 1) {
      observer.watch({
        jobKey: `job-${i}`,
        remoteTaskId: `aud-${i}`,
        endpoint: 'audio',
        acceptedAt: startNow,
      });
    }

    // First poll fires at 1000ms: only 4 tasks run concurrently; 5th drains immediately after the first sweep.
    t.mock.timers.tick(1_000);
    await flushMicrotasks();
    assert.equal(inFlight, 4, 'Must cap concurrent in-flight AMR GETs at 4');
    assert.equal(maxObservedInFlight, 4);

    // Resolve first 4 tasks -> 1 batched sweep update + 5th task starts immediately.
    const first4 = pendingResolvers.splice(0, 4);
    for (const r of first4) r();
    await flushMicrotasks();
    await flushMicrotasks();
    assert.equal(batches.length, 1);
    assert.equal(batches[0]?.length, 4);
    assert.ok(batches[0]?.every(ev => ev.state === 'running' && ev.stage === 'generating'));
    assert.equal(inFlight, 1, '5th queued task should drain right after batch 1 settles');

    // Resolve 5th task.
    const fifth = pendingResolvers.splice(0, 1);
    for (const r of fifth) r();
    await flushMicrotasks();
    await flushMicrotasks();
    assert.equal(batches.length, 2);
    assert.equal(batches[1]?.[0]?.remoteTaskId, 'aud-5');
    assert.equal(batches[1]?.[0]?.stage, 'generating');

    // Advance 1500ms -> second poll settles all 5 jobs: 3 remote_ready, 1 failed, 1 cancelled.
    t.mock.timers.tick(1_500);
    await flushMicrotasks();
    assert.equal(inFlight, 4);
    for (const r of pendingResolvers.splice(0, 4)) r();
    await flushMicrotasks();
    await flushMicrotasks();
    for (const r of pendingResolvers.splice(0, 1)) r();
    await flushMicrotasks();
    await flushMicrotasks();

    const allEvents = batches.flat();
    for (const id of ['aud-1', 'aud-2', 'aud-3']) {
      const ready = allEvents.find(ev => ev.remoteTaskId === id && ev.stage === 'remote_ready');
      assert.ok(ready, `Expected remote_ready for ${id}`);
      assert.equal(ready.state, 'running');
      assert.equal(ready.remoteCompletedAt, startNow + 2_600);
      assert.equal(ready.exactFromAmr, true);
    }
    const failedEv = allEvents.find(ev => ev.remoteTaskId === 'aud-4' && ev.state === 'failed');
    assert.ok(failedEv);
    assert.equal(failedEv.stage, 'failed');
    assert.equal(failedEv.errorMessage, 'Audio synth failed');
    assert.equal(typeof failedEv.remoteCompletedAt, 'number');

    const cancelledEv = allEvents.find(ev => ev.remoteTaskId === 'aud-5' && ev.stage === 'cancelled');
    assert.ok(cancelledEv);
    assert.equal(cancelledEv.state, 'failed');
    assert.equal(cancelledEv.superseded, true);

    // Every task reached terminal/remote_ready and was automatically unwatched.
    assert.equal(observer.hasTasks(), false);
  } finally {
    observer.stop();
  }
});

test('createPilotMediaTurnObserver: 401/403 disable, 404 stop after 2x, 429/503 backoff + breaker, Retry-After clamp, and stop() abort', async t => {
  // Retry-After clamp for videos/3d/worlds is [2000ms, 8000ms].
  assert.equal(computeMediaPollIntervalMs('videos', 0, 500, () => 0.5), 2_000);
  assert.equal(computeMediaPollIntervalMs('videos', 0, 4_500, () => 0.5), 4_500);
  assert.equal(computeMediaPollIntervalMs('3d', 0, 30_000, () => 0.5), 8_000);
  // Fast endpoints (audio/images) also honor explicit Retry-After, floored to base cadence and capped at 8000ms.
  assert.equal(computeMediaPollIntervalMs('audio', 0, 4_000, () => 0.5), 4_000);
  assert.equal(computeMediaPollIntervalMs('images', 0, 4_000, () => 0.5), 4_000);
  assert.equal(computeMediaPollIntervalMs('audio', 0, 500, () => 0.5), 1_500);
  assert.equal(computeMediaPollIntervalMs('images', 90_000, 2_000, () => 0.5), 5_000);
  assert.equal(computeMediaPollIntervalMs('audio', 0, 30_000, () => 0.5), 8_000);

  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });

  // 1. 401/403 disables observer cleanly with 1 warn log and zero card failures.
  const warnings: string[] = [];
  const emitted401: ObservedMediaJobEvent[] = [];
  const obs401 = createPilotMediaTurnObserver({
    coordinator: createPilotMediaPollCoordinator(),
    warn: msg => warnings.push(msg),
    onUpdates: batch => emitted401.push(...batch),
    observeTask: async () => {
      throw new GatewayError('unauthorized', 'Rejected', { status: 401 });
    },
  });
  obs401.watch({ jobKey: 'j1', remoteTaskId: 't1', endpoint: 'audio' });
  t.mock.timers.tick(1_000);
  await flushMicrotasks();
  assert.equal(obs401.isDisabled(), true);
  assert.equal(obs401.isStopped(), true);
  assert.equal(warnings.length, 1);
  assert.equal(emitted401.length, 0);

  // 2. 404 stops watching that specific task after 2 consecutive 404s without disabling sibling tasks or failing cards.
  let t404Polls = 0;
  let siblingPolls = 0;
  const emitted404: ObservedMediaJobEvent[] = [];
  const obs404 = createPilotMediaTurnObserver({
    coordinator: createPilotMediaPollCoordinator(),
    random: () => 0.5,
    onUpdates: batch => emitted404.push(...batch),
    observeTask: async ({ remoteTaskId }): Promise<ObservedRemoteMediaTask> => {
      if (remoteTaskId === 'missing-task') {
        t404Polls += 1;
        throw new GatewayError('invalid_request', 'Not found', { status: 404 });
      }
      siblingPolls += 1;
      return { remoteTaskId, status: siblingPolls >= 2 ? 'succeeded' : 'running' };
    },
  });
  obs404.watch({ jobKey: 'missing', remoteTaskId: 'missing-task', endpoint: 'audio' });
  obs404.watch({ jobKey: 'healthy', remoteTaskId: 'healthy-task', endpoint: 'audio' });
  t.mock.timers.tick(1_000);
  await flushMicrotasks();
  assert.equal(t404Polls, 1);
  assert.equal(siblingPolls, 1);
  t.mock.timers.tick(1_500);
  await flushMicrotasks();
  assert.equal(t404Polls, 2);
  assert.equal(siblingPolls, 2);
  // After 2nd 404 and sibling succeeded, observer has 0 tasks and never emitted failure for missing-task.
  assert.equal(obs404.hasTasks(), false);
  assert.equal(obs404.isDisabled(), false);
  assert.equal(emitted404.some(ev => ev.jobKey === 'missing'), false);
  assert.equal(emitted404.some(ev => ev.jobKey === 'healthy' && ev.stage === 'remote_ready'), true);
  obs404.stop();

  // 3. 503 exponential backoff trips circuit breaker after 10 consecutive failures.
  let err503Polls = 0;
  const breakerWarnings: string[] = [];
  const obs503 = createPilotMediaTurnObserver({
    coordinator: createPilotMediaPollCoordinator({ circuitThreshold: 20 }),
    warn: msg => breakerWarnings.push(msg),
    onUpdates: () => {},
    observeTask: async () => {
      err503Polls += 1;
      throw new GatewayError('provider_error', 'Unavailable', { status: 503 });
    },
  });
  obs503.watch({ jobKey: 'j503', remoteTaskId: 't503', endpoint: 'audio' });
  for (let i = 0; i < 12; i += 1) {
    t.mock.timers.tick(15_000);
    await flushMicrotasks();
  }
  assert.equal(err503Polls, 10);
  assert.equal(obs503.isDisabled(), true);
  assert.equal(breakerWarnings.length, 1);

  // 4. stop() aborts in-flight fetch immediately.
  let abortedInFlight = false;
  const obsAbort = createPilotMediaTurnObserver({
    coordinator: createPilotMediaPollCoordinator(),
    onUpdates: () => {},
    observeTask: async ({ signal }) =>
      new Promise<ObservedRemoteMediaTask>((_resolve, reject) => {
        signal?.addEventListener('abort', () => {
          abortedInFlight = true;
          reject(new DOMException('Aborted', 'AbortError'));
        }, { once: true });
      }),
  });
  obsAbort.watch({ jobKey: 'j-abort', remoteTaskId: 't-abort', endpoint: 'audio' });
  t.mock.timers.tick(1_000);
  await flushMicrotasks();
  obsAbort.stop();
  await flushMicrotasks();
  assert.equal(abortedInFlight, true);
  assert.equal(obsAbort.hasTasks(), false);

  // 5. Directory binding set & clear roundtrip.
  const fakeDir = '/tmp/opend-7941-observer-binding-test';
  const dummyObserver = async () => null;
  setPilotMediaTaskObserver(fakeDir, dummyObserver);
  assert.equal(getPilotMediaTaskObserver(fakeDir), dummyObserver);
  setPilotMediaTaskObserver(fakeDir, undefined);
  assert.equal(getPilotMediaTaskObserver(fakeDir), undefined);
});
