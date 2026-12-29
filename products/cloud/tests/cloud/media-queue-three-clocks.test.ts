import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import {
  classifyMonetizationGateError,
  CONCURRENCY_GATE_ERROR_CODES,
  CONCURRENCY_LIMIT_ERROR_RE,
} from '../../shared/monetization-gate.ts';
import { SUPER_AGENT_CONCURRENCY_LIMIT_ERROR_RE } from '../../shared/super-agent.ts';
import { jobChannel } from '../../src/infra/redis.ts';
import {
  renderPrometheusMetrics,
  resetMetricsForTests,
  runWithBullMqJobDuration,
} from '../../src/observability/metrics.ts';
import { GatewayError } from '../../src/services/model-gateway.ts';
import {
  createMediaDownloadSemaphore,
  InMemoryMediaQueueCoordinationStore,
  processMediaGenerateJob,
  type PlatformModelGateway,
} from '../../src/workers/media-generate.ts';
import { FakeLibraryFileStore } from './fake-library-store.ts';
import {
  AID,
  createStatefulJobDb,
  JID,
  makeJobRow,
  type MutableJobRow,
  SILENT_LOGGER,
  VID,
  WID,
} from './media-queue-test-helpers.ts';

describe('cloud media three-clock isolation, pacing gate & crash recovery', () => {
  it('recognizes AMR model limits in structured and wrapped concurrency gates', () => {
    const gate = { kind: 'concurrency', reason: 'concurrency_limit' };
    for (const code of ['media_concurrency_limit_exceeded', 'model_limit_exceeded']) {
      assert.deepEqual(classifyMonetizationGateError({ code, status: 429 }), gate);
      assert.deepEqual(classifyMonetizationGateError({ code: 'RATE_LIMITED', message: code }), gate);
    }
    assert.equal(classifyMonetizationGateError({ code: 'provider_concurrency_exceeded', status: 429 }), null);
  });

  it('isolates the three clocks (Phase 1 slot wait -> Phase 2 provider_concurrency_exceeded server_busy -> Phase 3 cooperative polling) and locks queue_ms to pre-submit wait', async () => {
    assert.equal(CONCURRENCY_GATE_ERROR_CODES.has('provider_concurrency_exceeded'), false);
    assert.equal(CONCURRENCY_LIMIT_ERROR_RE.test('provider_concurrency_exceeded'), false);
    assert.equal(SUPER_AGENT_CONCURRENCY_LIMIT_ERROR_RE.test('provider_concurrency_exceeded'), false);

    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-test-three-clocks-'));
    try {
      const pngBytes = await sharp({
        create: { width: 16, height: 16, channels: 4, background: { r: 40, g: 160, b: 120, alpha: 1 } },
      }).png().toBuffer();

      const coordination = new InMemoryMediaQueueCoordinationStore();
      let phase: 'plan_full' | 'supplier_busy' | 'accepted' = 'plan_full';
      let pollTick = 0;
      let promotedCount = 0;
      const delayCalls: number[] = [];
      const progressEvents: Array<Record<string, unknown>> = [];
      const tracked: Array<Record<string, unknown>> = [];

      const gateway: PlatformModelGateway = {
        providerId: 'opendesign',
        async listMediaModels() { return []; },
        async uploadReference() { throw new Error('no references'); },
        async submitTask() {
          if (phase === 'plan_full') {
            throw new GatewayError('video_concurrency_limit_exceeded', 'Plan video slots full', {
              status: 429,
              upstreamCode: 'video_concurrency_limit_exceeded',
              retryable: true,
            });
          }
          if (phase === 'supplier_busy') {
            throw new GatewayError('provider_concurrency_exceeded', 'Upstream supplier saturated', {
              status: 503,
              upstreamCode: 'provider_concurrency_exceeded',
              retryable: true,
            });
          }
          return { remoteTaskId: 'amr_coop_poll_1' };
        },
        async pollTask() {
          pollTick += 1;
          if (pollTick < 3) {
            return { remoteTaskId: 'amr_coop_poll_1', status: 'running' };
          }
          return {
            remoteTaskId: 'amr_coop_poll_1',
            status: 'succeeded',
            outputs: [{ inlineBytes: pngBytes, mimeType: 'image/png', sizeBytes: pngBytes.byteLength }],
          };
        },
        async downloadOutput() { throw new Error('inlineBytes used'); },
      };

      const created25mAgo = new Date(Date.now() - 25 * 60_000);
      const row = makeJobRow({ createdAt: created25mAgo, updatedAt: created25mAgo });
      const db = createStatefulJobDb({ row });

      const runStep = () =>
        processMediaGenerateJob(
          {
            db,
            storage: { putObject: async () => {} } as never,
            library: new FakeLibraryFileStore(),
            eventBus: {
              publish: async (ch, payload) => {
                if (ch === jobChannel(JID)) progressEvents.push(payload as Record<string, unknown>);
                return 1;
              },
              subscribe: async () => async () => {},
            },
            logger: SILENT_LOGGER,
            workerId: 'worker-three-clocks',
            gateway,
            coordination,
            pollIntervalMs: 4_000,
            tmpBaseDir: tmpRoot,
            jitterUnit: () => 0.5,
            promoteToInFlightPriority: async () => { promotedCount += 1; },
            delayJob: async (ms) => { delayCalls.push(ms); },
            cloudTracking: {
              isEnabled: () => true,
              trackGenerationFinished: (_actor: unknown, props: Record<string, unknown>) => {
                tracked.push(props);
                return true;
              },
            } as never,
            probeMedia: async () => ({
              modality: 'image',
              mimeType: 'image/png',
              extension: 'png',
              sizeBytes: pngBytes.byteLength,
              width: 16,
              height: 16,
            }),
          },
          'generate_media',
          { jobId: JID, workspaceId: WID },
        );

      const step1 = await runStep();
      assert.equal(step1.state, 'requeued');
      assert.equal(step1.queueReason, 'concurrency_limit');
      assert.equal(row.inputPayload.__busyRequeueCount, 0, 'Phase 1 must NOT consume Phase 2 retry count');
      assert.equal(row.inputPayload.__serverBusyBudgetMs, 0, 'Phase 1 must NOT consume Phase 2 time budget');
      assert.equal(row.startedAt, null, 'Phase 1 requeue resets startedAt to null');
      assert.ok((await coordination.getConcurrencyCooldownUntil(WID, 'video')) !== null, '12s cooldown armed');

      await coordination.clearConcurrencyCooldown(WID, 'video');
      phase = 'supplier_busy';
      const step2 = await runStep();
      assert.equal(step2.state, 'requeued');
      assert.equal(step2.queueReason, 'server_busy');
      assert.equal(row.inputPayload.__busyRequeueCount, 1);
      assert.ok(Number(row.inputPayload.__serverBusyBudgetMs) > 0);
      assert.equal(row.startedAt, null);

      phase = 'accepted';
      const step3 = await runStep();
      assert.equal(step3.state, 'polling');
      assert.equal(promotedCount, 1, 'must promote BullMQ priority to 0 immediately upon remoteId persistence');
      assert.equal(row.state, 'running', 'sleeping Phase 3 job stays running so UI never flickers to queued');
      assert.equal(row.claimToken, null, 'worker claimToken released during 4s sleep');
      assert.equal(row.workerId, null);
      const startedAfterSubmit = (row as { startedAt: Date | null }).startedAt;
      assert.ok(startedAfterSubmit instanceof Date, 'startedAt locked on slot acquisition');
      const lockedStartedAtMs = startedAfterSubmit.getTime();

      const simulatedPreSubmitStartedAt = new Date(created25mAgo.getTime() + 25 * 60_000);
      row.startedAt = simulatedPreSubmitStartedAt;
      assert.ok(Math.abs(lockedStartedAtMs - simulatedPreSubmitStartedAt.getTime()) < 5_000);

      await coordination.setConcurrencyCooldown(WID, 'video', 12_000);

      const step4 = await runStep();
      assert.equal(step4.state, 'polling');
      assert.equal(row.startedAt?.getTime(), simulatedPreSubmitStartedAt.getTime(), 'poll wakeup preserves startedAt');
      assert.equal(row.claimToken, null);
      assert.ok(row.progress >= 35);

      const step5 = await runStep();
      assert.equal(step5.state, 'completed');
      assert.equal(row.state, 'completed');
      assert.equal(row.claimToken, null);
      assert.equal(await coordination.getConcurrencyCooldownUntil(WID, 'video'), null, 'remote completion clears 12s cooldown');
      assert.equal(tracked.length, 1);
      assert.equal(tracked[0]?.outcome, 'success');
      assert.equal(tracked[0]?.queue_ms, 25 * 60_000, 'queue_ms reflects only pre-submit wait, never Phase 3 poll duration');
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('defers reference uploads behind the 12s pacing gate and fast-fails pre-upload on the 45s workspace+actor+model balance circuit-breaker without cross-workspace or free-model spillover', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-test-pacing-and-balance-'));
    try {
      const pngBytes = await sharp({
        create: { width: 16, height: 16, channels: 4, background: { r: 200, g: 80, b: 40, alpha: 1 } },
      }).png().toBuffer();
      const refSha = createHash('sha256').update(pngBytes).digest('hex');
      const library = new FakeLibraryFileStore();
      const refLoc = await library.put({
        workspaceId: WID,
        assetId: AID,
        versionId: VID,
        filename: 'ref.png',
        contentType: 'image/png',
        body: pngBytes,
      });

      const coordination = new InMemoryMediaQueueCoordinationStore();
      let uploadCalls = 0;
      let submitCalls = 0;
      let nextSubmitBehavior: 'concurrency_429' | 'insufficient_balance' | 'ok' = 'concurrency_429';

      const gateway: PlatformModelGateway = {
        providerId: 'opendesign',
        async listMediaModels() { return []; },
        async uploadReference(_ctx, input) {
          uploadCalls += 1;
          return { remoteAssetId: `ref_asset_${uploadCalls}`, mimeType: input.mimeType } as never;
        },
        async submitTask() {
          submitCalls += 1;
          if (nextSubmitBehavior === 'concurrency_429') {
            throw new GatewayError('tier_limit_exceeded', 'Slots full', {
              status: 429,
              upstreamCode: 'tier_limit_exceeded',
              retryable: true,
            });
          }
          if (nextSubmitBehavior === 'insufficient_balance') {
            throw new GatewayError('insufficient_balance', 'Insufficient wallet balance', {
              status: 402,
              upstreamCode: 'insufficient_balance',
              retryable: false,
            });
          }
          return { remoteTaskId: `amr_ok_${submitCalls}` };
        },
        async pollTask(_ctx, { remoteTaskId }) {
          return {
            remoteTaskId,
            status: 'succeeded',
            outputs: [{ inlineBytes: pngBytes, mimeType: 'image/png', sizeBytes: pngBytes.byteLength }],
          };
        },
        async downloadOutput() { throw new Error('inlineBytes used'); },
      };

      const makeRefPayload = (overrides: Record<string, unknown> = {}) => ({
        modality: 'video',
        mode: 'text-to-video',
        modelId: 'magi-2',
        prompt: 'Motion shot with reference',
        parameters: {},
        assetName: 'Shot Ref',
        accountId: 'user-shared-1',
        appUserId: 'user-shared-1',
        billingRoute: 'platform',
        references: [
          {
            assetId: AID,
            versionId: VID,
            sha256: refSha,
            mimeType: 'image/png',
            role: 'first_frame',
            location: refLoc,
          },
        ],
        ...overrides,
      });

      const runJob = (row: MutableJobRow, targetWorkspaceId = WID) =>
        processMediaGenerateJob(
          {
            db: createStatefulJobDb({ row }),
            storage: { putObject: async () => {}, getObjectBuffer: async () => pngBytes } as never,
            library,
            eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
            logger: SILENT_LOGGER,
            workerId: 'worker-pace-balance',
            gateway,
            coordination,
            pollIntervalMs: 10,
            tmpBaseDir: tmpRoot,
            jitterUnit: () => 0.5,
            delayJob: async () => {},
            probeMedia: async () => ({
              modality: 'image',
              mimeType: 'image/png',
              extension: 'png',
              sizeBytes: pngBytes.byteLength,
              width: 16,
              height: 16,
            }),
          },
          'generate_media',
          { jobId: row.id, workspaceId: targetWorkspaceId },
        );

      const job1 = makeJobRow({ id: '44444444-4444-4444-8444-000000000001', inputPayload: makeRefPayload() });
      const res1 = await runJob(job1);
      assert.equal(res1.state, 'requeued');
      assert.equal(uploadCalls, 1);
      assert.equal(submitCalls, 1);

      const libraryReadsBeforeJob2 = library.trace.filter(t => t.startsWith('read:')).length;
      const job2 = makeJobRow({ id: '44444444-4444-4444-8444-000000000002', inputPayload: makeRefPayload() });
      const res2 = await runJob(job2);
      assert.equal(res2.state, 'requeued');
      assert.equal(res2.queueReason, 'concurrency_limit');
      assert.equal(uploadCalls, 1, '12s pacing gate must make 0 reference upload calls');
      assert.equal(submitCalls, 1, '12s pacing gate must make 0 submitTask calls');
      assert.equal(library.trace.filter(t => t.startsWith('read:')).length, libraryReadsBeforeJob2, '0 Shelf reference reads while paced');

      await coordination.clearConcurrencyCooldown(WID, 'video');
      nextSubmitBehavior = 'insufficient_balance';
      await assert.rejects(runJob(job1), /Insufficient wallet balance/);
      assert.equal(submitCalls, 2);

      await coordination.setConcurrencyCooldown(WID, 'video', 12_000);
      const uploadsBeforeShortCircuit = uploadCalls;
      const submitsBeforeShortCircuit = submitCalls;
      await assert.rejects(runJob(job2), /Insufficient wallet balance/);
      assert.equal(job2.state, 'failed');
      assert.equal(job2.errorCode, 'insufficient_balance');
      assert.equal(uploadCalls, uploadsBeforeShortCircuit, 'short-circuited sibling must upload 0 references');
      assert.equal(submitCalls, submitsBeforeShortCircuit, 'short-circuited sibling must call submitTask 0 times');

      nextSubmitBehavior = 'ok';
      const TEAM_WID = '22222222-2222-4222-8222-222222222222';
      const teamRefLoc = await library.put({
        workspaceId: TEAM_WID,
        assetId: AID,
        versionId: VID,
        filename: 'ref.png',
        contentType: 'image/png',
        body: pngBytes,
      });
      const teamJob = makeJobRow({
        id: '44444444-4444-4444-8444-000000000003',
        workspaceId: TEAM_WID,
        inputPayload: makeRefPayload({
          workspaceType: 'team',
          references: [{ assetId: AID, versionId: VID, sha256: refSha, mimeType: 'image/png', role: 'first_frame', location: teamRefLoc }],
        }),
      });
      const teamRes = await runJob(teamJob, TEAM_WID);
      assert.equal(teamRes.state, 'completed', 'personal workspace balance block must never spill into paid team workspace');

      const liteJob = makeJobRow({
        id: '44444444-4444-4444-8444-000000000004',
        inputPayload: makeRefPayload({ modality: 'image', mode: 'text-to-image', modelId: 'nano-banana-3-lite', references: [] }),
      });
      const liteRes = await runJob(liteJob, WID);
      assert.equal(liteRes.state, 'completed', 'expensive video balance block must not kill cheaper/free-grant image model');

      await coordination.clearConcurrencyCooldown(WID, 'video');
      const teammateJob = makeJobRow({
        id: '44444444-4444-4444-8444-000000000005',
        inputPayload: makeRefPayload({ accountId: 'user-teammate-2', appUserId: 'user-teammate-2', references: [] }),
      });
      const teammateRes = await runJob(teammateJob, WID);
      assert.equal(teammateRes.state, 'completed', 'user-scoped balance block must not kill another workspace member');
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('recovers crashed in-flight jobs via stale claim takeover, fails closed on pre-submit crashes, re-uploads expired references with rotated idempotency keys, bounds concurrent downloads to 5, and skips Prometheus completion samples on yield', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-test-crash-and-semaphore-'));
    try {
      const pngBytes = await sharp({
        create: { width: 16, height: 16, channels: 4, background: { r: 60, g: 90, b: 200, alpha: 1 } },
      }).png().toBuffer();

      let preSubmitCrashCalls = 0;
      const staleDate = new Date(Date.now() - 130_000);
      const crashedPreSubmitRow = makeJobRow({
        state: 'running',
        stage: 'claiming',
        claimToken: '99999999-9999-4999-8999-999999999999',
        workerId: 'dead-pod-a',
        remoteId: null,
        startedAt: staleDate,
        updatedAt: staleDate,
      });
      await assert.rejects(
        processMediaGenerateJob(
          {
            db: createStatefulJobDb({ row: crashedPreSubmitRow }),
            storage: { putObject: async () => {} } as never,
            library: new FakeLibraryFileStore(),
            eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
            logger: SILENT_LOGGER,
            workerId: 'recovery-pod-b',
            staleClaimTimeoutMs: 90_000,
            gateway: {
              providerId: 'opendesign',
              async listMediaModels() { return []; },
              async uploadReference() { throw new Error('unused'); },
              async submitTask() {
                preSubmitCrashCalls += 1;
                return { remoteTaskId: 'must_not_submit' };
              },
              async pollTask() { throw new Error('unused'); },
              async downloadOutput() { throw new Error('unused'); },
            },
            tmpBaseDir: tmpRoot,
          },
          'generate_media',
          { jobId: JID, workspaceId: WID },
        ),
        /Worker interrupted before upstream task confirmation/,
      );
      assert.equal(preSubmitCrashCalls, 0, 'pre-submit crash recovery must call submitTask 0 times');
      assert.equal(crashedPreSubmitRow.state, 'failed');
      assert.equal(crashedPreSubmitRow.errorCode, 'request_state_unknown');
      assert.equal(crashedPreSubmitRow.claimToken, null);

      const crashedInFlightRow = makeJobRow({
        state: 'running',
        stage: 'generating',
        progress: 60,
        claimToken: '99999999-9999-4999-8999-888888888888',
        workerId: 'dead-pod-a',
        remoteId: 'amr_already_billed_1',
        startedAt: staleDate,
        updatedAt: staleDate,
      });
      const recovered = await processMediaGenerateJob(
        {
          db: createStatefulJobDb({ row: crashedInFlightRow }),
          storage: { putObject: async () => {} } as never,
          library: new FakeLibraryFileStore(),
          eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
          logger: SILENT_LOGGER,
          workerId: 'recovery-pod-b',
          staleClaimTimeoutMs: 90_000,
          delayJob: async () => {},
          gateway: {
            providerId: 'opendesign',
            async listMediaModels() { return []; },
            async uploadReference() { throw new Error('unused'); },
            async submitTask() { throw new Error('must never resubmit'); },
            async pollTask(_ctx, { remoteTaskId }) {
              assert.equal(remoteTaskId, 'amr_already_billed_1');
              return {
                remoteTaskId,
                status: 'succeeded',
                outputs: [{ inlineBytes: pngBytes, mimeType: 'image/png', sizeBytes: pngBytes.byteLength }],
              };
            },
            async downloadOutput() { throw new Error('inlineBytes used'); },
          },
          tmpBaseDir: tmpRoot,
          probeMedia: async () => ({
            modality: 'image',
            mimeType: 'image/png',
            extension: 'png',
            sizeBytes: pngBytes.byteLength,
            width: 16,
            height: 16,
          }),
        },
        'generate_media',
        { jobId: JID, workspaceId: WID },
      );
      assert.equal(recovered.state, 'completed');
      assert.equal(crashedInFlightRow.startedAt?.getTime(), staleDate.getTime(), 'crash takeover preserves original startedAt');

      const refSha = createHash('sha256').update(pngBytes).digest('hex');
      const library = new FakeLibraryFileStore();
      const refLoc = await library.put({
        workspaceId: WID,
        assetId: AID,
        versionId: VID,
        filename: 'ref.png',
        contentType: 'image/png',
        body: pngBytes,
      });
      const uploadIdempotencyKeys: string[] = [];
      const submitIdempotencyKeys: string[] = [];
      const expiredRefRow = makeJobRow({
        inputPayload: {
          modality: 'image',
          mode: 'text-to-image',
          modelId: 'nano-banana-3-lite',
          prompt: 'Edit after 50m wait',
          parameters: {},
          assetName: 'Rotated Ref',
          __submitIdempotencyKey: JID,
          __cachedUploadedInputs: [{ remoteAssetId: 'expired_asset_0', role: 'reference' }],
          references: [
            {
              assetId: AID,
              versionId: VID,
              sha256: refSha,
              mimeType: 'image/png',
              role: 'reference',
              location: refLoc,
            },
          ],
        },
      });
      const expiredRes = await processMediaGenerateJob(
        {
          db: createStatefulJobDb({ row: expiredRefRow }),
          storage: { putObject: async () => {}, getObjectBuffer: async () => pngBytes } as never,
          library,
          eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
          logger: SILENT_LOGGER,
          workerId: 'worker-expired-ref',
          delayJob: async () => {},
          gateway: {
            providerId: 'opendesign',
            async listMediaModels() { return []; },
            async uploadReference(_ctx, input) {
              uploadIdempotencyKeys.push(input.idempotencyKey);
              return { remoteAssetId: 'fresh_asset_1', mimeType: input.mimeType } as never;
            },
            async submitTask(ctx, input) {
              submitIdempotencyKeys.push(ctx.idempotencyKey ?? '');
              if (input.inputs[0]?.remoteAssetId === 'expired_asset_0') {
                throw new GatewayError('asset_not_found', 'Reference asset expired', {
                  status: 404,
                  upstreamCode: 'asset_not_found',
                });
              }
              assert.equal(input.inputs[0]?.remoteAssetId, 'fresh_asset_1');
              return { remoteTaskId: 'amr_fresh_submit_1' };
            },
            async pollTask() {
              return {
                remoteTaskId: 'amr_fresh_submit_1',
                status: 'succeeded',
                outputs: [{ inlineBytes: pngBytes, mimeType: 'image/png', sizeBytes: pngBytes.byteLength }],
              };
            },
            async downloadOutput() { throw new Error('inlineBytes used'); },
          },
          tmpBaseDir: tmpRoot,
          probeMedia: async () => ({
            modality: 'image',
            mimeType: 'image/png',
            extension: 'png',
            sizeBytes: pngBytes.byteLength,
            width: 16,
            height: 16,
          }),
        },
        'generate_media',
        { jobId: JID, workspaceId: WID },
      );
      assert.equal(expiredRes.state, 'completed');
      assert.deepEqual(uploadIdempotencyKeys, [`${JID}-upload-g1-0`], 're-upload must rotate upload Idempotency-Key');
      assert.equal(submitIdempotencyKeys.length, 2);
      assert.equal(submitIdempotencyKeys[0], JID);
      assert.notEqual(submitIdempotencyKeys[1], JID, 're-submit with fresh asset must rotate submit Idempotency-Key');

      const sem = createMediaDownloadSemaphore(5);
      let activeDownloads = 0;
      let peakDownloads = 0;
      await Promise.all(
        Array.from({ length: 16 }, () =>
          sem.run(async () => {
            activeDownloads += 1;
            peakDownloads = Math.max(peakDownloads, activeDownloads);
            await new Promise((resolve) => setTimeout(resolve, 8));
            activeDownloads -= 1;
          }),
        ),
      );
      assert.equal(peakDownloads, 5, 'download semaphore must cap concurrent burst persistence at 5');

      resetMetricsForTests();
      const YIELD = Symbol('yield');
      await runWithBullMqJobDuration('media-generate', async () => YIELD, {
        isYieldResult: (r) => r === YIELD,
      });
      const metricsAfterYield = await renderPrometheusMetrics();
      assert.equal(
        /opengame_bullmq_job_duration_seconds_count\{[^}]*queue="media-generate"[^}]*outcome="completed"[^}]*\}/.test(
          metricsAfterYield,
        ),
        false,
        'cooperative yields must not record fake completed histogram samples',
      );
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });
});
