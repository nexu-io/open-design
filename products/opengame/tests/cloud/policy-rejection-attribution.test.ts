import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import { extractPilotMediaGenerationEvent } from '../../gateway/cloud/pilot/media-tracking.ts';
import { classifySuperAgentTurnFailure } from '../../gateway/super-agent-turn-failure.ts';
import { createCloudTracking } from '../../src/cloud-tracking.ts';
import type { StoragePort } from '../../src/contracts/storage.ts';
import type { Database } from '../../src/db/client.ts';
import { workspaces } from '../../src/db/schema/auth.ts';
import { jobs } from '../../src/db/schema/jobs.ts';
import { createLogger } from '../../src/infra/logger.ts';
import { GatewayError } from '../../src/services/model-gateway.ts';
import { AMR_CLIENT_SOURCE_HEADER } from '../../src/services/amr-upstream-headers.ts';
import { OpenDesignModelGateway } from '../../src/services/opendesign-adapter.ts';
import { classifyMediaGenerationFailure, processMediaGenerateJob } from '../../src/workers/media-generate.ts';
import { V2_GENERATION_FAILURE_CODES, V2_TURN_FAILURE_CODES } from '../../tracking/v2/enums.ts';
import { policyRejectionFailure, policyRejectionFailureCode, policyRejectionStage } from '../../tracking/v2/policy-rejection.ts';

function trackingEnv(): NodeJS.ProcessEnv {
  return {
    APP_TRACKING_ENABLED: '1',
    APP_POSTHOG_TOKEN: 'phc_test_v2_token',
    APP_POSTHOG_HOST: 'https://us.i.posthog.com',
    APP_TRACKING_ENV: 'test',
    APP_TRACKING_TEST_RUN_ID: '44444444-4444-4444-8444-444444444444',
  };
}

function createPosthogCapture() {
  const events: Array<{ event: string; properties: Record<string, unknown> }> = [];
  const fetchFn: typeof fetch = async (_input, init) => {
    const parsed = JSON.parse(String(init?.body ?? '{}')) as { batch?: Array<{ event: string; properties: Record<string, unknown> }> };
    events.push(...(parsed.batch ?? []));
    return Response.json({ status: 1 });
  };
  return { events, fetchFn };
}

function fakeMediaJobDb(job: Record<string, unknown>): { db: Database; current: () => Record<string, unknown> } {
  let storedJob = job;
  const db = {
    select() {
      return {
        from(table: unknown) {
          return {
            where() {
              const rows =
                table === workspaces
                  ? [{ id: storedJob.workspaceId, externalWorkspaceId: 'ws_ext_policy', workspaceType: 'personal' }]
                  : table === jobs
                    ? [storedJob]
                    : [];
              return Object.assign(Promise.resolve(rows), {
                limit: () => Promise.resolve(rows),
                for: () => ({ limit: () => Promise.resolve(rows) }),
              });
            },
          };
        },
      };
    },
    insert() {
      return { values: () => Promise.resolve([]) };
    },
    update(table: unknown) {
      return {
        set(patch: Record<string, unknown>) {
          return {
            where() {
              if (table !== jobs) return Object.assign(Promise.resolve([]), { returning: () => Promise.resolve([]) });
              const merged: Record<string, unknown> = { ...storedJob };
              for (const [key, value] of Object.entries(patch)) {
                merged[key] = value && typeof value === 'object' && 'queryChunks' in (value as Record<string, unknown>) ? new Date() : value;
              }
              storedJob = merged;
              return Object.assign(Promise.resolve([storedJob]), { returning: () => Promise.resolve([storedJob]) });
            },
          };
        },
      };
    },
    async transaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      return fn(db);
    },
  } as unknown as Database;
  return { db, current: () => storedJob };
}

function queuedImageJob(jobId: string, workspaceId: string): Record<string, unknown> {
  return {
    id: jobId,
    workspaceId,
    projectId: null,
    kind: 'media_generate',
    state: 'queued',
    stage: 'queued',
    progress: 0,
    versionId: null,
    revision: null,
    workId: null,
    requestId: `req-${jobId}`,
    idempotencyKey: `req-${jobId}`,
    requestHash: 'a'.repeat(64),
    inputPayload: {
      modality: 'image',
      mode: 'text-to-image',
      modelId: 'seedream-5.5',
      modelProvider: 'opendesign_gateway',
      billingRoute: 'platform',
      attemptNo: 1,
      caller: 'user',
      studio: 'game',
      workType: 'none',
      prompt: 'a castle',
      parameters: {},
      assetName: 'Castle',
      references: [],
      accountId: 'acct_policy',
      externalWorkspaceId: 'ws_ext_policy',
      workspaceType: 'personal',
    },
    resultJson: null,
    remoteId: null,
    remoteTerminal: false,
    savePending: false,
    failureStage: null,
    errorCode: null,
    errorMessage: null,
    workerId: null,
    claimToken: null,
    deadlineAt: null,
    startedAt: null,
    terminalAt: null,
    deletedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

async function runFailingGeneration(gateway: {
  submitTask: () => Promise<{ remoteTaskId: string }>;
  pollTask?: () => Promise<unknown>;
}): Promise<Record<string, unknown>> {
  const capture = createPosthogCapture();
  const cloudTracking = createCloudTracking('1.0.0', trackingEnv(), { posthogFetch: capture.fetchFn });
  const jobId = randomUUID();
  const workspaceId = randomUUID();
  const { db } = fakeMediaJobDb(queuedImageJob(jobId, workspaceId));
  await assert.rejects(() =>
    processMediaGenerateJob(
      {
        db,
        storage: {} as StoragePort,
        eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
        logger: createLogger({ level: 'error' }),
        workerId: 'worker-media-policy',
        cloudTracking,
        pollIntervalMs: 1,
        maxPollMs: 50,
        gateway: {
          providerId: 'opendesign',
          async listMediaModels() {
            return [];
          },
          async uploadReference() {
            return { remoteAssetId: 'ref-1' };
          },
          submitTask: gateway.submitTask,
          pollTask: (gateway.pollTask ?? (async () => {
            throw new Error('not polled');
          })) as never,
          async downloadOutput() {
            throw new Error('not downloaded');
          },
        },
      },
      'generate_media',
      { jobId, workspaceId },
    ),
  );
  await cloudTracking.shutdown({ timeoutMs: 2000 });
  const event = capture.events.find((entry) => entry.event === 'generation_finished');
  assert.ok(event, 'generation_finished emitted');
  return event.properties;
}

describe('Content-policy rejection sub-codes', () => {
  it('registers both sub-codes in the generation and turn failure enums while keeping policy_blocked', () => {
    for (const values of [V2_GENERATION_FAILURE_CODES, V2_TURN_FAILURE_CODES] as ReadonlyArray<readonly string[]>) {
      assert.ok(values.includes('input_policy_rejected'));
      assert.ok(values.includes('output_policy_rejected'));
      assert.ok(values.includes('policy_blocked'));
    }
  });

  it('derives the stage only from explicit provider codes or a refused submit', () => {
    assert.equal(policyRejectionStage({ codes: ['InputImageSensitiveContentDetected.PrivacyInformation'] }), 'input');
    assert.equal(policyRejectionStage({ codes: ['InputTextSensitiveContentDetected'] }), 'input');
    assert.equal(policyRejectionStage({ codes: ['input_moderation_blocked'] }), 'input');
    assert.equal(policyRejectionStage({ codes: ['prompt_blocked'] }), 'input');
    assert.equal(policyRejectionStage({ codes: ['OutputVideoSensitiveContentDetected'] }), 'output');
    assert.equal(policyRejectionStage({ codes: ['output_moderation_blocked'] }), 'output');
    assert.equal(policyRejectionStage({ codes: ['IMAGE_SAFETY'] }), 'output');
    // Generic codes stay unattributed after a task result, but a refused submit had no output yet.
    assert.equal(policyRejectionStage({ codes: ['content_policy_violation'], phase: 'result' }), undefined);
    assert.equal(policyRejectionStage({ codes: ['content_policy_violation'], phase: 'submit' }), 'input');
    // Explicit output evidence wins over the submit phase.
    assert.equal(policyRejectionStage({ codes: ['OutputImageSensitiveContentDetected'], phase: 'submit' }), 'output');
    // Contradictory evidence is not guessed.
    assert.equal(policyRejectionStage({ codes: ['input_moderation_blocked', 'output_moderation_blocked'] }), undefined);
    assert.equal(policyRejectionStage({ text: 'Provider said InputImageSensitiveContentDetected for asset' }), 'input');
    assert.equal(policyRejectionStage({ text: '{"finish_reason":"content_filter"}' }), 'output');
    assert.equal(policyRejectionStage({ text: 'membership policy unavailable' }), undefined);
    assert.equal(policyRejectionFailureCode({ codes: ['content_policy_violation'] }), 'policy_blocked');
  });

  it('classifies media failures into input/output sub-codes without changing other categories', () => {
    assert.deepEqual(classifyMediaGenerationFailure('content_policy_violation', 'upstream', false, { policyPhase: 'submit' }), {
      failureStage: 'upstream',
      failureCode: 'input_policy_rejected',
      failureCategory: 'policy',
    });
    assert.deepEqual(classifyMediaGenerationFailure('content_policy_violation', 'upstream', false, { policyPhase: 'result' }), {
      failureStage: 'upstream',
      failureCode: 'policy_blocked',
      failureCategory: 'policy',
    });
    assert.equal(
      classifyMediaGenerationFailure('provider_error', 'upstream', false, {
        upstreamCode: 'OutputImageSensitiveContentDetected',
      }).failureCode,
      'output_policy_rejected',
    );
    assert.equal(classifyMediaGenerationFailure('input_moderation_blocked', 'generating').failureCode, 'input_policy_rejected');
    // Timeouts and provider outages stay separate from policy rejections, even on a refused submit.
    assert.equal(classifyMediaGenerationFailure('provider_error', 'upstream', false, { policyPhase: 'submit' }).failureCode, 'upstream_error');
    assert.equal(classifyMediaGenerationFailure('UPSTREAM_TIMEOUT', 'upstream', false, { policyPhase: 'submit' }).failureCode, 'upstream_timeout');
    for (const outageCode of ['safety_system_unavailable', 'moderation_service_unavailable'] as const) {
      assert.deepEqual(classifyMediaGenerationFailure(outageCode, 'upstream', false, { policyPhase: 'submit' }), {
        failureStage: 'upstream',
        failureCode: 'upstream_error',
        failureCategory: 'upstream',
      }, outageCode);
      assert.equal(policyRejectionFailure({ codes: [outageCode], phase: 'submit' }), undefined, outageCode);
    }
  });

  it('reports input_policy_rejected on generation_finished when AMR refuses the submit for content policy', async () => {
    const properties = await runFailingGeneration({
      async submitTask() {
        throw new GatewayError('content_policy_violation', 'The request was rejected by content safety policy.', { status: 400 });
      },
    });
    assert.equal(properties.outcome, 'failure');
    assert.equal(properties.failure_code, 'input_policy_rejected');
    assert.equal(properties.failure_category, 'policy');
  });

  it('keeps policy_blocked on generation_finished when an accepted task fails policy without a stage', async () => {
    const properties = await runFailingGeneration({
      async submitTask() {
        return { remoteTaskId: 'task-policy-1' };
      },
      async pollTask() {
        return {
          remoteTaskId: 'task-policy-1',
          status: 'failed',
          error: { code: 'content_policy_violation', message: 'Rejected', retryable: false, upstreamCode: 'content_policy_violation' },
        };
      },
    });
    assert.equal(properties.failure_code, 'policy_blocked');
    assert.equal(properties.failure_category, 'policy');
  });

  it('reports output_policy_rejected when the accepted task names an output rejection', async () => {
    const properties = await runFailingGeneration({
      async submitTask() {
        return { remoteTaskId: 'task-policy-2' };
      },
      async pollTask() {
        return {
          remoteTaskId: 'task-policy-2',
          status: 'failed',
          error: { code: 'output_moderation_blocked', message: 'Rejected', retryable: false, upstreamCode: 'output_moderation_blocked' },
        };
      },
    });
    assert.equal(properties.failure_code, 'output_policy_rejected');
  });

  it('splits Pilot media tool policy failures when the error names the stage', () => {
    const base = {
      tool: 'generate_media',
      args: { kind: 'video', model: 'bytedance/seedance' },
      ok: false,
      durationMs: 900,
      chatId: 'chat-policy',
      boundProjects: [],
      activeArtifacts: [],
    };
    const input = extractPilotMediaGenerationEvent({
      ...base,
      callId: 'call-input',
      output: '[media_error:content_policy_violation] InputImageSensitiveContentDetected.PrivacyInformation',
    });
    assert.equal(input?.failureCode, 'input_policy_rejected');
    assert.equal(input?.failureCategory, 'policy');
    const output = extractPilotMediaGenerationEvent({
      ...base,
      callId: 'call-output',
      output: { errorCode: 'output_moderation_blocked', message: 'blocked' },
    });
    assert.equal(output?.failureCode, 'output_policy_rejected');
    const unknown = extractPilotMediaGenerationEvent({
      ...base,
      callId: 'call-unknown',
      output: '[media_error:content_policy_violation] Blocked by safety policy.',
    });
    assert.equal(unknown?.failureCode, 'policy_blocked');
  });

  it('treats an immediate capability-run content-policy refusal as an input rejection', async () => {
    const { extractPilotMediaGenerationEvents } = await import('../../gateway/cloud/pilot/media-tracking.ts');
    const immediate = extractPilotMediaGenerationEvents({
      callId: 'call-capability-policy',
      tool: 'opendesign_capability_run',
      args: { requestId: 'req-policy-1', modality: 'image', capabilityId: 'text-to-image', model: 'google/nano-banana-3-lite' },
      output: { ok: false, code: 'content_policy_violation', error: 'The request was rejected by content safety policy.' },
      ok: false,
      durationMs: 120,
      chatId: 'chat-policy',
      boundProjects: [],
      activeArtifacts: [],
    });
    assert.equal(immediate.length, 1);
    assert.equal(immediate[0]!.failureCode, 'input_policy_rejected');
    assert.equal(immediate[0]!.failureCategory, 'policy');
    // A settled job that failed for policy without a stage stays unattributed.
    const settled = extractPilotMediaGenerationEvents({
      callId: 'call-job-policy',
      tool: 'opendesign_job_read',
      args: { action: 'wait_all', jobIds: ['job-policy-1'] },
      output: {
        ok: true,
        jobs: [{ id: 'job-policy-1', state: 'failed', modality: 'image', model: 'google/nano-banana-3-lite', errorCode: 'content_policy_violation', error: 'Rejected' }],
      },
      ok: true,
      durationMs: 300,
      chatId: 'chat-policy',
      boundProjects: [],
      activeArtifacts: [],
    });
    assert.equal(settled[0]!.failureCode, 'policy_blocked');

    // Outage and validation messages mentioning safety/policy must not be misattributed as policy rejections.
    for (const nonPolicyMedia of [
      { code: 'safety_system_unavailable', status: 503, error: 'Content safety system unavailable' },
      { code: 'provider_error', status: 502, error: 'The safety system returned a bad gateway response.' },
      { code: 'moderation_service_unavailable', status: 503, error: 'Moderation service unavailable' },
      { code: 'provider_error', status: 400, error: 'Invalid parameter: content_policy_violation must be boolean' },
      { code: 'provider_error', status: 400, error: 'Missing required safety policy configuration' },
    ]) {
      const [event] = extractPilotMediaGenerationEvents({
        callId: `call-non-policy-${nonPolicyMedia.code}-${nonPolicyMedia.error.slice(0, 12)}`,
        tool: 'opendesign_capability_run',
        args: { requestId: 'req-outage', modality: 'image', capabilityId: 'text-to-image', model: 'google/nano-banana-3-lite' },
        output: { ok: false, ...nonPolicyMedia },
        ok: false,
        durationMs: 120,
        chatId: 'chat-policy',
        boundProjects: [],
        activeArtifacts: [],
      });
      assert.equal(event?.failureCode, 'upstream_error', nonPolicyMedia.error);
      assert.equal(event?.failureCategory, 'upstream', nonPolicyMedia.error);
    }

    for (const validation of [
      { code: 'invalid_request', status: 400, error: 'Missing required safety policy configuration' },
      { code: 'invalid_request', status: 400, error: 'Invalid parameter: expected a content policy violation enum value' },
      { code: 'invalid_request', status: 400, error: 'Invalid parameter: content_policy_violation must be boolean' },
    ]) {
      const [event] = extractPilotMediaGenerationEvents({
        callId: `call-val-${validation.error.slice(0, 12)}`,
        tool: 'opendesign_capability_run',
        args: { requestId: 'req-val', modality: 'image', capabilityId: 'text-to-image', model: 'google/nano-banana-3-lite' },
        output: { ok: false, ...validation },
        ok: false,
        durationMs: 90,
        chatId: 'chat-policy',
        boundProjects: [],
        activeArtifacts: [],
      });
      assert.equal(event?.failureCode, 'invalid_input', validation.error);
      assert.equal(event?.failureCategory, 'product', validation.error);
    }

    // Explicit safety refusals without a dedicated policy error code still classify as policy rejections.
    for (const refusal of [
      'Blocked by content safety',
      'Blocked by safety system: this content is unavailable',
      'Content is unavailable because it was blocked by the safety system',
      'The request was rejected by the safety system.',
    ]) {
      const [event] = extractPilotMediaGenerationEvents({
        callId: `call-refusal-${refusal.slice(0, 12)}`,
        tool: 'opendesign_capability_run',
        args: { requestId: 'req-refusal', modality: 'image', capabilityId: 'text-to-image', model: 'google/nano-banana-3-lite' },
        output: { ok: false, code: 'provider_error', error: refusal },
        ok: false,
        durationMs: 100,
        chatId: 'chat-policy',
        boundProjects: [],
        activeArtifacts: [],
      });
      assert.equal(event?.failureCode, 'input_policy_rejected', refusal);
      assert.equal(event?.failureCategory, 'policy', refusal);
    }
  });
});

describe('turn_finished content-policy classification', () => {
  const turn = (rawError: string, extra: Partial<Parameters<typeof classifySuperAgentTurnFailure>[0]> = {}) =>
    classifySuperAgentTurnFailure({ errorCode: 'TURN_FAILED', errorDetail: 'unknown', isTimeout: false, toolFailureCount: 0, rawError, ...extra });

  it('splits stage-named rejections and keeps generic ones as policy_blocked, even before any progress', () => {
    // `failedStage: 'initialize'` is a failure before the first progress event (previously runtime_start).
    const early = { failedStage: 'initialize' };
    assert.deepEqual(turn('Model request failed: InputImageSensitiveContentDetected.PrivacyInformation', early), {
      stage: 'model', code: 'input_policy_rejected', category: 'policy',
    });
    assert.equal(turn('Model stream ended with {"finish_reason":"content_filter"}', early).code, 'output_policy_rejected');
    assert.equal(turn('Model request failed: input_moderation_blocked', early).code, 'input_policy_rejected');
    assert.equal(turn('Model request failed: OutputImageSensitiveContentDetected').code, 'output_policy_rejected');
    assert.deepEqual(turn('Model request failed: content_policy_violation', early), {
      stage: 'model', code: 'policy_blocked', category: 'policy',
    });
    assert.equal(turn('Blocked by content safety policy').code, 'policy_blocked');
    assert.equal(turn('Blocked by content safety').code, 'policy_blocked');
    assert.equal(turn('Blocked by safety system: this content is unavailable').code, 'policy_blocked');
    assert.equal(turn('failed', { pilotFailureCode: 'output_moderation_blocked' }).code, 'output_policy_rejected');
  });

  it('leaves non-policy failures on their existing classification', () => {
    assert.deepEqual(turn('Model request failed: upstream returned 500'), { stage: 'model', code: 'model_error', category: 'upstream' });
    for (const nonPolicyText of [
      'Content safety system unavailable',
      'The safety system returned a bad gateway response.',
      'Missing required safety policy configuration',
      'Invalid parameter: expected a content policy violation enum value',
      'Invalid parameter: content_policy_violation must be boolean',
      'Parameter validation failed: input_moderation_blocked is not supported',
    ]) {
      assert.deepEqual(turn(nonPolicyText), { stage: 'model', code: 'model_error', category: 'upstream' }, nonPolicyText);
      assert.equal(policyRejectionFailure({ text: nonPolicyText, phase: 'submit' }), undefined, nonPolicyText);
    }
    assert.deepEqual(turn('failed', { pilotFailureCode: 'safety_system_unavailable' }), { stage: 'model', code: 'model_error', category: 'upstream' });
    assert.deepEqual(turn('failed', { pilotFailureCode: 'moderation_service_unavailable' }), { stage: 'model', code: 'model_error', category: 'upstream' });
    assert.equal(turn('spawn failed', { failedStage: 'initialize' }).code, 'sandbox_start_failed');
    assert.equal(turn('quota', { errorDetail: 'quota_exhausted' }).code, 'insufficient_balance');
    assert.equal(turn('nope', { pilotFailureCode: 'model_not_entitled' }).code, 'entitlement_required');
    assert.equal(turn('slow', { isTimeout: true }).code, 'timeout');
    assert.equal(turn('tool broke', { toolFailureCount: 1, failedStage: 'tool' }).code, 'tool_execution_failed');
  });
});

describe('AMR client-source attribution on direct gateway calls', () => {
  it('sends X-AMR-Client-Source on AMR API/Link calls but never on presigned uploads', async () => {
    const seen: Array<{ url: string; source: string | null }> = [];
    const fetcher = async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const source = new Headers(init?.headers).get(AMR_CLIENT_SOURCE_HEADER);
      seen.push({ url, source });
      if (url.endsWith('v1/media/uploads')) {
        return Response.json({ asset_id: 'asset_123', upload_url: 'https://storage.test/put?X-Amz-Signature=deadbeef' });
      }
      if (url.startsWith('https://storage.test/')) return new Response(null, { status: 200 });
      if (url.endsWith('/commit')) return Response.json({ status: 'ready' });
      if (url.endsWith('/v1/models')) return Response.json({ data: [] });
      if (url.includes('v1/media/videos/tasks/')) return Response.json({ status: 'running' });
      return new Response('not found', { status: 404 });
    };
    const gateway = new OpenDesignModelGateway({
      apiUrl: 'https://amr.internal.test',
      linkUrl: 'https://link.internal.test',
      internalToken: 'tok-internal',
      clientSource: 'opengame',
      fetcher,
    });
    const ctx = { workspaceId: 'ws-1', externalWorkspaceId: 'ext-ws-1', externalUserId: 'ext-u-1' };
    await gateway.uploadReference(ctx, { bytes: Buffer.from('hello'), mimeType: 'image/png', idempotencyKey: 'idem-1' });
    await gateway.listLinkModels(ctx);
    await gateway.pollTask(ctx, { modality: 'video', remoteTaskId: 'task_abc' });

    const amrCalls = seen.filter((call) => !call.url.startsWith('https://storage.test/'));
    assert.ok(amrCalls.length >= 4);
    for (const call of amrCalls) assert.equal(call.source, 'opengame', call.url);
    const presigned = seen.filter((call) => call.url.startsWith('https://storage.test/'));
    assert.equal(presigned.length, 1);
    assert.equal(presigned[0]?.source, null);
  });

  it('defaults the client source to the running product', async () => {
    let source: string | null = null;
    const gateway = new OpenDesignModelGateway({
      apiUrl: 'https://amr.internal.test',
      linkUrl: 'https://link.internal.test',
      internalToken: 'tok-internal',
      fetcher: async (_input, init) => {
        source = new Headers(init?.headers).get(AMR_CLIENT_SOURCE_HEADER);
        return Response.json({ data: [] });
      },
    });
    await gateway.listLinkModels({ workspaceId: 'ws-1' });
    const { currentProductId } = await import('../../shared/product-identity.ts');
    assert.equal(source, currentProductId());
  });
});
