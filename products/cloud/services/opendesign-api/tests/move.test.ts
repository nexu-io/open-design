import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test, type TestContext } from 'node:test';
import { Client, Pool } from 'pg';
import { finalizeArchiveImport } from '../src/archive/service.js';
import { createComment, deleteComment, listComments, updateComment } from '../src/collab/comments.js';
import { moveProject } from '../src/collab/move.js';
import { createProjectFromTemplate, getProjectDetail, updateProjectVisibility } from '../src/collab/projects.js';
import { changeProjectTrash } from '../src/collab/trash.js';
import type { DesignAuthContext } from '../src/contracts/auth.js';
import { listMigrationFiles, migrate } from '../src/db/migrate.js';
import { createPgDatabase } from '../src/db/types.js';
import { getPublicationStatus, managePublication } from '../src/share/publication.js';
import { createSqlitePgDb } from './helpers/design-db.js';
import { createMockAuthorizeDesign } from './helpers/fake-auth.js';
import { createMemoryShelf } from './helpers/memory-shelf.js';

async function fixture(t: TestContext, db = createSqlitePgDb(t)) {
  const home: DesignAuthContext = {
    workspaceId: 'home', workspaceMemberId: 'member-home', appUserId: 'creator',
    effectiveWriteAccess: 'writable', role: 'owner', workspaceType: 'personal', membershipVersion: null,
  };
  const team: DesignAuthContext = {
    ...home, workspaceId: 'team', workspaceMemberId: 'member-team', workspaceType: 'team', role: 'member',
  };
  const deps = {
    db, shelf: createMemoryShelf(), authorizeDesign: createMockAuthorizeDesign([home, team]),
    previewPublicOrigin: 'https://preview.example', appPublicOrigin: 'https://app.example',
  };
  const original = await createProjectFromTemplate(deps, {
    workspaceId: home.workspaceId, templateId: 'blank', requestId: 'create',
  });
  const { projectId, workspaceId } = original;
  const move = { projectId, workspaceId, destinationWorkspaceId: team.workspaceId, requestId: 'move' };
  return { home, team, db, deps, original, move };
}

const hidden = { code: 'PROJECT_NOT_FOUND' };

test('moves preserve history, comments and Shelf identities but revoke old references and publication', async t => {
  const { db, deps, original, move, team } = await fixture(t);
  const note = await createComment(deps, { ...original, body: 'Keep' });
  const publish = { ...original, action: 'publish' as const, requestId: 'publish' };
  const link = await managePublication(deps, publish);
  const before = (await db.query('SELECT * FROM design_projects')).rows[0]!;
  const blobs = deps.shelf.blobs.size;
  const result = await moveProject(deps, move);
  assert.deepEqual(result, { projectId: move.projectId, workspaceId: team.workspaceId, visibility: 'private', idempotentReplay: false });
  assert.deepEqual(await moveProject(deps, move), { ...result, idempotentReplay: true });
  const after = (await db.query('SELECT * FROM design_projects')).rows[0]!;
  for (const key of ['shelf_project_id', 'shelf_scope_path', 'current_version_id', 'head_revision', 'owner_app_user_id']) {
    assert.equal(after[key], before[key]);
  }
  assert.equal(deps.shelf.blobs.size, blobs);
  assert.equal(after.owner_member_id, team.workspaceMemberId);
  assert.deepEqual((await getProjectDetail(deps, result)).filesManifest, original.filesManifest);
  assert.deepEqual((await listComments(deps, result)).map(c => c.authorMemberId), [note.authorMemberId]);
  await assert.rejects(getProjectDetail(deps, original), hidden);
  await assert.rejects(createComment(deps, { ...original, body: 'Old' }), hidden);
  await assert.rejects(updateComment(deps, { ...original, commentId: note.commentId, body: 'Old' }), hidden);
  await assert.rejects(deleteComment(deps, { ...original, commentId: note.commentId }), hidden);
  const pub = (await db.query('SELECT status, public_token FROM design_publications')).rows[0]!;
  assert.equal(pub.status, 'stopped');
  assert.notEqual(pub.public_token, link?.publicToken);
  assert.equal(await getPublicationStatus(deps, result.projectId, result.workspaceId), null);
  await updateProjectVisibility(deps, { ...result, visibility: 'team' });
  const back = await moveProject(deps, { ...result, destinationWorkspaceId: original.workspaceId, requestId: 'return' });
  assert.equal(back.visibility, 'private');
  assert.equal((await getProjectDetail(deps, back)).ownerMemberId, original.ownerMemberId);
  await assert.rejects(managePublication(deps, { ...publish, action: 'resume' }), { code: 'PUBLICATION_NOT_FOUND' });
  await assert.rejects(moveProject(deps, move), { code: 'CONFLICT' });
});

test('requires the original owner, two writable opposite workspace types and fresh membership on replay', async t => {
  const { db, deps, move, home, team } = await fixture(t);
  await assert.rejects(moveProject(deps, { ...move, requestId: '' }), { code: 'INVALID_ARGUMENT' });
  await assert.rejects(moveProject(deps, { ...move, destinationWorkspaceId: home.workspaceId }), { code: 'INVALID_ARGUMENT' });
  for (const bad of [{ workspaceMemberId: 'rejoined' }, { appUserId: 'other' }]) {
    await assert.rejects(moveProject({ db, authorizeDesign: createMockAuthorizeDesign({ ...home, ...bad }) }, move), hidden);
  }
  for (const context of [home, team]) {
    context.effectiveWriteAccess = 'read_only';
    await assert.rejects(moveProject(deps, move), { status: 403 });
    context.effectiveWriteAccess = 'writable';
  }
  team.workspaceType = 'personal';
  await assert.rejects(moveProject(deps, move), { status: 403 });
  team.workspaceType = 'team';
  await db.query("UPDATE design_projects SET project_mode = 'archived'");
  await assert.rejects(moveProject(deps, move), { status: 403 });
  await db.query("UPDATE design_projects SET project_mode = 'editable'");
  assert.equal((await db.query('SELECT * FROM design_project_moves')).rows.length, 0);
  await moveProject(deps, move);
  team.workspaceMemberId = 'rejoined';
  await assert.rejects(moveProject(deps, move), { status: 403 });
});

test('receipt failure rolls back both ownership and public link revocation', async t => {
  const { db, deps, move, original } = await fixture(t);
  const publication = await managePublication(deps, { ...original, action: 'publish', requestId: 'publish' });
  await db.query(`CREATE TRIGGER reject_receipt BEFORE INSERT ON design_project_moves
    BEGIN SELECT RAISE(ABORT, 'receipt failed'); END`);
  await assert.rejects(moveProject(deps, move), /receipt failed/);
  assert.equal((await getProjectDetail(deps, original)).ownerMemberId, original.ownerMemberId);
  assert.equal((await getPublicationStatus(deps, original.projectId))?.publicToken, publication?.publicToken);
});

const database = process.env.TEST_DATABASE_URL;
async function isolatedDatabase(t: TestContext) {
  const url = new URL(database!);
  const schema = 'test_move_' + randomUUID().replaceAll('-', '');
  const client = new Client({ connectionString: url.href });
  await client.connect();
  url.searchParams.set('options', '-c search_path=' + schema + ' -c statement_timeout=10000');
  const pool = new Pool({ connectionString: url.href, max: 3 });
  t.after(async () => {
    await pool.end();
    try { await client.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); }
    finally { await client.end(); }
  });
  await client.query('CREATE SCHEMA ' + schema);
  await client.query('SET search_path TO ' + schema);
  return { client, pool };
}

test('Postgres serializes duplicate moves and blocks stale comments across the move', { skip: !database }, async t => {
  const { client, pool } = await isolatedDatabase(t);
  await migrate(client);
  const { deps, move, original, db } = await fixture(t, createPgDatabase(pool));
  const note = await createComment(deps, { ...original, body: 'Before move' });
  const results = await Promise.all([moveProject(deps, move), moveProject(deps, move)]);
  assert.deepEqual(results.map(result => result.idempotentReplay).sort(), [false, true]);
  assert.equal((await db.query('SELECT * FROM design_project_moves')).rowCount, 1);
  const moved = results[0]!;
  await assert.rejects(deleteComment(deps, { ...original, commentId: note.commentId }), hidden);
  assert.equal((await listComments(deps, moved))[0]?.body, 'Before move');
  const back = { ...moved, destinationWorkspaceId: original.workspaceId, requestId: 'back' };
  // While a comment is being authorized its project binding must not be movable.
  await createComment({
    ...deps,
    async resolveDisplayName() {
      await assert.rejects(client.query('SELECT project_id FROM design_projects FOR UPDATE NOWAIT'), { code: '55P03' });
      return 'Creator';
    },
  }, { ...moved, body: 'After move' });
  await moveProject(deps, back);
  assert.equal((await listComments(deps, original)).length, 2);
  await assert.rejects(moveProject(deps, move), { code: 'CONFLICT' });
});

test('Postgres preserves legacy ownership and rejects a duplicate archive move without consuming its receipt',
  { skip: !database }, async t => {
    const { client, pool } = await isolatedDatabase(t);
    for (const name of (await listMigrationFiles()).slice(0, 3)) {
      await client.query(await readFile(new URL('../migrations/' + name, import.meta.url), 'utf8'));
    }
    await client.query(`CREATE TABLE opendesign_schema_migrations (
      version TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    await client.query("INSERT INTO opendesign_schema_migrations (version) VALUES ('0001_init.sql'), ('0002_auth_sessions.sql'), ('0002_design_core.sql')");
    const { db, deps, original, home, team } = await fixture(t, createPgDatabase(pool));
    const archive = { ...deps, authorize: deps.authorizeDesign };
    const copy = (workspaceId: string) => finalizeArchiveImport(archive, {
      workspaceId, sourceProjectId: 'desktop', title: 'Imported', files: original.filesManifest,
    });
    const { project: source } = await copy(home.workspaceId);
    const ref = { workspaceId: home.workspaceId, projectId: source.project_id };
    const legacyPath = `workspaces/${ref.workspaceId}/projects/${ref.projectId}`;
    await db.query('UPDATE design_projects SET shelf_scope_path = $1 WHERE project_id = $2', [legacyPath, ref.projectId]);
    const before = await getProjectDetail(deps, ref);
    await migrate(client);
    await migrate(client);
    assert.deepEqual(await getProjectDetail(deps, ref), before);
    assert.equal(before.isOwner, true);
    assert.equal(before.ownerMemberId, home.workspaceMemberId);
    assert.equal(before.visibility, 'private');
    assert.equal(before.isImported, true);
    await assert.rejects(getProjectDetail(deps, { ...ref, workspaceId: team.workspaceId }), hidden);
    const rejoined = createMockAuthorizeDesign({ ...home, workspaceMemberId: 'new-membership' });
    await assert.rejects(getProjectDetail({ ...deps, authorizeDesign: rejoined }, ref), hidden);
    const { project: other } = await copy(team.workspaceId);
    const target = { workspaceId: team.workspaceId, projectId: other.project_id };
    const destBefore = await getProjectDetail(deps, target);
    const link = await managePublication(deps, { ...ref, action: 'publish', requestId: 'publish' });
    assert.ok(link?.publicToken);
    const move = { ...ref, destinationWorkspaceId: team.workspaceId, requestId: 'move-archive' };
    for (let attempt = 0; attempt < 2; attempt++) {
      await assert.rejects(moveProject(deps, move), { code: 'CONFLICT', status: 409, applied: false });
    }
    assert.deepEqual(await getProjectDetail(deps, ref), before);
    assert.deepEqual(await getProjectDetail(deps, target), destBefore);
    assert.deepEqual(await getPublicationStatus(deps, ref.projectId), link);
    assert.equal((await db.query('SELECT 1 FROM design_project_moves')).rowCount, 0);

    await changeProjectTrash(deps, { ...target, action: 'trash' });
    const moved = await moveProject(deps, move);
    assert.equal(moved.idempotentReplay, false);
    assert.deepEqual(await moveProject(deps, move), { ...moved, idempotentReplay: true });
    assert.equal((await db.query('SELECT 1 FROM design_project_moves')).rowCount, 1);
    assert.equal(await getPublicationStatus(deps, ref.projectId), null);
    await assert.rejects(getProjectDetail(deps, ref), hidden);
    const replay = await copy(team.workspaceId);
    assert.equal(replay.status, 'already_imported');
    assert.equal(replay.project.project_id, ref.projectId);
    assert.equal(replay.project.owner_member_id, team.workspaceMemberId);
    assert.equal(replay.project.owner_app_user_id, home.appUserId);
    assert.equal(replay.project.shelf_scope_path, legacyPath);
    assert.equal(replay.project.shelf_project_id, source.shelf_project_id);
    assert.equal(replay.project.current_version_id, source.current_version_id);
  });
