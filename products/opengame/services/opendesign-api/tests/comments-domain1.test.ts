import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { createRequire } from 'node:module';
import { test, type TestContext } from 'node:test';
import { createApp } from '../src/app.js';
import {
  batchUpdateCommentsStatus,
  buildDesignCommentBatchHandoff,
  createComment,
  createProjectFromTemplate,
  decodeCommentPreviewDataUrl,
  getCommentPreview,
  isCommentStale,
  listComments,
  MAX_COMMENT_PREVIEW_PNG_BYTES,
  updateComment,
} from '../src/collab/index.js';
import type { DesignAuthContext } from '../src/contracts/auth.js';
import type { QueryResultRow, TransactionalDb } from '../src/db/types.js';
import { createRuntimeAuthorizer } from '../src/runtime.js';
import { createMockAuthorizeDesign } from './helpers/fake-auth.js';
import { createMemoryShelf } from './helpers/memory-shelf.js';

// Minimal valid 1x1 transparent PNG.
const VALID_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const VALID_PNG_BUFFER = Buffer.from(VALID_PNG_BASE64, 'base64');
const VALID_PNG_DATA_URL = `data:image/png;base64,${VALID_PNG_BASE64}`;

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as {
  DatabaseSync: new (path: string) => {
    close(): void;
    exec(sql: string): void;
    prepare(sql: string): { all(values: Record<string, unknown>): QueryResultRow[] };
  };
};

function createCommentsSqliteDb(t: TestContext): TransactionalDb {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  sqlite.exec('PRAGMA foreign_keys = ON;');
  const schema = readFileSync(new URL('../migrations/20261201000003_design_core.sql', import.meta.url), 'utf8')
    .replace(
      "status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved'))",
      "status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'pending_review', 'resolved'))",
    )
    .replaceAll('::jsonb', '')
    .replaceAll('NOW()', 'CURRENT_TIMESTAMP');
  sqlite.exec(schema);
  sqlite.exec('ALTER TABLE design_project_comments ADD COLUMN preview_png BLOB;');
  sqlite.exec(
    'CREATE INDEX IF NOT EXISTS design_comments_project_status ON design_project_comments (project_id, status, created_at ASC);',
  );

  const db: TransactionalDb = {
    async query<R extends QueryResultRow>(sql: string, values: readonly unknown[] = []) {
      const params = Object.fromEntries(values.map((v, i) => ['$' + (i + 1), v ?? null]));
      const rows = sqlite
        .prepare(sql.replace(/\s+FOR\s+(UPDATE|SHARE)\b/gi, '').replaceAll('NOW()', 'CURRENT_TIMESTAMP'))
        .all(params);
      for (const row of rows) {
        for (const key of ['files_manifest', 'anchor']) {
          if (key in row && typeof row[key] === 'string') row[key] = JSON.parse(row[key]);
        }
        for (const key of ['head_revision', 'shelf_revision', 'forked_from_revision']) {
          if (row[key] != null) row[key] = String(row[key]);
        }
      }
      return { rows: rows as R[], rowCount: rows.length };
    },
    async withTransaction(fn) {
      sqlite.exec('BEGIN');
      try {
        const result = await fn(db);
        sqlite.exec('COMMIT');
        return result;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
  return db;
}

const workspaceId = 'ws-design';
const starter = { workspaceId, templateId: 'portfolio', requestId: 'init-domain1' };

function createFixture(t: TestContext) {
  const db = createCommentsSqliteDb(t);
  const shelf = createMemoryShelf();
  const makeMember = (id: string, role: DesignAuthContext['role'] = 'member'): DesignAuthContext => ({
    workspaceId,
    workspaceMemberId: 'member-' + id,
    appUserId: id,
    workspaceType: 'team',
    effectiveWriteAccess: 'writable',
    role,
    membershipVersion: null,
  });
  const aliceCtx = makeMember('alice');
  const bobCtx = makeMember('bob');
  const eveCtx = makeMember('eve');
  const as = (ctx: DesignAuthContext) => ({
    db,
    shelf,
    authorizeDesign: createMockAuthorizeDesign(ctx),
    resolveDisplayName: (actor: DesignAuthContext) => 'User ' + actor.appUserId,
  });
  return {
    db,
    shelf,
    aliceCtx,
    bobCtx,
    eveCtx,
    alice: as(aliceCtx),
    bob: as(bobCtx),
    eve: as(eveCtx),
  };
}

test('comment preview decoder enforces strict PNG magic header and 512 KiB size cap', () => {
  assert.equal(decodeCommentPreviewDataUrl(undefined), null);
  assert.equal(decodeCommentPreviewDataUrl(null), null);
  assert.equal(decodeCommentPreviewDataUrl('   '), null);
  const decoded = decodeCommentPreviewDataUrl(VALID_PNG_DATA_URL);
  assert(decoded && decoded.equals(VALID_PNG_BUFFER));

  // Non-PNG MIME type rejected
  assert.throws(
    () => decodeCommentPreviewDataUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='),
    { code: 'INVALID_ARGUMENT', status: 400 },
  );
  // Corrupted magic bytes disguised as image/png rejected
  assert.throws(
    () => decodeCommentPreviewDataUrl(`data:image/png;base64,${Buffer.from('not-a-png-file').toString('base64')}`),
    { code: 'INVALID_ARGUMENT', status: 400 },
  );
  // Malformed base64 & internal padding bypass rejected
  for (const malformed of [
    'data:image/png;base64,abc=def',
    'data:image/png;base64,iVBORw0KGgo=AAAA',
    'data:image/png;base64,iVBORw0KGgo=====',
  ]) {
    assert.throws(
      () => decodeCommentPreviewDataUrl(malformed),
      { code: 'INVALID_ARGUMENT', status: 400 },
    );
  }
  // Oversized PNG rejected with 413 PAYLOAD_TOO_LARGE (both via decoded length and raw char cap)
  const oversized = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(MAX_COMMENT_PREVIEW_PNG_BYTES, 0),
  ]);
  assert.throws(
    () => decodeCommentPreviewDataUrl(`data:image/png;base64,${oversized.toString('base64')}`),
    { code: 'PAYLOAD_TOO_LARGE', status: 413 },
  );
  assert.throws(
    () => decodeCommentPreviewDataUrl(`data:image/png;base64,A${' '.repeat(1_050_000)}A`),
    { code: 'PAYLOAD_TOO_LARGE', status: 413 },
  );
});

test('isCommentStale uses BigInt revision comparison rather than lexical string order', () => {
  assert.equal(isCommentStale('2', '10'), true);
  assert.equal(isCommentStale('10', '2'), false);
  assert.equal(isCommentStale('10', '10'), false);
  assert.equal(isCommentStale('9007199254740993', '9007199254740994'), true);
  assert.equal(isCommentStale(null, '10'), false);
  assert.equal(isCommentStale('invalid', '10'), false);
});

test('comment creation stores PNG snapshot without mutating project head and serves fallback SVG cleanly', async t => {
  const { alice, bob, db } = createFixture(t);
  const project = await createProjectFromTemplate(alice, starter);
  const beforeProject = (await db.query(
    'SELECT head_revision, updated_at FROM design_projects WHERE project_id = $1',
    [project.projectId],
  )).rows[0]!;

  // 1. Comment with PNG snapshot
  const withPng = await createComment(bob, {
    ...project,
    body: 'Increase headline contrast',
    anchor: { slideIndex: 2, label: 'Hero Title', position: { x: 40, y: 80, width: 320, height: 64 } },
    previewDataUrl: VALID_PNG_DATA_URL,
  });
  assert.equal(withPng.hasPreview, true);
  assert.equal(withPng.sourceRevision, '1');
  assert.equal(withPng.shelfRevision, '1');
  assert.equal(withPng.isStale, false);
  assert.equal(
    withPng.previewUrl,
    `/api/design/projects/${encodeURIComponent(project.projectId)}/comments/${encodeURIComponent(withPng.commentId)}/preview?workspaceId=${encodeURIComponent(workspaceId)}`,
  );

  // Project head_revision and updated_at are untouched by commenting
  const afterProject = (await db.query(
    'SELECT head_revision, updated_at FROM design_projects WHERE project_id = $1',
    [project.projectId],
  )).rows[0]!;
  assert.deepEqual(afterProject, beforeProject);

  // List response never leaks binary preview_png blob
  const listed = await listComments(alice, project);
  assert.equal(listed.length, 1);
  assert.equal(listed[0]?.hasPreview, true);
  assert.equal('preview_png' in listed[0]!, false);

  const pngPreview = await getCommentPreview(alice, { ...project, commentId: withPng.commentId });
  assert.equal(pngPreview.contentType, 'image/png');
  assert(pngPreview.body.equals(VALID_PNG_BUFFER));
  assert.equal(pngPreview.slideIndex, 2);

  // 2. Comment without PNG snapshot falls back to escaped, bounded SVG
  const overflowMarks = Array.from({ length: 160 }, () => ({
    kind: 'pen',
    points: [{ x: 0.1, y: 0.2 }, { x: 1e308, y: 0.4 }, { x: 0.3, y: 0.4 }],
  }));
  const withoutPng = await createComment(bob, {
    ...project,
    body: 'Fix card spacing',
    anchor: {
      slideIndex: 0,
      viewport: { width: 0.2, height: 0.3 },
      element: { label: '<script>alert(1)</script>\x00\x07 & CTA', box: { x: 100, y: 120, width: 200, height: 48 } },
      annotation: { marks: overflowMarks },
    },
  });
  assert.equal(withoutPng.hasPreview, false);
  const svgPreview = await getCommentPreview(alice, { ...project, commentId: withoutPng.commentId });
  assert.equal(svgPreview.contentType, 'image/svg+xml; charset=utf-8');
  assert.equal(svgPreview.slideIndex, 0);
  const svgText = svgPreview.body.toString('utf8');
  assert.match(svgText, /viewBox="0 0 1 1"/);
  assert.match(svgText, /&lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; CTA/);
  assert.doesNotMatch(svgText, /<script>|Infinity|[\u0000-\u0008]/);
  assert.equal(svgText.match(/<polyline /g)?.length, 128);

  // Oversized anchor JSON rejected with 413 PAYLOAD_TOO_LARGE
  await assert.rejects(
    createComment(bob, { ...project, body: 'Huge anchor', anchor: { blob: 'x'.repeat(70_000) } }),
    { code: 'PAYLOAD_TOO_LARGE', status: 413 },
  );

  // Private project rejects before decoding invalid previewDataUrl (no pre-auth decode DoS)
  await db.query("UPDATE design_projects SET visibility = 'private' WHERE project_id = $1", [project.projectId]);
  await assert.rejects(
    createComment(bob, { ...project, body: 'Hidden', previewDataUrl: 'not-a-valid-data-url' }),
    { code: 'PROJECT_NOT_FOUND', status: 404 },
  );
  await db.query("UPDATE design_projects SET visibility = 'team' WHERE project_id = $1", [project.projectId]);

  // 3. Advance project head_revision from 1 to 10 -> existing comments become isStale: true
  await db.query('UPDATE design_projects SET head_revision = 10 WHERE project_id = $1', [project.projectId]);
  const staleList = await listComments(alice, project);
  assert.equal(staleList.length, 2);
  assert.ok(staleList.every(c => c.sourceRevision === '1' && c.isStale === true));
});

test('pending_review lifecycle and atomic batch status updates enforce Contract A authorization', async t => {
  const { alice, bob, eve, bobCtx, db } = createFixture(t);
  const project = await createProjectFromTemplate(alice, starter);
  const c1 = await createComment(bob, { ...project, body: 'Comment 1' });
  const c2 = await createComment(bob, { ...project, body: 'Comment 2' });
  const c3 = await createComment(alice, { ...project, body: 'Owner comment' });

  // Single update supports pending_review
  const inReview = await updateComment(bob, { ...project, commentId: c1.commentId, status: 'pending_review' });
  assert.equal(inReview.status, 'pending_review');

  // Non-author non-owner Eve cannot batch update Bob's comments -> 403, zero rows mutated
  await assert.rejects(
    batchUpdateCommentsStatus(eve, { ...project, commentIds: [c1.commentId, c2.commentId], status: 'resolved' }),
    { code: 'FORBIDDEN', status: 403 },
  );
  assert.equal((await listComments(alice, project)).find(c => c.commentId === c2.commentId)?.status, 'open');

  // Bob cannot batch update a mix containing Alice's comment -> 403, zero rows mutated (c2 stays open)
  await assert.rejects(
    batchUpdateCommentsStatus(bob, { ...project, commentIds: [c2.commentId, c3.commentId], status: 'pending_review' }),
    { code: 'FORBIDDEN', status: 403 },
  );
  assert.equal((await listComments(alice, project)).find(c => c.commentId === c2.commentId)?.status, 'open');

  // Missing commentId in batch fails atomically with 404 -> zero rows mutated
  await assert.rejects(
    batchUpdateCommentsStatus(alice, { ...project, commentIds: [c2.commentId, 'non-existent-id'], status: 'pending_review' }),
    { code: 'NOT_FOUND', status: 404 },
  );
  assert.equal((await listComments(alice, project)).find(c => c.commentId === c2.commentId)?.status, 'open');

  // Validation: empty array and > 50 unique IDs rejected
  await assert.rejects(
    batchUpdateCommentsStatus(alice, { ...project, commentIds: [], status: 'resolved' }),
    { code: 'INVALID_ARGUMENT', status: 400 },
  );
  const fiftyOne = Array.from({ length: 51 }, (_, i) => `id-${i}`);
  await assert.rejects(
    batchUpdateCommentsStatus(alice, { ...project, commentIds: fiftyOne, status: 'resolved' }),
    { code: 'INVALID_ARGUMENT', status: 400 },
  );

  // Project owner Alice can batch update all comments (deduping repeated IDs) with at most 1 comment.manage auth call
  let manageCalls = 0;
  const countedAlice = {
    ...alice,
    authorizeDesign: async (req: Parameters<typeof alice.authorizeDesign>[0]) => {
      if (req.operation === 'comment.manage') manageCalls++;
      return alice.authorizeDesign(req);
    },
  };
  const batchPending = await batchUpdateCommentsStatus(countedAlice, {
    ...project,
    commentIds: [c1.commentId, c2.commentId, c2.commentId, c3.commentId],
    status: 'pending_review',
  });
  assert.equal(manageCalls, 1);
  assert.equal(batchPending.updatedIds.length, 3);
  assert.deepEqual(batchPending.comments.map(c => c.status), ['pending_review', 'pending_review', 'pending_review']);
  assert.deepEqual(batchPending.updatedIds, batchPending.comments.map(c => c.commentId));

  // TOCTOU protection: if project is archived during auth before transaction commit, update is rejected
  const toctouAlice = {
    ...alice,
    authorizeDesign: async (req: Parameters<typeof alice.authorizeDesign>[0]) => {
      const grant = await alice.authorizeDesign(req);
      if (req.operation === 'comment.manage') {
        await db.query("UPDATE design_projects SET project_mode = 'archived' WHERE project_id = $1", [project.projectId]);
      }
      return grant;
    },
  };
  await assert.rejects(
    batchUpdateCommentsStatus(toctouAlice, { ...project, commentIds: [c1.commentId], status: 'resolved' }),
    { code: 'FORBIDDEN', status: 403 },
  );
  assert.equal((await listComments(alice, project)).find(c => c.commentId === c1.commentId)?.status, 'pending_review');
  await db.query("UPDATE design_projects SET project_mode = 'editable' WHERE project_id = $1", [project.projectId]);

  // Read-only workspace denies batch status update
  bobCtx.effectiveWriteAccess = 'read_only';
  await assert.rejects(
    batchUpdateCommentsStatus(bob, { ...project, commentIds: [c1.commentId], status: 'resolved' }),
    { code: 'FORBIDDEN', status: 403 },
  );
  bobCtx.effectiveWriteAccess = 'writable';

  // Archived project denies batch status update even for owner
  await db.query("UPDATE design_projects SET project_mode = 'archived' WHERE project_id = $1", [project.projectId]);
  await assert.rejects(
    batchUpdateCommentsStatus(alice, { ...project, commentIds: [c1.commentId], status: 'resolved' }),
    { code: 'FORBIDDEN', status: 403 },
  );
});

test('buildDesignCommentBatchHandoff prefers actionable non-resolved comments and omits previewUrl when absent', () => {
  const handoff = buildDesignCommentBatchHandoff(
    { workspaceId: 'ws-1', projectId: 'proj-1', headRevision: '7' },
    [
      {
        commentId: 'c-open',
        body: 'Change title',
        status: 'open',
        filePath: 'index.html',
        sourceRevision: '6',
        anchor: { selector: 'h1' },
        hasPreview: true,
        previewUrl: '/api/design/projects/proj-1/comments/c-open/preview?workspaceId=ws-1',
      },
      {
        commentId: 'c-pending',
        body: 'Check button',
        status: 'pending_review',
        filePath: 'index.html',
        sourceRevision: '7',
        anchor: { selector: 'button' },
        hasPreview: false,
        previewUrl: '/api/design/projects/proj-1/comments/c-pending/preview?workspaceId=ws-1',
      },
      {
        commentId: 'c-done',
        body: 'Already fixed',
        status: 'resolved',
        filePath: 'index.html',
        sourceRevision: '5',
        anchor: {},
        hasPreview: true,
        previewUrl: '/api/design/projects/proj-1/comments/c-done/preview?workspaceId=ws-1',
      },
    ],
  );
  assert.equal(handoff.workspaceId, 'ws-1');
  assert.equal(handoff.projectId, 'proj-1');
  assert.equal(handoff.projectRevision, '7');
  assert.deepEqual(handoff.commentIds, ['c-open', 'c-pending']);
  assert.equal(handoff.items[0]?.previewUrl, '/api/design/projects/proj-1/comments/c-open/preview?workspaceId=ws-1');
  assert.equal('previewUrl' in handoff.items[1]!, false);
});

test('a configured comment name resolver takes precedence over session names', async t => {
  const { alice, bob, bobCtx } = createFixture(t);
  bobCtx.displayName = 'Session Bob';
  const { projectId } = await createProjectFromTemplate(alice, starter);
  const comment = await createComment(bob, { workspaceId, projectId, body: 'Hello' });
  assert.equal(comment.authorDisplayName, 'User bob');
});

for (const mode of ['oidc', 'amr'] as const) {
  test(`HTTP comments use verified ${mode} names for annotations and panel posts`, async t => {
    const { alice, db, shelf } = createFixture(t);
    const project = await createProjectFromTemplate(alice, starter);
    let name: string | null = '  林 Bob  ';
    const bind = createRuntimeAuthorizer(
      { AUTH_MODE: 'oidc', AMR_API_INTERNAL_URL: 'https://amr.example.test' }, db,
      async () => Response.json({
        user: { id: 'bob', name },
        session: { userId: 'bob', workspaceId, workspaceMemberId: 'member-bob', role: 'member' },
      }),
    );
    const server = createApp(
      'https://preview.opendesign.test',
      { postgres: async () => {}, redis: async () => {}, storage: async () => {} },
      {
        db, shelf,
        bindAuthorize(req) {
          if (mode === 'amr') return bind(req);
          return bind(req, async () => ({
            authUserId: 'auth-bob', appUserId: 'bob', name, email: 'bob@example.test', image: null,
            workspaces: [],
            workspace: {
              workspaceId, workspaceName: 'Design Team', workspaceType: 'team', workspaceMemberId: 'member-bob',
              role: 'member', effectiveWriteAccess: 'writable', lifecycleState: 'active',
            },
          }));
        },
      },
    );
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => {
      server.closeAllConnections();
      server.close();
    });
    const addr = server.address();
    assert(addr && typeof addr === 'object');
    const url = `http://127.0.0.1:${addr.port}/api/design/projects/${project.projectId}/comments?workspaceId=${workspaceId}`;
    const headers = { cookie: 'session=test', 'content-type': 'application/json' };
    type Comment = { commentId: string; authorDisplayName: string };
    async function post(extra: Record<string, unknown>, expected: string) {
      const res = await fetch(url, {
        method: 'POST', headers,
        body: JSON.stringify({ body: 'Check this', authorDisplayName: 'fake', ...extra }),
      });
      assert.equal(res.status, 201);
      const created = await res.json() as Comment;
      assert.equal(created.authorDisplayName, expected);
      const list = await fetch(url, { headers });
      assert.equal(list.status, 200);
      const comments = await list.json() as Comment[];
      assert.equal(comments.find(c => c.commentId === created.commentId)?.authorDisplayName, expected);
    }
    await post({ anchor: { slideIndex: 1 }, previewDataUrl: VALID_PNG_DATA_URL }, '林 Bob');
    await post({}, '林 Bob');
    name = '   ';
    await post({}, 'member-bob');
    name = null;
    await post({}, 'member-bob');
  });
}

test('HTTP E2E: preview GET/HEAD headers, CSP sandbox, private isolation, and owner batch-status', async t => {
  const { alice, db, shelf } = createFixture(t);
  const project = await createProjectFromTemplate(alice, starter);
  const bind = createRuntimeAuthorizer({ AUTH_MODE: 'oidc' }, db);
  const server = createApp(
    'https://preview.opendesign.test',
    { postgres: async () => {}, redis: async () => {}, storage: async () => {} },
    {
      db,
      shelf,
      bindAuthorize(req) {
        const user = String(req.headers['x-test-user'] ?? '');
        return bind(req, async () => ({
          appUserId: user,
          authUserId: user,
          email: `${user}@example.test`,
          name: user,
          image: null,
          workspaces: [],
          workspace: {
            workspaceId,
            workspaceName: 'Design Team',
            workspaceType: 'team',
            workspaceMemberId: 'member-' + user,
            role: user === 'admin' ? 'admin' : 'member',
            effectiveWriteAccess: 'writable',
            lifecycleState: 'active',
          },
        }));
      },
    },
  );
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  const origin = `http://127.0.0.1:${addr.port}`;
  const baseUrl = `${origin}/api/design/projects/${project.projectId}/comments`;

  // Create PNG-backed comment via HTTP
  const createPngRes = await fetch(`${baseUrl}?workspaceId=${workspaceId}`, {
    method: 'POST',
    headers: { 'x-test-user': 'bob', 'content-type': 'application/json' },
    body: JSON.stringify({
      body: 'Tune hero spacing',
      anchor: { slideIndex: 1, label: 'Hero' },
      previewDataUrl: VALID_PNG_DATA_URL,
    }),
  });
  assert.equal(createPngRes.status, 201);
  const pngComment = await createPngRes.json() as { commentId: string; hasPreview: boolean; previewUrl: string };
  assert.equal(pngComment.hasPreview, true);
  assert.match(pngComment.previewUrl, /workspaceId=ws-design/);

  // Create fallback-SVG comment via HTTP
  const createSvgRes = await fetch(`${baseUrl}?workspaceId=${workspaceId}`, {
    method: 'POST',
    headers: { 'x-test-user': 'eve', 'content-type': 'application/json' },
    body: JSON.stringify({
      body: 'Adjust footer alignment',
      anchor: { label: 'Footer <svg>' },
    }),
  });
  assert.equal(createSvgRes.status, 201);
  const svgComment = await createSvgRes.json() as { commentId: string; hasPreview: boolean; previewUrl: string };
  assert.equal(svgComment.hasPreview, false);

  // GET PNG preview directly via returned previewUrl (works straight in <img src={previewUrl}>)
  const getPng = await fetch(`${origin}${pngComment.previewUrl}`, {
    headers: { 'x-test-user': 'alice' },
  });
  assert.equal(getPng.status, 200);
  assert.equal(getPng.headers.get('content-type'), 'image/png');
  assert.equal(getPng.headers.get('cache-control'), 'private, no-store');
  assert.equal(getPng.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.equal(getPng.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(getPng.headers.get('content-security-policy'), null);
  assert.equal(getPng.headers.get('x-opendesign-slide-index'), '1');
  assert.equal(getPng.headers.get('content-length'), String(VALID_PNG_BUFFER.length));
  assert(Buffer.from(await getPng.arrayBuffer()).equals(VALID_PNG_BUFFER));

  // HEAD PNG preview directly via returned previewUrl returns matching Content-Length and empty body
  const headPng = await fetch(`${origin}${pngComment.previewUrl}`, {
    method: 'HEAD',
    headers: { 'x-test-user': 'alice' },
  });
  assert.equal(headPng.status, 200);
  assert.equal(headPng.headers.get('content-length'), String(VALID_PNG_BUFFER.length));
  assert.equal((await headPng.arrayBuffer()).byteLength, 0);

  // GET fallback SVG preview directly via returned previewUrl carries strict CSP sandbox
  const getSvg = await fetch(`${origin}${svgComment.previewUrl}`, {
    headers: { 'x-test-user': 'alice' },
  });
  assert.equal(getSvg.status, 200);
  assert.equal(getSvg.headers.get('content-type'), 'image/svg+xml; charset=utf-8');
  assert.equal(getSvg.headers.get('content-security-policy'), "sandbox; default-src 'none'");
  assert.equal(getSvg.headers.get('cache-control'), 'private, no-store');
  const svgBody = await getSvg.text();
  assert.match(svgBody, /Footer &lt;svg&gt;/);

  // Workspace admins cannot moderate comments they did not author under Contract A.
  const deniedBatch = await fetch(`${baseUrl}/batch-status`, {
    method: 'PATCH',
    headers: { 'x-test-user': 'admin', 'content-type': 'application/json' },
    body: JSON.stringify({
      workspaceId,
      commentIds: [pngComment.commentId, svgComment.commentId],
      status: 'pending_review',
    }),
  });
  assert.equal(deniedBatch.status, 403);

  // The project owner can batch-update comments authored by multiple members via PATCH /comments/batch-status
  const batchRes = await fetch(`${baseUrl}/batch-status`, {
    method: 'PATCH',
    headers: { 'x-test-user': 'alice', 'content-type': 'application/json' },
    body: JSON.stringify({
      workspaceId,
      commentIds: [pngComment.commentId, svgComment.commentId],
      status: 'pending_review',
    }),
  });
  assert.equal(batchRes.status, 200);
  const batchBody = await batchRes.json() as { updatedIds: string[]; comments: Array<{ status: string }> };
  assert.equal(batchBody.updatedIds.length, 2);
  assert.deepEqual(batchBody.comments.map(c => c.status), ['pending_review', 'pending_review']);

  // Switching project to private hides comment preview from non-owners with 404 PROJECT_NOT_FOUND
  await db.query("UPDATE design_projects SET visibility = 'private' WHERE project_id = $1", [project.projectId]);
  const hiddenPreview = await fetch(`${baseUrl}/${pngComment.commentId}/preview?workspaceId=${workspaceId}`, {
    headers: { 'x-test-user': 'bob' },
  });
  assert.equal(hiddenPreview.status, 404);
  assert.equal((await hiddenPreview.json() as { error: { code: string } }).error.code, 'PROJECT_NOT_FOUND');

  // Preview endpoint is isolated on preview host (use node:http so Host header isn't stripped by fetch)
  const isolatedReq = httpRequest({
    host: '127.0.0.1',
    port: addr.port,
    path: `/api/design/projects/${project.projectId}/comments/${pngComment.commentId}/preview?workspaceId=${workspaceId}`,
    method: 'GET',
    headers: { 'x-test-user': 'alice', host: 'preview.opendesign.test' },
  });
  isolatedReq.end();
  const [isolatedRes] = (await once(isolatedReq, 'response')) as [IncomingMessage];
  let isolatedRaw = '';
  for await (const chunk of isolatedRes) isolatedRaw += chunk;
  assert.equal(isolatedRes.statusCode, 403);
  assert.deepEqual(JSON.parse(isolatedRaw), { error: 'PREVIEW_ORIGIN_ISOLATED' });
});
