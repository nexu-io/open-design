// Game creation for the first send of a game conversation (OPEND-6092): a resent request finds the game it
// already created, and in the cloud the starter files go to a Shelf project instead of the game folder.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs, { copyFile, mkdir, readdir, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { GameError, GameProjects, gameProjectsFor } from '../game-projects.ts';
import { checkPilotDelivery } from '../gateway/cloud/pilot/delivery.ts';
import { setGameShelfForTesting, type ShelfClient } from '../gateway/cloud/shelf/client.ts';
import { uuidForRequest } from '../gateway/request-uuid.ts';
import { SuperAgentConversations } from '../gateway/super-agent.ts';
import { cloudDataDir } from '../shared/cloud-data-dir.ts';
import { fixture } from './fixtures.ts';
import { transport } from './http.ts';

type CreateCall = { requestId: string; title?: string; files: { path: string; body: Uint8Array | string }[] };

/** A Shelf stand-in that deduplicates project creation by request ID, as Shelf does. */
function fakeShelf(options: { fail?: boolean } = {}) {
  const calls: CreateCall[] = [];
  const projects = new Map<string, string>();
  const client = {
    async createProject(input: CreateCall) {
      calls.push(input);
      if (options.fail) throw Object.assign(new Error('Shelf is unavailable'), { code: 'unavailable' });
      let projectId = projects.get(input.requestId);
      if (!projectId) {
        projectId = `p-${projects.size + 1}`;
        projects.set(input.requestId, projectId);
      }
      return { projectId, revision: '1' };
    },
  } as unknown as ShelfClient;
  return { client, calls };
}

const brief = { prompt: 'A small space racer', genre: 'racing' as const, style: 'pixel' as const, setting: 'space' as const, multiplayer: false };
const WS_A = '00000000-0000-4000-8000-00000000000a', WS_B = '00000000-0000-4000-8000-00000000000b';
const USER_1 = '00000000-0000-4000-8000-000000000001', USER_2 = '00000000-0000-4000-8000-000000000002';

test('a resent first-send create returns the same game, and a different brief with the same ID is rejected', () => fixture(async store => {
  setGameShelfForTesting(null);
  try {
    const games = gameProjectsFor(store.directory);
    const first = await games.create({ ...brief, requestId: 'og-first:abc' });
    const again = await games.create({ ...brief, requestId: 'og-first:abc' });
    assert.equal(again.game.id, first.game.id);
    assert.equal(first.game.id, uuidForRequest('og-game', 'og-first:abc'));
    assert.equal(again.agentInstruction, first.agentInstruction);
    const other = await games.create({ ...brief, requestId: 'og-first:other' });
    assert.notEqual(other.game.id, first.game.id);
    await assert.rejects(games.create({ ...brief, prompt: 'A different game', requestId: 'og-first:abc' }),
      (error: unknown) => error instanceof GameError && error.status === 409);
    // Without Shelf the files stay in the game folder, as before.
    const files = await readdir(path.join(store.directory, 'games', first.game.id));
    assert.ok(files.includes('index.html'));
    assert.equal((first.game as Record<string, unknown>).createRequest, undefined, 'internal fields stay off the card');
  } finally {
    setGameShelfForTesting(undefined);
  }
}));

test('in the cloud the starter files go to one Shelf project and the game folder keeps only game.json', () => fixture(async store => {
  const shelf = fakeShelf();
  setGameShelfForTesting(shelf.client);
  try {
    const games = gameProjectsFor(store.directory);
    const { game } = await games.create({ ...brief, requestId: 'og-first:cloud' });
    await games.create({ ...brief, requestId: 'og-first:cloud' });
    assert.equal(shelf.calls.length, 1, 'a resend does not create another project');
    const [call] = shelf.calls;
    assert.equal(call.requestId, `og-game:${path.basename(store.directory)}:${game.id}`);
    assert.ok(call.files.some(file => file.path === 'index.html'), 'the game page is in the project');
    assert.deepEqual(await readdir(path.join(store.directory, 'games', game.id)), ['game.json']);
    assert.deepEqual(await games.shelfProject(game.id), { projectId: 'p-1' });
    assert.equal(game.status, 'draft');
    assert.equal(await games.getShelfBinding(game.id), 'p-1');

    const peer = gameProjectsFor(path.join(store.directory, 'other-workspace'));
    const peerDir = path.join(peer.root, game.id);
    await mkdir(peerDir, { recursive: true });
    await copyFile(path.join(games.root, game.id, 'game.json'), path.join(peerDir, 'game.json'));
    await assert.rejects(peer.shelfProject(game.id), { status: 409 });
    await assert.rejects(peer.get(game.id), { status: 409 });
    await writeFile(path.join(peerDir, 'game.json'), JSON.stringify({ source: 'mine', id: game.id, shelfProjectId: 'p-1' }));
    await assert.rejects(peer.getShelfBinding(game.id), { status: 409 });
    await assert.rejects(peer.recordShelfDelivery(game.id, 'fake', true, '2'), { status: 409 });

    // Renaming a cloud game changes its record only: the page in Shelf belongs to the Agent sandbox.
    const renamed = await games.rename(game.id, 'Star Racer');
    assert.equal(renamed.title, 'Star Racer');
    assert.equal(shelf.calls.length, 1, 'renaming does not write to Shelf');
    assert.deepEqual(await readdir(path.join(store.directory, 'games', game.id)), ['game.json']);

    assert.equal(renamed.deliveredShelfRevision, undefined);
    const delivered = await games.recordShelfDelivery(game.id, 'digest-1', true, '2');
    assert.equal(delivered?.status, 'draft', 'recording a delivery does not make the game ready (OPEND-6782)');
    assert.equal(delivered.deliveredShelfRevision, '2');
    assert.equal(delivered.shelfRevision, '1');
    assert.deepEqual(await games.shelfProject(game.id), { projectId: 'p-1', filesDigest: 'digest-1' });
  } finally {
    setGameShelfForTesting(undefined);
  }
}));

test('overlapping delivery checks record the latest playable listing once across game service instances', () => fixture(async store => {
  const games = gameProjectsFor(store.directory);
  games.setShelfClient(fakeShelf().client);
  const { game } = await games.create(brief);
  const worker = new GameProjects(store.directory);
  let revision = '1';
  let entry = 'index.html';
  const started = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>();
  const shelf = { async list() {
    const snapshot = { revision, entries: [{ kind: 'file' as const, path: entry, size: 1, etag: revision }] };
    if (revision === 'first-cut') { started.resolve(); await resume.promise; }
    return snapshot;
  } };
  const check = (instance = games) => checkPilotDelivery({ gameId: game.id, games: instance, shelf });
  assert.equal(await check(), 'unchanged', 'the creation receipt belongs to the starter');
  revision = 'no-page';
  entry = 'game.js';
  assert.equal(await check(), 'no-entry');
  const draft = await worker.get(game.id);
  assert.equal(draft.status, 'draft');
  assert.equal(draft.deliveredShelfRevision, undefined);

  revision = 'first-cut';
  entry = 'index.html';
  const first = check();
  await started.promise;
  revision = 'final-cut';
  const next = check(worker), duplicate = check(worker);
  resume.resolve();
  assert.equal(await first, 'delivered');
  assert.deepEqual((await Promise.all([next, duplicate])).sort(), ['delivered', 'unchanged']);
  const delivered = await games.get(game.id);
  assert.equal(delivered.deliveredShelfRevision, 'final-cut');
  assert.equal(delivered.shelfRevision, '1');
  // A game that passed validation keeps its last delivered revision when a later listing has no page.
  await games.status(game.id, 'ready');
  const renamed = await games.rename(game.id, 'New title');
  assert.equal(await check(), 'unchanged');
  assert.equal((await worker.get(game.id)).updatedAt, renamed.updatedAt);
  revision = 'removed-page';
  entry = 'game.js';
  assert.equal(await check(), 'no-entry');
  const response = await transport(store)(`/motion-api/games/${game.id}/card`);
  assert.equal(response.status, 200);
  const card = await response.json();
  assert.equal(card.deliveredShelfRevision, 'final-cut');
  assert.equal(card.shelfRevision, '1');
}));

test('when Shelf is unavailable the game is not created and a resend can try again', () => fixture(async store => {
  setGameShelfForTesting(fakeShelf({ fail: true }).client);
  try {
    const games = gameProjectsFor(store.directory);
    await assert.rejects(games.create({ ...brief, requestId: 'og-first:down' }),
      (error: unknown) => error instanceof GameError && error.status === 503);
    assert.deepEqual((await readdir(path.join(store.directory, 'games'))).filter(name => !name.startsWith('.')), []);
    setGameShelfForTesting(fakeShelf().client);
    const { game } = await games.create({ ...brief, requestId: 'og-first:down' });
    assert.deepEqual(await games.shelfProject(game.id), { projectId: 'p-1' });
  } finally {
    setGameShelfForTesting(undefined);
  }
}));

test('Shelf creates and copies stay independent for each workspace and user sharing a request ID', () => fixture(async store => {
  const { client, calls } = fakeShelf();
  const owners = [
    { workspaceId: WS_A, userId: USER_1 },
    { workspaceId: WS_A, userId: USER_2 },
    { workspaceId: WS_B, userId: USER_1 },
  ];
  const bytes = (projectId: string) => Buffer.from(`Game files for ${projectId}`);
  client.list = async ({ projectId }) => ({ revision: '1', entries: [{ kind: 'file', path: 'index.html', size: bytes(projectId).length, etag: '1' }] });
  client.read = async ({ projectId }) => ({ status: 'ok', body: bytes(projectId), revision: '1', etag: '1' });
  const createdIds = new Set<string>();
  const remixedIds = new Set<string>();
  for (const [index, owner] of owners.entries()) {
    const games = gameProjectsFor(cloudDataDir(store.directory, owner));
    games.setShelfClient(client, store.directory);
    const { game } = await games.create({ ...brief, requestId: 'og-first:create' });
    const copy = await games.remix(game.id, { requestId: 'og-first:remix' });
    createdIds.add(game.id);
    remixedIds.add(copy.game.id);
    const ownerKey = `ws/${owner.workspaceId}/u/${owner.userId}`;
    const sourceProject = `p-${2 * index + 1}`;
    assert.equal(await games.getShelfBinding(game.id), sourceProject);
    assert.equal(await games.getShelfBinding(copy.game.id), `p-${2 * index + 2}`);
    assert.equal(calls[2 * index].requestId, `og-game:${ownerKey}:${game.id}`);
    assert.equal(calls[2 * index + 1].requestId, `og-game:${ownerKey}:${copy.game.id}`);
    assert.deepEqual(calls[2 * index + 1].files, [{ path: 'index.html', body: bytes(sourceProject) }]);
    // Idempotent retry by the same owner returns the same salted gameId.
    const retried = await games.create({ ...brief, requestId: 'og-first:create' });
    assert.equal(retried.game.id, game.id);
  }
  assert.equal(createdIds.size, owners.length, 'each tenant receives a distinct salted gameId for identical create requestId');
  assert.equal(remixedIds.size, owners.length, 'each tenant receives a distinct salted gameId for identical remix requestId');
}));

test('a pending pre-salt creation receipt retries cleanly after tenant-salted gameId rollout', () => fixture(async store => {
  const owner = { workspaceId: WS_A, userId: USER_1 };
  const ownerKey = `ws/${owner.workspaceId}/u/${owner.userId}`;
  const requestId = 'og-first:pre-salt-pending';
  const legacyGameId = uuidForRequest('og-game', requestId);
  const games = gameProjectsFor(cloudDataDir(store.directory, owner));

  // Simulate an initial attempt that failed after recording a pending receipt.
  games.setShelfClient(fakeShelf({ fail: true }).client, store.directory);
  await assert.rejects(games.create({ ...brief, requestId }), { status: 503 });

  // Rewrite the pending intent to the pre-rollout format (unsalted gameId + owner-scoped shelfRequestId).
  const intentFiles = (await readdir(games.root)).filter(name => name.startsWith('.remix-') && name.endsWith('.json'));
  assert.equal(intentFiles.length, 1);
  const intentPath = path.join(games.root, intentFiles[0]!);
  const intent = JSON.parse(await fs.readFile(intentPath, 'utf8')) as {
    fingerprint: string;
    gameId: string;
    shelfRequestId?: string;
  };
  assert.notEqual(intent.gameId, legacyGameId, 'new creates use the tenant-salted gameId');
  const legacyShelfRequestId = `og-game:${ownerKey}:${legacyGameId}`;
  await writeFile(intentPath, JSON.stringify({ ...intent, gameId: legacyGameId, shelfRequestId: legacyShelfRequestId }));

  // Retrying after Shelf recovers must complete using the pre-salt gameId rather than failing with 409.
  const shelf = fakeShelf();
  games.setShelfClient(shelf.client, store.directory);
  const retried = await games.create({ ...brief, requestId });
  assert.equal(retried.game.id, legacyGameId);
  assert.equal(shelf.calls.length, 1);
  assert.equal(shelf.calls[0]?.requestId, legacyShelfRequestId);
  assert.equal(await games.getShelfBinding(legacyGameId), 'p-1');

  // A pending receipt belonging to a different Shelf owner key must still fail with 409.
  const wrongOwnerRequestId = 'og-first:wrong-owner-pending';
  games.setShelfClient(fakeShelf({ fail: true }).client, store.directory);
  await assert.rejects(games.create({ ...brief, requestId: wrongOwnerRequestId }), { status: 503 });
  const wrongFiles = (await readdir(games.root)).filter(
    name => name.startsWith('.remix-') && name.endsWith('.json') && name !== intentFiles[0],
  );
  assert.equal(wrongFiles.length, 1);
  const wrongPath = path.join(games.root, wrongFiles[0]!);
  const wrongIntent = JSON.parse(await fs.readFile(wrongPath, 'utf8')) as {
    fingerprint: string;
    gameId: string;
    shelfRequestId?: string;
  };
  await writeFile(wrongPath, JSON.stringify({
    ...wrongIntent,
    shelfRequestId: `og-game:ws/${WS_B}/u/${USER_2}:${wrongIntent.gameId}`,
  }));
  games.setShelfClient(shelf.client, store.directory);
  await assert.rejects(games.create({ ...brief, requestId: wrongOwnerRequestId }), { status: 409 });
}));

test('a first-send remix copies one remote revision into an independent Shelf project', t => fixture(async store => {
  const { client, calls } = fakeShelf();
  const edited = Buffer.from('<title>Edited in Shelf</title>');
  let revision = '2', listings = 0;
  client.list = async ({ projectId }) => {
    assert.equal(projectId, 'p-1');
    listings++;
    return { revision, entries: [{ kind: 'file', path: 'index.html', size: edited.length, etag: 'edit' }] };
  };
  client.read = async ({ projectId, path, revision }) => {
    assert.deepEqual({ projectId, path, revision }, { projectId: 'p-1', path: 'index.html', revision: '2' });
    return { status: 'ok', body: edited, revision: '2', etag: 'edit' };
  };
  t.after(() => setGameShelfForTesting(undefined));
  setGameShelfForTesting(client);
  const games = gameProjectsFor(store.directory);
  const original = await games.create(brief);
  assert.equal(await checkPilotDelivery({ gameId: original.game.id, games, shelf: client }), 'delivered');
  assert.equal((await games.get(original.game.id)).deliveredShelfRevision, '2');
  const options = { requestId: 'og-first:copy' };
  const createProject = client.createProject;
  client.createProject = async input => {
    const project = await createProject(input);
    if (calls.length === 2) throw new Error('copy response lost');
    return project;
  };
  await assert.rejects(games.remix(original.game.id, options), { status: 503 });
  revision = '3';
  const copy = await games.remix(original.game.id, options);
  assert.equal(copy.game.id, uuidForRequest('og-game', options.requestId));
  assert.equal(await games.getShelfBinding(original.game.id), 'p-1');
  assert.equal(await games.getShelfBinding(copy.game.id), 'p-2');
  assert.equal(copy.game.deliveredShelfRevision, undefined);
  assert.equal((await games.get(copy.game.id)).deliveredShelfRevision, undefined);
  assert.deepEqual(await games.remix(original.game.id, options), copy);
  await assert.rejects(games.remix(original.game.id, { ...options, style: 'voxel' }), { status: 409 });
  await assert.rejects(games.create({ ...brief, ...options }), { status: 409 });
  assert.equal(listings, 2, 'one delivery check and one pinned copy listing');
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[1], calls[2]);
  assert.deepEqual(calls[1].files, [{ path: 'index.html', body: edited }]);
  assert.deepEqual(await readdir(path.join(games.root, copy.game.id)), ['game.json']);
}));

test('an unlinked completion releases its stage and an unreadable linked completion recovers on retry', t => fixture(async store => {
  const games = gameProjectsFor(store.directory);
  const shelf = fakeShelf();
  games.setShelfClient(shelf.client);
  const input = { ...brief, requestId: 'og-first:completion-failure' };
  const stages = async () => (await readdir(games.root)).filter(name => name.startsWith('.remix-stage-'));
  const link = fs.link, lstat = fs.lstat;
  let performLink = false, inspectionBlocked = false;
  t.mock.method(fs, 'link', async (source, target) => {
    if (!String(target).endsWith('.complete')) return link(source, target);
    if (performLink) {
      await link(source, target);
      inspectionBlocked = true;
    }
    throw new Error('completion link failed');
  });
  t.mock.method(fs, 'lstat', async (file, options) => {
    if (inspectionBlocked && String(file).endsWith('.complete')) throw new Error('completion inspection failed');
    return lstat(file, options);
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });

  await assert.rejects(games.create(input), /completion link failed/);
  assert.deepEqual(await stages(), []);

  performLink = true;
  await assert.rejects(games.create(input), /completion inspection failed/);
  assert.equal((await stages()).length, 1);
  inspectionBlocked = false;
  const { game } = await games.create(input);
  assert.equal(await games.getShelfBinding(game.id), 'p-1');
  assert.equal(shelf.calls.length, 2);
  assert.deepEqual(await stages(), []);
}));

test('a resent first-send conversation create returns the same conversation', () => fixture(async store => {
  const service = new SuperAgentConversations(store);
  const [a, b] = await Promise.all([
    service.create({ engine: 'codex', requestId: 'og-first:chat' }),
    service.create({ engine: 'codex', requestId: 'og-first:chat' }),
  ]);
  assert.equal(a.id, b.id);
  const again = await service.create({ engine: 'codex', requestId: 'og-first:chat' });
  assert.equal(again.id, a.id);
  const other = await service.create({ engine: 'codex' });
  assert.notEqual(other.id, a.id);
  await assert.rejects(service.create({ requestId: '../bad' }));
}));

test('play reads a Shelf game for its creator only and finds it without sign-in on the preview origin', t => fixture(async store => {
  const { ShelfGameSource } = await import('../src/services/shelf-game-source.ts');
  const { diskGameRecords } = await import('../src/services/disk-game-records.ts');
  const owner = { workspaceId: WS_A, userId: USER_1 };
  const dataDir = path.join(store.directory, 'data');
  const games = gameProjectsFor(cloudDataDir(dataDir, owner));
  t.after(() => setGameShelfForTesting(undefined));
  setGameShelfForTesting(fakeShelf().client);
  const { game } = await games.create(brief);
  setGameShelfForTesting(null);
  const disk = await games.create(brief);
  const reads: { projectId: string; path: string }[] = [];
  const shelf = {
    async read(input: { projectId: string; path: string }) {
      reads.push(input);
      if (input.path === 'missing.png') throw Object.assign(new Error('missing'), { code: 'not_found' });
      return { status: 'ok' as const, body: new TextEncoder().encode('<canvas></canvas>'), revision: '7', etag: '"e1"', contentType: 'application/octet-stream' };
    },
  };
  const source = new ShelfGameSource({ games: diskGameRecords(dataDir), shelf, getShelfBinding: (owner, gameId) =>
    gameProjectsFor(cloudDataDir(dataDir, owner)).getShelfBinding(gameId) });
  const auth = owner as never;
  const teammate = { workspaceId: WS_A, userId: USER_2 } as never;
  const other = { workspaceId: WS_B, userId: USER_1 } as never;

  const project = await source.getProject(auth, game.id);
  assert.equal(project?.workspaceId, WS_A);
  assert.equal(project?.ownerUserId, USER_1);
  assert.equal(project?.shelfProjectId, 'p-1');
  assert.equal(await source.getProject(teammate, game.id), null, 'a teammate in the same workspace does not see it');
  assert.equal(await source.resolveEntry(game.id, { auth: teammate }), null);
  assert.equal(await source.readFile(game.id, 'index.html', { auth: teammate }), null);
  assert.equal(await source.getProject(other, game.id), null, 'another workspace does not see it');
  assert.equal(await source.getProject({ workspaceId: '..', userId: USER_1 } as never, game.id), null);
  assert.equal(await source.getProject(auth, disk.game.id), null, 'games without a Shelf project use the data-disk path');
  assert.equal(await source.getProject(auth, '../g-shelf'), null);

  const entry = await source.resolveEntry(game.id);
  assert.equal(entry?.kind, 'project');
  assert.equal(entry?.workspaceId, WS_A);
  assert.equal(entry?.ownerUserId, USER_1);
  assert.equal(entry?.revision, game.updatedAt);

  const file = await source.readFile(game.id, 'index.html');
  assert.equal(file?.mime, 'text/html; charset=utf-8');
  assert.equal(file?.data.toString('utf8'), '<canvas></canvas>');
  assert.deepEqual(reads[0], { projectId: 'p-1', path: 'index.html' });
  assert.equal(await source.readFile(game.id, 'missing.png'), null);
  assert.equal(await source.readFile(disk.game.id, 'index.html'), null);
}));

test('the Shelf client reads the guide variable names and sends the first token of a rotation list', async () => {
  const { mkdtemp, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { createGameShelfClient, shelfAddress, shelfAuthorization } = await import('../gateway/cloud/shelf/client.ts');
  assert.equal(shelfAddress({ SHELF_BASE_URL: ' http://amr-shelf:8080 ' }), 'http://amr-shelf:8080');
  assert.equal(shelfAddress({ SHELF_URL: 'http://old' }), undefined, 'only the guide name is read');
  assert.equal(createGameShelfClient({}), null);
  assert.equal(await shelfAuthorization({ SHELF_SERVICE_TOKEN: ' tok_new , tok_old ' })(), 'Bearer tok_new');
  assert.equal(await shelfAuthorization({ SHELF_SERVICE_TOKEN: ',tok_only' })(), 'Bearer tok_only');
  const dir = await mkdtemp(path.join(tmpdir(), 'shelf-token-'));
  const file = path.join(dir, 'token');
  await writeFile(file, 'tok_file,tok_previous\n');
  assert.equal(await shelfAuthorization({ SHELF_SERVICE_TOKEN_FILE: file, SHELF_SERVICE_TOKEN: 'ignored' })(), 'Bearer tok_file');
  await assert.rejects(shelfAuthorization({ SHELF_SERVICE_TOKEN: ' , ' })(), /not configured/);
});

// File search and preview for a conversation (OPEND-6094): a cloud game's files come from its Shelf project.
test('a conversation lists and opens its game files from Shelf, and the game API lists them too', () => fixture(async store => {
  const { listTaskWorkspaceEntries, openTaskWorkspaceFile, resolveBrowsableRoots, workspaceFileMetadata, GAME_FILES_UNAVAILABLE } =
    await import('../gateway/super-agent-workspace.ts');
  const source = 'export const speed = 3;\n';
  const stored = new Map<string, Buffer>([
    ['index.html', Buffer.from('<canvas></canvas>')],
    ['src/main.js', Buffer.from(source)],
    ['assets/ship.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3])],
  ]);
  const reads: { path: string; range?: string }[] = [];
  let down = false;
  const shelf = fakeShelf();
  Object.assign(shelf.client, {
    async list() {
      if (down) throw Object.assign(new Error('Shelf is unavailable'), { code: 'unavailable' });
      return { revision: '1', entries: [...stored].map(([file, body]) => ({ kind: 'file', path: file, size: body.length, etag: `"${file}"` })) };
    },
    async stat(input: { path: string }) {
      const body = stored.get(input.path);
      return body ? { path: input.path, size: body.length, etag: `"${input.path}"` } : null;
    },
    async read(input: { path: string; range?: string }) {
      reads.push({ path: input.path, ...(input.range ? { range: input.range } : {}) });
      const body = stored.get(input.path);
      if (!body) throw Object.assign(new Error('missing'), { code: 'not_found' });
      const [, start, end] = /^bytes=(\d+)-(\d+)$/.exec(input.range ?? '') ?? [];
      return { status: 'ok' as const, body: start ? body.subarray(Number(start), Number(end) + 1) : body, revision: '1', etag: '"e"' };
    },
  });
  setGameShelfForTesting(shelf.client);
  try {
    const games = gameProjectsFor(store.directory);
    const { game } = await games.create({ ...brief, requestId: 'og-first:files' });
    const service = new SuperAgentConversations(store);
    const chat = await service.create({ initialArtifact: { kind: 'game-project', projectId: game.id, title: game.title } });
    const request = transport(store);
    const query = new URLSearchParams({ chatId: chat.id, query: 'main' });
    const listing = await request(`/motion-api/super-agent/files?${query}`);
    assert.equal(listing.status, 200);
    const { items: found } = await listing.json();
    assert.deepEqual(found.map((item: { filePath: string }) => item.filePath), ['src/main.js']);
    const fileQuery = new URLSearchParams({ chatId: chat.id, rootKey: `game:${game.id}`, path: 'src/main.js', raw: '1' });
    const response = await request(`/motion-api/super-agent/file-content?${fileQuery}`);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), source);

    const roots = await resolveBrowsableRoots(store.directory, chat);
    const gameRoot = roots.find(root => root.key === `game:${game.id}`);
    assert.equal(gameRoot?.shelfProjectId, 'p-1');

    const items = await listTaskWorkspaceEntries(roots, { query: 'main' });
    assert.deepEqual(items.map(item => [item.rootKey, item.filePath, item.sizeBytes]), [[`game:${game.id}`, 'src/main.js', source.length]]);
    const all = await listTaskWorkspaceEntries(roots);
    const listed = all.filter(item => item.rootKey === `game:${game.id}`).map(item => item.filePath);
    assert.ok(listed.includes('src') && listed.includes('assets/ship.png') && listed.includes('index.html'));
    assert.ok(!listed.includes('game.json'), 'the game record on the data disk is not a game file');

    const file = await openTaskWorkspaceFile(roots, `game:${game.id}`, 'src/main.js');
    assert.equal(file.sizeBytes, source.length);
    assert.deepEqual(await workspaceFileMetadata(file), { binary: false, content: source, previewKind: null });
    const chunks: Buffer[] = [];
    for await (const chunk of file.handle.createReadStream({ start: 7, end: 11 })) chunks.push(chunk as Buffer);
    assert.equal(Buffer.concat(chunks).toString(), 'const');
    assert.equal(reads.at(-1)?.range, 'bytes=7-11');
    await file.handle.close();

    await assert.rejects(openTaskWorkspaceFile(roots, `game:${game.id}`, 'src/missing.js'), /FILE_NOT_FOUND/);
    await assert.rejects(openTaskWorkspaceFile(roots, `game:${game.id}`, '../game.json'), /INVALID_FILE_PATH/);
    await assert.rejects(openTaskWorkspaceFile(roots, 'game:someone-elses-game', 'index.html'), /FILE_ROOT_NOT_FOUND/);

    assert.deepEqual(await games.files(game.id), [
      { path: 'assets/ship.png', bytes: 8 }, { path: 'index.html', bytes: 17 }, { path: 'src/main.js', bytes: source.length },
    ]);

    down = true;
    await assert.rejects(listTaskWorkspaceEntries(roots), new RegExp(GAME_FILES_UNAVAILABLE));
    await assert.rejects(games.files(game.id), (error: unknown) => error instanceof GameError && error.status === 503);
  } finally {
    setGameShelfForTesting(undefined);
  }
}));

// A conversation without a game reads what the Agent saved into its outputs project (OPEND-6755).
test('a conversation reads its outputs project as its workspace and by sandbox path, and downloads files', () => fixture(async store => {
  const { openTaskWorkspaceFile, resolveBrowsableRoots } = await import('../gateway/super-agent-workspace.ts');
  const stored = new Map<string, Map<string, Buffer>>([
    ['p-outputs', new Map([['assets/tree.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 1])]])],
  ]);
  const shelf = fakeShelf();
  Object.assign(shelf.client, {
    async list(input: { projectId: string }) {
      const files = stored.get(input.projectId) ?? new Map();
      return { revision: '1', entries: [...files].map(([file, body]) => ({ kind: 'file', path: file, size: body.length, etag: `"${file}"` })) };
    },
    async stat(input: { projectId: string; path: string }) {
      const body = stored.get(input.projectId)?.get(input.path);
      return body ? { path: input.path, size: body.length, etag: `"${input.path}"` } : null;
    },
    async read(input: { projectId: string; path: string }) {
      const body = stored.get(input.projectId)?.get(input.path);
      if (!body) throw Object.assign(new Error('missing'), { code: 'not_found' });
      return { status: 'ok' as const, body, revision: '1', etag: '"e"' };
    },
  });
  setGameShelfForTesting(shelf.client);
  try {
    const games = gameProjectsFor(store.directory);
    const { game } = await games.create({ ...brief, requestId: 'og-first:outputs' });
    stored.set('p-1', new Map([['src/main.js', Buffer.from('main')]]));
    const chat = {
      id: 'chat-outputs', workingDir: undefined, remote: { outputsShelfProjectId: 'p-outputs' },
      artifacts: [{ id: `game:${game.id}`, kind: 'game-project' as const, projectId: game.id, title: game.title }],
    };
    const roots = await resolveBrowsableRoots(store.directory, chat as never);
    assert.equal(roots.find(root => root.key === 'workspace:chat-outputs')?.shelfProjectId, 'p-outputs');

    const byRoot = await openTaskWorkspaceFile(roots, 'workspace:chat-outputs', 'assets/tree.png');
    assert.deepEqual([byRoot.rootKey, byRoot.path, byRoot.sizeBytes], ['workspace:chat-outputs', 'assets/tree.png', 5]);
    await byRoot.handle.close();
    const bySandbox = await openTaskWorkspaceFile(roots, '', '/workspace/projects/_outputs/assets/tree.png');
    assert.deepEqual([bySandbox.rootKey, bySandbox.path], ['workspace:chat-outputs', 'assets/tree.png']);
    await bySandbox.handle.close();
    const gameFile = await openTaskWorkspaceFile(roots, '', `/workspace/projects/${game.id}/src/main.js`);
    assert.deepEqual([gameFile.rootKey, gameFile.path], [`game:${game.id}`, 'src/main.js']);
    await gameFile.handle.close();
    const byRefs = await openTaskWorkspaceFile(roots, '', '/workspace/refs/_outputs/assets/tree.png');
    assert.deepEqual([byRefs.rootKey, byRefs.path], ['workspace:chat-outputs', 'assets/tree.png']);
    await byRefs.handle.close();
    const byOutputsPrefix = await openTaskWorkspaceFile(roots, '', '_outputs/assets/tree.png');
    assert.deepEqual([byOutputsPrefix.rootKey, byOutputsPrefix.path], ['workspace:chat-outputs', 'assets/tree.png']);
    await byOutputsPrefix.handle.close();
    const byDotOutputsPrefix = await openTaskWorkspaceFile(roots, '', './_outputs/assets/tree.png');
    assert.deepEqual([byDotOutputsPrefix.rootKey, byDotOutputsPrefix.path], ['workspace:chat-outputs', 'assets/tree.png']);
    await byDotOutputsPrefix.handle.close();
    await assert.rejects(openTaskWorkspaceFile(roots, '', '_outputs/../secret.png'), /INVALID_FILE_PATH/);
    // A path in both the game and the earlier outputs opens the game's file: the game is what the conversation works on.
    stored.get('p-1')!.set('assets/tree.png', Buffer.from('game tree'));
    const shared = await openTaskWorkspaceFile(roots, '', 'assets/tree.png');
    assert.equal(shared.rootKey, `game:${game.id}`);
    await shared.handle.close();
    const onlyOutputs = await openTaskWorkspaceFile(roots, '', 'assets/tree-only.png').catch(error => (error as Error).message);
    assert.equal(onlyOutputs, 'FILE_NOT_FOUND');
    await assert.rejects(openTaskWorkspaceFile(roots, '', '/workspace/projects/_outputs/../secret.png'), /INVALID_FILE_PATH/);
    await assert.rejects(openTaskWorkspaceFile(roots, '', '/workspace/exports/tree.png'), /INVALID_FILE_PATH/);

    // With only its outputs project to browse, any other absolute path has no root, as before outputs existed.
    const outputsOnly = await resolveBrowsableRoots(store.directory, { ...chat, artifacts: [] } as never);
    assert.deepEqual(outputsOnly.map(root => root.key), ['workspace:chat-outputs']);
    await assert.rejects(openTaskWorkspaceFile(outputsOnly, '', '/workspace/exports/tree.png'), /FILE_ROOT_NOT_FOUND/);
    await assert.rejects(openTaskWorkspaceFile(outputsOnly, '', '/workspace/projects/_outputs/../secret.png'), /FILE_ROOT_NOT_FOUND/);
    const ownFile = await openTaskWorkspaceFile(outputsOnly, '', '/workspace/projects/_outputs/assets/tree.png');
    assert.equal(ownFile.path, 'assets/tree.png');
    await ownFile.handle.close();
    const relative = await openTaskWorkspaceFile(outputsOnly, '', 'assets/tree.png');
    assert.equal(relative.rootKey, 'workspace:chat-outputs');
    await relative.handle.close();

    // Without an outputs project the conversation has no Shelf workspace root.
    const plainRoots = await resolveBrowsableRoots(store.directory, { ...chat, remote: undefined } as never);
    assert.equal(plainRoots.find(root => root.key === 'workspace:chat-outputs'), undefined);

    const service = new SuperAgentConversations(store);
    const stored2 = await service.create({ initialArtifact: { kind: 'game-project', projectId: game.id, title: game.title } });
    const request = transport(store);
    const query = new URLSearchParams({ chatId: stored2.id, rootKey: `game:${game.id}`, path: 'src/main.js', raw: '1', download: '1' });
    const response = await request(`/motion-api/super-agent/file-content?${query}`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-disposition') ?? '', /^attachment; filename="main\.js"/);
    const inline = await request(`/motion-api/super-agent/file-content?${new URLSearchParams({ chatId: stored2.id, rootKey: `game:${game.id}`, path: 'src/main.js', raw: '1' })}`);
    assert.equal(inline.headers.get('content-disposition'), null);
  } finally {
    setGameShelfForTesting(undefined);
  }
}));

test('diskless cloud pods resolve Shelf game and design roots even when no local project directory exists (CTX-05)', () => fixture(async store => {
  const { listTaskWorkspaceEntries, openTaskWorkspaceFile, resolveBrowsableRoots } =
    await import('../gateway/super-agent-workspace.ts');
  const { designProjectsFor } = await import('../design-projects.ts');
  const gameId = 'cloud-game-ctx05';
  const designId = '11111111-1111-4111-8111-111111111111';
  const shelfByProject = new Map<string, Map<string, Buffer>>([
    ['shelf-game-ctx05', new Map<string, Buffer>([
      ['index.html', Buffer.from('<!doctype html><html><body>Game</body></html>')],
      ['a/x.json', Buffer.from('{"branch":"a"}')],
      ['b/x.json', Buffer.from('{"branch":"b"}')],
    ])],
    ['shelf-design-ctx05', new Map<string, Buffer>([
      ['index.html', Buffer.from('<!doctype html><html><body>Design</body></html>')],
    ])],
  ]);
  const shelf = fakeShelf();
  Object.assign(shelf.client, {
    async list(input: { projectId: string }) {
      const files = shelfByProject.get(input.projectId) ?? new Map<string, Buffer>();
      return {
        revision: '42',
        entries: [...files].map(([file, body]) => ({ kind: 'file', path: file, size: body.length, etag: `"${file}"` })),
      };
    },
    async stat(input: { projectId: string; path: string }) {
      const body = shelfByProject.get(input.projectId)?.get(input.path);
      return body ? { path: input.path, size: body.length, etag: `"${input.path}"` } : null;
    },
    async read(input: { projectId: string; path: string; range?: string }) {
      const body = shelfByProject.get(input.projectId)?.get(input.path);
      if (!body) throw Object.assign(new Error('missing'), { code: 'not_found' });
      const [, start, end] = /^bytes=(\d+)-(\d+)$/.exec(input.range ?? '') ?? [];
      return { status: 'ok' as const, body: start ? body.subarray(Number(start), Number(end) + 1) : body, revision: '42', etag: '"e"' };
    },
  });
  const games = gameProjectsFor(store.directory);
  const designs = designProjectsFor(store.directory);
  const originalGameShelfProject = games.shelfProject.bind(games);
  const originalDesignShelfProject = designs.shelfProject.bind(designs);
  games.shelfProject = async (id: string) =>
    id === gameId ? { projectId: 'shelf-game-ctx05' } : originalGameShelfProject(id);
  designs.shelfProject = async (id: string) =>
    id === designId ? 'shelf-design-ctx05' : originalDesignShelfProject(id);
  setGameShelfForTesting(shelf.client);

  try {
    await assert.rejects(fs.stat(path.join(store.directory, 'games', gameId)), { code: 'ENOENT' });
    await assert.rejects(fs.stat(path.join(store.directory, 'design', 'projects', designId)), { code: 'ENOENT' });

    const chat = {
      id: 'chat-diskless-ctx05',
      artifacts: [
        {
          id: `game:${gameId}@42`,
          kind: 'game-project' as const,
          title: 'Diskless Game',
          projectId: gameId,
          url: `/motion-api/games/${gameId}/play/index.html?revision=42`,
          createdAt: 1,
          updatedAt: 2,
        },
        {
          id: `design:${designId}`,
          kind: 'design-project' as const,
          title: 'Diskless Design',
          projectId: designId,
          url: `/motion-api/design/raw/${designId}/index.html`,
          createdAt: 1,
          updatedAt: 2,
        },
      ],
    };

    const roots = await resolveBrowsableRoots(store.directory, chat, undefined, undefined, { allowCustomRoots: false });
    assert.deepEqual(
      roots.map(r => [r.key, r.shelfProjectId]),
      [[`game:${gameId}`, 'shelf-game-ctx05'], [`design:${designId}`, 'shelf-design-ctx05']],
    );

    const entries = await listTaskWorkspaceEntries(roots, { storeDir: store.directory });
    const gameFiles = entries.filter(item => item.rootKey === `game:${gameId}` && item.kind === 'file');
    assert.deepEqual(gameFiles.map(item => item.filePath).sort(), ['a/x.json', 'b/x.json', 'index.html']);

    const xFiles = gameFiles.filter(item => item.title === 'x.json');
    assert.equal(xFiles.length, 2);
    assert.notEqual(xFiles[0]?.id, xFiles[1]?.id);
    assert.deepEqual(xFiles.map(item => item.filePath).sort(), ['a/x.json', 'b/x.json']);

    const designFiles = entries.filter(item => item.rootKey === `design:${designId}` && item.kind === 'file');
    assert.deepEqual(designFiles.map(item => item.filePath), ['index.html']);

    const openedA = await openTaskWorkspaceFile(roots, `game:${gameId}`, 'a/x.json', { storeDir: store.directory });
    const openedB = await openTaskWorkspaceFile(roots, `game:${gameId}`, 'b/x.json', { storeDir: store.directory });
    try {
      assert.equal((await openedA.handle.readFile()).toString('utf8'), '{"branch":"a"}');
      assert.equal((await openedB.handle.readFile()).toString('utf8'), '{"branch":"b"}');
    } finally {
      await openedA.handle.close();
      await openedB.handle.close();
    }
  } finally {
    games.shelfProject = originalGameShelfProject;
    designs.shelfProject = originalDesignShelfProject;
    setGameShelfForTesting(undefined);
  }
}));

test('openTaskWorkspaceFile resolves unique bare filenames under visible Shelf subdirectories and disk assets/ without guessing ambiguous or hidden files', () => fixture(async store => {
  const { openTaskWorkspaceFile } = await import('../gateway/super-agent-workspace.ts');
  const { chatOutputsRootKey } = await import('../gateway/cloud/shelf/outputs.ts');
  const shelfFiles = new Map<string, Buffer>([
    ['README.md', Buffer.from('root readme')],
    ['assets/README.md', Buffer.from('nested readme')],
    ['assets/bf01_hero_poster.png', Buffer.from('hero-png-bytes')],
    ['.build/bf01_hero_poster.png', Buffer.from('hidden-build-copy')],
    ['.components/bf_hero_base.png', Buffer.from('hidden-component-bytes')],
    ['assets/dup.png', Buffer.from('dup-a')],
    ['exports/dup.png', Buffer.from('dup-b')],
  ]);
  const shelf = {
    async list({ projectId }: { projectId: string }) {
      if (projectId !== 'shelf-outputs-1') return { revision: '1', entries: [] };
      return {
        revision: '7',
        entries: [...shelfFiles.entries()].map(([filePath, buf]) => ({
          kind: 'file' as const,
          path: filePath,
          size: buf.length,
          etag: `etag-${filePath}`,
        })),
      };
    },
    async stat({ path: filePath }: { path: string }) {
      const buf = shelfFiles.get(filePath);
      if (!buf) return null;
      return { path: filePath, size: buf.length, etag: `etag-${filePath}` };
    },
    async read({ path: filePath }: { path: string }) {
      const buf = shelfFiles.get(filePath);
      if (!buf) throw Object.assign(new Error('not found'), { code: 'not_found' });
      return { status: 'ok' as const, body: new Uint8Array(buf) };
    },
  } as unknown as ShelfClient;

  setGameShelfForTesting(shelf);
  const diskDir = path.join(store.directory, 'disk-workspace');
  await mkdir(path.join(diskDir, 'assets'), { recursive: true });
  await writeFile(path.join(diskDir, 'assets', 'local_poster.png'), 'disk-poster');
  await writeFile(path.join(diskDir, 'exact.txt'), 'root-exact');
  await writeFile(path.join(diskDir, 'assets', 'exact.txt'), 'assets-shadow');

  const chatId = 'chat-bare-preview';
  const outputsRoot = {
    key: chatOutputsRootKey(chatId),
    label: 'Outputs',
    kind: 'workspace' as const,
    dir: '',
    shelfProjectId: 'shelf-outputs-1',
  };
  const diskRoot = {
    key: 'workspace',
    label: 'Workspace',
    kind: 'workspace' as const,
    dir: diskDir,
  };

  try {
    // Bare filename uniquely resolves to assets/bf01_hero_poster.png while ignoring .build/bf01_hero_poster.png.
    const byExplicitRoot = await openTaskWorkspaceFile([outputsRoot], outputsRoot.key, 'bf01_hero_poster.png', { storeDir: store.directory });
    try {
      assert.equal(byExplicitRoot.path, 'assets/bf01_hero_poster.png');
      assert.equal((await byExplicitRoot.handle.readFile()).toString('utf8'), 'hero-png-bytes');
    } finally {
      await byExplicitRoot.handle.close();
    }

    const byAutoRoot = await openTaskWorkspaceFile([outputsRoot], '', 'bf01_hero_poster.png', { storeDir: store.directory });
    try {
      assert.equal(byAutoRoot.path, 'assets/bf01_hero_poster.png');
    } finally {
      await byAutoRoot.handle.close();
    }

    // Exact root file always wins over nested assets/ file of the same name.
    const rootReadme = await openTaskWorkspaceFile([outputsRoot], '', 'README.md', { storeDir: store.directory });
    try {
      assert.equal(rootReadme.path, 'README.md');
      assert.equal((await rootReadme.handle.readFile()).toString('utf8'), 'root readme');
    } finally {
      await rootReadme.handle.close();
    }

    // Ambiguous bare filename across two visible directories must stay FILE_NOT_FOUND.
    await assert.rejects(
      openTaskWorkspaceFile([outputsRoot], '', 'dup.png', { storeDir: store.directory }),
      /FILE_NOT_FOUND/,
    );

    // Hidden dot-directory files are never resolved via bare filename fallback.
    await assert.rejects(
      openTaskWorkspaceFile([outputsRoot], '', 'bf_hero_base.png', { storeDir: store.directory }),
      /FILE_NOT_FOUND/,
    );

    // Disk root checks exact root first, then assets/<basename>.
    const diskPoster = await openTaskWorkspaceFile([diskRoot], '', 'local_poster.png', { storeDir: store.directory });
    try {
      assert.equal(diskPoster.path, 'assets/local_poster.png');
      assert.equal((await diskPoster.handle.readFile()).toString('utf8'), 'disk-poster');
    } finally {
      await diskPoster.handle.close();
    }
    const diskExact = await openTaskWorkspaceFile([diskRoot], '', 'exact.txt', { storeDir: store.directory });
    try {
      assert.equal(diskExact.path, 'exact.txt');
      assert.equal((await diskExact.handle.readFile()).toString('utf8'), 'root-exact');
    } finally {
      await diskExact.handle.close();
    }
  } finally {
    setGameShelfForTesting(undefined);
  }
}));

test('with PostgreSQL, two replicas with separate disks serve the same Shelf games and creation receipts',
  { skip: !process.env.OPENMOTION_TEST_DATABASE_URL }, async () => {
    const { randomUUID } = await import('node:crypto');
    const { mkdtemp, rm } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { createDbHandle } = await import('../src/db/client.ts');
    const { runMigrations } = await import('../src/db/migrate.ts');
    const { createPgGameStores } = await import('../src/services/game-stores.ts');
    const connectionString = process.env.OPENMOTION_TEST_DATABASE_URL!;
    await runMigrations({ connectionString });
    const handle = createDbHandle({ connectionString });
    const owner = { workspaceId: randomUUID(), userId: randomUUID() };
    const disks = [await mkdtemp(path.join(tmpdir(), 'og-replica-a-')), await mkdtemp(path.join(tmpdir(), 'og-replica-b-'))];
    try {
      await handle.pool.query('INSERT INTO users(id,oidc_sub,display_name) VALUES($1,$2,$2)', [owner.userId, owner.userId]);
      await handle.pool.query('INSERT INTO workspaces(id,slug,name,owner_user_id) VALUES($1,$2,$2,$3)', [owner.workspaceId, owner.workspaceId, owner.userId]);
      const shelf = fakeShelf();
      const [a, b] = await Promise.all(disks.map(async dataDir => {
        const workspace = cloudDataDir(dataDir, owner);
        await mkdir(workspace, { recursive: true });
        const games = new GameProjects(workspace);
        games.setShelfClient(shelf.client, dataDir);
        games.setGameStore(createPgGameStores(handle.db).forOwner(owner));
        return games;
      }));

      const { game } = await a.create({ ...brief, requestId: 'og-first:replicas' });
      const again = await b.create({ ...brief, requestId: 'og-first:replicas' });
      assert.equal(again.game.id, game.id, 'a resend to another replica finds the game');
      assert.equal(shelf.calls.length, 1, 'and creates no second Shelf project');
      await assert.rejects(b.create({ ...brief, prompt: 'Another game', requestId: 'og-first:replicas' }), { status: 409 });
      assert.equal(await b.getShelfBinding(game.id), 'p-1');
      assert.deepEqual((await b.gallery(new URLSearchParams({ category: 'mine' }))).games.map(card => card.id), [game.id]);
      await assert.rejects(readdir(path.join(b.root, game.id)), { code: 'ENOENT' }, 'no game folder is needed on the other disk');

      await b.rename(game.id, 'Renamed on B');
      assert.equal((await a.get(game.id)).title, 'Renamed on B');
      const delivered = await a.recordShelfDelivery(game.id, 'digest-1', true, '2');
      assert.equal(delivered?.deliveredShelfRevision, '2');
      const replica = await b.get(game.id);
      assert.equal(replica.deliveredShelfRevision, '2');
      assert.equal(replica.status, 'draft', 'delivery alone must not bypass validation on another replica');
      await a.status(game.id, 'ready');
      assert.equal((await b.get(game.id)).status, 'ready');

      await b.delete(game.id);
      await assert.rejects(a.get(game.id), { status: 404 });
      await assert.rejects(a.create({ ...brief, requestId: 'og-first:replicas' }), { status: 410 }, 'a deleted game is not created again');
    } finally {
      await handle.close();
      for (const disk of disks) await rm(disk, { recursive: true, force: true });
    }
  });
