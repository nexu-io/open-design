import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { Client, Pool } from 'pg';
import { digest, randomToken } from '../src/auth/common.js';
import type { DesignAuthority } from '../src/auth/design-authorize.js';
import type { Identity } from '../src/auth/identity.js';
import { createDesignIntegration } from '../src/auth/integration.js';
import { createMcpCredentials } from '../src/auth/mcp-credentials.js';
import { createProjectAccess } from '../src/auth/project-access.js';
import { bindDesignTool } from '../src/auth/tools.js';
import type { DesignAuthContext } from '../src/contracts/auth.js';
import type { McpBinding } from '../src/contracts/external-mcp.js';
import { migrate } from '../src/db/migrate.js';
import { createPgDatabase, type Queryable, type QueryResultRow, type TransactionalDb } from '../src/db/types.js';
import { createRuntimeFromEnv } from '../src/runtime.js';

const manager = {
  workspaceId: 'team',
  async browser(workspaceId: string): Promise<Identity> {
    return {
      authUserId: 'sub', appUserId: 'user', email: '', name: null, image: null, workspaces: [],
      workspace: { workspaceId, workspaceName: 'Team', workspaceType: 'team', role: 'member',
        lifecycleState: 'active', workspaceMemberId: 'member', effectiveWriteAccess: 'writable' },
    };
  },
};
const read = { projectId: 'p', scopes: ['project.read'] } as const;
const write = { projectId: 'p', scopes: ['project.read', 'project.write'] } as const;
const env = { AMR_API_INTERNAL_URL: 'https://amr.test', OPENDESIGN_INTERNAL_API_TOKEN: randomToken() };
const pg = { skip: !process.env.TEST_DATABASE_URL };
const unauthorized = { code: 'UNAUTHORIZED', status: 401 };
const denied = async () => assert.fail('Denied callback executed');

function setup(db: TransactionalDb) {
  const current: DesignAuthContext = { appUserId: 'user', workspaceId: 'team', workspaceMemberId: 'member',
    workspaceType: 'team', role: 'member', effectiveWriteAccess: 'writable', membershipVersion: null };
  const authority: DesignAuthority = {
    async membership(actor, workspaceId) {
      assert.equal(actor.authUserId, 'sub');
      assert.equal(actor.appUserId, 'user');
      assert.equal(workspaceId, 'team');
      return current;
    },
    preflight: denied,
  };
  const resources = createProjectAccess(db);
  const service = createMcpCredentials({ db, authority, resources });
  const { resolveCredential } = service;
  const bind = (binding: McpBinding) => bindDesignTool({ authority, resources, resolveCredential }, binding);
  async function issue(request: typeof read | typeof write = write) {
    const { token, bearer } = await service.create(manager, request);
    const subject = await service.authenticate(bearer);
    const binding = { ...subject, credentialKind: 'mcp', source: 'mcp',
      action: 'project.write', tool: 'design_write_entry' } as const;
    return { token, bearer, binding, edit: bind(binding) };
  }
  return { service, current, authority, issue, bind, db };
}

async function database(t: TestContext) {
  const url = new URL(process.env.TEST_DATABASE_URL!);
  const schema = 'test_' + randomUUID().replaceAll('-', '');
  const client = new Client({ connectionString: url.href });
  await client.connect();
  url.searchParams.set('options', '-c search_path=' + schema);
  const pool = new Pool({ connectionString: url.href });
  t.after(async () => {
    await pool.end();
    await client.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
    await client.end();
  });
  await client.query('CREATE SCHEMA ' + schema);
  await client.query('SET search_path TO ' + schema);
  await migrate(client);
  await migrate(client);
  await client.query(`INSERT INTO design_projects (project_id, workspace_id, owner_member_id, owner_app_user_id,
    visibility, title, shelf_project_id, shelf_scope_path, head_revision)
    VALUES ('p','team','member','user','team','Title','shelf','','1'),
           ('q','team','member','user','team','Title','second','','1')`);
  return setup(createPgDatabase(pool));
}

const unused: TransactionalDb = { query: denied, withTransaction: denied };

test('OIDC needs an authority and explicit opt-in, dev never injects credentials or tools', async () => {
  const settings = { ...env, DATABASE_URL: 'postgres://localhost/unused', SHELF_BASE_URL: 'https://shelf.test' };
  for (const [options, enabled] of [
    [settings, false], [{ ...settings, DESIGN_EXTERNAL_MCP_ENABLED: 'true' }, true],
    [{ ...settings, DESIGN_EXTERNAL_MCP_ENABLED: 'true', OPENDESIGN_INTERNAL_API_TOKEN: '' }, false],
    [{ ...settings, DESIGN_EXTERNAL_MCP_ENABLED: 'true', AUTH_MODE: 'dev', ALLOW_INSECURE_DEV_AUTH: 'true' }, false],
  ] as const) {
    const runtime = createRuntimeFromEnv(options);
    try {
      assert.ok(runtime.design);
      assert.equal(!!runtime.design.integration?.mcpCredentials, enabled);
      assert.equal('mcp' in runtime.design, false);
    } finally { await runtime.close(); }
  }
});

test('rejects foreign credentials and malformed scopes before storage or AMR', async () => {
  const { service } = setup(unused);
  for (const input of ['', randomToken(), 'Bearer ' + randomToken(), 'od_mcp_' + randomToken() + ' ']) {
    await assert.rejects(service.authenticate(input), unauthorized);
  }
  const { resolveCredential } = service;
  assert.equal(await resolveCredential('id', 'team', 'session'), null);
  for (const scopes of [[], ['project.write'], [...read.scopes, ...read.scopes], [...write.scopes, 'admin'], null]) {
    await assert.rejects(service.create(manager, { ...read, scopes } as unknown as typeof read), { code: 'INVALID_ARGUMENT' });
  }
  await assert.rejects(service.create({ ...manager, browser: undefined! }, read), unauthorized);
});

test('safe errors hide upstream and database details', async () => {
  const fail = async () => { throw new Error('sensitive upstream details'); };
  const { service } = setup({ query: fail, withTransaction: fail });
  await assert.rejects(service.list({ ...manager, browser: fail }, read), { code: 'AUTH_UNAVAILABLE', status: 503 });
  await assert.rejects(service.resolveCredential('id', 'team', 'mcp'), (error: Error) =>
    !error.message.includes('sensitive') && 'status' in error && error.status === 503);
});

test('detached resolver rechecks the original member and tool ceiling without a browser', async () => {
  const row = { credentialId: 'id', credentialRevision: '1', workspaceId: 'team', projectId: 'p',
    authUserId: 'sub', appUserId: 'user', workspaceMemberId: 'member', canWrite: false };
  let revoked = false;
  const { service, bind } = setup({
    ...unused,
    async query<R extends QueryResultRow>(sql: string) {
      const rows = sql.includes('FROM design_mcp_credentials')
        ? revoked ? [] : [{ ...row, owned: true }]
        : [{ ownerMemberId: 'member', mode: 'editable', visibility: 'private' }];
      return { rows: rows as unknown as R[], rowCount: rows.length };
    },
  });
  const { resolveCredential } = service;
  const principal = await resolveCredential('id', 'team', 'mcp');
  assert.ok(principal);
  const op = { workspaceId: 'team', expectedMemberId: 'member', projectId: 'p', action: 'project.read' } as const;
  assert.equal(principal.allowsTool('mcp', 'design_get_state', op), true);
  assert.equal(principal.allows({ ...op, expectedMemberId: 'peer' }), false);
  assert.equal(principal.allows({ ...op, projectId: 'q' }), false);
  assert.equal(principal.allows({ ...op, action: 'project.write' }), false);
  const tool = bind({ ...row, source: 'mcp', credentialKind: 'mcp', action: 'project.read', tool: 'design_read_entry' });
  assert.equal(await tool.visible(), true);
  revoked = true;
  await assert.rejects(tool.run(denied), unauthorized);
});

test('one-hour digest-only PAT and idempotent revocation survive a service restart', pg, async t => {
  const { db, issue } = await database(t);
  const { token, bearer, binding } = await issue();
  const { service, current } = setup(db);
  assert.equal(Date.parse(token.expiresAt) - Date.parse(token.createdAt), 3600_000);
  assert.deepEqual(Object.keys(token).sort(), ['createdAt', 'credentialId', 'expiresAt', 'projectId', 'revokedAt', 'scopes', 'workspaceId']);
  assert.deepEqual(token.scopes, write.scopes);
  assert.equal(token.revokedAt, null);
  const stored = (await db.query('SELECT * FROM design_mcp_credentials')).rows[0]!;
  assert.ok(!JSON.stringify(stored).includes(bearer));
  assert.ok(stored.token_sha256 === digest(bearer));
  assert.deepEqual(await service.list(manager, read), { tokens: [token] });
  await assert.rejects(service.authenticate('od_mcp_' + randomToken()), unauthorized);
  assert.deepEqual(await service.authenticate(bearer), { credentialId: token.credentialId, credentialRevision: '1',
    authUserId: 'sub', appUserId: 'user', workspaceId: 'team', workspaceMemberId: 'member', projectId: 'p' });
  current.effectiveWriteAccess = 'read_only';
  await db.query("UPDATE design_projects SET project_mode = 'archived'");
  const first = await service.revoke(manager, token);
  assert.ok(first.token.revokedAt);
  assert.deepEqual(await service.revoke(manager, token), first);
  assert.equal((await db.query('SELECT credential_revision FROM design_mcp_credentials')).rows[0]?.credential_revision, '2');
  await assert.rejects(service.authenticate(bearer), unauthorized);
  assert.equal(await service.resolveCredential(binding.credentialId, 'team', 'mcp'), null);
  await db.query('UPDATE design_mcp_credentials SET revoked_at = NULL, credential_revision = 1');
  await assert.rejects(service.authenticate(bearer), unauthorized);
});

test('only the original owner, project, identities, workspace and membership can manage tokens', pg, async t => {
  const { service, issue, current, db } = await database(t);
  const { token } = await issue();
  const other = { ...manager, browser: async () => ({ ...await manager.browser('team'), authUserId: 'other' }) };
  assert.deepEqual(await service.list(other, read), { tokens: [] });
  await assert.rejects(service.revoke(other, token), { status: 404 });
  const peer = { ...manager, browser: async () => ({ ...await manager.browser('team'), appUserId: 'peer' }) };
  await assert.rejects(service.list(peer, read), { status: 404 });
  await assert.rejects(service.revoke(peer, token), { status: 404 });
  await assert.rejects(service.revoke(manager, { ...token, projectId: 'q' }), { status: 404 });
  await assert.rejects(service.list({ ...manager, workspaceId: 'personal' }, read), { status: 404 });
  current.effectiveWriteAccess = 'read_only';
  await assert.rejects(service.create(manager, write), { status: 403 });
  await service.create(manager, read);
  current.workspaceMemberId = 'rejoined';
  await assert.rejects(service.create(manager, read), { status: 403 });
  await db.query("UPDATE design_projects SET owner_member_id = 'peer'");
  await assert.rejects(service.create(manager, read), { status: 404 });
  await assert.rejects(service.list(manager, read), { status: 404 });
  await assert.rejects(service.revoke(manager, token), { status: 404 });
});

test('resolver caps tools, source, action, original member and project even without enumeration', pg, async t => {
  const { service, issue, bind } = await database(t);
  for (const request of [read, write]) {
    const { binding, edit } = await issue(request);
    const { resolveCredential } = service;
    const { credentialId } = binding;
    assert.equal(await resolveCredential(credentialId, 'personal', 'mcp'), null);
    const principal = await resolveCredential(credentialId, 'team', 'mcp');
    assert.ok(principal);
    const op = { workspaceId: 'team', expectedMemberId: 'member', projectId: 'p', action: 'project.read' } as const;
    for (const tool of ['design_get_state', 'design_read_entry'] as const) {
      assert.equal(await bind({ ...binding, action: 'project.read', tool }).visible(), true);
      assert.equal(principal.allowsTool('builtin', tool, op), false);
      assert.equal(principal.allowsTool('mcp', tool, { ...op, action: 'project.write' }), false);
    }
    for (const change of [{ projectId: 'q' }, { workspaceMemberId: 'peer' }, { authUserId: 'peer' },
      { credentialRevision: '2' }, { appUserId: 'peer' }, { tool: 'media' }, { action: 'project.preview' }]) {
      assert.equal(await bind({ ...binding, ...change } as McpBinding).visible(), false);
    }
    assert.equal(principal.allows({ ...op, action: 'project.export' }), false);
    assert.equal(principal.allowsTool('mcp', 'design_write_entry', op), false);
    assert.equal(await edit.visible(), request === write);
    if (request === read) await assert.rejects(edit.run(denied), { code: 'INSUFFICIENT_SCOPE' });
    else assert.equal(await edit.run(async grant => grant.billing), null);
  }
});

test('after enumeration, AMR failures propagate, rejoin and project changes deny access', pg, async t => {
  const { authority, db, current, issue, service } = await database(t);
  const { edit } = await issue();
  const { bearer } = await issue(read);
  assert.equal(await edit.visible(), true);
  const membership = authority.membership;
  authority.membership = async () => { throw new Error('private AMR failure'); };
  await assert.rejects(edit.visible(), { status: 503 });
  await assert.rejects(service.authenticate(bearer), { status: 503 });
  authority.membership = membership;
  current.effectiveWriteAccess = 'unknown';
  await assert.rejects(edit.run(denied), { code: 'AUTH_UNAVAILABLE' });
  current.effectiveWriteAccess = 'read_only';
  await assert.rejects(edit.run(denied), { status: 403 });
  current.effectiveWriteAccess = 'writable';
  await assert.rejects(edit.run(denied), unauthorized);
  await service.authenticate(bearer);
  const second = await issue();
  current.workspaceMemberId = 'rejoined';
  await assert.rejects(second.edit.run(denied), { status: 403 });
  await assert.rejects(service.authenticate(bearer), { status: 403 });
  current.workspaceMemberId = 'member';
  await assert.rejects(service.authenticate(bearer), unauthorized);
  const archived = await issue();
  const moved = await issue(read);
  await db.query("UPDATE design_projects SET project_mode='archived'");
  await assert.rejects(archived.edit.run(denied), { status: 403 });
  await db.query("UPDATE design_projects SET workspace_id='personal'");
  await assert.rejects(service.authenticate(moved.bearer), { status: 404 });
});

test('publication compares all fields and rejects read-only, rotated and expired credentials', pg, async t => {
  const { db, issue, service } = await database(t);
  const { binding, edit, bearer } = await issue();
  const publish = (input: typeof binding) => db.withTransaction(tx => service.lockForPublication(tx, input));
  for (const key of Object.keys(binding)) {
    await assert.rejects(publish({ ...binding, [key]: 'other' }), { status: /action|tool|source|credentialKind/.test(key) ? 403 : 401 });
  }
  await assert.rejects(publish({ ...binding, credentialRevision: 1 as unknown as string }), unauthorized);
  await assert.rejects(publish((await issue(read)).binding), { code: 'INSUFFICIENT_SCOPE' });
  await db.query('UPDATE design_mcp_credentials SET credential_revision = credential_revision + 1');
  await assert.rejects(service.authenticate(bearer), unauthorized);
  await assert.rejects(edit.run(denied), unauthorized);
  await assert.rejects(publish(binding), unauthorized);
  const next = await issue();
  await db.query(`UPDATE design_mcp_credentials SET created_at = NOW() - INTERVAL '1 hour', expires_at = NOW()`);
  await assert.rejects(service.authenticate(next.bearer), unauthorized);
  await assert.rejects(next.edit.run(denied), unauthorized);
  await assert.rejects(publish(next.binding), unauthorized);
});

test('confirmed member changes invalidate only the original member’s live PATs', pg, async t => {
  const { db, issue, service } = await database(t);
  const { onMemberChange } = createDesignIntegration({ ...env, DESIGN_EXTERNAL_MCP_ENABLED: 'true' }, db);
  const { bearer } = await issue();
  const event = { workspaceId: 'team', memberId: 'member', memberChange: 'updated', appUserId: 'user' } as const;
  await onMemberChange({ ...event, memberId: 'other' });
  await onMemberChange({ ...event, workspaceId: 'personal' });
  await service.authenticate(bearer);
  await onMemberChange(event);
  await assert.rejects(service.authenticate(bearer), unauthorized);
});

// Observe a real lock wait before releasing the holder. Race against completion so a missing
// FOR UPDATE or an early error fails the test instead of letting the other transaction proceed.
async function blocked(holder: Queryable, operation: Promise<unknown>) {
  const deadline = Date.now() + 2500;
  const finished = operation.then(denied);
  do {
    const result = await Promise.race([finished, holder.query(`SELECT 1 FROM pg_stat_activity
      WHERE pg_backend_pid() = ANY(pg_blocking_pids(pid))`)]);
    if (result.rows.length) return;
    await holder.query('SELECT pg_stat_clear_snapshot()');
  } while (Date.now() < deadline);
  assert.fail('Expected a waiter on the PAT lock');
}

test('publication holds the PAT through commit, then revocation rejects subsequent publications', pg, async t => {
  const { db, issue, service } = await database(t);
  const { token, binding, bearer } = await issue();
  let revocation: ReturnType<typeof service.revoke>;
  await db.withTransaction(async tx => {
    await service.lockForPublication(tx, binding);
    revocation = service.revoke(manager, token);
    await blocked(tx, revocation);
    assert.equal((await tx.query('SELECT revoked_at FROM design_mcp_credentials')).rows[0]?.revoked_at, null);
  });
  await revocation!;
  await assert.rejects(service.authenticate(bearer), unauthorized);
  await assert.rejects(db.withTransaction(tx => service.lockForPublication(tx, binding)), unauthorized);
});

test('publication checks wall time and revocation after waiting for the original row lock', pg, async t => {
  const { db, issue, service } = await database(t);
  for (const change of [
    "created_at = statement_timestamp() - INTERVAL '1 hour', expires_at = statement_timestamp()",
    'revoked_at = clock_timestamp(), credential_revision = credential_revision + 1',
  ]) {
    const { binding } = await issue();
    let publication: Promise<void>;
    await db.withTransaction(async holder => {
      await holder.query('SELECT credential_id FROM design_mcp_credentials FOR UPDATE');
      publication = db.withTransaction(tx => service.lockForPublication(tx, binding));
      await blocked(holder, publication);
      await holder.query('UPDATE design_mcp_credentials SET ' + change);
    });
    await assert.rejects(publication!, unauthorized);
  }
});

test('revocation during a slow AMR lookup wins and never exposes a subject or tool', pg, async t => {
  const { issue, service, authority } = await database(t);
  for (const mode of ['authenticate', 'resolve']) {
    const { token, bearer } = await issue();
    const membership = authority.membership;
    authority.membership = async (...args) => {
      await service.revoke(manager, token);
      return membership(...args);
    };
    if (mode === 'authenticate') await assert.rejects(service.authenticate(bearer), unauthorized);
    else assert.equal(await service.resolveCredential(token.credentialId, 'team', 'mcp'), null);
    authority.membership = membership;
  }
});

test('a scope change fences the original bearer and all continuations', pg, async t => {
  const { db, issue, service } = await database(t);
  const { token, bearer, binding } = await issue(read);
  await db.query('UPDATE design_mcp_credentials SET can_write = TRUE');
  await assert.rejects(service.authenticate(bearer), unauthorized);
  assert.equal(await service.resolveCredential(token.credentialId, 'team', 'mcp'), null);
  await assert.rejects(db.withTransaction(tx => service.lockForPublication(tx, binding)), unauthorized);
});
