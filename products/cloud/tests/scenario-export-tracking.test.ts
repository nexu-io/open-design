import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  clearCloudTrackingActorCacheForTests,
  installCloudTrackingBridgeHooks,
  runWithCloudTrackingActor,
} from '../gateway/cloud-tracking-context.ts';
import { ScenarioRuns, type ScenarioHost } from '../gateway/scenario-runs.ts';
import type {
  CloudBridgeExportFinishedEvent,
  CloudBridgeWorkCreatedEvent,
  CloudBridgeWorkUsableEvent,
  CloudTrackingBridgeActor,
  CloudTrackingBridgeHooks,
} from '../shared/cloud-tracking-bridge.ts';
import { deterministicV2EventId, validateV2Event } from '../tracking/v2/contract.ts';
import { TRACKING_V2_PRODUCT, TRACKING_V2_SCHEMA_VERSION } from '../tracking/v2/enums.ts';

function createTestActor(overrides: Partial<CloudTrackingBridgeActor> = {}): CloudTrackingBridgeActor {
  return {
    accountId: 'acc_scenario_export_test',
    externalWorkspaceId: 'ws_scenario_export_test',
    workspaceType: 'personal',
    caller: 'user',
    traceId: 'trace-scenario-export',
    ...overrides,
  };
}

function createHooksRecorder() {
  const created: Array<{ actor: CloudTrackingBridgeActor; event: CloudBridgeWorkCreatedEvent }> = [];
  const usable: Array<{ actor: CloudTrackingBridgeActor; event: CloudBridgeWorkUsableEvent }> = [];
  const exports: Array<{ actor: CloudTrackingBridgeActor; event: CloudBridgeExportFinishedEvent }> = [];
  const hooks: CloudTrackingBridgeHooks = {
    onWorkCreated(actor, event) {
      created.push({ actor, event });
    },
    onWorkUsableReached(actor, event) {
      usable.push({ actor, event });
    },
    async onTurnStarted() {
      return { isWorkUsableBeforeTurn: false };
    },
    onTurnFinished() {},
    onFeedbackSubmitted() {},
    onExportFinished(actor, event) {
      exports.push({ actor, event });
    },
  };
  return { hooks, created, usable, exports };
}

function createStubHost(): ScenarioHost {
  return {
    origin: () => 'http://127.0.0.1:4100',
    assets: async () => ({ items: [] }),
    resolveAsset: async () => null,
    createMotionProject: async () => ({ projectId: 'm1', sessionId: 'sess-1', previewUrl: 'http://127.0.0.1:4100/m1' }),
    exportMotionArchive: async () => ({ archive: null }),
  };
}

function baseServerRecord(
  actor: CloudTrackingBridgeActor,
  eventName: string,
  eventId: string,
  studio: string,
  workType: string,
): Record<string, unknown> {
  const now = new Date().toISOString();
  return {
    event_id: eventId,
    event_name: eventName,
    schema_version: TRACKING_V2_SCHEMA_VERSION,
    occurred_at: now,
    received_at: now,
    emitter: 'server',
    product: TRACKING_V2_PRODUCT,
    surface: 'cloud_web',
    app_version: '2.0.0',
    app_commit: '1234567',
    env: 'test',
    trace_id: actor.traceId ?? 'trace-scenario-export',
    account_id: actor.accountId,
    workspace_id: actor.externalWorkspaceId,
    workspace_type: actor.workspaceType,
    distinct_id: actor.accountId,
    is_internal: false,
    is_bot: false,
    studio,
    work_type: workType,
    device_id: null,
    visit_id: null,
    locale: null,
    timezone: null,
    utc_offset_minutes: null,
    country: null,
    region: null,
    device_type: null,
    os: null,
    browser: null,
  };
}

function toCanonicalV2ExportRecord(
  actor: CloudTrackingBridgeActor,
  event: CloudBridgeExportFinishedEvent,
): Record<string, unknown> {
  return {
    ...baseServerRecord(
      actor,
      'export_finished',
      deterministicV2EventId('export_finished', event.exportId, event.attemptNo),
      event.studio,
      event.workType,
    ),
    export_id: event.exportId,
    attempt_no: event.attemptNo,
    work_id: event.workId,
    format: event.format,
    ...(event.hasManualEdit !== undefined ? { has_manual_edit: event.hasManualEdit } : {}),
    ...(event.chatId ? { chat_id: event.chatId } : {}),
    caller: event.caller,
    ...(event.clientApp ? { client_app: event.clientApp } : {}),
    outcome: event.outcome,
    ...(event.failureStage ? { failure_stage: event.failureStage } : {}),
    ...(event.failureCode ? { failure_code: event.failureCode } : {}),
    ...(event.failureCategory ? { failure_category: event.failureCategory } : {}),
    duration_ms: event.durationMs,
  };
}

function toCanonicalV2WorkCreatedRecord(
  actor: CloudTrackingBridgeActor,
  event: CloudBridgeWorkCreatedEvent,
): Record<string, unknown> {
  return {
    ...baseServerRecord(
      actor,
      'work_created',
      deterministicV2EventId('work_created', event.workId),
      event.studio,
      event.workType,
    ),
    work_id: event.workId,
    create_mode: event.createMode,
    ...(event.templateId ? { template_id: event.templateId } : {}),
    ...(event.sourceWorkId ? { source_work_id: event.sourceWorkId } : {}),
    ...(event.chatId ? { chat_id: event.chatId } : {}),
    caller: event.caller,
    ...(event.clientApp ? { client_app: event.clientApp } : {}),
  };
}

function toCanonicalV2WorkUsableRecord(
  actor: CloudTrackingBridgeActor,
  event: CloudBridgeWorkUsableEvent,
  usableSeq = 1,
): Record<string, unknown> {
  return {
    ...baseServerRecord(
      actor,
      'work_usable_reached',
      deterministicV2EventId('work_usable_reached', event.workId, usableSeq),
      event.studio,
      event.workType,
    ),
    work_id: event.workId,
    usable_seq: usableSeq,
    verification: event.verification,
    ...(event.hasManualEdit !== undefined ? { has_manual_edit: event.hasManualEdit } : {}),
    since_created_ms: 100,
  };
}

test('ScenarioRuns emits contract-valid 2.0 work_created, work_usable_reached, and export_finished with studio=marketing', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'om-scenario-export-track-'));
  const { hooks, created, usable, exports } = createHooksRecorder();
  installCloudTrackingBridgeHooks(hooks);
  clearCloudTrackingActorCacheForTests();

  try {
    const runs = new ScenarioRuns(dir);
    const actor = createTestActor();

    // 1. Multi-channel Ads workflow -> studio=marketing, workType=other
    const adsRun = await runWithCloudTrackingActor(actor, dir, () =>
      runs.create({
        requestId: 'req-scenario-export-create-ads',
        scenarioId: 'black-friday',
        title: 'Black Friday Kit',
        brief: { productName: 'Ceramic Mug' },
      }),
    );
    assert.equal(created.length, 1);
    assert.equal(created[0].event.studio, 'marketing');
    assert.equal(created[0].event.workType, 'other');
    assert.equal(created[0].event.workId, adsRun.run.id);
    assert.equal(created[0].event.createMode, 'template');
    assert.equal(created[0].event.templateId, 'black-friday');
    assert.deepEqual(validateV2Event(toCanonicalV2WorkCreatedRecord(created[0].actor, created[0].event)), { ok: true, errors: [] });

    // Replaying the same requestId returns receipt without duplicate work_created
    await runWithCloudTrackingActor(actor, dir, () =>
      runs.create({
        requestId: 'req-scenario-export-create-ads',
        scenarioId: 'black-friday',
        title: 'Black Friday Kit',
        brief: { productName: 'Ceramic Mug' },
      }),
    );
    assert.equal(created.length, 1);

    // Adding a script-only iteration must NOT prematurely emit work_usable_reached
    const afterScript = await runWithCloudTrackingActor(actor, dir, () =>
      runs.addIteration({
        runId: adsRun.run.id,
        expectedRevision: adsRun.run.revision,
        requestId: 'req-scenario-add-script-iter',
        stepId: adsRun.run.activeStepId,
        iteration: {
          source: 'manual',
          outputs: [{ type: 'script', text: 'Holiday promo script v1' }],
        },
      }),
    );
    assert.equal(usable.length, 0);

    // Completing a real generated media job via sync emits contract-valid work_usable_reached
    const mediaStepId = Object.keys(afterScript.run.steps).find((k) => k !== afterScript.run.activeStepId)!;
    const syncHost: ScenarioHost = {
      ...createStubHost(),
      assets: async (input) => {
        if (input.action === 'generate') {
          return { job: { id: 'job-mkt-gen-1', state: 'queued' } };
        }
        if (input.action === 'status') {
          return {
            job: {
              id: 'job-mkt-gen-1',
              state: 'completed',
              libraryAssets: [{ assetId: 'asset-mkt-1', versionId: 'ver-mkt-1' }],
            },
          };
        }
        return { items: [] };
      },
      resolveAsset: async (ref) => ({
        asset: { id: ref.assetId, name: 'Hero Banner', modality: 'image' },
        version: { id: ref.versionId ?? 'ver-mkt-1', name: 'v1', sha256: 'abc' },
        filename: 'hero.png',
      }),
    };
    const afterGen = await runWithCloudTrackingActor(actor, dir, () =>
      runs.generate(
        {
          runId: adsRun.run.id,
          expectedRevision: afterScript.run.revision,
          requestId: 'req-scenario-gen-img',
          stepId: mediaStepId,
          modality: 'image',
          prompt: 'Hero product shot',
        },
        syncHost,
      ),
    );
    assert.equal(usable.length, 0);
    await runWithCloudTrackingActor(actor, dir, () => runs.sync({ runId: afterGen.run.id }, syncHost));
    assert.equal(usable.length, 1);
    assert.equal(usable[0].event.studio, 'marketing');
    assert.equal(usable[0].event.workType, 'other');
    assert.equal(usable[0].event.workId, adsRun.run.id);
    assert.match(usable[0].event.dedupKey, /^scenario:[a-f0-9]{32}$/);
    assert.deepEqual(validateV2Event(toCanonicalV2WorkUsableRecord(usable[0].actor, usable[0].event)), { ok: true, errors: [] });

    const okAds = await runWithCloudTrackingActor(actor, dir, () =>
      runs.exportBundle({ requestId: 'req-scenario-export-ok-ads', runId: adsRun.run.id }, createStubHost()),
    );
    assert.equal(exports.length, 1);
    assert.equal(exports[0].event.studio, 'marketing');
    assert.equal(exports[0].event.workType, 'other');
    assert.equal(exports[0].event.workId, adsRun.run.id);
    assert.equal(exports[0].event.exportId, okAds.bundle.bundleId);
    assert.equal(exports[0].event.format, 'source_zip');
    assert.equal(exports[0].event.outcome, 'success');
    assert.deepEqual(validateV2Event(toCanonicalV2ExportRecord(exports[0].actor, exports[0].event)), { ok: true, errors: [] });

    // 2. Motion full-chain & Gemini animation workflows -> studio=marketing, workType=motion, hasManualEdit=false (2.0 required)
    const motionRun = await runWithCloudTrackingActor(actor, dir, () =>
      runs.create({
        requestId: 'req-scenario-export-create-motion',
        scenarioId: 'motion-full-chain',
        title: 'Launch Film Kit',
        brief: {},
      }),
    );
    assert.equal(created.length, 2);
    assert.equal(created[1].event.studio, 'marketing');
    assert.equal(created[1].event.workType, 'motion');
    await runWithCloudTrackingActor(actor, dir, () =>
      runs.exportBundle({ requestId: 'req-scenario-export-ok-motion', runId: motionRun.run.id }, createStubHost()),
    );
    assert.equal(exports.length, 2);
    assert.equal(exports[1].event.studio, 'marketing');
    assert.equal(exports[1].event.workType, 'motion');
    assert.equal(exports[1].event.hasManualEdit, false);
    assert.deepEqual(validateV2Event(toCanonicalV2ExportRecord(exports[1].actor, exports[1].event)), { ok: true, errors: [] });

    const geminiRun = await runWithCloudTrackingActor(actor, dir, () =>
      runs.create({
        requestId: 'req-scenario-export-create-gemini',
        scenarioId: 'gemini-4-neon',
        title: 'Interactive Code Animation Kit',
        brief: {},
      }),
    );
    assert.equal(created.length, 3);
    assert.equal(created[2].event.studio, 'marketing');
    assert.equal(created[2].event.workType, 'motion');
    await runWithCloudTrackingActor(actor, dir, () =>
      runs.exportBundle({ requestId: 'req-scenario-export-ok-gemini', runId: geminiRun.run.id }, createStubHost()),
    );
    assert.equal(exports.length, 3);
    assert.equal(exports[2].event.studio, 'marketing');
    assert.equal(exports[2].event.workType, 'motion');
    assert.equal(exports[2].event.hasManualEdit, false);
    assert.deepEqual(validateV2Event(toCanonicalV2ExportRecord(exports[2].actor, exports[2].event)), { ok: true, errors: [] });

    // 3. Failure path emits outcome=failure + validation error fields
    await assert.rejects(
      () =>
        runWithCloudTrackingActor(actor, dir, () =>
          runs.exportBundle(
            {
              requestId: 'req-scenario-export-bad-step',
              runId: adsRun.run.id,
              stepIds: ['nonexistent-step-id'],
            },
            createStubHost(),
          ),
        ),
      /STEP_NOT_FOUND|Unknown step|INVALID_ARGUMENT/i,
    );

    assert.equal(exports.length, 4);
    assert.equal(exports[3].event.studio, 'marketing');
    assert.equal(exports[3].event.workType, 'other');
    assert.equal(exports[3].event.format, 'source_zip');
    assert.equal(exports[3].event.outcome, 'failure');
    assert.equal(exports[3].event.failureStage, 'validation');
    assert.equal(exports[3].event.failureCode, 'invalid_project');
    assert.equal(exports[3].event.failureCategory, 'user');
    assert.deepEqual(validateV2Event(toCanonicalV2ExportRecord(exports[3].actor, exports[3].event)), { ok: true, errors: [] });
  } finally {
    installCloudTrackingBridgeHooks(null);
    clearCloudTrackingActorCacheForTests();
    await rm(dir, { recursive: true, force: true });
  }
});
