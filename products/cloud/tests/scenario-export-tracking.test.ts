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
  const exports: Array<{ actor: CloudTrackingBridgeActor; event: CloudBridgeExportFinishedEvent }> = [];
  const hooks: CloudTrackingBridgeHooks = {
    onWorkCreated() {},
    onWorkUsableReached() {},
    async onTurnStarted() {
      return { isWorkUsableBeforeTurn: false };
    },
    onTurnFinished() {},
    onFeedbackSubmitted() {},
    onExportFinished(actor, event) {
      exports.push({ actor, event });
    },
  };
  return { hooks, exports };
}

function createStubHost(): ScenarioHost {
  return {
    origin: () => 'http://127.0.0.1:4100',
    assets: async () => ({ items: [] }),
    resolveAsset: async () => null,
    createMotionProject: async () => ({ project: { id: 'm1' } }),
    exportMotionArchive: async () => ({ archive: null }),
  };
}

function toCanonicalV2ExportRecord(
  actor: CloudTrackingBridgeActor,
  event: CloudBridgeExportFinishedEvent,
): Record<string, unknown> {
  const now = new Date().toISOString();
  return {
    event_id: deterministicV2EventId('export_finished', event.exportId, event.attemptNo),
    event_name: 'export_finished',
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
    studio: event.studio,
    work_type: event.workType,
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

test('ScenarioRuns.exportBundle emits contract-valid 2.0 export_finished across ads/motion/design scenarios on success and failure', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'om-scenario-export-track-'));
  const { hooks, exports } = createHooksRecorder();
  installCloudTrackingBridgeHooks(hooks);
  clearCloudTrackingActorCacheForTests();

  try {
    const runs = new ScenarioRuns(dir);
    const actor = createTestActor();

    // 1. Multi-channel Ads workflow -> studio=motion, workType=other
    const adsRun = await runs.create({
      requestId: 'req-scenario-export-create-ads',
      scenarioId: 'black-friday',
      title: 'Black Friday Kit',
      brief: { productName: 'Ceramic Mug' },
    });
    const okAds = await runWithCloudTrackingActor(actor, dir, () =>
      runs.exportBundle({ requestId: 'req-scenario-export-ok-ads', runId: adsRun.run.id }, createStubHost()),
    );
    assert.equal(exports.length, 1);
    assert.equal(exports[0].event.studio, 'motion');
    assert.equal(exports[0].event.workType, 'other');
    assert.equal(exports[0].event.workId, adsRun.run.id);
    assert.equal(exports[0].event.exportId, okAds.bundle.bundleId);
    assert.equal(exports[0].event.format, 'source_zip');
    assert.equal(exports[0].event.outcome, 'success');
    assert.deepEqual(validateV2Event(toCanonicalV2ExportRecord(exports[0].actor, exports[0].event)), { ok: true, errors: [] });

    // 2. Motion full-chain & Gemini animation workflows -> studio=motion, workType=motion, hasManualEdit=false (2.0 required)
    const motionRun = await runs.create({
      requestId: 'req-scenario-export-create-motion',
      scenarioId: 'motion-full-chain',
      title: 'Launch Film Kit',
      brief: {},
    });
    await runWithCloudTrackingActor(actor, dir, () =>
      runs.exportBundle({ requestId: 'req-scenario-export-ok-motion', runId: motionRun.run.id }, createStubHost()),
    );
    assert.equal(exports.length, 2);
    assert.equal(exports[1].event.studio, 'motion');
    assert.equal(exports[1].event.workType, 'motion');
    assert.equal(exports[1].event.hasManualEdit, false);
    assert.deepEqual(validateV2Event(toCanonicalV2ExportRecord(exports[1].actor, exports[1].event)), { ok: true, errors: [] });

    const geminiRun = await runs.create({
      requestId: 'req-scenario-export-create-gemini',
      scenarioId: 'gemini-4-neon',
      title: 'Interactive Code Animation Kit',
      brief: {},
    });
    await runWithCloudTrackingActor(actor, dir, () =>
      runs.exportBundle({ requestId: 'req-scenario-export-ok-gemini', runId: geminiRun.run.id }, createStubHost()),
    );
    assert.equal(exports.length, 3);
    assert.equal(exports[2].event.studio, 'motion');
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
    assert.equal(exports[3].event.studio, 'motion');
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
