import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Hono } from 'hono';
import { createCloudBridge } from '../gateway/cloud-bridge.ts';
import { getCloudTrackingBridge, installCloudTrackingBridgeHooks, rememberCloudTrackingActorForDir } from '../gateway/cloud-tracking-context.ts';
import type { CloudBridgeWorkCreatedEvent, CloudTrackingBridgeActor } from '../shared/cloud-tracking-bridge.ts';
import { createGameShelfClient, type ShelfClient } from '../gateway/cloud/shelf/client.ts';
import { gameProjectsFor } from '../game-projects.ts';
import { cloudDataDir } from '../shared/cloud-data-dir.ts';
import type { AuthContext } from '../src/contracts/auth.ts';
import { createExternalGameTool } from '../src/services/external-game-projects.ts';
import { GameBundleFiles } from '../src/services/game-bundle-files.ts';
import { GamePlayService } from '../src/services/game-play-service.ts';
import type { GamePublication } from '../src/services/game-publication-store.ts';
import { CloudUserGameProjectReadPort } from '../src/services/game-search-service.ts';
import { GameWebPublishService } from '../src/services/game-web-publish.ts';
import { ShelfGameSource } from '../src/services/shelf-game-source.ts';
import { diskGameRecords } from '../src/services/disk-game-records.ts';
import { publicPreviewRoutes, webPublicationRoutes } from '../src/routes/games/publication.ts';

const auth: AuthContext = {
  workspaceId: 'ae87a49f-d95f-4278-9906-84912f983365', userId: '9fceb883-2962-4b20-ba81-dff1970e1f1a',
  role: 'editor', authMode: 'oidc', authMethod: 'pat', scopes: ['projects:read', 'projects:write'],
};
const teammate = { ...auth, userId: '231f92ba-520a-4dc4-84e6-a0401a562cb3' };

test('external games use the My Games creation receipt and an atomic, owner-scoped Shelf commit', async t => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'external-game-'));
  t.after(() => rm(dataDir, { recursive: true, force: true, maxRetries: 3 }));
  const appOrigin = 'https://app.example.test';
  const shelfOrigin = 'https://shelf.example.test';
  const env = {
    ...process.env, SHELF_BASE_URL: shelfOrigin, SHELF_SERVICE_TOKEN: 'fixture',
  };
  const workCreatedEvents: Array<{ actor: CloudTrackingBridgeActor; event: CloudBridgeWorkCreatedEvent }> = [];
  const bridge = await createCloudBridge(
    {
      dataDir,
      publicOrigin: appOrigin,
      trackingHooks: {
        onWorkCreated(actor, event) {
          workCreatedEvents.push({ actor, event });
        },
        onWorkUsableReached() {},
        async onTurnStarted() {
          return { isWorkUsableBeforeTurn: false };
        },
        onTurnFinished() {},
        onFeedbackSubmitted() {},
      },
    },
    env,
  );
  t.after(() => {
    installCloudTrackingBridgeHooks(null);
    return bridge.close();
  });
  // Seed a browser actor for this owner dir and verify external MCP creation does not overwrite it.
  const ownerDir = cloudDataDir(dataDir, auth);
  rememberCloudTrackingActorForDir(ownerDir, {
    accountId: 'browser-account',
    externalWorkspaceId: null,
    workspaceType: 'personal',
    caller: 'user',
  });
  const binding = 'shelf-project-a';
  let creates = 0;
  const versions = new Map<string, Map<string, Buffer>>();
  let failDelivery = true;
  let failFileRead = false;
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    if (new URL(url).pathname === `/v1/projects/${binding}/revision`) return Response.json({ revision: head });
    if (new URL(url).pathname === `/v1/projects/${binding}/files`) {
      if (failDelivery) return Response.json({ error: { code: 'unavailable', message: 'Busy' } }, { status: 503 });
      return Response.json(await shelf.list({ projectId: binding }));
    }
    if (new URL(url).pathname === `/v1/projects/${binding}/file`) {
      if (failFileRead) return Response.json({ error: { code: 'unavailable', message: 'Busy' } }, { status: 503 });
      const query = new URL(url).searchParams;
      const read = await shelf.read({ projectId: binding, path: query.get('path')!, revision: query.get('revision') ?? undefined });
      return new Response(read.body, { headers: { ETag: read.etag, 'X-Shelf-Revision': read.revision } });
    }
    assert.equal(String(url), `${shelfOrigin}/v1/projects`);
    assert.equal(init.method, 'POST');
    const body = JSON.parse(String(init.body));
    assert.equal(body.title, 'Star catcher');
    assert.ok(body.files.some((file: { path: string }) => file.path === 'index.html'));
    creates++;
    versions.set('r1', new Map([
      ['index.html', Buffer.from('<title>Starter</title>')], ['.openmotion/attachments/private.txt', Buffer.from('private')],
      ['assets/bad.txt', Buffer.from([0xff])], ['assets/tile.png', Buffer.from([1, 2])],
    ]));
    return Response.json({ projectId: binding, revision: 'r1' }, { status: 201 });
  });

  const projects = new CloudUserGameProjectReadPort({ games: diskGameRecords(dataDir), getShelfBinding: bridge.getShelfBinding });
  let head = 'r1';
  const receipts = new Map<string, { revision: string; fingerprint: string }>();
  const snapshot = (projectId: string, revision = head) => {
    assert.equal(projectId, binding);
    const files = versions.get(revision);
    if (!files) throw Object.assign(new Error('Missing revision'), { code: 'not_found' });
    return files;
  };
  const shelf: Pick<ShelfClient, 'getRevision' | 'commit' | 'list' | 'stat' | 'read'> = {
    async getRevision({ projectId }) { snapshot(projectId); return { revision: head }; },
    async commit({ projectId, requestId, baseRevision, puts }) {
      assert.equal(projectId, binding);
      assert.ok(puts && baseRevision);
      const fingerprint = JSON.stringify([baseRevision, puts]);
      const receipt = receipts.get(requestId);
      if (receipt?.fingerprint === fingerprint) return { revision: receipt.revision, files: [] };
      if (receipt || baseRevision !== head) throw Object.assign(new Error('Stale write'), { code: 'conflict' });
      const next = new Map(snapshot(projectId));
      for (const file of puts) next.set(file.path, Buffer.from(file.body));
      head = `r${versions.size + 1}`;
      versions.set(head, next);
      receipts.set(requestId, { revision: head, fingerprint });
      return { revision: head, files: [] };
    },
    async list({ projectId, revision = head }) {
      return { revision, entries: [...snapshot(projectId, revision)].map(([path, body]) => ({ kind: 'file', path, size: body.length, etag: revision })) };
    },
    async stat({ projectId, path, revision }) {
      const body = snapshot(projectId, revision).get(path);
      return body && { path, size: body.length, etag: 'etag' } || null;
    },
    async read({ projectId, path, revision = head }) {
      const body = snapshot(projectId, revision).get(path);
      assert.ok(body);
      return { revision, status: 'ok', etag: revision, body };
    },
  };
  const files = new GameBundleFiles(dataDir, Object.assign(createGameShelfClient(env)!, shelf, {
    async getLockState() { return { locked: false }; },
  }));
  const source = new ShelfGameSource({ games: diskGameRecords(dataDir), shelf, getShelfBinding: bridge.getShelfBinding, files });
  const play = new GamePlayService({ sources: [source], projects, draftPolicy: 'owner-only', tokenSecret: 'test-secret', appOrigin, previewOrigin: 'https://preview.example.test' });
  let shared: GamePublication | null = null;
  const publication = new GameWebPublishService({ files, projects, origin: 'https://share.example.test', store: {
    byGame: async id => shared?.gameId === id ? shared : null,
    bySlug: async slug => shared?.slug === slug ? shared : null,
    async mutate(id, update) {
      shared = await update(shared?.gameId === id ? shared : null);
      return shared;
    },
  } });
  const call = createExternalGameTool({ createOwnedGame: bridge.createOwnedGame,
    refreshGameDelivery: bridge.refreshGameDelivery, projects, shelf, appOrigin, publication });
  const create = { studio: 'game', action: 'create', title: 'Star catcher', requestId: 'create-1' };
  const made = await call(auth, 'opendesign_project_write', create, undefined, { clientName: 'claude-code', traceId: 'trace-ext-1' });
  const projectId = String(made.projectId);
  const studioUrlFor = (campaign: string) =>
    `${appOrigin}/studios/game?game=${encodeURIComponent(projectId)}&utm_source=local_agent&utm_medium=mcp&utm_campaign=${encodeURIComponent(campaign)}&utm_content=game_studio`;
  assert.equal(made.studioUrl, studioUrlFor('claude'));
  assert.equal(made.versionId, 'r1');
  assert.deepEqual(await call(auth, 'opendesign_project_write', create, undefined, { clientName: 'claude-code' }), made);
  assert.equal(workCreatedEvents.length, 1);
  assert.equal(workCreatedEvents[0]!.actor.caller, 'external_client');
  assert.equal(workCreatedEvents[0]!.actor.clientApp, 'claude');
  assert.equal(workCreatedEvents[0]!.actor.traceId, 'trace-ext-1');
  assert.equal(workCreatedEvents[0]!.event.workId, projectId);
  assert.equal(workCreatedEvents[0]!.event.workType, 'game');
  assert.equal(workCreatedEvents[0]!.event.studio, 'game');
  assert.equal(workCreatedEvents[0]!.event.createMode, 'brief');
  assert.equal(workCreatedEvents[0]!.event.caller, 'external_client');
  assert.equal(workCreatedEvents[0]!.event.clientApp, 'claude');
  assert.equal(getCloudTrackingBridge(ownerDir)?.actor.accountId, 'browser-account');
  assert.equal(creates, 1);
  await assert.rejects(call(auth, 'opendesign_project_write', { ...create, title: 'A different game' }), { code: 'REQUEST_ID_CONFLICT' });
  const studio = gameProjectsFor(cloudDataDir(dataDir, auth));
  assert.equal((await studio.get(projectId)).source, 'mine');
  assert.equal((await studio.get(projectId)).status, 'draft');
  assert.equal(await studio.getShelfBinding(projectId), binding);

  const list = { studio: 'game', action: 'list' };
  const { projects: mine } = await call(auth, 'opendesign_project_read', list);
  assert.ok(Array.isArray(mine) && mine.some(project => project.projectId === projectId));
  const get = { studio: 'game', action: 'get', projectId };
  assert.equal((await call(auth, 'opendesign_project_read', get)).studioUrl, studioUrlFor('other'));
  assert.equal(
    (await call(auth, 'opendesign_project_read', get, undefined, { clientName: 'WorkBuddy/1.4' })).studioUrl,
    studioUrlFor('workbuddy'),
  );
  assert.equal(
    (await call(auth, 'opendesign_project_read', get, undefined, { clientName: 'codex-cli' })).studioUrl,
    studioUrlFor('codex'),
  );
  const write = { studio: 'game', action: 'write', projectId, expectedVersionId: 'r1', requestId: 'save-1', files: [
    { path: 'index.html', content: '<script src="game.js"></script>' }, { path: 'game.js', content: 'let score = 0;' },
  ] };
  for (const other of [teammate, { ...auth, workspaceId: teammate.userId }]) {
    assert.deepEqual((await call(other, 'opendesign_project_read', list)).projects, []);
    await assert.rejects(call(other, 'opendesign_project_read', get), { code: 'PROJECT_NOT_FOUND' });
    await assert.rejects(call(other, 'opendesign_file_write', write), { code: 'PROJECT_NOT_FOUND' });
  }
  await assert.rejects(call({ ...auth, scopes: ['projects:read'] }, 'opendesign_file_write', write), { code: 'INSUFFICIENT_SCOPE' });
  await assert.rejects(call({ ...auth, effectiveWriteAccess: 'read_only' }, 'opendesign_file_write', write), { code: 'FORBIDDEN' });
  for (const bad of ['../game.js', '/game.js', 'sub\\main.js', '.openmotion/attachments/a.txt', 'publish/x.json', 'game.json', 'image.png', 'GAME.JS']) {
    await assert.rejects(call(auth, 'opendesign_file_write', { ...write, files: [...write.files, { path: bad, content: 'bad' }] }), { code: 'INVALID_PATH' });
  }
  await assert.rejects(call(auth, 'opendesign_file_write', { ...write, files: [{ path: 'a.js', content: 'é'.repeat(4 * 1024 * 1024 + 1) }] }), { status: 413 });
  assert.equal(versions.size, 1);
  await assert.rejects(call(auth, 'opendesign_file_write', write), { code: 'SERVICE_UNAVAILABLE', applied: true });
  assert.equal(versions.size, 2);
  assert.equal((await studio.get(projectId)).status, 'draft');
  failDelivery = false;
  assert.equal((await studio.get(projectId)).deliveredShelfRevision, undefined);
  // Files that cannot be read for validation leave the game unready; retrying the same request checks them again.
  failFileRead = true;
  await assert.rejects(call(auth, 'opendesign_file_write', write), { code: 'SERVICE_UNAVAILABLE', applied: true });
  assert.equal((await studio.get(projectId)).status, 'draft');
  failFileRead = false;
  const saved = await call(auth, 'opendesign_file_write', write);
  assert.equal(saved.versionId, 'r2');
  assert.equal(saved.status, 'ready');
  assert.equal(saved.studioUrl, studioUrlFor('other'));
  const delivered = await studio.get(projectId);
  assert.equal(delivered.status, 'ready');
  assert.equal(delivered.deliveredShelfRevision, saved.versionId);
  assert.equal(delivered.shelfRevision, made.versionId);
  assert.equal((await call(auth, 'opendesign_project_read', get)).status, 'ready');
  const frame = await play.resolvePreviewUrl({ auth, gameId: projectId, kind: 'project' });
  assert.equal(frame.revision, 'r2');
  for (const file of write.files) {
    const response = await play.servePlayFile({ gameId: projectId, relativePath: file.path, isolatedPreview: true,
      auth: null, previewToken: play.verifyPreviewToken(frame.token, projectId), query: {},
    });
    assert.equal(response.status, 200);
    assert.equal(response.body.toString(), file.content);
  }
  await assert.rejects(call(auth, 'opendesign_file_write', { ...write, requestId: 'stale' }), { code: 'VERSION_CONFLICT' });
  await assert.rejects(call(auth, 'opendesign_file_write', { ...write, files: [{ path: 'other.js', content: '' }] }), { code: 'VERSION_CONFLICT' });
  assert.deepEqual(await call(auth, 'opendesign_file_write', write), saved);
  assert.equal((await call(auth, 'opendesign_project_read', get)).versionId, 'r2');
  assert.equal(versions.size, 2);
  const inventory = await call(auth, 'opendesign_file_read', { ...list, projectId });
  assert.equal(inventory.versionId, 'r2');
  assert.ok(!JSON.stringify(inventory).includes('.openmotion'));
  const read = { studio: 'game', action: 'read', projectId, path: 'index.html' };
  assert.equal((await call(auth, 'opendesign_file_read', read)).content, write.files[0].content);
  assert.equal((await call(auth, 'opendesign_file_read', { ...read, versionId: 'r1' })).content, '<title>Starter</title>');
  await assert.rejects(call(auth, 'opendesign_file_read', { ...read, path: 'assets/bad.txt' }), { code: 'INVALID_ARGUMENT' });
  await assert.rejects(call(auth, 'opendesign_file_read', { ...read, path: 'assets/tile.png' }), { code: 'INVALID_PATH' });
  const competing = await Promise.allSettled(['blue', 'red'].map(color => call(auth, 'opendesign_file_write', {
    ...write, expectedVersionId: 'r2', requestId: color, files: [{ path: 'game.js', content: `let color = '${color}';` }],
  })));
  assert.equal(competing.filter(result => result.status === 'fulfilled').length, 1);
  assert.ok(competing.some(result => result.status === 'rejected' && result.reason.code === 'VERSION_CONFLICT'));
  assert.deepEqual(await call(auth, 'opendesign_file_write', write), saved);
  assert.equal((await call(auth, 'opendesign_project_read', get)).versionId, 'r3');
  assert.equal((await studio.get(projectId)).deliveredShelfRevision, 'r3', 'replaying an earlier write keeps the latest delivery');
  await t.test('only explicit share actions change the public link and its frozen game files', async () => {
    const share = (action: string, versionId?: string, owner = auth) => call(owner, 'opendesign_present', {
      studio: 'game', target: 'share', projectId, action, ...(versionId && { versionId }),
    });
    const publicHttp = new Hono().route('/share/game', publicPreviewRoutes('game', publication, appOrigin));
    const studioHttp = new Hono().route('/motion-api/web-publish/game', webPublicationRoutes(publication, async (c, next) => {
      c.set('auth', auth);
      await next();
    }));
    const studioStatus = async () => {
      const response = await studioHttp.request(`${appOrigin}/motion-api/web-publish/game/${projectId}`);
      assert.equal(response.status, 200);
      return (await response.json()).active;
    };
    assert.equal(await studioStatus(), null);
    await assert.rejects(call(auth, 'opendesign_present', { studio: 'game', target: 'artifact', projectId, versionId: head }), { status: 400 });
    const unshared = await share('status');
    assert.deepEqual(unshared, { projectId, status: 'unshared', url: null, versionId: null });
    assert.equal(await studioStatus(), null);

    const published = await share('publish', 'r3');
    const url = String(published.url);
    assert.equal(new URL(url).origin, publication.origin);
    assert.deepEqual([published.status, published.versionId], ['published', 'r3']);
    const publishedInStudio = await studioStatus();
    assert.equal(publishedInStudio.url, url);
    assert.deepEqual(await share('publish', 'r3'), published);
    assert.equal((await studioStatus()).version, publishedInStudio.version);
    const scriptUrl = new URL('game.js', url).href;
    const readPublic = async (target: string) => {
      const response = await publicHttp.request(target);
      assert.equal(response.status, 200);
      return response.text();
    };
    const originalHtml = await readPublic(url);
    assert.ok(originalHtml.includes(write.files[0].content));
    const originalScript = await readPublic(scriptUrl);
    assert.equal(originalScript, (await call(auth, 'opendesign_file_read', { ...read, path: 'game.js', versionId: 'r3' })).content);
    const readOnly: AuthContext = { ...auth, scopes: ['projects:read'] };
    const readOnlyStatus = await share('status', undefined, readOnly);
    assert.deepEqual([readOnlyStatus.status, readOnlyStatus.url, readOnlyStatus.versionId], ['published', url, 'r3']);
    for (const action of ['publish', 'stop', 'resume']) {
      const versionId = action === 'publish' ? 'r3' : undefined;
      await assert.rejects(share(action, versionId, teammate), { status: 404 });
      await assert.rejects(share(action, versionId, readOnly), { status: 403 });
      await assert.rejects(share(action, versionId, { ...auth, effectiveWriteAccess: 'read_only' }), { status: 403 });
    }
    const stopped = await share('stop');
    assert.deepEqual([stopped.status, stopped.url, stopped.versionId], ['stopped', null, 'r3']);
    assert.equal((await studioStatus()).status, 'stopped');
    for (const target of [url, scriptUrl]) assert.equal((await publicHttp.request(target)).status, 404);

    const nextFiles = [{ path: 'index.html', content: '<title>New draft</title><script src="game.js"></script>' },
      { path: 'game.js', content: 'let score = 100;' }];
    const draft = await call(auth, 'opendesign_file_write', { ...write, files: nextFiles, expectedVersionId: 'r3', requestId: 'next-draft' });
    assert.deepEqual([draft.versionId, draft.studioUrl], ['r4', studioUrlFor('other')]);
    const status = await share('status');
    assert.deepEqual([status.status, status.url, status.versionId], ['stopped', null, 'r3']);
    await assert.rejects(share('publish', 'r3'), { status: 409 });
    assert.equal((await publicHttp.request(url)).status, 404);
    const resumed = await share('resume');
    assert.deepEqual([resumed.status, resumed.url, resumed.versionId], ['published', url, 'r3']);
    assert.equal(await readPublic(url), originalHtml);
    assert.equal(await readPublic(scriptUrl), originalScript);
    const updated = await share('publish', 'r4');
    assert.deepEqual([updated.status, updated.url, updated.versionId], ['published', url, 'r4']);
    assert.equal((await studioStatus()).versionId, 'r4');
    assert.ok((await readPublic(url)).includes(nextFiles[0].content));
    assert.equal(await readPublic(scriptUrl), nextFiles[1].content);
  });
});
