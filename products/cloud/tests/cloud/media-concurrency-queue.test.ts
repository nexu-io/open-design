import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import type { Database } from '../../src/db/client.ts';
import { jobs } from '../../src/db/schema/jobs.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { jobChannel } from '../../src/infra/redis.ts';
import {
  classifyGatewayError,
  GatewayError,
} from '../../src/services/model-gateway.ts';
import {
  OpenDesignModelGateway,
  parseGatewayRetryAfterMs,
} from '../../src/services/opendesign-adapter.ts';
import {
  classifyMediaGenerationFailure,
  processMediaGenerateJob,
  type PlatformModelGateway,
} from '../../src/workers/media-generate.ts';
import {
  DEFAULT_QUEUED_CAP_PER_WORKSPACE,
  DEFAULT_RUNNING_CAP_PER_WORKSPACE,
  DEFAULT_VIDEO_BUSY_QUEUE_WINDOW_MS,
  classifyPreSubmitBusyError,
  classifyRemoteTerminalBusyError,
  defaultMaxBusyQueueWindowMs,
  isExpiredCachedReferenceSubmitError,
  resolveQueuedCapPerWorkspace,
  resolveRunningCapPerWorkspace,
} from '../../src/workers/media-queue-policy.ts';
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

describe('cloud media concurrency queueing & zero-double-billing invariants', () => {
  it('keeps account quota codes on 429s and never requeues an uncertain task', () => {
    for (const rawCode of [
      'media_concurrency_limit_exceeded',
      'image_concurrency_limit_exceeded',
      'audio_concurrency_limit_exceeded',
      'model_concurrency_limit_exceeded',
    ]) {
      const error = classifyGatewayError({ rawCode, status: 429 });
      assert.equal(error.code, rawCode);
      assert.equal(classifyPreSubmitBusyError(error).queueReason, 'concurrency_limit');
      assert.equal(classifyRemoteTerminalBusyError(error).queueReason, 'concurrency_limit');
      assert.equal(classifyRemoteTerminalBusyError({ ...error, outcomeUnknown: true }).canRequeue, false);
    }
  });

  it('keeps an explicit unknown outcome ahead of HTTP busy, timeout and expired-reference heuristics', () => {
    for (const rawCode of ['request_state_unknown', 'media_execution_unknown']) {
      for (const status of [404, 408, 410, 429, 504]) {
        const error = classifyGatewayError({ rawCode, status, retryable: true });
        assert.equal(error.code, rawCode);
        assert.equal(error.outcomeUnknown, true);
        const rejected = new GatewayError(error.code, error.message, { ...error, status });
        assert.equal(isExpiredCachedReferenceSubmitError(rejected), false);
        assert.equal(classifyPreSubmitBusyError(rejected).canRequeue, false);
        assert.equal(classifyRemoteTerminalBusyError(error).canRequeue, false);
      }
    }
    assert.equal(classifyGatewayError({ status: 429 }).code, 'rate_limited');
    assert.equal(isExpiredCachedReferenceSubmitError(new GatewayError('asset_expired', undefined, { status: 410 })), true);
  });

  for (const cooperative of [true, false]) {
    it(`holds video progress until acceptance and completes the same task (${cooperative ? 'cooperative' : 'inline'} polls)`, async t => {
      // The inline worker deliberately unrefs the delay between polls.
      const keepAlive = setTimeout(() => {}, 5_000);
      t.after(() => clearTimeout(keepAlive));
      const row = makeJobRow();
      const db = createStatefulJobDb({ row });
      const remoteTaskId = 'awaiting_original';
      const polls: string[] = [];
      let submits = 0;
      const events: unknown[] = [];
      const gateway: PlatformModelGateway = {
        providerId: 'opendesign',
        async listMediaModels() { return []; },
        async uploadReference() { throw new Error('unused'); },
        async submitTask() { submits++; return { remoteTaskId }; },
        async pollTask(_ctx, input) {
          polls.push(input.remoteTaskId);
          switch (polls.length) {
            case 1: return { remoteTaskId, status: 'pending', awaitingConfirmation: true };
            case 2:
            case 4: return { remoteTaskId, status: 'running', awaitingConfirmation: true };
            case 3:
            case 5: return { remoteTaskId, status: 'running' };
            default: return { remoteTaskId, status: 'succeeded', outputs: [{ inlineBytes: Buffer.from('clip') }] };
          }
        },
        async downloadOutput() { throw new Error('unused'); },
      };
      const run = () => processMediaGenerateJob({
        db, gateway, storage: {} as never, logger: SILENT_LOGGER, workerId: 'confirmation-poll',
        library: new FakeLibraryFileStore(),
        generateThumbnailBuffer: async () => null,
        probeMedia: async () => ({ modality: 'video', mimeType: 'video/mp4', extension: 'mp4', sizeBytes: 4 }),
        eventBus: {
          publish: async (channel, payload) => {
            const { stage, progress } = payload as Record<string, unknown>;
            if (channel === jobChannel(JID) && (stage === 'awaiting_confirmation' || stage === 'generating')) {
              events.push([stage, progress, row.stage, row.progress]);
            }
            return 1;
          },
          subscribe: async () => async () => {},
        },
        ...(cooperative ? { delayJob: async () => {} } : {}),
        pollIntervalMs: 1, maxPollMs: 60_000,
      }, 'generate_media', { jobId: JID, workspaceId: WID });
      const expected = [
        ['awaiting_confirmation', 25], ['awaiting_confirmation', 25], ['generating', 30],
        ['awaiting_confirmation', 30], ['generating', 35],
      ];
      if (cooperative) {
        for (const [stage, progress] of expected) {
          const result = await run();
          assert.deepEqual([result.stage, result.progress], [stage, progress]);
          assert.equal(row.claimToken, null);
        }
      }
      assert.equal((await run()).state, 'completed');
      assert.deepEqual(events, expected.map(pair => [...pair, ...pair]));
      assert.equal(row.remoteId, remoteTaskId);
      assert.equal(submits, 1);
      assert.deepEqual(polls, Array(6).fill(remoteTaskId));
    });
  }

  it('ignores confirmation metadata on non-video jobs', async () => {
    const row = makeJobRow();
    Object.assign(row.inputPayload, { modality: 'image', mode: 'text-to-image' });
    const result = await processMediaGenerateJob({
      db: createStatefulJobDb({ row }), storage: {} as never, logger: SILENT_LOGGER, workerId: 'image-poll',
      eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
      delayJob: async () => {},
      gateway: {
        providerId: 'opendesign',
        async listMediaModels() { return []; },
        async uploadReference() { throw new Error('unused'); },
        async submitTask() { return { remoteTaskId: 'image_task' }; },
        async pollTask() { return { remoteTaskId: 'image_task', status: 'pending', awaitingConfirmation: true }; },
        async downloadOutput() { throw new Error('unused'); },
      },
    }, 'generate_media', { jobId: JID, workspaceId: WID });
    assert.equal(result.stage, 'generating');
    assert.equal(result.progress, 30);
  });

  it('checks only the original video ID twice across cooperative wakeups without resetting its deadline', async () => {
    for (const scenario of ['recovered', 'uncertain', 'intermittent', 'later-busy', 'no-time', 'image']) {
      const row = makeJobRow();
      if (scenario === 'image') Object.assign(row.inputPayload, { modality: 'image', mode: 'text-to-image' });
      const db = createStatefulJobDb({ row });
      const remoteTaskId = 'paid_original';
      let submits = 0;
      const polls: string[] = [];
      const gateway: PlatformModelGateway = {
        providerId: 'opendesign',
        async listMediaModels() { return []; },
        async uploadReference() { throw new Error('unused'); },
        async submitTask() { submits++; return { remoteTaskId }; },
        async pollTask(_ctx, input) {
          polls.push(input.remoteTaskId);
          if (scenario === 'recovered' && polls.length === 3) {
            return { remoteTaskId, status: 'succeeded', outputs: [{ inlineBytes: Buffer.from('clip') }] };
          }
          if (scenario === 'later-busy' && polls.length === 3) {
            return { remoteTaskId, status: 'failed', error: classifyGatewayError({ status: 429, retryable: true }) };
          }
          if (scenario === 'intermittent' && polls.length === 2) return { remoteTaskId, status: 'pending' };
          const rawCode = polls.length === 1 ? 'request_state_unknown' : 'media_execution_unknown';
          return { remoteTaskId, status: 'failed', error: classifyGatewayError({ rawCode, status: 429, retryable: true }) };
        },
        async downloadOutput() { throw new Error('unused'); },
      };
      const run = () => processMediaGenerateJob({
        db, gateway, storage: {} as never, logger: SILENT_LOGGER, workerId: 'recheck-video',
        library: new FakeLibraryFileStore(),
        generateThumbnailBuffer: async () => null,
        probeMedia: async () => ({ modality: 'video', mimeType: 'video/mp4', extension: 'mp4', sizeBytes: 4 }),
        eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
        delayJob: async () => {}, pollIntervalMs: 4_000, maxPollMs: scenario === 'no-time' ? 2_000 : 60_000,
      }, 'generate_media', { jobId: JID, workspaceId: WID });
      const shouldRecheck = scenario !== 'no-time' && scenario !== 'image';
      if (shouldRecheck) {
        assert.equal((await run()).stage, 'reconnecting');
        const deadline = row.deadlineAt?.getTime();
        if (scenario === 'intermittent') assert.equal((await run()).stage, 'generating');
        assert.equal((await run()).stage, 'reconnecting');
        assert.equal(row.deadlineAt?.getTime(), deadline);
        assert.equal(row.claimToken, null);
      }
      if (scenario === 'recovered') {
        assert.equal((await run()).state, 'completed');
        assert.equal(row.state, 'completed');
      } else {
        const code = scenario === 'later-busy' ? 'rate_limited' : shouldRecheck ? 'media_execution_unknown' : 'request_state_unknown';
        await assert.rejects(run(), { code });
        assert.equal(row.state, 'failed');
        assert.equal(row.remoteTerminal, scenario === 'later-busy');
      }
      assert.equal(submits, 1);
      assert.deepEqual(polls, Array(scenario === 'intermittent' ? 4 : shouldRecheck ? 3 : 1).fill(remoteTaskId));
      assert.equal(row.remoteId, remoteTaskId);
      assert.equal(row.inputPayload.__submitIdempotencyKey, undefined);
    }
  });

  it('requeues pre-submit 429 concurrency limits without failing, caches uploaded reference IDs across requeues, and tracks terminal settlement once', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-test-concurrency-presubmit-'));
    try {
      const pngBytes = await sharp({
        create: { width: 16, height: 16, channels: 4, background: { r: 20, g: 100, b: 180, alpha: 1 } },
      }).png().toBuffer();

      const library = new FakeLibraryFileStore();
      const refLoc = await library.put({
        workspaceId: WID,
        assetId: AID,
        versionId: VID,
        filename: 'ref.png',
        contentType: 'image/png',
        body: pngBytes,
      });

      let uploadCalls = 0;
      const submittedKeys: string[] = [];
      let shouldThrottleSubmit = true;

      const gateway: PlatformModelGateway = {
        providerId: 'opendesign',
        async listMediaModels() { return []; },
        async uploadReference(_ctx, input) {
          uploadCalls += 1;
          assert.equal(input.bytes.byteLength, pngBytes.byteLength);
          return { remoteAssetId: 'amr_uploaded_ref_1', mimeType: input.mimeType } as never;
        },
        async submitTask(ctx, input) {
          submittedKeys.push(ctx.idempotencyKey ?? '');
          assert.equal(input.requireSignupGrant, true, 'both attempts must use signup grant funding only');
          assert.equal(input.inputs[0]?.remoteAssetId, 'amr_uploaded_ref_1');
          if (shouldThrottleSubmit) {
            throw new GatewayError('tier_limit_exceeded', 'Concurrent plan slots full', {
              status: 429,
              upstreamCode: 'tier_limit_exceeded',
              retryable: true,
              retryAfterMs: 6_000,
            });
          }
          return { remoteTaskId: 'amr_video_task_ok' };
        },
        async pollTask() {
          return {
            remoteTaskId: 'amr_video_task_ok',
            status: 'succeeded',
            outputs: [{ inlineBytes: pngBytes, mimeType: 'image/png', sizeBytes: pngBytes.byteLength }],
          };
        },
        async downloadOutput() { throw new Error('inlineBytes used'); },
      };

      const refSha = createHash('sha256').update(pngBytes).digest('hex');
      const row = makeJobRow({
        inputPayload: {
          modality: 'image',
          mode: 'text-to-image',
          modelId: 'nano-banana-3-lite',
          prompt: 'Hero frame edit',
          requireSignupGrant: true,
          parameters: {},
          assetName: 'Hero Frame',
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
      const db = createStatefulJobDb({
        row,
        refRows: [
          {
            assetId: AID,
            versionId: VID,
            modality: 'image',
            mimeType: 'image/png',
            shelfProjectId: refLoc.projectId,
            shelfPath: refLoc.path,
            shelfEtag: refLoc.etag,
            s3Key: null,
          },
        ],
      });

      const fakeStorage = {
        putObject: async () => {},
        getObjectBuffer: async () => pngBytes,
      };
      const delayCalls: number[] = [];
      const progressEvents: Array<Record<string, unknown>> = [];
      const tracked: Array<Record<string, unknown>> = [];

      const firstWake = await processMediaGenerateJob(
        {
          db,
          storage: fakeStorage as never,
          library,
          eventBus: {
            publish: async (channel, payload) => {
              if (channel === jobChannel(JID)) progressEvents.push(payload as Record<string, unknown>);
              return 1;
            },
            subscribe: async () => async () => {},
          },
          logger: SILENT_LOGGER,
          workerId: 'worker-media-1',
          gateway,
          pollIntervalMs: 1,
          tmpBaseDir: tmpRoot,
          jitterUnit: () => 0,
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

      assert.equal(firstWake.state, 'requeued');
      assert.equal(firstWake.queueReason, 'concurrency_limit');
      assert.equal(row.state, 'queued');
      assert.equal(row.stage, 'queued_busy');
      assert.equal(row.inputPayload.__busyQueueReason, 'concurrency_limit');
      assert.equal(row.inputPayload.__submitIdempotencyKey, JID, 'pre-submit requeue must preserve original Idempotency-Key');
      assert.equal(uploadCalls, 1, 'reference uploaded once during first attempt');
      assert.equal(delayCalls.length, 1);
      assert.equal(delayCalls[0], 6_000);
      assert.equal(tracked.length, 0, 'cooperative requeue must emit zero premature failure telemetry');
      assert.ok(
        progressEvents.some(e => e.state === 'queued' && e.stage === 'queued_busy' && e.queueReason === 'concurrency_limit'),
        'progress stream announces concurrency_limit queue state',
      );

      shouldThrottleSubmit = false;
      const secondWake = await processMediaGenerateJob(
        {
          db,
          storage: fakeStorage as never,
          library,
          eventBus: {
            publish: async (channel, payload) => {
              if (channel === jobChannel(JID)) progressEvents.push(payload as Record<string, unknown>);
              return 1;
            },
            subscribe: async () => async () => {},
          },
          logger: SILENT_LOGGER,
          workerId: 'worker-media-1',
          gateway,
          pollIntervalMs: 1,
          tmpBaseDir: tmpRoot,
          jitterUnit: () => 0,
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

      assert.equal(secondWake.state, 'completed');
      assert.equal(uploadCalls, 1, 'reference upload must NOT be duplicated on requeue wakeup');
      assert.deepEqual(submittedKeys, [JID, JID]);
      assert.equal(tracked.length, 1);
      assert.equal(tracked[0]?.outcome, 'success');
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('requeues AMR two-hop async remote-terminal unpaid concurrency rejections by clearing remoteId and rotating submitIdempotencyKey', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-test-concurrency-twohop-'));
    try {
      const pngBytes = await sharp({
        create: { width: 16, height: 16, channels: 4, background: { r: 90, g: 40, b: 140, alpha: 1 } },
      }).png().toBuffer();

      const submittedKeys: string[] = [];
      let attempt = 0;

      const gateway: PlatformModelGateway = {
        providerId: 'opendesign',
        async listMediaModels() { return []; },
        async uploadReference() { throw new Error('no references'); },
        async submitTask(ctx, input) {
          attempt += 1;
          submittedKeys.push(ctx.idempotencyKey ?? '');
          assert.equal(input.requireSignupGrant, true, 'both attempts must use signup grant funding only');
          return { remoteTaskId: `amr_async_task_${attempt}` };
        },
        async pollTask(_ctx, { remoteTaskId }) {
          if (remoteTaskId === 'amr_async_task_1') {
            return {
              remoteTaskId,
              status: 'failed',
              error: {
                code: 'tier_limit_exceeded',
                upstreamCode: 'video_concurrency_limit_exceeded',
                message: 'Workspace concurrent video limit exceeded (unbilled)',
                retryable: true,
              },
            };
          }
          return {
            remoteTaskId,
            status: 'succeeded',
            outputs: [{ inlineBytes: pngBytes, mimeType: 'image/png', sizeBytes: pngBytes.byteLength }],
          };
        },
        async downloadOutput() { throw new Error('inlineBytes used'); },
      };

      const row = makeJobRow();
      row.inputPayload.requireSignupGrant = true;
      const db = createStatefulJobDb({ row });
      const delayCalls: number[] = [];
      const tracked: Array<Record<string, unknown>> = [];

      const runOnce = () =>
        processMediaGenerateJob(
          {
            db,
            storage: { putObject: async () => {} } as never,
            library: new FakeLibraryFileStore(),
            eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
            logger: SILENT_LOGGER,
            workerId: 'worker-media-2',
            gateway,
            pollIntervalMs: 1,
            tmpBaseDir: tmpRoot,
            busyBaseDelayMs: 5_000,
            jitterUnit: () => 0,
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

      const first = await runOnce();
      assert.equal(first.state, 'requeued');
      assert.equal(first.queueReason, 'concurrency_limit');
      assert.equal(row.remoteId, null, 'terminal unbilled remote task ID must be cleared before requeue');
      assert.notEqual(row.inputPayload.__submitIdempotencyKey, JID, 'rotated Idempotency-Key avoids AMR replaying the dead task');
      assert.equal(tracked.length, 0);

      const second = await runOnce();
      assert.equal(second.state, 'completed');
      assert.equal(submittedKeys.length, 2);
      assert.equal(submittedKeys[0], JID);
      assert.notEqual(submittedKeys[1], JID);
      assert.equal(tracked.length, 1);
      assert.equal(tracked[0]?.outcome, 'success');
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('enforces zero duplicate submissions and zero requeues on outcomeUnknown, timeouts, hard plan/balance gates, model_limit_exceeded, Retry-After > 60s, and save/resume jobs', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-test-money-guards-'));
    try {
      const nonQueueableSubmitErrors: Array<{ label: string; error: Error }> = [
        {
          label: 'outcomeUnknown dropped socket',
          error: new GatewayError('request_state_unknown', 'Socket closed after write', {
            status: 502,
            outcomeUnknown: true,
            retryable: false,
          }),
        },
        {
          label: 'upstream 504 timeout',
          error: new GatewayError('upstream_timeout', 'Gateway timed out', {
            status: 504,
            retryable: true,
          }),
        },
        {
          label: 'DOMException TimeoutError',
          error: Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }),
        },
        {
          label: 'hard plan model exclusion',
          error: new GatewayError('tier_model_not_entitled', 'Model requires Plus plan', {
            status: 403,
            upstreamCode: 'tier_model_not_entitled',
            retryable: false,
          }),
        },
        {
          label: 'insufficient balance',
          error: new GatewayError('insufficient_balance', 'Insufficient credits', {
            status: 402,
            upstreamCode: 'insufficient_balance',
            retryable: false,
          }),
        },
        {
          label: 'multi-hour rolling model quota window on HTTP 429',
          error: new GatewayError('model_limit_exceeded', '5h rolling window exhausted', {
            status: 429,
            upstreamCode: 'model_limit_exceeded',
            retryable: false,
          }),
        },
        {
          label: 'excessive Retry-After > 60s',
          error: new GatewayError('rate_limited', 'Cooldown 90s', {
            status: 429,
            upstreamCode: 'rate_limited',
            retryable: true,
            retryAfterMs: 90_000,
          }),
        },
      ];

      for (const scenario of nonQueueableSubmitErrors) {
        let submitCalls = 0;
        let delayCalls = 0;
        const row = makeJobRow();
        const db = createStatefulJobDb({ row });
        const gateway: PlatformModelGateway = {
          providerId: 'opendesign',
          async listMediaModels() { return []; },
          async uploadReference() { throw new Error('unused'); },
          async submitTask() {
            submitCalls += 1;
            throw scenario.error;
          },
          async pollTask() { throw new Error('must not poll'); },
          async downloadOutput() { throw new Error('must not download'); },
        };

        await assert.rejects(
          processMediaGenerateJob(
            {
              db,
              storage: {} as never,
              library: new FakeLibraryFileStore(),
              eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
              logger: SILENT_LOGGER,
              workerId: 'worker-money-guard',
              gateway,
              pollIntervalMs: 1,
              tmpBaseDir: tmpRoot,
              delayJob: async () => { delayCalls += 1; },
            },
            'generate_media',
            { jobId: JID, workspaceId: WID },
          ),
          `scenario "${scenario.label}" must fail fast instead of queueing`,
        );

        assert.equal(submitCalls, 1, `${scenario.label}: submitTask called exactly once`);
        assert.equal(delayCalls, 0, `${scenario.label}: delayJob must be called 0 times`);
        assert.equal(row.state, 'failed', `${scenario.label}: row settles directly to failed`);
      }

      for (const pollError of [
        { code: 'tier_limit_exceeded', message: 'Ambiguous poll failure', outcomeUnknown: true },
        { code: 'model_limit_exceeded', upstreamCode: 'model_limit_exceeded', message: '5h window reached' },
        { code: 'tier_model_not_entitled', upstreamCode: 'tier_model_not_entitled', message: 'Plan excluded' },
      ]) {
        let submitCalls = 0;
        let delayCalls = 0;
        const row = makeJobRow();
        const db = createStatefulJobDb({ row });
        const gateway: PlatformModelGateway = {
          providerId: 'opendesign',
          async listMediaModels() { return []; },
          async uploadReference() { throw new Error('unused'); },
          async submitTask() {
            submitCalls += 1;
            return { remoteTaskId: 'amr_poll_guard_1' };
          },
          async pollTask() {
            return {
              remoteTaskId: 'amr_poll_guard_1',
              status: 'failed',
              error: pollError,
            };
          },
          async downloadOutput() { throw new Error('unused'); },
        };

        await assert.rejects(
          processMediaGenerateJob(
            {
              db,
              storage: {} as never,
              library: new FakeLibraryFileStore(),
              eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
              logger: SILENT_LOGGER,
              workerId: 'worker-poll-guard',
              gateway,
              pollIntervalMs: 1,
              tmpBaseDir: tmpRoot,
              delayJob: async () => { delayCalls += 1; },
            },
            'generate_media',
            { jobId: JID, workspaceId: WID },
          ),
        );
        assert.equal(submitCalls, 1);
        assert.equal(delayCalls, 0, `poll error ${pollError.code} (outcomeUnknown=${Boolean(pollError.outcomeUnknown)}) must never requeue`);
      }

      for (const jobKind of ['resume_generation', 'retry_save_generation'] as const) {
        let submitCalls = 0;
        let delayCalls = 0;
        const row = makeJobRow({
          remoteId: 'existing_paid_remote_id',
          savePending: jobKind === 'retry_save_generation',
        });
        const db = createStatefulJobDb({ row });
        const gateway: PlatformModelGateway = {
          providerId: 'opendesign',
          async listMediaModels() { return []; },
          async uploadReference() { throw new Error('unused'); },
          async submitTask() {
            submitCalls += 1;
            return { remoteTaskId: 'unexpected_resubmit' };
          },
          async pollTask() {
            return {
              remoteTaskId: 'existing_paid_remote_id',
              status: 'failed',
              error: { code: 'tier_limit_exceeded', upstreamCode: 'tier_limit_exceeded', message: 'Busy' },
            };
          },
          async downloadOutput() { throw new Error('unused'); },
        };

        await assert.rejects(
          processMediaGenerateJob(
            {
              db,
              storage: {} as never,
              library: new FakeLibraryFileStore(),
              eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
              logger: SILENT_LOGGER,
              workerId: 'worker-resume-guard',
              gateway,
              pollIntervalMs: 1,
              tmpBaseDir: tmpRoot,
              delayJob: async () => { delayCalls += 1; },
            },
            jobKind,
            jobKind === 'resume_generation'
              ? { jobId: JID, workspaceId: WID, remoteId: 'existing_paid_remote_id' }
              : { jobId: JID, workspaceId: WID },
          ),
        );
        assert.equal(submitCalls, 0, `${jobKind} must call submitTask 0 times`);
        assert.equal(delayCalls, 0, `${jobKind} must call delayJob 0 times`);
      }
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('honors concurrent user cancellation without resurrecting the job and rolls back cleanly if delayJob throws', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-test-cancel-race-'));
    try {
      const busyGateway: PlatformModelGateway = {
        providerId: 'opendesign',
        async listMediaModels() { return []; },
        async uploadReference() { throw new Error('unused'); },
        async submitTask() {
          throw new GatewayError('tier_limit_exceeded', 'Concurrency full', {
            status: 429,
            upstreamCode: 'tier_limit_exceeded',
            retryable: true,
          });
        },
        async pollTask() { throw new Error('unused'); },
        async downloadOutput() { throw new Error('unused'); },
      };

      const cancelRow = makeJobRow();
      const cancelDb = createStatefulJobDb({ row: cancelRow, concurrentCancelBeforeRequeue: true });
      let delayCalls = 0;
      const trackedCancel: Array<Record<string, unknown>> = [];
      const cancelResult = await processMediaGenerateJob(
        {
          db: cancelDb,
          storage: {} as never,
          library: new FakeLibraryFileStore(),
          eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
          logger: SILENT_LOGGER,
          workerId: 'worker-cancel-race',
          gateway: busyGateway,
          pollIntervalMs: 1,
          tmpBaseDir: tmpRoot,
          delayJob: async () => { delayCalls += 1; },
          cloudTracking: {
            isEnabled: () => true,
            trackGenerationFinished: (_actor: unknown, props: Record<string, unknown>) => {
              trackedCancel.push(props);
              return true;
            },
          } as never,
        },
        'generate_media',
        { jobId: JID, workspaceId: WID },
      );

      assert.equal(cancelResult.state, 'cancelled');
      assert.equal(cancelRow.state, 'cancelled');
      assert.equal(delayCalls, 0, 'cancelled job must never be delayed back into BullMQ');
      assert.equal(trackedCancel.length, 1);
      assert.equal(trackedCancel[0]?.outcome, 'cancelled');

      let postCancelSubmitCalls = 0;
      const skippedRes = await processMediaGenerateJob(
        {
          db: cancelDb,
          storage: {} as never,
          library: new FakeLibraryFileStore(),
          eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
          logger: SILENT_LOGGER,
          workerId: 'worker-cancel-race',
          gateway: {
            ...busyGateway,
            async submitTask() {
              postCancelSubmitCalls += 1;
              return { remoteTaskId: 'must_not_happen' };
            },
          },
          pollIntervalMs: 1,
          tmpBaseDir: tmpRoot,
          delayJob: async () => { delayCalls += 1; },
        },
        'generate_media',
        { jobId: JID, workspaceId: WID },
      );
      assert.equal(skippedRes.skipped, true);
      assert.equal(postCancelSubmitCalls, 0);

      const rollbackRow = makeJobRow();
      const rollbackDb = createStatefulJobDb({ row: rollbackRow });
      await assert.rejects(
        processMediaGenerateJob(
          {
            db: rollbackDb,
            storage: {} as never,
            library: new FakeLibraryFileStore(),
            eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
            logger: SILENT_LOGGER,
            workerId: 'worker-rollback',
            gateway: busyGateway,
            pollIntervalMs: 1,
            tmpBaseDir: tmpRoot,
            delayJob: async () => {
              throw new Error('Redis connection lost during moveToDelayed');
            },
          },
          'generate_media',
          { jobId: JID, workspaceId: WID },
        ),
        /Concurrent|Concurrency full/,
      );
      assert.equal(rollbackRow.state, 'failed', 'failed delayJob must roll back to terminal failed instead of orphaned queued state');
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('splits Queued Cap (100) from active-claim Running Cap (12), yields without burning retries, and anchors wait window to busy start (OPEND-7848 & OPEND-7932)', async () => {
    assert.equal(DEFAULT_QUEUED_CAP_PER_WORKSPACE, 100);
    assert.equal(DEFAULT_RUNNING_CAP_PER_WORKSPACE, 12);
    assert.equal(DEFAULT_VIDEO_BUSY_QUEUE_WINDOW_MS, 75 * 60_000);
    assert.equal(resolveQueuedCapPerWorkspace({}), 100);
    assert.equal(resolveRunningCapPerWorkspace({}), 12);
    assert.equal(defaultMaxBusyQueueWindowMs('video', {}), 75 * 60_000);
    assert.equal(defaultMaxBusyQueueWindowMs('image', {}), 30 * 60_000);
    assert.equal(defaultMaxBusyQueueWindowMs('audio', { APP_MEDIA_BUSY_QUEUE_WINDOW_MS: '1800000' }), 30 * 60_000);
    assert.equal(defaultMaxBusyQueueWindowMs('audio', { APP_MEDIA_BUSY_QUEUE_WINDOW_MS: '120000' }), 120_000);
    assert.equal(resolveQueuedCapPerWorkspace({ APP_MEDIA_QUEUED_CAP_PER_WORKSPACE: '96' }), 96);
    assert.equal(resolveRunningCapPerWorkspace({ APP_MEDIA_RUNNING_CAP_PER_WORKSPACE: '16' }), 16);
    assert.equal(defaultMaxBusyQueueWindowMs('video', { APP_MEDIA_BUSY_QUEUE_WINDOW_MS: '2400000' }), 2_400_000);

    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-running-cap-7848-'));
    try {
      const makeRunningCapDb = (runningCount: number, row: MutableJobRow) => {
        const select = () => {
          const chain = Object.assign(
            Promise.resolve([{ count: runningCount }]),
            {
              from: (): unknown => chain,
              where: (): unknown => chain,
              limit: async () => [{ ...row }],
              for: (): unknown => chain,
            },
          );
          return chain;
        };
        const exec: Record<string, unknown> = {
          execute: async () => [],
          select,
          update: (table: unknown) => ({
            set: (patch: Record<string, unknown>) => ({
              where: () => {
                const apply = () => {
                  if (table !== jobs) return [{ id: row.id }];
                  if (patch.stage === 'claiming' && typeof patch.claimToken === 'string') {
                    Object.assign(row, patch);
                    return [{ ...row }];
                  }
                  if (patch.state === 'queued' && patch.stage === 'queued_busy') {
                    Object.assign(row, patch);
                    return [{ id: row.id }];
                  }
                  if (patch.state === 'failed') {
                    Object.assign(row, patch);
                    return [{ id: row.id }];
                  }
                  return [{ id: row.id }];
                };
                return Object.assign(Promise.resolve().then(apply), { returning: () => Promise.resolve().then(apply) });
              },
            }),
          }),
          transaction: async <T>(fn: (tx: Database) => Promise<T>) => fn(exec as unknown as Database),
        };
        return exec as unknown as Database;
      };

      const rowCap: MutableJobRow = {
        id: JID,
        workspaceId: WID,
        projectId: null,
        state: 'queued',
        stage: 'queued',
        progress: 0,
        claimToken: null,
        workerId: null,
        remoteId: null,
        remoteTerminal: false,
        savePending: false,
        failureStage: null,
        errorCode: null,
        errorMessage: null,
        inputPayload: {
          modality: 'video',
          mode: 'text-to-video',
          modelId: 'kling-2.6',
          prompt: 'Queued 40m ago',
          parameters: {},
          assetName: 'Scene 1',
        },
        resultJson: null,
        createdAt: new Date(Date.now() - 40 * 60_000),
        updatedAt: new Date(),
        deadlineAt: null,
        startedAt: null,
        terminalAt: null,
      };

      let submitCalls = 0;
      const delays: number[] = [];
      const capRes = await processMediaGenerateJob(
        {
          db: makeRunningCapDb(12, rowCap),
          storage: {} as never,
          library: new FakeLibraryFileStore(),
          eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
          logger: SILENT_LOGGER,
          workerId: 'w-cap-1',
          gateway: {
            providerId: 'opendesign',
            async listMediaModels() { return []; },
            async uploadReference() { return { remoteAssetId: 'r' }; },
            async submitTask() { submitCalls += 1; return { remoteTaskId: 'unused' }; },
            async pollTask() { throw new Error('unused'); },
            async downloadOutput() { throw new Error('unused'); },
          },
          pollIntervalMs: 1,
          tmpBaseDir: tmpRoot,
          maxRunningPerWorkspace: 12,
          delayJob: async (ms) => { delays.push(ms); },
          busyBaseDelayMs: 50,
          jitterUnit: () => 0.5,
        },
        'generate_media',
        { jobId: JID, workspaceId: WID },
      );

      assert.equal(submitCalls, 0);
      assert.equal(delays.length, 1);
      assert.equal(capRes.state, 'requeued');
      assert.equal(rowCap.inputPayload.__busyRequeueCount, 0, 'Running Cap yield must not burn upstream busy retries');
      assert.equal(rowCap.inputPayload.__busyQueueReason, 'server_busy');
      assert.equal(typeof rowCap.inputPayload.__busyWindowStartedAt, 'number');

      const rowExpiredWindow: MutableJobRow = {
        ...rowCap,
        id: '55555555-5555-4555-8555-555555555555',
        state: 'queued',
        stage: 'queued_busy',
        claimToken: null,
        inputPayload: {
          modality: 'video',
          mode: 'text-to-video',
          modelId: 'kling-2.6',
          prompt: 'Expired busy window',
          parameters: {},
          assetName: 'Scene 2',
          __busyRequeueCount: 1,
          __busyWindowStartedAt: Date.now() - 76 * 60_000,
        },
      };
      await assert.rejects(
        processMediaGenerateJob(
          {
            db: makeRunningCapDb(12, rowExpiredWindow),
            storage: {} as never,
            library: new FakeLibraryFileStore(),
            eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
            logger: SILENT_LOGGER,
            workerId: 'w-cap-expired',
            gateway: {
              providerId: 'opendesign',
              async listMediaModels() { return []; },
              async uploadReference() { return { remoteAssetId: 'r' }; },
              async submitTask() { return { remoteTaskId: 'unused' }; },
              async pollTask() { throw new Error('unused'); },
              async downloadOutput() { throw new Error('unused'); },
            },
            pollIntervalMs: 1,
            tmpBaseDir: tmpRoot,
            maxRunningPerWorkspace: 12,
            delayJob: async () => {},
          },
          'generate_media',
          { jobId: rowExpiredWindow.id, workspaceId: WID },
        ),
        /running media cap/i,
      );

      const rowDbBusy: MutableJobRow = {
        ...rowCap,
        id: '66666666-6666-4666-8666-666666666666',
        state: 'queued',
        stage: 'queued',
        claimToken: null,
        inputPayload: {
          modality: 'image',
          mode: 'text-to-image',
          modelId: 'seedream-5.5',
          prompt: 'DB transient',
          parameters: {},
          assetName: 'DB Retry',
        },
      };
      const dbDelays: number[] = [];
      const dbBusyRes = await processMediaGenerateJob(
        {
          db: makeRunningCapDb(0, rowDbBusy),
          storage: {} as never,
          library: new FakeLibraryFileStore(),
          eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
          logger: SILENT_LOGGER,
          workerId: 'w-db-busy',
          gateway: {
            providerId: 'opendesign',
            async listMediaModels() { return []; },
            async uploadReference() { return { remoteAssetId: 'r' }; },
            async submitTask() {
              throw new GatewayError('database_unavailable', 'Database temporarily unavailable', {
                status: 503,
                retryable: true,
                retryAfterMs: 6_000,
              });
            },
            async pollTask() { throw new Error('unused'); },
            async downloadOutput() { throw new Error('unused'); },
          },
          pollIntervalMs: 1,
          tmpBaseDir: tmpRoot,
          delayJob: async (ms) => { dbDelays.push(ms); },
          busyBaseDelayMs: 50,
          jitterUnit: () => 0.5,
        },
        'generate_media',
        { jobId: rowDbBusy.id, workspaceId: WID },
      );
      assert.equal(dbBusyRes.state, 'requeued');
      assert.ok(dbDelays[0] >= 6_000, `Expected delay >= Retry-After 6000ms, got ${dbDelays[0]}`);
      assert.equal(rowDbBusy.inputPayload.__busyRequeueCount, 1);
      assert.equal(rowDbBusy.inputPayload.__busyQueueReason, 'server_busy');

      assert.deepEqual(classifyMediaGenerationFailure('DATABASE_UNAVAILABLE', 'upstream'), {
        failureStage: 'upstream',
        failureCode: 'internal_error',
        failureCategory: 'infra',
      });
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('parses Retry-After headers/bodies and preserves model_limit_exceeded on HTTP 429 in OpenDesignModelGateway', async () => {
    assert.equal(parseGatewayRetryAfterMs('12'), 12_000);
    assert.equal(parseGatewayRetryAfterMs('0'), undefined);
    const fixedNow = Date.parse('2026-12-17T12:00:00Z');
    assert.equal(parseGatewayRetryAfterMs('Thu, 17 Dec 2026 12:00:15 GMT', fixedNow), 15_000);

    const rollingWindowErr = classifyGatewayError({
      rawCode: 'model_limit_exceeded',
      status: 429,
      retryable: false,
    });
    assert.equal(rollingWindowErr.code, 'model_limit_exceeded');

    const adapter = new OpenDesignModelGateway({
      apiUrl: 'https://api.opendesign.test',
      linkUrl: 'https://app.opendesign.test',
      internalToken: 'internal-secret',
      fetcher: (async () =>
        new Response(
          JSON.stringify({
            error: {
              code: 'tier_limit_exceeded',
              message: 'Workspace concurrency slots full',
              retryable: true,
            },
          }),
          {
            status: 429,
            headers: {
              'content-type': 'application/json',
              'retry-after': '9',
            },
          },
        )) as never,
    });

    await assert.rejects(
      adapter.submitTask(
        {
          workspaceId: WID,
          externalWorkspaceId: 'ws_ext_1',
          appUserId: 'user-1',
          idempotencyKey: JID,
        },
        {
          jobId: JID,
          modality: 'video',
          mode: 'text-to-video',
          modelId: 'happywan-lite',
          prompt: 'Ocean sunset',
          parameters: {},
          inputs: [],
        },
      ),
      (err: unknown) => {
        assert.ok(err instanceof GatewayError);
        assert.equal(err.code, 'tier_limit_exceeded');
        assert.equal(err.retryAfterMs, 9_000);
        return true;
      },
    );
  });

  it('atomically reserves active-claim Running Cap (12) slots across a 20-job burst without livelock and aligns config names (OPEND-7848 & OPEND-7932)', async () => {
    const defaultCfg = parseConfig({
      NODE_ENV: 'test',
      AUTH_MODE: 'dev',
      MODEL_GATEWAY_MODE: 'mock',
      APP_DEPLOYMENT_MODE: 'cloud',
      SESSION_SECRET: 's'.repeat(32),
      DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/opengame',
      REDIS_URL: 'redis://127.0.0.1:6379',
      S3_BUCKET: 'test-bucket',
    });
    assert.equal(defaultCfg.APP_MEDIA_QUEUED_CAP_PER_WORKSPACE, 100);
    assert.equal(defaultCfg.APP_MEDIA_RUNNING_CAP_PER_WORKSPACE, 12);
    assert.equal(defaultCfg.APP_MEDIA_BUSY_QUEUE_WINDOW_MS, 75 * 60_000);

    const customCfg = parseConfig({
      NODE_ENV: 'test',
      AUTH_MODE: 'dev',
      MODEL_GATEWAY_MODE: 'mock',
      APP_DEPLOYMENT_MODE: 'cloud',
      SESSION_SECRET: 's'.repeat(32),
      DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/opengame',
      REDIS_URL: 'redis://127.0.0.1:6379',
      S3_BUCKET: 'test-bucket',
      APP_MEDIA_QUEUED_CAP_PER_WORKSPACE: '96',
      APP_MEDIA_RUNNING_CAP_PER_WORKSPACE: '16',
      APP_MEDIA_BUSY_QUEUE_WINDOW_MS: '2400000',
    });
    assert.equal(customCfg.APP_MEDIA_QUEUED_CAP_PER_WORKSPACE, 96);
    assert.equal(customCfg.APP_MEDIA_RUNNING_CAP_PER_WORKSPACE, 16);
    assert.equal(customCfg.APP_MEDIA_BUSY_QUEUE_WINDOW_MS, 2_400_000);
    assert.equal(resolveQueuedCapPerWorkspace({ APP_MEDIA_QUEUED_CAP_PER_WORKSPACE: '5000' }), 100);
    assert.equal(resolveRunningCapPerWorkspace({ APP_MEDIA_RUNNING_CAP_PER_WORKSPACE: '200' }), 12);

    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-burst-cap-7848-'));
    try {
      const pngBytes = await sharp({
        create: { width: 8, height: 8, channels: 4, background: { r: 20, g: 40, b: 200, alpha: 1 } },
      }).png().toBuffer();

      const burstRows = new Map<string, MutableJobRow>();
      const stateHistory = new Map<string, string[]>();
      const jobIds: string[] = [];
      for (let i = 0; i < 20; i += 1) {
        const id = `10000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`;
        jobIds.push(id);
        stateHistory.set(id, ['queued']);
        burstRows.set(id, {
          ...makeJobRow({
            id,
            inputPayload: {
              modality: 'image',
              mode: 'text-to-image',
              modelId: 'seedream-5.5',
              prompt: `Burst scene ${i}`,
              parameters: {},
              assetName: `Burst ${i}`,
              caller: 'own_agent',
            },
          }),
        });
      }

      let advisoryLockCalls = 0;
      let peakActiveClaims = 0;
      let lockQueue: Promise<void> = Promise.resolve();
      const withWorkspaceTxLock = async <T>(fn: () => Promise<T>): Promise<T> => {
        const prev = lockQueue;
        let release!: () => void;
        lockQueue = new Promise<void>((resolve) => {
          release = resolve;
        });
        await prev;
        try {
          return await fn();
        } finally {
          release();
        }
      };

      const makeBurstDbForJob = (targetJobId: string): Database => {
        const countActiveClaimsExcludingSelf = (): number => {
          let n = 0;
          for (const entry of burstRows.values()) {
            if (
              entry.workspaceId === WID
              && entry.state === 'running'
              && entry.claimToken !== null
              && entry.id !== targetJobId
            ) {
              n += 1;
            }
          }
          return n;
        };
        const recordState = (row: MutableJobRow, nextState: unknown) => {
          if (typeof nextState === 'string') {
            stateHistory.get(row.id)?.push(nextState);
          }
        };
        const exec: Record<string, unknown> = {
          execute: async () => {
            advisoryLockCalls += 1;
            return [];
          },
          select: () => {
            const target = burstRows.get(targetJobId)!;
            const chain = Object.assign(
              Promise.resolve([{ count: countActiveClaimsExcludingSelf() }]),
              {
                from: (): unknown => chain,
                where: (): unknown => chain,
                limit: async () => [{ ...target }],
                for: (): unknown => chain,
              },
            );
            return chain;
          },
          insert: () => ({
            values: (values: unknown) => {
              const res = Promise.resolve([values]);
              const chain = Object.assign(res, { onConflictDoUpdate: () => chain, returning: () => res });
              return chain;
            },
          }),
          update: (table: unknown) => ({
            set: (values: unknown) => ({
              where: () => {
                const apply = () => {
                  if (table !== jobs) return [{ id: targetJobId }];
                  const row = burstRows.get(targetJobId)!;
                  const patch = values as Record<string, unknown>;
                  if (patch.stage === 'claiming' && typeof patch.claimToken === 'string') {
                    if (row.state !== 'queued' || countActiveClaimsExcludingSelf() >= 12) return [];
                    Object.assign(row, patch);
                    recordState(row, patch.state);
                    const liveClaims = [...burstRows.values()].filter(
                      (r) => r.state === 'running' && r.claimToken !== null,
                    ).length;
                    peakActiveClaims = Math.max(peakActiveClaims, liveClaims);
                    return [{ ...row }];
                  }
                  if (patch.state === 'queued' && patch.stage === 'queued_busy') {
                    if (row.state !== 'queued') return [];
                    Object.assign(row, patch);
                    recordState(row, 'queued_busy');
                    return [{ id: row.id }];
                  }
                  Object.assign(row, patch);
                  recordState(row, patch.state);
                  return [{ id: row.id }];
                };
                const res = Promise.resolve().then(apply);
                return Object.assign(res, { returning: () => res });
              },
            }),
          }),
          transaction: async <T>(fn: (tx: Database) => Promise<T>): Promise<T> =>
            withWorkspaceTxLock(() => fn(exec as unknown as Database)),
        };
        return exec as unknown as Database;
      };

      let submitCount = 0;
      const delayedJobs: string[] = [];
      const burstResults = await Promise.all(
        jobIds.map((jobId, idx) =>
          processMediaGenerateJob(
            {
              db: makeBurstDbForJob(jobId),
              storage: {
                async putObject() {},
                async getObjectStream() { throw new Error('unused'); },
                async deleteObject() {},
                async headObject() { return null; },
              } as never,
              library: new FakeLibraryFileStore(),
              eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
              logger: SILENT_LOGGER,
              workerId: `w-burst-${idx}`,
              gateway: {
                providerId: 'opendesign',
                async listMediaModels() { return []; },
                async uploadReference() { return { remoteAssetId: 'r' }; },
                async submitTask(_ctx, input) {
                  submitCount += 1;
                  await new Promise((resolve) => setTimeout(resolve, 25));
                  return { remoteTaskId: `remote-${input.jobId}` };
                },
                async pollTask(_ctx, input) {
                  return {
                    remoteTaskId: input.remoteTaskId,
                    status: 'succeeded',
                    outputs: [{ downloadUrl: `https://example.test/${input.remoteTaskId}.png`, mimeType: 'image/png', sizeBytes: pngBytes.byteLength }],
                  };
                },
                async downloadOutput() {
                  return new ReadableStream({
                    start(controller) {
                      controller.enqueue(new Uint8Array(pngBytes));
                      controller.close();
                    },
                  });
                },
              },
              pollIntervalMs: 1,
              tmpBaseDir: tmpRoot,
              maxRunningPerWorkspace: 12,
              probeMedia: async () => ({
                modality: 'image',
                mimeType: 'image/png',
                extension: 'png',
                sizeBytes: pngBytes.byteLength,
                width: 8,
                height: 8,
              }),
              generateThumbnailBuffer: async () => pngBytes,
              delayJob: async () => {
                delayedJobs.push(jobId);
              },
              busyBaseDelayMs: 50,
              jitterUnit: () => 0.5,
            },
            'generate_media',
            { jobId, workspaceId: WID },
          ),
        ),
      );

      const claimedOrPolling = burstResults.filter((r) => r.state === 'completed' || r.state === 'polling');
      const requeued = burstResults.filter((r) => r.state === 'requeued');
      assert.equal(advisoryLockCalls, 20);
      assert.equal(claimedOrPolling.length, 12, 'Exactly 12 burst jobs must acquire active-claim slots and submit');
      assert.equal(requeued.length, 8, 'Remaining 8 burst jobs must yield via delayed requeue');
      assert.equal(submitCount, 12);
      assert.equal(delayedJobs.length, 8);
      assert.equal(peakActiveClaims, 12, 'Live active worker claim count must never exceed 12');

      for (const reqResult of requeued) {
        const delayedId = String(reqResult.jobId);
        const transitions = stateHistory.get(delayedId) ?? [];
        assert.equal(
          transitions.includes('running'),
          false,
          `Delayed burst job ${delayedId} must never flip to running before yielding`,
        );
        assert.equal(burstRows.get(delayedId)?.state, 'queued');
        assert.equal(burstRows.get(delayedId)?.stage, 'queued_busy');
      }

      const wakeUpId = String(requeued[0].jobId);
      const wakeRes = await processMediaGenerateJob(
        {
          db: makeBurstDbForJob(wakeUpId),
          storage: {
            async putObject() {},
            async getObjectStream() { throw new Error('unused'); },
            async deleteObject() {},
            async headObject() { return null; },
          } as never,
          library: new FakeLibraryFileStore(),
          eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
          logger: SILENT_LOGGER,
          workerId: 'w-wakeup',
          gateway: {
            providerId: 'opendesign',
            async listMediaModels() { return []; },
            async uploadReference() { return { remoteAssetId: 'r' }; },
            async submitTask(_ctx, input) { return { remoteTaskId: `remote-wake-${input.jobId}` }; },
            async pollTask(_ctx, input) {
              return {
                remoteTaskId: input.remoteTaskId,
                status: 'succeeded',
                outputs: [{ downloadUrl: `https://example.test/${input.remoteTaskId}.png`, mimeType: 'image/png', sizeBytes: pngBytes.byteLength }],
              };
            },
            async downloadOutput() {
              return new ReadableStream({
                start(controller) {
                  controller.enqueue(new Uint8Array(pngBytes));
                  controller.close();
                },
              });
            },
          },
          pollIntervalMs: 1,
          tmpBaseDir: tmpRoot,
          maxRunningPerWorkspace: 12,
          probeMedia: async () => ({
            modality: 'image',
            mimeType: 'image/png',
            extension: 'png',
            sizeBytes: pngBytes.byteLength,
            width: 8,
            height: 8,
          }),
          generateThumbnailBuffer: async () => pngBytes,
          delayJob: async () => { throw new Error('Should not delay when slots are open'); },
        },
        'generate_media',
        { jobId: wakeUpId, workspaceId: WID },
      );
      assert.equal(wakeRes.state, 'completed');
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('starts busy window at first busy yield rather than attempt start when pre-busy upload/polling exceeds window', async (t) => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-test-busy-window-start-'));
    const t0 = 1_700_000_000_000;
    t.mock.timers.enable({ apis: ['Date'], now: t0 });
    try {
      const pngBytes = await sharp({ create: { width: 8, height: 8, channels: 4, background: { r: 10, g: 20, b: 30, alpha: 1 } } }).png().toBuffer();
      const library = new FakeLibraryFileStore();
      const refLoc = await library.put({ workspaceId: WID, assetId: AID, versionId: VID, filename: 'ref.png', contentType: 'image/png', body: pngBytes });
      const refSha = createHash('sha256').update(pngBytes).digest('hex');
      const row = makeJobRow({
        inputPayload: {
          modality: 'video',
          mode: 'text-to-video',
          modelId: 'happywan-lite',
          prompt: 'Long upload and poll before busy error',
          parameters: {},
          assetName: 'Long Video',
          references: [{ assetId: AID, versionId: VID, sha256: refSha, mimeType: 'image/png', role: 'reference', location: refLoc }],
        },
      });
      const db = createStatefulJobDb({
        row,
        refRows: [{ assetId: AID, versionId: VID, modality: 'image', mimeType: 'image/png', shelfProjectId: refLoc.projectId, shelfPath: refLoc.path, shelfEtag: refLoc.etag, s3Key: null }],
      });
      const delays: number[] = [];
      const res = await processMediaGenerateJob(
        {
          db,
          storage: { putObject: async () => {}, getObjectBuffer: async () => pngBytes } as never,
          library,
          eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
          logger: SILENT_LOGGER,
          workerId: 'w-busy-window-start',
          gateway: {
            providerId: 'opendesign',
            async listMediaModels() { return []; },
            async uploadReference() { t.mock.timers.tick(25 * 60_000); return { remoteAssetId: 'amr_ref_slow' }; },
            async submitTask() { return { remoteTaskId: 'amr_video_slow_busy' }; },
            async pollTask() {
              t.mock.timers.tick(6 * 60_000);
              return { remoteTaskId: 'amr_video_slow_busy', status: 'failed', error: { code: 'tier_limit_exceeded', message: 'Upstream slot busy after polling', retryable: true, retryAfterMs: 30_000 } };
            },
            async downloadOutput() { throw new Error('unused'); },
          },
          pollIntervalMs: 1,
          tmpBaseDir: tmpRoot,
          maxBusyQueueWindowMs: 30 * 60_000,
          delayJob: async (ms) => { delays.push(ms); },
          busyBaseDelayMs: 50,
          jitterUnit: () => 0.5,
        },
        'generate_media',
        { jobId: JID, workspaceId: WID },
      );
      const firstYieldAt = t0 + 31 * 60_000;
      assert.equal(res.state, 'requeued');
      assert.equal(res.stage, 'queued_busy');
      assert.equal(delays.length, 1);
      assert.ok(delays[0] >= 30_000);
      assert.equal(row.state, 'queued');
      assert.equal(row.stage, 'queued_busy');
      assert.equal(row.inputPayload.__busyWindowStartedAt, firstYieldAt);
      assert.notEqual(row.inputPayload.__busyWindowStartedAt, t0);
    } finally {
      t.mock.timers.reset();
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });
});

it('tracks the own_agent submission code once on terminal failure and never on a busy requeue', async () => {
  const { httpGatewayError } = await import('../../src/services/amr-error.ts');
  for (const [code, status, category] of [
    ['request_state_unknown', 409, 'infra'],
    ['server_busy', 503, 'upstream'],
  ] as const) {
    const row = makeJobRow();
    const db = createStatefulJobDb({ row });
    const events: Record<string, unknown>[] = [];
    let submits = 0;
    let delays = 0;
    const run = () => processMediaGenerateJob({
      db, storage: {} as never, logger: SILENT_LOGGER, workerId: 'submit-test',
      eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
      delayJob: async () => { delays++; },
      maxBusyRequeues: 1,
      gateway: {
        providerId: 'opendesign',
        async listMediaModels() { return []; },
        async uploadReference() { throw new Error('unused'); },
        async submitTask() {
          submits++;
          throw httpGatewayError(status, { error: { code } });
        },
        async pollTask() { throw new Error('unused'); },
        async downloadOutput() { throw new Error('unused'); },
      },
      cloudTracking: {
        isEnabled: () => true,
        trackGenerationFinished: (_actor: unknown, props: Record<string, unknown>) => {
          events.push(props);
          return true;
        },
      } as never,
    }, 'generate_media', { jobId: JID, workspaceId: WID });
    if (code === 'server_busy') {
      assert.equal((await run()).state, 'requeued');
      assert.equal(events.length, 0);
    }
    await assert.rejects(run);
    assert.equal(submits, status === 409 ? 1 : 2);
    assert.equal(delays, status === 409 ? 0 : 1);
    assert.equal(row.state, 'failed');
    assert.equal(events.length, 1);
    assert.equal(events[0]?.caller, 'own_agent');
    assert.equal(events[0]?.failure_code, code);
    assert.equal(events[0]?.failure_category, category);
    assert.equal(events[0]?.upstream_error_code, code);
  }
});
