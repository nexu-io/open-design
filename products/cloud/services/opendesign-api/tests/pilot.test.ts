import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Client, Pool } from 'pg';
import { createDesignMetering } from '../src/auth/metering.js';
import { bindDesignTool, createBuiltinToolResolver } from '../src/auth/tools.js';
import { postgresSessions } from '../src/auth/session.js';
import { createPgDatabase } from '../src/db/types.js';
import { test } from 'node:test';
import type { DesignAuthContext, DesignBillingScope } from '../src/auth/design-auth-context.js';
import { DesignAccessError } from '../src/auth/design-authorize.js';
import {
  browserPilotCredential, createBrowserPilotResolver, createDesignPilot, type DesignPilotCredential, type DesignPilotOperation, type DesignPilotOptions,
} from '../src/auth/pilot.js';

const operation: DesignPilotOperation = {
  action: 'pilot.start', workspaceId: 'team', projectId: 'project', requestId: 'turn-1',
};
const expected = { appUserId: 'actor', workspaceId: 'team', workspaceMemberId: 'member', requestId: 'turn-1' };

function fixture() {
  const credential: DesignPilotCredential = {
    authUserId: 'subject', appUserId: 'actor', workspaceId: 'team',
    credentialKind: 'session', credentialId: 'server-session', credentialRevision: 'v1', allows: () => true,
  };
  const membership: DesignAuthContext = {
    workspaceId: 'team', appUserId: 'actor', workspaceMemberId: 'member', role: 'member',
    effectiveWriteAccess: 'writable', workspaceType: 'team', membershipVersion: null,
  };
  const state = {
    current: credential as DesignPilotCredential | null, membership,
    projectOwner: 'member', denied: false, afterGrant() {}, events: [] as string[],
    scopes: [] as DesignBillingScope[],
  };
  const options: DesignPilotOptions = {
    authority: {
      async membership(_, workspaceId) {
        assert.equal(workspaceId, 'team');
        return state.membership;
      },
      async preflight(_, scope) {
        if (state.denied) throw new DesignAccessError('QUOTA_EXCEEDED', 'AMR denied funding', 402);
        state.scopes.push(scope);
      },
    },
    resources: {
      async project(workspaceId, projectId) {
        assert.equal(workspaceId, 'team');
        assert.equal(projectId, 'project');
        return { ownerMemberId: state.projectOwner, visibility: 'team', mode: 'editable' };
      },
      async commentAuthor() { throw new Error('Not a comment'); },
    },
    async resolveCredential(id, workspaceId) {
      assert.equal(id, 'server-session');
      assert.equal(workspaceId, 'team');
      return state.current;
    },
    metering: {
      async issuePilotGrant(scope) {
        state.events.push('issue');
        state.afterGrant();
        return {
          id: 'od_grant', actor: 'actor', workspace: 'team', expires: '2099-01-01T00:00:00Z',
          scope, token: 'test-only',
        };
      },
      async renewPilotGrant(scope, grant) {
        state.events.push('renew');
        state.afterGrant();
        return { ...grant, scope };
      },
      async revokePilotGrant() { state.events.push('revoke'); },
      async submitMedia(scope, actor, input) {
        state.events.push('media');
        assert.deepEqual(actor, { ...state.membership, authUserId: 'subject' });
        return { taskId: 'job', scope, operation: input.operation };
      },
    },
  };
  return { pilot: createDesignPilot(options), options, credential, state };
}

const denied = (promise: Promise<unknown>, code: string) => assert.rejects(promise, { code });

test('queue, renew, restore, takeover and retry retain one operation and its original credential', async () => {
  const { pilot, credential, options, state } = fixture();
  const binding = await pilot.prepare(credential, operation);
  assert.ok(Object.isFrozen(binding));
  assert.deepEqual(binding, { ...operation, ...expected, authUserId: 'subject',
    credentialKind: 'session', credentialId: 'server-session', credentialRevision: 'v1' });
  const lease = await pilot.issue(binding);
  const worker = createDesignPilot(options);
  const renewed = await worker.renew(binding, lease);
  const restored = await worker.restore(structuredClone(binding), structuredClone(renewed));
  const adopted = await worker.takeover(binding, restored);
  assert.equal(await worker.retry(binding, adopted), adopted);
  assert.deepEqual(state.events, ['issue', 'renew', 'renew', 'renew']);
  assert.ok(state.scopes.length >= 6);
  for (const scope of state.scopes) assert.deepEqual(scope, expected);
  await worker.revoke(adopted);
  assert.equal(state.events.at(-1), 'revoke');
});

test('an expired, replaced or restricted original credential cannot resume a task', async () => {
  const { pilot, credential, state } = fixture();
  const binding = await pilot.prepare(credential, operation);
  for (const current of [null, { ...credential, appUserId: 'other' }, { ...credential, authUserId: 'other' },
    { ...credential, credentialId: 'new' }, { ...credential, credentialRevision: 'new' }]) {
    state.current = current;
    await denied(pilot.issue(binding), 'UNAUTHORIZED');
  }
  state.current = { ...credential, workspaceId: 'personal' };
  await denied(pilot.issue(binding), 'WORKSPACE_FORBIDDEN');
  state.current = { ...credential, allows: () => false };
  await denied(pilot.issue(binding), 'INSUFFICIENT_SCOPE');
  assert.deepEqual(state.events, []);
});

test('a lease cannot be used for another member, operation, session, project or space', async () => {
  const { pilot, credential, state } = fixture();
  const binding = await pilot.prepare(credential, operation);
  const lease = await pilot.issue(binding);
  for (const replacement of [{ requestId: 'other' }, { projectId: null }, { workspaceId: 'personal' },
    { workspaceMemberId: 'new' }, { authUserId: 'other' }, { appUserId: 'other' }, { credentialId: 'other' },
    { credentialRevision: 'other' }]) {
    await denied(pilot.takeover({ ...binding, ...replacement }, lease), 'WORKSPACE_FORBIDDEN');
  }
  await denied(pilot.retry(binding, { ...lease, grant: { ...lease.grant, workspace: 'personal' } }), 'WORKSPACE_FORBIDDEN');
  await denied(pilot.retry(binding, { ...lease, grant: { ...lease.grant, expires: '2000-01-01' } }), 'UNAUTHORIZED');
  state.projectOwner = 'other';
  await denied(pilot.renew(binding, lease), 'FORBIDDEN');
  assert.deepEqual(state.events, ['issue']);
});

test('a membership change racing issue or renewal revokes the late grant', async () => {
  for (const phase of ['issue', 'renew']) {
    const { pilot, credential, state } = fixture();
    const binding = await pilot.prepare(credential, operation);
    const lease = phase === 'renew' ? await pilot.issue(binding) : null;
    state.afterGrant = () => { state.membership = { ...state.membership, workspaceMemberId: 'replacement' }; };
    await denied(lease ? pilot.renew(binding, lease) : pilot.issue(binding), 'WORKSPACE_FORBIDDEN');
    assert.deepEqual(state.events.slice(-2), [phase, 'revoke']);
  }
});

test('media uses a separate ID and rechecks the same owner, funding and write permission on retry', async () => {
  const { pilot, credential, state } = fixture();
  const input = { operation: 'image', payload: { prompt: 'sunset' } } as const;
  const binding = await pilot.prepare(credential, { ...operation, action: 'media.generate', requestId: 'image-1' }, input);
  await denied(pilot.issue(binding), 'INVALID_ARGUMENT');
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await pilot.media(binding, input);
    assert.deepEqual(result.scope, { ...expected, requestId: 'image-1' });
  }
  state.denied = true;
  await denied(pilot.media(binding, input), 'QUOTA_EXCEEDED');
  state.denied = false;
  state.membership = { ...state.membership, effectiveWriteAccess: 'read_only' };
  await denied(pilot.media(binding, input), 'FORBIDDEN');
  state.membership = { ...state.membership, effectiveWriteAccess: 'unknown' };
  await denied(pilot.media(binding, input), 'AUTH_UNAVAILABLE');
  assert.deepEqual(state.events, ['media', 'media']);
});

test('a persisted media binding cannot be reused across AMR endpoints or request bodies', async () => {
  const { pilot, credential, state } = fixture();
  const request = { ...operation, action: 'media.generate', requestId: 'media-1' } as const;
  const input = { operation: 'image', payload: { prompt: 'sunset' } } as const;
  const binding = await pilot.prepare(credential, request, input);
  const persisted = JSON.parse(JSON.stringify(binding));
  assert.ok(!JSON.stringify(binding).includes('sunset'));
  await denied(pilot.media(persisted, { ...input, operation: 'video' }), 'CONFLICT');
  await denied(pilot.media(persisted, { ...input, payload: { prompt: 'other' } }), 'CONFLICT');
  await denied(pilot.prepare(credential, request), 'INVALID_ARGUMENT');
  await denied(pilot.media({ ...persisted, mediaFingerprint: undefined }, input), 'CONFLICT');
  assert.deepEqual(state.events, []);
  await pilot.media(persisted, input);
  assert.deepEqual(state.events, ['media']);
});

test('a check never selects a default or accepts an implicit unbound operation', async () => {
  const { pilot, credential, state } = fixture();
  for (const patch of [{ workspaceId: '' }, { projectId: '' }, { requestId: '' }]) {
    await denied(pilot.prepare(credential, { ...operation, ...patch }), 'INVALID_ARGUMENT');
  }
  const binding = await pilot.prepare(credential, { ...operation, projectId: null });
  assert.deepEqual(await pilot.check(binding), expected);
  state.membership = { ...state.membership, workspaceId: 'personal' };
  await denied(pilot.check(binding), 'WORKSPACE_FORBIDDEN');
  assert.deepEqual(state.events, []);
});

test('revocation stops the registered worker and revokes the grant even when the user rejoins', async () => {
  const { pilot, credential, state } = fixture();
  const binding = await pilot.prepare(credential, operation);
  const lease = await pilot.issue(binding);
  const task = pilot.revocation.track(binding, async () => {
    state.events.push('stop');
    await pilot.revoke(lease);
  });
  await task.check();
  state.membership = { ...state.membership, workspaceMemberId: 'new' };
  const result = await pilot.revocation.handle({ workspaceId: 'team', memberId: 'member', memberChange: 'removed' });
  assert.equal(result.cancelled, 1);
  await denied(task.check(), 'WORKSPACE_FORBIDDEN');
  task.close();
  assert.deepEqual(state.events, ['issue', 'stop', 'revoke']);
});

test('external MCP cannot resume through a matching browser session ID or gain browser scopes', async () => {
  const { pilot, credential, options, state } = fixture();
  const mcp = { ...credential, credentialKind: 'mcp' as const };
  const binding = await pilot.prepare(mcp, operation);
  await denied(pilot.issue(binding), 'UNAUTHORIZED');
  const resolver = createBrowserPilotResolver({ async query() { throw new Error('No browser lookup for MCP'); } });
  await denied(createDesignPilot({ ...options, resolveCredential: resolver }).issue(binding), 'UNAUTHORIZED');
  state.current = { ...mcp, allows: () => false };
  await denied(pilot.issue(binding), 'INSUFFICIENT_SCOPE');
  assert.deepEqual(state.events, []);
});

const database = process.env.TEST_DATABASE_URL;
test('Postgres restores the original Pilot and built-in tool session despite space selection and rejects replacement, logout and expiry',
  { skip: !database }, async () => {
    const schema = 'pilot_' + randomUUID().replaceAll('-', '');
    const url = new URL(database!);
    const admin = new Client({ connectionString: url.href });
    await admin.connect();
    try {
      await admin.query('CREATE SCHEMA ' + schema);
      await admin.query('SET search_path TO ' + schema);
      await admin.query(await readFile(new URL('../migrations/20261201000002_auth_sessions.sql', import.meta.url), 'utf8'));
      url.searchParams.set('options', '-c search_path=' + schema);
      const sessions = postgresSessions({ DATABASE_URL: url.href });
      const pool = new Pool({ connectionString: url.href });
      try {
        const identity = { authUserId: 'subject', appUserId: 'actor', email: 'a@example.test',
          name: null, image: null, workspace: null, workspaces: [] };
        const { options } = fixture();
        const worker = createDesignPilot({ ...options, resolveCredential: createBrowserPilotResolver(createPgDatabase(pool)) });
        for (const reason of ['logout', 'expiry', 'rotation']) {
          const cookie = await sessions.create(identity);
          const session = await sessions.read(cookie);
          assert.ok(session);
          const binding = await worker.prepare(browserPilotCredential(session, 'team'), operation);
          assert.ok(!JSON.stringify(binding).includes(cookie));
          let editAllowed = true;
          const resolveCredential = createBuiltinToolResolver(createPgDatabase(pool), (tool, request) =>
            tool === 'edit' && (request.action === 'project.read' || (editAllowed && request.action === 'project.write')));
          assert.equal(await resolveCredential(session.id, 'team', 'mcp'), null);
          const edit = bindDesignTool({ ...options, resolveCredential }, {
            source: 'builtin', tool: 'edit', action: 'project.write', projectId: 'project',
            credentialKind: 'session', credentialId: session.id, credentialRevision: session.credentialRevision,
            authUserId: session.authUserId, appUserId: session.appUserId, workspaceId: 'team', workspaceMemberId: 'member',
          });
          await sessions.select(session.id, 'personal');
          assert.deepEqual(await worker.check(structuredClone(binding)), expected);
          assert.equal(await edit.visible(), true);
          assert.equal(await edit.mount('rw', async grant => grant.context.workspaceId), 'team');
          editAllowed = false;
          await denied(edit.run(async () => assert.fail('Tool permission removed')), 'INSUFFICIENT_SCOPE');
          editAllowed = true;
          if (reason === 'logout') await sessions.revoke(session.id);
          if (reason === 'expiry') await admin.query('UPDATE design_auth_sessions SET expires_at = NOW() WHERE id = $1', [session.id]);
          if (reason === 'rotation') await admin.query('UPDATE design_auth_sessions SET credential_revision = $1 WHERE id = $2',
            [randomUUID(), session.id]);
          await denied(worker.issue(binding), 'UNAUTHORIZED');
          assert.equal(await edit.visible(), false);
          await denied(edit.run(async () => assert.fail('Old session')), 'UNAUTHORIZED');
        }
      } finally {
        await pool.end();
        await sessions.close();
      }
    } finally {
      await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
      await admin.end();
    }
  });

test('media transport retry rechecks authority before replaying the same bytes and request ID', async () => {
  for (const outcome of ['allowed', 'revoked', 'role-change']) {
    const { credential, state, options } = fixture();
    const requests: Request[] = [];
    const metering = createDesignMetering({
      origin: 'https://amr.invalid', internalToken: 'fixture', serviceToken: 'x'.repeat(32),
      async fetcher(input, init) {
        const req = new Request(input, init);
        requests.push(req);
        assert.equal(req.headers.get('x-vela-workspace-id'), 'team');
        assert.equal(req.headers.get('x-workspace-member-id'), 'member');
        assert.equal(req.headers.get('Idempotency-Key'), 'image-2');
        if (requests.length === 1) {
          if (outcome === 'revoked') state.current = null;
          if (outcome === 'role-change') state.membership = { ...state.membership, role: 'admin' };
          return new Response(null, { status: 503 });
        }
        return Response.json({ task_id: 'job', status: 'queued' }, { status: 202 });
      },
    });
    const worker = createDesignPilot({ ...options, metering });
    const input = { operation: 'image', payload: { prompt: 'sunset' } } as const;
    const binding = await worker.prepare(credential, { ...operation, action: 'media.generate', requestId: 'image-2' }, input);
    const result = worker.media(binding, input);
    if (outcome === 'allowed') {
      assert.equal((await result).taskId, 'job');
      assert.equal(requests.length, 2);
      assert.equal(await requests[0]!.text(), await requests[1]!.text());
    } else {
      await assert.rejects(result);
      assert.equal(requests.length, 1);
    }
  }
});

test('legacy grants cannot be restored, retransmitted or revoked by Design', async () => {
  const { pilot, credential, state } = fixture();
  const binding = await pilot.prepare(credential, operation);
  const lease = await pilot.issue(binding);
  const foreign = { ...lease, grant: { ...lease.grant, id: 'foreign' } };
  await denied(pilot.restore(binding, foreign), 'WORKSPACE_FORBIDDEN');
  await denied(pilot.retry(binding, foreign), 'WORKSPACE_FORBIDDEN');
  await denied(pilot.revoke(foreign), 'WORKSPACE_FORBIDDEN');
  assert.deepEqual(state.events, ['issue']);
});

test('unified opengame sessions resume Pilot and built-in tools via live liveness check and persisted binding, and fail closed on logout/invalidation', async () => {
  const { options } = fixture();
  const rawSessionId = 'og-sess-123';
  const session = {
    id: `opengame:${rawSessionId}`,
    authUserId: 'subject',
    appUserId: 'actor',
    email: 'a@example.test',
    name: null,
    avatarUrl: null,
    activeWorkspaceId: 'team',
    credentialRevision: `${rawSessionId}:actor`,
  };
  let live = true;
  let rows: Array<{ id: string; authUserId: string; appUserId: string; credentialRevision: string }> = [{
    id: session.id,
    authUserId: session.authUserId,
    appUserId: session.appUserId,
    credentialRevision: session.credentialRevision,
  }];
  const queriedTables: string[] = [];
  const fakeDb = {
    async query<R>(sql: string) {
      queriedTables.push(sql);
      assert.ok(!sql.includes('design_auth_sessions'), 'opengame session must never fall through to standalone design_auth_sessions');
      return { rows: rows as unknown as R[], rowCount: rows.length };
    },
  };
  const checkOpenGameSession = async (sid: string) => {
    assert.equal(sid, session.id);
    return live;
  };

  // Without checkOpenGameSession, opengame: sessions must fail closed without touching design_auth_sessions.
  const noCheckerPilot = createBrowserPilotResolver(fakeDb);
  assert.equal(await noCheckerPilot(session.id, 'team', 'session'), null);
  assert.equal(queriedTables.length, 0);

  const worker = createDesignPilot({
    ...options,
    resolveCredential: createBrowserPilotResolver(fakeDb, undefined, checkOpenGameSession),
  });
  const binding = await worker.prepare(browserPilotCredential(session, 'team'), operation);
  assert.deepEqual(await worker.check(structuredClone(binding)), expected);

  const resolveTool = createBuiltinToolResolver(
    fakeDb,
    (tool, request) => tool === 'design_pilot_write' && (request.action === 'project.read' || request.action === 'project.write'),
    undefined,
    checkOpenGameSession,
  );
  assert.equal(await resolveTool(session.id, 'team', 'mcp'), null);
  const edit = bindDesignTool({ ...options, resolveCredential: resolveTool }, {
    source: 'builtin', tool: 'design_pilot_write', action: 'project.write', projectId: 'project',
    credentialKind: 'session', credentialId: session.id, credentialRevision: session.credentialRevision,
    authUserId: session.authUserId, appUserId: session.appUserId, workspaceId: 'team', workspaceMemberId: 'member',
  });
  assert.equal(await edit.visible(), true);
  assert.equal(await edit.mount('rw', async grant => grant.context.workspaceId), 'team');

  // Revoked / logged out opengame session fails closed with UNAUTHORIZED.
  live = false;
  await denied(worker.check(structuredClone(binding)), 'UNAUTHORIZED');
  assert.equal(await edit.visible(), false);
  await denied(edit.run(async () => assert.fail('Revoked opengame session')), 'UNAUTHORIZED');

  // Invalidated / missing persisted run row fails closed.
  live = true;
  rows = [];
  await denied(worker.check(structuredClone(binding)), 'UNAUTHORIZED');

  // Mismatched canonical credentialRevision fails closed.
  rows = [{
    id: session.id,
    authUserId: session.authUserId,
    appUserId: session.appUserId,
    credentialRevision: 'wrong-rev',
  }];
  await denied(worker.check(structuredClone(binding)), 'UNAUTHORIZED');
});
