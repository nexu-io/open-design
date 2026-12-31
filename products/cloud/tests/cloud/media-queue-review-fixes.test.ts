import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import { resumableJob, type GenerationJob } from '../../shared/gateway.ts';
import { classifyMonetizationGateError } from '../../shared/monetization-gate.ts';
import { SUPER_AGENT_CONCURRENCY_LIMIT_ERROR_RE } from '../../shared/super-agent.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import type { Database } from '../../src/db/client.ts';
import { jobs } from '../../src/db/schema/jobs.ts';
import {
  resumeWorkspaceMediaJob,
  retrySaveWorkspaceMediaJob,
  type MediaJobLifecycleDeps,
} from '../../src/entrypoints/media-job-lifecycle.ts';
import { serializeJob } from '../../src/entrypoints/media-job-response.ts';
import { createLogger } from '../../src/infra/logger.ts';
import { finalizeStalledMediaGenerateRow } from '../../src/services/media-job-telemetry.ts';
import { GATEWAY_ERROR_MESSAGES } from '../../src/services/model-gateway.ts';
import { OpenDesignModelGateway } from '../../src/services/opendesign-adapter.ts';
import {
  createMediaDownloadSemaphore,
  InMemoryMediaQueueCoordinationStore,
  processMediaGenerateJob,
  type MediaGenerateDeps,
} from '../../src/workers/media-generate.ts';
import { DEFAULT_CONCURRENCY_PROBE_TTL_MS } from '../../src/workers/media-queue-coordination.ts';
import { claimMediaJobWithRunningCap } from '../../src/workers/media-queue-policy.ts';
import { FakeLibraryFileStore } from './fake-library-store.ts';

const SILENT_LOGGER = createLogger({ level: 'error', sink: () => {} });
const WID = '11111111-1111-4111-8111-111111111111';
const JID = '22222222-2222-4222-8222-222222222222';
const AID = '33333333-3333-4333-8333-333333333333';
const VID = '44444444-4444-4444-8444-444444444444';

interface StubJobRow {
  id: string;
  workspaceId: string;
  projectId: string | null;
  state: 'queued' | 'running' | 'cancelling' | 'completed' | 'failed' | 'cancelled';
  stage: string | null;
  progress: number;
  claimToken: string | null;
  workerId: string | null;
  remoteId: string | null;
  remoteTerminal: boolean;
  savePending: boolean;
  failureStage: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  inputPayload: Record<string, unknown>;
  resultJson: Record<string, unknown> | null;
  createdAt: Date;
  updatedAt: Date;
  deadlineAt: Date | null;
  startedAt: Date | null;
  terminalAt: Date | null;
}

function makeRow(overrides: Partial<StubJobRow> = {}): StubJobRow {
  const now = new Date();
  return {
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
      modality: 'image',
      mode: 'text-to-image',
      modelId: 'gpt-image-2',
      prompt: 'Review regression test',
      parameters: {},
      assetName: 'Review Asset',
      references: [],
    },
    resultJson: null,
    createdAt: now,
    updatedAt: now,
    deadlineAt: null,
    startedAt: null,
    terminalAt: null,
    ...overrides,
  };
}

function createJobDb(row: StubJobRow, recordedJobPatches?: Array<Record<string, unknown>>): Database {
  const makeSelect = () => {
    const chain = Object.assign(
      Promise.resolve().then(() => [{ ...row }]),
      {
        from: () => chain,
        innerJoin: () => chain,
        leftJoin: () => chain,
        where: () => chain,
        orderBy: () => chain,
        limit: () => chain,
        for: () => chain,
      },
    );
    return chain;
  };
  const exec: Record<string, unknown> = {
    select: () => makeSelect(),
    execute: async () => [],
    insert: () => ({
      values(values: unknown) {
        const res = Promise.resolve([values]);
        return Object.assign(res, { onConflictDoUpdate: () => res, returning: () => res });
      },
    }),
    update: (table: unknown) => ({
      set(values: unknown) {
        const patch = values as Record<string, unknown>;
        const apply = (): unknown[] => {
          if (table !== jobs) return [{ id: row.id }];
          recordedJobPatches?.push({ ...patch });
          if (patch.stage === 'claiming' && typeof patch.claimToken === 'string' && row.state !== 'queued') {
            return [];
          }
          const resolvedPatch = { ...patch };
          if ('updatedAt' in resolvedPatch && !(resolvedPatch.updatedAt instanceof Date)) {
            resolvedPatch.updatedAt = new Date();
          }
          if ('terminalAt' in resolvedPatch && resolvedPatch.terminalAt !== null && !(resolvedPatch.terminalAt instanceof Date)) {
            resolvedPatch.terminalAt = new Date();
          }
          Object.assign(row, resolvedPatch);
          return [{ ...row }];
        };
        let memo: unknown[] | null = null;
        const result = Promise.resolve().then(() => {
          if (memo === null) memo = apply();
          return memo;
        });
        const chain = Object.assign(result, { where: () => chain, returning: () => result });
        return chain;
      },
    }),
    transaction: async <T>(fn: (tx: Database) => Promise<T>): Promise<T> => fn(exec as unknown as Database),
  };
  return exec as unknown as Database;
}

describe('PR #1307 review regression fixes', () => {
  it('requeues OpenDesignModelGateway async provider_concurrency_exceeded when upstream omits retryable, and never triggers plan-upgrade prompts', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-rev-provider-conc-'));
    try {
      const pngBytes = await sharp({
        create: { width: 8, height: 8, channels: 4, background: { r: 20, g: 80, b: 160, alpha: 1 } },
      }).png().toBuffer();

      let pollCount = 0;
      const adapter = new OpenDesignModelGateway({
        apiUrl: 'https://api.example.test',
        linkUrl: 'https://link.example.test',
        fetcher: async (input) => {
          const url = String(input);
          if (url.includes('/v1/media/images/generations') && !url.includes('/tasks/')) {
            return Response.json({ task_id: 'mit_supplier_cap_1' });
          }
          pollCount += 1;
          // Omitted `retryable` field matches real AMR async failure payloads (`model-gateway.test.ts:435`).
          return Response.json({
            status: 'failed',
            error: { code: 'provider_concurrency_exceeded', status: 429 },
          });
        },
      });
      adapter.submitTask = async () => ({ remoteTaskId: 'mit_supplier_cap_1' });

      const row = makeRow();
      const db = createJobDb(row);
      const delays: number[] = [];
      const res = await processMediaGenerateJob(
        {
          db,
          storage: { putObject: async () => {}, getObjectBuffer: async () => pngBytes } as never,
          library: new FakeLibraryFileStore(),
          eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
          logger: SILENT_LOGGER,
          workerId: 'w-rev-1',
          gateway: adapter,
          tmpBaseDir: tmpRoot,
          jitterUnit: () => 0.5,
          delayJob: async (ms) => {
            delays.push(ms);
          },
        },
        'generate_media',
        { jobId: JID, workspaceId: WID },
      );

      assert.equal(pollCount, 1);
      assert.equal(res.state, 'requeued', 'omitted retryable on provider_concurrency_exceeded must still requeue');
      assert.equal(res.queueReason, 'server_busy');
      assert.equal(delays.length, 1);

      const providerMsg = GATEWAY_ERROR_MESSAGES.provider_concurrency_exceeded;
      assert.ok(providerMsg);
      assert.equal(SUPER_AGENT_CONCURRENCY_LIMIT_ERROR_RE.test(providerMsg), false);
      assert.equal(
        classifyMonetizationGateError({
          providerId: 'opendesign',
          code: 'provider_concurrency_exceeded',
          status: 429,
          message: providerMsg,
        }),
        null,
      );
      assert.equal(
        classifyMonetizationGateError({
          providerId: 'account',
          code: 'rate_limited',
          status: 429,
          message: providerMsg,
        }),
        null,
      );
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('transfers download semaphore permits atomically without exceeding limit during dynamic microtask arrivals', async () => {
    const sem = createMediaDownloadSemaphore(1);
    let active = 0;
    let peak = 0;
    let releaseFirst!: () => void;

    const first = sem.run(async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      active -= 1;
    });

    // Waiter #2 queues behind Holder #1.
    const second = sem.run(async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
    });

    await Promise.resolve();
    assert.equal(sem.activeCount, 1);

    // Release #1, then immediately launch dynamic Caller #3 in the very next microtask before #2 finishes resuming.
    releaseFirst();
    const third = Promise.resolve().then(() =>
      sem.run(async () => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setTimeout(resolve, 5));
        active -= 1;
      }),
    );

    await Promise.all([first, second, third]);
    assert.equal(peak, 1, 'atomic permit transfer must never allow dynamic arrivals to exceed 1 permit');
    assert.equal(sem.activeCount, 0);
  });

  it('takes over crashed retry_save_generation jobs instead of leaving paid outputs permanently stuck in running', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-rev-retrysave-'));
    try {
      const pngBytes = await sharp({
        create: { width: 12, height: 12, channels: 4, background: { r: 40, g: 160, b: 90, alpha: 1 } },
      }).png().toBuffer();

      const crashedRow = makeRow({
        state: 'running',
        stage: 'saving',
        progress: 92,
        claimToken: 'crashed-pod-token',
        workerId: 'dead-worker-1',
        remoteId: 'amr_paid_done_1',
        savePending: true,
        updatedAt: new Date(Date.now() - 120_000),
        resultJson: { retrySaveRequestId: 'req-retry-save-1' },
      });
      const patches: Array<Record<string, unknown>> = [];
      const db = createJobDb(crashedRow, patches);
      const library = new FakeLibraryFileStore();

      const res = await processMediaGenerateJob(
        {
          db,
          storage: { putObject: async () => {}, getObjectBuffer: async () => pngBytes } as never,
          library,
          eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
          logger: SILENT_LOGGER,
          workerId: 'rescue-worker-2',
          staleClaimTimeoutMs: 90_000,
          tmpBaseDir: tmpRoot,
          gateway: {
            providerId: 'opendesign',
            async listMediaModels() { return []; },
            async uploadReference() { throw new Error('unused'); },
            async submitTask() { throw new Error('must never re-submit on retry_save'); },
            async pollTask(_ctx, { remoteTaskId }) {
              return {
                remoteTaskId,
                status: 'succeeded',
                outputs: [{ inlineBytes: pngBytes, mimeType: 'image/png', sizeBytes: pngBytes.byteLength }],
              };
            },
            async downloadOutput() { throw new Error('inlineBytes used'); },
          },
          generateThumbnailBuffer: async () => null,
        },
        'retry_save_generation',
        { jobId: JID, workspaceId: WID },
      );

      assert.equal(res.state, 'completed', 'crashed retry_save_generation must be rescued and completed');
      assert.equal(crashedRow.state, 'completed');
      assert.equal(crashedRow.savePending, false);
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('uses a single-flight post-cooldown probe for uncached reference uploads and skips JSONB rewrites on healthy 4s poll yields', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-rev-probe-hot-'));
    try {
      const pngBytes = await sharp({
        create: { width: 10, height: 10, channels: 4, background: { r: 200, g: 120, b: 40, alpha: 1 } },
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

      const makeRefWakeRow = (id: string) =>
        makeRow({
          id,
          state: 'queued',
          stage: 'queued_busy',
          inputPayload: {
            modality: 'image',
            mode: 'text-to-image',
            modelId: 'gpt-image-2',
            prompt: 'Reference edit',
            parameters: {},
            assetName: 'Ref Edit',
            __busyQueueReason: 'concurrency_limit',
            __concurrencyRequeueCount: 1,
            references: [
              { assetId: AID, versionId: VID, sha256: refSha, mimeType: 'image/png', role: 'reference', location: refLoc },
            ],
          },
        });

      const rowA = makeRefWakeRow('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
      const rowB = makeRefWakeRow('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
      const patchesA: Array<Record<string, unknown>> = [];
      const dbA = createJobDb(rowA, patchesA);
      const dbB = createJobDb(rowB);

      let unblockUploadA!: () => void;
      const uploadStartedA = new Promise<void>((resolve) => {
        unblockUploadA = resolve;
      });
      let finishUploadA!: () => void;
      const holdUploadA = new Promise<void>((resolve) => {
        finishUploadA = resolve;
      });

      const makeDeps = (db: Database, patches?: Array<Record<string, unknown>>) => ({
        db,
        storage: { putObject: async () => {}, getObjectBuffer: async () => pngBytes } as never,
        library,
        eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
        logger: SILENT_LOGGER,
        workerId: 'w-probe',
        coordination,
        tmpBaseDir: tmpRoot,
        pollIntervalMs: 50,
        jitterUnit: () => 0.5,
        delayJob: async () => {},
        gateway: {
          providerId: 'opendesign' as const,
          async listMediaModels() { return []; },
          async uploadReference() {
            uploadCalls += 1;
            unblockUploadA();
            await holdUploadA;
            return { remoteAssetId: 'amr_ref_singleflight' };
          },
          async submitTask() {
            return { remoteTaskId: 'amr_running_poll_1' };
          },
          async pollTask() {
            return { remoteTaskId: 'amr_running_poll_1', status: 'running' as const };
          },
          async downloadOutput() { throw new Error('unused'); },
        },
        ...(patches ? {} : {}),
      });

      // Launch Job A (acquires post-cooldown probe and starts uploading reference), while Job B wakes concurrently.
      const promiseA = processMediaGenerateJob(makeDeps(dbA, patchesA), 'generate_media', {
        jobId: rowA.id,
        workspaceId: WID,
      });
      await uploadStartedA;

      const resB = await processMediaGenerateJob(makeDeps(dbB), 'generate_media', {
        jobId: rowB.id,
        workspaceId: WID,
      });
      assert.equal(resB.state, 'requeued', 'concurrent post-cooldown reference job defers behind active probe');
      assert.equal(uploadCalls, 1, 'only the single-flight probe job pulls and uploads the reference asset');

      finishUploadA();
      const resA = await promiseA;
      assert.equal(resA.state, 'polling');

      // Healthy Phase 3 cooperative poll yield must NOT rewrite `inputPayload` JSONB!
      const yieldPatch = patchesA.find((p) => p.state === 'running' && p.stage === 'generating' && p.claimToken === null);
      assert.ok(yieldPatch, 'expected Phase 3 cooperative yield patch');
      assert.equal('inputPayload' in yieldPatch, false, 'healthy 4s poll yield must not rewrite inputPayload JSONB');
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('protects fresh (<60s) unlocked cooperative-poll and resume rows in finalizeStalledMediaGenerateRow while preserving savePending on genuinely stale rows', async () => {
    assert.equal(DEFAULT_CONCURRENCY_PROBE_TTL_MS, 6_000);

    // 1. Fresh Phase 3 cooperative-polling row (`state='running', claimToken=null, updatedAt=now`) must NOT be killed!
    const sleepingPollRow = makeRow({
      state: 'running',
      stage: 'generating',
      progress: 45,
      claimToken: null,
      workerId: null,
      remoteId: 'amr_poll_alive_1',
      updatedAt: new Date(Date.now() - 4_000),
    });
    let publishedForFresh = 0;
    await finalizeStalledMediaGenerateRow({
      db: createJobDb(sleepingPollRow),
      eventBus: { publish: async () => { publishedForFresh += 1; return 1; } },
      jobId: sleepingPollRow.id,
      workspaceId: WID,
      error: new Error('delayed failed callback from prior attempt'),
    });
    assert.equal(sleepingPollRow.state, 'running', 'fresh 4s cooperative-poll sleep gap must never be killed');
    assert.equal(publishedForFresh, 0);

    // 2. Freshly queued `resume` row (`state='queued', stage='resuming', claimToken=null, updatedAt=now`) must NOT be killed!
    const freshResumeRow = makeRow({
      state: 'queued',
      stage: 'resuming',
      claimToken: null,
      remoteId: 'amr_resume_alive_1',
      updatedAt: new Date(Date.now() - 1_000),
    });
    await finalizeStalledMediaGenerateRow({
      db: createJobDb(freshResumeRow),
      eventBus: { publish: async () => { publishedForFresh += 1; return 1; } },
      jobId: freshResumeRow.id,
      workspaceId: WID,
      error: new Error('delayed failed callback from prior attempt'),
    });
    assert.equal(freshResumeRow.state, 'queued', 'freshly enqueued resume row must never be killed');
    assert.equal(publishedForFresh, 0);

    // 3. Genuinely stalled (>60s) save row (`savePending=true, remoteId!=null`) settles to failed WITH savePending=true preserved!
    const stalledSaveRow = makeRow({
      state: 'running',
      stage: 'saving',
      claimToken: 'dead-claim-token',
      workerId: 'dead-worker',
      remoteId: 'amr_paid_completed_1',
      remoteTerminal: true,
      savePending: true,
      updatedAt: new Date(Date.now() - 95_000),
    });
    let publishedStalled = 0;
    await finalizeStalledMediaGenerateRow({
      db: createJobDb(stalledSaveRow),
      eventBus: { publish: async () => { publishedStalled += 1; return 1; } },
      jobId: stalledSaveRow.id,
      workspaceId: WID,
      error: new Error('job stalled more than allowable limit'),
    });
    assert.equal(stalledSaveRow.state, 'failed');
    assert.equal(stalledSaveRow.errorCode, 'WORKER_STALLED');
    assert.equal(stalledSaveRow.savePending, true, 'stalled save row must preserve savePending for retry_save recovery');
    assert.equal(stalledSaveRow.failureStage, 'saving');
    assert.equal(stalledSaveRow.remoteTerminal, true);
    assert.equal(publishedStalled, 1);
  });

  it('publishes the persisted terminal flag for settled and recoverable outcomes', async () => {
    for (const [modality, code, terminal] of [
      ['audio', 'audio_outcome_unknown', true],
      ['audio', 'provider_error', true],
      ['audio', 'invalid_request', true],
      ['audio', 'request_state_unknown', false],
      ['audio', 'media_execution_unknown', false],
      ['image', 'media_execution_unknown', false],
    ] as const) {
      const row = makeRow({
        remoteId: 'original_task',
        inputPayload: { ...makeRow().inputPayload, modality, mode: 'text-to-' + modality,
          modelId: modality === 'audio' ? 'elevenlabs-music-v2' : 'nano-banana-3-lite' },
      });
      const gateway = new OpenDesignModelGateway({
        apiUrl: 'https://api.example.test',
        linkUrl: 'https://link.example.test',
        fetcher: async () => Response.json({ status: 'failed', error: { code } }),
      });
      gateway.submitTask = async () => assert.fail('must poll the original task');
      const flags: unknown[] = [];
      await assert.rejects(() => processMediaGenerateJob({
        db: createJobDb(row), storage: {} as never, library: new FakeLibraryFileStore(),
        eventBus: {
          publish: async (_, event) => {
            if (event && typeof event === 'object' && 'state' in event && event.state === 'failed' && 'remoteTerminal' in event) {
              flags.push(event.remoteTerminal);
            }
            return 1;
          },
          subscribe: async () => async () => {},
        },
        logger: SILENT_LOGGER, workerId: 'poll-original', gateway,
      }, 'generate_media', { jobId: JID, workspaceId: WID }), { code });
      assert.equal(row.remoteTerminal, terminal);
      const job = serializeJob(row as typeof jobs.$inferSelect) as unknown as GenerationJob;
      assert.equal(resumableJob(job), !terminal);
      assert.deepEqual(flags, [row.remoteTerminal]);
    }
  });

  for (const [code, pollStatus] of [
    ['request_state_unknown'], ['media_execution_unknown'], ['audio_outcome_unknown'],
    ['invalid_request', 404], ['invalid_request', 400], ['invalid_request', 422],
  ] as const) {
    const savePending = code === 'audio_outcome_unknown';
    it(`recovers audio after reload via ${savePending ? 'retry_save' : 'resume'} for ${pollStatus ?? code} without resubmitting`, async () => {
      const remoteId = 'original_audio';
      const row = makeRow({
        inputPayload: { ...makeRow().inputPayload, modality: 'audio', mode: 'text-to-audio', modelId: 'elevenlabs-music-v2' },
        ...(savePending ? { remoteId, savePending, stage: 'saving' } : {}),
      });
      let submissions = 0;
      const polls: string[] = [];
      let recovered = false;
      const audio = Buffer.from('synthetic audio');
      const gateway = new OpenDesignModelGateway({
        apiUrl: 'https://api.example.test',
        linkUrl: 'https://link.example.test',
        fetcher: async url => {
          polls.push(String(url));
          if (recovered) return Response.json({ status: 'succeeded', assets: [{ url: 'https://example.test/result.wav' }] });
          if (pollStatus === 404) return new Response(null, { status: pollStatus });
          if (pollStatus) return Response.json({ error: { code: pollStatus === 422 ? 'string_too_long' : code } }, { status: pollStatus });
          return Response.json({ status: 'failed', error: { code, retryable: true } });
        },
      });
      gateway.submitTask = async () => {
        submissions++;
        return { remoteTaskId: remoteId };
      };
      gateway.downloadOutput = async () => new Response(audio).body!;
      const library = new FakeLibraryFileStore();
      const worker: MediaGenerateDeps = {
        db: createJobDb(row), storage: {} as never, library, gateway,
        logger: SILENT_LOGGER, workerId: 'audio-worker', pollIntervalMs: 1,
        eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
        probeMedia: async () => ({ modality: 'audio', mimeType: 'audio/wav', extension: 'wav', sizeBytes: audio.length }),
        generateThumbnailBuffer: async () => null,
      };
      await assert.rejects(
        () => processMediaGenerateJob(worker, savePending ? 'retry_save_generation' : 'generate_media', { jobId: JID, workspaceId: WID }),
        { code },
      );
      const failedReads = polls.length;
      if (pollStatus) assert.ok(failedReads > 1);
      else assert.equal(failedReads, 1);
      assert.equal(resumableJob(serializeJob(row as typeof jobs.$inferSelect) as unknown as GenerationJob), !savePending);
      recovered = true;
      if (savePending) assert.match(row.errorMessage!, /retry saving/i);
      const reloaded = structuredClone(row);
      const job = serializeJob(reloaded as typeof jobs.$inferSelect) as unknown as GenerationJob;
      assert.equal(job.state, 'failed');
      assert.equal(job.remoteId, remoteId);
      assert.equal(job.savePending, savePending);
      assert.equal(resumableJob(job), !savePending);
      if (savePending) {
        assert.match(job.error!, /retry saving/i);
        assert.doesNotMatch(JSON.stringify(job), /generate again/i);
      } else {
        assert.equal(reloaded.remoteTerminal, false);
      }

      const db = createJobDb(reloaded);
      const auth: AuthContext = {
        workspaceId: WID, userId: AID, role: 'editor', scopes: ['media:generate'],
        authMode: 'dev', authMethod: 'session_cookie', entry: 'api',
      };
      const recover = savePending ? retrySaveWorkspaceMediaJob : resumeWorkspaceMediaJob;
      await recover({
        db, eventBus: worker.eventBus, assertOAuthProjectAccess: async () => {},
        queues: { enqueueMediaGenerate: async (name, payload) => {
          assert.equal(name, savePending ? 'retry_save_generation' : 'resume_generation');
          await processMediaGenerateJob({ ...worker, db }, name, payload);
          return { id: JID } as never;
        } },
      }, auth, JID, 'recover-audio');
      assert.equal(reloaded.state, 'completed');
      assert.deepEqual([...library.files.values()].map(file => file.body), [audio]);
      assert.deepEqual(polls, Array(failedReads + 1).fill('https://api.example.test/api/v1/media/audio/tasks/' + remoteId));
      assert.equal(submissions, savePending ? 0 : 1);
    });
  }

  it('replaces stale generation advice when reloading a pending audio save', () => {
    const row = makeRow({
      state: 'failed', remoteId: 'original_audio', inputPayload: { modality: 'audio' }, savePending: true,
      errorCode: 'audio_outcome_unknown', errorMessage: GATEWAY_ERROR_MESSAGES.audio_outcome_unknown,
      resultJson: { error: { code: 'audio_outcome_unknown', message: GATEWAY_ERROR_MESSAGES.audio_outcome_unknown } },
    });
    const job = serializeJob(row as typeof jobs.$inferSelect);
    assert.match(String(job.error), /retry saving/i);
    assert.doesNotMatch(JSON.stringify(job), /generate again/i);
  });

  it('keeps historical unknown audio results terminal across reloads and refuses to enqueue another poll', async () => {
    for (const errorCode of ['audio_outcome_unknown', null]) {
      const row = {
        ...makeRow({
          state: 'failed', remoteId: 'original_audio', inputPayload: { modality: 'audio' },
          errorCode, errorMessage: 'Inspect the original task before retrying.',
          resultJson: { error: { code: 'audio_outcome_unknown', outcomeUnknown: true } },
        }),
        kind: 'media_generate' as const,
      };
      const deps: MediaJobLifecycleDeps = {
        db: createJobDb(row),
        queues: { enqueueMediaGenerate: async () => assert.fail('must not enqueue') },
        eventBus: { publish: async () => assert.fail('must not publish') },
        assertOAuthProjectAccess: async () => {},
      };
      const auth: AuthContext = {
        workspaceId: WID, userId: AID, role: 'editor', scopes: ['media:generate'],
        authMode: 'dev', authMethod: 'session_cookie', entry: 'api',
      };
      for (let read = 0; read < 2; read++) {
        const job = serializeJob(structuredClone(row) as typeof jobs.$inferSelect);
        assert.equal(job.remoteTerminal, true);
        assert.equal(job.retryable, false);
        assert.equal(job.error, GATEWAY_ERROR_MESSAGES.audio_outcome_unknown);
        await assert.rejects(() => resumeWorkspaceMediaJob(deps, auth, row.id, 'resume-audio'), { status: 409 });
        assert.equal(row.state, 'failed');
      }
      row.state = 'running';
      assert.equal(serializeJob(row as typeof jobs.$inferSelect).remoteTerminal, false);
    }
  });

  it('rolls back PG state to failed when resumeWorkspaceMediaJob fails to enqueue in BullMQ so retry succeeds', async () => {
    const failedRemoteRow = {
      ...makeRow({
        state: 'failed',
        stage: 'failed',
        failureStage: 'generating',
        remoteId: 'amr_resume_target_1',
        inputPayload: { modality: 'audio' },
        remoteTerminal: false,
        savePending: false,
        errorCode: 'SERVICE_UNAVAILABLE',
        errorMessage: 'Upstream media generation timed out; use resume to continue polling',
        terminalAt: new Date(),
      }),
      kind: 'media_generate' as const,
      requestId: 'req-orig-1',
    };
    const db = createJobDb(failedRemoteRow);
    const auth: AuthContext = {
      workspaceId: WID,
      userId: '55555555-5555-4555-8555-555555555555',
      role: 'editor',
      scopes: ['media:generate'],
      authMode: 'dev',
      authMethod: 'session_cookie',
      entry: 'api',
    };

    let shouldFailEnqueue = true;
    const lifecycleDeps: MediaJobLifecycleDeps = {
      db,
      queues: {
        enqueueMediaGenerate: async () => {
          if (shouldFailEnqueue) throw new Error('Redis connection reset');
          return { id: failedRemoteRow.id } as never;
        },
      },
      eventBus: { publish: async () => 1 },
      assertOAuthProjectAccess: async () => {},
    };

    await assert.rejects(
      () => resumeWorkspaceMediaJob(lifecycleDeps, auth, failedRemoteRow.id, 'resume-req-1'),
      /Redis connection reset/,
    );
    assert.equal(failedRemoteRow.state, 'failed', 'failed BullMQ enqueue must roll PG row back to failed');
    assert.equal(failedRemoteRow.errorCode, 'SERVICE_UNAVAILABLE');

    // Subsequent retry succeeds cleanly instead of hitting permanent 409!
    shouldFailEnqueue = false;
    const resumed = await resumeWorkspaceMediaJob(lifecycleDeps, auth, failedRemoteRow.id, 'resume-req-2');
    assert.equal((resumed.job as { state?: string }).state, 'queued');
    assert.equal(failedRemoteRow.state, 'queued');
    assert.equal(failedRemoteRow.stage, 'resuming');
  });

  it('counts only actively claimed worker threads (claimToken != null) toward Running Cap (12) so 30 sleeping cooperative-polling jobs do not throttle Pro/Max/Ultra plans', async () => {
    const sleepingRows = Array.from({ length: 30 }, (_, i) =>
      makeRow({
        id: `10000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
        state: 'running',
        stage: 'generating',
        claimToken: null,
        workerId: null,
        remoteId: `amr_sleeping_${i + 1}`,
      }),
    );
    const candidate = makeRow({
      id: '10000000-0000-4000-8000-000000000031',
      state: 'queued',
      stage: 'queued',
      claimToken: null,
      remoteId: null,
    });
    const allRows = [...sleepingRows, candidate];

    const makeActiveClaimDb = (): Database => {
      const select = () => {
        const activeClaimCount = allRows.filter(
          (r) => r.workspaceId === WID && r.state === 'running' && r.claimToken !== null && r.id !== candidate.id,
        ).length;
        const chain = Object.assign(Promise.resolve([{ count: activeClaimCount }]), {
          from: () => chain,
          where: () => chain,
          limit: async () => [{ ...candidate }],
          for: () => chain,
        });
        return chain;
      };
      const exec: Record<string, unknown> = {
        execute: async () => [],
        select,
        update: () => ({
          set: (patch: Record<string, unknown>) => ({
            where: () => {
              const apply = () => {
                Object.assign(candidate, patch);
                return [{ ...candidate }];
              };
              const res = Promise.resolve().then(apply);
              return Object.assign(res, { returning: () => res });
            },
          }),
        }),
        transaction: async <T>(fn: (tx: Database) => Promise<T>): Promise<T> => fn(exec as unknown as Database),
      };
      return exec as unknown as Database;
    };

    const outcome = await claimMediaJobWithRunningCap({
      db: makeActiveClaimDb(),
      jobId: candidate.id,
      workspaceId: WID,
      name: 'generate_media',
      workerId: 'w-pro-31',
      claimToken: 'claim-31',
      runningCap: 12,
    });
    assert.equal(outcome.kind, 'claimed', '30 sleeping Phase 3 jobs (claimToken=null) must consume 0 of 12 active worker slots');
    assert.equal(candidate.state, 'running');
    assert.equal(candidate.claimToken, 'claim-31');
  });

  it('enforces the 12-per-workspace running cap when 20 sleeping cooperative-polling jobs wake concurrently while letting user cancellations bypass immediately', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-poll-wakeup-cap-'));
    try {
      const pngBytes = await sharp({
        create: { width: 8, height: 8, channels: 4, background: { r: 30, g: 140, b: 200, alpha: 1 } },
      }).png().toBuffer();

      const wakeRows = new Map<string, StubJobRow>();
      const jobIds: string[] = [];
      for (let i = 0; i < 20; i += 1) {
        const id = `20000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`;
        jobIds.push(id);
        wakeRows.set(
          id,
          makeRow({
            id,
            state: 'running',
            stage: 'generating',
            progress: 40,
            claimToken: null,
            workerId: null,
            remoteId: `amr_wake_${i + 1}`,
            startedAt: new Date(Date.now() - 15_000),
            deadlineAt: new Date(Date.now() + 10 * 60_000),
          }),
        );
      }

      const cancellingId = '20000000-0000-4000-8000-000000000099';
      wakeRows.set(
        cancellingId,
        makeRow({
          id: cancellingId,
          state: 'cancelling',
          stage: 'cancelling',
          progress: 50,
          claimToken: null,
          workerId: null,
          remoteId: 'amr_wake_cancelling',
          startedAt: new Date(Date.now() - 15_000),
          deadlineAt: new Date(Date.now() + 10 * 60_000),
        }),
      );

      let peakActiveClaims = 0;
      let lockQueue: Promise<void> = Promise.resolve();
      const withTxLock = async <T>(fn: () => Promise<T>): Promise<T> => {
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

      const makePollWakeDb = (targetId: string): Database => {
        const countActiveExcludingSelf = () =>
          [...wakeRows.values()].filter(
            (r) => r.workspaceId === WID && r.state === 'running' && r.claimToken !== null && r.id !== targetId,
          ).length;

        const exec: Record<string, unknown> = {
          execute: async () => [],
          select: () => {
            const row = wakeRows.get(targetId)!;
            const chain = Object.assign(Promise.resolve([{ count: countActiveExcludingSelf() }]), {
              from: (): unknown => chain,
              where: (): unknown => chain,
              limit: async () => [{ ...row }],
              for: (): unknown => chain,
            });
            return chain;
          },
          insert: () => ({
            values(values: unknown) {
              const res = Promise.resolve([values]);
              return Object.assign(res, { onConflictDoUpdate: () => res, returning: () => res });
            },
          }),
          update: (table: unknown) => ({
            set: (values: unknown) => ({
              where: () => {
                const apply = () => {
                  if (table !== jobs) return [{ id: targetId }];
                  const row = wakeRows.get(targetId)!;
                  const patch = values as Record<string, unknown>;
                  if (typeof patch.claimToken === 'string' && row.claimToken === null) {
                    if (row.state === 'running' && countActiveExcludingSelf() >= 12) {
                      return [];
                    }
                    Object.assign(row, patch);
                    const liveClaims = [...wakeRows.values()].filter(
                      (r) => r.state === 'running' && r.claimToken !== null,
                    ).length;
                    peakActiveClaims = Math.max(peakActiveClaims, liveClaims);
                    return [{ ...row }];
                  }
                  Object.assign(row, patch);
                  return [{ ...row }];
                };
                const res = Promise.resolve().then(apply);
                return Object.assign(res, { returning: () => res });
              },
            }),
          }),
          transaction: async <T>(fn: (tx: Database) => Promise<T>): Promise<T> =>
            withTxLock(() => fn(exec as unknown as Database)),
        };
        return exec as unknown as Database;
      };

      let pollCalls = 0;
      const deferredDelays: Array<{ id: string; ms: number }> = [];
      let releaseActivePolls!: () => void;
      const holdActivePolls = new Promise<void>((resolve) => {
        releaseActivePolls = resolve;
      });
      let markTwelveClaimed!: () => void;
      const twelveClaimed = new Promise<void>((resolve) => {
        markTwelveClaimed = resolve;
      });

      const runWakeJob = (id: string) =>
        processMediaGenerateJob(
          {
            db: makePollWakeDb(id),
            storage: { putObject: async () => {} } as never,
            library: new FakeLibraryFileStore(),
            eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
            logger: SILENT_LOGGER,
            workerId: `w-poll-${id.slice(-2)}`,
            tmpBaseDir: tmpRoot,
            pollIntervalMs: 4_000,
            maxRunningPerWorkspace: 12,
            jitterUnit: () => 0.5,
            delayJob: async (ms) => {
              deferredDelays.push({ id, ms });
            },
            probeMedia: async () => ({
              modality: 'image',
              mimeType: 'image/png',
              extension: 'png',
              sizeBytes: pngBytes.byteLength,
              width: 8,
              height: 8,
            }),
            gateway: {
              providerId: 'opendesign',
              async listMediaModels() { return []; },
              async uploadReference() { throw new Error('unused'); },
              async submitTask() { throw new Error('must never resubmit'); },
              async pollTask(_ctx, { remoteTaskId }) {
                pollCalls += 1;
                if (pollCalls === 12) markTwelveClaimed();
                await holdActivePolls;
                return {
                  remoteTaskId,
                  status: 'succeeded',
                  outputs: [{ inlineBytes: pngBytes, mimeType: 'image/png', sizeBytes: pngBytes.byteLength }],
                };
              },
              async downloadOutput() { throw new Error('inlineBytes used'); },
            },
          },
          'generate_media',
          { jobId: id, workspaceId: WID },
        );

      const wavePromises = jobIds.map((id) => runWakeJob(id));
      await twelveClaimed;

      // While 12 active poll/download threads hold the workspace cap, a user-cancelled sleeping job still finalizes immediately!
      const cancelRes = await runWakeJob(cancellingId);
      assert.equal(cancelRes.state, 'cancelled');
      assert.equal(wakeRows.get(cancellingId)?.state, 'cancelled');

      releaseActivePolls();
      const waveResults = await Promise.all(wavePromises);

      const completed = waveResults.filter((r) => r.state === 'completed');
      const deferred = waveResults.filter((r) => r.deferredByRunningCap === true);
      assert.equal(completed.length, 12, 'At most 12 waking poll jobs may claim worker threads simultaneously');
      assert.equal(deferred.length, 8, 'Remaining 8 waking poll jobs must defer cleanly with sleeping running state');
      assert.equal(peakActiveClaims, 12, 'Peak active worker claims across 20 waking poll jobs must never exceed 12');
      assert.equal(pollCalls, 12);
      assert.equal(deferredDelays.length, 8);

      for (const d of deferred) {
        const row = wakeRows.get(String(d.jobId))!;
        assert.equal(row.state, 'running', 'Deferred poll wakeup must stay running (zero UI flicker to queued)');
        assert.equal(row.claimToken, null, 'Deferred poll wakeup must hold no active claimToken');
      }

      // Once the 12 active claims finish, deferred sleeping jobs claim and complete on their next wakeup.
      const drained = await Promise.all(deferred.map((d) => runWakeJob(String(d.jobId))));
      assert.equal(drained.every((r) => r.state === 'completed'), true);
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });
});
