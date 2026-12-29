import { hashMigrations } from './helpers/migrations.js';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { Client, Pool } from 'pg';
import { ExternalMcpError } from '../src/contracts/external-mcp.js';
import { listMigrationFiles, migrate } from '../src/db/migrate.js';
import { createPgDatabase, type Queryable, type TransactionalDb } from '../src/db/types.js';
import { createMcpRequests, guardOtherWrite, type McpRequestLease, type McpWriteBinding } from '../src/write/mcp-requests.js';
import { handleWriteRequest } from '../src/write/http.js';
import { createMockAuthorizeDesign } from './helpers/fake-auth.js';
import { createMemoryShelf } from './helpers/memory-shelf.js';
import { createSqlitePgDb } from './helpers/design-db.js';

const binding: McpWriteBinding = {
  source: 'mcp', credentialKind: 'mcp', tool: 'design_write_entry', action: 'project.write',
  credentialId: 'credential', credentialRevision: '7', authUserId: 'auth', appUserId: 'user',
  workspaceId: 'workspace', workspaceMemberId: 'member', projectId: 'project-10',
};
const input = {
  requestId: 'd911f2c3-2eda-4a70-849d-e77a0d05d0e2', expectedRevision: '17',
  path: 'index.html', content: '<p>chain-10</p>',
};
const result = {
  projectId: binding.projectId, requestId: input.requestId, versionId: 'v18', revision: '18', idempotentReplay: false,
};
const key = 'mcp-v1-' + ['bd9a5b438caca3f2', '432134504aff1884', '86c6c6d13c139354', '1545b669f99084cb'].join('');
const digest = '64a93a42ec45cd3c3f5508843a8a515e7d4d92e1bd62f980b6f7e7ab13419409';
const other = { projectId: binding.projectId, source: 'manual', requestId: 'save' } as const;

function failure(code: string) {
  return (e: unknown) => {
    if (e instanceof ExternalMcpError) {
      assert.equal(e.failure.error.code, code);
      assert.equal(e.failure.error.retryable, code === 'PROJECT_BUSY');
      if (code === 'PROJECT_BUSY') assert.ok(e.failure.error.retryAfterMs! > 0);
      assert.ok(!JSON.stringify(e).includes('v18'));
    } else assert.equal((e as { code: string }).code, code);
    return true;
  };
}

async function fixture(t: TestContext, db: TransactionalDb = createSqlitePgDb(t)) {
  await db.query(`INSERT INTO design_projects
    (project_id,workspace_id,owner_app_user_id,owner_member_id,visibility,title,shelf_project_id,
     shelf_scope_path,head_revision,current_version_id)
    VALUES ('project-10','workspace','user','member','private','Design','shelf','scope',17,'v17')`);
  const requests = createMcpRequests(db);
  async function acquire(state = 'acquired') {
    const claim = await requests.claim(binding, input);
    assert.ok(claim.state !== 'completed');
    assert.equal(claim.state, state);
    return claim.lease;
  }
  async function row() {
    return (await db.query('SELECT * FROM design_mcp_requests WHERE request_key = $1', [key])).rows[0]!;
  }
  return { db, requests, acquire, row };
}

// B's publication transaction, including the actual persisted provenance and entry.
async function publish(tx: Queryable, lease: McpRequestLease, content = input.content) {
  const files = [{ path: input.path, sizeBytes: Buffer.byteLength(content),
    blobSha256: createHash('sha256').update(content).digest('hex') }];
  await tx.query(`INSERT INTO design_project_versions
    (project_id,version_id,shelf_revision,request_id,source,created_by_app_user_id,created_by_member_id,files_manifest)
    VALUES ('project-10','v18',18,$1,'agent','user','member',$2::jsonb)`, [lease.key, JSON.stringify(files)]);
  await tx.query("UPDATE design_projects SET head_revision=18, current_version_id='v18'");
}

test('10-07/08 fixed UTF-8 vector, durable single holder, exact binding and payload conflicts', async t => {
  const { db, requests, acquire, row } = await fixture(t);
  const lease = await acquire();
  assert.equal(lease.key, key);
  assert.equal(lease.payloadSha256, digest);
  assert.equal(lease.generation, '1');
  assert.ok(!JSON.stringify(await row()).includes(input.content));
  await requests.assertWritable(db, binding.projectId, lease);
  await assert.rejects(createMcpRequests(db).claim(binding, input), failure('PROJECT_BUSY'));
  for (const change of [{ path: 'other.md' }, { content: input.content + '\r\n' },
    { content: 'different' }, { expectedRevision: '16' }]) {
    await assert.rejects(requests.claim(binding, { ...input, ...change }), failure('REQUEST_CONFLICT'));
  }
  for (const field of ['credentialId', 'credentialRevision', 'authUserId']) {
    await assert.rejects(requests.claim({ ...binding, [field]: 'other' }, input), failure('REQUEST_CONFLICT'));
  }
  for (const field of ['workspaceId', 'appUserId', 'workspaceMemberId']) {
    await assert.rejects(requests.assertHeld(db, { ...lease, binding: { ...binding, [field]: 'other' } }));
  }
  await assert.rejects(requests.assertWritable(db, 'elsewhere', lease));
  await assert.rejects(requests.assertHeld(db, { ...lease, payloadSha256: 'a'.repeat(64) }));
  await assert.rejects(requests.claim(binding, { ...input, requestId: randomUUID() }), failure('PROJECT_BUSY'));
});

test('10-05/07/13 PG commit reply lost, replay after another write and refusal of ordinary aliases', async t => {
  const { db, requests, acquire, row } = await fixture(t);
  const lease = await acquire();
  await db.withTransaction(async tx => {
    await publish(tx, lease);
    await requests.complete(tx, lease, result);
  });
  await requests.fail(lease, { outcome: 'unknown', code: 'SERVICE_UNAVAILABLE' });
  assert.equal((await row()).state, 'completed');
  await db.query("UPDATE design_projects SET head_revision=19, current_version_id='v19'");
  assert.deepEqual(await createMcpRequests(db).claim(binding, input),
    { state: 'completed', result: { ...result, idempotentReplay: true } });
  await assert.rejects(requests.claim({ ...binding, credentialId: 'new' }, input), failure('REQUEST_CONFLICT'));
  await assert.rejects(requests.claim(binding, { ...input, requestId: randomUUID() }), failure('REVISION_CONFLICT'));
  await assert.rejects(guardOtherWrite(db, { ...other, source: 'agent', agentRevision: '18' }), failure('REQUEST_CONFLICT'));
  await assert.rejects(guardOtherWrite(db, { ...other, source: 'agent', requestId: input.requestId, agentRevision: '20' }),
    failure('REQUEST_CONFLICT'));
  await guardOtherWrite(db, { ...other, source: 'agent', agentRevision: '20' });
  await guardOtherWrite(db, other);
  assert.equal((await db.query('SELECT * FROM design_project_versions')).rowCount, 1);
  await db.query("UPDATE design_projects SET owner_member_id='rejoined'");
  await assert.rejects(requests.claim(binding, input), failure('PROJECT_NOT_FOUND'));
});

test('10-08/11 definite no dispatch releases the project but keeps the key bound and fences old failures', async t => {
  const { db, requests, acquire, row } = await fixture(t);
  const lease = await acquire();
  await requests.fail(lease, { outcome: 'not_applied', code: 'PROJECT_BUSY' });
  await guardOtherWrite(db, other);
  await assert.rejects(requests.claim(binding, { ...input, content: 'changed' }), failure('REQUEST_CONFLICT'));
  const next = await acquire();
  assert.equal(next.generation, '2');
  await requests.fail(lease, { outcome: 'not_applied', code: 'UNAUTHORIZED' });
  await assert.rejects(requests.assertHeld(db, lease));
  await assert.rejects(requests.complete(db, lease, result));
  await requests.assertHeld(db, next);
  assert.equal((await row()).generation, '2');
});

test('10-08 ordinary writers cannot use the reserved namespace even without a pending request', async t => {
  const db = createSqlitePgDb(t);
  for (const requestId of [key, 'mcp-v1-other', '  ' + key]) {
    await assert.rejects(guardOtherWrite(db, { ...other, requestId }), failure('REQUEST_CONFLICT'));
  }
});

test('10-12/15 failed failure-handler, expired lease and missing proof never release the project', async t => {
  const { db, acquire, requests } = await fixture(t);
  const lease = await acquire();
  const down = createMcpRequests({ ...db, async withTransaction() { throw new Error('offline'); } });
  await assert.rejects(down.fail(lease, { outcome: 'not_applied', code: 'AUTH_UNAVAILABLE' }));
  await assert.rejects(guardOtherWrite(db, other), failure('PROJECT_BUSY'));
  await db.query('UPDATE design_mcp_requests SET expires_at=$1', [new Date(0)]);
  await assert.rejects(requests.assertHeld(db, lease));
  await assert.rejects(requests.complete(db, lease, result));
  await requests.fail(lease, { outcome: 'not_applied', code: 'UNAUTHORIZED' });
  await assert.rejects(requests.claim(binding, input), failure('RECONCILIATION_REQUIRED'));
  await assert.rejects(guardOtherWrite(db, other), failure('RECONCILIATION_REQUIRED'));
});

test('10-13/14/15 rollback after Shelf, revoked writer and alternate paths stay quarantined across instances', async t => {
  const { db, requests, acquire, row } = await fixture(t);
  const lease = await acquire();
  await assert.rejects(db.withTransaction(async tx => {
    await publish(tx, lease);
    await requests.complete(tx, lease, result);
    throw new Error('usage failed');
  }), /usage failed/);
  await requests.fail(lease, { outcome: 'committed', shelfRevision: '18', code: 'UNAUTHORIZED' });
  await requests.fail(lease, { outcome: 'not_applied', code: 'FORBIDDEN' });
  assert.equal((await db.query('SELECT * FROM design_project_versions')).rowCount, 0);
  const saved = await row();
  assert.equal(saved.state, 'committed');
  assert.equal(saved.design_revision, '17');
  assert.equal(saved.design_version_id, 'v17');
  assert.equal(saved.shelf_revision, '18');
  assert.equal(saved.failure_code, 'UNAUTHORIZED');
  for (const source of ['manual', 'visual', 'restore', 'agent'] as const) {
    await assert.rejects(guardOtherWrite(db, { ...other, source, requestId: randomUUID(),
      ...(source === 'agent' && { agentRevision: '18' }) }), failure('RECONCILIATION_REQUIRED'));
  }
  await assert.rejects(guardOtherWrite(db, { ...other, source: 'agent', agentRevision: '19' }),
    failure('RECONCILIATION_REQUIRED'));
  const fresh = createMcpRequests(db);
  await assert.rejects(fresh.claim(binding, input), failure('RECONCILIATION_REQUIRED'));
  await assert.rejects(fresh.claim(binding, { ...input, requestId: randomUUID() }), failure('RECONCILIATION_REQUIRED'));
});

// Simulate an independent, trusted reconciliation under exclusive access to the Shelf project.
async function verify(db: Queryable, head = '18', until = new Date(Date.now() + 120_000)) {
  await db.query(`UPDATE design_mcp_requests SET verified_head=$1, replay_until=$2, verified_generation=generation,
    verified_key=request_key, verified_payload=payload_sha256`,
    [head, until]);
}

test('10-12/13 lost process can only recover on fresh generation-specific proof, once', async t => {
  const { db, requests, acquire, row } = await fixture(t);
  const old = await acquire();
  await db.query('UPDATE design_mcp_requests SET expires_at=$1', [new Date(0)]);
  await assert.rejects(acquire(), failure('RECONCILIATION_REQUIRED'));
  await verify(db, '19');
  await assert.rejects(acquire(), failure('RECONCILIATION_REQUIRED'));
  await verify(db, '18', new Date(0));
  await assert.rejects(acquire(), failure('RECONCILIATION_REQUIRED'));
  await verify(db);
  const next = await acquire('recovering');
  assert.equal(next.generation, '2');
  assert.equal(next.key, old.key);
  await assert.rejects(requests.assertHeld(db, old));
  await assert.rejects(requests.complete(db, old, result));
  await requests.fail(old, { outcome: 'not_applied', code: 'FORBIDDEN' });
  await requests.assertHeld(db, next);
  await db.withTransaction(async tx => {
    await publish(tx, next);
    await requests.complete(tx, next, result);
  });
  await requests.fail(old, { outcome: 'unknown', code: 'SERVICE_UNAVAILABLE' });
  assert.equal((await row()).state, 'completed');
});

test('10-13 no-dispatch on a recovery attempt cannot erase the earlier uncertain outcome', async t => {
  const { db, requests, acquire, row } = await fixture(t);
  await requests.fail(await acquire(), { outcome: 'unknown', code: 'SHELF_UNAVAILABLE' });
  assert.equal((await row()).shelf_revision, null);
  await verify(db);
  const next = await acquire('recovering');
  await requests.fail(next, { outcome: 'not_applied', code: 'FORBIDDEN' });
  await assert.rejects(guardOtherWrite(db, other), failure('RECONCILIATION_REQUIRED'));
  await assert.rejects(acquire(), failure('RECONCILIATION_REQUIRED'));
});

test('10-16 publication requires an original server receipt, actor, current version and matching entry', async t => {
  const { db, requests, acquire } = await fixture(t);
  const lease = await acquire();
  await assert.rejects(requests.complete(db, lease, result));
  for (const change of [{ projectId: 'other' }, { requestId: randomUUID() }, { revision: '19' },
    { versionId: 'wrong' }, { idempotentReplay: true }]) {
    await assert.rejects(db.withTransaction(async tx => {
      await publish(tx, lease);
      await requests.complete(tx, lease, { ...result, ...change });
    }), failure('RECONCILIATION_REQUIRED'));
  }
  for (const sql of ["UPDATE design_project_versions SET source='manual'",
    "UPDATE design_project_versions SET created_by_member_id='former'",
    "UPDATE design_project_versions SET request_id='spoof'",
    "UPDATE design_projects SET current_version_id='old'", '']) {
    await assert.rejects(db.withTransaction(async tx => {
      await publish(tx, lease, sql ? input.content : 'wrong');
      if (sql) await tx.query(sql);
      await requests.complete(tx, lease, result);
    }), failure('RECONCILIATION_REQUIRED'));
  }
});

test('10-07/12 concurrent PostgreSQL claims serialize and stale holders cannot publish',
  { skip: !process.env.TEST_DATABASE_URL }, async t => {
    const url = new URL(process.env.TEST_DATABASE_URL!);
    const schema = 'requests_' + randomUUID().replaceAll('-', '');
    const client = new Client({ connectionString: url.href });
    await client.connect();
    try {
      await client.query('CREATE SCHEMA ' + schema);
      await client.query('SET search_path TO ' + schema);
      const prior = await mkdtemp(join(tmpdir(), 'mcp-before-quarantine-'));
      t.after(() => rm(prior, { recursive: true, force: true }));
      for (const file of await listMigrationFiles()) {
        if (file < '20261201000011_') await copyFile(new URL('../migrations/' + file, import.meta.url), join(prior, file));
      }
      hashMigrations(prior);
      await migrate(client, prior);
      url.searchParams.set('options', '-c search_path=' + schema);
      const pool = new Pool({ connectionString: url.href, max: 4 });
      try {
        const { db, requests, acquire } = await fixture(t, createPgDatabase(pool));
        await client.query('BEGIN');
        try {
          await client.query('SELECT * FROM design_projects FOR UPDATE');
          await assert.rejects(acquire(), failure('PROJECT_BUSY'));
        } finally { await client.query('ROLLBACK'); }
        const outcomes = await Promise.allSettled([acquire(), acquire()]);
        const success = outcomes.filter(o => o.status === 'fulfilled');
        assert.equal(success.length, 1);
        assert.ok(failure('PROJECT_BUSY')(outcomes.find(o => o.status === 'rejected')!.reason));
        const first = success[0]!.value;
        await requests.fail(first, { outcome: 'not_applied', code: 'PROJECT_BUSY' });
        await guardOtherWrite(db, other);
        const old = await acquire();
        assert.equal(old.generation, '2');
        // Upgrade a populated request table. The existing live fence must survive both runs.
        const before = (await client.query('SELECT * FROM design_mcp_requests')).rows;
        await migrate(client);
        await migrate(client);
        assert.deepEqual((await client.query('SELECT * FROM design_mcp_requests')).rows, [
          { ...before[0], recovery_operation_id: null, recovery_version_id: null, reconciled_at: null },
        ]);
        await assert.rejects(db.query("UPDATE design_mcp_requests SET state='quarantined'"),
          { code: '23514', constraint: 'design_mcp_quarantine_evidence' });
        await assert.rejects(db.query('UPDATE design_mcp_requests SET generation=0'), { code: '23514' });
        await assert.rejects(db.query("UPDATE design_mcp_requests SET state='completed'"), { code: '23514' });
        await assert.rejects(db.query('UPDATE design_mcp_requests SET verified_head=18'), { code: '23514' });
        await assert.rejects(db.query(`INSERT INTO design_mcp_requests
          SELECT (jsonb_populate_record(NULL::design_mcp_requests, to_jsonb(r) ||
            jsonb_build_object('request_id',$1::text,'request_key',$2::text))).*
          FROM design_mcp_requests r`, [randomUUID(), 'mcp-v1-' + 'a'.repeat(64)]),
        { code: '23505', constraint: 'design_mcp_pending_project' });
        await requests.fail(old, { outcome: 'unknown', code: 'SHELF_UNAVAILABLE' });
        await assert.rejects(guardOtherWrite(db, other), failure('RECONCILIATION_REQUIRED'));
        await verify(db);
        const lease = await acquire('recovering');
        await assert.rejects(requests.assertHeld(db, old));
        await db.withTransaction(async tx => {
          await requests.assertWritable(tx, binding.projectId, lease);
          await publish(tx, lease);
          await requests.complete(tx, lease, result);
        });
        assert.equal((await requests.claim(binding, input)).state, 'completed');
        await assert.rejects(guardOtherWrite(db, { ...other, source: 'agent', agentRevision: '18' }),
          failure('REQUEST_CONFLICT'));
      } finally { await pool.end(); }
    } finally {
      try { await client.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); }
      finally { await client.end(); }
    }
  });

test('10-08/15 HTTP maps the transaction guard before ordinary receipt lookup without leaking data', async t => {
  const { db, requests, acquire } = await fixture(t);
  const lease = await acquire();
  const authorize = createMockAuthorizeDesign({
    appUserId: 'user', workspaceId: 'workspace', workspaceMemberId: 'member', role: 'member',
    workspaceType: 'team', effectiveWriteAccess: 'writable', membershipVersion: '1',
  });
  for (const [route, source] of [['snapshot', 'manual'], ['snapshot', 'visual'],
    ['versions/v17/restore', 'restore'], ['agent-changes', 'agent']] as const) {
    const requestId = randomUUID();
    const response = await handleWriteRequest({
      db, shelf: createMemoryShelf(),
      // Until B wires append, exercise the hook on its real, locked tx via its recheck.
      async authorize(access) {
        const grant = await authorize(access);
        if (access.db) await guardOtherWrite(access.db, { projectId: binding.projectId, source, requestId,
          ...(source === 'agent' && { agentRevision: '18' }) });
        return grant;
      },
    }, new Request('https://test/api/design/projects/project-10/' + route, {
      method: 'POST', body: JSON.stringify({ workspaceId: 'workspace', requestId, expectedRevision: '17',
        shelfRevision: '18', source }),
    }));
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.status, source === 'agent' ? 409 : 423);
    const { error } = await response.json();
    assert.equal(error.code, source === 'agent' ? 'RECONCILIATION_REQUIRED' : 'PROJECT_BUSY');
    assert.ok(!JSON.stringify(error).includes(input.requestId));
    if (source !== 'agent') assert.ok(error.retryAfterMs > 0);
    if (source === 'restore') await requests.fail(lease, { outcome: 'unknown', code: 'SERVICE_UNAVAILABLE' });
  }
  assert.equal((await db.query('SELECT * FROM design_project_versions')).rowCount, 0);
});

test('10-13 refusal to recover on a changed Design baseline or a revocation even with Shelf proof', async t => {
  const { db, requests, acquire } = await fixture(t);
  await requests.fail(await acquire(), { outcome: 'committed', shelfRevision: '18', code: 'FORBIDDEN' });
  await verify(db);
  await assert.rejects(acquire(), failure('RECONCILIATION_REQUIRED'));
  await db.query("UPDATE design_mcp_requests SET failure_code='SERVICE_UNAVAILABLE'");
  await db.query("UPDATE design_projects SET current_version_id='superseded'");
  await assert.rejects(acquire(), failure('RECONCILIATION_REQUIRED'));
  await db.query("UPDATE design_projects SET current_version_id='v17',head_revision=19");
  await assert.rejects(acquire(), failure('RECONCILIATION_REQUIRED'));
});

test('10-01 permanent project deletion also removes its request metadata', async t => {
  const { db, acquire, requests } = await fixture(t);
  await requests.fail(await acquire(), { outcome: 'not_applied', code: 'PROJECT_BUSY' });
  await db.query('DELETE FROM design_projects');
  assert.equal((await db.query('SELECT * FROM design_mcp_requests')).rowCount, 0);
});

test('10-13 reconciliation proof cannot refer to a different request or payload', async t => {
  const { db, requests, acquire } = await fixture(t);
  await requests.fail(await acquire(), { outcome: 'unknown', code: 'SHELF_UNAVAILABLE' });
  await verify(db);
  await assert.rejects(db.query("UPDATE design_mcp_requests SET verified_key='different'"), /CHECK constraint/);
  await assert.rejects(db.query("UPDATE design_mcp_requests SET verified_payload='different'"), /CHECK constraint/);
});

test('10-08/13 a pre-existing version using the reserved key blocks a fresh dispatch', async t => {
  const { db, acquire } = await fixture(t);
  await db.query(`INSERT INTO design_project_versions
    (project_id,version_id,shelf_revision,request_id,source,created_by_app_user_id,created_by_member_id)
    VALUES ('project-10','v17',17,$1,'manual','user','member')`, [key]);
  await assert.rejects(acquire(), failure('REQUEST_CONFLICT'));
  assert.equal((await db.query('SELECT * FROM design_mcp_requests')).rowCount, 0);
});

test('10-09/12 dispatch cannot follow a changed project, entry or physical target after claim', async t => {
  const { db, requests, acquire } = await fixture(t);
  const lease = await acquire();
  for (const change of ["entry_path='different.md'", "shelf_project_id='other'", "workspace_id='other'",
    "current_version_id='other'", 'head_revision=19', "project_mode='archived'", 'deleted_at=NOW()']) {
    await assert.rejects(db.withTransaction(async tx => {
      await tx.query('UPDATE design_projects SET ' + change);
      await requests.assertHeld(tx, lease);
    }), failure('RECONCILIATION_REQUIRED'));
  }
  await requests.assertHeld(db, lease);
});

test('10-12/14 expiration after POST keeps evidence without allowing a late release', async t => {
  const { db, requests, acquire, row } = await fixture(t);
  const lease = await acquire();
  // The same generation expired while the Shelf result was in flight.
  await db.query('UPDATE design_mcp_requests SET expires_at=$1', [new Date(0)]);
  const expired = { ...lease, expiresAt: new Date(0) };
  await requests.fail(expired, { outcome: 'committed', shelfRevision: '18', code: 'UNAUTHORIZED' });
  await requests.fail(expired, { outcome: 'not_applied', code: 'PROJECT_BUSY' });
  const saved = await row();
  assert.equal(saved.state, 'committed');
  assert.equal(saved.shelf_revision, '18');
  assert.equal(saved.failure_code, 'UNAUTHORIZED');
  await assert.rejects(guardOtherWrite(db, other), failure('RECONCILIATION_REQUIRED'));
});

test('10-14 Shelf accepted before denial: preserve the observed divergence and serve only Design state', async t => {
  const { db, requests, row } = await fixture(t);
  const shelf = createMemoryShelf();
  const initial = await shelf.createProject({ requestId: 'init', scopePath: 'project', title: 'Design',
    files: [{ path: input.path, data: 'initial' }] });
  await db.query("UPDATE design_projects SET shelf_project_id=$1, head_revision=1, current_version_id='v1'",
    [initial.projectId]);
  const original = await shelf.listFiles({ projectId: initial.projectId, revision: '1' });
  await db.query(`INSERT INTO design_project_versions
    (project_id,version_id,shelf_revision,source,created_by_app_user_id,created_by_member_id,files_manifest)
    VALUES ('project-10','v1',1,'init','user','member',$1::jsonb)`, [JSON.stringify(original.files)]);
  const claim = await requests.claim(binding, { ...input, expectedRevision: '1' });
  assert.ok(claim.state === 'acquired');
  const { lease } = claim;
  await assert.rejects(db.withTransaction(async tx => {
    await requests.assertHeld(tx, lease);
    await shelf.commit({ projectId: initial.projectId, requestId: lease.key, baseRevision: '1',
      puts: [{ path: input.path, data: input.content }] });
    throw new Error('revoked before publication');
  }), /revoked before publication/);
  const actual = await shelf.listFiles({ projectId: initial.projectId });
  assert.equal(actual.revision, '2');
  assert.notEqual(actual.files[0]!.blobSha256, original.files[0]!.blobSha256);
  await requests.fail(lease, { outcome: 'committed', code: 'UNAUTHORIZED', shelfRevision: actual.revision });
  const saved = (await db.query('SELECT * FROM design_mcp_requests')).rows[0]!;
  assert.equal(saved.design_revision, '1');
  assert.equal(saved.shelf_revision, '2');
  assert.equal(saved.state, 'committed');
  await assert.rejects(guardOtherWrite(db, other), failure('RECONCILIATION_REQUIRED'));
  const response = await handleWriteRequest({ db, shelf, authorize: createMockAuthorizeDesign({
    appUserId: 'user', workspaceId: 'workspace', workspaceMemberId: 'member', role: 'member',
    workspaceType: 'team', effectiveWriteAccess: 'writable', membershipVersion: '1',
  }) }, new Request('https://test/api/design/projects/project-10/state?workspaceId=workspace'));
  const state = await response.json();
  assert.deepEqual([state.versionCount, state.headRevision, state.currentVersionId], [1, '1', 'v1']);
  assert.equal((await row()).state, 'committed');
});

test('10-13 a registered successor blocks recovery even if the Design pointer is inconsistent', async t => {
  const { db, requests, acquire } = await fixture(t);
  await requests.fail(await acquire(), { outcome: 'unknown', code: 'SERVICE_UNAVAILABLE' });
  await verify(db);
  await db.query(`INSERT INTO design_project_versions
    (project_id,version_id,shelf_revision,request_id,source,created_by_app_user_id,created_by_member_id)
    VALUES ('project-10','v19',19,'other','manual','user','member')`);
  await assert.rejects(acquire(), failure('RECONCILIATION_REQUIRED'));
  await assert.rejects(guardOtherWrite(db, other), failure('RECONCILIATION_REQUIRED'));
});

test('10-12/13 a previous denial cannot block verified recovery after the next holder disappears', async t => {
  for (const code of ['FORBIDDEN', 'UNAUTHORIZED'] as const) {
    const { db, requests, acquire, row } = await fixture(t);
    await requests.fail(await acquire(), { outcome: 'not_applied', code });
    assert.equal((await row()).failure_code, code);
    const second = await acquire();
    assert.equal(second.generation, '2');
    await db.query('UPDATE design_mcp_requests SET expires_at=$1', [new Date(0)]);
    await assert.rejects(acquire(), failure('RECONCILIATION_REQUIRED'));
    await verify(db);
    const recovered = await acquire('recovering');
    assert.equal(recovered.generation, '3');
    assert.equal((await row()).failure_code, null);
    await db.withTransaction(async tx => {
      await publish(tx, recovered);
      await requests.complete(tx, recovered, result);
    });
    assert.equal((await row()).failure_code, null);
  }
});

test('10-13 recovery and completion discard stale failure and verification fields', async t => {
  const { db, requests, acquire, row } = await fixture(t);
  await requests.fail(await acquire(), { outcome: 'unknown', code: 'SHELF_UNAVAILABLE' });
  await verify(db);
  const lease = await acquire('recovering');
  assert.equal((await row()).failure_code, null);
  // Simulate stale metadata on an in-flight row created by the older implementation.
  await db.query("UPDATE design_mcp_requests SET failure_code='SERVICE_UNAVAILABLE'");
  await verify(db);
  await db.withTransaction(async tx => {
    await publish(tx, lease);
    await requests.complete(tx, lease, result);
  });
  const saved = await row();
  assert.equal(saved.state, 'completed');
  for (const field of ['failure_code', 'verified_key', 'verified_payload', 'verified_generation', 'verified_head', 'replay_until']) {
    assert.equal(saved[field], null, field);
  }
});

test('10-17 claim validates UUID, BIGINT and UTF-8 byte limits before storage', async t => {
  const { db, requests } = await fixture(t);
  for (const change of [
    { requestId: input.requestId.toUpperCase() }, { requestId: input.requestId.replace('-4a70-', '-1a70-') },
    { requestId: input.requestId.replace('-849d-', '-049d-') }, { requestId: 'invalid' },
    { expectedRevision: '01' }, { expectedRevision: '-1' }, { expectedRevision: '9223372036854775808' },
    { expectedRevision: 17 as unknown as string }, { content: '' },
  ]) {
    await assert.rejects(requests.claim(binding, { ...input, ...change }),
      { name: 'CloudError', code: 'INVALID_ARGUMENT', status: 400 });
  }
  const content = '界'.repeat(87381) + 'a';
  await assert.rejects(requests.claim(binding, { ...input, content: content + 'b' }),
    { name: 'CloudError', code: 'PAYLOAD_TOO_LARGE', status: 413 });
  for (const expectedRevision of ['0', '9223372036854775807']) {
    await assert.rejects(requests.claim(binding, { ...input, expectedRevision }), failure('REVISION_CONFLICT'));
  }
  assert.equal((await db.query('SELECT * FROM design_mcp_requests')).rowCount, 0);
  assert.equal((await requests.claim(binding, { ...input, content })).state, 'acquired');
});

test('10-09 a private project is invisible to another owner, a team project denies writes', async t => {
  const { db, requests } = await fixture(t);
  const peer = { ...binding, appUserId: 'peer', workspaceMemberId: 'peer-member' };
  await assert.rejects(requests.claim(peer, input), { code: 'PROJECT_NOT_FOUND', status: 404 });
  await db.query("UPDATE design_projects SET visibility='team'");
  await assert.rejects(requests.claim(peer, input), { code: 'FORBIDDEN', status: 403 });
  assert.equal((await db.query('SELECT * FROM design_mcp_requests')).rowCount, 0);
});

test('10-16 fail rejects malformed committed revisions without changing the live claim', async t => {
  const { db, requests, acquire } = await fixture(t);
  const lease = await acquire();
  for (const shelfRevision of ['0', '-1', '01', '1.2', '', 'bad', '9223372036854775808', 18 as unknown as string]) {
    await assert.rejects(requests.fail(lease, { outcome: 'committed', shelfRevision, code: 'SERVICE_UNAVAILABLE' }),
      { name: 'CloudError', code: 'INVALID_ARGUMENT', status: 400 });
    await requests.assertHeld(db, lease);
  }
});

test('10-08/13 a successor takes precedence over a reserved key regardless of insertion order', async t => {
  for (const [reserved, revisions] of [['17', ['17', '19']], ['17', ['19', '17']], ['19', ['17', '19']]] as const) {
    const { db, acquire } = await fixture(t);
    for (const revision of revisions) {
      await db.query(`INSERT INTO design_project_versions
        (project_id,version_id,shelf_revision,request_id,source,created_by_app_user_id,created_by_member_id)
        VALUES ('project-10',$1,$2,$3,'manual','user','member')`,
        ['v' + revision, revision, revision === reserved ? key : 'ordinary']);
    }
    await assert.rejects(acquire(), failure('RECONCILIATION_REQUIRED'));
  }
});

test('10-01/08 HTTP snapshot rejects the reserved prefix and still saves an ordinary browser edit', async t => {
  const { db } = await fixture(t);
  const shelf = createMemoryShelf();
  const initial = await shelf.createProject({ requestId: 'init', scopePath: 'project', title: 'Design',
    files: [{ path: input.path, data: 'initial' }] });
  await db.query('UPDATE design_projects SET shelf_project_id=$1, head_revision=1, current_version_id=NULL',
    [initial.projectId]);
  const authorize = createMockAuthorizeDesign({
    appUserId: 'user', workspaceId: 'workspace', workspaceMemberId: 'member', role: 'member',
    workspaceType: 'team', effectiveWriteAccess: 'writable', membershipVersion: '1',
  });
  const snapshot = (requestId: string) => handleWriteRequest({
    db, shelf,
    // Exercise the same locked transaction as B's append hook on the frozen base.
    async authorize(access) {
      const grant = await authorize(access);
      if (access.db) await guardOtherWrite(access.db, { ...other, requestId });
      return grant;
    },
  }, new Request('https://test/api/design/projects/project-10/snapshot', {
    method: 'POST', body: JSON.stringify({ workspaceId: 'workspace', requestId, expectedRevision: '1',
      puts: [{ path: input.path, content: 'browser edit' }] }),
  }));
  const rejected = await snapshot(key);
  assert.equal(rejected.status, 409);
  assert.equal((await rejected.json()).error.code, 'REQUEST_CONFLICT');
  assert.equal((await shelf.listFiles({ projectId: initial.projectId })).revision, '1');
  const saved = await snapshot('browser-save');
  assert.equal(saved.status, 200);
  const body = await saved.json();
  assert.equal(body.revision, '2');
  assert.equal(body.version.source, 'manual');
  assert.equal(body.version.request_id, 'browser-save');
  assert.equal((await db.query('SELECT * FROM design_project_versions')).rowCount, 1);
  assert.equal((await db.query('SELECT * FROM design_mcp_requests')).rowCount, 0);
});
