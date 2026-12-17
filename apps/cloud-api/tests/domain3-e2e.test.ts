import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { request, type IncomingMessage } from 'node:http';
import { createRequire } from 'node:module';
import { test, type TestContext } from 'node:test';
import { createApp } from '../src/app.js';
import { createMemoryUploadTokenStore } from '../src/archive/index.js';
import {
  adaptContractAAuthorizer,
  type ContractAAuthorizeDesign,
  type ContractADesignAccessRequest,
  type DesignAuthContext,
} from '../src/contracts/auth.js';
import { CloudError } from '../src/contracts/errors.js';
import type { DesignProjectRecord, QueryResultRow, TransactionalDb } from '../src/db/types.js';
import { createMemoryShelf } from './helpers/memory-shelf.js';

function createSqlitePgDb(t: TestContext): TransactionalDb {
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  sql.exec('PRAGMA foreign_keys = ON;');
  sql.exec(
    readFileSync(new URL('../migrations/0003_design_core.sql', import.meta.url), 'utf8')
      .replace(
        "status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved'))",
        "status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'pending_review', 'resolved'))",
      )
      .replaceAll('TIMESTAMPTZ', 'TEXT')
      .replaceAll('JSONB', 'TEXT')
      .replaceAll('::jsonb', '')
      .replaceAll('NOW()', 'CURRENT_TIMESTAMP'),
  );
  sql.exec('ALTER TABLE design_project_comments ADD COLUMN preview_png BLOB;');
  sql.exec(
    'CREATE INDEX IF NOT EXISTS design_comments_project_status ON design_project_comments (project_id, status, created_at ASC);',
  );

  const dateCols = new Set(['created_at', 'updated_at', 'deleted_at', 'published_at', 'stopped_at']);
  const jsonCols = new Set(['files_manifest', 'anchor']);
  const bigintCols = new Set(['head_revision', 'shelf_revision', 'source_revision', 'forked_from_revision']);

  const adapter: TransactionalDb = {
    async query<R extends QueryResultRow>(text: string, values: readonly unknown[] = []) {
      const args: unknown[] = [];
      const statement = text
        .replace(/\s+FOR\s+(UPDATE|SHARE)\b/gi, '')
        .replaceAll('::jsonb', '')
        .replaceAll('NOW()', 'CURRENT_TIMESTAMP')
        .replace(/\$(\d+)/g, (_, n) => {
          const val = values[Number(n) - 1];
          args.push(val instanceof Date ? val.toISOString() : val ?? null);
          return '?';
        });
      const returnsRows = /^\s*SELECT\b|\bRETURNING\b/i.test(statement);
      const stmt = sql.prepare(statement);
      if (!returnsRows) {
        const info = stmt.run(...args);
        return { rows: [] as R[], rowCount: Number(info.changes ?? 0) };
      }
      const rawRows = stmt.all(...args) as Record<string, unknown>[];
      const rows = rawRows.map(raw => {
        const row: Record<string, unknown> = { ...raw };
        for (const [k, v] of Object.entries(row)) {
          if (v === null || v === undefined) continue;
          if (jsonCols.has(k) && typeof v === 'string') row[k] = JSON.parse(v);
          else if (dateCols.has(k) && typeof v === 'string') row[k] = new Date(v.endsWith('Z') ? v : v + 'Z');
          else if (bigintCols.has(k)) row[k] = String(v);
        }
        return row;
      });
      return { rows: rows as R[], rowCount: rows.length };
    },
    async withTransaction(fn) {
      sql.exec('BEGIN');
      try {
        const result = await fn(adapter);
        sql.exec('COMMIT');
        return result;
      } catch (error) {
        try { sql.exec('ROLLBACK'); } catch { /* already rolled back */ }
        if (error instanceof Error && /UNIQUE constraint failed/i.test(error.message)) {
          throw Object.assign(error, { code: '23505' });
        }
        throw error;
      }
    },
  };
  return adapter;
}

/** Authentic Contract A v1 authorizer matching Domain 2's `src/auth/design-auth-context.ts` wire contract. */
function createLiveContractAAuthorizer(
  db: TransactionalDb,
  getActorId: () => string | null,
  getMemberships: () => readonly DesignAuthContext[],
): ContractAAuthorizeDesign {
  return async (request: ContractADesignAccessRequest) => {
    const actorId = getActorId();
    if (!actorId) throw new CloudError('UNAUTHORIZED', 'Authentication required');
    const memberships = getMemberships();
    const findMember = (wsId: string) => {
      const m = memberships.find(item => item.appUserId === actorId && item.workspaceId === wsId);
      if (!m) throw new CloudError('WORKSPACE_FORBIDDEN', 'Workspace membership required');
      return m;
    };
    const ctx = findMember(request.workspaceId);
    if (request.expectedMemberId && request.expectedMemberId !== ctx.workspaceMemberId) {
      throw new CloudError('WORKSPACE_FORBIDDEN', 'Membership changed');
    }

    const requireWritable = (target: DesignAuthContext) => {
      if (target.effectiveWriteAccess === 'read_only') throw new CloudError('FORBIDDEN', 'Workspace is read-only');
      if (target.effectiveWriteAccess !== 'writable') throw new CloudError('AUTH_UNAVAILABLE', 'Write access unknown');
    };

    if ('projectId' in request && request.projectId !== null) {
      if (!request.projectId.trim()) throw new CloudError('INVALID_ARGUMENT', 'projectId required');
      const { rows: [proj] } = await db.query<DesignProjectRecord>(
        'SELECT * FROM design_projects WHERE project_id = $1 AND deleted_at IS NULL',
        [request.projectId],
      );
      const isOwner = proj?.owner_member_id === ctx.workspaceMemberId;
      if (!proj || proj.workspace_id !== ctx.workspaceId || (!isOwner && proj.visibility !== 'team')) {
        throw new CloudError('PROJECT_NOT_FOUND', 'Project unavailable');
      }
      if (request.action === 'comment.manage') {
        const { rows: [comment] } = await db.query<{ author_member_id: string }>(
          'SELECT author_member_id FROM design_project_comments WHERE project_id = $1 AND comment_id = $2',
          [request.projectId, request.commentId],
        );
        if (!comment) throw new CloudError('NOT_FOUND', 'Comment unavailable');
        if (comment.author_member_id !== ctx.workspaceMemberId && !isOwner) {
          throw new CloudError('FORBIDDEN', 'Owner or comment author required');
        }
      } else if (
        ['project.write', 'project.publish', 'project.restoreVersion', 'project.move'].includes(request.action) &&
        !isOwner
      ) {
        throw new CloudError('FORBIDDEN', 'Project owner required');
      }
    }

    if (!['workspace.read', 'project.read', 'project.preview', 'project.export', 'billing.manage'].includes(request.action)) {
      requireWritable(ctx);
    }

    let destination: DesignAuthContext | null = null;
    if (request.action === 'project.fork' || request.action === 'project.move') {
      destination = findMember(request.destinationWorkspaceId);
      requireWritable(destination);
    }

    return {
      context: ctx,
      request,
      destination,
      billing: request.action === 'pilot.start' || request.action === 'media.generate'
        ? {
            appUserId: ctx.appUserId,
            workspaceId: ctx.workspaceId,
            workspaceMemberId: ctx.workspaceMemberId,
            requestId: request.requestId,
          }
        : null,
    };
  };
}

test('Domain 3 full closed-loop E2E over createApp + Contract A v1 bridge + real Shelf wire format', async t => {
  const db = createSqlitePgDb(t);
  const shelf = createMemoryShelf();
  const tokenStore = createMemoryUploadTokenStore();

  let memberships: DesignAuthContext[] = [
    {
      appUserId: 'u-alice', workspaceId: 'ws-team', workspaceMemberId: 'm-alice',
      workspaceType: 'team', role: 'member', effectiveWriteAccess: 'writable', membershipVersion: 'v1',
    },
    {
      appUserId: 'u-bob', workspaceId: 'ws-team', workspaceMemberId: 'm-bob',
      workspaceType: 'team', role: 'admin', effectiveWriteAccess: 'writable', membershipVersion: 'v1',
    },
    {
      appUserId: 'u-bob', workspaceId: 'ws-bob-personal', workspaceMemberId: 'm-bob-p',
      workspaceType: 'personal', role: 'owner', effectiveWriteAccess: 'writable', membershipVersion: 'v1',
    },
  ];

  let authBindings = 0;
  const server = createApp(
    'https://preview.opendesign.test',
    { postgres: async () => {}, redis: async () => {}, storage: async () => {} },
    {
      db,
      shelf,
      tokenStore,
      requireUploadToken: true,
      appPublicOrigin: 'https://app.opendesign.test',
      resolveDisplayName: ctx => (ctx.appUserId === 'u-bob' ? 'Bob Admin' : 'Alice Designer'),
      bindAuthorize: req => {
        authBindings++;
        const actor = typeof req.headers['x-test-user'] === 'string' ? req.headers['x-test-user'] : null;
        return adaptContractAAuthorizer(
          createLiveContractAAuthorizer(db, () => actor, () => memberships),
        );
      },
    },
  );

  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const addr = server.address();
  assert(addr && typeof addr !== 'string');
  const port = addr.port;

  async function call(
    path: string,
    opts: { method?: string; host?: string; user?: string; headers?: Record<string, string>; body?: unknown } = {},
  ) {
    const payload = opts.body === undefined
      ? undefined
      : Buffer.isBuffer(opts.body) || opts.body instanceof Uint8Array
      ? Buffer.from(opts.body)
      : Buffer.from(JSON.stringify(opts.body), 'utf8');
    const req = request({
      host: '127.0.0.1',
      port,
      path,
      method: opts.method ?? 'GET',
      headers: {
        host: opts.host ?? 'app.opendesign.test',
        ...(opts.user && { 'x-test-user': opts.user }),
        ...(payload && !(opts.body instanceof Uint8Array) && { 'content-type': 'application/json' }),
        ...opts.headers,
      },
    });
    req.end(payload);
    const [res] = (await once(req, 'response')) as [IncomingMessage];
    const chunks: Buffer[] = [];
    for await (const chunk of res) chunks.push(chunk);
    const buffer = Buffer.concat(chunks);
    const text = buffer.toString('utf8');
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* binary or HTML */ }
    return { status: res.statusCode ?? 0, headers: res.headers, buffer, text, json };
  }

  // 1. Templates & workspace-bound project creation (OPEND-7363)
  const templates = await call('/api/design/templates', { user: 'u-alice' });
  assert.equal(templates.status, 200);
  assert(templates.json.some((tpl: any) => tpl.templateId === 'portfolio'));

  const created = await call('/api/design/workspaces/ws-team/projects', {
    method: 'POST',
    user: 'u-alice',
    body: { templateId: 'portfolio', title: 'Cloud Launch Deck', visibility: 'team', requestId: 'req-create-1' },
  });
  assert.equal(created.status, 201);
  const projectId: string = created.json.projectId;
  const v1Id: string = created.json.currentVersionId;
  assert.equal(created.json.headRevision, '1');
  assert.equal(created.json.capabilities.canWrite, true);

  // 2. Contract B atomic snapshot write, Pilot backfill, PG polling & forward-rolling restore (OPEND-7362)
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>';
  const snap = await call(`/api/design/projects/${projectId}/snapshot`, {
    method: 'POST',
    user: 'u-alice',
    body: {
      workspaceId: 'ws-team',
      requestId: 'req-snap-1',
      expectedRevision: '1',
      source: 'visual',
      summary: 'Add nested theme stylesheet and hero SVG',
      puts: [
        {
          path: 'index.html',
          content: '<!doctype html><link rel="stylesheet" href="styles/theme.css"><main><h1>Launch v2</h1></main>',
          contentType: 'text/html',
        },
        {
          path: 'styles/theme.css',
          content: 'main { background: url("../assets/hero.svg"); }',
          contentType: 'text/css',
        },
        { path: 'assets/hero.svg', content: svg, contentType: 'image/svg+xml' },
      ],
      deletes: ['style.css'],
    },
  });
  assert.equal(snap.status, 200);
  assert.equal(snap.json.revision, '2');
  assert.equal(snap.json.idempotentReplay, false);

  // Idempotent retry returns exact same version without advancing revision
  const replaySnap = await call(`/api/design/projects/${projectId}/snapshot`, {
    method: 'POST',
    user: 'u-alice',
    body: { workspaceId: 'ws-team', requestId: 'req-snap-1', expectedRevision: '1', puts: [] },
  });
  assert.equal(replaySnap.status, 200);
  assert.equal(replaySnap.json.idempotentReplay, true);
  assert.equal(replaySnap.json.revision, '2');

  // Polling state reads scalar PG state only
  const polled = await call(`/api/design/projects/${projectId}/state?workspaceId=ws-team`, { user: 'u-bob' });
  assert.equal(polled.status, 200);
  assert.equal(polled.json.headRevision, '2');
  assert.equal(polled.json.versionCount, 2);
  assert.equal(polled.json.capabilities.canWrite, false);
  assert.equal(polled.json.capabilities.canComment, true);
  assert.equal(polled.json.capabilities.canFork, true);
  assert.equal(polled.json.capabilities.canStopShare, true);

  const base = `/api/design/projects/${projectId}`;
  const versions = base + '/versions?workspaceId=ws-team';
  const file = base + '/file?workspaceId=ws-team&filePath=';
  const reader = { user: 'u-bob' };

  await t.test('version history is newest first, bounded, and preserves the write wire record', async () => {
    const history = await call(versions, reader);
    assert.equal(history.status, 200);
    assert.equal(history.json.length, 2);
    assert.deepEqual(history.json[0], snap.json.version);
    assert.equal(history.json[1].version_id, v1Id);
    assert.equal(history.json[1].shelf_revision, '1');
    assert.deepEqual((await call(versions + '&limit=1', reader)).json, [snap.json.version]);
    assert.deepEqual((await call(versions + '&limit=100', reader)).json, history.json);
    for (const value of ['', '0', '-1', '1.5', '101', '1e2', '1&limit=2']) {
      const bad = await call(versions + '&limit=' + value, reader);
      assert.equal(bad.status, 400);
      assert.equal(bad.json.error.code, 'INVALID_ARGUMENT');
    }
  });

  await t.test('both reads enforce project access, workspace scope and preview isolation', async () => {
    for (const url of [versions, file + 'index.html']) {
      assert.equal((await call(url)).status, 401);
      assert.equal((await call(url, { user: 'unknown' })).status, 404);
      assert.equal((await call(url.replace(projectId, 'missing'), reader)).status, 404);
      assert.equal((await call(url.replace('ws-team', 'ws-bob-personal'), reader)).status, 404);
      const before = authBindings;
      const blocked = await call(url, { ...reader, host: 'preview.opendesign.test' });
      assert.equal(blocked.status, 403);
      assert.equal(blocked.json.error, 'PREVIEW_ORIGIN_ISOLATED');
      assert.equal(authBindings, before);
    }
  });

  await t.test('file reads pin bytes and headers to head or a specific historical manifest', async () => {
    const head = await call(file + 'assets%2Fhero.svg', reader);
    assert.equal(head.status, 200);
    assert.deepEqual(head.buffer, Buffer.from(svg));
    assert.equal(head.headers['x-design-revision'], '2');
    assert.equal(head.headers['content-type'], 'image/svg+xml');
    assert.equal(head.headers['cache-control'], 'private, no-store, no-transform');
    assert.match(String(head.headers['content-security-policy']), /sandbox/);
    const pinned = await call(file + 'index.html&versionId=' + v1Id, reader);
    assert.equal(pinned.status, 200);
    assert.match(pinned.text, /Selected work/);
    assert.equal(pinned.headers['x-design-revision'], '1');
    assert.equal(pinned.headers['content-type'], 'text/html');
    for (const target of ['style.css', 'index.html&versionId=missing', 'assets/hero.svg&versionId=' + v1Id]) {
      const missing = await call(file + target, reader);
      assert.equal(missing.status, 404);
      assert.equal(missing.json.error.code, 'NOT_FOUND');
    }
    for (const path of ['', '/index', 'a\\b', 'a\0b', '.', '..', 'a/./b', 'a/../b', 'a//b']) {
      const bad = await call(file + encodeURIComponent(path), reader);
      assert.equal(bad.status, 400);
      assert.equal(bad.json.error.code, 'INVALID_ARGUMENT');
    }
  });

  await t.test('disconnect after first bytes aborts the open Shelf read', { timeout: 5000 }, async sub => {
    let onAbort!: () => void;
    const aborted = new Promise<void>(resolve => { onAbort = resolve; });
    sub.mock.method(shelf, 'readFileStream', ({ signal }: { signal: AbortSignal }) => {
      signal.addEventListener('abort', onAbort, { once: true });
      return {
        status: 'ok', revision: '2', etag: 'test',
        stream: new ReadableStream({ start(controller) { controller.enqueue(Uint8Array.of(1)); } }),
      };
    });
    const req = request({ host: '127.0.0.1', port, path: file + 'index.html', headers: { 'x-test-user': reader.user } });
    req.end();
    const [res] = await once(req, 'response') as [IncomingMessage];
    assert.equal(res.statusCode, 200);
    const [chunk] = await once(res, 'data');
    assert.deepEqual(chunk, Buffer.of(1));
    res.destroy();
    await aborted;
  });

  // 3. Team read-only collaboration: comments & cross-workspace zero-copy Fork (OPEND-7363)
  const bobWriteAttempt = await call(`/api/design/projects/${projectId}/snapshot`, {
    method: 'POST',
    user: 'u-bob',
    body: { workspaceId: 'ws-team', requestId: 'req-bob-write', expectedRevision: '2', puts: [] },
  });
  assert.equal(bobWriteAttempt.status, 403);

  const commentRes = await call(`/api/design/projects/${projectId}/comments`, {
    method: 'POST',
    user: 'u-bob',
    body: { workspaceId: 'ws-team', body: 'Hero contrast looks sharp!', anchor: { selector: 'h1' } },
  });
  assert.equal(commentRes.status, 201);
  assert.equal(commentRes.json.authorDisplayName, 'Bob Admin');
  assert.equal(commentRes.json.canManage, true);

  const forked = await call(`/api/design/projects/${projectId}/fork`, {
    method: 'POST',
    user: 'u-bob',
    body: {
      workspaceId: 'ws-team',
      destinationWorkspaceId: 'ws-bob-personal',
      requestId: 'req-fork-1',
      title: 'Bob Personal Remix',
    },
  });
  assert.equal(forked.status, 201);
  assert.equal(forked.json.workspaceId, 'ws-bob-personal');
  assert.equal(forked.json.visibility, 'private');
  assert.equal(forked.json.capabilities.canWrite, true);

  // 4. Public share publication & isolated PREVIEW_PUBLIC_ORIGIN sandbox streaming (OPEND-7365)
  const published = await call(`/api/design/projects/${projectId}/publication`, {
    method: 'POST',
    user: 'u-alice',
    body: { workspaceId: 'ws-team', action: 'publish', requestId: 'pub-1' },
  });
  assert.equal(published.status, 200);
  const shareUrl = new URL(published.json.publication.url);
  assert.equal(shareUrl.origin, 'https://preview.opendesign.test');
  const publicToken: string = published.json.publication.publicToken;

  // Forward-roll restore on source project to v1; published v1 snapshot MUST remain frozen on v2 content!
  const restored = await call(`/api/design/projects/${projectId}/versions/${v1Id}/restore`, {
    method: 'POST',
    user: 'u-alice',
    body: { workspaceId: 'ws-team', requestId: 'req-restore-v1', expectedRevision: '2' },
  });
  assert.equal(restored.status, 200);
  assert.equal(restored.json.revision, '3');

  const bindingsBeforePreview = authBindings;
  const viewerShell = await call(`/s/${publicToken}`, { host: 'preview.opendesign.test' });
  assert.equal(viewerShell.status, 200);
  assert.equal(viewerShell.headers['set-cookie'], undefined);
  assert.match(String(viewerShell.headers['content-security-policy']), /frame-ancestors 'none'/);
  assert.match(viewerShell.text, new RegExp(`/p/${publicToken}/v1/index\\.html`));

  const frozenHtml = await call(`/p/${publicToken}/v1/index.html`, { host: 'preview.opendesign.test' });
  assert.equal(frozenHtml.status, 200);
  assert.match(frozenHtml.text, /Launch v2/);

  // Non-share routes on preview host are strictly isolated without invoking main-site auth
  const blockedPreviewApi = await call('/api/design/templates', {
    host: 'preview.opendesign.test',
    user: 'u-alice',
  });
  assert.equal(blockedPreviewApi.status, 403);
  assert.deepEqual(blockedPreviewApi.json, { error: 'PREVIEW_ORIGIN_ISOLATED' });
  assert.equal(authBindings, bindingsBeforePreview);

  // 5. Frozen/read-only workspace still permits GET HTML/ZIP export AND admin emergency share.stop! (OPEND-7364 & 7365)
  // First restore back to v2 (snap.json.versionId) so nested CSS & SVG are at head, then freeze ws-team
  await call(`/api/design/projects/${projectId}/versions/${snap.json.versionId}/restore`, {
    method: 'POST',
    user: 'u-alice',
    body: { workspaceId: 'ws-team', requestId: 'req-restore-v2', expectedRevision: '3' },
  });
  memberships = memberships.map(m =>
    m.workspaceId === 'ws-team' ? { ...m, effectiveWriteAccess: 'read_only' } : m,
  );

  // Write is denied in read_only workspace
  const frozenWrite = await call(`/api/design/projects/${projectId}/snapshot`, {
    method: 'POST',
    user: 'u-alice',
    body: { workspaceId: 'ws-team', requestId: 'req-frozen', expectedRevision: '4', puts: [] },
  });
  assert.equal(frozenWrite.status, 403);

  // HTML export succeeds in read_only workspace and resolves nested ../assets/hero.svg inside styles/theme.css!
  const htmlExport = await call(`/api/design/projects/${projectId}/export?format=html&workspaceId=ws-team`, {
    user: 'u-bob',
  });
  assert.equal(htmlExport.status, 200);
  assert.match(htmlExport.text, /data:image\/svg\+xml;base64,/);

  // ZIP export streams valid PK\x03\x04 archive in read_only workspace
  const zipExport = await call(`/api/design/projects/${projectId}/export?format=zip&workspaceId=ws-team`, {
    user: 'u-bob',
  });
  assert.equal(zipExport.status, 200);
  assert.equal(zipExport.buffer.subarray(0, 4).toString('binary'), 'PK\x03\x04');

  await t.test('read-only members can read head and see a 410 for collected history', async () => {
    const { rows: [row] } = await db.query<DesignProjectRecord>(
      'SELECT * FROM design_projects WHERE project_id = $1', [projectId],
    );
    shelf.purgeRevision(row!.shelf_project_id, '1');
    const gone = await call(file + 'index.html&versionId=' + v1Id, reader);
    assert.equal(gone.status, 410);
    assert.equal(gone.json.error.code, 'REVISION_GC_PURGED');
    assert.equal((await call(file + 'index.html', reader)).headers['x-design-revision'], '4');
    assert.equal((await call(versions, reader)).json.length, 4);
  });

  // Team admin Bob executes emergency share.stop while workspace is read_only -> immediate 410 on preview host!
  const stopped = await call(`/api/design/projects/${projectId}/publication`, {
    method: 'POST',
    user: 'u-bob',
    body: { workspaceId: 'ws-team', action: 'stop' },
  });
  assert.equal(stopped.status, 200);
  assert.equal(stopped.json.publication.status, 'stopped');

  const afterStop = await call(`/s/${publicToken}`, { host: 'preview.opendesign.test' });
  assert.equal(afterStop.status, 410);

  // 6. Desktop 3-stage CAS archive import into Bob's writable personal workspace (OPEND-7366)
  const tickets = '/api/workspaces/ws-bob-personal/archives/tokens';
  assert.equal((await call(tickets, { method: 'POST' })).status, 401);
  assert.equal((await call('/api/workspaces/ws-team/archives/tokens', { method: 'POST', user: 'u-bob' })).status, 403);
  const issued = await call(tickets, { method: 'POST', user: 'u-bob', body: { ttlSeconds: 120 } });
  assert.equal(issued.status, 200);
  const uploadToken: string = issued.json.uploadToken;
  const archiveBytes = Buffer.from('desktop project file', 'utf8');
  const archiveSha = createHash('sha256').update(archiveBytes).digest('hex');
  const archiveManifest = [
    { path: 'src/Card.tsx', blobSha256: archiveSha, sizeBytes: archiveBytes.length },
    { path: 'assets/logo.svg', blobSha256: archiveSha, sizeBytes: archiveBytes.length },
  ];

  const bodyOnly = await call('/api/workspaces/ws-bob-personal/archives/negotiate', {
    method: 'POST', user: 'u-bob', body: { sourceProjectId: 'desktop-proj-42', files: archiveManifest, uploadToken },
  });
  assert.equal(bodyOnly.status, 401);
  const neg = await call('/api/workspaces/ws-bob-personal/archives/negotiate', {
    method: 'POST',
    user: 'u-bob',
    headers: { 'x-archive-upload-token': uploadToken },
    body: { sourceProjectId: 'desktop-proj-42', files: archiveManifest },
  });
  assert.equal(neg.status, 200);
  assert.deepEqual(neg.json.missingBlobSha256s, [archiveSha]);

  const uploaded = await call(`/api/workspaces/ws-bob-personal/archives/blobs/${archiveSha}`, {
    method: 'PUT',
    user: 'u-bob',
    headers: { 'x-archive-upload-token': uploadToken, 'content-type': 'application/octet-stream' },
    body: archiveBytes,
  });
  assert.equal(uploaded.status, 200);

  const finalized = await call('/api/workspaces/ws-bob-personal/archives/finalize', {
    method: 'POST',
    user: 'u-bob',
    headers: { 'x-archive-upload-token': uploadToken },
    body: {
      sourceProjectId: 'desktop-proj-42',
      title: 'Migrated Desktop Archive',
      projectMode: 'archived',
      files: archiveManifest,
    },
  });
  assert.equal(finalized.status, 200);
  assert.equal(finalized.json.status, 'imported');
  const archivedProjectId: string = finalized.json.project.project_id;

  // Revoke desktop token: blocks new uploads while leaving imported project intact for ZIP export & cloud-only delete
  const revoked = await call('/api/workspaces/ws-bob-personal/archives/tokens/revoke', {
    method: 'POST',
    user: 'u-bob',
    headers: { 'x-archive-upload-token': uploadToken },
  });
  assert.equal(revoked.status, 200);

  for (const stage of ['negotiate', 'finalize', 'tokens/revoke']) {
    const denied = await call('/api/workspaces/ws-bob-personal/archives/' + stage, {
      method: 'POST', user: 'u-bob', headers: { 'x-archive-upload-token': uploadToken },
      body: { sourceProjectId: 'desktop-proj-42', files: archiveManifest, title: 'Retry' },
    });
    assert.equal(denied.status, 401);
    assert.equal(denied.json.error.code, 'UNAUTHORIZED');
  }
  const list = await call('/api/design/workspaces/ws-bob-personal/projects', { user: 'u-bob' });
  const detail = await call('/api/design/projects/' + archivedProjectId + '?workspaceId=ws-bob-personal', { user: 'u-bob' });
  for (const item of [list.json.find((p: { projectId: string }) => p.projectId === archivedProjectId), detail.json]) {
    assert.equal(item.isImported, true);
    assert.equal(item.entryPath, 'assets/logo.svg');
    assert(!JSON.stringify(item).includes('desktop-proj-42'));
    assert(!('source_archive_key' in item));
  }

  const archivedZip = await call(
    `/api/design/projects/${archivedProjectId}/export?format=zip&workspaceId=ws-bob-personal`,
    { user: 'u-bob' },
  );
  assert.equal(archivedZip.status, 200);
  assert.equal(archivedZip.buffer.readUInt32LE(), 0x04034b50);
  for (const file of archiveManifest) assert(archivedZip.buffer.includes(file.path));

  const deletedCopy = await call(`/api/workspaces/ws-bob-personal/archives/projects/${archivedProjectId}`, {
    method: 'DELETE',
    user: 'u-bob',
  });
  assert.equal(deletedCopy.status, 200);
  assert.equal(deletedCopy.json.deleted, true);
});
