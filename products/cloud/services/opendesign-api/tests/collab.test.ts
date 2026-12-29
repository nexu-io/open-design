import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test, type TestContext } from 'node:test';
import {
  createCollabHandlers, createComment, createProjectFromTemplate, deleteComment, forkProject,
  getProjectDetail, listComments, listTemplates, listWorkspaceProjects, updateComment, updateProjectVisibility,
} from '../src/collab/index.js';
import { createApp } from '../src/app.js';
import { createRuntimeAuthorizer } from '../src/runtime.js';
import type { DesignAuthContext } from '../src/contracts/auth.js';
import { createSqlitePgDb } from './helpers/design-db.js';
import { createMockAuthorizeDesign } from './helpers/fake-auth.js';
import { createMemoryShelf } from './helpers/memory-shelf.js';

const workspaceId = 'amr-team';
const starter = { workspaceId, templateId: 'portfolio', requestId: 'init' };
const forbidden = { code: 'FORBIDDEN', status: 403 };
const hidden = { code: 'PROJECT_NOT_FOUND', status: 404 };

function fixture(t: TestContext) {
  const db = createSqlitePgDb(t);
  const shelf = createMemoryShelf();
  function member(id: string): DesignAuthContext {
    return {
      workspaceId, workspaceMemberId: 'member-' + id, appUserId: id, workspaceType: 'team',
      effectiveWriteAccess: 'writable', role: 'member', membershipVersion: null,
    };
  }
  const peer = member('bob');
  const personal: DesignAuthContext = {
    ...peer, workspaceId: 'personal-bob', workspaceMemberId: 'personal-member', workspaceType: 'personal',
  };
  function as(...contexts: DesignAuthContext[]) {
    return {
      db, shelf, authorizeDesign: createMockAuthorizeDesign(contexts),
      resolveDisplayName: (ctx: DesignAuthContext) => 'Name ' + ctx.appUserId,
    };
  }
  return { owner: as(member('alice')), bob: as(peer, personal), peer, personal, other: as(member('eve')), db, shelf };
}

test('catalog is independent of workspaces and supports a host-provided starter', async t => {
  const { owner, peer, bob, shelf, db } = fixture(t);
  assert.ok((await listTemplates()).length >= 2);
  const deps = { ...owner, loadTemplates: async () => [{
    templateId: 'custom', title: 'Demo', entryPath: 'demo.html',
    files: [{ path: 'demo.html', content: '你好', contentType: 'text/html' }],
  }] };
  assert.equal((await listTemplates(deps))[0]?.title, 'Demo');
  assert.equal((await db.query('SELECT * FROM design_projects')).rowCount, 0);
  assert.equal(shelf.blobs.size, 0);
  for (const access of ['read_only', 'unknown'] as const) {
    peer.effectiveWriteAccess = access;
    await assert.rejects(createProjectFromTemplate(bob, starter), forbidden);
  }
  const project = await createProjectFromTemplate(deps, { ...starter, templateId: 'custom', visibility: 'workspace' });
  assert.equal(project.entryPath, 'demo.html');
  assert.equal(project.visibility, 'team');
  assert.equal(project.filesManifest[0]?.sizeBytes, 6);
  const row = (await db.query('SELECT * FROM design_projects')).rows[0]!;
  assert.equal(row.shelf_scope_path, '');
  assert.equal(row.owner_app_user_id, 'alice');
  assert.equal(row.owner_member_id, 'member-alice');
  const version = (await db.query('SELECT * FROM design_project_versions')).rows[0]!;
  assert.equal(version.source, 'init');
  assert.equal(version.version_id, row.current_version_id);
  assert.equal(version.shelf_revision, row.head_revision);
  assert.deepEqual(version.files_manifest, (await shelf.listFiles({ projectId: row.shelf_project_id })).files);
});

test('a private fork stays private in a team workspace while shared forks remain shared', async t => {
  const { owner, bob } = fixture(t);
  const project = await createProjectFromTemplate(owner, { ...starter, visibility: 'private' });
  const copy = await forkProject(owner, { ...project, requestId: 'fork-private' });
  assert.equal(copy.visibility, 'private');
  await assert.rejects(getProjectDetail(bob, copy), hidden);
  assert.deepEqual(await listWorkspaceProjects(bob, { workspaceId }), []);

  await updateProjectVisibility(owner, { ...project, visibility: 'team' });
  const shared = await forkProject(bob, { ...project, requestId: 'fork-shared' });
  assert.equal(shared.visibility, 'team');
  assert.equal((await getProjectDetail(owner, shared)).isOwner, false);
  await assert.rejects(getProjectDetail(bob, copy), hidden);
});

test('visibility is workspace scoped, including for admins and team owners', async t => {
  const { owner, bob, peer, personal, db } = fixture(t);
  const project = await createProjectFromTemplate(owner, starter);
  assert.equal(project.visibility, 'team');
  const [shared] = await listWorkspaceProjects(bob, { workspaceId });
  assert.equal(shared?.isOwner, false);
  assert.equal(shared?.isImported, false);
  assert.equal((await getProjectDetail(bob, project)).isImported, false);
  assert.equal(shared?.projectMode, 'editable');
  assert.deepEqual((await getProjectDetail(bob, project)).capabilities, {
    canWrite: false, canComment: true, canExport: true, canFork: true, canRestoreVersion: false,
    canManageProject: false, canPublish: false, canStopShare: false,
  });
  await assert.rejects(updateProjectVisibility(bob, { ...project, visibility: 'private' }), forbidden);
  await updateProjectVisibility(owner, { ...project, visibility: 'private' });
  assert.equal((await listWorkspaceProjects(owner, { workspaceId }))[0]?.isOwner, true);
  for (const role of ['member', 'owner', 'admin'] as const) {
    peer.role = role;
    assert.deepEqual(await listWorkspaceProjects(bob, { workspaceId }), []);
    await assert.rejects(getProjectDetail(bob, project), hidden);
    await assert.rejects(createComment(bob, { ...project, body: 'hidden' }), hidden);
    await assert.rejects(forkProject(bob, { ...project, requestId: 'blocked' }), forbidden);
  }
  await assert.rejects(getProjectDetail(bob, { ...project, workspaceId: personal.workspaceId }), hidden);
  await updateProjectVisibility(owner, { ...project, visibility: 'workspace' });
  await db.query("UPDATE design_projects SET project_mode = 'archived'");
  await assert.rejects(forkProject(bob, { ...project, requestId: 'archived' }), forbidden);
  await db.query('UPDATE design_projects SET deleted_at = NOW()');
  await assert.rejects(getProjectDetail(owner, project), hidden);
  assert.deepEqual(await listWorkspaceProjects(owner, { workspaceId }), []);
});

test('runtime comment permissions match PATCH and DELETE for authors, project owners and workspace roles', async t => {
  const { owner, db, shelf } = fixture(t);
  const { projectId } = await createProjectFromTemplate(owner, starter);
  const bind = createRuntimeAuthorizer({ AUTH_MODE: 'oidc' }, db);
  let frozen = false;
  const server = createApp(undefined, {
    postgres: async () => {}, redis: async () => {}, storage: async () => {},
  }, {
    db, shelf,
    bindAuthorize(req) {
      const user = String(req.headers['x-test-user']);
      return bind(req, async () => ({
        appUserId: user, authUserId: user, email: '', name: null, image: null, workspaces: [],
        workspace: {
          workspaceId, workspaceName: 'Team', workspaceType: 'team',
          workspaceMemberId: String(req.headers['x-test-member'] ?? 'member-' + user),
          role: user === 'admin' || user === 'owner' ? user : 'member',
          effectiveWriteAccess: 'writable', lifecycleState: frozen ? 'locked' : 'active',
        },
      }));
    },
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = server.address();
  assert(address && typeof address === 'object');
  const url = `http://127.0.0.1:${address.port}/api/design/projects/${projectId}/comments`;
  async function call(user: string, method: string, id = '', member = 'member-' + user, payload?: Record<string, unknown>) {
    const response = await fetch(url + (id ? '/' + id : '') + '?workspaceId=' + workspaceId, {
      method, headers: { 'x-test-user': user, 'x-test-member': member, 'content-type': 'application/json' },
      ...((method === 'POST' || method === 'PATCH') && { body: JSON.stringify(payload ?? { body: method }) }),
    });
    return { status: response.status, data: await response.json() };
  }
  async function create() {
    const created = await call('bob', 'POST');
    assert.equal(created.status, 201);
    assert.equal(created.data.canManage, true);
    assert.equal(created.data.canEdit, true);
    return created.data.commentId as string;
  }
  async function check(user: string, id: string, allowed: boolean, member?: string, canEditBody = allowed) {
    const listed = await call(user, 'GET', '', member);
    assert.equal(listed.status, 200);
    assert.equal(listed.data[0].canManage, allowed, user);
    assert.equal(listed.data[0].canEdit, canEditBody, user + ' canEdit');
    const bodyPatch = await call(user, 'PATCH', id, member, { body: 'PATCH' });
    assert.equal(bodyPatch.status, canEditBody ? 200 : 403, user + ' PATCH body');
    if (!canEditBody) assert.equal(bodyPatch.data.error.code, 'FORBIDDEN');
    else {
      assert.equal(bodyPatch.data.canManage, true);
      assert.equal(bodyPatch.data.canEdit, true);
      assert.equal(bodyPatch.data.body, 'PATCH');
    }
    const statusPatch = await call(user, 'PATCH', id, member, { status: 'resolved' });
    assert.equal(statusPatch.status, allowed ? 200 : 403, user + ' PATCH status');
    if (!allowed) assert.equal(statusPatch.data.error.code, 'FORBIDDEN');
    else assert.equal(statusPatch.data.status, 'resolved');
    const deleted = await call(user, 'DELETE', id, member);
    assert.equal(deleted.status, allowed ? 200 : 403, user + ' DELETE');
    if (!allowed) assert.equal(deleted.data.error.code, 'FORBIDDEN');
    else assert.equal(deleted.data.commentId, id);
  }

  await check('bob', await create(), true);
  const id = await create();
  await check('eve', id, false);
  await check('eve', id, false, 'member-bob');
  await check('bob', id, false, 'replacement-membership');
  // Project owner can change status and delete a teammate's comment, but cannot edit its body (ODC-80).
  await check('alice', id, true, undefined, false);
  const restricted = await create();
  for (const role of ['owner', 'admin']) await check(role, restricted, false);
  frozen = true;
  for (const user of ['bob', 'alice', 'admin']) await check(user, restricted, false);
  frozen = false;
  await db.query("UPDATE design_projects SET project_mode = 'archived' WHERE project_id = $1", [projectId]);
  for (const user of ['bob', 'alice', 'admin']) await check(user, restricted, false);
});

test('comment identity and management depend on the authenticated author and current workspace access', async t => {
  const { owner, bob, peer, other, db } = fixture(t);
  const project = await createProjectFromTemplate(owner, starter);
  const first = await createComment(owner, { ...project, body: 'First' });
  await db.query("UPDATE design_project_comments SET created_at = '2000-01-01'");
  const reply = await createComment(bob, { ...project, body: 'Reply', anchor: { x: 4 } });
  const ref = { ...project, commentId: reply.commentId };
  assert.equal(reply.authorMemberId, peer.workspaceMemberId);
  assert.equal(reply.authorAppUserId, peer.appUserId);
  assert.equal(reply.authorDisplayName, 'Name bob');
  assert.deepEqual((await listComments(bob, project)).map(c => [c.body, c.canManage, c.canEdit]),
    [['First', false, false], ['Reply', true, true]]);
  assert.deepEqual((await listComments(owner, project)).map(c => [c.body, c.canManage, c.canEdit]),
    [['First', true, true], ['Reply', true, false]]);
  await assert.rejects(updateComment(other, { ...ref, body: 'spoof' }), forbidden);
  await assert.rejects(updateComment(owner, { ...ref, body: 'owner tamper' }), forbidden);
  await assert.rejects(updateComment(owner, { ...ref, body: 'owner tamper', status: 'resolved' }), forbidden);
  await assert.rejects(deleteComment(bob, { ...ref, commentId: first.commentId }), forbidden);
  assert.equal((await updateComment(bob, { ...ref, body: 'Edited' })).body, 'Edited');
  assert.equal((await updateComment(owner, { ...ref, status: 'resolved' })).status, 'resolved');
  peer.effectiveWriteAccess = 'read_only';
  const caps = (await getProjectDetail(bob, project)).capabilities;
  assert.equal(caps.canComment, false);
  assert.equal(caps.canFork, false);
  assert.equal(caps.canExport, true);
  assert.deepEqual((await listComments(bob, project)).map(c => c.canManage), [false, false]);
  await assert.rejects(createComment(bob, { ...project, body: 'no' }), forbidden);
  await assert.rejects(updateComment(bob, { ...ref, body: 'no' }), forbidden);
  await assert.rejects(deleteComment(bob, ref), forbidden);
  peer.effectiveWriteAccess = 'writable';
  await deleteComment(bob, ref);
  await deleteComment(owner, { ...project, commentId: first.commentId });
  assert.deepEqual(await listComments(owner, project), []);
});

// Advance both the Shelf head and the SQL pointer so revision 1 becomes collectible.
async function advance({ db, shelf }: ReturnType<typeof fixture>) {
  const row = (await db.query('SELECT * FROM design_projects')).rows[0]!;
  const projectId = row.shelf_project_id;
  await shelf.commit({
    projectId, requestId: 'edit', baseRevision: '1', puts: [{ path: 'index.html', data: 'new' }],
  });
  const { files } = await shelf.listFiles({ projectId });
  await db.query(`INSERT INTO design_project_versions
    (version_id, project_id, shelf_revision, source, created_by_app_user_id, created_by_member_id, files_manifest)
    VALUES ('second', $1, 2, 'manual', 'alice', 'member-alice', $2)`, [row.project_id, JSON.stringify(files)]);
  await db.query("UPDATE design_projects SET current_version_id = 'second', head_revision = 2");
  return projectId;
}

test('historical fork uses a single CAS create and survives source GC without inheriting related data', async t => {
  const f = fixture(t);
  const { owner, bob, peer, personal, db, shelf } = f;
  const source = await createProjectFromTemplate(owner, starter);
  await createComment(owner, { ...source, body: 'source only' });
  await db.query(`INSERT INTO design_publications
    (publication_id, project_id, workspace_id, owner_member_id, public_token, status, generation,
     title, entry_path, source_revision, snapshot_shelf_project_id)
    VALUES ('pub', $1, $2, $3, 'secret', 'active', 1, 'Published', 'index.html', 1, 'snapshot')`,
  [source.projectId, workspaceId, source.ownerMemberId]);
  const original = await advance(f);
  const create = t.mock.method(shelf, 'createProject');
  const reads = (['readFileStream', 'readFileBytes', 'uploadBlob', 'headBlob', 'listFiles', 'statFile'] as const)
    .map(method => t.mock.method(shelf, method));
  const input = {
    workspaceId, projectId: source.projectId, sourceVersionId: source.currentVersionId!,
    destinationWorkspaceId: personal.workspaceId, requestId: 'fork',
    wireFiles: [{ path: 'injected', blobSha256: 'a'.repeat(64) }],
  };
  for (const ctx of [peer, personal]) {
    for (const mode of ['read_only', 'unknown'] as const) {
      ctx.effectiveWriteAccess = mode;
      await assert.rejects(forkProject(bob, input), { status: 403 });
    }
    ctx.effectiveWriteAccess = 'writable';
  }
  assert.equal(create.mock.callCount(), 0);
  const fork = await forkProject(bob, input);
  assert.equal(create.mock.callCount(), 1);
  assert.ok(reads.every(spy => spy.mock.callCount() === 0));
  assert.deepEqual(create.mock.calls[0]!.arguments[0], {
    requestId: 'fork', title: fork.title,
    wireFiles: source.filesManifest.map(({ path, blobSha256, contentType }) => ({ path, blobSha256, contentType })),
  });
  assert.equal(fork.visibility, 'private');
  assert.equal(fork.ownerMemberId, personal.workspaceMemberId);
  assert.equal(fork.workspaceId, personal.workspaceId);
  assert.equal(fork.templateId, null);
  const key = [fork.projectId];
  const row = (await db.query('SELECT * FROM design_projects WHERE project_id = $1', key)).rows[0]!;
  assert.equal(row.owner_app_user_id, personal.appUserId);
  assert.equal(row.forked_from_project_id, source.projectId);
  assert.equal(row.forked_from_workspace_id, workspaceId);
  assert.equal(row.forked_from_revision, '1');
  const versions = await db.query('SELECT * FROM design_project_versions WHERE project_id = $1', key);
  assert.deepEqual(versions.rows.map(v => v.source), ['fork']);
  assert.deepEqual(await listComments(bob, fork), []);
  assert.equal((await db.query('SELECT * FROM design_publications WHERE project_id = $1', key)).rowCount, 0);
  shelf.purgeRevision(original, '1');
  await assert.rejects(shelf.listFiles({ projectId: original, revision: '1' }), { status: 404 });
  const bytes = await shelf.readFileBytes({ projectId: row.shelf_project_id, path: 'index.html' });
  assert.match(Buffer.from(bytes).toString(), /Selected work/);
  await assert.rejects(forkProject(bob, { ...input, sourceVersionId: fork.currentVersionId! }),
    { code: 'VERSION_NOT_FOUND' });
  for (const ctx of [personal, peer]) {
    ctx.effectiveWriteAccess = 'read_only';
    await assert.rejects(forkProject(bob, {
      ...fork, destinationWorkspaceId: workspaceId, requestId: 'denied',
    }), { status: 403 });
    ctx.effectiveWriteAccess = 'writable';
  }
  const back = await forkProject(bob, { ...fork, destinationWorkspaceId: workspaceId, requestId: 'back' });
  assert.equal(back.visibility, 'team');
  assert.equal(back.ownerMemberId, peer.workspaceMemberId);
  assert.deepEqual(back.filesManifest, source.filesManifest);
});

test('GC of the last reference maps a historical Shelf 404 to 410', async t => {
  const f = fixture(t);
  const source = await createProjectFromTemplate(f.owner, starter);
  const id = await advance(f);
  f.shelf.purgeRevision(id, '1');
  await assert.rejects(forkProject(f.bob, {
    ...source, sourceVersionId: source.currentVersionId!, requestId: 'gone',
  }), { status: 410, code: 'REVISION_GC_PURGED' });
  const current = await forkProject(f.bob, { ...source, requestId: 'head' });
  assert.deepEqual(current.filesManifest, (await f.shelf.listFiles({ projectId: id })).files);
});

test('HTTP handlers bind workspace and identity independently of JSON input', async t => {
  const { bob, personal } = fixture(t);
  const api = createCollabHandlers(bob);
  assert.equal((await api.listTemplates()).status, 200);
  assert.equal((await api.createProjectFromTemplate(workspaceId, {})).status, 400);
  const response = await api.createProjectFromTemplate(personal.workspaceId, { ...starter, visibility: 'team' });
  assert.equal(response.status, 201);
  const project = await response.json();
  assert.equal(project.visibility, 'private');
  const ref = { workspaceId: personal.workspaceId, projectId: project.projectId };
  const reply = await api.createComment(ref, { body: 'hello', authorDisplayName: 'fake' });
  assert.equal((await reply.json()).authorDisplayName, 'Name bob');
  const copy = await api.forkProject(ref, { requestId: 'copy', wireFiles: [{ path: 'fake' }] });
  assert.deepEqual((await copy.json()).filesManifest, project.filesManifest);
  const missing = await api.getProjectDetail({ ...ref, workspaceId });
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).error.code, 'PROJECT_NOT_FOUND');
});

test('failed initial version insert rolls back the project row', async t => {
  const { db, owner } = fixture(t);
  await db.query(`CREATE TRIGGER reject_version BEFORE INSERT ON design_project_versions
    BEGIN SELECT RAISE(ABORT, 'version failed'); END`);
  await assert.rejects(createProjectFromTemplate(owner, starter), /version failed/);
  assert.deepEqual(await listWorkspaceProjects(owner, { workspaceId }), []);
  assert.equal((await db.query('SELECT * FROM design_project_versions')).rowCount, 0);
});

test('lost template and fork replies recover only the original authorized project', async t => {
  const { owner, bob, db } = fixture(t);
  const project = await createProjectFromTemplate(owner, starter);
  assert.deepEqual(await createProjectFromTemplate(owner, starter), project);
  const conflict = { code: 'CONFLICT' };
  await assert.rejects(createProjectFromTemplate(bob, starter), conflict);
  await assert.rejects(createProjectFromTemplate(owner, { ...starter, title: 'changed' }), conflict);
  const input = { workspaceId, projectId: project.projectId, requestId: 'retry-fork' };
  const copy = await forkProject(bob, input);
  assert.deepEqual(await forkProject(bob, input), copy);
  await assert.rejects(forkProject(owner, input), conflict);
  await assert.rejects(forkProject(bob, { ...input, projectId: copy.projectId }), conflict);
  await db.query('UPDATE design_projects SET deleted_at = NOW() WHERE project_id = $1', [copy.projectId]);
  await assert.rejects(forkProject(bob, input), conflict);
  assert.equal((await db.query('SELECT * FROM design_projects')).rowCount, 2);
  assert.equal((await db.query('SELECT * FROM design_project_versions')).rowCount, 2);
});
