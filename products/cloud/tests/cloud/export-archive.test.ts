import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getEventListeners } from 'node:events';
import { setImmediate } from 'node:timers/promises';
import { DatabaseSync } from 'node:sqlite';
import { drizzle } from 'drizzle-orm/pg-proxy';
import { runWithMotionProjectScope } from '../../gateway/cloud/motion-projects.ts';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { DEFAULT_PAT_SCOPES, type AuthContext } from '../../src/contracts/auth.ts';
import type { Database } from '../../src/db/client.ts';
import {
  EXPORT_ARCHIVE_JOB_OPTIONS,
  buildExportArchiveJobId,
} from '../../src/infra/queues.ts';
import { createExportRoutes } from '../../src/routes/exports.ts';
import { extractExportVerificationDurationSec } from '../../shared/export-spec.ts';
import type { SuperAgentArtifact } from '../../shared/super-agent.ts';
import { resolveMotionDeliverableMeta } from '../../src/services/motion-deliverables.ts';
import { ExportService, type ExportJobRecord, type ExportServiceDeps } from '../../src/services/export-service.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import {
  exportArchiveJobId,
  loadExportArchives,
  requestExportArchive,
} from '../../src/services/export-archive.ts';
const WID = '11111111-1111-4111-8111-111111111111';
const UID = '33333333-3333-4333-8333-333333333333';
const EXPORT_V1 = '44444444-4444-4444-8444-444444444444';
const EXPORT_V2 = '55555555-5555-4555-8555-555555555555';
/** A queue-driven stand-in for the Drizzle calls the archive service makes. */
function fakeDb(selectQueue: unknown[][], updateReturning: unknown[] = [], created = false) {
  const queue = [...selectQueue];
  const selectConditions: SQL[] = [];
  const inserts: unknown[] = [];
  const updates: unknown[] = [];
  const thenable = (rows: unknown[]) => {
    const chain: Record<string, unknown> = {
      from: () => chain,
      where: () => chain,
      limit: () => chain,
      returning: () => Promise.resolve(rows),
      onConflictDoNothing: () => chain,
      then: (ok: (v: unknown) => unknown, err?: (e: unknown) => unknown) => Promise.resolve(rows).then(ok, err),
    };
    return chain;
  };
  const db = {
    select: () => {
      const chain: Record<string, unknown> = {
        from: () => chain,
        leftJoin: (_table: unknown, on: SQL) => {
          selectConditions.push(on);
          return chain;
        },
        innerJoin: (_table: unknown, on: SQL) => {
          selectConditions.push(on);
          return chain;
        },
        where: (condition: SQL) => {
          selectConditions.push(condition);
          return chain;
        },
        limit: () => chain,
        then: (ok: (v: unknown) => unknown, err?: (e: unknown) => unknown) =>
          Promise.resolve(queue.shift() ?? []).then(ok, err),
      };
      return chain;
    },
    insert: () => ({
      values(values: unknown) {
        inserts.push(values);
        return thenable(created ? [{ id: (values as { id: string }).id }] : []);
      },
    }),
    update: () => ({
      set(values: unknown) {
        updates.push(values);
        return thenable(updateReturning);
      },
    }),
  };
  return { db: db as unknown as Database, inserts, updates, selectConditions };
}
function archiveRow(state: string, extra: Record<string, unknown> = {}) {
  return {
    id: exportArchiveJobId(EXPORT_V1),
    state,
    resultJson: null,
    errorCode: null,
    errorMessage: null,
    updatedAt: new Date('2026-12-10T00:00:00Z'),
    ...extra,
  };
}
function recordingQueue() {
  const enqueued: Array<{ name: string; payload: Record<string, unknown> }> = [];
  return {
    enqueued,
    queues: {
      enqueueMediaIngest: async (name: string, payload: Record<string, unknown>) => {
        enqueued.push({ name, payload });
        return {};
      },
    },
  };
}
describe('export archive: requestExportArchive', () => {
  it('derives one archive job per export, distinct from the export job and from other exports', () => {
    assert.equal(exportArchiveJobId(EXPORT_V1), exportArchiveJobId(EXPORT_V1));
    assert.notEqual(exportArchiveJobId(EXPORT_V1), EXPORT_V1);
    assert.notEqual(exportArchiveJobId(EXPORT_V1), exportArchiveJobId(EXPORT_V2));
    assert.equal(buildExportArchiveJobId('abc'), 'exportarchive__abc');
    assert.deepEqual(EXPORT_ARCHIVE_JOB_OPTIONS, { attempts: 8, backoff: { type: 'exponential', delay: 30_000 } });
  });
  it('records a queued archive job and queues the media worker under the derived job ID', async () => {
    const { db, inserts, updates } = fakeDb([[archiveRow('queued')]], [], true);
    const { queues, enqueued } = recordingQueue();
    const status = await requestExportArchive({ db, queues }, { workspaceId: WID, exportJobId: EXPORT_V1 });
    assert.equal(status.state, 'queued');
    assert.equal(updates.length, 0);
    assert.equal(inserts.length, 1);
    const inserted = inserts[0] as Record<string, unknown>;
    assert.equal(inserted.id, exportArchiveJobId(EXPORT_V1));
    assert.equal(inserted.kind, 'media_ingest');
    // Project pages list a project's queued media_ingest jobs as pending imports; the save must not appear there.
    assert.equal(inserted.projectId, null);
    assert.deepEqual(inserted.inputPayload, { exportJobId: EXPORT_V1 });
    assert.deepEqual(enqueued, [{
      name: 'export_archive',
      payload: { jobId: exportArchiveJobId(EXPORT_V1), workspaceId: WID, exportJobId: EXPORT_V1 },
    }]);
  });

  it('reports a completed save without queueing it again', async () => {
    const { db, updates } = fakeDb([
      [archiveRow('completed', { resultJson: { assetId: 'asset-1', versionId: 'version-1' } })],
      [{ id: 'version-1' }],
    ]);
    const { queues, enqueued } = recordingQueue();
    const status = await requestExportArchive({ db, queues }, { workspaceId: WID, exportJobId: EXPORT_V1 });

    assert.deepEqual({ state: status.state, assetId: status.assetId, versionId: status.versionId }, {
      state: 'completed',
      assetId: 'asset-1',
      versionId: 'version-1',
    });
    assert.equal(enqueued.length, 0);
    assert.equal(updates.length, 0);
  });

  it('saves again when the saved asset version was deleted from the library', async () => {
    const { db, updates } = fakeDb(
      [[archiveRow('completed', { resultJson: { assetId: 'asset-1', versionId: 'version-1' } })], []],
      [archiveRow('queued')],
    );
    const { queues, enqueued } = recordingQueue();
    const status = await requestExportArchive({ db, queues }, { workspaceId: WID, exportJobId: EXPORT_V1 });

    assert.equal(status.state, 'queued');
    assert.equal((updates[0] as Record<string, unknown>).resultJson, null);
    // A new save generation gives the save new library IDs (see handleExportArchiveJob).
    assert.deepEqual((updates[0] as Record<string, unknown>).inputPayload, { exportJobId: EXPORT_V1, saveGeneration: 1 });
    assert.equal(enqueued.length, 1);
  });

  it('queues an existing unfinished save again and marks the new request without changing its state', async () => {
    const touched = { ...archiveRow('running'), updatedAt: new Date() };
    const { db, updates } = fakeDb([[archiveRow('running')]], [touched]);
    const { queues, enqueued } = recordingQueue();
    const status = await requestExportArchive({ db, queues }, { workspaceId: WID, exportJobId: EXPORT_V1 });

    assert.equal(status.state, 'running');
    assert.deepEqual(Object.keys(updates[0] as object), ['updatedAt']);
    assert.equal(status.updatedAt, touched.updatedAt.getTime());
    assert.equal(enqueued.length, 1);
  });

  it('reports the stored state when a concurrent request reset the failed save first', async () => {
    const { db } = fakeDb([[archiveRow('failed')], [archiveRow('running')]], []);
    const { queues } = recordingQueue();
    const status = await requestExportArchive({ db, queues }, { workspaceId: WID, exportJobId: EXPORT_V1 });
    assert.equal(status.state, 'running');
  });

  it('reports the stored state without re-queueing a permanent ASSET_TOO_LARGE failure', async () => {
    const oversized = archiveRow('failed', { errorCode: 'ASSET_TOO_LARGE', errorMessage: 'exceeds 500 MB' });
    const { db, updates } = fakeDb([[oversized]]);
    const { queues, enqueued } = recordingQueue();
    const status = await requestExportArchive({ db, queues }, { workspaceId: WID, exportJobId: EXPORT_V1 });

    assert.equal(status.state, 'failed');
    assert.equal(status.errorCode, 'ASSET_TOO_LARGE');
    assert.equal(updates.length, 0);
    assert.equal(enqueued.length, 0);
  });

  it('resets a failed save to queued, clears the error and queues it again', async () => {
    const failed = archiveRow('failed', { errorCode: 'STORAGE_ERROR', errorMessage: 'boom' });
    const { db, updates } = fakeDb([[failed]], [archiveRow('queued')]);
    const { queues, enqueued } = recordingQueue();
    const status = await requestExportArchive({ db, queues }, { workspaceId: WID, exportJobId: EXPORT_V1 });

    assert.equal(status.state, 'queued');
    assert.equal(status.errorCode, undefined);
    const reset = updates[0] as Record<string, unknown>;
    assert.equal(reset.state, 'queued');
    assert.equal(reset.errorCode, null);
    assert.equal(reset.errorMessage, null);
    assert.equal(enqueued.length, 1);
  });

  it('saves again after a Shelf storage limit refusal, under the same IDs (OPEND-6960)', async () => {
    const refused = archiveRow('failed', { errorCode: 'LIBRARY_STORAGE_LIMIT', errorMessage: 'over the limit' });
    const { db, updates } = fakeDb([[refused]], [archiveRow('queued')]);
    const { queues, enqueued } = recordingQueue();
    const status = await requestExportArchive({ db, queues }, { workspaceId: WID, exportJobId: EXPORT_V1 });

    assert.equal(status.state, 'queued');
    const reset = updates[0] as Record<string, unknown>;
    assert.equal(reset.errorCode, null);
    assert.equal(reset.inputPayload, undefined, 'the save keeps its generation, so it writes the same asset version');
    assert.deepEqual(enqueued, [{
      name: 'export_archive',
      payload: { jobId: exportArchiveJobId(EXPORT_V1), workspaceId: WID, exportJobId: EXPORT_V1 },
    }]);
  });

  it('treats a completed save whose asset version was deleted as never saved', async () => {
    const saved = (exportJobId: string, versionId: string) => ({
      ...archiveRow('completed', { resultJson: { assetId: 'a', versionId } }),
      id: exportArchiveJobId(exportJobId),
    });
    const { db } = fakeDb([[saved(EXPORT_V1, 'kept'), saved(EXPORT_V2, 'deleted')], [{ id: 'kept' }]]);
    const statuses = await loadExportArchives(db, WID, [EXPORT_V1, EXPORT_V2]);
    assert.equal(statuses.get(EXPORT_V1)?.versionId, 'kept');
    assert.equal(statuses.has(EXPORT_V2), false);
  });

  it('counts a saved version only while its asset is out of the Trash', async () => {
    const savedRow = { ...archiveRow('completed', { resultJson: { assetId: 'a', versionId: 'trashed' } }), id: exportArchiveJobId(EXPORT_V1) };
    const { db, selectConditions } = fakeDb([[savedRow], []]);
    const statuses = await loadExportArchives(db, WID, [EXPORT_V1]);
    assert.equal(statuses.has(EXPORT_V1), false);

    // The version lookup joins its asset and requires it not to be trashed.
    const dialect = new PgDialect();
    const [, joinOn, versionWhere] = selectConditions.map((condition) => dialect.sqlToQuery(condition));
    assert.match(joinOn.sql, /"assets"\."id" = "asset_versions"\."asset_id"/);
    assert.match(versionWhere.sql, /"assets"\."trashed" = \$(\d+)/);
    const index = Number(/"assets"\."trashed" = \$(\d+)/.exec(versionWhere.sql)?.[1]) - 1;
    assert.equal(versionWhere.params[index], false);
  });

  it('maps archive rows back to their exports and omits exports never saved', async () => {
    const v2Archive = { ...archiveRow('failed', { errorCode: 'ASSET_TOO_LARGE' }), id: exportArchiveJobId(EXPORT_V2) };
    const { db } = fakeDb([[v2Archive]]);
    const statuses = await loadExportArchives(db, WID, [EXPORT_V1, EXPORT_V2]);

    assert.equal(statuses.has(EXPORT_V1), false);
    assert.deepEqual(statuses.get(EXPORT_V2), {
      state: 'failed',
      errorCode: 'ASSET_TOO_LARGE',
      updatedAt: new Date('2026-12-10T00:00:00Z').getTime(),
    });
  });
});

describe('export archive: POST /exports/:jobId/archive', () => {
  function appFor(auth: AuthContext) {
    const calls: string[] = [];
    const exportService = {
      archiveExport: async (_ctx: AuthContext, jobId: string) => {
        calls.push(jobId);
        return { id: jobId, archive: { state: 'queued', updatedAt: 1 } };
      },
    } as unknown as ExportService;
    return { app: createExportRoutes({ exportService, getAuth: () => auth }), calls };
  }
  const auth = (overrides: Partial<AuthContext> = {}): AuthContext => ({
    workspaceId: WID,
    userId: UID,
    role: 'editor',
    scopes: [...DEFAULT_PAT_SCOPES],
    authMode: 'dev',
    authMethod: 'dev_bypass',
    ...overrides,
  });

  it('queues the save for a workspace editor', async () => {
    const { app, calls } = appFor(auth());
    const res = await app.request(`http://localhost/exports/${EXPORT_V1}/archive`, { method: 'POST' });
    assert.equal(res.status, 202);
    assert.deepEqual(await res.json(), {
      jobId: EXPORT_V1,
      archive: { state: 'queued', updatedAt: 1 },
      job: { id: EXPORT_V1, archive: { state: 'queued', updatedAt: 1 } },
    });
    assert.deepEqual(calls, [EXPORT_V1]);
  });

  it('rejects a viewer and a token without assets:write before saving anything', async () => {
    for (const ctx of [
      auth({ role: 'viewer' }),
      auth({ scopes: DEFAULT_PAT_SCOPES.filter((scope) => scope !== 'assets:write') }),
    ]) {
      const { app, calls } = appFor(ctx);
      const res = await app.request(`http://localhost/exports/${EXPORT_V1}/archive`, { method: 'POST' });
      assert.equal(res.status, 403);
      assert.equal(calls.length, 0);
    }
  });

  it('returns 413 when the archive service rejects a full library quota', async () => {
    const exportService = { archiveExport: async () => { throw new CloudError('LIBRARY_QUOTA_EXCEEDED', 'full', { status: 413 }); } } as unknown as ExportService;
    const app = createExportRoutes({ exportService, getAuth: () => auth() });
    assert.equal((await app.request(`http://localhost/exports/${EXPORT_V1}/archive`, { method: 'POST' })).status, 413);
  });
});


describe('Bounded export status reads', () => {
  const ctx = { workspaceId: WID, userId: UID } as AuthContext;
  const running = {
    id: EXPORT_V1, workspaceId: WID, projectId: UID, state: 'running', createdAt: new Date(), updatedAt: new Date(),
  };
  const options = { projectId: UID, waitMs: 60_000 };

  function fixture(rows: unknown[][], subscribe?: ExportServiceDeps['eventBus']['subscribe']) {
    const { db, selectConditions } = fakeDb(rows);
    let notify: (payload: unknown) => void;
    let reconnect: (() => void) | undefined;
    const calls = { subscribed: 0, released: 0 };
    const eventBus: ExportServiceDeps['eventBus'] = {
      publish: async () => 0,
      subscribe: async (channel, listener) => {
        calls.subscribed++;
        notify = payload => listener(payload, channel);
        if (subscribe) return subscribe(channel, listener);
        return async () => { calls.released++; };
      },
      onReconnect: listener => {
        reconnect = listener;
        return () => { reconnect = undefined; };
      },
    };
    const service = new ExportService({ db, eventBus } as ExportServiceDeps);
    return {
      service, calls, selectConditions,
      emit: (state: string, workspaceId = WID) => notify({ jobId: EXPORT_V1, workspaceId, state }),
      reconnect: () => reconnect?.(),
      listening: () => !!reconnect,
    };
  }

  it('skips subscriptions for immediate reads, pre-aborted calls and terminal jobs', async () => {
    for (const [state, input] of [
      ['running', {}], ['running', { waitMs: 0 }], ['running', { ...options, signal: AbortSignal.abort() }],
      ['completed', options], ['failed', options], ['cancelled', options],
    ] as const) {
      const { service, calls } = fixture([[{ ...running, state }], []]);
      assert.equal((await service.waitForExport(ctx, EXPORT_V1, input)).state, state);
      assert.equal(calls.subscribed, 0);
    }
  });

  it('checks ownership before subscribing', async () => {
    const { service, calls } = fixture([[running]]);
    await assert.rejects(service.waitForExport(ctx, EXPORT_V1, { ...options, projectId: WID }), { code: 'EXPORT_NOT_FOUND' });
    assert.equal(calls.subscribed, 0);
  });

  for (const state of ['completed', 'failed', 'cancelled']) {
    it(`wakes on ${state} and reads the authoritative record, including any pending archive`, async () => {
      const f = fixture([[running], [running], [{ ...running, state }], [archiveRow('queued')]]);
      const signal = new AbortController().signal;
      const pending = f.service.waitForExport(ctx, EXPORT_V1, { ...options, signal });
      await setImmediate();
      f.emit('running');
      f.emit('completed', 'another-workspace');
      await setImmediate();
      assert.equal(f.selectConditions.length, 2);
      f.emit(state);
      const result = await pending;
      assert.equal(result.state, state);
      assert.equal(result.archive?.state, state === 'completed' ? 'queued' : undefined);
      assert.deepEqual(f.calls, { subscribed: 1, released: 1 });
      assert.equal(f.listening(), false);
      assert.equal(getEventListeners(signal, 'abort').length, 0);
    });
  }

  it('catches completion before subscription acknowledgement without needing an event', async () => {
    const f = fixture([[running], [{ ...running, state: 'completed' }], [archiveRow('running')]]);
    const result = await f.service.waitForExport(ctx, EXPORT_V1, options);
    assert.equal(result.state, 'completed');
    assert.equal(result.archive?.state, 'running');
    assert.equal(f.calls.released, 1);
  });

  it('caps the wait at 20 seconds and returns the latest observed progress without another read', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const f = fixture([[running], [{ ...running, progress: 73 }]]);
    const pending = f.service.waitForExport(ctx, EXPORT_V1, { ...options, waitMs: 90_000 });
    await setImmediate();
    t.mock.timers.tick(19_999);
    await setImmediate();
    assert.equal(f.calls.released, 0);
    t.mock.timers.tick(1);
    assert.equal((await pending).progress, 73);
    assert.equal(f.selectConditions.length, 2);
    assert.equal(f.calls.released, 1);
  });

  for (const reason of ['completed', 'reconnect', 'timeout']) {
    it(`bounds a stalled post-subscribe read on ${reason} without overlapping queries`, async t => {
      t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
      const f = fixture([[running]]);
      const signal = new AbortController().signal;
      const stalled = Promise.withResolvers<ExportJobRecord>();
      const read = t.mock.method(f.service, 'getExport');
      read.mock.mockImplementationOnce(() => stalled.promise, 1);
      const pending = f.service.waitForExport(ctx, EXPORT_V1, { waitMs: 15, signal });
      await setImmediate();
      assert.equal(read.mock.callCount(), 2);
      if (reason === 'completed') f.emit('completed');
      if (reason === 'reconnect') f.reconnect();
      await setImmediate();
      t.mock.timers.tick(15);
      assert.equal((await pending).state, 'running');
      assert.equal(read.mock.callCount(), 2);
      assert.deepEqual(f.calls, { subscribed: 1, released: 1 });
      assert.equal(f.listening(), false);
      assert.equal(getEventListeners(signal, 'abort').length, 0);
      stalled.reject(new Error('late post-subscribe failure'));
      await setImmediate();
    });
  }

  for (const reason of ['timeout', 'abort']) {
    it(`bounds a stalled final refresh by the original budget on ${reason}`, async t => {
      t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
      const f = fixture([[running], [{ ...running, progress: 73 }]]);
      const controller = new AbortController();
      const stalled = Promise.withResolvers<ExportJobRecord>();
      const read = t.mock.method(f.service, 'getExport');
      read.mock.mockImplementationOnce(() => stalled.promise, 2);
      const pending = f.service.waitForExport(ctx, EXPORT_V1, { waitMs: 15, signal: controller.signal });
      await setImmediate();
      t.mock.timers.tick(12);
      f.emit('completed');
      await setImmediate();
      assert.equal(read.mock.callCount(), 3);
      if (reason === 'abort') controller.abort();
      else t.mock.timers.tick(3);
      assert.equal((await pending).progress, 73);
      assert.deepEqual(f.calls, { subscribed: 1, released: 1 });
      assert.equal(f.listening(), false);
      assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
      stalled.reject(new Error('late refresh failure'));
      await setImmediate();
    });
  }

  it('stops on abort or reconnect and releases the live subscription', async () => {
    for (const reason of ['abort', 'reconnect']) {
      const f = fixture([[running], [running], [running]]);
      const controller = new AbortController();
      const pending = f.service.waitForExport(ctx, EXPORT_V1, { ...options, signal: controller.signal });
      await setImmediate();
      if (reason === 'abort') controller.abort();
      else f.reconnect();
      assert.equal((await pending).state, 'running');
      assert.equal(f.calls.released, 1);
      assert.equal(f.listening(), false);
      assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
    }
  });

  it('falls back to a scoped read on subscription failure and propagates lost ownership', async () => {
    const failed = fixture([[running], [{ ...running, state: 'failed' }]], async () => { throw new Error('offline'); });
    assert.equal((await failed.service.waitForExport(ctx, EXPORT_V1, options)).state, 'failed');
    const moved = fixture([[running], [{ ...running, projectId: WID }]]);
    await assert.rejects(moved.service.waitForExport(ctx, EXPORT_V1, options), { code: 'EXPORT_NOT_FOUND' });
    assert.equal(moved.calls.released, 1);
  });

  it('releases a late subscription even if the bus stalls past timeout and rejects cleanup', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const ack = Promise.withResolvers<() => Promise<void>>();
    const f = fixture([[running], [running]], () => ack.promise);
    const pending = f.service.waitForExport(ctx, EXPORT_V1, { ...options, waitMs: 25 });
    await setImmediate();
    t.mock.timers.tick(25);
    assert.equal((await pending).state, 'running');
    let released = 0;
    ack.resolve(async () => { released++; throw new Error('disconnected'); });
    await setImmediate();
    assert.equal(released, 1);
  });
});

describe('Motion deliverable metadata', () => {
  const owner = { workspaceId: WID, userId: UID };
  const assetId = '66666666-6666-4666-8666-666666666666';
  const versionId = '77777777-7777-4777-8777-777777777777';
  const base = { title: 'Reel', createdAt: 1, updatedAt: 2 };
  const cards: SuperAgentArtifact[] = [
    { ...base, id: 'first', kind: 'motion-export', jobId: EXPORT_V1 },
    { ...base, id: 'second', kind: 'motion-export', jobId: EXPORT_V2 },
    { ...base, id: 'asset', kind: 'asset-video', assetId, versionId },
  ];
  const verification = { status: 'passed', expected: { duration: 30 }, checks: [
    { name: 'duration', status: 'passed', details: 'actual=29.9s; expected=30s; tolerance=0.1s; container=30s' },
  ] };
  const file = { s3Key: `workspaces/${WID}/exports/reel.mp4`, bytes: 1024, sha256: 'a'.repeat(64) };
  const archive = archiveRow('completed', { resultJson: { assetId, versionId } });
  const job = { id: EXPORT_V1, state: 'completed', createdAt: new Date(), updatedAt: new Date(),
    resultJson: { ...file, durationMs: 90000, verification } };

  it('prefers measured seconds, falls back only to verified expected duration and ignores elapsed rendering time', async () => {
    assert.equal(extractExportVerificationDurationSec(verification), 29.9);
    for (const actual of ['-1', '0', 'Infinity', 'NaN', '1.5x']) {
      const checks = [{ name: 'duration', status: 'passed', details: `actual=${actual}s; expected=30s` }];
      assert.equal(extractExportVerificationDurationSec({ ...verification, checks }), 30);
      assert.equal(extractExportVerificationDurationSec({ checks, durationMs: 90000 }), undefined);
    }
    assert.equal(extractExportVerificationDurationSec({ ...verification, checks: [], status: 'failed' }), undefined);
    assert.equal(extractExportVerificationDurationSec({ passed: true, checks: [{ name: 'duration', actual: 90 }] }), undefined);
    for (const [rows, expected] of [
      [[[job], [archive], [{ id: versionId, durationSec: 29.8 }]], 29.8],
      [[[job], []], 29.9],
      [[[{ ...job, resultJson: { durationMs: 90000 } }], []], undefined],
    ] as [unknown[][], number | undefined][]) {
      const { db } = fakeDb(rows);
      const service = new ExportService({ db } as ConstructorParameters<typeof ExportService>[0]);
      const record = await service.getExport(owner as AuthContext, EXPORT_V1);
      assert.equal(record.durationMs, 90000);
      assert.equal(record.mediaDurationSec, expected);
    }
  });

  it('checks project ownership before returning an export through a project read', async () => {
    const { db } = fakeDb([[{ ...job, projectId: UID }], []]);
    const service = new ExportService({ db } as ConstructorParameters<typeof ExportService>[0]);
    await assert.rejects(service.getExport(owner as AuthContext, EXPORT_V1, { projectId: WID }), { code: 'EXPORT_NOT_FOUND' });
    const matching = fakeDb([[{ ...job, projectId: UID }], []]);
    const scoped = new ExportService({ db: matching.db } as ConstructorParameters<typeof ExportService>[0]);
    assert.equal((await scoped.getExport(owner as AuthContext, EXPORT_V1, { projectId: UID })).id, EXPORT_V1);
  });

  it('batches workspace-scoped exports, current archives and exact video versions, including deleted jobs', async () => {
    const { db, selectConditions } = fakeDb([
      [job, { ...job, id: EXPORT_V2, deletedAt: new Date() }], [archive], [{ id: versionId }],
      [{ assetId, versionId, durationSec: 29.8, source: 'render', exportJobId: EXPORT_V1 }],
    ]);
    const metadata = await resolveMotionDeliverableMeta(db, owner, [...cards, ...cards]);
    assert.deepEqual(metadata.get('export:' + EXPORT_V1), {
      exportAvailable: true, archiveAssetId: assetId, archiveVersionId: versionId, durationSec: 29.8,
    });
    assert.equal(metadata.get('export:' + EXPORT_V2)?.exportAvailable, false);
    assert.deepEqual(metadata.get('asset:' + assetId + ':' + versionId), { sourceExportJobId: EXPORT_V1, durationSec: 29.8 });
    const sql = selectConditions.map(c => new PgDialect().sqlToQuery(c));
    assert.equal(sql.length, 7);
    for (const query of sql) assert.ok(query.params.includes(WID));
    assert.ok(sql[0].params.includes('export_render'));
    assert.ok(sql.at(-1)?.params.includes(false));
    assert.match(sql.at(-1)!.sql, /"assets"\."trashed"/);
    const missing = await resolveMotionDeliverableMeta(fakeDb([[], [{ assetId, versionId, source: 'upload', exportJobId: EXPORT_V1 }]]).db, owner, cards);
    assert.equal(missing.get('export:' + EXPORT_V1)?.exportAvailable, false);
    assert.equal(missing.get('asset:' + assetId + ':' + versionId)?.sourceExportJobId, undefined);
  });

  it('matches file service availability for missing, malformed and cross-workspace output metadata', async () => {
    for (const invalid of [{ s3Key: undefined }, { bytes: 0 }, { bytes: '100' }, { sha256: undefined },
      { s3Key: `workspaces/${UID}/exports/other.mp4` }, { s3Key: `workspaces/${WID}/../other.mp4` }]) {
      const broken = { ...job, resultJson: { ...job.resultJson, ...invalid } };
      const { db } = fakeDb([[broken], [broken], [archive], [{ id: versionId }], []]);
      const service = new ExportService({ db } as ConstructorParameters<typeof ExportService>[0]);
      await assert.rejects(service.getExportFileMetadata(owner as AuthContext, EXPORT_V1), CloudError);
      const metadata = await resolveMotionDeliverableMeta(db, owner, cards);
      assert.equal(metadata.get('export:' + EXPORT_V1)?.exportAvailable, false);
      assert.equal(metadata.get('export:' + EXPORT_V1)?.archiveAssetId, assetId);
    }
  });

  it('enforces OAuth project ownership in the batch query while retaining ownerless and projectless exports', async () => {
    // Execute the generated SELECTs against local rows, including the actual join and workspace predicates.
    const local = new DatabaseSync(':memory:');
    try {
      local.exec(`CREATE TABLE projects (id, workspace_id, owner_user_id);
        CREATE TABLE jobs (id, workspace_id, project_id, kind, state, deleted_at, result_json, error_code, error_message, updated_at, input_payload);`);
      local.prepare('INSERT INTO projects VALUES (?, ?, ?)').run(assetId, WID, versionId);
      local.prepare("INSERT INTO jobs VALUES (?, ?, ?, 'export_render', 'completed', NULL, ?, NULL, NULL, NULL, NULL)")
        .run(EXPORT_V1, WID, assetId, JSON.stringify(job.resultJson));
      const db = drizzle(async (sql, params) => {
        const query = local.prepare(sql.replace(/\$\d+/g, '?'));
        query.setReturnArrays(true);
        return { rows: query.all(...params) };
      }) as unknown as Database;
      const read = async () => (await resolveMotionDeliverableMeta(db, owner, [cards[0]])).get('export:' + EXPORT_V1);
      assert.equal((await read())?.exportAvailable, true);
      await runWithMotionProjectScope({ restrictToOwnerUserId: UID }, async () => {
        assert.deepEqual(await read(), { exportAvailable: false });
        local.prepare('UPDATE projects SET owner_user_id = ?').run(UID);
        assert.equal((await read())?.exportAvailable, true);
        local.exec('UPDATE projects SET owner_user_id = NULL');
        assert.equal((await read())?.exportAvailable, true);
        local.prepare('UPDATE projects SET workspace_id = ?').run(UID);
        assert.deepEqual(await read(), { exportAvailable: false });
        local.exec('UPDATE jobs SET project_id = NULL');
        assert.equal((await read())?.exportAvailable, true);
      });
    } finally {
      local.close();
    }
  });

  it('withholds a rendered video source and duration when OAuth cannot read its export', async () => {
    const video = { assetId, versionId, durationSec: 2.4, source: 'render', exportJobId: EXPORT_V1 };
    const key = 'asset:' + assetId + ':' + versionId;
    await runWithMotionProjectScope({ restrictToOwnerUserId: UID }, async () => {
      const denied = await resolveMotionDeliverableMeta(fakeDb([[], [video]]).db, owner, cards);
      assert.equal(denied.get(key)?.sourceExportJobId, undefined);
      assert.equal(denied.get(key)?.durationSec, undefined);
      const missing = await resolveMotionDeliverableMeta(fakeDb([[], [{ ...video, exportJobId: null }]]).db, owner, cards);
      assert.equal(missing.get(key)?.durationSec, undefined);
      const allowed = await resolveMotionDeliverableMeta(fakeDb([[job], [], [video]]).db, owner,
        [{ ...cards[2], sourceExportJobId: EXPORT_V1 }]);
      assert.deepEqual(allowed.get(key), { sourceExportJobId: EXPORT_V1, durationSec: 2.4 });
    });
  });

  it('skips invalid IDs without DB reads and degrades to empty metadata on failures or timeout', async () => {
    let reads = 0;
    const db = { select() { reads++; throw new Error('offline'); } } as unknown as Database;
    const invalid = cards.map(card => ({ ...card, jobId: 'invalid', versionId: 'invalid' }));
    assert.equal((await resolveMotionDeliverableMeta(db, owner, invalid)).size, 0);
    assert.equal((await resolveMotionDeliverableMeta(db, { ...owner, userId: 'bad' }, cards)).size, 0);
    assert.equal(reads, 0);
    assert.equal((await resolveMotionDeliverableMeta(db, owner, cards)).size, 0);
    assert.equal(reads, 1);
    const stalled = { select: () => ({ from: () => ({ where: () => new Promise(() => {}) }) }) } as unknown as Database;
    assert.equal((await resolveMotionDeliverableMeta(stalled, owner, cards)).size, 0);
  });
});
