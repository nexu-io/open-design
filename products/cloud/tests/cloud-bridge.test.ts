import { LEGACY_API_PREFIX } from '../shared/api-paths.ts';
import { localKitBundle } from '../gateway/game-prop-catalog.ts';
import { GameProjects, gameProjectsFor } from '../game-projects.ts';
import { DesignProjects, designScenarioToV2WorkType } from '../design-projects.ts';
import { mapSuperAgentFeedbackReasonTag, resolveSuperAgentWorkContext, SuperAgentConversations, superAgentConversations } from '../gateway/super-agent.ts';
import { SUPER_AGENT_FEEDBACK_REASONS } from '../shared/super-agent.ts';
import { V2_FEEDBACK_REASON_TAGS } from '../tracking/v2/enums.ts';
import { WorkspaceStore } from '../workspace.ts';
import { WorkUsableMilestoneService } from '../src/services/work-usable-milestones.ts';
import { zip } from '../scripts/zip.mjs';
import type { ShelfClient } from '../gateway/cloud/shelf/client.ts';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it, mock } from 'node:test';
import { createCloudBridge, CloudBridgeConfigError, PILOT_TURN_SCAN_MS, prepareCloudEnvironment, type CloudBridge } from '../gateway/cloud-bridge.ts';
import {
  clearCloudTrackingActorCacheForTests,
  getCloudTrackingBridge,
  installCloudTrackingBridgeHooks,
  runWithCloudTrackingActor,
} from '../gateway/cloud-tracking-context.ts';
import type {
  CloudBridgeFeedbackEvent,
  CloudBridgeWorkCreatedEvent,
  CloudBridgeWorkUsableEvent,
  CloudTrackingBridgeActor,
  CloudTrackingBridgeHooks,
} from '../shared/cloud-tracking-bridge.ts';
import { createMemorySuperAgentClusterHub } from '../src/services/super-agent-cluster.ts';
import { sharedConversations } from './shared-conversations.ts';
import { configuredRemixShelf, shelfRemixFileList, shelfRemixWriter } from '../gateway/cloud/shelf-remix.ts';
import { cloudDataDir } from '../shared/cloud-data-dir.ts';
import { isCloudError } from '../src/contracts/errors.ts';
import { CLIENT_DIRECTORY_REFUSED, clientDirectory } from '../gateway/client-directory.ts';
import { resolveBrowsableRoots } from '../gateway/super-agent-workspace.ts';

const PUBLIC_ORIGIN = 'https://app.example.test';
const WORKSPACE_A = '00000000-0000-4000-8000-00000000000a';
const WORKSPACE_B = '00000000-0000-4000-8000-00000000000b';
const USER_1 = '00000000-0000-4000-8000-000000000001';
const USER_2 = '00000000-0000-4000-8000-000000000002';

describe('cloud bridge environment', () => {
  it('requires explicit Shelf configuration and a real creation receipt', async () => {
    assert.equal(configuredRemixShelf({}), undefined);
    assert.throws(() => configuredRemixShelf({ APP_SHELF_URL: 'http://127.0.0.1' }), /service token/);
    const writer = shelfRemixWriter({ createProject: async () => ({ projectId: 'stub-test', revision: '0' }) }, WORKSPACE_A);
    await assert.rejects(writer({ requestId: 'retry', title: 'Game', files: new Map() }), /persisted project/);
  });

  it('rejects a changing Shelf revision across directory pages', async () => {
    const list = shelfRemixFileList({ list: async ({ cursor }) => cursor
      ? { revision: '2', entries: [] } : { revision: '1', entries: [], nextCursor: 'next' } });
    await assert.rejects(list('project'), { status: 409 });
  });
  it('requires a data directory', () => {
    assert.throws(() => prepareCloudEnvironment({ dataDir: ' ', publicOrigin: PUBLIC_ORIGIN }, {}), CloudBridgeConfigError);
  });

  it('derives the server environment from the cloud configuration, ignoring preset values', () => {
    const env: NodeJS.ProcessEnv = {
      APP_DEPLOYMENT_MODE: 'local',
      APP_PUBLIC_ORIGIN: 'https://other.example',
      APP_DATA_DIR: '/elsewhere',
      APP_SHARED_EDITOR: '1',
    };
    const prepared = prepareCloudEnvironment({ dataDir: '/data', publicOrigin: `${PUBLIC_ORIGIN}/` }, env);
    assert.equal(env.APP_DEPLOYMENT_MODE, 'cloud');
    assert.equal(env.APP_PUBLIC_ORIGIN, PUBLIC_ORIGIN);
    assert.equal(env.APP_DATA_DIR, path.resolve('/data'));
    assert.equal(env.APP_SHARED_EDITOR, '0');
    assert.equal(prepared.dataDir, path.resolve('/data'));
  });
});

describe('cloud bridge requests', () => {
  let dataDir: string;
  let bridge: CloudBridge;
  let server: Server;
  let base: string;

  before(async () => {
    dataDir = await mkdtemp(path.join(os.tmpdir(), 'cloud-bridge-'));
    bridge = await createCloudBridge({ dataDir, publicOrigin: PUBLIC_ORIGIN });
    // Stands in for the cloud API: the workspace and user come from the authenticated session there.
    server = createServer((req, res) => {
      const owner = { workspaceId: String(req.headers['x-test-workspace'] ?? ''), userId: String(req.headers['x-test-user'] ?? USER_1) };
      bridge.handleRequest(req, res, owner).catch(error => {
        res.writeHead(500).end(String(error));
      });
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    await bridge.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(dataDir, { recursive: true, force: true });
  });

  const request = (workspace: string, url: string, init: RequestInit = {}) =>
    fetch(`${base}${url}`, {
      ...init,
      headers: { 'x-test-workspace': workspace, origin: PUBLIC_ORIGIN, ...(init.headers ?? {}) },
    });

  it('runs server.ts in the cloud deployment mode', () => {
    assert.equal(process.env.APP_DEPLOYMENT_MODE, 'cloud');
  });

  it('ends open event streams for a drain while still serving conversation requests (OPEND-6399)', async () => {
    const created = await request(WORKSPACE_A, '/motion-api/super-agent/chats', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(created.status, 200, await created.clone().text());
    const { conversation } = (await created.json()) as { conversation: { id: string } };
    const stream = await request(WORKSPACE_A, `/motion-api/super-agent/chats/${conversation.id}/events`);
    assert.equal(stream.status, 200);
    const body = stream.text();

    bridge.drain();
    await body;

    const list = await request(WORKSPACE_A, '/motion-api/super-agent/chats');
    assert.equal(list.status, 200, 'requests that reach the server during the drain still complete');
  });

  it('keeps conversations of different workspaces apart', async () => {
    const created = await request(WORKSPACE_A, '/motion-api/super-agent/chats', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(created.status, 200, await created.clone().text());
    const { conversation } = (await created.json()) as { conversation: { id: string } };
    assert.ok(conversation.id);

    const listA = await request(WORKSPACE_A, '/motion-api/super-agent/chats');
    assert.equal(listA.status, 200);
    const idsA = ((await listA.json()) as { conversations: Array<{ id: string }> }).conversations.map(chat => chat.id);
    assert.ok(idsA.includes(conversation.id));

    const listB = await request(WORKSPACE_B, '/motion-api/super-agent/chats');
    assert.equal(listB.status, 200);
    const idsB = ((await listB.json()) as { conversations: Array<{ id: string }> }).conversations.map(chat => chat.id);
    assert.ok(!idsB.includes(conversation.id));

    assert.ok(existsSync(cloudDataDir(dataDir, { workspaceId: WORKSPACE_A, userId: USER_1 })));
    assert.ok(existsSync(cloudDataDir(dataDir, { workspaceId: WORKSPACE_B, userId: USER_1 })));
  });

  it('narrows the workspace Motion projects to the caller for an OAuth agent request (OPEND-6781)', async () => {
    const motionDataDir = await mkdtemp(path.join(os.tmpdir(), 'cloud-bridge-motion-'));
    const MINE = '8bc46b25-cc73-497c-9284-db902dc6b67c';
    const TEAMMATE = 'c0f4e6f6-0dd0-4a63-8a5a-2c2a5a0f4d22';
    const listed: Array<{ workspaceId: string; scope?: { restrictToOwnerUserId?: string } }> = [];
    const bridge = await createCloudBridge({
      dataDir: motionDataDir,
      publicOrigin: PUBLIC_ORIGIN,
      motionProjects: {
        find: async () => null,
        // Stands in for the api's lister, which narrows to the same rows in SQL.
        list: async (workspaceId, scope) => {
          listed.push({ workspaceId, ...(scope ? { scope } : {}) });
          const all = [{ id: MINE, title: 'Promo cut' }, { id: TEAMMATE, title: 'Team cut' }];
          return scope?.restrictToOwnerUserId ? all.filter(project => project.id !== TEAMMATE) : all;
        },
      },
    });
    const server = createServer((req, res) => {
      bridge.handleRequest(
        req,
        res,
        { workspaceId: WORKSPACE_A, userId: USER_1 },
        undefined,
        undefined,
        { oauthRestricted: req.headers['x-test-oauth'] === '1' },
      ).catch(error => res.writeHead(500).end(String(error)));
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const motionBase = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const listMotion = async (oauthRestricted: boolean) => {
      const response = await fetch(`${motionBase}/cloud-api/super-agent/resources?kind=motion-project`, {
        headers: { origin: PUBLIC_ORIGIN, ...(oauthRestricted ? { 'x-test-oauth': '1' } : {}) },
      });
      assert.equal(response.status, 200, await response.clone().text());
      const { items } = (await response.json()) as { items: Array<{ id: string }> };
      return items.map(item => item.id);
    };
    try {
      assert.deepEqual(await listMotion(false), [MINE, TEAMMATE], 'a signed-in browser session sees the workspace projects');
      assert.deepEqual(listed.at(-1), { workspaceId: WORKSPACE_A }, 'and asks the lister without a scope');

      assert.deepEqual(await listMotion(true), [MINE], 'an OAuth agent token sees only its own person\'s projects');
      assert.deepEqual(
        listed.at(-1),
        { workspaceId: WORKSPACE_A, scope: { restrictToOwnerUserId: USER_1 } },
        'the request passes its owner down to the lister',
      );

      assert.deepEqual((await listMotion(false)).length, 2, 'a scope does not outlive its request');
    } finally {
      await bridge.close();
      await new Promise<void>(resolve => server.close(() => resolve()));
      await rm(motionDataDir, { recursive: true, force: true });
    }
  });

  it('keeps two people in the same workspace apart', async () => {
    const asUser = (userId: string, url: string, init: RequestInit = {}) =>
      request(WORKSPACE_A, url, { ...init, headers: { 'x-test-user': userId, ...(init.headers ?? {}) } });
    const created = await asUser(USER_1, '/cloud-api/super-agent/chats', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(created.status, 200, await created.clone().text());
    const { conversation } = (await created.json()) as { conversation: { id: string } };

    const mine = await asUser(USER_1, `/cloud-api/super-agent/chats/${conversation.id}`);
    assert.equal(mine.status, 200);
    const list = await asUser(USER_2, '/cloud-api/super-agent/chats');
    assert.equal(list.status, 200);
    const ids = ((await list.json()) as { conversations: Array<{ id: string }> }).conversations.map(chat => chat.id);
    assert.ok(!ids.includes(conversation.id), 'a teammate does not see the conversation in the list');
    const catalogRequest = {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ conversationId: conversation.id, query: 'tiles', dimension: '2d' }),
    };
    const catalog = await asUser(USER_1, '/motion-api/model-catalog/open', catalogRequest);
    assert.equal(catalog.status, 200, await catalog.clone().text());
    const { artifact } = await catalog.json();
    assert.equal(artifact.kind, 'model-catalog');
    assert.equal(artifact.catalogDimension, '2d');
    assert.equal(artifact.catalogQuery, 'tiles');
    assert.equal((await asUser(USER_2, '/cloud-api/model-catalog/open', catalogRequest)).status, 404);
    const theirs = await asUser(USER_2, `/cloud-api/super-agent/chats/${conversation.id}`);
    assert.notEqual(theirs.status, 200, 'a teammate cannot open the conversation by its ID');
    const turn = await asUser(USER_2, `/cloud-api/super-agent/chats/${conversation.id}/turn`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'hello', requestId: 'r-teammate' }),
    });
    assert.notEqual(turn.status, 200, 'a teammate cannot send to the conversation');
    const delByTeammate = await asUser(USER_2, `/cloud-api/super-agent/chats/${conversation.id}`, {
      method: 'DELETE',
    });
    assert.equal(delByTeammate.status, 404, 'a teammate cannot delete another user conversation');
    const delByOtherWorkspace = await request(WORKSPACE_B, `/cloud-api/super-agent/chats/${conversation.id}`, {
      method: 'DELETE',
      headers: { 'x-test-user': USER_2 },
    });
    assert.equal(delByOtherWorkspace.status, 404, 'another workspace cannot delete a private conversation');
    assert.equal(
      (await asUser(USER_1, `/cloud-api/super-agent/chats/${conversation.id}`)).status,
      200,
      'owner conversation remains intact after cross-user and cross-workspace DELETE attempts',
    );
    assert.ok(existsSync(cloudDataDir(dataDir, { workspaceId: WORKSPACE_A, userId: USER_2 })));

    const made = await asUser(USER_1, '/cloud-api/games', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: 'A small space racer', genre: 'racing', style: 'pixel', setting: 'space', multiplayer: false }),
    });
    assert.equal(made.status, 201, await made.clone().text());
    const { game } = (await made.json()) as { game: { id: string } };
    const gamesOf = async (userId: string) =>
      ((await (await asUser(userId, '/cloud-api/games')).json()) as { games: Array<{ id: string }> }).games.map(item => item.id);
    assert.ok((await gamesOf(USER_1)).includes(game.id));
    assert.ok(!(await gamesOf(USER_2)).includes(game.id), 'a teammate does not see the game in My games');
    for (const prefix of ['/cloud-api/games', `${LEGACY_API_PREFIX}/games`]) {
      for (const user of [USER_1, USER_2]) {
        const response = await asUser(user, prefix + '?locale=fr&view=cards');
        assert.match(response.headers.get('cache-control') ?? '', /no-store/);
        const { games } = await response.json() as { games: Array<{ id: string }> };
        assert.equal(games.some(item => item.id === game.id), user === USER_1);
      }
    }
    const trials = await asUser(USER_1, '/cloud-api/games/random-trial', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seed: 'owned-trial', limit: 1, excludeIds: [], reactions: {} }),
    });
    assert.equal(trials.status, 200, await trials.clone().text());
    const trial = await trials.json();
    assert.equal(trial.items.length, 1);
    assert.notEqual(trial.items[0].id, game.id, 'a fresh draft is not playable');
    assert.equal((await asUser(USER_1, `/cloud-api/games/${game.id}/files`)).status, 200);
    for (const url of [`/cloud-api/games/${game.id}/card`, `/cloud-api/games/${game.id}/files`]) {
      assert.equal((await asUser(USER_2, url)).status, 404, `${url} for a teammate`);
    }
  });

  it('previews the bundled catalog and imports immutable palette variants into the owner’s Shelf game', async () => {
    const owner = { workspaceId: WORKSPACE_B, userId: USER_2 };
    const call = (url: string, data?: object, user = USER_2) => request(WORKSPACE_B, url, {
      method: data ? 'POST' : 'GET', headers: { 'x-test-user': user, 'content-type': 'application/json' },
      ...(data ? { body: JSON.stringify(data) } : {}),
    });
    const page = await call('/cloud-api/model-catalog/search?q=opengame-kits');
    assert.equal(page.status, 200);
    const { models, nextCursor } = await page.json();
    assert.equal(models.length, 24);
    assert.equal(typeof nextCursor, 'string');
    const next = await call('/cloud-api/model-catalog/search?q=opengame-kits&cursor=' + encodeURIComponent(nextCursor));
    assert.equal(next.status, 200);
    const tail = await next.json();
    assert.equal(tail.nextCursor, null);
    const all = [...models, ...tail.models];
    assert.equal(all.length, 42);
    assert.equal(new Set(all.map(model => model.id)).size, 42);
    for (const model of all) {
      const png = await call(model.thumbnailUrl);
      assert.equal(png.headers.get('content-type'), 'image/png');
      assert.equal(Buffer.from(await png.arrayBuffer()).subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    }
    assert.equal((await call('/cloud-api/model-catalog/kit-preview/vehicles/missing.png')).status, 404);

    let head = 1;
    const files = new Map<string, Buffer>();
    const shelf = {
      async createProject() { return { projectId: 'props-project', revision: 'r1' }; },
      async getRevision() { return { revision: 'r' + head }; },
      async read({ path }: { path: string }) {
        const body = files.get(path);
        if (!body) throw Object.assign(new Error('File not found'), { code: 'not_found' });
        return { status: 'ok', revision: 'r' + head, body };
      },
      async commit(input: { projectId: string; baseRevision: string; puts: { path: string; body: Buffer }[] }) {
        assert.equal(input.projectId, 'props-project');
        assert.equal(input.baseRevision, 'r' + head);
        assert.equal(input.puts.length, 2);
        for (const file of input.puts) files.set(file.path, file.body);
        return { revision: 'r' + ++head };
      },
    };
    const games = gameProjectsFor(cloudDataDir(dataDir, owner));
    games.setShelfClient(shelf as unknown as ShelfClient, dataDir);
    const created = await call('/motion-api/games', { prompt: 'A racing game', multiplayer: false });
    assert.equal(created.status, 201, await created.clone().text());
    const { game } = await created.json();
    const catalogId = 'opengame-kits:characters/scout_drone';
    const data = { gameId: game.id, catalogId, palette: 'glacier' };
    const endpoint = '/motion-api/model-catalog/import';
    assert.equal((await call(endpoint, data, USER_1)).status, 404);
    assert.equal((await call(endpoint, { ...data, palette: 'unknown' })).status, 400);
    assert.equal((await call(endpoint, { ...data, catalogId: 'polyhaven:chair' })).status, 400);
    assert.equal(head, 1);
    const response = await call(endpoint, data);
    assert.equal(response.status, 200, await response.clone().text());
    const imported = await response.json();
    assert.equal(imported.revision, 'r2');
    assert.ok(imported.semanticSlots.includes('primary'));
    assert.equal(JSON.parse(files.get(imported.provenancePath)!.toString()).palette, 'glacier');
    const body = files.get(imported.path)!;
    const playable = await call('/cloud-api/games/' + game.id + '/play/' + imported.path);
    assert.equal(playable.status, 200);
    assert.deepEqual(Buffer.from(await playable.arrayBuffer()), body);
    const original = await localKitBundle(catalogId);
    const source = original.contents.get(original.name)!;
    const json = (buf: Buffer) => JSON.parse(buf.toString('utf8', 20, 20 + buf.readUInt32LE(12)));
    const primary = (buf: Buffer) => json(buf).materials.find((m: { name: string }) => m.name === 'primary').pbrMetallicRoughness.baseColorFactor;
    assert.notDeepEqual(primary(source), primary(body));
    assert.equal(body.readUInt32LE(8), body.length);
    assert.deepEqual(body.subarray(20 + body.readUInt32LE(12)), source.subarray(20 + source.readUInt32LE(12)));
    assert.deepEqual(await bridge.importGameProp(owner, game.id, catalogId, 'glacier'), imported);
    assert.equal(head, 2);
    const other = await call(endpoint, { ...data, palette: 'ember' });
    assert.notEqual((await other.json()).path, imported.path);
    assert.equal(head, 3);
    files.set(imported.path, Buffer.from('edited'));
    assert.equal((await call(endpoint, data)).status, 409);
    assert.equal(head, 3);
  });

  it('serves the game catalog and the Agent runtime directory', async () => {
    const games = await request(WORKSPACE_A, '/motion-api/games');
    assert.equal(games.status, 200, await games.clone().text());
    const runtimes = await request(WORKSPACE_A, '/motion-api/agent-runtimes');
    assert.equal(runtimes.status, 200, await runtimes.clone().text());
    const directory = (await runtimes.json()) as { deploymentMode: string; localDirectAvailable: boolean; runtimes: Array<{ id: string; status: string }> };
    assert.equal(directory.deploymentMode, 'cloud');
    assert.equal(directory.localDirectAvailable, false);
    // Only Pilot is offered; it is offline here because no Pilot address is configured.
    assert.deepEqual(directory.runtimes.map(runtime => [runtime.id, runtime.status]), [['service:pilot', 'offline']]);
  });

  it('requires a receipt in the caller’s own store for a Shelf binding', async () => {
    const owner = { workspaceId: WORKSPACE_A, userId: USER_1 };
    const teammate = { ...owner, userId: USER_2 };
    const gameId = 'unverified-shelf';
    const metadata = JSON.stringify({ id: gameId, source: 'mine', shelfProjectId: 'unverified-project' });

    const legacyDir = path.join(dataDir, 'ws', WORKSPACE_A, 'games', gameId);
    await mkdir(legacyDir, { recursive: true });
    await writeFile(path.join(legacyDir, 'game.json'), metadata);
    assert.equal((await request(WORKSPACE_A, `/cloud-api/games/${gameId}/card`)).status, 404);
    await assert.rejects(bridge.getShelfBinding(owner, gameId), { status: 404 });

    const personDir = path.join(cloudDataDir(dataDir, owner), 'games', gameId);
    await mkdir(personDir, { recursive: true });
    await writeFile(path.join(personDir, 'game.json'), metadata);
    await assert.rejects(bridge.getShelfBinding(owner, gameId), { status: 409 });
    await assert.rejects(bridge.getShelfBinding(teammate, gameId), { status: 404 });
  });

  it('serves the Agent directories under the cloud-api prefix and closes local Agent changes', async () => {
    const runtimes = await request(WORKSPACE_A, '/cloud-api/agent-runtimes');
    assert.equal(runtimes.status, 200, await runtimes.clone().text());
    assert.equal(((await runtimes.json()) as { deploymentMode: string }).deploymentMode, 'cloud');

    const agents = await request(WORKSPACE_A, '/cloud-api/settings/agents');
    assert.equal(agents.status, 200, await agents.clone().text());
    assert.deepEqual(await agents.json(), { agents: [], default: null });

    for (const [method, url] of [
      ['PUT', '/cloud-api/agent-runtimes/default'],
      ['POST', '/cloud-api/agent-runtimes/bridge/tokens'],
      ['POST', '/cloud-api/settings/agents/check'],
      ['POST', '/motion-api/agent-runtimes/services'],
    ] as const) {
      const res = await request(WORKSPACE_A, url, { method, headers: { 'content-type': 'application/json' }, body: '{}' });
      assert.equal(res.status, 403, `${method} ${url}`);
      assert.equal(((await res.json()) as { code: string }).code, 'RUNTIME_NOT_AVAILABLE');
    }
  });

  it('checks the runtime and the cloud model before a turn starts', async () => {
    const created = await request(WORKSPACE_A, '/cloud-api/super-agent/chats', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    const { conversation } = (await created.json()) as { conversation: { id: string } };
    const turn = (body: Record<string, unknown>) => request(WORKSPACE_A, `/cloud-api/super-agent/chats/${conversation.id}/turn`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'Make a game', ...body }),
    });

    const bridge = await turn({ requestId: 'turn-bridge', runtimeId: 'bridge:machine' });
    assert.equal(bridge.status, 403);
    assert.equal(((await bridge.json()) as { code: string }).code, 'RUNTIME_NOT_AVAILABLE');

    const warn = console.warn;
    console.warn = () => {};
    try {
      const noModels = await turn({ requestId: 'turn-no-models', model: 'default' });
      assert.equal(noModels.status, 503);
      assert.equal(((await noModels.json()) as { code: string }).code, 'CLOUD_MODELS_UNAVAILABLE');
    } finally {
      console.warn = warn;
    }
  });

  it('accepts writes when a proxy rewrote the Host header', async () => {
    // fetch() does not let callers set Host, so send this one with node:http.
    const status = await new Promise<number>((resolve, reject) => {
      const req = httpRequest(`${base}/motion-api/super-agent/chats`, {
        method: 'POST',
        headers: {
          host: 'api.internal:4173',
          origin: PUBLIC_ORIGIN,
          'content-type': 'application/json',
          'x-test-workspace': WORKSPACE_A,
        },
      }, res => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      req.on('error', reject);
      req.end('{}');
    });
    assert.equal(status, 200);
  });

  it('refuses folders on the server that the browser names', async () => {
    const refused = async (res: Response) => {
      assert.equal(res.status, 400, await res.clone().text());
      assert.equal(((await res.json()) as { error: string }).error, CLIENT_DIRECTORY_REFUSED);
    };
    const json = { method: 'POST', headers: { 'content-type': 'application/json' } };
    await refused(await request(WORKSPACE_A, '/cloud-api/super-agent/chats', { ...json, body: JSON.stringify({ workingDir: os.tmpdir() }) }));
    await refused(await request(WORKSPACE_A, `/cloud-api/super-agent/files?workingDir=${encodeURIComponent(os.tmpdir())}`));
    await refused(await request(WORKSPACE_A, `/cloud-api/super-agent/file-content?workingDir=${encodeURIComponent('/etc')}&path=hosts`));

    // Without a conversation there is nothing to search: the server's own directory is not offered.
    const list = await request(WORKSPACE_A, '/cloud-api/super-agent/files');
    assert.equal(list.status, 200);
    assert.deepEqual(((await list.json()) as { items: unknown[] }).items, []);
    for (const query of ['path=/etc/hosts', 'path=../../etc/hosts', `rootKey=${encodeURIComponent('custom:/etc')}&path=hosts`]) {
      const res = await request(WORKSPACE_A, `/cloud-api/super-agent/file-content?${query}`);
      assert.ok([400, 404].includes(res.status), `${query} -> ${res.status}`);
    }

    // A working directory saved before the cloud refused them is not read either.
    const roots = await resolveBrowsableRoots(dataDir, { id: 'chat-old', workingDir: os.tmpdir(), artifacts: [] });
    assert.ok(roots.every(root => root.kind !== 'custom'), JSON.stringify(roots));
    assert.equal(clientDirectory('  '), '');
    assert.throws(() => clientDirectory('/srv'), new RegExp(CLIENT_DIRECTORY_REFUSED));
    assert.equal(clientDirectory(' /srv ', { APP_DEPLOYMENT_MODE: 'local' }), '/srv');
  });

  it('rejects a workspace or user id that is not a UUID', async () => {
    const res = await request('../escape', '/motion-api/super-agent/chats');
    assert.equal(res.status, 400);
    assert.equal(((await res.json()) as { code: string }).code, 'INVALID_WORKSPACE');
    assert.ok(!existsSync(path.join(dataDir, 'escape')));

    const badUser = await request(WORKSPACE_A, '/motion-api/super-agent/chats', { headers: { 'x-test-user': '../../escape' } });
    assert.equal(badUser.status, 400);
    assert.ok(!existsSync(path.join(dataDir, 'ws', 'escape')));
  });
});

describe('cloud bridge pickup of cloud turns', () => {
  it('at startup revokes a kept Pilot grant whose conversation is gone once its turn would have ended, with the session it was issued under', async () => {
    const dataDir = await mkdtemp(path.join(os.tmpdir(), 'cloud-bridge-grants-'));
    const chatId = '00000000-0000-4000-8000-0000000000c1';
    const grant = { id: 'grant-orphan', token: `amr-grant-${'o'.repeat(43)}`, actor: 'actor', workspace: 'workspace', expires: '9999-01-01T00:00:00Z' };
    const grantFile = path.join(cloudDataDir(dataDir, { workspaceId: WORKSPACE_A, userId: USER_1 }), 'super-agent', 'pilot-grants', `${chatId}.json`);
    await mkdir(path.dirname(grantFile), { recursive: true });
    // Saved longer ago than a turn may run, so the turn cannot still be running in another process.
    await writeFile(grantFile, JSON.stringify({ requestId: `og-turn:${chatId}:req-1`, sessionKey: 'session-hash', grant, savedAt: 0 }));
    const revoked: string[] = [];
    const sessions: string[] = [];
    const amrPilotAuth = {
      revokePilotGrant: async ({ id }: { id: string }) => { revoked.push(id); },
    } as unknown as NonNullable<Parameters<typeof createCloudBridge>[0]['amrPilotAuth']>;
    const bridge = await createCloudBridge({
      dataDir,
      publicOrigin: PUBLIC_ORIGIN,
      amrPilotAuth,
      pilotSession: key => {
        sessions.push(key);
        return { key, readIdentity: async () => ({ actor: 'actor', workspace: 'workspace' }) };
      },
    });
    try {
      for (const deadline = Date.now() + 10_000; Date.now() < deadline && existsSync(grantFile); ) await new Promise(resolve => setTimeout(resolve, 10));
      assert.equal(existsSync(grantFile), false, 'the grant file is removed');
      assert.deepEqual(revoked, ['grant-orphan']);
      assert.deepEqual(sessions, ['session-hash']);
    } finally {
      await bridge.close();
      await rm(dataDir, { recursive: true, force: true });
    }
  });

  it('stops picking up other servers\' turns once draining, before it closes (OPEND-6399)', async () => {
    const dataDir = await mkdtemp(path.join(os.tmpdir(), 'cloud-bridge-drain-scan-'));
    let scans = 0;
    let grantReads = 0;
    const turns = {
      listDetached: async () => { scans += 1; return []; },
      forOwner: () => ({ readGrant: async () => { grantReads += 1; return null; } }),
    } as unknown as NonNullable<Parameters<typeof createCloudBridge>[0]['turns']>;
    const amrPilotAuth = { revokePilotGrant: async () => {} } as unknown as NonNullable<Parameters<typeof createCloudBridge>[0]['amrPilotAuth']>;
    const hub = createMemorySuperAgentClusterHub();
    const otherServer = hub.replica('pod-b');
    const owner = { workspaceId: WORKSPACE_A, userId: USER_1 };
    mock.timers.enable({ apis: ['setInterval'] });
    let bridge: Awaited<ReturnType<typeof createCloudBridge>> | undefined;
    try {
      bridge = await createCloudBridge({
        dataDir, publicOrigin: PUBLIC_ORIGIN, amrPilotAuth, turns, cluster: hub.replica('pod-a'),
        pilotSession: key => ({ key, readIdentity: async () => ({ actor: 'actor', workspace: 'workspace' }) }),
      });
      for (let i = 0; i < 100 && scans < 1; i += 1) await new Promise(resolve => setImmediate(resolve));
      assert.equal(scans, 1, 'turns are picked up at startup');
      for (let i = 0; i < 20; i += 1) await new Promise(resolve => setImmediate(resolve));
      mock.timers.tick(PILOT_TURN_SCAN_MS);
      for (let i = 0; i < 100 && scans < 2; i += 1) await new Promise(resolve => setImmediate(resolve));
      assert.equal(scans, 2, 'and on every scan interval');
      for (let i = 0; i < 20; i += 1) await new Promise(resolve => setImmediate(resolve));
      await otherServer.publishTurnDetached(owner, 'chat-before-drain');
      const deadline = Date.now() + 2_000;
      while (grantReads < 1 && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
      assert.equal(grantReads, 1, 'a turn another server hands over is picked up');
      bridge.drain();
      mock.timers.tick(PILOT_TURN_SCAN_MS * 3);
      await otherServer.publishTurnDetached(owner, 'chat-during-drain');
      for (let i = 0; i < 20; i += 1) await new Promise(resolve => setImmediate(resolve));
      assert.equal(scans, 2, 'no turn is picked up while the server drains');
      assert.equal(grantReads, 1, 'nor one another server hands over');
    } finally {
      mock.timers.reset();
      await bridge?.close();
      await otherServer.close();
      await rm(dataDir, { recursive: true, force: true });
    }
  });

  it('answers conversation requests with 503 SHUTTING_DOWN only once closed', async () => {
    const dataDir = await mkdtemp(path.join(os.tmpdir(), 'cloud-bridge-closed-'));
    const bridge = await createCloudBridge({ dataDir, publicOrigin: PUBLIC_ORIGIN });
    const server = createServer((req, res) => {
      bridge.handleRequest(req, res, { workspaceId: WORKSPACE_A, userId: USER_1 }).catch(error => res.writeHead(500).end(String(error)));
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/motion-api/super-agent/chats`;
    try {
      bridge.drain();
      assert.equal((await fetch(url, { headers: { origin: PUBLIC_ORIGIN } })).status, 200);
      await bridge.close();
      const closed = await fetch(url, { headers: { origin: PUBLIC_ORIGIN } });
      assert.equal(closed.status, 503);
      assert.deepEqual(await closed.json(), { code: 'SHUTTING_DOWN' });
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
      await rm(dataDir, { recursive: true, force: true });
    }
  });

  it('answers the turn check with a retryable 503 while shutting down, not "ended" (OPEND-6432)', async () => {
    const dataDir = await mkdtemp(path.join(os.tmpdir(), 'cloud-bridge-closing-'));
    const bridge = await createCloudBridge({ dataDir, publicOrigin: PUBLIC_ORIGIN });
    try {
      await bridge.close();
      const claims = { workspaceId: WORKSPACE_A, userId: USER_1, gameId: 'game-1', chatId: 'chat-1', turnId: 'og-turn:chat-1:req-1' };
      await assert.rejects(bridge.isPilotTurnActive(claims), (error: unknown) => {
        assert.ok(isCloudError(error));
        assert.equal(error.status, 503);
        return true;
      });
    } finally {
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});

describe('cloud data directory keys', () => {
  it('names a person\'s directory by its path under the data disk, and any other directory by its name', async () => {
    const { cloudDataDir, dataDirKey } = await import('../shared/cloud-data-dir.ts');
    const owner = { workspaceId: WORKSPACE_A, userId: USER_1 };
    assert.equal(dataDirKey(cloudDataDir('/data', owner), '/data'), `ws/${WORKSPACE_A}/u/${USER_1}`);
    assert.notEqual(
      dataDirKey(cloudDataDir('/data', owner), '/data'),
      dataDirKey(cloudDataDir('/data', { workspaceId: WORKSPACE_B, userId: USER_1 }), '/data'),
      'the same person in two workspaces gets two keys',
    );
    assert.equal(dataDirKey('/example/OpenDesign', undefined), 'OpenDesign');
    assert.equal(dataDirKey('/elsewhere/store', '/data'), 'store');
  });
});

describe('cloud bridge multi-replica HTTP & session coordination (OPEND-6159)', () => {
  it('streams cross-replica conversation updates over HTTP SSE and broadcasts stopPilotSession across pods', async () => {
    const dataDirA = await mkdtemp(path.join(os.tmpdir(), 'cloud-bridge-pod-a-'));
    const dataDirB = await mkdtemp(path.join(os.tmpdir(), 'cloud-bridge-pod-b-'));
    const hub = createMemorySuperAgentClusterHub();
    const conversations = sharedConversations();
    const owner = { workspaceId: WORKSPACE_A, userId: USER_1 };
    const bridgeA = await createCloudBridge({
      dataDir: dataDirA,
      publicOrigin: PUBLIC_ORIGIN,
      conversations: { forOwner: () => conversations.replica('pod-a') },
      cluster: hub.replica('pod-a'),
    });
    const bridgeB = await createCloudBridge({
      dataDir: dataDirB,
      publicOrigin: PUBLIC_ORIGIN,
      conversations: { forOwner: () => conversations.replica('pod-b') },
      cluster: hub.replica('pod-b'),
    });

    const makeServer = (bridge: CloudBridge) =>
      createServer((req, res) => {
        bridge.handleRequest(req, res, owner, {
          key: String(req.headers['x-test-session'] ?? 'sess-1'),
          readIdentity: async () => ({ actor: 'actor', workspace: 'workspace' }),
        }).catch(error => {
          res.writeHead(500).end(String(error));
        });
      });

    const serverA = makeServer(bridgeA);
    const serverB = makeServer(bridgeB);
    await Promise.all([
      new Promise<void>(resolve => serverA.listen(0, '127.0.0.1', resolve)),
      new Promise<void>(resolve => serverB.listen(0, '127.0.0.1', resolve)),
    ]);
    const baseA = `http://127.0.0.1:${(serverA.address() as AddressInfo).port}`;
    const baseB = `http://127.0.0.1:${(serverB.address() as AddressInfo).port}`;

    try {
      // Create conversation on Pod A.
      const createRes = await fetch(`${baseA}/cloud-api/super-agent/chats`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: PUBLIC_ORIGIN },
        body: '{}',
      });
      assert.equal(createRes.status, 200);
      const { conversation } = (await createRes.json()) as { conversation: { id: string } };

      // Subscribe to HTTP SSE `/events` on Pod B while writes happen on Pod A.
      const sseController = new AbortController();
      const sseRes = await fetch(`${baseB}/cloud-api/super-agent/chats/${conversation.id}/events`, {
        headers: { origin: PUBLIC_ORIGIN },
        signal: sseController.signal,
      });
      assert.equal(sseRes.status, 200);
      const reader = sseRes.body!.getReader();
      const decoder = new TextDecoder();
      let sseBuffer = '';
      const firstChunk = await reader.read();
      sseBuffer += decoder.decode(firstChunk.value, { stream: true });
      assert.ok(sseBuffer.includes('event: chat'), 'initial SSE snapshot received from Pod B');

      // Rename conversation via HTTP PATCH on Pod A -> Pod B's open SSE stream receives the update immediately.
      const patchRes = await fetch(`${baseA}/cloud-api/super-agent/chats/${conversation.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', origin: PUBLIC_ORIGIN },
        body: JSON.stringify({ title: 'Cross-Pod Shooter' }),
      });
      assert.equal(patchRes.status, 200);

      while (!sseBuffer.includes('Cross-Pod Shooter')) {
        const chunk = await Promise.race([
          reader.read(),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Timed out waiting for cross-Pod SSE update')), 2000)),
        ]);
        if (chunk.done) break;
        sseBuffer += decoder.decode(chunk.value, { stream: true });
      }
      assert.ok(sseBuffer.includes('Cross-Pod Shooter'));
      sseController.abort();

      // Broadcast session revocation from Pod B -> observed on Pod A's cluster bus.
      const revokedOnA: string[] = [];
      const observerA = hub.replica('observer-a');
      const unsubObserver = await observerA.subscribeSessionRevoked(key => revokedOnA.push(key));
      await bridgeB.stopPilotSession('sess-logout-from-b');
      assert.deepEqual(revokedOnA, ['sess-logout-from-b']);
      await unsubObserver();
      await observerA.close();
    } finally {
      await bridgeA.close();
      await bridgeB.close();
      await Promise.all([
        new Promise<void>(resolve => serverA.close(() => resolve())),
        new Promise<void>(resolve => serverB.close(() => resolve())),
      ]);
      await rm(dataDirA, { recursive: true, force: true });
      await rm(dataDirB, { recursive: true, force: true });
    }
  });

  it('Round 5 Fix 5: cold replica resolves and caches tracking actor on turn-detached failover (OPEND-6159)', async () => {
    const dataDirB = await mkdtemp(path.join(os.tmpdir(), 'cloud-bridge-failover-b-'));
    const hub = createMemorySuperAgentClusterHub();
    const owner = { workspaceId: WORKSPACE_A, userId: USER_1 };
    const chatId = '00000000-0000-4000-8000-0000000000f5';
    const resolvedActor: CloudTrackingBridgeActor = {
      accountId: 'acct_failover_cold_pod',
      externalWorkspaceId: 'ws_ext_failover_cold_pod',
      workspaceType: 'team',
      email: 'failover@example.test',
      caller: 'user',
    };
    const resolverCalls: Array<{ workspaceId: string; userId: string }> = [];
    const noopHooks: CloudTrackingBridgeHooks = {
      onWorkCreated: () => {},
      onWorkUsableReached: async () => {},
      onTurnStarted: async () => ({ isWorkUsableBeforeTurn: false }),
      onTurnFinished: () => {},
      onFeedbackSubmitted: () => {},
    };

    clearCloudTrackingActorCacheForTests();
    const bridgeB = await createCloudBridge({
      dataDir: dataDirB,
      publicOrigin: PUBLIC_ORIGIN,
      cluster: hub.replica('pod-b'),
      amrPilotAuth: {
        revokePilotGrant: async () => {},
      } as unknown as NonNullable<Parameters<typeof createCloudBridge>[0]['amrPilotAuth']>,
      pilotSession: (key) => ({
        key,
        readIdentity: async () => ({ actor: 'actor', workspace: 'workspace' }),
      }),
      trackingHooks: noopHooks,
      resolveTrackingActor: async (targetOwner) => {
        resolverCalls.push(targetOwner);
        return resolvedActor;
      },
    });
    const podA = hub.replica('pod-a');
    try {
      const ownerDirB = cloudDataDir(dataDirB, owner);
      assert.equal(getCloudTrackingBridge(ownerDirB), null, 'cold pod starts without cached owner tracking actor');

      // Pod A shuts down and broadcasts turn-detached; cold Pod B picks it up via resumeDetachedOwnerTurn.
      await podA.forOwner(owner).publishTurnDetached(chatId);
      for (const deadline = Date.now() + 10_000; Date.now() < deadline && !getCloudTrackingBridge(ownerDirB); ) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }

      assert.equal(resolverCalls.length, 1, 'cold pod must resolve owner tracking actor on turn-detached failover');
      assert.deepEqual(resolverCalls[0], owner);
      const recovered = getCloudTrackingBridge(ownerDirB);
      assert.ok(recovered, 'cold pod must remember recovered owner tracking actor for store directory');
      assert.deepEqual(recovered.actor, resolvedActor);
    } finally {
      await podA.close();
      await bridgeB.close();
      installCloudTrackingBridgeHooks(null);
      clearCloudTrackingActorCacheForTests();
      await rm(dataDirB, { recursive: true, force: true });
    }
  });

  it('cold replica resolves tracking actor on callGameTool, createGame, createDesign, and refreshGameDelivery', async () => {
    const dataDirCold = await mkdtemp(path.join(os.tmpdir(), 'cloud-bridge-cold-tools-'));
    const owner = { workspaceId: WORKSPACE_A, userId: USER_1 };
    const resolvedActor: CloudTrackingBridgeActor = {
      accountId: 'acct_cold_pilot_tools',
      externalWorkspaceId: 'ws_ext_cold_pilot',
      workspaceType: 'personal',
      email: 'pilot@example.test',
      caller: 'user',
    };
    let resolverCount = 0;
    const noopHooks: CloudTrackingBridgeHooks = {
      onWorkCreated: () => {},
      onWorkUsableReached: async () => {},
      onTurnStarted: async () => ({ isWorkUsableBeforeTurn: false }),
      onTurnFinished: () => {},
      onFeedbackSubmitted: () => {},
    };

    clearCloudTrackingActorCacheForTests();
    const bridge = await createCloudBridge({
      dataDir: dataDirCold,
      publicOrigin: PUBLIC_ORIGIN,
      trackingHooks: noopHooks,
      resolveTrackingActor: async () => {
        resolverCount += 1;
        return resolvedActor;
      },
    });
    try {
      const ownerDir = cloudDataDir(dataDirCold, owner);
      const claims = {
        workspaceId: owner.workspaceId,
        userId: owner.userId,
        chatId: 'chat-cold-1',
        turnId: 'turn-cold-1',
        generation: 0,
      };

      // Each Pilot call on a cold replica resolves and caches the base user tracking actor without polluting it with Pilot turn metadata
      assert.equal(getCloudTrackingBridge(ownerDir), null);
      await assert.rejects(() => bridge.createGame(claims, { action: 'create', requestId: 'r1' }), /unavailable|not configured/i);
      assert.equal(resolverCount, 1);
      const cached = getCloudTrackingBridge(ownerDir);
      assert.ok(cached);
      assert.equal(cached.actor.caller, 'user');
      assert.equal(cached.actor.chatId, undefined);
      assert.equal(cached.actor.turnId, undefined);

      // Clear cache and verify createDesign, callGameTool, and refreshGameDelivery each resolve on cold replica
      clearCloudTrackingActorCacheForTests();
      await assert.rejects(() => bridge.createDesign(claims, { requestId: 'r2', scenario: 'deck' }), /unavailable|not configured/i);
      assert.equal(resolverCount, 2);

      clearCloudTrackingActorCacheForTests();
      await assert.rejects(
        () => bridge.callGameTool(claims, { gameId: 'g1', name: 'openmotion_game_get', args: {}, write: false, revisions: {} }),
        /unavailable/i,
      );
      assert.equal(resolverCount, 3);

      clearCloudTrackingActorCacheForTests();
      await assert.rejects(() => bridge.refreshGameDelivery(owner, 'missing-game-id'), /Cannot refresh|not found/i);
      assert.equal(resolverCount, 4);
    } finally {
      await bridge.close();
      installCloudTrackingBridgeHooks(null);
      clearCloudTrackingActorCacheForTests();
      await rm(dataDirCold, { recursive: true, force: true });
    }
  });

  it('tracks game shelf delivery, design project lifecycle, work_type resolution, and session feedback persistence', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'om-v2-bridge-coverage-'));
    const createdEvents: Array<{ actor: CloudTrackingBridgeActor; event: CloudBridgeWorkCreatedEvent }> = [];
    const usableEvents: Array<{ actor: CloudTrackingBridgeActor; event: CloudBridgeWorkUsableEvent }> = [];
    const feedbackEvents: Array<{ actor: CloudTrackingBridgeActor; event: CloudBridgeFeedbackEvent }> = [];
    const milestones = new WorkUsableMilestoneService();

    installCloudTrackingBridgeHooks({
      onWorkCreated(actor, event) {
        createdEvents.push({ actor, event });
      },
      async onWorkUsableReached(actor, event) {
        const res = await milestones.recordUsableReached({
          workId: event.workId,
          workType: event.workType,
          dedupKey: event.dedupKey,
          verification: event.verification,
          hasManualEdit: event.hasManualEdit,
          chatId: event.chatId ?? null,
          turnId: event.turnId ?? null,
          workCreatedAt: event.workCreatedAt ?? null,
        });
        if (res.inserted) {
          usableEvents.push({ actor, event });
        }
      },
      async onTurnStarted() {
        return { isWorkUsableBeforeTurn: false };
      },
      onTurnFinished() {},
      onFeedbackSubmitted(actor, event) {
        feedbackEvents.push({ actor, event });
      },
    });

    try {
      const pilotActor: CloudTrackingBridgeActor = {
        accountId: 'usr_pilot_1',
        externalWorkspaceId: 'ws_pilot_1',
        workspaceType: 'personal',
        caller: 'own_agent',
        chatId: 'chat_pilot_1',
        turnId: 'turn_pilot_1',
      };

      // 1. DesignProjects create / duplicate / importZip / recordAgentChange
      const designs = new DesignProjects(tmpDir);
      assert.equal(designScenarioToV2WorkType('deck'), 'ppt');
      assert.equal(designScenarioToV2WorkType('web-clone'), 'website');
      assert.equal(designScenarioToV2WorkType('prototype'), 'prototype');
      assert.equal(designScenarioToV2WorkType('mobile-app'), 'prototype');
      assert.equal(designScenarioToV2WorkType('live-artifact'), 'prototype');
      assert.equal(designScenarioToV2WorkType('document'), 'design');

      const createdDeck = await runWithCloudTrackingActor(pilotActor, tmpDir, () =>
        designs.create({ requestId: 'req-design-1', scenario: 'deck', title: 'Pitch Deck' }),
      );
      const duplicatedDeck = await runWithCloudTrackingActor(pilotActor, tmpDir, () =>
        designs.duplicate(createdDeck.id, { requestId: 'req-design-dup-1' }),
      );
      const zipBuf = zip([
        { name: 'index.html', data: Buffer.from('<!doctype html><html><body><h1>Imported</h1></body></html>') },
      ]);
      const importedList = await runWithCloudTrackingActor(pilotActor, tmpDir, () =>
        designs.importZip(zipBuf, { titleHint: 'Imported Landing' }),
      );
      assert.equal(importedList.length, 1);

      await writeFile(
        path.join(designs.projectDir(createdDeck.id), 'index.html'),
        '<!doctype html><html><body><h1>Slide 1 Updated</h1></body></html>',
      );
      const recorded = await runWithCloudTrackingActor(pilotActor, tmpDir, () =>
        designs.recordAgentChange(createdDeck.id, '', { chatId: 'chat_pilot_1', turnId: 'turn_pilot_1' }),
      );
      assert.ok(recorded.version);

      // 2. SuperAgent work_type resolution prioritizes scenario and specific intents before generic design
      assert.deepEqual(
        resolveSuperAgentWorkContext({
          latestArtifact: { kind: 'design-project', scenario: 'deck' },
          intent: 'design',
        }),
        { workType: 'ppt', studio: 'design' },
      );
      assert.deepEqual(
        resolveSuperAgentWorkContext({
          latestArtifact: { kind: 'design-project', scenario: 'web-clone' },
          intent: 'design',
        }),
        { workType: 'website', studio: 'design' },
      );
      assert.deepEqual(
        resolveSuperAgentWorkContext({
          latestArtifact: { kind: 'design-project', scenario: 'mobile-app' },
          intent: 'design',
        }),
        { workType: 'prototype', studio: 'design' },
      );
      assert.deepEqual(
        resolveSuperAgentWorkContext({
          latestDesignId: 'design-no-scenario',
          intent: 'website',
        }),
        { workType: 'website', studio: 'design' },
      );
      assert.deepEqual(
        resolveSuperAgentWorkContext({
          latestDesignId: 'design-no-scenario',
          intent: 'slides',
        }),
        { workType: 'ppt', studio: 'design' },
      );
      assert.deepEqual(
        resolveSuperAgentWorkContext({
          latestDesignId: 'design-no-scenario',
          intent: 'prototype',
        }),
        { workType: 'prototype', studio: 'design' },
      );

      // No-work consultations must keep `workType: 'none'` (orthogonal to entry `studio`).
      assert.deepEqual(
        resolveSuperAgentWorkContext({ intent: 'game' }),
        { workType: 'none', studio: 'game' },
      );
      assert.deepEqual(
        resolveSuperAgentWorkContext({ intent: 'chat' }),
        { workType: 'none', studio: 'super_agent' },
      );
      assert.deepEqual(
        resolveSuperAgentWorkContext({ intent: 'design' }),
        { workType: 'none', studio: 'design' },
      );
      assert.deepEqual(
        resolveSuperAgentWorkContext({ latestGameId: 'game-123', intent: 'game' }),
        { workType: 'game', studio: 'game' },
      );

      // Exhaustive SuperAgent feedback reason mapping: every UI reason maps accurately to v2 tags.
      assert.equal(mapSuperAgentFeedbackReasonTag('game_missed_request'), 'did_not_follow_instructions');
      assert.equal(mapSuperAgentFeedbackReasonTag('missed_request'), 'did_not_follow_instructions');
      assert.equal(mapSuperAgentFeedbackReasonTag('game_fun'), 'great_quality');
      assert.equal(mapSuperAgentFeedbackReasonTag('game_great_visuals'), 'great_quality');
      assert.equal(mapSuperAgentFeedbackReasonTag('game_smooth_controls'), 'great_quality');
      assert.equal(mapSuperAgentFeedbackReasonTag('game_matches_request'), 'fast_and_accurate');
      assert.equal(mapSuperAgentFeedbackReasonTag('game_not_fun'), 'game_gameplay_boring');
      assert.equal(mapSuperAgentFeedbackReasonTag('game_weak_visuals'), 'poor_visual_quality');
      assert.equal(mapSuperAgentFeedbackReasonTag('game_clunky_controls'), 'game_controls_broken');
      const allowedFeedbackTags = new Set<string>(V2_FEEDBACK_REASON_TAGS);
      for (const reason of SUPER_AGENT_FEEDBACK_REASONS) {
        const mapped = mapSuperAgentFeedbackReasonTag(reason);
        assert.ok(allowedFeedbackTags.has(mapped), `${reason} mapped to valid V2FeedbackReasonTag (${mapped})`);
        assert.notEqual(mapped, 'other', `${reason} must not collapse to 'other'`);
      }

      // 3. GameProjects.recordShelfDelivery emits work_usable_reached and dedups repeats; remix uses actor caller
      const games = new GameProjects(tmpDir);
      const fakeShelfClient = {
        createProject: async () => ({ projectId: 'shelf-p-1', revision: 'rev-0' }),
        ensureProject: async () => ({ projectId: 'shelf-p-1', created: true }),
        commit: async () => ({ revision: 'rev-0' }),
        getRevision: async () => ({ revision: 'rev-1' }),
        list: async () => ({ revision: 'rev-1', files: [] }),
        stat: async () => null,
        read: async () => ({ status: 'not_found' as const }),
      };
      games.setShelfClient(fakeShelfClient as never, tmpDir);
      const createdGame = await runWithCloudTrackingActor(pilotActor, tmpDir, () =>
        games.create({ prompt: 'Arcade test', genre: null, style: null, setting: null, multiplayer: false }, 'Arcade Test'),
      );
      await runWithCloudTrackingActor(pilotActor, tmpDir, () =>
        games.recordShelfDelivery(createdGame.game.id, 'digest-rev-1', true, 'rev-1', 'playable-digest-1'),
      );
      await runWithCloudTrackingActor(pilotActor, tmpDir, () =>
        games.recordShelfDelivery(createdGame.game.id, 'digest-rev-1', true, 'rev-1', 'playable-digest-1'),
      );
      const localGamesDir = path.join(tmpDir, 'local-games');
      const localGames = new GameProjects(localGamesDir);
      const sourceGame = await runWithCloudTrackingActor(pilotActor, localGamesDir, () =>
        localGames.create({ prompt: 'Base game', genre: null, style: null, setting: null, multiplayer: false }, 'Base Game'),
      );
      const remixedGame = await runWithCloudTrackingActor(pilotActor, localGamesDir, () =>
        localGames.remix(sourceGame.game.id, {}),
      );
      assert.ok(remixedGame.game.id);

      // 4. SuperAgent session-level feedback (!turnId) persists to disk and emits scene='work'
      const store = new WorkspaceStore(tmpDir);
      const conversations = superAgentConversations(store);
      const chat = await conversations.create({ title: 'Feedback Chat', intent: 'design' });
      const userActor: CloudTrackingBridgeActor = {
        accountId: 'usr_fb_1',
        externalWorkspaceId: 'ws_fb_1',
        workspaceType: 'personal',
        caller: 'user',
      };
      const fbResult = await runWithCloudTrackingActor(userActor, tmpDir, () =>
        conversations.recordFeedback({
          chatId: chat.id,
          rating: 'positive',
          reasons: ['low_quality'],
          note: 'Loved the layout overall!',
          includeLogs: false,
        }),
      );
      const writtenFb = JSON.parse(await readFile(fbResult.filePath, 'utf8')) as { note: string; rating: string };
      assert.equal(writtenFb.note, 'Loved the layout overall!');
      assert.equal(writtenFb.rating, 'positive');

      await new Promise((resolve) => setTimeout(resolve, 25));

      const designCreated = createdEvents.filter((e) => e.event.studio === 'design');
      assert.equal(designCreated.length, 3);
      assert.equal(designCreated[0]?.event.workType, 'ppt');
      assert.equal(designCreated[0]?.event.createMode, 'brief');
      assert.equal(designCreated[0]?.event.caller, 'own_agent');
      assert.equal(designCreated[0]?.event.chatId, 'chat_pilot_1');
      assert.equal(designCreated[1]?.event.createMode, 'remix');
      assert.equal(designCreated[1]?.event.sourceWorkId, createdDeck.id);
      assert.equal(designCreated[1]?.event.workId, duplicatedDeck.id);
      assert.equal(designCreated[2]?.event.createMode, 'import');

      // Design work_usable_reached is emitted only after all 3 server-verified gates pass in
      // deliverPilotDesigns() / DesignProjects.verify(), never prematurely in recordAgentChange().
      const designUsable = usableEvents.filter((e) => e.event.studio === 'design');
      assert.equal(designUsable.length, 0);

      const gameUsable = usableEvents.filter((e) => e.event.studio === 'game');
      assert.equal(gameUsable.length, 1);
      assert.equal(gameUsable[0]?.event.workId, createdGame.game.id);
      assert.equal(gameUsable[0]?.event.dedupKey, 'shelf:rev-1');
      assert.equal(gameUsable[0]?.event.chatId, 'chat_pilot_1');
      assert.equal(gameUsable[0]?.event.turnId, 'turn_pilot_1');

      const remixCreated = createdEvents.find(
        (e) => e.event.studio === 'game' && e.event.workId === remixedGame.game.id,
      );
      assert.ok(remixCreated);
      assert.equal(remixCreated.event.createMode, 'remix');
      assert.equal(remixCreated.event.caller, 'own_agent');
      assert.equal(remixCreated.event.chatId, 'chat_pilot_1');

      assert.equal(feedbackEvents.length, 1);
      assert.equal(feedbackEvents[0]?.event.feedbackScene, 'work');
      assert.equal(feedbackEvents[0]?.event.action, 'rate');
      assert.equal(feedbackEvents[0]?.event.rating, 'positive');
      assert.deepEqual(feedbackEvents[0]?.event.reasonTags, ['poor_visual_quality']);
      assert.equal(feedbackEvents[0]?.event.note, 'Loved the layout overall!');
      assert.equal(feedbackEvents[0]?.event.chatId, chat.id);

      // Disk feedback persistence must never break when tracking hook rejects
      installCloudTrackingBridgeHooks({
        onWorkCreated() {},
        onWorkUsableReached() {},
        async onTurnStarted() {
          return { isWorkUsableBeforeTurn: false };
        },
        onTurnFinished() {},
        async onFeedbackSubmitted() {
          throw new Error('simulated pg feedback failure');
        },
      });
      const resilientFb = await runWithCloudTrackingActor(userActor, tmpDir, () =>
        conversations.recordFeedback({
          chatId: chat.id,
          rating: 'negative',
          note: 'Still saved to disk',
          includeLogs: false,
        }),
      );
      const resilientJson = JSON.parse(await readFile(resilientFb.filePath, 'utf8')) as { note: string; rating: string };
      assert.equal(resilientJson.note, 'Still saved to disk');
      assert.equal(resilientJson.rating, 'negative');
    } finally {
      installCloudTrackingBridgeHooks(null);
      clearCloudTrackingActorCacheForTests();
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('sanitizes unexpected storage errors in readChatUploadBytes without leaking internal details (OPEND-8595)', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'cloud-bridge-upload-err-'));
    const bridge = await createCloudBridge({ dataDir: tmpDir, publicOrigin: PUBLIC_ORIGIN });
    const readSpy = mock.method(
      SuperAgentConversations.prototype,
      'readChatUploadBytes',
      async () => {
        throw new Error('EACCES: permission denied, open /var/lib/internal-secret-bucket/uploads/u-1');
      },
    );
    try {
      await assert.rejects(
        () =>
          bridge.readChatUploadBytes(
            {
              workspaceId: WORKSPACE_A,
              userId: USER_1,
              chatId: 'chat-safe-1',
              turnId: 'turn-safe-1',
            },
            { uploadId: 'upload-1' },
          ),
        (err: unknown) => {
          assert.ok(isCloudError(err));
          assert.equal(err.code, 'STORAGE_ERROR');
          assert.equal(err.status, 503);
          assert.equal(err.message, 'Failed to read chat upload from storage.');
          assert.doesNotMatch(err.message, /internal-secret-bucket|EACCES|\/var\/lib/);
          return true;
        },
      );
    } finally {
      readSpy.mock.restore();
      await bridge.close();
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('preserves templateId lineage on DesignProjects.duplicate and nested GameProjects.remix without polluting blank remixes', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'og-bridge-lineage-'));
    const createdEvents: Array<{ actor: CloudTrackingBridgeActor; event: CloudBridgeWorkCreatedEvent }> = [];

    installCloudTrackingBridgeHooks({
      onWorkCreated(actor, event) {
        createdEvents.push({ actor, event });
      },
      onWorkUsableReached() {},
      async onTurnStarted() {
        return { isWorkUsableBeforeTurn: false };
      },
      onTurnFinished() {},
      onFeedbackSubmitted() {},
    });

    try {
      const actor: CloudTrackingBridgeActor = {
        accountId: 'usr_lineage_1',
        externalWorkspaceId: 'ws_lineage_1',
        workspaceType: 'personal',
        caller: 'user',
      };

      // 1. DesignProjects: create from template -> duplicate preserves templateId
      const designs = new DesignProjects(tmpDir);
      const fromTemplate = await runWithCloudTrackingActor(actor, tmpDir, () =>
        designs.create({ requestId: 'req-design-tpl-1', templateId: 'dashboard' }),
      );
      const duplicatedFromTemplate = await runWithCloudTrackingActor(actor, tmpDir, () =>
        designs.duplicate(fromTemplate.id, { requestId: 'req-design-tpl-dup-1' }),
      );

      // 2. GameProjects: remix template -> remix user game -> remix nested user game (preserves root templateId)
      //    vs remix blank user game (leaves templateId undefined)
      const gamesDir = path.join(tmpDir, 'games');
      const templatesDir = path.join(tmpDir, 'templates');
      const tplDir = path.join(templatesDir, 'ace-archer-3d');
      await mkdir(tplDir, { recursive: true });
      await writeFile(
        path.join(tplDir, 'game.json'),
        JSON.stringify({
          id: 'ace-archer-3d',
          title: 'Ace Archer 3D',
          description: 'Archery template',
          genre: 'casual',
          style: '3d',
          setting: 'fantasy',
          orientation: 'landscape',
          multiplayer: false,
          maxPlayers: 1,
          status: 'published',
          cover: null,
          source: 'template',
          controls: 'Click to shoot',
        }),
      );
      await writeFile(path.join(tplDir, 'index.html'), '<!doctype html><html><body><canvas></canvas></body></html>');

      const games = new GameProjects(gamesDir, templatesDir);
      // Mixed-case template request normalizes to canonical catalog ID across first-gen and descendant remixes.
      const firstRemix = await runWithCloudTrackingActor(actor, gamesDir, () =>
        games.remix('ACE-ARCHER-3D', {}),
      );
      const secondRemix = await runWithCloudTrackingActor(actor, gamesDir, () =>
        games.remix(firstRemix.game.id, {}),
      );
      // Even after the intermediate ancestor is deleted, persisted rootTemplateId survives on further remixes.
      await rm(path.join(gamesDir, firstRemix.game.id), { recursive: true, force: true });
      const thirdRemix = await runWithCloudTrackingActor(actor, gamesDir, () =>
        games.remix(secondRemix.game.id, {}),
      );
      // cleanScaffold directly from a catalog template emits blank/brief with no templateId.
      const cleanFromTemplate = await runWithCloudTrackingActor(actor, gamesDir, () =>
        games.remix('ace-archer-3d', { cleanScaffold: true }),
      );
      const blankGame = await runWithCloudTrackingActor(actor, gamesDir, () =>
        games.create({ prompt: 'Blank arcade', genre: null, style: null, setting: null, multiplayer: false }, 'Blank Arcade'),
      );
      const blankRemix = await runWithCloudTrackingActor(actor, gamesDir, () =>
        games.remix(blankGame.game.id, {}),
      );

      await new Promise((resolve) => setTimeout(resolve, 25));

      const byWorkId = new Map(createdEvents.map((e) => [e.event.workId, e.event]));

      const designDupEvt = byWorkId.get(duplicatedFromTemplate.id);
      assert.ok(designDupEvt);
      assert.equal(designDupEvt.createMode, 'remix');
      assert.equal(designDupEvt.sourceWorkId, fromTemplate.id);
      assert.equal(designDupEvt.templateId, 'dashboard');

      const gameFirstEvt = byWorkId.get(firstRemix.game.id);
      assert.ok(gameFirstEvt);
      assert.equal(gameFirstEvt.createMode, 'template');
      assert.equal(gameFirstEvt.templateId, 'ace-archer-3d');
      assert.equal(firstRemix.game.rootTemplateId, 'ace-archer-3d');

      const gameSecondEvt = byWorkId.get(secondRemix.game.id);
      assert.ok(gameSecondEvt);
      assert.equal(gameSecondEvt.createMode, 'remix');
      assert.equal(gameSecondEvt.sourceWorkId, firstRemix.game.id);
      assert.equal(gameSecondEvt.templateId, 'ace-archer-3d');
      assert.equal(secondRemix.game.rootTemplateId, 'ace-archer-3d');

      const gameThirdEvt = byWorkId.get(thirdRemix.game.id);
      assert.ok(gameThirdEvt);
      assert.equal(gameThirdEvt.createMode, 'remix');
      assert.equal(gameThirdEvt.sourceWorkId, secondRemix.game.id);
      assert.equal(gameThirdEvt.templateId, 'ace-archer-3d');

      const cleanEvt = byWorkId.get(cleanFromTemplate.game.id);
      assert.ok(cleanEvt);
      assert.equal(cleanEvt.createMode, 'blank');
      assert.equal(cleanEvt.templateId, undefined);
      assert.equal(cleanEvt.sourceWorkId, undefined);
      assert.equal(cleanFromTemplate.game.rootTemplateId, undefined);

      const gameBlankRemixEvt = byWorkId.get(blankRemix.game.id);
      assert.ok(gameBlankRemixEvt);
      assert.equal(gameBlankRemixEvt.createMode, 'remix');
      assert.equal(gameBlankRemixEvt.sourceWorkId, blankGame.game.id);
      assert.equal(gameBlankRemixEvt.templateId, undefined);
    } finally {
      installCloudTrackingBridgeHooks(null);
      clearCloudTrackingActorCacheForTests();
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
