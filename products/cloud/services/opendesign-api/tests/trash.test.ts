import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createComment, listComments } from '../src/collab/comments.js';
import { createProjectFromTemplate, getProjectDetail, listWorkspaceProjects } from '../src/collab/projects.js';
import { changeProjectTrash, listTrashedProjects } from '../src/collab/trash.js';
import type { AuthorizeDesign, DesignAuthContext } from '../src/contracts/auth.js';
import { getPublicationStatus, managePublication } from '../src/share/publication.js';
import { createSqlitePgDb } from './helpers/design-db.js';
import { createMockAuthorizeDesign } from './helpers/fake-auth.js';
import { createMemoryShelf } from './helpers/memory-shelf.js';

async function fixture(t: TestContext) {
  const actor: DesignAuthContext = {
    workspaceId: 'team', workspaceMemberId: 'author', appUserId: 'user', role: 'member',
    workspaceType: 'team', effectiveWriteAccess: 'writable', membershipVersion: null,
  };
  const deps = {
    db: createSqlitePgDb(t), shelf: createMemoryShelf(), authorizeDesign: createMockAuthorizeDesign(actor),
    previewPublicOrigin: 'https://preview.example', appPublicOrigin: 'https://app.example',
  };
  const project = await createProjectFromTemplate(deps, {
    workspaceId: actor.workspaceId, templateId: 'blank', requestId: 'create',
  });
  const ref = { workspaceId: actor.workspaceId, projectId: project.projectId };
  const trash = () => changeProjectTrash(deps, { ...ref, action: 'trash' });
  return { actor, deps, ref, trash, project };
}

test('trash hides the project and revokes its link, restore preserves history without reviving the link', async t => {
  const { deps, ref, trash, project } = await fixture(t);
  await createComment(deps, { ...ref, body: 'Keep' });
  await managePublication(deps, { ...ref, action: 'publish', requestId: 'publish' });
  const removed = await trash();
  assert.ok(removed.deletedAt);
  assert.deepEqual(await trash(), removed);
  assert.deepEqual(await listWorkspaceProjects(deps, ref), []);
  await assert.rejects(getProjectDetail(deps, ref), { code: 'PROJECT_NOT_FOUND' });
  assert.deepEqual(await listTrashedProjects(deps, ref), [
    { ...ref, title: project.title, deletedAt: removed.deletedAt, canManageProject: true },
  ]);
  const [link] = (await deps.db.query('SELECT status, public_token FROM design_publications')).rows;
  assert.equal(link?.status, 'stopped');
  assert.match(link?.public_token, /^revoked:/);
  await changeProjectTrash(deps, { ...removed, action: 'restore' });
  assert.deepEqual(await listTrashedProjects(deps, ref), []);
  assert.equal((await getProjectDetail(deps, ref)).currentVersionId, project.currentVersionId);
  assert.equal((await listComments(deps, ref))[0]?.body, 'Keep');
  assert.equal(await getPublicationStatus(deps, ref.projectId), null);
  await assert.rejects(managePublication(deps, { ...ref, action: 'resume', requestId: 'resume' }),
    { code: 'PUBLICATION_NOT_FOUND' });
  await assert.rejects(changeProjectTrash(deps, { ...removed, action: 'delete' }), { code: 'CONFLICT' });
});

test('exact trash generation is required to delete and Shelf blobs are never removed', async t => {
  const { deps, ref, trash } = await fixture(t);
  await createComment(deps, { ...ref, body: 'Comment' });
  const blobs = deps.shelf.blobs.size;
  assert.ok(blobs > 0);
  await trash();
  // SQLite's default clock is second-granular. Simulate two distinct PostgreSQL microsecond values.
  const stamp = async (value: string) => {
    await deps.db.query('UPDATE design_projects SET deleted_at = $1', [value]);
    return (await listTrashedProjects(deps, ref))[0]!.deletedAt;
  };
  const old = await stamp('2026-01-01 00:00:00.123001+00');
  await changeProjectTrash(deps, { ...ref, action: 'restore', deletedAt: old });
  await trash();
  const current = await stamp('2026-01-01 00:00:00.123002+00');
  for (const action of ['restore', 'delete'] as const) {
    await assert.rejects(changeProjectTrash(deps, { ...ref, action }), { code: 'INVALID_ARGUMENT' });
    await assert.rejects(changeProjectTrash(deps, { ...ref, action, deletedAt: old }), { code: 'CONFLICT' });
  }
  await changeProjectTrash(deps, { ...ref, action: 'delete', deletedAt: current });
  for (const table of ['design_projects', 'design_project_versions', 'design_project_comments']) {
    assert.equal((await deps.db.query('SELECT * FROM ' + table)).rows.length, 0);
  }
  assert.equal(deps.shelf.blobs.size, blobs);
});

test('neither team managers, alternate accounts nor new memberships can manage another owner’s trash', async t => {
  const { actor, deps, ref, trash } = await fixture(t);
  const removed = await trash();
  for (const change of [{ appUserId: 'another' }, { workspaceMemberId: 'rejoined' }, { workspaceId: 'elsewhere' }]) {
    const principal = { ...actor, ...change, role: 'owner' as const };
    const other = { ...deps, authorizeDesign: createMockAuthorizeDesign(principal) };
    const target = { ...removed, workspaceId: principal.workspaceId };
    assert.deepEqual(await listTrashedProjects(other, target), []);
    for (const action of ['trash', 'restore', 'delete'] as const) {
      await assert.rejects(changeProjectTrash(other, { ...target, action }), { code: 'PROJECT_NOT_FOUND' });
    }
  }
  actor.effectiveWriteAccess = 'read_only';
  assert.equal((await listTrashedProjects(deps, ref))[0]?.canManageProject, false);
  await assert.rejects(changeProjectTrash(deps, { ...removed, action: 'delete' }), { code: 'FORBIDDEN' });
});

test('membership changes under lock and publication revocation failures leave the project untouched', async t => {
  const { actor, deps, ref, trash } = await fixture(t);
  for (const change of [{ appUserId: 'switched' }, { workspaceMemberId: 'new' }, { effectiveWriteAccess: 'unknown' as const }]) {
    const authorizeDesign: AuthorizeDesign = request =>
      createMockAuthorizeDesign(request.db ? { ...actor, ...change } : actor)(request);
    await assert.rejects(changeProjectTrash({ ...deps, authorizeDesign }, { ...ref, action: 'trash' }), { code: 'FORBIDDEN' });
  }
  await managePublication(deps, { ...ref, action: 'publish', requestId: 'publish' });
  await deps.db.query(`CREATE TRIGGER fail_trash BEFORE UPDATE ON design_projects
    BEGIN SELECT RAISE(ABORT, 'trash failed'); END`);
  await assert.rejects(trash(), /trash failed/);
  assert.equal((await getPublicationStatus(deps, ref.projectId))?.status, 'active');
  assert.equal((await listWorkspaceProjects(deps, ref)).length, 1);
});
