import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { it } from 'node:test';
import { inArray } from 'drizzle-orm';
import { modelPaths, phaseOneCallPath } from '../../gateway/account-paths.ts';
import { externalMediaTools } from '../../shared/external-media-mcp.ts';
import { asInsert } from '../../src/db/helpers.ts';
import { jobs } from '../../src/db/schema/jobs.ts';
import type { Logger } from '../../src/infra/logger.ts';
import { jobChannel } from '../../src/infra/redis.ts';
import { generateDeterministicPng } from '../../src/services/mock-model-adapter.ts';
import { GatewayError } from '../../src/services/model-gateway.ts';
import { InMemoryMediaQueueCoordinationStore, processMediaGenerateJob } from '../../src/workers/media-generate.ts';
import type { createApiFixture as CreateApiFixtureFn } from './api-integration.test.ts';

export function registerMediaQueue100ApiCases(
  createApiFixture: typeof CreateApiFixtureFn,
  silentLogger: Logger,
): void {
  it('rejects invalid media request IDs before enqueueing a generation', async (t) => {
    const { app, queues, gateway } = createApiFixture();
    const enqueue = t.mock.method(queues, 'enqueueMediaGenerate');
    const submit = t.mock.method(gateway, 'submitTask');
    for (const requestId of ['bad\nheader', 'a'.repeat(101), 'job 1', '', '   ', null, 123, {}]) {
      const response = await app.request(modelPaths.generate, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ modality: 'image', model: 'opendesign:mock-image-1', prompt: 'Paper boat', requestId }),
      });
      assert.equal(response.status, 400);
      const body = await response.json() as { code: string; applied: boolean };
      assert.equal(body.code, 'INVALID_ARGUMENT');
      assert.equal(body.applied, false);
    }
    assert.equal(enqueue.mock.callCount(), 0);
    assert.equal(submit.mock.callCount(), 0);
  });

  it('end-to-end admits 100 queued jobs with priorities 1..100, rejects #101 with 429 while allowing paid resume/retry-save recovery, lists all 100 by default, progresses a 25-job batch through 3 plan slots via non-blocking cooperative polling, supports instant sleep-gap cancellation, and resets poll deadline on resume', async (t) => {
    const trackedGenerations: Array<Record<string, unknown>> = [];
    const posthogFetch: typeof fetch = async (_input, init) => {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as {
        batch?: Array<{ event: string; properties: Record<string, unknown> }>;
      };
      for (const item of parsed.batch ?? []) {
        if (item.event === 'generation_finished') {
          trackedGenerations.push(item.properties);
        }
      }
      return Response.json({ status: 1 });
    };
    const { app, db, queues, gateway, config, pgClient, storage, library, eventBus, cloudTracking } = createApiFixture({
      deps: {
        trackingEnv: {
          APP_TRACKING_ENABLED: '1',
          APP_POSTHOG_TOKEN: 'phc_test_e2e_queue_100',
          APP_POSTHOG_HOST: 'https://us.i.posthog.com',
          APP_TRACKING_ENV: 'test',
          APP_TRACKING_TEST_RUN_ID: '44444444-4444-4444-8444-444444444444',
        },
        trackingOptions: { posthogFetch },
      },
    });
    const enqueue = t.mock.method(queues, 'enqueueMediaGenerate');

    // 1. Burst-submit 100 jobs: all 100 succeed with HTTP 202 and fair BullMQ priorities 1..100.
    const submittedIds: string[] = [];
    for (let i = 0; i < 100; i += 1) {
      const res = await app.request(modelPaths.generate, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          modality: 'image',
          model: 'opendesign:mock-image-1',
          prompt: `Batch shot ${i + 1}`,
          requestId: `e2e-batch-100-${i + 1}`,
        }),
      });
      assert.equal(res.status, 202, `job #${i + 1} must be admitted up to 100`);
      const body = (await res.json()) as { job: { id: string } };
      submittedIds.push(body.job.id);
    }
    assert.equal(submittedIds.length, 100);
    assert.equal(enqueue.mock.calls[0]?.arguments[2]?.priority, 1);
    assert.equal(enqueue.mock.calls[49]?.arguments[2]?.priority, 50);
    assert.equal(enqueue.mock.calls[99]?.arguments[2]?.priority, 100);

    // 2. Job #101 hits the 100-active cap -> HTTP 429 + V2 queue rate_limited event.
    const overflowRes = await app.request(modelPaths.generate, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        modality: 'image',
        model: 'opendesign:mock-image-1',
        prompt: 'Overflow shot 101',
        requestId: 'e2e-batch-100-101',
      }),
    });
    assert.equal(overflowRes.status, 429);
    await cloudTracking.flush();
    assert.ok(
      trackedGenerations.some(
        (ev) => ev.outcome === 'failure' && ev.failure_stage === 'queue' && ev.failure_code === 'rate_limited',
      ),
    );

    // 2b. Paid-output recovery (`resume` & `retry-save` for jobs with an existing `remoteId`) remains
    // intentionally exempt from the 100-new-job cap so already-billed assets are never stranded.
    const paidResumeId = randomUUID();
    const paidRetrySaveId = randomUUID();
    await db.insert(jobs).values([
      asInsert(jobs, {
        id: paidResumeId,
        workspaceId: config.DEV_WORKSPACE_ID,
        kind: 'media_generate',
        state: 'failed',
        stage: 'failed',
        remoteId: 'remote_paid_recovery_resume',
        remoteTerminal: false,
        savePending: false,
        requestId: 'e2e-paid-resume-seed',
        idempotencyKey: 'e2e-paid-resume-seed',
        inputPayload: { modality: 'image', model: 'opendesign:mock-image-1', prompt: 'Paid resume' },
      }),
      asInsert(jobs, {
        id: paidRetrySaveId,
        workspaceId: config.DEV_WORKSPACE_ID,
        kind: 'media_generate',
        state: 'failed',
        stage: 'failed',
        remoteId: 'remote_paid_recovery_save',
        remoteTerminal: true,
        savePending: true,
        requestId: 'e2e-paid-retry-save-seed',
        idempotencyKey: 'e2e-paid-retry-save-seed',
        inputPayload: { modality: 'image', model: 'opendesign:mock-image-1', prompt: 'Paid retry save' },
      }),
    ]);
    const paidResumeRes = await app.request(modelPaths.resumeJob(paidResumeId), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId: 'e2e-paid-resume-while-100-full' }),
    });
    assert.equal(paidResumeRes.status, 200, 'resume of already-paid remoteId must succeed even at 100 active jobs');
    const paidRetrySaveRes = await app.request(phaseOneCallPath, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: externalMediaTools[1]!.name,
        arguments: {
          action: 'retry_save',
          jobId: paidRetrySaveId,
          requestId: 'e2e-paid-retry-save-while-100-full',
        },
      }),
    });
    assert.equal(paidRetrySaveRes.status, 200, 'retry-save of already-paid output must succeed even at 100 active jobs');
    const paidRetrySaveBody = (await paidRetrySaveRes.json()) as { isError?: boolean };
    assert.ok(!paidRetrySaveBody.isError, 'retry-save phase1 call must not return an MCP error');
    await db.delete(jobs).where(inArray(jobs.id, [paidResumeId, paidRetrySaveId]));

    // 3. Default `GET /motion-api/models/jobs` (no explicit limit) returns all 100 jobs (no 50-item truncation).
    const listRes = await app.request(modelPaths.jobs);
    assert.equal(listRes.status, 200);
    const listedBody = (await listRes.json()) as { jobs: Array<{ id: string }> };
    assert.equal(listedBody.jobs.length, 100, 'default listJobs must return all 100 queued jobs');

    // 4. Trim #26..#100 via user cancel, leaving a 25-job batch (#1..#25) to run end-to-end against a 3-slot plan cap!
    for (let i = 25; i < 100; i += 1) {
      const cancelTail = await app.request(modelPaths.cancelJob(submittedIds[i]!), { method: 'POST' });
      assert.equal(cancelTail.status, 200);
    }

    const batch25 = submittedIds.slice(0, 25);
    const job2SleepCancelId = batch25[1]!;
    const job3TimeoutResumeId = batch25[2]!;
    const pngBytes = await generateDeterministicPng('e2e-slot-handoff');

    const activeRemoteIds = new Set<string>();
    const pollCounts = new Map<string, number>();
    let peakConcurrentRemote = 0;
    let holdJob3Running = true;

    t.mock.method(gateway, 'submitTask', async (_ctx: unknown, input: { jobId: string }) => {
      if (activeRemoteIds.size >= 3) {
        throw new GatewayError('tier_limit_exceeded', 'Plan 3-slot cap reached', {
          status: 429,
          upstreamCode: 'tier_limit_exceeded',
          retryable: true,
        });
      }
      const remoteTaskId = `remote_${input.jobId}`;
      activeRemoteIds.add(remoteTaskId);
      peakConcurrentRemote = Math.max(peakConcurrentRemote, activeRemoteIds.size);
      return { remoteTaskId };
    });

    t.mock.method(gateway, 'pollTask', async (_ctx: unknown, input: { remoteTaskId: string }) => {
      const prev = pollCounts.get(input.remoteTaskId) ?? 0;
      const next = prev + 1;
      pollCounts.set(input.remoteTaskId, next);
      if (input.remoteTaskId === `remote_${job3TimeoutResumeId}` && holdJob3Running) {
        return { remoteTaskId: input.remoteTaskId, status: 'running' as const };
      }
      if (next === 1) {
        return { remoteTaskId: input.remoteTaskId, status: 'running' as const };
      }
      activeRemoteIds.delete(input.remoteTaskId);
      return {
        remoteTaskId: input.remoteTaskId,
        status: 'succeeded' as const,
        outputs: [{ inlineBytes: pngBytes, mimeType: 'image/png', sizeBytes: pngBytes.byteLength }],
      };
    });

    const coordination = new InMemoryMediaQueueCoordinationStore();
    const runCooperativeTick = (
      id: string,
      maxPollMs = 60_000,
      name: 'generate_media' | 'resume_generation' = 'generate_media',
      remoteId?: string,
    ) =>
      processMediaGenerateJob(
        {
          db,
          storage,
          library,
          eventBus,
          gateway,
          cloudTracking,
          coordination,
          logger: silentLogger,
          workerId: 'worker-e2e-coop',
          pollIntervalMs: 5,
          maxPollMs,
          jitterUnit: () => 0.5,
          delayJob: async () => {},
          generateThumbnailBuffer: async () => null,
        },
        name,
        name === 'resume_generation'
          ? { jobId: id, workspaceId: config.DEV_WORKSPACE_ID, remoteId: remoteId! }
          : { jobId: id, workspaceId: config.DEV_WORKSPACE_ID },
      );

    const tick1 = await runCooperativeTick(batch25[0]!);
    const tick2 = await runCooperativeTick(job2SleepCancelId);
    const tick3 = await runCooperativeTick(job3TimeoutResumeId, 12);
    const tick4 = await runCooperativeTick(batch25[3]!);
    assert.equal(tick1.state, 'polling');
    assert.equal(tick2.state, 'polling');
    assert.equal(tick3.state, 'polling');
    assert.equal(tick4.state, 'requeued');
    assert.equal(tick4.queueReason, 'concurrency_limit');

    const job2RowBeforeCancel = pgClient.rows('jobs').find((r) => r.id === job2SleepCancelId)!;
    assert.equal(job2RowBeforeCancel.state, 'running');
    assert.equal(job2RowBeforeCancel.claim_token, null);
    const backdatedCreated = new Date(Date.now() - 120_000);
    const backdatedStarted = new Date(backdatedCreated.getTime() + 4_000);
    job2RowBeforeCancel.created_at = backdatedCreated;
    job2RowBeforeCancel.started_at = backdatedStarted;

    const sleepCancelRes = await app.request(modelPaths.cancelJob(job2SleepCancelId), {
      method: 'POST',
    });
    assert.equal(sleepCancelRes.status, 200);
    const sleepCancelBody = (await sleepCancelRes.json()) as { job: { state: string } };
    assert.equal(sleepCancelBody.job.state, 'cancelled', 'sleep-gap cancel must settle to cancelled immediately');
    assert.ok(
      eventBus.published.some(
        (ev) =>
          ev.channel === jobChannel(job2SleepCancelId)
          && (ev.payload as { state?: string })?.state === 'cancelled',
      ),
      'sleep-gap cancel must publish terminal cancelled SSE event on jobChannel',
    );
    await cloudTracking.flush();
    const job2CancelTelemetry = trackedGenerations.find((ev) => ev.generation_id === job2SleepCancelId);
    assert.equal(job2CancelTelemetry?.outcome, 'cancelled');
    assert.equal(job2CancelTelemetry?.queue_ms, 4_000, 'sleep-gap cancel must report locked pre-submit queue_ms');
    activeRemoteIds.delete(`remote_${job2SleepCancelId}`);
    const postCancelWake = await runCooperativeTick(job2SleepCancelId);
    assert.equal(postCancelWake.skipped, true);

    await new Promise((resolve) => setTimeout(resolve, 18));
    await assert.rejects(runCooperativeTick(job3TimeoutResumeId, 12), /Upstream media generation timed out/);
    const enqueueCountBeforeResume = enqueue.mock.callCount();
    const resumeHttp = await app.request(modelPaths.resumeJob(job3TimeoutResumeId), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId: 'e2e-resume-after-poll-timeout-1' }),
    });
    assert.equal(resumeHttp.status, 200);
    assert.equal(enqueue.mock.calls[enqueueCountBeforeResume]?.arguments[2]?.priority, 0, 'resume must use green-lane priority 0');
    const resumedDbRow = pgClient.rows('jobs').find((r) => r.id === job3TimeoutResumeId)!;
    assert.equal(resumedDbRow.deadline_at, null, 'resume must clear expired Phase 3 deadlineAt');
    assert.equal(resumedDbRow.claim_token, null, 'resume must clear stale claimToken');

    holdJob3Running = false;
    const resumedPoll1 = await runCooperativeTick(
      job3TimeoutResumeId,
      60_000,
      'resume_generation',
      `remote_${job3TimeoutResumeId}`,
    );
    assert.equal(resumedPoll1.state, 'completed');

    const remaining = new Set(batch25.filter((id) => id !== job2SleepCancelId && id !== job3TimeoutResumeId));
    for (let guard = 0; guard < 120 && remaining.size > 0; guard += 1) {
      await coordination.clearConcurrencyCooldown(config.DEV_WORKSPACE_ID, 'image');
      const pendingIds = Array.from(remaining);
      for (const id of pendingIds) {
        const res = await runCooperativeTick(id);
        if (res.state === 'completed') {
          remaining.delete(id);
        }
      }
    }
    assert.equal(remaining.size, 0, 'all 24 non-cancelled jobs in the 25-job batch must complete');
    assert.ok(peakConcurrentRemote <= 3, `plan 3-slot cap must never be exceeded (peak=${peakConcurrentRemote})`);
    assert.equal(pgClient.rows('asset_versions').length, 24);
    await cloudTracking.flush();
    const completedEvents = trackedGenerations.filter((ev) => ev.outcome === 'success');
    assert.equal(completedEvents.length, 24, 'every completed job emits exactly 1 V2 success event');
  });
}
