import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createPgGameTrailerStores, TRAILER_STALE_MS } from '../../src/services/game-trailer-store.ts';

/** The PostgreSQL database these tests use; they are skipped without one. */
const TEST_DATABASE_URL = process.env.OPENMOTION_TEST_DATABASE_URL;

test('PostgreSQL trailer store: one trailer per game and person, started once across replicas, interrupted once nobody renews it',
  { skip: !TEST_DATABASE_URL }, async () => {
    const { createDbHandle } = await import('../../src/db/client.ts');
    const { runMigrations } = await import('../../src/db/migrate.ts');
    const connectionString = TEST_DATABASE_URL!;
    await runMigrations({ connectionString });
    const handle = createDbHandle({ connectionString });
    const owner = { workspaceId: randomUUID(), userId: randomUUID() };
    const other = { workspaceId: owner.workspaceId, userId: randomUUID() };
    const { pool } = handle;
    // Ages a run as if its replica had stopped renewing it.
    const age = (runId: string) => pool.query(
      `UPDATE jobs SET updated_at = now() - make_interval(secs => $2) WHERE request_id = $1`, [runId, TRAILER_STALE_MS / 1000 + 1]);
    try {
      for (const user of [owner.userId, other.userId]) {
        await pool.query('INSERT INTO users(id,oidc_sub,display_name) VALUES($1,$2,$2)', [user, user]);
      }
      await pool.query('INSERT INTO workspaces(id,slug,name,owner_user_id) VALUES($1,$2,$2,$3)', [owner.workspaceId, owner.workspaceId, owner.userId]);
      // Two replicas share the database.
      const a = createPgGameTrailerStores(handle.db, { workerId: 'a' }).forOwner(owner);
      const b = createPgGameTrailerStores(handle.db, { workerId: 'b' }).forOwner(owner);
      const theirs = createPgGameTrailerStores(handle.db).forOwner(other);
      const gameId = randomUUID();
      const newRun = () => ({ runId: randomUUID(), status: 'recording' as const, progress: 0, clips: [], updatedAt: new Date().toISOString() });

      assert.equal(await b.read(gameId), null);
      // Two replicas asked at once start one run.
      const [first, second] = [newRun(), newRun()];
      const started = await Promise.all([a.begin(gameId, first), b.begin(gameId, second)]);
      assert.equal(started[0].runId, started[1].runId, 'both replicas report the same run');
      const run = started[0];
      const { rows: [{ count }] } = await pool.query(
        `SELECT count(*)::int AS count FROM jobs WHERE kind = 'game_trailer' AND workspace_id = $1`, [owner.workspaceId]);
      assert.equal(count, 1);
      assert.deepEqual(await b.read(gameId), run, 'another replica sees the running trailer');
      assert.equal(await theirs.read(gameId), null, 'trailers are kept per person');
      assert.equal(await b.ownerAlive(gameId, run), true);

      // Progress updates the run's row.
      await a.save(gameId, { ...run, status: 'rendering', progress: 0.7 });
      const [row] = (await pool.query(`SELECT kind, state, stage, progress FROM jobs WHERE request_id=$1`, [run.runId])).rows;
      assert.deepEqual(row, { kind: 'game_trailer', state: 'running', stage: 'rendering', progress: 70 });

      // Without renewal the run counts as left by a replica that stopped; a renewal keeps it alive.
      await age(run.runId);
      assert.equal(await b.ownerAlive(gameId, run), false);
      await a.save(gameId, { ...run, status: 'rendering', progress: 0.8 });
      assert.equal(await b.ownerAlive(gameId, run), true);
      assert.equal(await b.ownerAlive(gameId, { ...run, runId: 'another-run' }), false, 'only the latest run is alive');

      // A run nobody renews no longer blocks a new one, and is closed when the new one starts.
      await age(run.runId);
      const next = newRun();
      assert.equal((await b.begin(gameId, next)).runId, next.runId);
      const [left] = (await pool.query(`SELECT state, terminal_at IS NOT NULL AS terminal FROM jobs WHERE request_id=$1`, [run.runId])).rows;
      assert.deepEqual(left, { state: 'failed', terminal: true });
      await a.save(gameId, { ...run, status: 'ready', progress: 1 });
      const [still] = (await pool.query(`SELECT state FROM jobs WHERE request_id=$1`, [run.runId])).rows;
      assert.equal(still.state, 'failed', 'a late write of the closed run does not reopen it');
      assert.equal((await a.read(gameId))?.runId, next.runId);

      await a.save(gameId, { ...next, status: 'ready', progress: 1, videoUrl: '/v.mp4' });
      const [done] = (await pool.query(`SELECT state, terminal_at IS NOT NULL AS terminal FROM jobs WHERE request_id=$1`, [next.runId])).rows;
      assert.deepEqual(done, { state: 'completed', terminal: true });
      const after = newRun();
      assert.equal((await a.begin(gameId, after)).runId, after.runId, 'a finished run does not block a new one');

      // keepAlive returns a stop function; stopping it twice is harmless.
      const stop = a.keepAlive(gameId, after.runId);
      stop();
      stop();

      await theirs.begin(gameId, newRun());
      await a.remove(gameId);
      assert.equal(await b.read(gameId), null);
      assert.notEqual(await theirs.read(gameId), null, 'removing a game removes only that person\'s trailers');
      await theirs.remove(gameId);
    } finally {
      await handle.close();
    }
  });

test('PostgreSQL trailer store: worker-render moves a recording run on to composing or fails it, once (OPEND-6533)',
  { skip: !TEST_DATABASE_URL }, async () => {
    const { createDbHandle } = await import('../../src/db/client.ts');
    const { runMigrations } = await import('../../src/db/migrate.ts');
    const { finishGameTrailerRecording } = await import('../../src/services/game-trailer-store.ts');
    const connectionString = TEST_DATABASE_URL!;
    await runMigrations({ connectionString });
    const handle = createDbHandle({ connectionString });
    const owner = { workspaceId: randomUUID(), userId: randomUUID() };
    try {
      await handle.pool.query('INSERT INTO users(id,oidc_sub,display_name) VALUES($1,$2,$2)', [owner.userId, owner.userId]);
      await handle.pool.query('INSERT INTO workspaces(id,slug,name,owner_user_id) VALUES($1,$2,$2,$3)', [owner.workspaceId, owner.workspaceId, owner.userId]);
      const store = createPgGameTrailerStores(handle.db).forOwner(owner);
      const gameId = randomUUID();
      const run = { runId: randomUUID(), status: 'recording' as const, progress: 0, clips: [], updatedAt: new Date().toISOString() };
      await store.begin(gameId, run);
      // A write based on what was read applies only while nothing changed the run since (OPEND-6533).
      const renewed = { ...run, updatedAt: new Date(Date.parse(run.updatedAt) + 1).toISOString() };
      assert.equal(await store.replace(gameId, run, renewed), true);
      assert.equal(await store.replace(gameId, run, { ...run, progress: 0.2 }), false, 'a write based on an earlier read is refused');
      assert.equal(await finishGameTrailerRecording(handle.db, { workspaceId: owner.workspaceId, runId: run.runId }, {}), true);
      assert.equal(await store.replace(gameId, renewed, { ...renewed, updatedAt: new Date().toISOString() }), false, 'nor undoes the worker\'s write');
      assert.equal((await store.read(gameId))?.status, 'composing');
      assert.equal(await finishGameTrailerRecording(handle.db, { workspaceId: owner.workspaceId, runId: run.runId }, { error: 'late' }), false,
        'a run that is no longer recording is left as is');
      const next = { ...run, runId: randomUUID() };
      await handle.pool.query(`UPDATE jobs SET state='failed' WHERE request_id=$1`, [run.runId]);
      await store.begin(gameId, next);
      assert.equal(await finishGameTrailerRecording(handle.db, { workspaceId: randomUUID(), runId: next.runId }, {}), false, 'another workspace cannot move it');
      await finishGameTrailerRecording(handle.db, { workspaceId: owner.workspaceId, runId: next.runId }, { error: 'Recording failed: no sandbox' });
      const failed = await store.read(gameId);
      assert.equal(failed?.status, 'failed');
      assert.equal(failed?.error, 'Recording failed: no sandbox');
    } finally {
      await handle.pool.query('DELETE FROM jobs WHERE workspace_id=$1', [owner.workspaceId])
        .catch(error => console.warn('Could not remove the test trailer rows', error));
      await handle.close();
    }
  });

test('PostgreSQL trailer store: worker-render records each finished clip on a run still recording, never on one that moved on',
  { skip: !TEST_DATABASE_URL }, async () => {
    const { createDbHandle } = await import('../../src/db/client.ts');
    const { runMigrations } = await import('../../src/db/migrate.ts');
    const { finishGameTrailerRecording, recordGameTrailerClip } = await import('../../src/services/game-trailer-store.ts');
    const connectionString = TEST_DATABASE_URL!;
    await runMigrations({ connectionString });
    const handle = createDbHandle({ connectionString });
    const owner = { workspaceId: randomUUID(), userId: randomUUID() };
    try {
      await handle.pool.query('INSERT INTO users(id,oidc_sub,display_name) VALUES($1,$2,$2)', [owner.userId, owner.userId]);
      await handle.pool.query('INSERT INTO workspaces(id,slug,name,owner_user_id) VALUES($1,$2,$2,$3)', [owner.workspaceId, owner.workspaceId, owner.userId]);
      const store = createPgGameTrailerStores(handle.db).forOwner(owner);
      const gameId = randomUUID();
      const startedAt = new Date().toISOString();
      const run = { runId: randomUUID(), status: 'recording' as const, progress: 0, clips: [], recordedClips: 0, totalClips: 3, stepStartedAt: startedAt, updatedAt: startedAt };
      await store.begin(gameId, run);
      const at = { workspaceId: owner.workspaceId, runId: run.runId };
      const column = async () => (await handle.pool.query(`SELECT state, progress FROM jobs WHERE request_id=$1`, [run.runId])).rows[0];

      const seen: { progress?: number; recordedClips?: number; stepStartedAt?: string }[] = [];
      for (const recordedClips of [1, 2, 3]) {
        assert.equal(await recordGameTrailerClip(handle.db, at, { recordedClips, totalClips: 3 }), true);
        const current = await store.read(gameId);
        assert.equal(current?.status, 'recording');
        assert.equal(current?.totalClips, 3);
        seen.push({ progress: current?.progress, recordedClips: current?.recordedClips, stepStartedAt: current?.stepStartedAt });
        assert.deepEqual(await column(), { state: 'running', progress: recordedClips * 10 });
      }
      assert.deepEqual(seen.map(({ progress, recordedClips }) => [progress, recordedClips]), [[0.1, 1], [0.2, 2], [0.3, 3]]);
      assert.ok(seen.every(({ stepStartedAt }) => typeof stepStartedAt === 'string' && Date.parse(stepStartedAt) >= Date.parse(startedAt)));
      // The api's writes based on an earlier read are refused, so they never undo a clip's progress.
      assert.equal(await store.replace(gameId, run, { ...run, updatedAt: new Date().toISOString() }), false);

      assert.equal(await recordGameTrailerClip(handle.db, at, { recordedClips: 2, totalClips: 3 }), false, 'a late write never moves the count back');
      assert.equal(await recordGameTrailerClip(handle.db, { workspaceId: randomUUID(), runId: run.runId }, { recordedClips: 4, totalClips: 3 }), false,
        'another workspace cannot write it');
      assert.equal(await finishGameTrailerRecording(handle.db, at, {}), true);
      const composing = await store.read(gameId);
      assert.equal(composing?.status, 'composing');
      assert.equal(composing?.progress, 0.4);
      assert.equal(composing?.recordedClips, 3);
      assert.ok(Date.parse(composing?.stepStartedAt ?? '') >= Date.parse(seen[2].stepStartedAt ?? ''), 'composing starts its own step');
      assert.equal(await recordGameTrailerClip(handle.db, at, { recordedClips: 4, totalClips: 3 }), false, 'a run that moved on is left as is');
      assert.equal((await store.read(gameId))?.status, 'composing');

      // A failed run stays failed.
      await handle.pool.query(`UPDATE jobs SET state='failed' WHERE request_id=$1`, [run.runId]);
      const next = { ...run, runId: randomUUID() };
      await store.begin(gameId, next);
      await finishGameTrailerRecording(handle.db, { workspaceId: owner.workspaceId, runId: next.runId }, { error: 'Recording failed: boom' });
      assert.equal(await recordGameTrailerClip(handle.db, { workspaceId: owner.workspaceId, runId: next.runId }, { recordedClips: 1, totalClips: 3 }), false);
      const failed = await store.read(gameId);
      assert.equal(failed?.status, 'failed');
      assert.equal(failed?.recordedClips, 0);
    } finally {
      await handle.pool.query('DELETE FROM jobs WHERE workspace_id=$1', [owner.workspaceId])
        .catch(error => console.warn('Could not remove the test trailer rows', error));
      await handle.close();
    }
  });

test('PostgreSQL scoped deliveries serialize claims, retain cleanup after removal and protect replacement',
  { skip: !TEST_DATABASE_URL }, async () => {
    const { createDbHandle } = await import('../../src/db/client.ts');
    const { runMigrations } = await import('../../src/db/migrate.ts');
    const { failScopedRecording, pgTrailerJournal } = await import('../../src/services/trailer-journal.ts');
    const { createTrailerBroker } = await import('../../src/services/trailer-broker.ts');
    const { finishGameTrailerRecording } = await import('../../src/services/game-trailer-store.ts');
    const { gameTrailerStagingPrefix } = await import('../../src/infra/storage.ts');
    const connectionString = TEST_DATABASE_URL!;
    await runMigrations({ connectionString });
    const handle = createDbHandle({ connectionString });
    const owner = { workspaceId: randomUUID(), userId: randomUUID() };
    const gameId = randomUUID();
    const store = createPgGameTrailerStores(handle.db).forOwner(owner);
    const journal = pgTrailerJournal(handle.db);
    const files = new Set<string>();
    const broker = createTrailerBroker(journal, {
      async putObject(key) { files.add(key); },
      async listKeys(prefix) { return [...files].filter(key => key.startsWith(prefix)); },
      async getObjectBuffer() { return Buffer.from('{}'); },
      async deletePrefix(prefix) {
        const before = files.size;
        for (const key of files) if (key.startsWith(prefix)) files.delete(key);
        return before - files.size;
      },
    }, { lifetimeMs: 60_000, drainMs: 5_000 });
    const begin = async () => {
      const runId = randomUUID();
      await store.begin(gameId, { runId, status: 'recording', updatedAt: new Date().toISOString() });
      const pending = await broker.prepare({ ...owner, gameId, runId }, 'sample', 'default');
      await pending.stage(gameTrailerStagingPrefix(owner.workspaceId, runId) + 'game/game.json', Buffer.from('{}'), 'application/json');
      return pending.issue();
    };
    const expire = (runId: string) => handle.pool.query(
      "UPDATE jobs SET input_payload=jsonb_set(input_payload,'{trailerStage,expires}','0') WHERE request_id=$1", [runId]);
    try {
      await handle.pool.query('INSERT INTO users(id,oidc_sub,display_name) VALUES($1,$2,$2)', [owner.userId, owner.userId]);
      await handle.pool.query('INSERT INTO workspaces(id,slug,name,owner_user_id) VALUES($1,$2,$2,$3)', [owner.workspaceId, owner.workspaceId, owner.userId]);
      const first = await begin();
      assert.equal(await finishGameTrailerRecording(handle.db, first, {}), false);
      await assert.rejects(broker.channel({ ...first, workspaceId: randomUUID() }, randomUUID(), 'claim'));
      const attempts = [randomUUID(), randomUUID()];
      const claims = await Promise.allSettled(attempts.map(a => broker.channel(first, a, 'claim')));
      assert.equal(claims.filter(c => c.status === 'fulfilled').length, 1);
      const winner = attempts[claims.findIndex(c => c.status === 'fulfilled')];
      await handle.pool.query("UPDATE jobs SET updated_at=now()-interval '1 hour' WHERE request_id=$1", [first.runId]);
      const next = await begin();
      await assert.rejects(broker.channel(first, winner, 'read'));
      await expire(first.runId);
      await broker.sweep();
      assert.equal(files.size, 1);
      const attempt = randomUUID();
      await broker.channel(next, attempt, 'claim');
      await broker.channel(next, attempt, 'fail');
      assert.equal(await failScopedRecording(journal, next), false, 'broker already closed the recording');
      assert.equal((await store.read(gameId))?.status, 'failed');
      await store.remove(gameId);
      assert.equal(await store.read(gameId), null);
      assert.ok((await journal.scan()).runs.some(item => item.runId === next.runId));
      await expire(next.runId);
      await broker.sweep();
      assert.equal(files.size, 0);
      await assert.rejects(journal.resolve(owner.workspaceId, next.runId));

      const offline = await begin();
      assert.equal(await failScopedRecording(journal, { ...offline, dispatchId: randomUUID() }), false);
      assert.equal((await store.read(gameId))?.status, 'recording');
      const results = await Promise.all([failScopedRecording(journal, offline), failScopedRecording(journal, offline)]);
      assert.equal(results.filter(Boolean).length, 1);
      assert.equal((await store.read(gameId))?.status, 'failed');
      await assert.rejects(broker.channel(offline, randomUUID(), 'claim'));
    } finally {
      await handle.pool.query('DELETE FROM jobs WHERE workspace_id=$1', [owner.workspaceId]);
      await handle.close();
    }
  });

test('review: bounded cleanup crosses sparse pages and skips active and cleaned rows',
  { skip: !TEST_DATABASE_URL }, async () => {
    const { createDbHandle } = await import('../../src/db/client.ts');
    const { pgTrailerJournal } = await import('../../src/services/trailer-journal.ts');
    const handle = createDbHandle({ connectionString: TEST_DATABASE_URL!, max: 1 });
    try {
      // Shadow jobs on this connection only. No application data or schema changes.
      await handle.pool.query(`CREATE TEMP TABLE jobs (id uuid PRIMARY KEY, workspace_id uuid, kind text, state text,
        request_id text, input_payload jsonb, result_json jsonb, terminal_at timestamptz)`);
      await handle.pool.query(`INSERT INTO jobs (id, kind)
        SELECT lpad(to_hex(n),32,'0')::uuid,'export_render' FROM generate_series(1,5000) n`);
      const workspace = randomUUID();
      const insert = async (phase: string, status: string, expires: number, terminal: boolean) => {
        const runId = randomUUID();
        await handle.pool.query(`INSERT INTO jobs VALUES(gen_random_uuid(),$1,'game_trailer',$2,$3,$4,$5,$6)`,
          [workspace, terminal ? 'failed' : 'running', runId,
            { userId: 'test', gameId: 'test', trailerStage: { phase, expires } }, { runId, status }, terminal ? new Date() : null]);
        return runId;
      };
      await insert('claimed', 'recording', Date.now() + 3600000, false);
      await insert('closed', 'composing', 0, false);
      await insert('cleaned', 'failed', 0, true);
      const expired = await insert('issued', 'recording', 0, false);
      const failed = await insert('closed', 'failed', Date.now() + 3600000, true);
      const journal = pgTrailerJournal(handle.db);
      const first = await journal.scan();
      assert.deepEqual(first.runs, []);
      assert.ok(first.next);
      const second = await journal.scan(first.next);
      assert.deepEqual(second.runs.map(r => r.runId).sort(), [expired, failed].sort());
      assert.equal(second.next, undefined);
      const expected = [expired, failed];
      for (let i = 0; i < 63; i++) expected.push(await insert('closed', 'failed', 0, true));
      const full = await journal.scan(first.next);
      assert.equal(full.runs.length, 64);
      assert.ok(full.next);
      const tail = await journal.scan(full.next);
      assert.equal(tail.next, undefined);
      assert.deepEqual([...full.runs, ...tail.runs].map(r => r.runId).sort(), expected.sort());
    } finally {
      await handle.close();
    }
  });

test('PostgreSQL trailer store: deleting a game cancels its running trailer instead of dropping it',
  { skip: !TEST_DATABASE_URL }, async () => {
    const { createDbHandle } = await import('../../src/db/client.ts');
    const { runMigrations } = await import('../../src/db/migrate.ts');
    const { finishGameTrailerRecording, recordGameTrailerClip, readGameTrailerRun, gameTrailerStillRecording, GAME_DELETED_TRAILER_ERROR } = await import('../../src/services/game-trailer-store.ts');
    const connectionString = TEST_DATABASE_URL!;
    await runMigrations({ connectionString });
    const handle = createDbHandle({ connectionString });
    const owner = { workspaceId: randomUUID(), userId: randomUUID() };
    const info = console.info;
    const logged: unknown[][] = [];
    console.info = (...args: unknown[]) => { logged.push(args); };
    try {
      await handle.pool.query('INSERT INTO users(id,oidc_sub,display_name) VALUES($1,$2,$2)', [owner.userId, owner.userId]);
      await handle.pool.query('INSERT INTO workspaces(id,slug,name,owner_user_id) VALUES($1,$2,$2,$3)', [owner.workspaceId, owner.workspaceId, owner.userId]);
      const store = createPgGameTrailerStores(handle.db).forOwner(owner);
      const newRun = () => ({ runId: randomUUID(), status: 'recording' as const, progress: 0, clips: [], updatedAt: new Date().toISOString() });
      const at = (runId: string) => ({ workspaceId: owner.workspaceId, runId });

      // A finished run and a run still recording on worker-render, for one game.
      const gameId = randomUUID();
      const done = newRun();
      await store.begin(gameId, done);
      await store.save(gameId, { ...done, status: 'ready', progress: 1, videoUrl: '/v.mp4' });
      const live = newRun();
      await store.begin(gameId, live);
      assert.equal(gameTrailerStillRecording(await readGameTrailerRun(handle.db, at(live.runId))), true);

      assert.equal(await recordGameTrailerClip(handle.db, at(live.runId), { recordedClips: 1, totalClips: 3 }), true);
      assert.deepEqual(await store.remove(gameId), { status: 'cancelled', stage: 'recording' }, 'the deletion reports the run it cancelled');
      assert.equal(await store.read(gameId), null, 'the deleted game shows no trailer');
      assert.equal(await readGameTrailerRun(handle.db, at(done.runId)), null, 'a finished run goes with its game, as before');
      // The running run has a definite end the server can still find, with the reason, instead of vanishing.
      const cancelled = await readGameTrailerRun(handle.db, at(live.runId));
      assert.deepEqual(cancelled, { state: 'cancelled', status: 'cancelled', deleted: true, error: GAME_DELETED_TRAILER_ERROR });
      assert.equal(gameTrailerStillRecording(cancelled), false, 'worker-render stops recording it');
      const [row] = (await handle.pool.query(
        `SELECT stage, state, result_json->>'status' AS result_status, result_json->>'error' AS result_error, terminal_at IS NOT NULL AS terminal, deleted_at IS NOT NULL AS deleted FROM jobs WHERE request_id=$1`, [live.runId])).rows;
      assert.deepEqual(row, {
        stage: 'recording', state: 'cancelled', result_status: 'cancelled', result_error: GAME_DELETED_TRAILER_ERROR,
        terminal: true, deleted: true,
      });
      assert.deepEqual(logged.map(args => args[0]), ['[game-trailers] Cancelled a running trailer because its game was deleted']);
      assert.deepEqual(logged[0][1], { workspaceId: owner.workspaceId, gameId, runId: live.runId, stage: 'recording' });

      // A repeated deletion is a no-op for the cancelled row, including its terminal timestamps.
      const [cancelledBeforeRepeat] = (await handle.pool.query(
        `SELECT terminal_at, updated_at FROM jobs WHERE request_id=$1`, [live.runId])).rows;
      assert.equal(await store.remove(gameId), undefined, 'removing a deleted game does not report or rewrite its cancelled run');
      const [cancelledAfterRepeat] = (await handle.pool.query(
        `SELECT terminal_at, updated_at FROM jobs WHERE request_id=$1`, [live.runId])).rows;
      assert.deepEqual(cancelledAfterRepeat, cancelledBeforeRepeat, 'a cancelled hidden run keeps its timestamps');

      // A later clip or the recording that finishes afterwards does not revive it, and nothing else reads it as the game's trailer.
      assert.equal(await recordGameTrailerClip(handle.db, at(live.runId), { recordedClips: 2, totalClips: 3 }), false, 'a later clip does not revive it');
      const [kept] = (await handle.pool.query(
        `SELECT state, progress, result_json->>'status' AS result_status, result_json->>'recordedClips' AS clips FROM jobs WHERE request_id=$1`, [live.runId])).rows;
      assert.deepEqual(kept, { state: 'cancelled', progress: 10, result_status: 'cancelled', clips: '1' });
      assert.equal(await finishGameTrailerRecording(handle.db, at(live.runId), {}), false);
      assert.equal((await readGameTrailerRun(handle.db, at(live.runId)))?.state, 'cancelled');
      const again = newRun();
      assert.equal((await store.begin(gameId, again)).runId, again.runId, 'a game recreated under the same ID starts afresh');
      assert.deepEqual(await store.remove(gameId), { status: 'cancelled', stage: 'recording' });

      // Scoped cleanup journals are hidden with the game even after their job reached a terminal state. Their state and
      // result remain unchanged so the cleanup worker can still inspect the original outcome.
      const scopedDoneGameId = randomUUID();
      const scopedDone = newRun();
      await store.begin(scopedDoneGameId, scopedDone);
      await handle.pool.query(`
        UPDATE jobs
        SET state='completed', stage='rendering', terminal_at=now(),
            result_json=result_json || '{"status":"ready"}'::jsonb,
            input_payload=jsonb_set(input_payload, '{trailerStage}', '{"phase":"issued"}'::jsonb)
        WHERE request_id=$1`, [scopedDone.runId]);
      const [scopedDoneBefore] = (await handle.pool.query(
        `SELECT terminal_at, updated_at FROM jobs WHERE request_id=$1`, [scopedDone.runId])).rows;
      assert.equal(await store.remove(scopedDoneGameId), undefined, 'a completed scoped journal is hidden but not reported as cancelled');
      const [scopedDoneRow] = (await handle.pool.query(
        `SELECT state, result_json->>'status' AS result_status, deleted_at IS NOT NULL AS deleted, terminal_at, updated_at FROM jobs WHERE request_id=$1`, [scopedDone.runId])).rows;
      assert.deepEqual(scopedDoneRow, {
        state: 'completed', result_status: 'ready', deleted: true,
        terminal_at: scopedDoneBefore.terminal_at, updated_at: scopedDoneBefore.updated_at,
      });
      assert.equal(await store.remove(scopedDoneGameId), undefined, 'removing a hidden scoped journal again is a no-op');
      const [scopedDoneAfterRepeat] = (await handle.pool.query(
        `SELECT terminal_at, updated_at FROM jobs WHERE request_id=$1`, [scopedDone.runId])).rows;
      assert.deepEqual(scopedDoneAfterRepeat, scopedDoneBefore, 'a hidden scoped journal keeps its timestamps');

      // A scoped run that is still recording is cancelled and gets the same terminal result as a normal recording.
      const scopedLiveGameId = randomUUID();
      const scopedLive = newRun();
      await store.begin(scopedLiveGameId, scopedLive);
      await handle.pool.query(`
        UPDATE jobs
        SET stage='recording',
            input_payload=jsonb_set(input_payload, '{trailerStage}', '{"phase":"recording"}'::jsonb)
        WHERE request_id=$1`, [scopedLive.runId]);
      assert.deepEqual(await store.remove(scopedLiveGameId), { status: 'cancelled', stage: 'recording' });
      const [scopedLiveRow] = (await handle.pool.query(
        `SELECT state, result_json->>'status' AS result_status, result_json->>'error' AS result_error, deleted_at IS NOT NULL AS deleted, terminal_at IS NOT NULL AS terminal FROM jobs WHERE request_id=$1`, [scopedLive.runId])).rows;
      assert.deepEqual(scopedLiveRow, {
        state: 'cancelled', result_status: 'cancelled', result_error: GAME_DELETED_TRAILER_ERROR, deleted: true, terminal: true,
      });
      const finishedOnly = randomUUID();
      const finished = newRun();
      await store.begin(finishedOnly, finished);
      await store.save(finishedOnly, { ...finished, status: 'ready', progress: 1, videoUrl: '/v.mp4' });
      assert.equal(await store.remove(finishedOnly), undefined, 'deleting a game whose trailer finished reports nothing');
      assert.equal(logged.length, 3);
      const { rows: [{ count }] } = await handle.pool.query(
        `SELECT count(*)::int AS count FROM jobs WHERE workspace_id=$1 AND state='cancelled' AND deleted_at IS NOT NULL`, [owner.workspaceId]);
      assert.equal(count, 3, 'removing games again leaves earlier cancelled runs alone');
    } finally {
      console.info = info;
      await handle.pool.query('DELETE FROM jobs WHERE workspace_id=$1', [owner.workspaceId])
        .catch(error => console.warn('Could not remove the test trailer rows', error));
      await handle.close();
    }
  });
