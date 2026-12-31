import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import test, { type TestContext } from 'node:test';
import { createApp } from '../src/app.js';
import type { DesignAuthContext } from '../src/contracts/auth.js';
import type { QueryResultRow, TransactionalDb } from '../src/db/types.js';
import { createSqlitePgDb } from './helpers/design-db.js';
import { createMockAuthorizeDesign } from './helpers/fake-auth.js';
import { createMemoryShelf } from './helpers/memory-shelf.js';

const SERVICE_TOKEN = 'test-superagent-token-opend-7989';

const ACTOR = {
  workspaceId: 'ws_personal_7989',
  userId: 'user_7989',
  appUserId: 'user_7989',
  workspaceMemberId: 'member_7989',
  workspaceType: 'personal' as const,
  effectiveWriteAccess: 'writable' as const,
  displayName: 'QA Verifier',
};

const AUTH_CONTEXT: DesignAuthContext = {
  appUserId: ACTOR.appUserId,
  workspaceId: ACTOR.workspaceId,
  workspaceMemberId: ACTOR.workspaceMemberId,
  workspaceType: 'personal',
  role: 'owner',
  effectiveWriteAccess: 'writable',
  membershipVersion: null,
};

async function createSuperAgentSqliteDb(t: TestContext): Promise<TransactionalDb> {
  const base = createSqlitePgDb(t);
  await base.query("ALTER TABLE design_projects ADD COLUMN scenario TEXT NOT NULL DEFAULT 'prototype'");
  await base.query('ALTER TABLE design_projects ADD COLUMN design_system_id TEXT');
  await base.query("ALTER TABLE design_projects ADD COLUMN origin_source TEXT NOT NULL DEFAULT 'blank'");
  await base.query('ALTER TABLE design_projects ADD COLUMN exports_shelf_project_id TEXT');
  await base.query('ALTER TABLE design_project_versions ADD COLUMN prompt TEXT');
  const rewrite = (sql: string) => sql.replace(/\bGREATEST\s*\(/gi, 'MAX(');
  const wrapQueryable = (q: Pick<TransactionalDb, 'query'>): Pick<TransactionalDb, 'query'> => ({
    query<R extends QueryResultRow>(text: string, values?: readonly unknown[]) {
      return q.query<R>(rewrite(text), values);
    },
  });
  return {
    query<R extends QueryResultRow>(text: string, values?: readonly unknown[]) {
      return base.query<R>(rewrite(text), values);
    },
    withTransaction(fn) {
      return base.withTransaction(tx => fn(wrapQueryable(tx)));
    },
  };
}

async function startFixture(t: TestContext) {
  const db = await createSuperAgentSqliteDb(t);
  const shelf = createMemoryShelf();
  const authorize = createMockAuthorizeDesign(AUTH_CONTEXT);
  const server = createApp(
    'https://preview.example',
    { postgres: async () => {}, redis: async () => {}, storage: async () => {} },
    {
      db,
      shelf,
      superAgentServiceToken: SERVICE_TOKEN,
      bindAuthorize: () => authorize,
      appPublicOrigin: 'https://app.example',
    },
  );
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;

  async function req(
    method: string,
    path: string,
    opts: { headers?: Record<string, string>; body?: unknown } = {},
  ): Promise<{ status: number; text: string; json: Record<string, unknown> }> {
    const payload = opts.body !== undefined ? JSON.stringify(opts.body) : undefined;
    return new Promise((resolve, reject) => {
      const out = httpRequest(
        {
          host: '127.0.0.1',
          port,
          path,
          method,
          headers: {
            host: 'app.example',
            ...(payload !== undefined
              ? { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(payload)) }
              : {}),
            ...opts.headers,
          },
        },
        res => {
          const chunks: Buffer[] = [];
          res.on('data', chunk => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8');
            let parsed: Record<string, unknown> = {};
            try {
              parsed = text ? JSON.parse(text) as Record<string, unknown> : {};
            } catch {
              // Non-JSON file stream response.
            }
            resolve({ status: res.statusCode ?? 0, text, json: parsed });
          });
        },
      );
      out.on('error', reject);
      if (payload !== undefined) out.write(payload);
      out.end();
    });
  }

  const callInternal = (action: string, body: unknown) =>
    req('POST', `/api/internal/design/${action}`, {
      headers: { 'x-internal-service-token': SERVICE_TOKEN },
      body,
    });

  return { db, shelf, req, callInternal, server };
}

test('OPEND-7989: Contract 2 snapshot/read/versions sync direct Pilot Shelf edits into preview, reload, and history', async t => {
  const { db, shelf, req, callInternal } = await startFixture(t);
  const projectId = randomUUID();

  // Step 1: SuperAgent creates the blank Design project (Shelf rev 1).
  const created = await callInternal('projects/create', {
    actor: ACTOR,
    project: {
      id: projectId,
      title: 'Minimal Fixture Project',
      scenario: 'prototype',
      entry: 'index.html',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    },
    files: [{ path: 'index.html', contentBase64: Buffer.from('<h1>Starter</h1>').toString('base64') }],
  });
  assert.equal(created.status, 200);
  assert.equal(created.json.revision, '1');
  const shelfProjectId = (created.json.project as { shelfProjectId: string }).shelfProjectId;
  assert.ok(shelfProjectId);

  // Step 2: Pilot writes 6 fixture files directly into Shelf (advancing Shelf rev 1 -> 2).
  const sixFiles = [
    { path: 'index.html', data: '<!doctype html><html><body><h1>Original Fixture Heading</h1></body></html>', contentType: 'text/html; charset=utf-8' },
    { path: 'styles.css', data: 'h1 { color: #111; }', contentType: 'text/css; charset=utf-8' },
    { path: 'script.js', data: 'console.log("fixture");', contentType: 'text/javascript; charset=utf-8' },
    { path: 'fixture.md', data: '# Fixture Notes', contentType: 'text/markdown; charset=utf-8' },
    { path: 'README.md', data: '# Minimal Fixture', contentType: 'text/markdown; charset=utf-8' },
    { path: 'tokens.json', data: '{"accent":"#63fe13"}', contentType: 'application/json; charset=utf-8' },
  ];
  const pilotRev2 = await shelf.commit({
    projectId: shelfProjectId,
    requestId: 'pilot-create-6-files',
    baseRevision: '1',
    puts: sixFiles,
  });
  assert.equal(pilotRev2.revision, '2');

  // Contract 2 projects/files/snapshot MUST read live Shelf HEAD (rev 2, 6 files), never stale PG head_revision (rev 1).
  const snap2 = await callInternal('projects/files/snapshot', { actor: ACTOR, projectId });
  assert.equal(snap2.status, 200);
  assert.equal(snap2.json.revision, '2');
  const snap2Files = snap2.json.files as Array<{ path: string; sha256: string; size: number }>;
  assert.equal(snap2Files.length, 6);

  // Contract 2 projects/files/read without explicit revision reads live Shelf HEAD (rev 2); explicit revision=1 reads v1.
  const readHead2 = await callInternal('projects/files/read', { actor: ACTOR, projectId, filePath: 'index.html' });
  assert.equal(readHead2.status, 200);
  assert.ok(Buffer.from(String(readHead2.json.contentBase64), 'base64').toString('utf8').includes('Original Fixture Heading'));

  const readHist1 = await callInternal('projects/files/read', { actor: ACTOR, projectId, filePath: 'index.html', revision: '1' });
  assert.equal(readHist1.status, 200);
  assert.equal(Buffer.from(String(readHist1.json.contentBase64), 'base64').toString('utf8'), '<h1>Starter</h1>');

  // SuperAgent records v2 via Contract 2 projects/versions/add.
  const pilotTurnKey = 'a'.repeat(64);
  const v2Id = randomUUID();
  const addV2 = await callInternal('projects/versions/add', {
    actor: ACTOR,
    projectId,
    pilotTurnKey,
    version: {
      id: v2Id,
      number: 2,
      label: 'v2',
      source: 'agent',
      createdAt: Date.now(),
      summary: 'Agent edit',
      prompt: null,
      restoredFrom: null,
      revision: '2',
      files: snap2Files.map(f => ({ path: f.path, sha256: '"sha256:' + f.sha256 + '"', size: f.size })),
    },
  });
  assert.equal(addV2.status, 200);
  const { rows: [stored] } = await db.query<{ files_manifest: Array<{ blobSha256: string }> }>(
    'SELECT files_manifest FROM design_project_versions WHERE version_id=$1', [v2Id]);
  assert.deepEqual(stored!.files_manifest.map(file => file.blobSha256), snap2Files.map(file => file.sha256));

  // Step 3: Pilot submits an h1-only edit directly to Shelf (rev 2 -> 3).
  const pilotRev3 = await shelf.commit({
    projectId: shelfProjectId,
    requestId: 'pilot-edit-h1-only',
    baseRevision: '2',
    puts: [
      {
        path: 'index.html',
        data: '<!doctype html><html><body><h1>Updated H1 Heading</h1></body></html>',
        contentType: 'text/html; charset=utf-8',
      },
    ],
  });
  assert.equal(pilotRev3.revision, '3');

  const snap3 = await callInternal('projects/files/snapshot', { actor: ACTOR, projectId });
  assert.equal(snap3.status, 200);
  assert.equal(snap3.json.revision, '3');
  const snap3Files = snap3.json.files as Array<{ path: string; sha256: string; size: number }>;
  assert.equal(snap3Files.length, 6);

  const v3Id = randomUUID();
  const addV3 = await callInternal('projects/versions/add', {
    actor: ACTOR,
    projectId,
    pilotTurnKey,
    version: {
      id: v3Id,
      number: 3,
      label: 'v3',
      source: 'agent',
      createdAt: Date.now(),
      summary: 'Agent edit',
      prompt: null,
      restoredFrom: null,
      revision: '3',
      files: snap3Files.map(f => ({ path: f.path, sha256: f.sha256, size: f.size })),
    },
  });
  assert.equal(addV3.status, 200);

  // Browser preview / reload / reopen endpoints MUST all observe rev 3 and the updated h1.
  const detail = await req('GET', `/api/design/projects/${projectId}?workspaceId=${ACTOR.workspaceId}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.json.headRevision, '3');
  assert.equal(detail.json.currentVersionId, v3Id);
  assert.equal((detail.json.filesManifest as unknown[]).length, 6);

  const state = await req('GET', `/api/design/projects/${projectId}/state?workspaceId=${ACTOR.workspaceId}`);
  assert.equal(state.status, 200);
  assert.equal(state.json.headRevision, '3');
  assert.equal(state.json.currentVersionId, v3Id);
  assert.equal(state.json.versionCount, 3);

  const previewHtml = await req('GET', `/api/design/projects/${projectId}/file?workspaceId=${ACTOR.workspaceId}&filePath=index.html`);
  assert.equal(previewHtml.status, 200);
  assert.ok(previewHtml.text.includes('Updated H1 Heading'));

  // Version history lists v3, v2, v1 and historical v2 remains readable.
  const versions = await req('GET', `/api/design/projects/${projectId}/versions?workspaceId=${ACTOR.workspaceId}`);
  assert.equal(versions.status, 200);
  const versionRows = (versions.json as unknown as Array<{ version_id: string; shelf_revision: string; request_id: string | null }>);
  assert.deepEqual(versionRows.map(v => v.shelf_revision), ['3', '2', '1']);
  assert.deepEqual(versionRows.slice(0, 2).map(v => v.request_id), [
    `pilot-turn:${pilotTurnKey}:${v3Id}`, `pilot-turn:${pilotTurnKey}:${v2Id}`,
  ]);

  const v2Html = await req(
    'GET',
    `/api/design/projects/${projectId}/file?workspaceId=${ACTOR.workspaceId}&filePath=index.html&versionId=${v2Id}`,
  );
  assert.equal(v2Html.status, 200);
  assert.ok(v2Html.text.includes('Original Fixture Heading'));

  // Step 4: Subsequent manual source edit via browser POST /snapshot succeeds without 409 conflict and advances to rev 4.
  const manualSave = await req('POST', `/api/design/projects/${projectId}/snapshot`, {
    body: {
      workspaceId: ACTOR.workspaceId,
      requestId: `manual-${randomUUID()}`,
      expectedRevision: '3',
      source: 'manual',
      label: 'index.html',
      puts: [
        {
          path: 'index.html',
          content: '<!doctype html><html><body><h1>Manual Source Edit H1</h1></body></html>',
          contentType: 'text/html; charset=utf-8',
        },
      ],
    },
  });
  assert.equal(manualSave.status, 200);
  assert.equal(manualSave.json.revision, '4');

  const reloadedHtml = await req('GET', `/api/design/projects/${projectId}/file?workspaceId=${ACTOR.workspaceId}&filePath=index.html`);
  assert.equal(reloadedHtml.status, 200);
  assert.ok(reloadedHtml.text.includes('Manual Source Edit H1'));

  // Step 5: Direct Shelf commit to rev 5 + Contract 2 commit with basis='5' succeeds (no false 409),
  // stale basis='3' is still rejected with 409, and share-source reads live HEAD.
  const directRev5 = await shelf.commit({
    projectId: shelfProjectId,
    requestId: 'pilot-midturn-rev5',
    baseRevision: '4',
    puts: [{ path: 'README.md', data: '# Updated README', contentType: 'text/markdown; charset=utf-8' }],
  });
  assert.equal(directRev5.revision, '5');

  const staleCommit = await callInternal('projects/commit', {
    actor: ACTOR,
    projectId,
    basis: '3',
    puts: [{ path: 'README.md', contentBase64: Buffer.from('# Stale').toString('base64') }],
    deletes: [],
    requestKey: 'stale-basis-commit',
  });
  assert.equal(staleCommit.status, 409);

  const midTurnCommit = await callInternal('projects/commit', {
    actor: ACTOR,
    projectId,
    basis: '5',
    puts: [{ path: 'DESIGN.md', contentBase64: Buffer.from('# System').toString('base64') }],
    deletes: [],
    requestKey: 'apply-system-after-pilot',
  });
  assert.equal(midTurnCommit.status, 200);
  assert.equal(midTurnCommit.json.revision, '6');
  const commitRequestKeys = ['apply-system-after-pilot', 'missing'];
  const lookup = await callInternal('projects/get', { actor: ACTOR, projectId, commitRequestKeys });
  assert.deepEqual(lookup.json.commitReceipts, {
    'apply-system-after-pilot': { versionId: midTurnCommit.json.versionId, inputHash: null, importPath: null }, missing: null,
  });

  // Out-of-order addVersion for an older revision must never regress current_version_id.
  const afterRev6 = await req('GET', `/api/design/projects/${projectId}?workspaceId=${ACTOR.workspaceId}`);
  const v6Id = afterRev6.json.currentVersionId;
  const historicalVersion = {
    actor: ACTOR,
    projectId,
    version: {
      id: randomUUID(),
      number: 5,
      label: 'v5',
      source: 'agent',
      createdAt: Date.now(),
      summary: 'Backfill v5',
      prompt: null,
      restoredFrom: null,
      revision: '5',
      files: [],
    },
  };
  const lateSave = await callInternal('projects/versions/add', { ...historicalVersion, requireCurrent: true });
  assert.equal(lateSave.status, 409);
  const oldAdd = await callInternal('projects/versions/add', historicalVersion);
  assert.equal(oldAdd.status, 200);
  const staleReview = await callInternal('projects/comments/review', {
    actor: ACTOR, projectId, versionId: oldAdd.json.versionId, comments: [{ id: 'stale-note', body: 'Note' }],
  });
  assert.equal(staleReview.status, 403);
  const afterBackfill = await req('GET', `/api/design/projects/${projectId}?workspaceId=${ACTOR.workspaceId}`);
  assert.equal(afterBackfill.json.headRevision, '6');
  assert.equal(afterBackfill.json.currentVersionId, v6Id);

  // Share source reflects live Shelf HEAD even after another direct Shelf commit (rev 7).
  const directRev7 = await shelf.commit({
    projectId: shelfProjectId,
    requestId: 'pilot-rev7-before-share',
    baseRevision: '6',
    puts: [{ path: 'index.html', data: '<h1>Rev 7 Live</h1>', contentType: 'text/html; charset=utf-8' }],
  });
  assert.equal(directRev7.revision, '7');

  const shareSrc = await callInternal('projects/share-source', { actor: ACTOR, projectId });
  assert.equal(shareSrc.status, 200);
  assert.equal((shareSrc.json.project as { revision: string }).revision, '7');

  // Step 6 (OPEND-7996 + read-only SSOT): Team workspace members can read/mount `visibility='team'`
  // projects read-only (`writable: false`) via Contract 2, while writes/commits/versions/delete stay
  // strictly owner-only and `visibility='private'` remains invisible to non-owners.
  await db.query("UPDATE design_projects SET visibility = 'team' WHERE project_id = $1", [projectId]);
  const TEAMMATE = {
    workspaceId: ACTOR.workspaceId,
    userId: 'user_teammate_2',
    appUserId: 'usr_teammate_2',
    workspaceMemberId: 'mem_teammate_2',
    workspaceType: 'team' as const,
    effectiveWriteAccess: 'writable' as const,
    displayName: 'Teammate Two',
  };

  const teammateGet = await callInternal('projects/get', { actor: TEAMMATE, projectId, commitRequestKeys });
  assert.equal(teammateGet.json.commitReceipts, undefined);
  assert.equal(teammateGet.status, 200);
  assert.equal((teammateGet.json.project as { id: string; shelfProjectId: string; writable?: boolean } | null)?.id, projectId);
  assert.equal((teammateGet.json.project as { shelfProjectId: string } | null)?.shelfProjectId, shelfProjectId);
  assert.equal((teammateGet.json.project as { writable?: boolean } | null)?.writable, false);

  const teammateSnap = await callInternal('projects/files/snapshot', { actor: TEAMMATE, projectId });
  assert.equal(teammateSnap.status, 200);
  assert.equal(teammateSnap.json.revision, '7');

  // Non-owner team members MUST NOT overwrite or mutate another member's team project via Contract 2.
  const teammateCommit = await callInternal('projects/commit', {
    actor: TEAMMATE,
    projectId,
    basis: '7',
    puts: [{ path: 'index.html', contentBase64: Buffer.from('<h1>Hacked by teammate</h1>').toString('base64') }],
    deletes: [],
    requestKey: 'teammate-illegal-commit',
  });
  assert.equal(teammateCommit.status, 403);

  const teammateAddVersion = await callInternal('projects/versions/add', {
    actor: TEAMMATE,
    projectId,
    version: {
      id: randomUUID(),
      number: 8,
      label: 'v8',
      source: 'agent',
      createdAt: Date.now(),
      summary: 'Illegal version write',
      prompt: null,
      restoredFrom: null,
      revision: '7',
      files: [],
    },
  });
  assert.equal(teammateAddVersion.status, 403);

  // Non-owner team members MUST NOT load share-source to publish another member's team project (OPEND-8291).
  const teammateShareSource = await callInternal('projects/share-source', { actor: TEAMMATE, projectId });
  assert.equal(teammateShareSource.status, 200);
  assert.equal(teammateShareSource.json.found, true);
  assert.equal(teammateShareSource.json.forbidden, true);
  assert.equal(teammateShareSource.json.project, undefined);

  // Cross-workspace callers must see found:false (no 403/404 project existence oracle).
  const OUTSIDER = {
    workspaceId: 'ws_other_tenant',
    userId: 'user_outsider',
    appUserId: 'usr_outsider',
    workspaceMemberId: 'mem_outsider',
    workspaceType: 'team' as const,
    effectiveWriteAccess: 'writable' as const,
    displayName: 'Outsider',
  };
  const outsiderShareSource = await callInternal('projects/share-source', { actor: OUTSIDER, projectId });
  assert.equal(outsiderShareSource.status, 200);
  assert.equal(outsiderShareSource.json.found, false);
  assert.equal(outsiderShareSource.json.forbidden, undefined);

  // Hard delete stays strictly owner-only even for team projects.
  const teammateDelete = await callInternal('projects/delete', { actor: TEAMMATE, projectId });
  assert.equal(teammateDelete.status, 403);

  // Switching visibility back to private immediately blocks teammate access (including share-source without oracle).
  await db.query("UPDATE design_projects SET visibility = 'private' WHERE project_id = $1", [projectId]);
  const privateGet = await callInternal('projects/get', { actor: TEAMMATE, projectId });
  assert.equal(privateGet.status, 200);
  assert.equal(privateGet.json.project, null);

  const privateShareSource = await callInternal('projects/share-source', { actor: TEAMMATE, projectId });
  assert.equal(privateShareSource.status, 200);
  assert.equal(privateShareSource.json.found, false);
  assert.equal(privateShareSource.json.forbidden, undefined);
});

test('MCP media imports store playable content types in the Studio manifest', async t => {
  const { callInternal, req } = await startFixture(t);
  const projectId = randomUUID();
  const files = [{ path: 'index.html', contentBase64: 'YQ==' }];
  const created = await callInternal('projects/create', { actor: ACTOR, project: { id: projectId }, files });
  assert.equal(created.status, 200);
  const expected = {
    'assets/clip.MP4': 'video/mp4', 'assets/clip.webm': 'video/webm',
    'assets/song.mp3': 'audio/mpeg', 'assets/song.wav': 'audio/wav', 'assets/song.ogg': 'audio/ogg',
  };
  let basis = '1';
  for (const importPath of Object.keys(expected)) {
    const saved = await callInternal('projects/commit', {
      actor: ACTOR, projectId, basis, requestKey: 'od-mcp:' + basis, inputHash: basis.repeat(64),
      importPath, puts: [{ path: importPath, contentBase64: 'Yg==' }],
    });
    assert.equal(saved.status, 200);
    basis = String(saved.json.revision);
  }
  const detail = await req('GET', `/api/design/projects/${projectId}?workspaceId=${ACTOR.workspaceId}`);
  assert.equal(detail.status, 200);
  const manifest = detail.json.filesManifest as Array<{ path: string; contentType: string }>;
  assert.deepEqual(Object.fromEntries(manifest.filter(file => file.path.startsWith('assets/'))
    .map(file => [file.path, file.contentType])), expected);
});

test('a 16 MiB Design import fits the internal commit body after Base64 encoding', async t => {
  const { callInternal } = await startFixture(t);
  const projectId = randomUUID();
  const created = await callInternal('projects/create', {
    actor: ACTOR, project: { id: projectId, entry: 'index.html' },
    files: [{ path: 'index.html', contentBase64: Buffer.from('Page').toString('base64') }],
  });
  assert.equal(created.status, 200);
  const saved = await callInternal('projects/commit', {
    actor: ACTOR, projectId, requestKey: 'boundary', basis: '1',
    puts: [{ path: 'assets/hero.png', contentBase64: Buffer.alloc(16 * 1024 * 1024).toString('base64') }],
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.json.revision, '2');
});

test('the locked version owns the input digest and import path, including on a racing replay', async t => {
  const { callInternal } = await startFixture(t);
  const projectId = randomUUID();
  const actor = ACTOR;
  const requestKey = 'od-mcp:race';
  const files = [{ path: 'index.html', contentBase64: 'YQ==' }];
  assert.equal((await callInternal('projects/create', { actor, project: { id: projectId }, files })).status, 200);
  const importPath = 'assets/hero.png';
  const inputHash = 'a'.repeat(64);
  const payload = { actor, projectId, requestKey, basis: '1', inputHash, importPath, puts: [{ path: importPath, contentBase64: 'Yg==' }] };
  const first = await callInternal('projects/commit', payload);
  assert.equal(first.status, 200);
  const receipt = { versionId: first.json.versionId, inputHash, importPath };
  assert.deepEqual({ versionId: first.json.versionId, inputHash: first.json.inputHash, importPath: first.json.importPath }, receipt);
  const replay = await callInternal('projects/commit', { ...payload, inputHash: 'b'.repeat(64), puts: [{ path: importPath, contentBase64: 'Yw==' }] });
  assert.deepEqual(replay.json, first.json);
  const legacy = await callInternal('projects/commit', { actor, projectId, requestKey, basis: '1', puts: files });
  assert.equal(legacy.status, 409);
  const lookup = await callInternal('projects/get', { actor, projectId, commitRequestKeys: [requestKey] });
  assert.deepEqual(lookup.json.commitReceipts, { [requestKey]: receipt });
});

test('a failed version insert cannot rebind a Shelf write to different input', async t => {
  const { callInternal, db } = await startFixture(t);
  const projectId = randomUUID();
  const actor = ACTOR;
  const files = [{ path: 'index.html', contentBase64: 'YQ==' }];
  assert.equal((await callInternal('projects/create', { actor, project: { id: projectId }, files })).status, 200);
  const input = { actor, projectId, requestKey: 'od-mcp:rollback', basis: '1', inputHash: 'a'.repeat(64), puts: files };
  await db.query("CREATE TRIGGER fail_insert BEFORE INSERT ON design_commit_inputs BEGIN SELECT RAISE(ABORT, 'rollback'); END");
  assert.ok((await callInternal('projects/commit', input)).status >= 500);
  await db.query('DROP TRIGGER fail_insert');
  const other = await callInternal('projects/commit', {
    ...input, inputHash: 'b'.repeat(64), puts: [{ path: 'index.html', contentBase64: 'Yg==' }],
  });
  assert.equal(other.status, 409);
  const retry = await callInternal('projects/commit', input);
  assert.equal(retry.status, 200);
  assert.equal(retry.json.revision, '2');
  assert.equal(retry.json.inputHash, input.inputHash);
});

async function pilotAheadOfSql(t: TestContext) {
  const fixture = await startFixture(t);
  const projectId = randomUUID();
  const files = [{ path: 'index.html', contentBase64: 'YQ==' }];
  const created = await fixture.callInternal('projects/create', { actor: ACTOR, project: { id: projectId }, files });
  const shelfId = (created.json.project as { shelfProjectId: string }).shelfProjectId;
  await fixture.shelf.commit({
    projectId: shelfId, requestId: 'pilot', baseRevision: '1', puts: [{ path: 'pilot.txt', data: 'Pilot' }],
  });
  const snapshot = await fixture.callInternal('projects/files/snapshot', { actor: ACTOR, projectId });
  assert.equal(snapshot.json.revision, '2');
  const input = { actor: ACTOR, projectId, basis: snapshot.json.revision, requestKey: 'od-mcp:edit',
    puts: [{ path: 'a.txt', contentBase64: 'QQ==' }] };
  return { ...fixture, input, shelfId };
}

test('legacy MCP writes and replays against the live Pilot revision before versions/add', async t => {
  const { callInternal, input, shelf, shelfId } = await pilotAheadOfSql(t);
  const saved = await callInternal('projects/commit', input);
  assert.equal(saved.status, 200);
  assert.equal(saved.json.revision, '3');
  assert.deepEqual((await callInternal('projects/commit', input)).json, saved.json);
  const changed = { ...input, puts: [{ path: 'a.txt', contentBase64: 'Qg==' }] };
  assert.equal((await callInternal('projects/commit', changed)).status, 409);
  const detail = await callInternal('projects/get', { actor: ACTOR, projectId: input.projectId });
  assert.deepEqual((detail.json.versions as Array<{ revision: string }>).map(v => v.revision), ['1', '3']);
  const live = await shelf.listFiles({ projectId: shelfId });
  assert.equal(live.revision, '3');
  assert.deepEqual(live.files.map(file => file.path), ['a.txt', 'index.html', 'pilot.txt']);
});

test('legacy MCP aborts before committing if the pinned Pilot manifest is unavailable', async t => {
  const { callInternal, input, shelf, shelfId } = await pilotAheadOfSql(t);
  const list = shelf.listFiles.bind(shelf);
  shelf.listFiles = async request => {
    if (request.revision === '2') throw new Error('Missing baseline');
    return list(request);
  };
  const commits = t.mock.method(shelf, 'commit');
  assert.equal((await callInternal('projects/commit', input)).status, 503);
  assert.equal(commits.mock.callCount(), 0);
  assert.equal((await list({ projectId: shelfId })).revision, '2');
});

test('legacy MCP reports a retryable pre-write lock timeout without dispatching to Shelf', async t => {
  const { callInternal, db, input, shelf } = await pilotAheadOfSql(t);
  const transaction = db.withTransaction.bind(db);
  db.withTransaction = fn => transaction(tx => {
    const query = tx.query.bind(tx);
    tx.query = async (sql, args) => {
      if (sql.includes('FOR UPDATE')) throw Object.assign(new Error('busy'), { code: '55P03' });
      return query(sql, args);
    };
    return fn(tx);
  });
  const commits = t.mock.method(shelf, 'commit');
  const result = await callInternal('projects/commit', input);
  assert.equal(result.status, 503);
  assert.deepEqual(result.json.error, {
    code: 'SERVICE_UNAVAILABLE', message: 'Design project is busy. Retry the same request.', applied: false, retryable: true,
  });
  assert.equal(commits.mock.callCount(), 0);
});

test('a disconnected receipt reader does not retry the busy project query', async t => {
  const { callInternal, db, server } = await startFixture(t);
  let attempts = 0;
  server.once('request', (_req, res) => {
    db.query = async () => {
      attempts++;
      setImmediate(() => res.destroy());
      throw Object.assign(new Error('busy'), { code: '55P03' });
    };
  });
  await assert.rejects(callInternal('projects/get', {
    actor: ACTOR, projectId: randomUUID(), commitRequestKeys: ['od-mcp:edit'],
  }), { code: 'ECONNRESET' });
  await new Promise(resolve => setTimeout(resolve, 75));
  assert.equal(attempts, 1);
});

test('legacy MCP shares one pre-write deadline across lock wait and the pinned Pilot read', async t => {
  const { callInternal, db, input, shelf, shelfId } = await pilotAheadOfSql(t);
  let elapsed = 0;
  t.mock.method(performance, 'now', () => elapsed);
  const transaction = db.withTransaction.bind(db);
  db.withTransaction = fn => transaction(tx => {
    elapsed += 8_000;
    return fn(tx);
  });
  const list = shelf.listFiles.bind(shelf);
  shelf.listFiles = async request => {
    if (request.revision === '2') elapsed += 8_000;
    return list(request);
  };
  const commits = t.mock.method(shelf, 'commit');
  const result = await callInternal('projects/commit', input);
  assert.equal(commits.mock.callCount(), 0);
  assert.equal(result.status, 503);
  assert.equal((await list({ projectId: shelfId })).revision, '2');
});

test('legacy MCP never dispatches a commit after disconnect during the pinned read', async t => {
  const { callInternal, input, shelf, server, db } = await pilotAheadOfSql(t);
  let done!: () => void;
  const ended = new Promise<void>(resolve => { done = resolve; });
  const transaction = db.withTransaction.bind(db);
  db.withTransaction = fn => transaction(fn).finally(done);
  const list = shelf.listFiles.bind(shelf);
  server.once('request', (_req, res) => {
    shelf.listFiles = async request => {
      if (request.revision === '2') res.destroy();
      return list(request);
    };
  });
  const commits = t.mock.method(shelf, 'commit');
  await assert.rejects(callInternal('projects/commit', input), { code: 'ECONNRESET' });
  await ended;
  assert.equal(commits.mock.callCount(), 0);
});

test('legacy MCP rechecks the deadline after blob preparation before the Shelf POST', async t => {
  const { callInternal, input, shelf, shelfId } = await pilotAheadOfSql(t);
  let elapsed = 0;
  t.mock.method(performance, 'now', () => elapsed);
  const upload = shelf.uploadBlob.bind(shelf);
  shelf.uploadBlob = async blob => {
    await upload(blob);
    elapsed += 20_700;
  };
  const puts = [{ path: 'a.txt', contentBase64: Buffer.alloc(1024 ** 2 + 1, 'A').toString('base64') }];
  const result = await callInternal('projects/commit', { ...input, puts });
  assert.equal((await shelf.listFiles({ projectId: shelfId })).revision, '2');
  assert.equal(result.status, 503);
});

test('an MCP import with an input digest can finish a 16 second blob upload', async t => {
  const { callInternal, input, shelf, shelfId } = await pilotAheadOfSql(t);
  let elapsed = 0;
  t.mock.method(performance, 'now', () => elapsed);
  const upload = shelf.uploadBlob.bind(shelf);
  shelf.uploadBlob = async blob => {
    await upload(blob);
    elapsed += 16_000;
  };
  const importPath = 'banner.png';
  const puts = [{ path: importPath, contentBase64: Buffer.alloc(2 * 1024 ** 2 + 8).toString('base64') }];
  const result = await callInternal('projects/commit', { ...input, puts, importPath, inputHash: 'a'.repeat(64) });
  assert.equal(elapsed, 16_000);
  assert.equal(result.status, 200);
  assert.equal(result.json.revision, '3');
  assert.equal((await shelf.listFiles({ projectId: shelfId })).revision, '3');
});

test('ordinary project reads, commits and replays work before the MCP receipt migration', async t => {
  const { callInternal, db, input } = await pilotAheadOfSql(t);
  await db.query('DROP TABLE design_commit_inputs');
  const project = { actor: ACTOR, projectId: input.projectId };
  assert.equal((await callInternal('projects/get', project)).status, 200);
  const ordinary = { ...input, requestKey: 'apply-system-after-pilot' };
  const saved = await callInternal('projects/commit', ordinary);
  assert.equal(saved.status, 200);
  assert.deepEqual((await callInternal('projects/commit', ordinary)).json, saved.json);
  assert.ok((await callInternal('projects/get', { ...project, commitRequestKeys: [input.requestKey] })).status >= 500);
});

test('a missing result manifest retries the pinned read and never commits twice', async t => {
  const { callInternal, input, shelf } = await pilotAheadOfSql(t);
  const list = shelf.listFiles.bind(shelf);
  let misses = 0;
  shelf.listFiles = async request => {
    if (request.revision === '3' && !misses++) throw new Error('Result not visible yet');
    return list(request);
  };
  const commits = t.mock.method(shelf, 'commit');
  assert.equal((await callInternal('projects/commit', input)).json.revision, '3');
  assert.equal(commits.mock.callCount(), 1);
});

test('persistent result lookup failure leaves the commit uncertain until replay', async t => {
  const { callInternal, input, shelf } = await pilotAheadOfSql(t);
  const list = shelf.listFiles.bind(shelf);
  shelf.listFiles = async request => {
    if (request.revision === '3') return list({ ...request, revision: '999' });
    return list(request);
  };
  const failed = await callInternal('projects/commit', input);
  assert.equal(failed.status, 503);
  assert.equal((failed.json.error as { applied: string }).applied, 'unknown');
  shelf.listFiles = list;
  assert.equal((await callInternal('projects/commit', input)).json.revision, '3');
});
