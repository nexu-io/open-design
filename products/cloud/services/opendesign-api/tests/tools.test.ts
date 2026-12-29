import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { Client, Pool } from 'pg';
import { migrate } from '../src/db/migrate.js';
import { createPgDatabase } from '../src/db/types.js';
import type { DesignAuthContext } from '../src/auth/design-auth-context.js';
import { bindDesignTool, type DesignToolBinding, type DesignToolHost } from '../src/auth/tools.js';
import { createProjectAccess } from '../src/auth/project-access.js';
import { createSqlitePgDb } from './helpers/design-db.js';
import { createMemoryShelf } from './helpers/memory-shelf.js';
import type { WriteDeps } from '../src/write/index.js';

const binding = {
  credentialKind: 'mcp', credentialId: 'origin', credentialRevision: 'r1',
  source: 'mcp', tool: 'edit', authUserId: 'user', appUserId: 'actor', workspaceId: 'team',
  workspaceMemberId: 'member', projectId: 'design', action: 'project.write',
} as const;

function setup() {
  const current: { -readonly [K in keyof DesignAuthContext]: DesignAuthContext[K] } = {
    appUserId: binding.appUserId, workspaceId: binding.workspaceId, workspaceMemberId: binding.workspaceMemberId,
    workspaceType: 'team', role: 'member', effectiveWriteAccess: 'writable', membershipVersion: null,
  };
  const project = {
    ownerMemberId: 'member', mode: 'editable' as const, visibility: 'team' as 'private' | 'team',
  };
  const state = { kind: 'mcp' as 'mcp' | 'session', revoked: false, allowed: true, source: 'mcp', tool: 'edit', actor: 'actor', read: true };
  const host: DesignToolHost = {
    async resolveCredential(credentialId, workspaceId, kind) {
      assert.equal(kind, state.source === 'builtin' ? 'session' : 'mcp');
      assert.equal(credentialId, binding.credentialId);
      if (workspaceId !== binding.workspaceId) return null;
      if (state.revoked) return null;
      return {
        credentialKind: state.kind, credentialId, credentialRevision: binding.credentialRevision,
        authUserId: binding.authUserId, appUserId: state.actor, workspaceId: binding.workspaceId,
        allowsTool: (source, tool) => source === state.source && tool === state.tool,
        allows: req => state.allowed && 'projectId' in req && req.projectId === binding.projectId &&
          (req.action !== 'project.read' || state.read),
      };
    },
    authority: {
      async membership() { return current; },
      async preflight() { assert.fail('No billing preflight on a project tool'); },
    },
    resources: {
      async project() { return project; },
      async commentAuthor() { return 'author'; },
    },
  };
  return { current, project, state, host, bind: (b: DesignToolBinding = binding) => bindDesignTool(host, b) };
}

const forbidden = async () => assert.fail('Denied operation reached the host callback');

test('tool visibility is not permission to run, mount, or switch the original actor', async () => {
  const { bind, state, current } = setup();
  const edit = bind();
  assert.equal(await edit.visible(), true);
  assert.equal(await edit.run(async g => g.request.action), 'project.write');
  assert.equal(await edit.mount('rw', async (_, mode) => mode), 'rw');
  state.allowed = false;
  await assert.rejects(edit.run(forbidden), { code: 'INSUFFICIENT_SCOPE' });
  state.allowed = true;
  state.actor = 'different';
  await assert.rejects(edit.mount('rw', forbidden), { code: 'UNAUTHORIZED' });
  state.actor = 'actor';
  current.workspaceMemberId = 'rejoined';
  await assert.rejects(edit.run(forbidden), { code: 'WORKSPACE_FORBIDDEN' });
  state.revoked = true;
  assert.equal(await edit.visible(), false);
});

test('unknown operations and absent, mismatched or incomplete credential scopes fail closed', async () => {
  const { bind, state } = setup();
  for (const mismatch of [
    { projectId: 'other' }, { workspaceId: 'elsewhere' }, { tool: 'publish' },
    { source: 'builtin' }, { credentialRevision: 'expired' }, { action: 'billing.manage' }, { source: 'unknown' },
    { action: 'comment.manage', commentId: '' }, { workspaceMemberId: '' },
  ]) {
    assert.equal(await bind({ ...binding, ...mismatch } as DesignToolBinding).visible(), false);
  }
  state.read = false;
  await assert.rejects(bind().mount('rw', forbidden), { code: 'INSUFFICIENT_SCOPE' });
  await assert.rejects(bind().mount('other' as 'ro', forbidden), { code: 'INSUFFICIENT_SCOPE' });
});

test('credentials with the same id in another namespace never authorize a tool', async () => {
  const { bind, state } = setup();
  const mcp = bind();
  assert.equal(await mcp.visible(), true);
  state.kind = 'session';
  await assert.rejects(mcp.run(forbidden), { code: 'UNAUTHORIZED' });
  state.source = 'builtin';
  const builtin = bind({ ...binding, source: 'builtin', credentialKind: 'session' });
  assert.equal(await builtin.visible(), true);
  state.kind = 'mcp';
  await assert.rejects(builtin.mount('rw', forbidden), { code: 'UNAUTHORIZED' });
  assert.equal(await bind({ ...binding, source: 'builtin' } as unknown as DesignToolBinding).visible(), false);
});

test('built-in attachments cannot promote a peer project to writable or reuse a stale preview', async () => {
  const { bind, state, project, current } = setup();
  state.source = 'builtin';
  state.kind = 'session';
  project.ownerMemberId = 'peer';
  const peer = { ...binding, source: 'builtin', credentialKind: 'session' } as const;
  const read = bind({ ...peer, action: 'project.read' });
  const preview = bind({ ...peer, action: 'project.preview' });
  assert.equal(await read.mount('ro', async (_, mode) => mode), 'ro');
  await assert.rejects(read.mount('rw', forbidden), { code: 'INSUFFICIENT_SCOPE' });
  await assert.rejects(bind(peer).mount('rw', forbidden), { code: 'FORBIDDEN' });
  await assert.rejects(preview.mount('ro', forbidden), { code: 'INSUFFICIENT_SCOPE' });
  assert.equal(await preview.preview(async g => g.request.action), 'project.preview');
  assert.equal(await bind({ ...peer, action: 'project.comment' }).visible(), true);
  assert.equal(await bind({ ...peer, action: 'comment.manage', commentId: 'note' }).visible(), false);
  current.effectiveWriteAccess = 'read_only';
  assert.equal(await bind({ ...peer, action: 'project.comment' }).visible(), false);
  assert.equal(await bind({ ...peer, action: 'project.export' }).visible(), true);
  project.visibility = 'private';
  await assert.rejects(preview.preview(forbidden), { code: 'PROJECT_NOT_FOUND' });
});

async function writeFixture(t: TestContext, db = createSqlitePgDb(t)) {
  const { host, bind, state } = setup();
  host.resources = createProjectAccess(db);
  host.transactionResources = createProjectAccess;
  const shelf = createMemoryShelf();
  const { projectId } = await shelf.createProject({
    title: 'Design', requestId: 'initial', scopePath: 'design', files: [{ path: 'index.html', data: 'initial' }],
  });
  await db.query(`INSERT INTO design_projects
    (project_id, workspace_id, owner_app_user_id, owner_member_id, visibility, title, shelf_project_id, shelf_scope_path, head_revision)
    VALUES ('design','team','actor','member','private','Design',$1,'design',1)`, [projectId]);
  const edit = bind();
  const { revision } = await edit.run(() => shelf.commit({
    projectId, requestId: 'turn-1', baseRevision: '1', puts: [{ path: 'index.html', data: 'edited' }],
  }));
  const receipt = { shelfRevision: revision, requestId: 'turn-1', workspaceId: 'team', projectId: 'design' };
  return { edit, state, db, shelf, receipt };
}

test('tool writeback records the actual manifest once, checks ownership and rejects revoked replays', async t => {
  const { edit, state, db, shelf, receipt } = await writeFixture(t);
  const deps = { db, shelf };
  await assert.rejects(edit.writeback(deps, { ...receipt, projectId: 'other' }), { code: 'INSUFFICIENT_SCOPE' });
  const saved = await edit.writeback(deps, receipt);
  assert.equal(saved.idempotentReplay, false);
  assert.equal(saved.version.source, 'agent');
  assert.equal(saved.version.created_by_member_id, binding.workspaceMemberId);
  assert.equal(saved.version.files_manifest[0]?.path, 'index.html');
  for (const input of [receipt, { ...receipt, requestId: 'retry' }]) {
    const replay = await edit.writeback(deps, input);
    assert.equal(replay.versionId, saved.versionId);
    assert.equal(replay.idempotentReplay, true);
  }
  state.revoked = true;
  await assert.rejects(edit.writeback(deps, receipt), { code: 'UNAUTHORIZED' });
});

test('tool cannot claim a manual or previous owner receipt by request or revision', async t => {
  const { edit, db, shelf, receipt } = await writeFixture(t);
  await db.query(`INSERT INTO design_project_versions
    (version_id,project_id,shelf_revision,source,request_id,created_by_app_user_id,created_by_member_id)
    VALUES ('v1','design',1,'manual','manual','actor','member'),
           ('v2','design',2,'agent','former','actor','former-member'),
           ('v3','design',3,'agent','other','other-actor','member')`);
  for (const input of [
    { ...receipt, requestId: 'manual' }, receipt, { ...receipt, requestId: 'other' },
  ]) {
    await assert.rejects(edit.writeback({ db, shelf }, input), { code: 'CONFLICT' });
  }
});

test('revocation or a different manifest revision during Shelf lookup prevents version publication', async t => {
  const { edit, state, db, shelf, receipt } = await writeFixture(t);
  for (const revoke of [true, false]) {
    state.revoked = false;
    const deps: Omit<WriteDeps, 'authorize'> = {
      db, shelf: {
        commit: forbidden,
        async listFiles(input) {
          const page = await shelf.listFiles(input);
          if (revoke) state.revoked = true;
          else page.revision = '999';
          return page;
        },
      },
    };
    await assert.rejects(edit.writeback(deps, receipt), { code: revoke ? 'UNAUTHORIZED' : 'SHELF_UNAVAILABLE' });
    assert.equal((await db.query('SELECT * FROM design_project_versions')).rowCount, 0);
    assert.equal((await db.query('SELECT head_revision FROM design_projects')).rows[0]?.head_revision, '1');
  }
});

test('a writable mount cannot combine disjoint read and write scopes across credential refreshes', async () => {
  const { host, bind } = setup();
  const resolve = host.resolveCredential;
  let reads = 0;
  host.resolveCredential = async (...args) => {
    const principal = await resolve(...args);
    const action = ++reads === 1 ? 'project.read' : 'project.write';
    return principal && { ...principal, allows: request => request.action === action };
  };
  await assert.rejects(bind().mount('rw', forbidden), { code: 'INSUFFICIENT_SCOPE' });
});

test('concurrent tool receipts create one PostgreSQL version and replay the same owner’s result',
  { skip: !process.env.TEST_DATABASE_URL }, async t => {
    const url = new URL(process.env.TEST_DATABASE_URL!);
    const schema = 'tool_test_' + randomUUID().replaceAll('-', '');
    const client = new Client({ connectionString: url.href });
    await client.connect();
    try {
      await client.query('CREATE SCHEMA ' + schema);
      await client.query('SET search_path TO ' + schema);
      await migrate(client);
      url.searchParams.set('options', '-c search_path=' + schema);
      const pool = new Pool({ connectionString: url.href, max: 4 });
      try {
        const { edit, db, shelf, receipt } = await writeFixture(t, createPgDatabase(pool));
        const writes = await Promise.all([edit.writeback({ db, shelf }, receipt), edit.writeback({ db, shelf }, receipt)]);
        assert.equal(writes.filter(v => v.idempotentReplay).length, 1);
        assert.equal(writes[0].versionId, writes[1].versionId);
        assert.equal((await db.query('SELECT * FROM design_project_versions')).rowCount, 1);
      } finally { await pool.end(); }
    } finally {
      try { await client.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); }
      finally { await client.end(); }
    }
  });

test('an external entry writer needs read scope on the same credential even when called directly', async () => {
  const { bind, state } = setup();
  state.tool = 'design_write_entry';
  const tool = bind({ ...binding, tool: state.tool });
  state.read = false;
  assert.equal(await tool.visible(), false);
  await assert.rejects(tool.run(forbidden), { code: 'INSUFFICIENT_SCOPE' });
  state.read = true;
  assert.equal(await tool.visible(), true);
});

test('an external entry writer cannot backfill receipts or recheck without transaction resources', async t => {
  const { bind, state } = setup();
  state.tool = 'design_write_entry';
  const tool = bind({ ...binding, tool: state.tool });
  const db = createSqlitePgDb(t);
  await assert.rejects(tool.writeback({ db, shelf: createMemoryShelf() }, {
    projectId: binding.projectId, workspaceId: binding.workspaceId, requestId: 'turn', shelfRevision: '2',
  }), { code: 'INSUFFICIENT_SCOPE' });
  await assert.rejects(tool.run(forbidden, db), { code: 'INSUFFICIENT_SCOPE' });
});
