import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractPilotMediaGenerationEvents,
  recordPilotMediaJobModels,
} from '../../gateway/cloud/pilot/media-tracking.ts';
import { classifyPilotMediaFailure } from '../../gateway/cloud/pilot/media-tracking-errors.ts';
import type { CloudBridgeGenerationFinishedEvent } from '../../shared/cloud-tracking-bridge.ts';
import { createCloudTracking } from '../../src/cloud-tracking.ts';
import { validateV2Event } from '../../tracking/v2/contract.ts';

test('Pilot and worker agree on upstream input validation codes even through a generic wrapper', async () => {
  const { classifyMediaGenerationFailure } = await import('../../src/workers/media-generate-failure.ts');
  const expected = { failureStage: 'validation', failureCode: 'invalid_input', failureCategory: 'product' };
  assert.deepEqual(classifyPilotMediaFailure({ code: 'upstream_error', httpStatus: 422 }, ''), { outcome: 'failure', ...expected });
  for (const upstreamCode of ['invalid_request', 'string_too_long', 'validation_error', 'http_422']) {
    assert.deepEqual(classifyMediaGenerationFailure('provider_error', 'generating', false, { upstreamCode }), expected);
    assert.deepEqual(classifyPilotMediaFailure({ code: 'provider_error', upstreamCode }, ''), { outcome: 'failure', ...expected });
  }
});

test('Pilot and worker attribute explicit media concurrency quotas to the user and preserve supplier 429s', async () => {
  const { classifyMediaGenerationFailure } = await import('../../src/workers/media-generate-failure.ts');
  for (const [code, category] of [
    ['media_concurrency_limit_exceeded', 'user'],
    ['video_concurrency_limit_exceeded', 'user'],
    ['image_concurrency_limit_exceeded', 'user'],
    ['audio_concurrency_limit_exceeded', 'user'],
    ['model_concurrency_limit_exceeded', 'user'],
    ['provider_concurrency_exceeded', 'upstream'],
    ['provider_concurrency_limit_exceeded', 'upstream'],
  ] as const) {
    const [event] = extractPilotMediaGenerationEvents({
      chatId: 'chat-quota',
      callId: `call-${code}`,
      tool: 'opendesign_capability_run',
      args: { requestId: `req-${code}`, capabilityId: 'text-to-image', model: 'opendesign:seedream-5.0' },
      output: { ok: false, httpStatus: 429, code: 'rate_limited', upstreamCode: code },
      ok: false,
      durationMs: 20,
      boundProjects: [],
      activeArtifacts: [],
    });
    assert.equal(event?.failureStage, 'upstream', code);
    assert.equal(event.failureCode, 'rate_limited', code);
    assert.equal(event.failureCategory, category, code);
    assert.equal(event.upstreamErrorCode, code);
    assert.deepEqual(classifyMediaGenerationFailure('rate_limited', 'generating', false, { upstreamCode: code }), {
      failureStage: 'upstream', failureCode: 'rate_limited', failureCategory: category,
    }, code);
  }
  assert.equal(classifyPilotMediaFailure(null, '[media_error:audio_concurrency_limit_exceeded] HTTP 429').failureCategory, 'user');
  assert.equal(classifyPilotMediaFailure({ error: { code: 'MEDIA_CONCURRENCY_LIMIT_EXCEEDED', status: 429 } }, '').failureCategory, 'user');
  assert.equal(classifyPilotMediaFailure({ httpStatus: 429 }, '').failureCategory, 'upstream');
});

test('Pilot preserves the quota attribution when the TV bridge wraps a model limit', async () => {
  const { mapInternalTvError } = await import('../../src/mcp/pilot-tv-kernel.ts');
  const quota = mapInternalTvError(400, { error: 'model_concurrency_limit_exceeded' });
  assert.equal(quota.code, 'RATE_LIMITED');
  assert.deepEqual(classifyPilotMediaFailure({ code: quota.code, details: quota.details }, ''), {
    outcome: 'failure', failureStage: 'upstream', failureCode: 'rate_limited', failureCategory: 'user',
  });
});

test('Pilot conversation outputs do not inherit an earlier game card', () => {
  const [event] = extractPilotMediaGenerationEvents({
    chatId: 'chat-1',
    turnId: 'turn-image',
    callId: 'generate-tree',
    tool: 'generate_media',
    output: {
      kind: 'image',
      path: '/workspace/projects/_outputs/assets/tree.png',
      projectPath: 'assets/tree.png',
    },
    ok: true,
    durationMs: 300,
    boundProjects: [{ projectId: 'game-1', studio: 'game', access: 'ro' }],
    activeArtifacts: [{ kind: 'game-project', projectId: 'game-1' }],
  });
  assert.ok(event);
  assert.equal(event.workId, undefined);
  assert.equal(event.workType, 'none');
  assert.equal(event.studio, 'super_agent');
  assert.equal(event.turnId, 'turn-image');
});

test('Pilot wait_all preserves per-job mount attribution across project switches and repeated polls', () => {
  const model = { id: 'model', modality: '3d', state: 'completed', path: '/workspace/projects/old-game/assets/tree.glb' };
  const poll = (callId: string) => extractPilotMediaGenerationEvents({
    chatId: 'chat-1',
    callId,
    tool: 'opendesign_job_read',
    args: { action: 'wait_all', jobIds: ['model', 'poster', 'slide'] },
    output: {
      jobs: [
        model,
        { id: 'poster', modality: 'image', state: 'completed', path: '/workspace/projects/_outputs/assets/poster.png' },
        { id: 'slide', modality: 'image', state: 'completed', path: '/workspace/projects/deck-1/assets/slide.png' },
      ],
      job: model,
    },
    ok: true,
    durationMs: 100,
    boundProjects: [
      { projectId: 'deck-1', studio: 'design', scenario: 'deck', access: 'ro' },
      { projectId: 'game-2', studio: 'game', access: 'rw' },
    ],
    activeArtifacts: [],
    touchedGameIds: new Set(['game-2']),
  });
  const events = poll('wait-1');
  assert.deepEqual(events.map(event => [event.generationId, event.workType, event.workId]), [
    ['pilot:job:model', 'none', undefined],
    ['pilot:job:poster', 'none', undefined],
    ['pilot:job:slide', 'ppt', 'deck-1'],
  ]);
  assert.deepEqual(poll('wait-2').map(event => event.generationId), events.map(event => event.generationId));
});

test('an unbound explicit project ID cannot inherit the currently writable game', () => {
  const [event] = extractPilotMediaGenerationEvents({
    chatId: 'chat-1', turnId: 'turn-3', callId: 'poll-3', tool: 'opendesign_job_read',
    output: { job: { id: 'poster', projectId: 'deck-7', modality: 'image', state: 'completed', path: 'assets/hero.png' } },
    ok: true, durationMs: 300,
    boundProjects: [{ projectId: 'game-42', studio: 'game', access: 'rw' }],
    activeArtifacts: [], touchedGameIds: new Set(['game-42']),
  });
  assert.equal(event?.workType, 'none');
  assert.equal(event.workId, undefined);
});

test('Pilot counts each terminal attempt once and never infers retries from polls or tool arguments', () => {
  const first = { id: 'poster', modality: 'image', state: 'failed', errorCode: 'media_save_failed' };
  const retry = { ...first, state: 'completed', attemptNo: 2 };
  const events = extractPilotMediaGenerationEvents({
    chatId: 'chat', callId: 'batch', tool: 'opendesign_job_read',
    args: { action: 'wait_all', attemptNo: 7 },
    output: { jobs: [
      first, { ...retry, state: 'running' }, retry, first,
      ...[0, -1, 1.1, '3', null, Number.MAX_SAFE_INTEGER + 1].map(attemptNo => ({ ...first, attemptNo })),
      { ...first, id: 'sprite', errorCode: 'project_write_failed' },
    ], job: retry },
    ok: true, durationMs: 100, boundProjects: [], activeArtifacts: [],
  });
  assert.deepEqual(events.map(e => [e.generationId, e.attemptNo, e.outcome]), [
    ['pilot:job:poster', 1, 'failure'],
    ['pilot:job:poster', 2, 'success'],
    ['pilot:job:sprite', 1, 'failure'],
  ]);
  for (const event of [events[0], events[2]]) {
    assert.equal(event.failureStage, 'save');
    assert.equal(event.failureCode, 'storage_failed');
    assert.equal(event.upstreamErrorCode, undefined);
  }
});

test('OPEND-7004: Pilot preserves model_id across capability_run -> job_read and classifies reference_image_not_found / invalid_filename', () => {
  const knownModels = new Map<string, string>();
  recordPilotMediaJobModels({
    tool: 'opendesign_capability_run',
    args: { requestId: 'req-img-1', capabilityId: 'image-edit', model: 'opendesign:seedream-5.0' },
    output: { job: { id: 'job-img-1', state: 'queued' } },
    map: knownModels,
  });

  const [settledPoll] = extractPilotMediaGenerationEvents({
    chatId: 'chat-1',
    callId: 'poll-img-1',
    tool: 'opendesign_job_read',
    args: { action: 'wait_all', jobIds: ['job-img-1'] },
    output: {
      jobs: [{
        id: 'job-img-1',
        modality: 'image',
        capabilityId: 'image-edit',
        state: 'failed',
        errorCode: 'reference_image_not_found',
        error: 'Reference image assets/missing.png does not exist',
      }],
    },
    ok: true,
    durationMs: 250,
    boundProjects: [],
    activeArtifacts: [],
    knownModelsByJobId: knownModels,
  });

  assert.ok(settledPoll);
  assert.equal(settledPoll.modelId, 'seedream-5.0');
  assert.equal(settledPoll.failureStage, 'validation');
  assert.equal(settledPoll.failureCode, 'invalid_input');
  assert.equal(settledPoll.upstreamErrorCode, 'reference_image_not_found');

  const [snakeCaseFailure] = extractPilotMediaGenerationEvents({
    chatId: 'chat-1',
    callId: 'run-music-1',
    tool: 'opendesign_capability_run',
    args: { requestId: 'req-music-1', capabilityId: 'music', filename: '../bad?.mp3' },
    output: {
      jobId: 'job-music-1',
      model_id: 'elevenlabs-music-v2',
      code: 'invalid_filename',
      error: 'invalid_filename: path traversal rejected',
    },
    ok: false,
    durationMs: 40,
    boundProjects: [],
    activeArtifacts: [],
  });
  assert.ok(snakeCaseFailure);
  assert.equal(snakeCaseFailure.modelId, 'elevenlabs-music-v2');
  assert.equal(snakeCaseFailure.failureStage, 'validation');
  assert.equal(snakeCaseFailure.failureCode, 'invalid_input');
  assert.equal(snakeCaseFailure.upstreamErrorCode, 'invalid_filename');
});

test('OPEND-7446: native-audio / native_audio and canonical capabilities map to expected modality without audio misclassification', () => {
  for (const capabilityId of ['native-audio', 'native_audio', 'veo-native-audio']) {
    const [syncFail] = extractPilotMediaGenerationEvents({
      chatId: 'chat-video-1',
      turnId: 'turn-video-1',
      callId: `call-${capabilityId}`,
      tool: 'opendesign_capability_run',
      args: { requestId: `req-${capabilityId}`, capabilityId, prompt: 'stormy ocean waves with thunder' },
      output: JSON.stringify({
        ok: false,
        category: 'invalid_parameters',
        code: 'invalid_request',
        error: 'Parameter validation failed: duration is out of range.',
        guidance: 'Fix parameters and retry with a new requestId.',
        retryable: false,
        retrySafe: true,
        selectedModel: 'opendesign:veo-3.1-fast',
      }),
      ok: false,
      durationMs: 55,
      boundProjects: [],
      activeArtifacts: [],
    });
    assert.ok(syncFail, `Expected generation_finished event for ${capabilityId}`);
    assert.equal(syncFail.modality, 'video');
    assert.equal(syncFail.capabilityId, capabilityId);
    assert.equal(syncFail.modelProvider, 'amr_media');
    assert.equal(syncFail.modelId, 'veo-3.1-fast');
    assert.equal(syncFail.outcome, 'failure');
    assert.equal(syncFail.failureStage, 'validation');
    assert.equal(syncFail.failureCode, 'invalid_input');
  }

  const [settledNativeAudio] = extractPilotMediaGenerationEvents({
    chatId: 'chat-video-1',
    callId: 'poll-native-audio',
    tool: 'opendesign_job_read',
    args: { action: 'wait_all', jobIds: ['job-na-1'] },
    output: {
      jobs: [{
        id: 'job-na-1',
        requestId: 'req-na-1',
        capabilityId: 'native-audio',
        model: 'veo-3.1-fast',
        state: 'completed',
      }],
    },
    ok: true,
    durationMs: 12_400,
    boundProjects: [],
    activeArtifacts: [],
  });
  assert.ok(settledNativeAudio);
  assert.equal(settledNativeAudio.modality, 'video');
  assert.equal(settledNativeAudio.capabilityId, 'native-audio');
  assert.equal(settledNativeAudio.modelId, 'veo-3.1-fast');

  // Canonical non-substring capabilities and raw-model 3D kinds also resolve cleanly on sync failures without filename
  const expectedModalities: Array<[Record<string, unknown>, Record<string, unknown>, 'image' | 'video' | 'audio' | '3d']> = [
    [{ requestId: 'r-cam', capabilityId: 'camera-control' }, { ok: false, category: 'invalid_parameters', code: 'invalid_request', selectedModel: 'kling-2.6' }, 'video'],
    [{ requestId: 'r-multi', capabilityId: 'multi-shot' }, { ok: false, category: 'invalid_parameters', code: 'invalid_request', selectedModel: 'seedance-2.0' }, 'video'],
    [{ requestId: 'r-char', capabilityId: 'character' }, { ok: false, category: 'invalid_parameters', code: 'reference_image_not_found', selectedModel: 'seedream-5.0' }, 'image'],
    [{ requestId: 'r-rmbg', capabilityId: 'remove-background' }, { ok: false, category: 'invalid_parameters', code: 'reference_image_not_found', selectedModel: 'birefnet-v2' }, 'image'],
    [{ requestId: 'r-relight', capabilityId: 'relight' }, { ok: false, category: 'invalid_parameters', code: 'reference_image_not_found', selectedModel: 'flux-kontext-pro' }, 'image'],
    [{ requestId: 'r-voice', capabilityId: 'speech' }, { ok: false, category: 'invalid_parameters', code: 'invalid_request', selectedModel: 'elevenlabs-tts-v2' }, 'audio'],
    [{ requestId: 'r-3d', model: 'hunyuan-3d-2.5' }, { ok: false, category: 'invalid_parameters', code: 'invalid_request', kind: '3d_generations', selectedModel: 'hunyuan-3d-2.5' }, '3d'],
    [{ requestId: 'r-world', model: 'marble-world-1' }, { ok: false, category: 'invalid_parameters', code: 'invalid_request', kind: 'world_generations', selectedModel: 'marble-world-1' }, '3d'],
  ];
  for (const [args, output, expectedModality] of expectedModalities) {
    const [ev] = extractPilotMediaGenerationEvents({
      chatId: 'chat-cap-1',
      callId: `call-${String(args.requestId)}`,
      tool: 'opendesign_capability_run',
      args,
      output,
      ok: false,
      durationMs: 30,
      boundProjects: [],
      activeArtifacts: [],
    });
    assert.ok(ev, `Expected event for ${String(args.requestId)}`);
    assert.equal(ev.modality, expectedModality);
    assert.notEqual(ev.modelId, 'unknown');
  }
});

test('OPEND-7446: synchronous opendesign_capability_run failures extract selectedModel from toMediaErrorResult and stay backward-compatible', async () => {
  // 1. Raw JSON string from Pilot toMediaErrorResult (with args.model omitted or 'unknown') extracts selectedModel
  const knownModels = new Map<string, string>();
  const toMediaErrorJson = JSON.stringify(
    {
      ok: false,
      category: 'invalid_parameters',
      code: 'reference_image_not_found',
      error: 'Reference image "assets/hero.png" was not found in any mounted workspace directory.',
      guidance: 'Check <opendesign_turn_attachments> or list /workspace files before retrying.',
      retryable: false,
      retrySafe: true,
      selectedModel: 'google/imagen-4',
    },
    null,
    2,
  );
  recordPilotMediaJobModels({
    tool: 'opendesign_capability_run',
    args: { requestId: 'req-sync-err-1', capabilityId: 'image-edit', model: 'unknown', reference_images: ['assets/hero.png'] },
    output: toMediaErrorJson,
    map: knownModels,
  });
  assert.equal(knownModels.get('req-sync-err-1'), 'google/imagen-4');

  const [extractedFromRawJson] = extractPilotMediaGenerationEvents({
    chatId: 'chat-sync-1',
    turnId: 'turn-sync-1',
    traceId: 'trace-sync-1',
    callId: 'call-sync-err-1',
    tool: 'opendesign_capability_run',
    args: { requestId: 'req-sync-err-1', capabilityId: 'image-edit', model: 'unknown', reference_images: ['assets/hero.png'] },
    output: toMediaErrorJson,
    ok: false,
    durationMs: 42,
    boundProjects: [{ projectId: 'game-99', studio: 'game', access: 'rw' }],
    activeArtifacts: [],
    knownModelsByJobId: knownModels,
  });
  assert.ok(extractedFromRawJson);
  assert.equal(extractedFromRawJson.generationId, 'pilot:job:req-sync-err-1');
  assert.equal(extractedFromRawJson.modality, 'image');
  assert.equal(extractedFromRawJson.capabilityId, 'image-edit');
  assert.equal(extractedFromRawJson.modelProvider, 'google');
  assert.equal(extractedFromRawJson.modelId, 'google/imagen-4');
  assert.equal(extractedFromRawJson.outcome, 'failure');
  assert.equal(extractedFromRawJson.failureStage, 'validation');
  assert.equal(extractedFromRawJson.failureCode, 'invalid_input');
  assert.equal(extractedFromRawJson.upstreamErrorCode, 'reference_image_not_found');
  assert.equal(extractedFromRawJson.workId, 'game-99');
  assert.equal(extractedFromRawJson.workType, 'game');
  assert.equal(extractedFromRawJson.studio, 'game');

  // 2. Backward compatibility when selectedModel is absent or null (pre-upgrade Pilot or pre-selection error)
  const [fallbackToArgsModel] = extractPilotMediaGenerationEvents({
    chatId: 'chat-sync-1',
    callId: 'call-legacy-args',
    tool: 'opendesign_capability_run',
    args: { requestId: 'req-legacy-args', capabilityId: 'native-audio', model: 'opendesign:kling-2.6-pro' },
    output: { ok: false, category: 'permission_denied', code: 'PAID_GENERATION_FORBIDDEN', error: 'Paid media forbidden.', selectedModel: null },
    ok: false,
    durationMs: 12,
    boundProjects: [],
    activeArtifacts: [],
  });
  assert.ok(fallbackToArgsModel);
  assert.equal(fallbackToArgsModel.modality, 'video');
  assert.equal(fallbackToArgsModel.modelProvider, 'amr_media');
  assert.equal(fallbackToArgsModel.modelId, 'kling-2.6-pro');
  assert.equal(fallbackToArgsModel.failureCode, 'entitlement_required');

  const [fallbackToUnknown] = extractPilotMediaGenerationEvents({
    chatId: 'chat-sync-1',
    callId: 'call-legacy-unknown',
    tool: 'opendesign_capability_run',
    args: { requestId: 'req-legacy-unknown', capabilityId: 'native_audio' },
    output: { ok: false, category: 'permission_denied', code: 'no_entitled_media_models', error: 'No entitled models.' },
    ok: false,
    durationMs: 15,
    boundProjects: [],
    activeArtifacts: [],
  });
  assert.ok(fallbackToUnknown);
  assert.equal(fallbackToUnknown.modality, 'video');
  assert.equal(fallbackToUnknown.modelProvider, 'amr_media');
  assert.equal(fallbackToUnknown.modelId, 'unknown');

  // 3. End-to-end Tracking v2 envelope & schema validation via createCloudTracking + validateV2Event
  const capturedBatch: Array<{ event: string; uuid?: string; distinct_id?: string; properties: Record<string, unknown> }> = [];
  const tracking = createCloudTracking(
    '2.2.0',
    {
      APP_TRACKING_ENABLED: '1',
      APP_TRACKING_ENV: 'test',
      APP_POSTHOG_TOKEN: ['phc', 'testtoken123456'].join('_'),
    },
    {
      posthogFetch: async (_url, init) => {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as {
          batch?: Array<{ event: string; uuid?: string; distinct_id?: string; properties: Record<string, unknown> }>;
        };
        if (Array.isArray(parsed.batch)) capturedBatch.push(...parsed.batch);
        return new Response(JSON.stringify({ status: 1 }), { status: 200 });
      },
    },
  );

  const emit = (ev: CloudBridgeGenerationFinishedEvent) =>
    tracking.trackGenerationFinished(
      {
        accountId: 'acc-7446',
        workspaceId: 'ws-7446',
        workspaceType: 'personal',
        studio: ev.studio,
        workType: ev.workType,
        surface: ev.surface ?? 'cloud_web',
        traceId: ev.traceId ?? ev.generationId,
      },
      {
        generation_id: ev.generationId,
        attempt_no: ev.attemptNo,
        modality: ev.modality,
        model_id: ev.modelId,
        model_provider: ev.modelProvider,
        ...(ev.capabilityId ? { capability_id: ev.capabilityId } : {}),
        billing_route: ev.billingRoute,
        caller: ev.caller,
        outcome: ev.outcome,
        ...(ev.failureStage ? { failure_stage: ev.failureStage } : {}),
        ...(ev.failureCode ? { failure_code: ev.failureCode } : {}),
        ...(ev.failureCategory ? { failure_category: ev.failureCategory } : {}),
        ...(ev.upstreamErrorCode ? { upstream_error_code: ev.upstreamErrorCode } : {}),
        duration_ms: ev.durationMs,
        ...(ev.workId ? { work_id: ev.workId } : {}),
        ...(ev.chatId ? { chat_id: ev.chatId } : {}),
        ...(ev.turnId ? { turn_id: ev.turnId } : {}),
      },
    );

  assert.equal(emit(extractedFromRawJson), true);
  assert.equal(emit(fallbackToArgsModel), true);
  await tracking.shutdown({ timeoutMs: 2000 });

  assert.equal(capturedBatch.length, 2);
  assert.equal(capturedBatch[0]!.properties.model_id, 'google/imagen-4');
  assert.equal(capturedBatch[0]!.properties.modality, 'image');
  assert.equal(capturedBatch[1]!.properties.model_id, 'kling-2.6-pro');
  assert.equal(capturedBatch[1]!.properties.modality, 'video');
  assert.equal(capturedBatch[1]!.properties.capability_id, 'native_audio');

  for (const item of capturedBatch) {
    const flat = Object.fromEntries(Object.entries(item.properties).filter(([k]) => !k.startsWith('$')));
    const validation = validateV2Event({
      ...flat,
      event_id: item.uuid!,
      event_name: item.event,
      distinct_id: item.distinct_id!,
    });
    assert.equal(validation.ok, true, `Expected valid Tracking v2 event, got errors: ${validation.errors.join('; ')}`);
  }
});

test('OPEND-8434: paid_media_approval_* and paid_media_forbidden are hard-isolated from entitlement_required and upstream_error_code', () => {
  const [expired] = extractPilotMediaGenerationEvents({
    chatId: 'chat-approval-exp',
    callId: 'call-exp-1',
    tool: 'opendesign_capability_run',
    args: { requestId: 'req-exp-1', capabilityId: 'text-to-image', model: 'opendesign:seedream-5.0' },
    output: '[media_error:permission_denied] paid_media_approval_expired: The approval expired',
    ok: false,
    durationMs: 301_000,
    boundProjects: [],
    activeArtifacts: [],
  });
  assert.ok(expired);
  assert.equal(expired.outcome, 'failure');
  assert.equal(expired.failureStage, 'validation');
  assert.equal(expired.failureCode, 'timeout');
  assert.equal(expired.failureCategory, 'user');
  assert.notEqual(expired.failureCode, 'entitlement_required');
  assert.equal(expired.upstreamErrorCode, undefined);

  const [structuredExpired] = extractPilotMediaGenerationEvents({
    chatId: 'chat-approval-exp-json',
    callId: 'call-exp-2',
    tool: 'opendesign_capability_run',
    args: { requestId: 'req-exp-2', capabilityId: 'text-to-image', model: 'opendesign:seedream-5.0' },
    output: { ok: false, category: 'permission_denied', code: 'paid_media_approval_expired', error: 'The approval expired' },
    ok: false,
    durationMs: 301_000,
    boundProjects: [],
    activeArtifacts: [],
  });
  assert.ok(structuredExpired);
  assert.equal(structuredExpired.failureCode, 'timeout');
  assert.equal(structuredExpired.upstreamErrorCode, undefined);

  const [declined] = extractPilotMediaGenerationEvents({
    chatId: 'chat-approval-dec',
    callId: 'call-dec-1',
    tool: 'opendesign_capability_run',
    args: { requestId: 'req-dec-1', capabilityId: 'text-to-image', model: 'opendesign:seedream-5.0' },
    output: { ok: false, category: 'permission_denied', code: 'paid_media_approval_declined', error: 'User declined approval' },
    ok: false,
    durationMs: 4_000,
    boundProjects: [],
    activeArtifacts: [],
  });
  assert.ok(declined);
  assert.equal(declined.outcome, 'cancelled');
  assert.equal(declined.upstreamErrorCode, undefined);

  // Harness / runtime plain-text tool abort (e.g. user stop or guard turn cancellation) must map to cancelled,
  // never product/unknown_error/upstream.
  const [harnessAborted] = extractPilotMediaGenerationEvents({
    chatId: 'chat-harness-abort',
    callId: 'call-abort-1',
    tool: 'opendesign_capability_run',
    args: { requestId: 'req-abort-1', capabilityId: 'text-to-image', model: 'opendesign:seedream-5.5' },
    output: '<harness>[error] Tool opendesign_capability_run was aborted</harness>',
    ok: false,
    durationMs: 185,
    boundProjects: [],
    activeArtifacts: [],
  });
  assert.ok(harnessAborted);
  assert.equal(harnessAborted.outcome, 'cancelled');
  assert.equal(harnessAborted.failureCode, undefined);
  assert.equal(harnessAborted.failureStage, undefined);
  assert.equal(harnessAborted.failureCategory, undefined);

  const [legacyToolAborted] = extractPilotMediaGenerationEvents({
    chatId: 'chat-harness-abort-legacy',
    callId: 'call-abort-2',
    tool: 'generate_media',
    args: { model: 'opendesign:gpt-image-2.6-flare', modality: 'image' },
    output: 'Tool generate_media was aborted',
    ok: false,
    durationMs: 92,
    boundProjects: [],
    activeArtifacts: [],
  });
  assert.ok(legacyToolAborted);
  assert.equal(legacyToolAborted.outcome, 'cancelled');
  assert.equal(legacyToolAborted.failureCode, undefined);

  // Timeout-triggered AbortError must remain upstream_timeout, not cancelled.
  const [timeoutAbort] = extractPilotMediaGenerationEvents({
    chatId: 'chat-timeout-abort',
    callId: 'call-abort-timeout',
    tool: 'opendesign_capability_run',
    args: { requestId: 'req-abort-timeout', capabilityId: 'text-to-image', model: 'opendesign:seedream-5.5' },
    output: 'AbortError: The operation timed out after 30000ms',
    ok: false,
    durationMs: 30_000,
    boundProjects: [],
    activeArtifacts: [],
  });
  assert.ok(timeoutAbort);
  assert.equal(timeoutAbort.outcome, 'failure');
  assert.equal(timeoutAbort.failureStage, 'upstream');
  assert.equal(timeoutAbort.failureCode, 'upstream_timeout');

  const [unavailable] = extractPilotMediaGenerationEvents({
    chatId: 'chat-approval-unavail',
    callId: 'call-unavail-1',
    tool: 'opendesign_capability_run',
    args: { requestId: 'req-unavail-1', capabilityId: 'text-to-image', model: 'opendesign:seedream-5.0' },
    output: { ok: false, category: 'permission_denied', code: 'paid_media_approval_unavailable', error: 'Approval unavailable' },
    ok: false,
    durationMs: 250,
    boundProjects: [],
    activeArtifacts: [],
  });
  assert.ok(unavailable);
  assert.equal(unavailable.outcome, 'failure');
  assert.equal(unavailable.failureStage, 'upstream');
  assert.equal(unavailable.failureCode, 'upstream_error');
  assert.equal(unavailable.failureCategory, 'infra');
  assert.equal(unavailable.upstreamErrorCode, undefined);

  const [policyForbidden] = extractPilotMediaGenerationEvents({
    chatId: 'chat-approval-forbid',
    callId: 'call-forbid-1',
    tool: 'opendesign_capability_run',
    args: { requestId: 'req-forbid-1', capabilityId: 'text-to-image', model: 'opendesign:seedream-5.0' },
    output: { ok: false, category: 'permission_denied', code: 'paid_media_forbidden', error: 'Paid media disabled for this message' },
    ok: false,
    durationMs: 120,
    boundProjects: [],
    activeArtifacts: [],
  });
  assert.ok(policyForbidden);
  assert.equal(policyForbidden.outcome, 'failure');
  assert.equal(policyForbidden.failureStage, 'validation');
  assert.equal(policyForbidden.failureCode, 'policy_blocked');
  assert.equal(policyForbidden.failureCategory, 'user');
  assert.notEqual(policyForbidden.failureCode, 'entitlement_required');
  assert.equal(policyForbidden.upstreamErrorCode, undefined);
});

test('OPEND-7941: accurate duration_ms via remoteTaskId, 5s negative clock-skew fallback, upper clamp, save-failure preservation, and 3D multi-step isolation', () => {
  const createdAt = 1_700_000_000_000;
  const waitAllAt = createdAt + 183_000; // Agent coded for 3 minutes before calling wait_all.

  const observedByTaskId = new Map([
    ['amr-aud-1', { completedAtMs: createdAt + 3_200, observedAcceptedAtMs: createdAt + 100 }],
    ['amr-aud-fail', { completedAtMs: createdAt + 2_400, observedAcceptedAtMs: createdAt + 50 }],
    ['amr-aud-cancel', { completedAtMs: createdAt + 1_100, observedAcceptedAtMs: createdAt + 20 }],
    // Small negative clock skew (BFF clock 1.5s behind Pilot clock): completedAtMs < createdAt by 1500ms,
    // while same-clock BFF elapsed (completedAtMs - observedAcceptedAtMs) is 2600ms.
    ['amr-skew-small', { completedAtMs: createdAt - 1_500, observedAcceptedAtMs: createdAt - 4_100 }],
    // Large negative clock skew (> 5000ms) falls back to updatedAt - createdAt.
    ['amr-skew-large', { completedAtMs: createdAt - 8_000, observedAcceptedAtMs: createdAt - 10_000 }],
    // Positive clock skew past updatedAt clamps to updatedAt - createdAt.
    ['amr-skew-high', { completedAtMs: createdAt + 250_000, observedAcceptedAtMs: createdAt }],
    // 3D base step completed in 10s, while final retarget task has a distinct remoteTaskId.
    ['amr-3d-base', { completedAtMs: createdAt + 10_000, observedAcceptedAtMs: createdAt }],
  ]);

  const events = extractPilotMediaGenerationEvents({
    chatId: 'chat-7941',
    turnId: 'turn-7941',
    callId: 'wait-all-1',
    tool: 'opendesign_job_read',
    args: { action: 'wait_all' },
    output: {
      jobs: [
        {
          id: 'job-aud-1',
          remoteTaskId: 'amr-aud-1',
          modality: 'audio',
          capabilityId: 'sound-effects',
          state: 'completed',
          createdAt,
          updatedAt: waitAllAt,
        },
        {
          id: 'job-aud-fail',
          remoteTaskId: 'amr-aud-fail',
          modality: 'audio',
          capabilityId: 'music',
          state: 'failed',
          errorCode: 'provider_error',
          error: 'Upstream audio failure',
          createdAt,
          updatedAt: waitAllAt,
        },
        {
          id: 'job-aud-cancel',
          remoteTaskId: 'amr-aud-cancel',
          modality: 'audio',
          capabilityId: 'speech',
          state: 'cancelled',
          createdAt,
          updatedAt: waitAllAt,
        },
        {
          id: 'job-save-fail',
          remoteTaskId: 'amr-aud-1',
          modality: 'audio',
          capabilityId: 'sound-effects',
          state: 'failed',
          errorCode: 'media_save_failed',
          error: 'Disk write failed',
          createdAt,
          updatedAt: waitAllAt,
        },
        {
          id: 'job-skew-small',
          remoteTaskId: 'amr-skew-small',
          modality: 'image',
          capabilityId: 'text-to-image',
          state: 'completed',
          createdAt,
          updatedAt: waitAllAt,
        },
        {
          id: 'job-skew-large',
          remoteTaskId: 'amr-skew-large',
          modality: 'image',
          capabilityId: 'text-to-image',
          state: 'completed',
          createdAt,
          updatedAt: waitAllAt,
        },
        {
          id: 'job-skew-high',
          remoteTaskId: 'amr-skew-high',
          modality: 'image',
          capabilityId: 'text-to-image',
          state: 'completed',
          createdAt,
          updatedAt: waitAllAt,
        },
        {
          id: 'job-3d-retarget',
          remoteTaskId: 'amr-3d-retarget',
          modality: '3d',
          capabilityId: '3d-asset',
          state: 'completed',
          createdAt,
          updatedAt: createdAt + 45_000,
        },
        {
          id: 'job-direct-ts',
          remoteTaskId: 'amr-direct-1',
          modality: 'image',
          capabilityId: 'text-to-image',
          state: 'completed',
          createdAt,
          completedAt: createdAt + 4_500,
          updatedAt: waitAllAt,
        },
      ],
    },
    ok: true,
    durationMs: 500,
    boundProjects: [],
    activeArtifacts: [],
    knownRemoteCompletedAtByTaskId: observedByTaskId,
  });

  const byId = new Map(events.map(ev => [ev.generationId, ev]));
  assert.equal(byId.get('pilot:job:job-aud-1')?.durationMs, 3_200);
  assert.equal(byId.get('pilot:job:job-aud-fail')?.durationMs, 2_400);
  assert.equal(byId.get('pilot:job:job-aud-cancel')?.durationMs, 1_100);
  // Save failures preserve updatedAt - createdAt rather than remote generation finish time.
  assert.equal(byId.get('pilot:job:job-save-fail')?.failureStage, 'save');
  assert.equal(byId.get('pilot:job:job-save-fail')?.durationMs, 183_000);
  // Bounded <= 5s negative clock skew uses same-clock BFF elapsed (2600ms) instead of 183000ms.
  assert.equal(byId.get('pilot:job:job-skew-small')?.durationMs, 2_600);
  // > 5s negative skew falls back to updatedAt - createdAt.
  assert.equal(byId.get('pilot:job:job-skew-large')?.durationMs, 183_000);
  // Positive skew above updatedAt clamps to updatedAt - createdAt.
  assert.equal(byId.get('pilot:job:job-skew-high')?.durationMs, 183_000);
  // 3D retarget job is NOT contaminated by base task's completion timestamp.
  assert.equal(byId.get('pilot:job:job-3d-retarget')?.durationMs, 45_000);
  // Direct PR 2 completedAt on job record works cleanly.
  assert.equal(byId.get('pilot:job:job-direct-ts')?.durationMs, 4_500);

  // Outer output.taskId fallback works for single-job payload.
  const [singleWithOuterTaskId] = extractPilotMediaGenerationEvents({
    chatId: 'chat-7941',
    turnId: 'turn-7941',
    callId: 'single-1',
    tool: 'opendesign_job_read',
    output: {
      taskId: 'amr-aud-1',
      job: {
        id: 'job-outer-task',
        modality: 'audio',
        capabilityId: 'sound-effects',
        state: 'completed',
        createdAt,
        updatedAt: waitAllAt,
      },
    },
    ok: true,
    durationMs: 200,
    boundProjects: [],
    activeArtifacts: [],
    knownRemoteCompletedAtByTaskId: observedByTaskId,
  });
  assert.equal(singleWithOuterTaskId?.durationMs, 3_200);
});

test('OPEND-7848: maps reference_image_read_failed to validation storage_failed infra instead of unknown_error', () => {
  for (const output of [
    { ok: false, category: 'reference_image_read_failed', error: 'Failed to read staged reference image' },
    { ok: false, code: 'reference_image_read_failed', error: 'Failed to read staged reference image' },
  ]) {
    const [ev] = extractPilotMediaGenerationEvents({
      chatId: 'chat-ref-read-1',
      callId: 'call-ref-read-1',
      tool: 'opendesign_capability_run',
      args: { requestId: 'req-ref-read-1', capabilityId: 'image-edit', model: 'opendesign:seedream-5.5' },
      output,
      ok: false,
      durationMs: 25,
      boundProjects: [],
      activeArtifacts: [],
    });
    assert.ok(ev);
    assert.equal(ev.outcome, 'failure');
    assert.equal(ev.failureStage, 'validation');
    assert.equal(ev.failureCode, 'storage_failed');
    assert.equal(ev.failureCategory, 'infra');
  }
});

test('OPEND-8683: maps AMR #2574 signup-grant and unconfirmed media submission error codes while preserving upstream_error_code', async () => {
  const { classifyMediaGenerationFailure } = await import('../../src/workers/media-generate-failure.ts');
  const cases = [
    {
      code: 'signup_grant_unsupported_operation',
      category: 'permission_denied',
      error: 'Reference images require a paid plan.',
      expectedStage: 'validation',
      expectedCode: 'entitlement_required',
      expectedCategory: 'user',
    },
    {
      code: 'signup_grant_unavailable',
      category: 'permission_denied',
      error: 'Signup credit is no longer available for this image.',
      expectedStage: 'upstream',
      expectedCode: 'insufficient_balance',
      expectedCategory: 'user',
    },
    {
      code: 'signup_grant_required',
      category: undefined,
      error: 'This model requires a signup grant.',
      expectedStage: 'upstream',
      expectedCode: 'entitlement_required',
      expectedCategory: 'user',
    },
    {
      code: 'tier_request_kind_not_entitled',
      category: undefined,
      error: 'Your current plan does not include video generation.',
      expectedStage: 'upstream',
      expectedCode: 'entitlement_required',
      expectedCategory: 'user',
    },
    {
      code: 'workspace_task_lease_unavailable',
      category: undefined,
      error: 'Workspace task lease check temporarily unavailable.',
      expectedStage: 'upstream',
      expectedCode: 'upstream_error',
      expectedCategory: 'infra',
    },
    {
      code: 'paid_media_quote_unavailable',
      category: undefined,
      error: 'Could not retrieve paid media quote.',
      expectedStage: 'upstream',
      expectedCode: 'upstream_error',
      expectedCategory: 'infra',
    },
    {
      code: 'media_submit_unconfirmed',
      category: undefined,
      error: 'Media submission receipt could not be confirmed.',
      expectedStage: 'upstream',
      expectedCode: 'upstream_error',
      expectedCategory: 'infra',
    },
  ] as const;

  for (const item of cases) {
    const [ev] = extractPilotMediaGenerationEvents({
      chatId: 'chat-grant-8683',
      turnId: 'turn-grant-8683',
      callId: `call-${item.code}`,
      tool: 'opendesign_capability_run',
      args: { requestId: `req-${item.code}`, capabilityId: 'text-to-image', model: 'opendesign:gpt-image-2.6-flare' },
      output: {
        ok: false,
        code: item.code,
        ...(item.category ? { category: item.category } : {}),
        error: item.error,
      },
      ok: false,
      durationMs: 42,
      boundProjects: [],
      activeArtifacts: [],
    });
    assert.ok(ev, item.code);
    assert.equal(ev.outcome, 'failure', item.code);
    assert.equal(ev.failureStage, item.expectedStage, item.code);
    assert.equal(ev.failureCode, item.expectedCode, item.code);
    assert.equal(ev.failureCategory, item.expectedCategory, item.code);
    assert.equal(ev.upstreamErrorCode, item.code, `${item.code} must preserve upstream_error_code`);

    const workerMapped = classifyMediaGenerationFailure(item.code, 'upstream', false, { upstreamCode: item.code });
    assert.equal(workerMapped.failureStage, item.expectedStage, `worker stage for ${item.code}`);
    assert.equal(workerMapped.failureCode, item.expectedCode, `worker code for ${item.code}`);
    assert.equal(workerMapped.failureCategory, item.expectedCategory, `worker category for ${item.code}`);
  }
});

test('OPEND-9271: classifies plain-text guards, runtime_authority_unavailable, entitlement, validation, HTTP 403/5xx, and redacts diagnosticErrorSummary', async () => {
  const { classifyMediaGenerationFailure } = await import('../../src/workers/media-generate-failure.ts');

  // 1. Plain-text Harness abort (multiline), human-confirmation pause, approval decline, and TV canvas bypass -> cancelled
  const cancelledOutputs = [
    '<harness>\n[error] Tool opendesign_capability_run was aborted\n</harness>',
    'Paid media generation paused for human confirmation. Your TV Studio project has been created.',
    'Paid media generation was declined. No paid media request was sent.',
    'Blocked standalone media generation outside the TV canvas. Because this TV Studio session has an active canvas, use stage_produce.',
  ];
  for (const [idx, output] of cancelledOutputs.entries()) {
    const [ev] = extractPilotMediaGenerationEvents({
      chatId: `chat-9271-cancel-${idx}`,
      callId: `call-9271-cancel-${idx}`,
      tool: 'opendesign_capability_run',
      args: { requestId: `req-9271-cancel-${idx}`, capabilityId: 'text-to-image', model: 'opendesign:seedream-5.5' },
      output,
      ok: false,
      durationMs: 120,
      boundProjects: [],
      activeArtifacts: [],
    });
    assert.ok(ev, `expected event for cancelled case ${idx}`);
    assert.equal(ev.outcome, 'cancelled', `case ${idx} must map to cancelled`);
    assert.equal(ev.failureCode, undefined);
    assert.equal(ev.failureStage, undefined);
    assert.equal(ev.failureCategory, undefined);
    assert.equal(ev.diagnosticErrorSummary, undefined);
  }

  // 2. runtime_authority_unavailable -> infra / upstream_error with preserved upstream_error_code (aligned with PR #1993 Pilot & worker parity)
  const [authorityErr] = extractPilotMediaGenerationEvents({
    chatId: 'chat-9271-auth',
    callId: 'call-9271-auth',
    tool: 'opendesign_capability_run',
    args: { requestId: 'req-9271-auth', capabilityId: 'text-to-image', model: 'opendesign:seedream-5.5' },
    output: '[code=runtime_authority_unavailable] runtime authority unavailable',
    ok: false,
    durationMs: 65,
    boundProjects: [],
    activeArtifacts: [],
  });
  assert.ok(authorityErr);
  assert.equal(authorityErr.outcome, 'failure');
  assert.equal(authorityErr.failureStage, 'upstream');
  assert.equal(authorityErr.failureCode, 'upstream_error');
  assert.equal(authorityErr.failureCategory, 'infra');
  assert.equal(authorityErr.upstreamErrorCode, 'runtime_authority_unavailable');

  const workerAuthority = classifyMediaGenerationFailure('runtime_authority_unavailable', 'upstream', false, {
    upstreamCode: 'runtime_authority_unavailable',
  });
  assert.equal(workerAuthority.failureStage, 'upstream');
  assert.equal(workerAuthority.failureCode, 'upstream_error');
  assert.equal(workerAuthority.failureCategory, 'infra');

  // 3. Plain-text entitlement / plan unavailability -> upstream / entitlement_required / user
  const entitlementOutputs = [
    'No media generation models are currently entitled for this account or subscription plan',
    'Model "opendesign:seedream-5.5" is not available for this account',
    'No entitled model is currently available for capability "text-to-image"',
  ];
  for (const [idx, output] of entitlementOutputs.entries()) {
    const [ev] = extractPilotMediaGenerationEvents({
      chatId: `chat-9271-ent-${idx}`,
      callId: `call-9271-ent-${idx}`,
      tool: 'opendesign_capability_run',
      args: { requestId: `req-9271-ent-${idx}`, capabilityId: 'text-to-image', model: 'opendesign:seedream-5.5' },
      output,
      ok: false,
      durationMs: 40,
      boundProjects: [],
      activeArtifacts: [],
    });
    assert.ok(ev, `expected event for entitlement case ${idx}`);
    assert.equal(ev.outcome, 'failure');
    assert.equal(ev.failureStage, 'upstream');
    assert.equal(ev.failureCode, 'entitlement_required');
    assert.equal(ev.failureCategory, 'user');
  }

  // 4. Plain-text tool schema & input validation -> validation / invalid_input / product (never cancelled even inside <harness>)
  const validationOutputs = [
    '<harness>\n[error] Validation failed for tool "opendesign_capability_run": invalid parameters.output (request was not aborted)\n</harness>',
    'Model "opendesign:seedream-5.0" does not support capability "text-to-image" with 1 reference image(s)',
    'audio_sound_effects requires a non-empty prompt',
    'Pass sound effect description in top-level prompt instead of parameters.text',
  ];
  for (const [idx, output] of validationOutputs.entries()) {
    const [ev] = extractPilotMediaGenerationEvents({
      chatId: `chat-9271-val-${idx}`,
      callId: `call-9271-val-${idx}`,
      tool: 'opendesign_capability_run',
      args: { requestId: `req-9271-val-${idx}`, capabilityId: idx >= 2 ? 'sound-effects' : 'text-to-image' },
      output,
      ok: false,
      durationMs: 20,
      boundProjects: [],
      activeArtifacts: [],
    });
    assert.ok(ev, `expected event for validation case ${idx}`);
    assert.equal(ev.outcome, 'failure', `validation case ${idx} must be failure`);
    assert.equal(ev.failureStage, 'validation', `validation case ${idx} stage`);
    assert.equal(ev.failureCode, 'invalid_input', `validation case ${idx} code`);
    assert.equal(ev.failureCategory, 'product', `validation case ${idx} category`);
  }

  // 5. Upstream HTTP 5xx & 403 (structured and plain-text), while preserving download_failed on download HTTP 403
  const httpCases: Array<{
    output: unknown;
    stage: string;
    code: string;
    category: string;
    upstreamCode: string;
  }> = [
    {
      output: 'Upstream AMR media request failed with HTTP 502 Bad Gateway',
      stage: 'upstream',
      code: 'upstream_error',
      category: 'upstream',
      upstreamCode: 'http_502',
    },
    {
      output: 'Upstream AMR media request failed with HTTP 504 Gateway Timeout',
      stage: 'upstream',
      code: 'upstream_timeout',
      category: 'upstream',
      upstreamCode: 'http_504',
    },
    {
      output: { ok: false, httpStatus: 403, error: 'Upstream provider returned forbidden' },
      stage: 'upstream',
      code: 'upstream_error',
      category: 'upstream',
      upstreamCode: 'http_403',
    },
    {
      output: 'AMR media API returned HTTP 403 Forbidden',
      stage: 'upstream',
      code: 'upstream_error',
      category: 'upstream',
      upstreamCode: 'http_403',
    },
    {
      output: { ok: false, errorCode: 'upstream_provider_forbidden', error: 'The service is temporarily unavailable.' },
      stage: 'upstream',
      code: 'upstream_error',
      category: 'upstream',
      upstreamCode: 'upstream_provider_forbidden',
    },
    {
      output: 'Asset download failed with HTTP 403 from signed URL',
      stage: 'download',
      code: 'download_failed',
      category: 'infra',
      upstreamCode: 'http_403',
    },
  ];
  for (const [idx, item] of httpCases.entries()) {
    const [ev] = extractPilotMediaGenerationEvents({
      chatId: `chat-9271-http-${idx}`,
      callId: `call-9271-http-${idx}`,
      tool: 'opendesign_capability_run',
      args: { requestId: `req-9271-http-${idx}`, capabilityId: 'text-to-image', model: 'opendesign:seedream-5.5' },
      output: item.output,
      ok: false,
      durationMs: 310,
      boundProjects: [],
      activeArtifacts: [],
    });
    assert.ok(ev, `expected event for HTTP case ${idx}`);
    assert.equal(ev.outcome, 'failure');
    assert.equal(ev.failureStage, item.stage, `http case ${idx} stage`);
    assert.equal(ev.failureCode, item.code, `http case ${idx} code`);
    assert.equal(ev.failureCategory, item.category, `http case ${idx} category`);
    assert.equal(ev.upstreamErrorCode, item.upstreamCode, `http case ${idx} upstreamErrorCode`);
  }

  // 6. diagnosticErrorSummary strips truncated JSON prompts, multi-pair Cookie/Authorization headers,
  //    signed-URL query secrets, 3rd-party keys, JWTs, tickets, and email PII while truncating safely
  const fakeApiKey = ['AIza', 'SyTestKey123456789012'].join('');
  const fakeProjKey = ['sk', 'proj', 'test1234567890abcd'].join('-');
  const fakeJwt = ['eyJ', 'hbGciOiJIUzI1NiJ9', '.payload12345', '.sig12345'].join('');
  const [sanitizedErr] = extractPilotMediaGenerationEvents({
    chatId: 'chat-9271-redact',
    callId: 'call-9271-redact',
    tool: 'opendesign_capability_run',
    args: { requestId: 'req-9271-redact', capabilityId: 'text-to-image', prompt: 'super secret prompt' },
    output:
      'Error Cookie: session=abc; od_auth=SUPER_SECRET_COOKIE; theme=dark ' +
      'Authorization: Basic dXNlcjpzZWNyZXRwYXNz ' +
      `https://cdn.example.com/a.png?X-Amz-Signature=deadbeef99&X-Amz-Security-Token=tok999&key=${fakeApiKey} ` +
      `alice@company.com ${fakeProjKey} ${fakeJwt} ` +
      '{"error":"rejected","prompt":"TRUNCATED_PRIVATE_PROMPT_' + 'z'.repeat(2500),
    ok: false,
    durationMs: 95,
    boundProjects: [],
    activeArtifacts: [],
  });
  assert.ok(sanitizedErr?.diagnosticErrorSummary);
  assert.ok(sanitizedErr.diagnosticErrorSummary.length <= 243);
  assert.doesNotMatch(
    sanitizedErr.diagnosticErrorSummary,
    /SUPER_SECRET_COOKIE|dXNlcjpzZWNyZXRwYXNz|deadbeef99|tok999|SyTestKey|alice@company\.com|test1234567890abcd|hbGciOiJIUzI1NiJ9|TRUNCATED_PRIVATE_PROMPT/,
  );

  // Also verify truncated JSON prompt, audio parameters.text, and unquoted prompt=... are redacted
  const [truncatedJsonPromptErr] = extractPilotMediaGenerationEvents({
    chatId: 'chat-9271-redact-trunc',
    callId: 'call-9271-redact-trunc',
    tool: 'opendesign_capability_run',
    args: { requestId: 'req-9271-redact-trunc', capabilityId: 'sound-effects' },
    output: 'Bad input prompt=PRIVATE_UNQUOTED_PROMPT {"parameters":{"text":"PRIVATE_AUDIO_TEXT"},"prompt":"LEAK_ME_IF_UNCLOSED_' + 'a'.repeat(3000),
    ok: false,
    durationMs: 30,
    boundProjects: [],
    activeArtifacts: [],
  });
  assert.ok(truncatedJsonPromptErr?.diagnosticErrorSummary);
  assert.doesNotMatch(
    truncatedJsonPromptErr.diagnosticErrorSummary,
    /PRIVATE_UNQUOTED_PROMPT|PRIVATE_AUDIO_TEXT|LEAK_ME_IF_UNCLOSED/,
  );

  // 7. Precedence hardening (Maker != Checker P1 fixes):
  //    - <harness> non-abort errors, peer aborts, and structured errors with AbortError must NOT become cancelled
  //    - infra/outage/timeout/download/validation errors mentioning "entitlement"/"permission_denied" must NOT become entitlement_required
  //    - invalid_parameters wrapping a content-policy rejection must map to policy (aligned with worker-media)
  const precedenceCases: Array<{
    label: string;
    output: unknown;
    outcome: 'failure' | 'cancelled';
    stage?: string;
    code?: string;
    category?: string;
  }> = [
    {
      label: 'harness HTTP 502 connection aborted',
      output: '<harness>\n[error] Upstream HTTP 502 Bad Gateway: connection aborted\n</harness>',
      outcome: 'failure',
      stage: 'upstream',
      code: 'upstream_error',
      category: 'upstream',
    },
    {
      label: 'structured provider_error with AbortError text',
      output: { ok: false, errorCode: 'provider_error', error: 'Upstream fetch failed: AbortError' },
      outcome: 'failure',
      stage: 'upstream',
      code: 'upstream_error',
      category: 'upstream',
    },
    {
      label: 'HTTP 502 aborted by peer',
      output: { ok: false, httpStatus: 502, error: 'Upstream request was aborted by peer' },
      outcome: 'failure',
      stage: 'upstream',
      code: 'upstream_error',
      category: 'upstream',
    },
    {
      label: 'runtime_authority_unavailable mentioning entitlement',
      output: '[code=runtime_authority_unavailable] Failed to verify account entitlement: runtime authority unavailable',
      outcome: 'failure',
      stage: 'upstream',
      code: 'upstream_error',
      category: 'infra',
    },
    {
      label: 'HTTP 503 entitlement service unavailable',
      output: 'Upstream AMR media request failed with HTTP 503: entitlement service unavailable',
      outcome: 'failure',
      stage: 'upstream',
      code: 'upstream_error',
      category: 'upstream',
    },
    {
      label: 'entitlement lookup timeout',
      output: 'Entitlement lookup timed out after 10000ms',
      outcome: 'failure',
      stage: 'upstream',
      code: 'upstream_timeout',
      category: 'upstream',
    },
    {
      label: 'tool validation mentioning entitlement field',
      output: 'Validation failed for tool "opendesign_capability_run": invalid field entitlement',
      outcome: 'failure',
      stage: 'validation',
      code: 'invalid_input',
      category: 'product',
    },
    {
      label: 'signed-URL download HTTP 403 permission_denied',
      output: 'Asset download failed with HTTP 403 permission_denied from signed URL',
      outcome: 'failure',
      stage: 'download',
      code: 'download_failed',
      category: 'infra',
    },
    {
      label: 'invalid_parameters wrapping InputImageSensitiveContentDetected',
      output: {
        ok: false,
        category: 'invalid_parameters',
        code: 'InputImageSensitiveContentDetected',
        error: 'InputImageSensitiveContentDetected: unsafe image',
      },
      outcome: 'failure',
      stage: 'upstream',
      code: 'input_policy_rejected',
      category: 'policy',
    },
  ];
  for (const [idx, item] of precedenceCases.entries()) {
    const [ev] = extractPilotMediaGenerationEvents({
      chatId: `chat-9271-prec-${idx}`,
      callId: `call-9271-prec-${idx}`,
      tool: 'opendesign_capability_run',
      args: { requestId: `req-9271-prec-${idx}`, capabilityId: 'text-to-image', model: 'opendesign:seedream-5.5' },
      output: item.output,
      ok: false,
      durationMs: 110,
      boundProjects: [],
      activeArtifacts: [],
    });
    assert.ok(ev, item.label);
    assert.equal(ev.outcome, item.outcome, `${item.label}: outcome`);
    assert.equal(ev.failureStage, item.stage, `${item.label}: stage`);
    assert.equal(ev.failureCode, item.code, `${item.label}: code`);
    assert.equal(ev.failureCategory, item.category, `${item.label}: category`);
  }

  // 8. Parity with PR #1982 billing, entitlement, reference validation, and API-key infra codes
  const parityCases: Array<{ code: string; stage: string; failureCode: string; category: string }> = [
    { code: 'insufficient_credits', stage: 'upstream', failureCode: 'insufficient_balance', category: 'user' },
    { code: 'credits_exhausted', stage: 'upstream', failureCode: 'insufficient_balance', category: 'user' },
    { code: 'balance_low', stage: 'upstream', failureCode: 'insufficient_balance', category: 'user' },
    { code: 'insufficient_funds', stage: 'upstream', failureCode: 'insufficient_balance', category: 'user' },
    { code: 'plan_required', stage: 'upstream', failureCode: 'entitlement_required', category: 'user' },
    { code: 'upgrade_required', stage: 'upstream', failureCode: 'entitlement_required', category: 'user' },
    { code: 'reference_too_large', stage: 'validation', failureCode: 'invalid_input', category: 'product' },
    { code: 'reference_invalid_format', stage: 'validation', failureCode: 'invalid_input', category: 'product' },
    { code: 'forbidden_api_key', stage: 'upstream', failureCode: 'internal_error', category: 'infra' },
    { code: 'invalid_api_key', stage: 'upstream', failureCode: 'internal_error', category: 'infra' },
  ];
  for (const item of parityCases) {
    const [ev] = extractPilotMediaGenerationEvents({
      chatId: `chat-9271-parity-${item.code}`,
      callId: `call-9271-parity-${item.code}`,
      tool: 'opendesign_capability_run',
      args: { requestId: `req-9271-parity-${item.code}`, capabilityId: 'text-to-image', model: 'opendesign:seedream-5.5' },
      output: { ok: false, errorCode: item.code, error: `Error ${item.code}` },
      ok: false,
      durationMs: 35,
      boundProjects: [],
      activeArtifacts: [],
    });
    assert.ok(ev, item.code);
    assert.equal(ev.outcome, 'failure', item.code);
    assert.equal(ev.failureStage, item.stage, `${item.code}: stage`);
    assert.equal(ev.failureCode, item.failureCode, `${item.code}: code`);
    assert.equal(ev.failureCategory, item.category, `${item.code}: category`);
  }
});

test('OPEND-9271: Pilot built-in media tools are strictly disjoint from Pilot MCP tools and poll replays deduplicate to a single Prometheus increment', async () => {
  const { isPilotBuiltinMediaTool } = await import('../../gateway/cloud/pilot/media-tracking.ts');
  const { PILOT_TURN_TOOL_NAMES } = await import('../../src/mcp/pilot-turn-tools.ts');
  const { metricsRegistry, resetMetricsForTests } = await import('../../src/observability/metrics.ts');
  const { forwardCloudBridgeGenerationFinished } = await import('../../src/services/cloud-bridge-tracking-hooks.ts');

  // Guardrail 1: Zero overlap between Pilot built-in media tools (tracked by opengame-api) and Pilot MCP tools.
  for (const mcpTool of PILOT_TURN_TOOL_NAMES) {
    assert.equal(
      isPilotBuiltinMediaTool(mcpTool),
      false,
      `MCP tool ${mcpTool} must never overlap with Pilot built-in media tracking`,
    );
  }

  // Guardrail 2: Non-terminal queued/running states emit 0 events; repeated terminal job_read/job_write polls
  // produce identical (generationId, attemptNo) and increment Prometheus exactly once.
  const queued = extractPilotMediaGenerationEvents({
    chatId: 'chat-9271-dedup',
    callId: 'call-queued',
    tool: 'opendesign_capability_run',
    args: { requestId: 'req-dedup-1', capabilityId: 'text-to-image', model: 'opendesign:seedream-5.5' },
    output: { job: { id: 'pilot-remote-job-1', modality: 'image', state: 'queued' } },
    ok: true,
    durationMs: 40,
    boundProjects: [],
    activeArtifacts: [],
  });
  assert.equal(queued.length, 0);

  const poll1 = extractPilotMediaGenerationEvents({
    chatId: 'chat-9271-dedup',
    callId: 'poll-1',
    tool: 'opendesign_job_read',
    args: { action: 'status', jobId: 'pilot-remote-job-1' },
    output: { job: { id: 'pilot-remote-job-1', modality: 'image', state: 'completed', model: 'opendesign:seedream-5.5' } },
    ok: true,
    durationMs: 80,
    boundProjects: [],
    activeArtifacts: [],
  });
  const poll2 = extractPilotMediaGenerationEvents({
    chatId: 'chat-9271-dedup',
    callId: 'poll-2',
    tool: 'opendesign_job_write',
    args: { action: 'resume', jobId: 'pilot-remote-job-1', requestId: 'req-resume-1' },
    output: { job: { id: 'pilot-remote-job-1', modality: 'image', state: 'completed', model: 'opendesign:seedream-5.5' } },
    ok: true,
    durationMs: 50,
    boundProjects: [],
    activeArtifacts: [],
  });
  assert.equal(poll1.length, 1);
  assert.equal(poll2.length, 1);
  assert.equal(poll1[0]!.generationId, 'pilot:job:pilot-remote-job-1');
  assert.equal(poll2[0]!.generationId, poll1[0]!.generationId);
  assert.equal(poll2[0]!.attemptNo, poll1[0]!.attemptNo);

  resetMetricsForTests();
  const tracking = createCloudTracking(
    '2.2.0',
    {
      APP_TRACKING_ENABLED: '1',
      APP_TRACKING_ENV: 'test',
      APP_POSTHOG_TOKEN: ['phc', 'testtoken9271'].join('_'),
    },
    {
      posthogFetch: async () => new Response(JSON.stringify({ status: 1 }), { status: 200 }),
    },
  );
  const actor = {
    accountId: 'acc-9271-dedup',
    externalWorkspaceId: 'ws-9271-dedup',
    workspaceType: 'personal' as const,
    email: 'user@example.test',
  };
  forwardCloudBridgeGenerationFinished(tracking, actor, poll1[0]!);
  forwardCloudBridgeGenerationFinished(tracking, actor, poll2[0]!);
  await tracking.shutdown({ timeoutMs: 2000 });

  const families = await metricsRegistry.getMetricsAsJSON();
  const successCount = families
    .find(f => f.name === 'opengame_media_generation_finished_total')
    ?.values.find(
      v => v.labels.surface === 'cloud_web' && v.labels.modality === 'image' && v.labels.outcome === 'success',
    )?.value;
  assert.equal(successCount, 1, 'repeated terminal polls for the same Pilot job must increment Prometheus once');
});

test('SHD-1073: classifies AMR/OpenTV infra, balance, entitlement, policy, and wrapped error codes without falling back to unknown_error/product', async () => {
  const { classifyMediaGenerationFailure } = await import('../../src/workers/media-generate-failure.ts');
  const parityCases = [
    { code: 'runtime_authority_unavailable', status: 503, stage: 'upstream', failureCode: 'upstream_error', category: 'infra' },
    { code: 'api_wallet_admission_unavailable', status: 402, stage: 'upstream', failureCode: 'upstream_error', category: 'infra' },
    { code: 'api_wallet_admission_unavailable', status: 503, stage: 'upstream', failureCode: 'upstream_error', category: 'infra' },
    { code: 'benefit_grants_unavailable', status: 503, stage: 'upstream', failureCode: 'upstream_error', category: 'infra' },
    { code: 'MEDIA_UNAVAILABLE', status: 503, stage: 'upstream', failureCode: 'upstream_error', category: 'infra', expectedUpstream: 'media_unavailable' },
    { code: 'entitlement_check_unavailable', status: 503, stage: 'upstream', failureCode: 'upstream_error', category: 'infra' },
    { code: 'billing_past_due', status: 402, stage: 'upstream', failureCode: 'insufficient_balance', category: 'user' },
    { code: 'quota_exceeded', status: 402, stage: 'upstream', failureCode: 'insufficient_balance', category: 'user' },
    { code: 'plan_not_entitled', status: 403, stage: 'upstream', failureCode: 'entitlement_required', category: 'user' },
    { code: 'MEDIA_FORBIDDEN', status: 403, stage: 'upstream', failureCode: 'entitlement_required', category: 'user', expectedUpstream: 'media_forbidden' },
    { code: 'UNAVAILABLE_CLOUD_MODEL', status: 403, stage: 'validation', failureCode: 'entitlement_required', category: 'user', expectedUpstream: 'unavailable_cloud_model' },
    { code: 'database_unavailable', status: 503, stage: 'upstream', failureCode: 'internal_error', category: 'infra' },
    { code: 'unauthorized', status: 401, stage: 'upstream', failureCode: 'internal_error', category: 'infra' },
  ] as const;

  for (const item of parityCases) {
    const [ev] = extractPilotMediaGenerationEvents({
      chatId: 'chat-1073',
      callId: `call-${item.code}-${item.status}`,
      tool: 'opendesign_job_read',
      args: { action: 'wait_all', jobIds: [`job-${item.code}`] },
      output: {
        jobs: [{
          id: `job-${item.code}-${item.status}`,
          modality: 'video',
          model: 'opendesign:happywan',
          state: 'failed',
          errorCode: item.code,
          httpStatus: item.status,
          error: `${item.code}: failure`,
        }],
      },
      ok: true,
      durationMs: 120,
      boundProjects: [],
      activeArtifacts: [],
    });
    assert.ok(ev, item.code);
    assert.equal(ev.failureStage, item.stage, `${item.code} stage`);
    assert.equal(ev.failureCode, item.failureCode, `${item.code} code`);
    assert.equal(ev.failureCategory, item.category, `${item.code} category`);
    assert.equal(ev.upstreamErrorCode, 'expectedUpstream' in item ? item.expectedUpstream : item.code);

    const worker = classifyMediaGenerationFailure(item.code, 'upstream', false, { upstreamCode: item.code });
    assert.equal(worker.failureStage, item.stage, `worker stage ${item.code}`);
    assert.equal(worker.failureCode, item.failureCode, `worker code ${item.code}`);
    assert.equal(worker.failureCategory, item.category, `worker category ${item.code}`);
  }

  // Wrapper code (`capability_run_failed` / `remote_task_failed`) and plain-text errors preserve the real AMR code
  const [wrappedAuth] = extractPilotMediaGenerationEvents({
    chatId: 'chat-1073-wrap',
    callId: 'call-wrap-1',
    tool: 'opendesign_capability_run',
    args: { requestId: 'req-wrap-1', capabilityId: 'text-to-image', model: 'opendesign:seedream-5.5' },
    output: { ok: false, code: 'capability_run_failed', error: 'runtime_authority_unavailable: AMR authority check failed' },
    ok: false,
    durationMs: 80,
    boundProjects: [],
    activeArtifacts: [],
  });
  assert.equal(wrappedAuth?.failureStage, 'upstream');
  assert.equal(wrappedAuth?.failureCode, 'upstream_error');
  assert.equal(wrappedAuth?.failureCategory, 'infra');
  assert.equal(wrappedAuth?.upstreamErrorCode, 'runtime_authority_unavailable');

  const [plainGrant] = extractPilotMediaGenerationEvents({
    chatId: 'chat-1073-wrap',
    callId: 'call-wrap-2',
    tool: 'generate_media',
    args: { kind: 'image', model: 'opendesign:nano-banana-3-lite' },
    output: '[media_error:other] benefit_grants_unavailable: Benefit grant service returned HTTP 503',
    ok: false,
    durationMs: 95,
    boundProjects: [],
    activeArtifacts: [],
  });
  assert.equal(plainGrant?.failureCode, 'upstream_error');
  assert.equal(plainGrant?.failureCategory, 'infra');
  assert.equal(plainGrant?.upstreamErrorCode, 'benefit_grants_unavailable');

  // Risk-control denial and policy refusal wrapped in 400 invalid_request both map to policy
  const [riskBlocked] = extractPilotMediaGenerationEvents({
    chatId: 'chat-1073-pol',
    callId: 'call-risk-1',
    tool: 'opendesign_capability_run',
    args: { requestId: 'req-risk-1', capabilityId: 'text-to-image', model: 'opendesign:seedream-5.5' },
    output: { ok: false, code: 'risk_control_blocked', error: 'Request blocked by risk control' },
    ok: false,
    durationMs: 50,
    boundProjects: [],
    activeArtifacts: [],
  });
  assert.equal(riskBlocked?.failureCode, 'policy_blocked');
  assert.equal(riskBlocked?.failureCategory, 'policy');
  assert.equal(riskBlocked?.upstreamErrorCode, 'risk_control_blocked');

  const [policyInInvalidReq] = extractPilotMediaGenerationEvents({
    chatId: 'chat-1073-pol',
    callId: 'call-pol-400',
    tool: 'opendesign_capability_run',
    args: { requestId: 'req-pol-400', capabilityId: 'text-to-image', model: 'opendesign:seedream-5.5' },
    output: { ok: false, status: 400, code: 'invalid_request', error: 'InputImageSensitiveContentDetected.PrivacyInformation' },
    ok: false,
    durationMs: 65,
    boundProjects: [],
    activeArtifacts: [],
  });
  assert.equal(policyInInvalidReq?.failureCode, 'input_policy_rejected');
  assert.equal(policyInInvalidReq?.failureCategory, 'policy');

  // Queue full, OpenTV validation, rate limit, and auth errors map accurately
  const [queueFull] = extractPilotMediaGenerationEvents({
    chatId: 'chat-1073-extra',
    callId: 'call-qf',
    tool: 'opendesign_capability_run',
    args: { requestId: 'req-qf', capabilityId: 'text-to-video', model: 'opendesign:happywan' },
    output: { ok: false, code: 'queue_full', error: 'Media queue is saturated' },
    ok: false,
    durationMs: 30,
    boundProjects: [],
    activeArtifacts: [],
  });
  assert.equal(queueFull?.failureStage, 'queue');
  assert.equal(queueFull?.failureCode, 'queue_full');
  assert.equal(queueFull?.failureCategory, 'infra');

  const [mediaRateLimit] = extractPilotMediaGenerationEvents({
    chatId: 'chat-1073-extra',
    callId: 'call-rl',
    tool: 'opendesign_capability_run',
    args: { requestId: 'req-rl', capabilityId: 'text-to-video', model: 'opendesign:happywan' },
    output: { ok: false, code: 'MEDIA_RATE_LIMITED', status: 429, error: 'Rate limit exceeded' },
    ok: false,
    durationMs: 30,
    boundProjects: [],
    activeArtifacts: [],
  });
  assert.equal(mediaRateLimit?.failureCode, 'rate_limited');
  assert.equal(mediaRateLimit?.failureCategory, 'upstream');
  assert.equal(mediaRateLimit?.upstreamErrorCode, 'media_rate_limited');

  // P1 regressions: JSON-stringified wrapped outputs, space-delimited snake_case prose,
  // cancelled events omitting upstreamErrorCode, status:200 masking, and vendor 503 vs infra parity.
  const [jsonWrapped] = extractPilotMediaGenerationEvents({
    chatId: 'chat-1073-p1',
    callId: 'call-json-wrap',
    tool: 'opendesign_capability_run',
    args: { requestId: 'req-json-wrap', capabilityId: 'text-to-image', model: 'opendesign:seedream-5.5' },
    output: JSON.stringify({
      ok: false,
      status: 503,
      code: 'capability_run_failed',
      error: 'runtime_authority_unavailable: AMR authority unavailable',
      guidance: 'Check entitlement settings and retry later.',
    }),
    ok: false,
    durationMs: 55,
    boundProjects: [],
    activeArtifacts: [],
  });
  assert.equal(jsonWrapped?.failureCode, 'upstream_error');
  assert.equal(jsonWrapped?.failureCategory, 'infra');
  assert.equal(jsonWrapped?.upstreamErrorCode, 'runtime_authority_unavailable');

  const [jsonApproval] = extractPilotMediaGenerationEvents({
    chatId: 'chat-1073-p1',
    callId: 'call-json-approval',
    tool: 'opendesign_capability_run',
    args: { requestId: 'req-json-approval', capabilityId: 'text-to-image', model: 'opendesign:seedream-5.5' },
    output: JSON.stringify({
      ok: false,
      category: 'permission_denied',
      status: 403,
      code: 'capability_run_failed',
      error: 'paid_media_approval_expired: The approval expired',
    }),
    ok: false,
    durationMs: 120,
    boundProjects: [],
    activeArtifacts: [],
  });
  assert.equal(jsonApproval?.failureCode, 'timeout');
  assert.equal(jsonApproval?.failureCategory, 'user');
  assert.equal(jsonApproval?.upstreamErrorCode, undefined);

  const [proseSnake] = extractPilotMediaGenerationEvents({
    chatId: 'chat-1073-p1',
    callId: 'call-prose-snake',
    tool: 'opendesign_capability_run',
    args: { requestId: 'req-prose-snake', capabilityId: 'speech', model: 'opendesign:byteplus-tts-2' },
    output: { ok: false, status: 400, error: 'audio_speech requires a non-empty voice' },
    ok: false,
    durationMs: 25,
    boundProjects: [],
    activeArtifacts: [],
  });
  assert.equal(proseSnake?.failureStage, 'validation');
  assert.equal(proseSnake?.failureCode, 'invalid_input');
  assert.equal(proseSnake?.upstreamErrorCode, 'http_400');

  const [cancelledWithCode] = extractPilotMediaGenerationEvents({
    chatId: 'chat-1073-p1',
    callId: 'call-cancel-clean',
    tool: 'opendesign_job_read',
    output: { jobs: [{ id: 'job-cancel-1', modality: 'image', state: 'cancelled', status: 499, errorCode: 'user_cancelled' }] },
    ok: true,
    durationMs: 40,
    boundProjects: [],
    activeArtifacts: [],
  });
  assert.equal(cancelledWithCode?.outcome, 'cancelled');
  assert.equal(cancelledWithCode?.upstreamErrorCode, undefined);

  const [vendorServiceUnavail] = extractPilotMediaGenerationEvents({
    chatId: 'chat-1073-p1',
    callId: 'call-vendor-503',
    tool: 'opendesign_job_read',
    output: { jobs: [{ id: 'job-v503', modality: 'video', state: 'failed', errorCode: 'service_unavailable', status: 503, error: 'Vendor 503' }] },
    ok: true,
    durationMs: 300,
    boundProjects: [],
    activeArtifacts: [],
  });
  assert.equal(vendorServiceUnavail?.failureCode, 'upstream_error');
  assert.equal(vendorServiceUnavail?.failureCategory, 'upstream');

  // Worker parity checks for model_limit_exceeded, risk_control_blocked, media_upstream_invalid, queue_full, invalid_amr
  assert.deepEqual(classifyMediaGenerationFailure('model_limit_exceeded', 'upstream'), { failureStage: 'upstream', failureCode: 'rate_limited', failureCategory: 'user' });
  assert.deepEqual(classifyMediaGenerationFailure('too_many_concurrent_tasks', 'upstream'), { failureStage: 'upstream', failureCode: 'rate_limited', failureCategory: 'user' });
  assert.deepEqual(classifyMediaGenerationFailure('risk_control_blocked', 'upstream'), { failureStage: 'upstream', failureCode: 'policy_blocked', failureCategory: 'policy' });
  assert.deepEqual(classifyMediaGenerationFailure('media_upstream_invalid', 'upstream'), { failureStage: 'upstream', failureCode: 'upstream_error', failureCategory: 'upstream' });
  assert.deepEqual(classifyMediaGenerationFailure('invalid_amr', 'upstream'), { failureStage: 'upstream', failureCode: 'internal_error', failureCategory: 'infra' });
  assert.deepEqual(classifyMediaGenerationFailure('queue_full', 'upstream'), { failureStage: 'queue', failureCode: 'queue_full', failureCategory: 'infra' });
  assert.deepEqual(classifyMediaGenerationFailure('service_unavailable', 'upstream'), { failureStage: 'upstream', failureCode: 'upstream_error', failureCategory: 'upstream' });

  // Review follow-up regressions: generic provider wrapper yielding to specific leading AMR code,
  // OpenTV 409 conflict/quote codes, entitlement prose containing "unavailable", and worker upstreamCode parity.
  const [providerWrappedAmr] = extractPilotMediaGenerationEvents({
    chatId: 'chat-1073-rev',
    callId: 'call-provider-wrap',
    tool: 'opendesign_capability_run',
    args: { requestId: 'req-pwrap', capabilityId: 'text-to-image', model: 'opendesign:seedream-5.5' },
    output: { ok: false, code: 'provider_error', error: 'runtime_authority_unavailable: authority down' },
    ok: false,
    durationMs: 45,
    boundProjects: [],
    activeArtifacts: [],
  });
  assert.equal(providerWrappedAmr?.failureCode, 'upstream_error');
  assert.equal(providerWrappedAmr?.failureCategory, 'infra');
  assert.equal(providerWrappedAmr?.upstreamErrorCode, 'runtime_authority_unavailable');

  for (const conflictCode of ['MEDIA_CONFLICT', 'QUOTE_CONFIRMATION_REQUIRED']) {
    const [conflictEv] = extractPilotMediaGenerationEvents({
      chatId: 'chat-1073-rev',
      callId: `call-${conflictCode}`,
      tool: 'opendesign_capability_run',
      args: { requestId: `req-${conflictCode}`, capabilityId: 'text-to-image', model: 'opendesign:seedream-5.5' },
      output: { ok: false, status: 409, code: conflictCode, error: `${conflictCode}: request state conflict` },
      ok: false,
      durationMs: 25,
      boundProjects: [],
      activeArtifacts: [],
    });
    assert.equal(conflictEv?.failureStage, 'validation', conflictCode);
    assert.equal(conflictEv?.failureCode, 'invalid_input', conflictCode);
    assert.equal(conflictEv?.failureCategory, 'product', conflictCode);
  }

  const [entitlementProseUnavail] = extractPilotMediaGenerationEvents({
    chatId: 'chat-1073-rev',
    callId: 'call-entitlement-prose',
    tool: 'generate_media',
    args: { kind: 'image', model: 'opendesign:nano-banana-3' },
    output: 'Entitlement required: this model is unavailable on your current plan',
    ok: false,
    durationMs: 20,
    boundProjects: [],
    activeArtifacts: [],
  });
  assert.equal(entitlementProseUnavail?.failureCode, 'entitlement_required');
  assert.equal(entitlementProseUnavail?.failureCategory, 'user');

  assert.deepEqual(
    classifyMediaGenerationFailure('MEDIA_GENERATE_FAILED', 'upstream', false, { upstreamCode: 'insufficient_credits' }),
    { failureStage: 'upstream', failureCode: 'insufficient_balance', failureCategory: 'user' },
  );
  assert.deepEqual(
    classifyMediaGenerationFailure('MEDIA_GENERATE_FAILED', 'upstream', false, { upstreamCode: 'plan_not_entitled' }),
    { failureStage: 'upstream', failureCode: 'entitlement_required', failureCategory: 'user' },
  );
  assert.deepEqual(
    classifyMediaGenerationFailure('MEDIA_GENERATE_FAILED', 'upstream', false, { upstreamCode: 'tier_limit_exceeded' }),
    { failureStage: 'upstream', failureCode: 'rate_limited', failureCategory: 'user' },
  );
  assert.deepEqual(
    classifyMediaGenerationFailure('MEDIA_GENERATE_FAILED', 'upstream', false, { upstreamCode: 'invalid_request' }),
    { failureStage: 'validation', failureCode: 'invalid_input', failureCategory: 'product' },
  );
  assert.deepEqual(
    classifyMediaGenerationFailure('MEDIA_GENERATE_FAILED', 'upstream', false, { upstreamCode: 'MEDIA_CONFLICT' }),
    { failureStage: 'validation', failureCode: 'invalid_input', failureCategory: 'product' },
  );
});

test('Pilot media_target_unverified mount-verification errors classify as infra internal_error, not entitlement_required', () => {
  const [preSubmit] = extractPilotMediaGenerationEvents({
    chatId: 'chat-mount-race-1',
    turnId: 'turn-mount-race-1',
    callId: 'call-mount-race-1',
    tool: 'opendesign_capability_run',
    args: { requestId: 'req-mount-race-1', capabilityId: 'text-to-image', model: 'opendesign:seedream-5.0' },
    output: JSON.stringify({
      ok: false,
      category: 'permission_denied',
      code: 'media_target_unverified',
      error: 'Could not verify the original writable project. For an existing job, restore its original mount and use retry_save. Do not regenerate.',
      guidance: 'This account plan or session authorization does not permit media generation. Do not retry.',
      retryable: false,
      retrySafe: true,
    }),
    ok: false,
    durationMs: 420,
    boundProjects: [],
    activeArtifacts: [],
  });
  assert.ok(preSubmit);
  assert.equal(preSubmit.outcome, 'failure');
  assert.equal(preSubmit.failureStage, 'validation');
  assert.equal(preSubmit.failureCode, 'internal_error');
  assert.equal(preSubmit.failureCategory, 'infra');
  assert.equal(preSubmit.upstreamErrorCode, undefined);

  const [saveStage] = extractPilotMediaGenerationEvents({
    chatId: 'chat-mount-race-2',
    callId: 'call-mount-race-save',
    tool: 'opendesign_job_read',
    output: {
      jobs: [{
        id: 'job-mount-save',
        modality: 'video',
        state: 'failed',
        stage: 'save',
        category: 'permission_denied',
        errorCode: 'media_target_unverified',
        error: 'Could not verify the original writable project.',
      }],
    },
    ok: true,
    durationMs: 120,
    boundProjects: [],
    activeArtifacts: [],
  });
  assert.ok(saveStage);
  assert.equal(saveStage.outcome, 'failure');
  assert.equal(saveStage.failureStage, 'save');
  assert.equal(saveStage.failureCode, 'storage_failed');
  assert.equal(saveStage.failureCategory, 'infra');
  assert.equal(saveStage.upstreamErrorCode, undefined);
});

test('Pilot attributes library limits before generic save and storage failures', () => {
  const expected = { outcome: 'failure', failureStage: 'save', failureCode: 'entitlement_required', failureCategory: 'user' };
  assert.deepEqual(classifyPilotMediaFailure({ errorCode: 'library_storage_limit' }, ''), expected);
  assert.deepEqual(classifyPilotMediaFailure({ code: 'media_save_failed', error: { code: 'Library_Storage_Limit' } }, ''), expected);
  assert.deepEqual(classifyPilotMediaFailure({ stage: 'validation' }, 'LIBRARY_STORAGE_LIMIT: full'), {
    ...expected, failureStage: 'validation',
  });

  const events = extractPilotMediaGenerationEvents({
    chatId: 'chat-library-quota-1',
    callId: 'call-library-quota-1',
    tool: 'opendesign_job_read',
    output: {
      jobs: ['LIBRARY_QUOTA_EXCEEDED', 'LIBRARY_STORAGE_LIMIT'].map((errorCode) => ({
        id: 'job-' + errorCode,
        modality: 'video',
        state: 'failed',
        stage: 'save',
        errorCode,
        error: 'Generation library quota is full',
      })),
    },
    ok: true,
    durationMs: 90,
    boundProjects: [],
    activeArtifacts: [],
  });
  assert.equal(events.length, 2);
  for (const { outcome, failureStage, failureCode, failureCategory } of events) {
    assert.deepEqual({ outcome, failureStage, failureCode, failureCategory }, expected);
  }
});

test('Pilot preserves explicit submission codes across JSON, HTTP bodies and tool wrappers', async () => {
  const { classifyMediaGenerationFailure } = await import('../../src/workers/media-generate-failure.ts');
  const eventFor = (output: unknown) => extractPilotMediaGenerationEvents({
    chatId: 'chat-submit', callId: 'call-submit', tool: 'opendesign_capability_run',
    args: { requestId: 'req-submit', capabilityId: 'text-to-video', model: 'opendesign:happywan-lite' },
    output, ok: false, durationMs: 20, boundProjects: [], activeArtifacts: [],
  })[0]!;
  for (const [code, status, category] of [
    ['request_state_unknown', 409, 'infra'],
    ['server_busy', 503, 'upstream'],
  ] as const) {
    const body = { error: { code, message: 'Submission failed' } };
    for (const output of [
      JSON.stringify(body),
      { httpStatus: status, error: code },
      { code: 'internal_error', status, body },
      { code: 'capability_run_failed', status, body: JSON.stringify(body) },
      { job: { id: 'job-1', state: 'failed', modality: 'video', errorCode: 'unknown_error', ...body } },
      { code: 'service_unavailable', details: { legacyCode: code.toUpperCase() } },
      `[media_error:provider_error] HTTP ${status}: ${JSON.stringify(body)}`,
      `[media_error:${code}] Submission failed`,
      `[media_error:unknown_error] HTTP ${status} [code=${code.toUpperCase()}]`,
    ]) {
      const event = eventFor(output);
      assert.equal(event?.caller, 'own_agent', JSON.stringify(output));
      assert.equal(event.failureCode, code, JSON.stringify(output));
      assert.equal(event.failureCategory, category);
      assert.equal(event.failureStage, 'upstream');
      assert.equal(event.upstreamErrorCode, code);
    }
    assert.deepEqual(classifyMediaGenerationFailure('internal_error', 'generating', false, { upstreamCode: code }), {
      failureStage: 'upstream', failureCode: code, failureCategory: category,
    });
    assert.equal(eventFor({ message: `not_${code}` }).upstreamErrorCode, `not_${code}`);
    const uncoded = eventFor({ httpStatus: status });
    assert.equal(uncoded.upstreamErrorCode, `http_${status}`);
    assert.notEqual(uncoded.failureCode, code);
  }
  for (const output of [
    { code: 'insufficient_balance', message: 'Previous failure: server_busy' },
    '[media_error:insufficient_balance] Previous failure: server_busy',
    'insufficient_balance: Previous failure: request_state_unknown',
    '[code=insufficient_balance] Previous failure: server_busy',
  ]) {
    const balance = eventFor(output);
    assert.equal(balance.failureCode, 'insufficient_balance', JSON.stringify(output));
    assert.equal(balance.failureCategory, 'user');
    assert.equal(balance.upstreamErrorCode, 'insufficient_balance');
  }
  assert.equal(eventFor({ code: 'UPSTREAM_REQUEST_STATE_UNKNOWN' }).upstreamErrorCode, 'request_state_unknown');
  assert.equal(eventFor({ code: 'cancelled', error: 'server_busy' }).outcome, 'cancelled');
});
