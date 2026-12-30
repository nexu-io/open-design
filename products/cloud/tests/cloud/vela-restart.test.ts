import assert from 'node:assert/strict';
import { it } from 'node:test';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { claimOrTakeOverMediaJob } from '../../src/workers/media-claim-lifecycle.ts';
import { generateDeterministicPng } from '../../src/services/mock-model-adapter.ts';
import { FakeLibraryFileStore } from './fake-library-store.ts';
import { OpenDesignModelGateway } from '../../src/services/opendesign-adapter.ts';
import type { VelaPrepareClient } from '../../src/services/vela-prepare.ts';
import { processMediaGenerateJob } from '../../src/workers/media-generate.ts';
import { createStatefulJobDb, JID, makeJobRow, SILENT_LOGGER, WID, type MutableJobRow } from './media-queue-test-helpers.ts';

const key = { idempotencyKey: 'attempt-3', fingerprint: 'b'.repeat(64) };
const receipt = { status: 'queued', taskId: 'accepted-task' };

function fixture(video = false, completeImage = false) {
  const row = makeJobRow({ inputPayload: {
    __velaRoute: 'sdk',
    modality: video ? 'video' : 'image', mode: video ? 'text-to-video' : 'text-to-image',
    modelId: video ? 'clip' : 'picture', prompt: 'Sunrise', parameters: {}, assetName: 'Sunrise',
    externalWorkspaceId: 'workspace', appUserId: 'actor', amrWorkspaceMemberId: 'member',
    amrWorkspaceRole: 'member', requireSignupGrant: !video, __submitIdempotencyKey: key.idempotencyKey,
  } });
  const calls: string[] = [];
  const delays: number[] = [];
  let snapshot: MutableJobRow;
  let notifyCancel: (() => void) | undefined;
  const db = createStatefulJobDb({ row });
  const client: VelaPrepareClient = {
    async prepare(input) {
      calls.push('prepare');
      return { ...input, rule_version: '1' };
    },
    async submitPrepared(_prepared, controls) {
      await controls.onSubmissionKey!(key);
      calls.push('POST');
      snapshot = structuredClone(row);
      return receipt;
    },
    images: { async recover(sent, options) {
      calls.push('images.GET');
      assert.deepEqual(sent, { ...key, operation: 'generations' });
      assert.equal(options.headers['x-vela-require-signup-grant'], 'true');
      assert.equal(options.headers['X-OpenMotion-Job-Id'], JID);
      return receipt;
    } },
    videos: { async recover(sent, options) {
      calls.push('videos.GET');
      assert.deepEqual(sent, key);
      assert.equal(options.headers['x-vela-require-signup-grant'], undefined);
      return receipt;
    } },
  };
  const run = (enabled = true, terminalBusy = false, canDelay = true, quota = false) => {
    const gateway = new OpenDesignModelGateway({
      apiUrl: 'https://amr-api.open-design.ai', linkUrl: 'https://link.example.test',
      ...(enabled ? { velaClient: () => client } : {}),
      fetcher: async () => { calls.push('raw HTTP'); assert.fail('Unexpected HTTP fallback'); },
    });
    gateway.uploadReference = async () => {
      calls.push('upload');
      return { remoteAssetId: 'fresh-reference' };
    };
    gateway.pollTask = async (_ctx, input) => {
      calls.push('poll');
      assert.equal(row.remoteId, receipt.taskId);
      assert.equal(row.inputPayload.__velaSubmission, undefined);
      if (terminalBusy) return {
        remoteTaskId: input.remoteTaskId, status: 'failed',
        error: { code: 'provider_concurrency_exceeded', message: 'Busy', retryable: true },
      };
      if (completeImage) return {
        remoteTaskId: input.remoteTaskId, status: 'succeeded',
        outputs: [{ inlineBytes: generateDeterministicPng('recovered'), mimeType: 'image/png' }],
      };
      return { remoteTaskId: input.remoteTaskId, status: 'running' };
    };
    return processMediaGenerateJob({
      library: new FakeLibraryFileStore(), generateThumbnailBuffer: async () => null,
      ...(quota ? { libraryQuotaHardBlockEnabled: true } : {}),
      db, storage: { getObjectBuffer: async () => Buffer.from('image') } as never, gateway, workerId: 'worker', logger: SILENT_LOGGER,
      eventBus: {
        publish: async () => 1,
        async subscribe(channel, listener) {
          notifyCancel = () => listener({}, channel);
          return async () => { notifyCancel = undefined; };
        },
      },
      ...(canDelay ? { delayJob: async (ms: number) => { delays.push(ms); } } : {}), staleClaimTimeoutMs: 60_000,
    }, 'generate_media', { jobId: JID, workspaceId: WID });
  };
  const interrupt = async () => {
    await run();
    assert.deepEqual(calls, ['prepare', 'POST', 'poll']);
    calls.length = 0;
    delays.length = 0;
    Object.assign(row, snapshot, { updatedAt: new Date(0) });
    assert.equal(row.stage, 'submitting');
    assert.equal(row.remoteId, null);
    assert.ok(row.claimToken);
    assert.equal((row.inputPayload.__velaSubmission as typeof key).fingerprint, key.fingerprint);
  };
  const cancel = () => {
    assert.ok(notifyCancel);
    Object.assign(row, { state: 'cancelling', stage: 'cancelling' });
    notifyCancel();
  };
  return { row, db, run, calls, delays, interrupt, client, cancel };
}

for (const video of [false, true]) {
  it(`uses only a receipt GET then resumes polling after a ${video ? 'video' : 'grant image'} worker interruption`, async () => {
    const { row, run, calls, interrupt } = fixture(video);
    await interrupt();
    const previous = row.claimToken;
    const result = await run();
    assert.equal(result.state, 'polling');
    assert.deepEqual(calls, [video ? 'videos.GET' : 'images.GET', 'poll']);
    assert.notEqual(row.claimToken, previous);
    assert.equal(row.remoteId, receipt.taskId);
  });
}

for (const found of [true, false]) {
  it(`recovers a stale cancelling submission with ${found ? 'a recovered ID' : 'no receipt'}`, async () => {
    const { row, run, calls, interrupt, client } = fixture();
    await interrupt();
    Object.assign(row, { state: 'cancelling', stage: 'cancelling' });
    if (!found) client.images!.recover = async () => {
      calls.push('images.GET');
      return { ...receipt, status: 'pending' };
    };
    const result = await run();
    assert.equal(result.state, 'cancelled');
    assert.equal(row.state, 'cancelled');
    assert.equal(row.remoteId, found ? receipt.taskId : null);
    assert.equal(row.claimToken, null);
    assert.equal((await run()).skipped, true);
    assert.deepEqual(calls, ['images.GET']);
  });

  it(`honors cancellation during replacement lookup with ${found ? 'a recovered ID' : 'no receipt'}`, async () => {
    const { row, run, calls, interrupt, client, cancel } = fixture(true);
    await interrupt();
    const previous = row.claimToken;
    let replacement: typeof row.claimToken = null;
    client.videos!.recover = async (_sent, options) => {
      calls.push('videos.GET');
      replacement = row.claimToken;
      cancel();
      options.signal?.throwIfAborted();
      return found ? receipt : { ...receipt, status: 'pending' };
    };
    if (found) {
      const result = await run();
      assert.equal(result.state, 'cancelled');
      assert.equal(row.remoteId, receipt.taskId);
    } else {
      await assert.rejects(run(), { name: 'MediaJobCancelledError' });
      assert.equal(row.remoteId, null);
    }
    assert.ok(replacement);
    assert.notEqual(replacement, previous);
    assert.equal(row.state, 'cancelled');
    assert.equal(row.claimToken, null);
    assert.deepEqual(calls, ['videos.GET']);
  });
}

it('does not dispatch the POST or GET if the submission checkpoint loses its lease', async () => {
  const { db, run, calls } = fixture();
  const update = db.update.bind(db);
  db.update = ((table: Parameters<typeof update>[0]) => ({
    set(patch: Record<string, unknown>) {
      if (patch.stage === 'submitting') return { where: () => ({ returning: async () => [] }) };
      return update(table).set(patch);
    },
  })) as typeof db.update;
  await assert.rejects(run(), { code: 'request_state_unknown' });
  assert.deepEqual(calls, ['prepare']);
});

for (const state of ['running', 'cancelling'] as const) {
  it(`defers early stalled wakeups for a ${state} submission without stealing its lease`, async () => {
    const { row, run, calls, delays, interrupt } = fixture();
    await interrupt();
    const previous = row.claimToken;
    const updatedAt = new Date(Date.now() - 10_000);
    Object.assign(row, { state, updatedAt });
    assert.equal((await run(true, false, false)).skipped, true);
    await Promise.all([run(), run()]);
    assert.equal(delays.length, 2);
    assert.ok(delays.every(ms => ms > 0 && ms <= 50_000));
    assert.deepEqual(calls, []);
    assert.equal(row.claimToken, previous);
    assert.equal(row.updatedAt, updatedAt);
    row.state = state === 'running' ? 'completed' : 'cancelled';
    row.claimToken = null;
    assert.equal((await run()).skipped, true);
    assert.deepEqual(calls, []);
  });
}

it('recovers the accepted ID and releases quota after an early redelivery of a cancelled submission', async () => {
  const { row, db, run, calls, delays, interrupt } = fixture();
  await interrupt();
  const released: unknown[] = [];
  Object.assign(db, { async execute(statement: SQL) {
    const query = new PgDialect().sqlToQuery(statement);
    if (query.sql.includes('library_quota_reservations')) released.push(query.params);
    return [];
  } });
  Object.assign(row, { state: 'cancelling', stage: 'cancelling', updatedAt: new Date(Date.now() - 10_000) });
  await run(true, false, true, true);
  assert.equal(delays.length, 1);
  assert.equal(row.state, 'cancelling');
  assert.deepEqual([calls, released], [[], []]);

  row.updatedAt = new Date(Date.now() - 61_000);
  assert.equal((await run(true, false, true, true)).state, 'cancelled');
  assert.equal(row.state, 'cancelled');
  assert.equal(row.remoteId, receipt.taskId);
  assert.equal(row.claimToken, null);
  assert.equal(delays.length, 1);
  assert.deepEqual(calls, ['images.GET']);
  assert.deepEqual(released, [['released', WID, `generation:${JID}`]]);
});

it('discards the old checkpoint when a confirmed terminal busy response rotates the submission key', async () => {
  const { row, run, calls, interrupt } = fixture();
  await interrupt();
  await run(true, true);
  assert.deepEqual(calls, ['images.GET', 'poll']);
  assert.equal(row.state, 'queued');
  assert.equal(row.remoteId, null);
  assert.equal(row.inputPayload.__velaSubmission, undefined);
  assert.ok(row.inputPayload.__submitIdempotencyKey);
  assert.notEqual(row.inputPayload.__submitIdempotencyKey, key.idempotencyKey);
});

for (const reason of [
  'workspace', 'actor', 'member', 'attempt', 'key', 'grant', 'nested', 'disabled', 'conflict', 'pending', 'cancelled-unbound',
  'fingerprint', 'operation',
]) {
  it(`never re-submits after interruption with ${reason} change`, async () => {
    const { row, run, calls, interrupt, client } = fixture();
    await interrupt();
    const input = row.inputPayload;
    if (reason === 'fingerprint' || reason === 'operation') {
      const saved = input.__velaSubmission as Record<string, unknown>;
      saved[reason] = reason === 'operation' ? 'images.edits' : 'c'.repeat(64);
    }
    if (reason === 'workspace') input.externalWorkspaceId = 'other';
    if (reason === 'actor') input.appUserId = 'other';
    if (reason === 'member') input.amrWorkspaceMemberId = 'other';
    if (reason === 'attempt') input.attemptNo = 2;
    if (reason === 'key') input.__submitIdempotencyKey = 'new';
    if (reason === 'grant') input.requireSignupGrant = false;
    if (reason === 'cancelled-unbound') {
      row.state = 'cancelling';
      input.appUserId = 'other';
    }
    if (reason === 'nested') {
      input.parameters = { __velaSubmission: input.__velaSubmission };
      delete input.__velaSubmission;
    }
    client.images!.recover = async () => {
      calls.push('GET');
      if (reason === 'conflict') throw { status: 409 };
      return { ...receipt, status: 'pending' };
    };
    if (reason === 'cancelled-unbound') {
      assert.equal((await run()).state, 'cancelled');
    } else {
      await assert.rejects(run(reason !== 'disabled'), { code: 'request_state_unknown' });
      assert.equal(row.errorCode, 'request_state_unknown');
    }
    assert.equal(row.remoteId, null);
    assert.deepEqual(calls, ['conflict', 'pending'].includes(reason) ? ['GET'] : []);
  });
}

for (const remoteId of [null, 'accepted-task']) {
  it(`fences stale cancellation by lease and database cutoff with remote ID ${Boolean(remoteId)}`, async () => {
    const { db, row } = fixture();
    const now = new Date('2026-01-02T12:00:00.000Z');
    const updatedAt = new Date('2026-01-02T11:58:59.123Z');
    Object.assign(row, { state: 'cancelling', stage: 'cancelling', remoteId, updatedAt, claimToken: 'previous' });
    const claim = () => claimOrTakeOverMediaJob({
      db, now, jobId: JID, workspaceId: WID, name: 'generate_media', claimToken: 'replacement',
      workerId: 'new-worker', runningCap: 0, staleClaimTimeoutMs: 60_000, canDeferPollWakeup: true,
    });
    const update = db.update.bind(db);
    let checked = false;
    db.update = ((table: Parameters<typeof update>[0]) => ({
      set(patch: Record<string, unknown>) {
        if (patch.stage === 'claiming') return update(table).set(patch);
        return { where(condition: SQL) {
          const query = new PgDialect().sqlToQuery(condition);
          assert.match(query.sql, /"updated_at" <= /);
          assert.ok(query.params.includes('2026-01-02T11:59:00.000Z'));
          assert.match(query.sql, /"claim_token" = /);
          assert.ok(query.params.includes('previous'));
          assert.ok(query.params.includes('cancelling'));
          if (remoteId) assert.ok(query.params.includes(remoteId));
          else assert.match(query.sql, /"remote_id" is null/);
          checked = true;
          // A newer owner won the race. The stale claim must not be retried.
          row.claimToken = 'newer';
          row.updatedAt = now;
          return { returning: async () => [] };
        } };
      },
    })) as typeof db.update;
    assert.equal((await claim()).kind, 'skipped');
    assert.ok(checked);
    assert.equal((await claim()).kind, 'submission_leased');
    assert.equal(row.claimToken, 'newer');
  });
}

it('finishes an interrupted cancellation with a remote ID without another gateway call', async () => {
  const { row, run, calls, interrupt } = fixture();
  await interrupt();
  Object.assign(row, { state: 'cancelling', stage: 'cancelling', remoteId: receipt.taskId });
  assert.equal((await run()).state, 'cancelled');
  assert.equal(row.claimToken, null);
  assert.deepEqual(calls, []);
});

function interruptReceiptWrites(db: ReturnType<typeof fixture>['db'], failures: number) {
  let writes = 0;
  const update = db.update.bind(db);
  db.update = ((table: Parameters<typeof update>[0]) => ({
    set(patch: Record<string, unknown>) {
      if ((patch.stage === 'submitted' || (patch.state === 'cancelled' && patch.remoteId)) && ++writes <= failures) {
        return { where: () => ({ returning: async () => { throw new Error('write interrupted'); } }) };
      }
      return update(table).set(patch);
    },
  })) as typeof db.update;
  return () => writes;
}

it('keeps the recovered ID when cancellation interrupts lookup and both receipt writes fail', async () => {
  const { db, run, row, calls, interrupt, client, cancel } = fixture(true);
  await interrupt();
  const countWrites = interruptReceiptWrites(db, 2);
  client.videos!.recover = async () => {
    calls.push('videos.GET');
    cancel();
    return receipt;
  };
  const result = await run();
  assert.equal(countWrites(), 3);
  assert.equal(result.state, 'cancelled');
  assert.equal(row.state, 'cancelled');
  assert.equal(row.remoteId, receipt.taskId);
  assert.equal(row.claimToken, null);
  assert.equal((await run()).skipped, true);
  assert.deepEqual(calls, ['videos.GET']);
});

it('leaves the cancelling checkpoint recoverable if the atomic cancellation write also fails', async () => {
  const { db, run, row, calls, interrupt } = fixture(true);
  await interrupt();
  Object.assign(row, { state: 'cancelling', stage: 'cancelling' });
  const countWrites = interruptReceiptWrites(db, 3);
  await assert.rejects(run(), /write interrupted/);
  assert.equal(countWrites(), 3);
  assert.equal(row.state, 'cancelling');
  assert.ok(row.inputPayload.__velaSubmission);
  assert.ok(row.claimToken);
  row.updatedAt = new Date(0);
  assert.equal((await run()).state, 'cancelled');
  assert.equal(row.remoteId, receipt.taskId);
  assert.deepEqual(calls, ['videos.GET', 'videos.GET']);
});

for (const failures of [1, 2, 4, 8]) {
  it(`bounds receipt writes after ${failures} database failures without another paid request`, async () => {
    const { db, run, row, calls, delays } = fixture(false, failures === 4);
    const countWrites = interruptReceiptWrites(db, failures);
    await run();
    if (failures === 1) {
      assert.deepEqual(calls, ['prepare', 'POST', 'poll']);
      assert.equal(countWrites(), 2);
      assert.equal(row.remoteId, receipt.taskId);
      return;
    }
    assert.deepEqual(calls, ['prepare', 'POST']);
    assert.deepEqual(delays, [60_000]);
    assert.ok(row.inputPayload.__velaSubmission);
    row.updatedAt = new Date(0);
    if (failures === 2) {
      await run();
      assert.deepEqual(calls, ['prepare', 'POST', 'images.GET', 'poll']);
      assert.equal(row.remoteId, receipt.taskId);
    } else {
      await run();
      assert.deepEqual(calls, ['prepare', 'POST', 'images.GET']);
      assert.equal(countWrites(), 4);
      assert.deepEqual(delays, [60_000, 60_000]);
      assert.ok(row.inputPayload.__velaSubmission);
      assert.equal(row.state, 'running');
      row.updatedAt = new Date(0);
      if (failures === 4) {
        assert.equal((await run()).state, 'completed');
        assert.equal(row.state, 'completed');
        assert.deepEqual(calls, ['prepare', 'POST', 'images.GET', 'images.GET', 'poll']);
        assert.equal(row.remoteId, receipt.taskId);
        assert.equal(row.inputPayload.__velaSubmission, undefined);
      } else {
        await run();
        row.updatedAt = new Date(0);
        await assert.rejects(run(), /write interrupted/);
        assert.equal(countWrites(), 8);
        assert.deepEqual(delays, [60_000, 60_000, 60_000]);
        assert.deepEqual(calls, ['prepare', 'POST', 'images.GET', 'images.GET', 'images.GET']);
        assert.equal(row.state, 'failed');
        assert.equal(row.remoteId, receipt.taskId);
        assert.equal(row.remoteTerminal, false);
        assert.equal(row.claimToken, null);
      }
    }
  });
}

function cachedVideo(status: number, code: string) {
  const context = fixture(true);
  const { row, calls, client } = context;
  const keys: string[] = [];
  Object.assign(row.inputPayload, {
    references: [{ assetId: JID, versionId: WID, sha256: 'a'.repeat(64), mimeType: 'image/png', role: 'reference' }],
    __cachedUploadedInputs: [{ remoteAssetId: 'old-reference', role: 'reference' }],
  });
  client.submitPrepared = async (_, controls) => {
    await controls.onSubmissionKey!({ ...key, idempotencyKey: controls.idempotencyKey });
    keys.push(controls.idempotencyKey);
    calls.push('POST');
    if (keys.length === 1) throw { status, code };
    return receipt;
  };
  const lookups: unknown[] = [];
  client.videos!.recover = async sent => {
    calls.push('GET');
    lookups.push(sent);
    return { status: 'pending', taskId: '' };
  };
  return { ...context, keys, lookups };
}

for (const [status, code] of [
  [502, 'asset_not_found'], [404, 'request_state_unknown'],
  [429, 'request_in_progress'], [429, 'request_state_unknown'],
  [429, 'output_recovery_pending'], [429, 'media_execution_unknown'],
] as const) {
  it(`never resubmits a cached video on ${status} ${code} with a pending receipt`, async () => {
    const { row, run, calls, delays, keys, lookups } = cachedVideo(status, code);
    const result = await run().catch(error => error);
    await run();
    assert.deepEqual(calls, ['prepare', 'POST', 'GET']);
    assert.deepEqual(lookups, [key]);
    assert.equal(result.outcomeUnknown, true);
    assert.equal(result.retryable, false);
    assert.equal(result.code, code);
    assert.equal(row.state, 'failed');
    assert.deepEqual(delays, []);
    assert.deepEqual(keys, [key.idempotencyKey]);
    assert.equal(row.inputPayload.__submitIdempotencyKey, key.idempotencyKey);
    assert.equal((row.inputPayload.__velaSubmission as typeof key).fingerprint, key.fingerprint);
  });
}

it('refreshes the reference and rotates the key once after confirmed asset expiry', async () => {
  const { run, calls, keys, client } = cachedVideo(404, 'asset_not_found');
  client.mediaPrepareInput = (operation, request, ids) => ({
    operation, request, pending_assets: ids.map(asset_id => ({ asset_id, kind: 'image' })),
  });
  client.preflight = async input => {
    if (!input.pending_assets) return { ok: true, prepared: await client.prepare!(input) };
    calls.push('provisional');
    assert.deepEqual(input.pending_assets, [{ asset_id: 'asset_placeholder_0', kind: 'image' }]);
    return { ok: true, prepared: { ...input, rule_version: '1', provisional: true } };
  };
  await run();
  assert.deepEqual(calls, ['prepare', 'POST', 'provisional', 'upload', 'prepare', 'POST', 'poll']);
  assert.equal(keys[0], key.idempotencyKey);
  assert.notEqual(keys[1], keys[0]);
});

it('backs off an ordinary 429 without looking up a receipt or reuploading', async () => {
  const { run, calls, delays, row } = cachedVideo(429, 'rate_limit_exceeded');
  await run();
  assert.deepEqual(calls, ['prepare', 'POST']);
  assert.equal(delays.length, 1);
  assert.ok(delays[0]! > 0);
  assert.equal(row.inputPayload.__velaSubmission, undefined);
});

for (const status of [404, 410]) {
  it(`does not rotate a paid key for a generic HTTP ${status}`, async () => {
    const { run, calls } = cachedVideo(status, 'not_found');
    await assert.rejects(run());
    assert.deepEqual(calls, ['prepare', 'POST']);
  });
}

it('resumes the original video when a 429 in-progress receipt is found', async () => {
  const { run, row, client, calls } = cachedVideo(429, 'request_in_progress');
  client.videos!.recover = async () => { calls.push('GET'); return receipt; };
  await run();
  assert.deepEqual(calls, ['prepare', 'POST', 'GET', 'poll']);
  assert.equal(row.remoteId, receipt.taskId);
});
