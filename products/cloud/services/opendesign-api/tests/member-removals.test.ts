import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { Client, Pool } from 'pg';
import { createAmrAuthority } from '../src/auth/amr-authority.js';
import type { Identity } from '../src/auth/identity.js';
import { createDesignIntegration } from '../src/auth/integration.js';
import { migrate } from '../src/db/migrate.js';
import { createPgDatabase, type TransactionalDb } from '../src/db/types.js';
import { createSqlitePgDb } from './helpers/design-db.js';

const env = { AMR_API_INTERNAL_URL: 'https://amr.test', OPENDESIGN_INTERNAL_API_TOKEN: 'test-internal' };
const owner = {
  authUserId: 'sub', appUserId: 'owner-user', email: '', name: null, image: null, workspaces: [],
  workspace: { workspaceId: 'team', workspaceMemberId: 'owner', role: 'owner', workspaceType: 'team',
    lifecycleState: 'active', effectiveWriteAccess: 'writable', workspaceName: 'Team' },
} satisfies Identity;
const fact = { workspaceId: 'team', removedMemberId: 'old', ownerMemberId: 'owner', removedAt: '2026-01-01T00:00:00.000Z' };
const response = { ...owner, active: true, status: 'active', memberRemovals: [fact] };

test('removal evidence must match the live identity, workspace and current recipient', async () => {
  const actor = { ...owner, ...owner.workspace };
  for (const data of [
    { ...response, active: false }, { ...response, accessRevokedAt: fact.removedAt },
    { ...response, authUserId: 'wrong' }, { ...response, appUserId: 'wrong' },
    ...[{ role: 'admin' }, { workspaceType: 'personal' }, { lifecycleState: 'deleted' },
      { workspaceMemberId: 'wrong' }, { workspaceId: 'wrong' }]
      .map(value => ({ ...response, workspace: { ...owner.workspace, ...value } })),
    { ...response, memberRemovals: undefined },
    ...[{ removedAt: '' }, { removedMemberId: 'owner' }, { workspaceId: 'other' }, { ownerMemberId: 'other' }]
      .map(value => ({ ...response, memberRemovals: [fact, { ...fact, ...value }] })),
  ]) {
    const authority = createAmrAuthority({ origin: env.AMR_API_INTERNAL_URL, internalToken: 'test',
      fetcher: async () => Response.json(data) });
    await assert.rejects(authority.removedMembers(actor));
  }
});

async function replay(t: TestContext, db: TransactionalDb) {
  const rows = [
    ['private', 'team', 'old', 'user'], ['shared', 'team', 'old', 'user'],
    ['rejoined', 'team', 'new', 'user'], ['elsewhere', 'other', 'old', 'user'],
    ['former', 'team', 'previous', 'other'], ['conflict1', 'team', 'ambiguous', 'one'],
    ['conflict2', 'team', 'ambiguous', 'two'],
  ];
  for (const [project, team, member, user] of rows) {
    await db.query(`INSERT INTO design_projects (project_id,workspace_id,owner_member_id,owner_app_user_id,
      visibility,title,shelf_project_id,shelf_scope_path,head_revision)
      VALUES ($1,$2,$3,$4,$5,'Title',$1,'',1)`, [project, team, member, user, project === 'shared' ? 'team' : 'private']);
  }
  const owners = async () => (await db.query(`SELECT project_id,owner_member_id,owner_app_user_id,visibility
    FROM design_projects ORDER BY project_id`)).rows;
  const before = await owners();
  let requests = 0;
  const evidence = { ...response, memberRemovals: [
    fact, fact, { ...fact, removedMemberId: 'previous', ownerMemberId: 'past-owner' },
    { ...fact, removedMemberId: 'ambiguous' },
  ] };
  t.mock.method(console, 'warn', () => {});
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    assert.equal(url.origin + url.pathname, 'https://amr.test/api/internal/identity/sub');
    assert.equal(url.searchParams.get('workspaceId'), 'team');
    assert.equal(url.searchParams.get('includeMemberRemovals'), '1');
    assert.equal(new Headers(init.headers).get('x-internal-token'), env.OPENDESIGN_INTERNAL_API_TOKEN);
    assert.equal(init.redirect, 'error');
    requests++;
    return requests === 1 ? new Response(null, { status: 404 }) : Response.json(evidence);
  });
  const integration = createDesignIntegration(env, db);
  for (const role of ['admin', 'member'] as const) {
    await integration.reconcileMemberRemovals({ ...owner, workspace: { ...owner.workspace, role } });
  }
  await integration.reconcileMemberRemovals({ ...owner, workspace: { ...owner.workspace, workspaceType: 'personal' } });
  assert.equal(requests, 0);
  const deliver = integration.onMemberChange;
  let attempts = 0;
  integration.onMemberChange = async event => {
    assert.deepEqual(event, { workspaceId: 'team', memberId: 'old', appUserId: 'user', memberChange: 'removed',
      ownerMemberId: 'owner', ownerAppUserId: 'owner-user' });
    if (++attempts === 1) throw new Error('Transient cleanup failure');
    await deliver(event);
  };
  await integration.reconcileMemberRemovals(owner);
  assert.equal(attempts, 0);
  await integration.reconcileMemberRemovals(owner);
  assert.equal(attempts, 1);
  assert.deepEqual(await owners(), before);
  await integration.reconcileMemberRemovals(owner);
  await integration.reconcileMemberRemovals(owner);
  assert.equal(attempts, 2);
  assert.deepEqual(await owners(), before.map(row => ['private', 'shared'].includes(row.project_id)
    ? { ...row, owner_member_id: 'owner', owner_app_user_id: 'owner-user' } : row));
}

test('owner visit replays only verified console removals and retries without client evidence',
  t => replay(t, createSqlitePgDb(t)));

const database = process.env.TEST_DATABASE_URL;
test('PostgreSQL reconciles removed project owners without touching new memberships', { skip: !database }, async t => {
  const schema = 'removals_' + randomUUID().replaceAll('-', '');
  const admin = new Client({ connectionString: database! });
  await admin.connect();
  const pool = new Pool({ connectionString: database!, options: '-c search_path=' + schema });
  try {
    await admin.query('CREATE SCHEMA ' + schema);
    await admin.query('SET search_path TO ' + schema);
    await migrate(admin);
    await replay(t, createPgDatabase(pool));
  } finally {
    await pool.end();
    await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
    await admin.end();
  }
});
