import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DesignAccessError } from '../src/auth/design-authorize.js';
import type { DesignAuthContext } from '../src/auth/design-auth-context.js';
import { createDesignPilot } from '../src/auth/pilot.js';
import { createDesignRevocation } from '../src/auth/revocation.js';
import { transferRemovedMemberProjects } from '../src/collab/transfer.js';
import { getPublicationStatus, managePublication } from '../src/share/publication.js';
import { createSqlitePgDb } from './helpers/design-db.js';
import { createMockAuthorizeDesign } from './helpers/fake-auth.js';
import { createMemoryShelf } from './helpers/memory-shelf.js';

const binding = { appUserId: 'person', workspaceId: 'team', workspaceMemberId: 'old', requestId: 'job' };
const removal = {
  workspaceId: 'team', memberId: 'old', memberChange: 'removed' as const,
  appUserId: 'person', ownerAppUserId: 'owner-user', ownerMemberId: 'owner',
};
const forbidden = { code: 'WORKSPACE_FORBIDDEN' };

test('Pilot rechecks the required permission, handles missed removal and rejects a replacement membership', async () => {
  const actor = { ...binding, credentialKind: 'session' as const, credentialId: 'session', credentialRevision: 'v1', authUserId: 'sub', allows: () => true };
  let current: DesignAuthContext = {
    ...binding, role: 'admin', workspaceType: 'team', effectiveWriteAccess: 'writable', membershipVersion: null,
  };
  const unused = async (): Promise<never> => { throw new Error('Unexpected upstream mutation'); };
  const pilot = createDesignPilot({
    resolveCredential: async () => actor,
    authority: { membership: async () => current, preflight: async () => {} },
    resources: { project: async () => ({ ownerMemberId: 'old', visibility: 'private', mode: 'editable' }), commentAuthor: unused },
    metering: { issuePilotGrant: unused, renewPilotGrant: unused, revokePilotGrant: unused, submitMedia: unused },
  });
  const work = await pilot.prepare(actor, { ...binding, action: 'pilot.start', projectId: 'p' });
  let cancels = 0;
  const guard = pilot.revocation.track(work, () => { cancels++; });
  current = { ...current, role: 'member' };
  assert.equal((await pilot.revocation.handle({ ...removal, memberChange: 'updated' })).allowed, 1);
  await guard.check();
  current = { ...current, effectiveWriteAccess: 'unknown' };
  assert.equal((await pilot.revocation.reconcile()).unavailable, 1);
  await assert.rejects(guard.check(), { code: 'AUTH_UNAVAILABLE' });
  assert.equal(cancels, 0);
  current = { ...current, effectiveWriteAccess: 'writable', workspaceMemberId: 'rejoined' };
  assert.equal((await pilot.revocation.reconcile()).cancelled, 1);
  await assert.rejects(guard.check(), forbidden);
  assert.equal((await pilot.revocation.handle(removal)).checked, 0);
  assert.equal(cancels, 1);
});

test('duplicate events cancel once, block a stale write check and leave other members and spaces alone', async () => {
  let resume!: () => void;
  const stale = new Promise<void>(resolve => { resume = resolve; });
  let calls = 0;
  const registry = createDesignRevocation({ check: async () => {
    if (++calls === 1) return stale;
    throw new DesignAccessError('WORKSPACE_FORBIDDEN', 'Removed');
  } });
  let cancelled = 0;
  const guard = registry.track(binding, () => { cancelled++; });
  const other = registry.track({ ...binding, workspaceId: 'personal' }, () => assert.fail());
  const peer = registry.track({ ...binding, workspaceMemberId: 'peer' }, () => assert.fail());
  const pending = guard.check();
  await Promise.all([registry.handle(removal), registry.handle(removal)]);
  resume();
  await assert.rejects(pending, forbidden);
  assert.equal(calls, 3);
  assert.equal(cancelled, 1);
  other.close();
  peer.close();
  assert.equal((await registry.reconcile()).checked, 0);
});

test('a failed cancellation stays fenced and retries without relying on a new event', async () => {
  let attempts = 0;
  const registry = createDesignRevocation({ check: async () => { throw new DesignAccessError('FORBIDDEN', 'Frozen'); } });
  const guard = registry.track(binding, async () => { if (++attempts === 1) throw new Error('network'); });
  assert.equal((await registry.handle({ workspaceId: 'team' })).cancelFailed, 1);
  await assert.rejects(guard.check(), { code: 'FORBIDDEN' });
  assert.equal((await registry.reconcile()).cancelled, 1);
  assert.equal(attempts, 2);
});

test('only confirmed removals transfer ownership, with existing shares and original authors preserved', async t => {
  const db = createSqlitePgDb(t);
  for (const [id, workspace, member, user, visibility, archive] of [
    ['private', 'team', 'old', 'person', 'private', 'key'],
    ['shared', 'team', 'old', 'person', 'team', 'unique'],
    ['another', 'other', 'old', 'person', 'private', null],
    ['existing', 'team', 'owner', 'owner-user', 'private', 'key'],
    ['mismatched', 'team', 'old', 'different', 'team', null],
  ]) {
    await db.query(`INSERT INTO design_projects (project_id,workspace_id,owner_member_id,owner_app_user_id,
      visibility,title,shelf_project_id,shelf_scope_path,head_revision,source_archive_key)
      VALUES ($1,$2,$3,$4,$5,'Title',$1,'',1,$6)`, [id, workspace, member, user, visibility, archive]);
  }
  await db.query(`INSERT INTO design_project_versions (version_id,project_id,shelf_revision,source,
    created_by_member_id,created_by_app_user_id,files_manifest) VALUES ('v1','private',1,'init','old','person','[]')`);
  await db.query(`INSERT INTO design_publications (publication_id,project_id,workspace_id,owner_member_id,
    public_token,status,generation,title,entry_path,source_revision,snapshot_shelf_project_id,files_manifest)
    VALUES ('pub','private','team','old','public','active',1,'Title','index.html',1,'snapshot','[]')`);
  await assert.rejects(transferRemovedMemberProjects(db, { ...removal, memberChange: 'updated' }), forbidden);
  await assert.rejects(transferRemovedMemberProjects(db, { ...removal, ownerAppUserId: '' }), forbidden);
  await assert.rejects(transferRemovedMemberProjects(db, { ...removal, ownerMemberId: 'old' }), forbidden);
  await db.query(`CREATE TRIGGER fail_transfer BEFORE UPDATE OF owner_member_id ON design_publications
    BEGIN SELECT RAISE(ABORT, 'transfer failed'); END`);
  await assert.rejects(transferRemovedMemberProjects(db, removal), /transfer failed/);
  assert.equal((await db.query("SELECT * FROM design_projects WHERE project_id = 'private'")).rows[0]?.owner_member_id, 'old');
  await db.query('DROP TRIGGER fail_transfer');
  assert.deepEqual(await transferRemovedMemberProjects(db, removal), { transferred: 2 });
  assert.deepEqual(await transferRemovedMemberProjects(db, removal), { transferred: 0 });
  const rows = (await db.query('SELECT * FROM design_projects ORDER BY project_id')).rows;
  assert.deepEqual(rows.map(r => [r.project_id, r.owner_member_id, r.visibility, r.source_archive_key]), [
    ['another', 'old', 'private', null], ['existing', 'owner', 'private', 'key'],
    ['mismatched', 'old', 'team', null], ['private', 'owner', 'private', 'key:transferred:private:'],
    ['shared', 'owner', 'team', 'unique'],
  ]);
  assert.equal(rows[3]?.owner_app_user_id, 'owner-user');
  assert.equal((await db.query('SELECT * FROM design_project_versions')).rows[0]?.created_by_member_id, 'old');
  const as = (id: string) => ({
    db, shelf: createMemoryShelf(), previewPublicOrigin: 'https://preview.example.test',
    authorizeDesign: createMockAuthorizeDesign({
      workspaceId: 'team', workspaceType: 'team', workspaceMemberId: id, membershipVersion: null,
      role: id === 'owner' ? 'owner' : 'member', appUserId: id === 'owner' ? 'owner-user' : 'person',
      effectiveWriteAccess: 'writable',
    }),
  });
  assert.equal((await getPublicationStatus(as('owner'), 'private'))?.publicToken, 'public');
  const stop = { action: 'stop' as const, projectId: 'private', requestId: 'stop' };
  await assert.rejects(managePublication(as('rejoined'), stop), { code: 'FORBIDDEN' });
  assert.equal((await managePublication(as('owner'), stop))?.status, 'stopped');
  const published = (await db.query('SELECT * FROM design_publications')).rows[0];
  assert.equal(published?.owner_member_id, 'owner');
  assert.equal(published?.snapshot_shelf_project_id, 'snapshot');
});
