import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { request, type IncomingMessage } from 'node:http';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { createMemoryUploadTokenStore } from '../src/archive/index.js';
import {
  adaptContractAAuthorizer,
  type DesignAuthContext,
} from '../src/contracts/auth.js';
import { CloudError } from '../src/contracts/errors.js';
import { createDesignAuthorize, DesignAccessError, withAccessErrors } from '../src/auth/design-authorize.js';
import { createProjectAccess } from '../src/auth/project-access.js';
import { createSqlitePgDb } from './helpers/design-db.js';
import { createMemoryShelf } from './helpers/memory-shelf.js';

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
        if (!actor) throw new CloudError('UNAUTHORIZED', 'Authentication required');
        return input => {
          const check = createDesignAuthorize({
            authUserId: actor, appUserId: actor, workspaceId: input.workspaceId, allows: () => true,
          }, {
            async membership(principal, workspaceId) {
              const member = memberships.find(row =>
                row.appUserId === principal.appUserId && row.workspaceId === workspaceId);
              if (!member) throw new DesignAccessError('WORKSPACE_FORBIDDEN', 'Workspace membership required');
              return member;
            },
            async preflight() { throw new Error('Unexpected billable action'); },
          }, createProjectAccess(input.db ?? db));
          return adaptContractAAuthorizer(withAccessErrors(check, error =>
            new CloudError(error.code, error.message, { status: error.status })))(input);
        };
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
  const bobPersonal = memberships.find(m => m.workspaceId === 'ws-bob-personal')!;
  const uploadToken = tokenStore.issueToken(bobPersonal, 60_000);
  const archiveHtml = Buffer.from('<!doctype html><h1>Desktop Archive</h1>', 'utf8');
  const archiveSha = createHash('sha256').update(archiveHtml).digest('hex');
  const archiveManifest = [
    { path: 'index.html', blobSha256: archiveSha, sizeBytes: archiveHtml.length, contentType: 'text/html' },
  ];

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
    headers: { 'x-archive-upload-token': uploadToken, 'content-type': 'text/html' },
    body: archiveHtml,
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

  const archivedZip = await call(
    `/api/design/projects/${archivedProjectId}/export?format=zip&workspaceId=ws-bob-personal`,
    { user: 'u-bob' },
  );
  assert.equal(archivedZip.status, 200);

  const deletedCopy = await call(`/api/workspaces/ws-bob-personal/archives/projects/${archivedProjectId}`, {
    method: 'DELETE',
    user: 'u-bob',
  });
  assert.equal(deletedCopy.status, 200);
  assert.equal(deletedCopy.json.deleted, true);
});
