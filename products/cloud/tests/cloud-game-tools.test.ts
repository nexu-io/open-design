// Cloud game tools (OPEND-6188): the Pilot turn check behind the per-turn MCP token, and game tools that run
// against exactly the Shelf revision Pilot committed before the call, only on the games the conversation mounts
// (OPEND-6489).
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import sharp from 'sharp';
import { analyzeImageFrame, forgetGameProjects, GameError, gameProjectsFor } from '../game-projects.ts';
import { GAME_RECEIPT_CONFLICT, type GameReceiptRecord, type GameStore, type StoredGameRecord } from '../src/contracts/game-store.ts';
import { withProcessLock } from '../shared/process-lock.ts';
import { designProjectsFor, diskDesignRecords } from '../design-projects.ts';
import { shelfDesignFiles } from '../gateway/cloud/shelf/design-files.ts';
import { createCloudGameTools, type CloudGameToolCall, type CloudGameTools } from '../gateway/cloud/game-tools.ts';
import { checkPilotDelivery } from '../gateway/cloud/pilot/delivery.ts';
import { PilotSessionError, type PilotProjectMount } from '../gateway/cloud/pilot/sessions.ts';
import type { ChatProjectRecord, ChatProjectStores } from '../src/contracts/agent-chat-projects.ts';
import { loadShelfSdk, setGameShelfForTesting, type ShelfClient } from '../gateway/cloud/shelf/client.ts';
import { setLibraryAccess, type LibraryIndexInput } from '../gateway/cloud/shelf/library-index.ts';
import { superAgentConversations } from '../gateway/super-agent.ts';
import { cloudDataDir, type CloudDataOwner } from '../shared/cloud-data-dir.ts';
import { WorkspaceStore } from '../workspace.ts';
import { issuePilotTurnTokens } from '../src/auth/pilot-turn-grants.ts';
import { InMemoryAuthStore } from '../src/auth/store.ts';
import { parseConfig } from '../src/infra/config.ts';
import { createMcpHttpRoutes, InMemoryMcpSessionStore, McpToolDispatcher } from '../src/mcp/index.ts';

const OWNER: CloudDataOwner = { workspaceId: '00000000-0000-4000-8000-00000000000a', userId: '00000000-0000-4000-8000-000000000001' };
const LOCAL_OWNER: CloudDataOwner = { workspaceId: '00000000-0000-4000-8000-00000000000b', userId: '00000000-0000-4000-8000-000000000002' };
const WAIT_MS = 25;
const CHAT_ID = '00000000-0000-4000-8000-0000000000c1';
const WRITE_TOOLS = new Set(['set_status', 'update_meta', 'publish', 'capture_cover']);

/** Conversation project records kept in memory, keyed by owner and conversation. */
function memoryChatProjects() {
  const records = new Map<string, ChatProjectRecord[]>();
  const stores: ChatProjectStores = {
    forOwner: owner => {
      const key = (chatId: string) => `${owner.workspaceId}/${owner.userId}/${chatId}`;
      return {
        list: async chatId => [...(records.get(key(chatId)) ?? [])],
        add: async (chatId, project) => {
          const list = records.get(key(chatId)) ?? [];
          const existing = list.find(item => item.studio === project.studio && item.projectId === project.projectId);
          if (existing) return existing;
          const record = { ...project, addedAt: Date.now() };
          records.set(key(chatId), [...list, record]);
          return record;
        },
      };
    },
  };
  return stores;
}

/** A game tool call for one game, with the single-project revision header. */
function gameCall(gameId: string, name: string, args: Record<string, unknown>, revision: string): CloudGameToolCall {
  return { gameId, name, args, write: WRITE_TOOLS.has(name.replace(/^openmotion_game_/, '')), revisions: { single: revision } };
}

/** A Shelf stand-in with numbered revisions; reads and listings at a revision see exactly that revision. */
function fakeShelf() {
  const { ShelfError } = loadShelfSdk();
  const projects = new Map<string, Array<Map<string, Buffer>>>();
  const commitRequests = new Map<string, { revision: string; files: [] }>();
  const revisionWaits: Array<{ atLeast?: string; waitMs?: number }> = [];
  let commits = 0;
  const revisionsOf = (projectId: string) => {
    const revisions = projects.get(projectId);
    if (!revisions) throw new ShelfError('not_found', 'project not found', { status: 404 });
    return revisions;
  };
  const at = (projectId: string, revision?: string) => {
    const revisions = revisionsOf(projectId);
    const index = revision === undefined ? revisions.length - 1 : Number(/^r(\d+)$/.exec(revision)?.[1] ?? NaN) - 1;
    const files = revisions[index];
    if (!files) throw new ShelfError('not_found', 'revision not found', { status: 404 });
    return { revision: `r${index + 1}`, files };
  };
  const client = {
    async createProject(input: { requestId: string; files?: Array<{ path: string; body: Uint8Array | string }> }) {
      const projectId = `p-${projects.size + 1}`;
      projects.set(projectId, [new Map((input.files ?? []).map(file => [file.path, Buffer.from(file.body)]))]);
      return { projectId, revision: 'r1' };
    },
    async getRevision(input: { projectId: string; atLeast?: string; waitMs?: number }) {
      revisionWaits.push({ atLeast: input.atLeast, waitMs: input.waitMs });
      // Like Shelf after the wait: the latest revision, which may still be older than the one asked for.
      return { revision: at(input.projectId).revision };
    },
    async list(input: { projectId: string; revision?: string; prefix?: string }) {
      const { revision, files } = at(input.projectId, input.revision);
      const entries = [...files].filter(([name]) => !input.prefix || name.startsWith(input.prefix))
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([name, body]) => ({ kind: 'file' as const, path: name, size: body.length, etag: `${revision}:${name}` }));
      return { revision, entries };
    },
    async read(input: { projectId: string; path: string; revision?: string }) {
      const { revision, files } = at(input.projectId, input.revision);
      const body = files.get(input.path);
      if (!body) throw new ShelfError('not_found', 'file not found', { status: 404 });
      return { status: 'ok' as const, body: new Uint8Array(body), revision, etag: `${revision}:${input.path}` };
    },
    async stat(input: { projectId: string; path: string; revision?: string }) {
      const { revision, files } = at(input.projectId, input.revision);
      const body = files.get(input.path);
      return body ? { path: input.path, size: body.length, etag: `${revision}:${input.path}` } : null;
    },
    async commit(input: {
      projectId: string;
      requestId: string;
      baseRevision?: string;
      puts?: Array<{ path: string; body: Uint8Array | string }>;
      deletes?: string[];
    }) {
      const seen = commitRequests.get(input.requestId);
      if (seen) return seen;
      const revisions = revisionsOf(input.projectId);
      const current = at(input.projectId);
      if (input.baseRevision !== undefined && current.revision !== input.baseRevision) {
        throw new ShelfError('conflict', `baseRevision ${input.baseRevision} !== ${current.revision}`, { status: 409 });
      }
      const next = new Map(current.files);
      for (const del of input.deletes ?? []) next.delete(del);
      for (const file of input.puts ?? []) next.set(file.path, Buffer.from(file.body));
      revisions.push(next);
      commits += 1;
      const result = { revision: `r${revisions.length}`, files: [] as [] };
      commitRequests.set(input.requestId, result);
      return result;
    },
  } as unknown as ShelfClient;
  /** What the Agent's sandbox does through Pilot: a new revision with these files. */
  const commit = (projectId: string, files: Record<string, string | Buffer>) => {
    const revisions = revisionsOf(projectId);
    revisions.push(new Map(Object.entries(files).map(([name, body]) => [name, Buffer.from(body)])));
    commits += 1;
    return `r${revisions.length}`;
  };
  return { client, commit, revisionWaits, commits: () => commits, snapshot: at };
}

/** A canvas game whose square moves right while `d` is held. */
const playableHtml = `<!doctype html><html><body style="margin:0;background:#0f172a">
<canvas id="game" width="1280" height="720" style="width:1280px;height:720px"></canvas>
<script src="./main.js"></script></body></html>`;
const playableMain = `const g = document.getElementById('game').getContext('2d');
let x = 200, held = false;
addEventListener('keydown', e => { if (e.key === 'd') held = true; });
addEventListener('keyup', e => { if (e.key === 'd') held = false; });
function frame() {
  if (held) x += 8;
  g.fillStyle = '#0f172a'; g.fillRect(0, 0, 1280, 720);
  g.fillStyle = '#38bdf8'; g.fillRect(x, 220, 240, 240);
  g.fillStyle = '#facc15'; g.fillRect(60, 60, 120, 60);
  requestAnimationFrame(frame);
}
frame();
`;
const brokenHtml = '<!doctype html><html><body><canvas id="game"></canvas><script src="./missing.js"></script></body></html>';

/** The start of a PNG file: enough for the cover size check, which reads only the IHDR dimensions. */
function pngHeader(width: number, height: number) {
  const bytes = Buffer.alloc(33);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(bytes);
  bytes.writeUInt32BE(13, 8);
  bytes.write('IHDR', 12, 'ascii');
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}

/** A complete PNG built from a per-row RGB pixel painter. */
function buildPng(width: number, height: number, paintRow: (row: Buffer, y: number) => void) {
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'ascii');
    let crc = ~0;
    for (const byte of Buffer.concat([head.subarray(4), data])) {
      crc ^= byte;
      for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(~crc >>> 0, 0);
    return Buffer.concat([head, data, tail]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const stride = 1 + width * 3;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    paintRow(raw.subarray(y * stride + 1, (y + 1) * stride), y);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A complete PNG filled with one color, like a screenshot taken before the game paints. */
function solidPng(width: number, height: number) {
  return buildPng(width, height, () => {});
}

/** A complete two-tone PNG representing a rendered non-blank game frame. */
function scenePng(width: number, height: number) {
  const splitY = Math.max(1, Math.floor(height / 2));
  return buildPng(width, height, (row, y) => {
    const [r, g, b] = y < splitY ? [24, 48, 96] : [240, 180, 60];
    for (let x = 0; x < row.length; x += 3) {
      row[x] = r;
      row[x + 1] = g;
      row[x + 2] = b;
    }
  });
}

const status = (expected: number, code?: string) => (error: unknown) => {
  assert.ok(error instanceof Error);
  assert.equal((error as GameError).status, expected, (error as Error).message);
  if (code) assert.equal((error as GameError).code, code);
  return true;
};

describe('cloud game tools', () => {
  let dataDir: string;
  let snapshotDir: string;
  let shelf: ReturnType<typeof fakeShelf>;
  let stores: Map<string, WorkspaceStore>;
  let tools: CloudGameTools;
  let gameId: string;
  let projectId: string;
  let r2: string;
  let r3: string;

  const storeFor = async (owner: CloudDataOwner) => {
    const key = `${owner.workspaceId}/${owner.userId}`;
    let store = stores.get(key);
    if (!store) {
      store = new WorkspaceStore(cloudDataDir(dataDir, owner));
      stores.set(key, store);
    }
    await mkdir(store.directory, { recursive: true });
    return store;
  };
  let projects: ChatProjectStores;
  const claims = (overrides: Partial<{ chatId: string; turnId: string }> = {}) => ({
    ...OWNER, chatId: CHAT_ID, turnId: 'og-turn:x:1', ...overrides,
  });
  const call = (name: string, args: Record<string, unknown>, revision: string) => gameCall(gameId, name, args, revision);

  let kernelCall: (name: string, args: Record<string, unknown>, revision: string) => Promise<any>;

  before(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), 'cloud-game-tools-'));
    snapshotDir = path.join(dataDir, 'snapshots');
    await mkdir(snapshotDir);
    // No process-wide Shelf client: only the cloud owner's games are bound to the fake one.
    setGameShelfForTesting(null);
    shelf = fakeShelf();
    stores = new Map();
    const store = await storeFor(OWNER);
    const games = gameProjectsFor(store.directory);
    games.setShelfClient(shelf.client, dataDir);
    const created = await games.create({ prompt: 'A square that slides right', multiplayer: false } as never);
    gameId = created.game.id;
    projectId = (await games.getShelfBinding(gameId))!;
    assert.equal(projectId, 'p-1');
    r2 = shelf.commit(projectId, { 'index.html': playableHtml, 'main.js': playableMain, 'notes.md': 'revision two' });
    r3 = shelf.commit(projectId, { 'index.html': brokenHtml, 'notes.md': 'revision three' });
    projects = memoryChatProjects();
    await projects.forOwner(OWNER).add(CHAT_ID, { studio: 'game', projectId: gameId, shelfProjectId: projectId, access: 'rw' });
    tools = createCloudGameTools({ storeFor, shelf: shelf.client, projects, revisionWaitMs: WAIT_MS, tmpDir: snapshotDir });

    const chat = await superAgentConversations(store).create({ title: 'Hosted Kernel game' });
    const file = await superAgentConversations(store).file(chat.id);
    const turnId = 'og-turn:' + chat.id + ':1';
    await projects.forOwner(OWNER).add(chat.id, { studio: 'game', projectId: gameId, shelfProjectId: projectId, access: 'rw' });
    const saved = JSON.parse(await readFile(file, 'utf8'));
    await writeFile(file, JSON.stringify({ ...saved, state: 'running', remote: {
      session: { gameId, seq: 1, instructionsVersion: 1 },
      activeInput: { requestId: turnId, sessionId: 'p1', startedAt: Date.now() },
    } }));
    const authStore = new InMemoryAuthStore();
    authStore.seedWorkspace(OWNER);
    const secret = 'g'.repeat(32);
    const config = parseConfig({
      NODE_ENV: 'test', WORKER_ROLE: 'api', APP_PUBLIC_ORIGIN: 'https://game.example.test',
      AUTH_MODE: 'oidc', OIDC_ISSUER: 'https://idp.example.test', OIDC_CLIENT_ID: 'game',
      SESSION_SECRET: secret, MODEL_GATEWAY_MODE: 'mock', DATABASE_URL: 'postgres://localhost/test',
      REDIS_URL: 'redis://localhost',
    });
    const { accessToken } = await issuePilotTurnTokens(authStore, secret, claims({ chatId: chat.id, turnId }));
    const app = createMcpHttpRoutes({ config, dispatcher: new McpToolDispatcher(config, { pilotGames: tools }),
      sessionStore: new InMemoryMcpSessionStore(), auth: { config, store: authStore, isPilotTurnActive: tools.isPilotTurnActive },
    });
    kernelCall = async (name, args, revision) => {
      const response = await app.request('https://game.example.test/mcp', {
        method: 'POST',
        headers: { Host: 'game.example.test', 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
          Authorization: 'Bearer ' + accessToken, 'X-Shelf-Revision': revision },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
          name, arguments: { studio: 'game', projectId: gameId, ...args },
        } }),
      });
      assert.equal(response.status, 200);
      const { result } = await response.json();
      assert.notEqual(result.isError, true, JSON.stringify(result.structuredContent));
      return result.structuredContent;
    };
  });

  after(async () => {
    setGameShelfForTesting(undefined);
    await rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  test('acquire_catalog writes a standalone prop and license only to the writable conversation outputs', async () => {
    const store = await storeFor(OWNER);
    const chat = await superAgentConversations(store).create({ title: 'Model only' });
    const file = await superAgentConversations(store).file(chat.id);
    const outputs = fakeShelf();
    const { projectId: storageId, revision } = await outputs.client.createProject({ requestId: 'outputs', title: 'Outputs' });
    const mount = async (access: 'ro' | 'rw') => writeFile(file, JSON.stringify({
      ...chat, remote: { outputsShelfProjectId: storageId, session: {
        seq: 1, modelProvider: 'test', modelId: 'test', instructionsVersion: 1,
        mounts: [{ projectId: '_outputs', shelfProjectId: storageId, access }],
      } },
    }));
    const remounts: string[] = [];
    const pilotGames = createCloudGameTools({
      storeFor, shelf: outputs.client, projects: undefined,
      mountProject: async (_owner, _claims, project, options) => {
        if (options?.remount && project.projectId === '_outputs') remounts.push(project.shelfProjectId!);
        return { name: project.projectId, shelfProjectId: project.shelfProjectId!, path: '/workspace/projects/_outputs/', access: 'rw', writable: true };
      },
    });
    const config = parseConfig({
      NODE_ENV: 'test', WORKER_ROLE: 'api', APP_PUBLIC_ORIGIN: 'https://game.example.test',
      AUTH_MODE: 'oidc', OIDC_ISSUER: 'https://idp.example.test', OIDC_CLIENT_ID: 'game',
      SESSION_SECRET: 'g'.repeat(32), MODEL_GATEWAY_MODE: 'mock', DATABASE_URL: 'postgres://localhost/test',
      REDIS_URL: 'redis://localhost',
    });
    const dispatcher = new McpToolDispatcher(config, { pilotGames });
    const catalogId = 'opengame-kits:vehicles/drift_coupe';
    const acquire = (params: Record<string, unknown>, byProject = { [storageId]: revision }, id = catalogId) =>
      dispatcher.dispatch('opendesign_asset_write', { action: 'acquire_catalog', catalogId: id, params }, {
        supportsMcpAppsUi: false, shelfRevisions: { byProject },
        auth: { ...OWNER, role: 'editor', authMode: 'oidc', authMethod: 'pilot_turn',
          scopes: ['mcp:tools', 'assets:write', 'projects:write'], pilotTurn: claims({ chatId: chat.id }) },
      });
    await mount('ro');
    assert.equal((await acquire({})).isError, true);
    await mount('rw');
    assert.equal((await acquire({}, { unrelated: revision })).isError, true);
    assert.equal((await acquire({}, undefined, 'cms:vehicles/drift_coupe')).isError, true);
    assert.equal((await acquire({}, undefined, 'opengame-kits:vehicles/unknown_prop')).isError, true);
    const studioImport = await dispatcher.dispatch('opendesign_studio_action', {
      studio: 'game', action: 'import_game_prop', projectId: '_outputs', params: { catalogId },
    }, {
      supportsMcpAppsUi: false, shelfRevisions: { single: revision },
      auth: { ...OWNER, role: 'editor', authMode: 'oidc', authMethod: 'pilot_turn',
        scopes: ['mcp:tools', 'projects:write'], pilotTurn: claims({ chatId: chat.id }) },
    });
    assert.equal(studioImport.isError, true);
    assert.equal(outputs.commits(), 0);

    const first = await acquire({ palette: 'ember' });
    assert.notEqual(first.isError, true, JSON.stringify(first.structuredContent));
    const result = first.structuredContent!;
    assert.equal(result.source, 'conversation_outputs');
    assert.equal(result.projectId, undefined);
    assert.equal(result.path, 'assets/opengame-kits/vehicles/drift_coupe.glb');
    assert.equal(result.provenancePath, 'assets/opengame-kits/vehicles/provenance.json');
    const { files, revision: next } = outputs.snapshot(storageId);
    assert.equal(result.revision, next);
    assert.equal(files.size, 2);
    const model = files.get(result.path)!;
    assert.equal(model.toString('ascii', 0, 4), 'glTF');
    assert.equal(model.readUInt32LE(8), model.length);
    const provenance = JSON.parse(files.get(result.provenancePath)!.toString());
    assert.equal(provenance.id, catalogId);
    assert.equal(provenance.license.name, 'Apache-2.0');
    assert.equal(provenance.palette, 'ember');
    assert.deepEqual(provenance.files, [{ path: 'drift_coupe.glb', sizeBytes: model.length }]);

    const repeated = await acquire({ projectId: '_outputs', palette: 'ember' }, { [storageId]: next });
    assert.deepEqual(repeated.structuredContent, result);
    assert.equal(outputs.commits(), 1);
    assert.deepEqual(remounts, [storageId]);
    const second = await acquire({}, { [storageId]: next }, 'opengame-kits:vehicles/city_bus');
    assert.notEqual(second.isError, true, JSON.stringify(second.structuredContent));
    const latest = outputs.snapshot(storageId).files;
    assert.equal(latest.size, 4);
    assert.deepEqual(latest.get(result.provenancePath), files.get(result.provenancePath));
    assert.equal(JSON.parse(latest.get(String(second.structuredContent!.provenancePath))!.toString()).id, 'opengame-kits:vehicles/city_bus');
  });

  test('a token works only while its turn runs on that chat', async () => {
    const store = await storeFor(OWNER);
    const conversations = superAgentConversations(store);
    const chat = await conversations.create({ title: 'Cloud game' });
    const file = await conversations.file(chat.id);
    const write = async (remote: unknown, state = 'running') => {
      const saved = JSON.parse(await readFile(file, 'utf8'));
      await writeFile(file, JSON.stringify({ ...saved, state, remote }));
    };
    const session = { seq: 1, gameId, modelProvider: 'test', modelId: 'test', instructionsVersion: 1 };
    const turnId = `og-turn:${chat.id}:turn-1`;
    await write({ session, activeInput: { requestId: turnId, sessionId: 's-1', startedAt: Date.now() } });
    const before = await readFile(file, 'utf8');

    assert.equal(await tools.isPilotTurnActive(claims({ chatId: chat.id, turnId })), true);
    assert.equal(await tools.isPilotTurnActive(claims({ chatId: chat.id, turnId: `og-turn:${chat.id}:turn-0` })), false, 'an earlier turn');
    assert.equal(await tools.isPilotTurnActive(claims({ chatId: '00000000-0000-4000-8000-0000000000c2', turnId })), false, 'another chat');
    assert.equal(await tools.isPilotTurnActive({ ...claims({ chatId: chat.id, turnId }), workspaceId: 'not-a-uuid' }), false);
    assert.equal(await readFile(file, 'utf8'), before, 'the check never writes the conversation');

    await write({ session, activeInput: { requestId: turnId, sessionId: 's-1', startedAt: Date.now(), stopRequested: true } });
    assert.equal(await tools.isPilotTurnActive(claims({ chatId: chat.id, turnId })), false, 'a turn being stopped');
    await write({ session }, 'idle');
    assert.equal(await tools.isPilotTurnActive(claims({ chatId: chat.id, turnId })), false, 'an ended turn');
    await write({ session, activeInput: { requestId: turnId, sessionId: 's-1', startedAt: Date.now() } }, 'failed');
    assert.equal(await tools.isPilotTurnActive(claims({ chatId: chat.id, turnId })), false, 'an ended turn whose input stays recorded');


    // The session's game does not matter: the conversation's project table decides what the turn may touch.
    const { gameId: _gameId, ...gameless } = session;
    await write({ session: gameless, activeInput: { requestId: turnId, sessionId: 's-1', startedAt: Date.now() } });
    assert.equal(await tools.isPilotTurnActive(claims({ chatId: chat.id, turnId })), true, 'a turn without a session game');
  });

  test('stops only the running turn the token names, once its person lost write access (OPEND-6489)', async () => {
    const store = await storeFor(OWNER);
    const conversations = superAgentConversations(store);
    const chat = await conversations.create({ title: 'Cloud game' });
    const file = await conversations.file(chat.id);
    const saved = JSON.parse(await readFile(file, 'utf8'));
    const session = { seq: 1, gameId, modelProvider: 'test', modelId: 'test', instructionsVersion: 1 };
    const turnId = `og-turn:${chat.id}:turn-1`;
    await writeFile(file, JSON.stringify({ ...saved, state: 'running', engine: 'pilot', threadId: 's-1',
      remote: { session, activeInput: { requestId: turnId, sessionId: 's-1', startedAt: Date.now() } } }));

    await tools.stopPilotTurn(claims({ chatId: chat.id, turnId: `og-turn:${chat.id}:turn-0` }), 'Access lost');
    assert.equal(await tools.isPilotTurnActive(claims({ chatId: chat.id, turnId })), true, 'another turn is left running');
    await tools.stopPilotTurn(claims({ chatId: '00000000-0000-4000-8000-0000000000c3', turnId }), 'Access lost');

    await tools.stopPilotTurn(claims({ chatId: chat.id, turnId }), 'Access lost');
    assert.equal(await tools.isPilotTurnActive(claims({ chatId: chat.id, turnId })), false);
    const stopped = JSON.parse(await readFile(file, 'utf8'));
    assert.equal(stopped.remote.activeInput.stopRequested, true);
    assert.equal(stopped.state, 'cancelled');
  });

  test('a revision Shelf does not show after the wait is a retryable 503', async () => {
    const waits = shelf.revisionWaits.length;
    await assert.rejects(tools.callGameTool(claims(), call('openmotion_game_get', { id: gameId }, 'r9')),
      status(503, 'shelf_revision_unavailable'));
    assert.deepEqual(shelf.revisionWaits.slice(waits), [{ atLeast: 'r9', waitMs: WAIT_MS }]);
    await assert.rejects(tools.callGameTool(claims(), call('openmotion_game_validate', { id: gameId }, 'r9')),
      status(503, 'shelf_revision_unavailable'));
    await assert.rejects(tools.callGameTool(claims(), { ...call('openmotion_game_get', { id: gameId }, r2), revisions: {} }),
      status(400, 'shelf_revision_required'));
    await assert.rejects(tools.callGameTool(claims(), call('openmotion_game_get', { id: gameId }, 'bad revision!')),
      status(400, 'invalid_revision'));
  });

  test('get returns the requested revision, not a later one', async () => {
    const got = await kernelCall('opendesign_project_read', { action: 'get' }, r2);
    assert.equal(got.id, gameId);
    assert.equal(got.revision, r2);
    assert.deepEqual(got.files.map((file: { path: string }) => file.path), ['index.html', 'main.js', 'notes.md']);
    const later = await tools.callGameTool(claims(), call('openmotion_game_get', { id: gameId }, r3)) as any;
    assert.deepEqual(later.files.map((file: { path: string }) => file.path), ['index.html', 'notes.md']);
  });

  test('validate runs on a snapshot of the revision, which is removed afterwards', async () => {
    const good = await kernelCall('opendesign_verify', { verifier: 'validate' }, r2);
    assert.equal(good.id, gameId);
    assert.equal(good.revision, r2);
    assert.deepEqual(good.diagnostics, []);
    assert.equal(good.passed, true);
    const bad = await tools.callGameTool(claims(), call('openmotion_game_validate', { id: gameId }, r3)) as any;
    assert.equal(bad.passed, false);
    assert.ok(bad.diagnostics.some((item: { message: string }) => /missing\.js/.test(item.message)), JSON.stringify(bad.diagnostics));
    assert.deepEqual(await readdir(snapshotDir), []);
  });

  test('set_status, update_meta and publish change the real game; publish validates the given revision', async () => {
    const games = gameProjectsFor((await storeFor(OWNER)).directory);
    const commits = shelf.commits();
    const ready = await tools.callGameTool(claims(), call('openmotion_game_set_status', { id: gameId, status: 'ready' }, r3)) as any;
    assert.equal(ready.status, 'ready');
    const meta = await tools.callGameTool(claims(), call('openmotion_game_update_meta', { id: gameId, description: 'Slide the square' }, r3)) as any;
    assert.equal(meta.description, 'Slide the square');
    const ads = { placements: [{ id: 'revive', kind: 'rewarded', label: 'Continue' }] };
    await kernelCall('opendesign_project_write', { action: 'update_meta', params: { ads } }, r3);
    assert.deepEqual((await games.get(gameId)).ads, ads);
    await kernelCall('opendesign_project_write', { action: 'update_meta', params: { ads: null } }, r3);
    assert.equal((await games.get(gameId)).ads, undefined);

    await assert.rejects(tools.callGameTool(claims(), call('openmotion_game_publish', { id: gameId }, r3)),
      status(409, 'GAME_VALIDATION_FAILED'));
    assert.equal((await games.get(gameId)).status, 'ready');
    const published = await tools.callGameTool(claims(), call('openmotion_game_publish', { id: gameId }, r2)) as any;
    assert.equal(published.game.status, 'published');
    assert.equal(published.revision, r2);
    assert.equal((await games.get(gameId)).status, 'published');
    assert.equal(shelf.commits(), commits, 'tools never write Shelf');
    assert.deepEqual(await readdir(snapshotDir), []);
  });

  test('unknown and retired tools, games kept on disk and other owners are refused', async () => {
    for (const name of ['openmotion_game_write_files', 'openmotion_game_read_file', 'openmotion_game_simulate', 'openmotion_game_playtest']) {
      await assert.rejects(tools.callGameTool(claims(), call(name, { id: gameId, path: 'index.html' }, r2)),
        status(404, 'unknown_tool'));
    }
    await assert.rejects(tools.callGameTool({ ...claims(), userId: 'nobody' }, call('openmotion_game_get', {}, r2)),
      status(400, 'INVALID_WORKSPACE'));
    const local = gameProjectsFor((await storeFor(LOCAL_OWNER)).directory);
    const { game } = await local.create({ prompt: 'A game kept on disk', multiplayer: false } as never);
    await projects.forOwner(LOCAL_OWNER).add('c', { studio: 'game', projectId: game.id, access: 'rw' });
    await assert.rejects(tools.callGameTool({ ...LOCAL_OWNER, chatId: 'c', turnId: 't' }, gameCall(game.id, 'openmotion_game_validate', {}, r2)),
      status(409, 'game_not_on_shelf'));
  });

  test('acts only on games the conversation mounts, and writes only the writable ones (OPEND-6489)', async () => {
    await assert.rejects(
      tools.callGameTool(claims(), gameCall('not-mounted', 'openmotion_game_get', {}, r2)),
      (error: unknown) => {
        status(403, 'project_not_mounted')(error);
        assert.match((error as Error).message, /opendesign_project_read\(action="list", studio="game"\)/);
        return true;
      },
    );
    await assert.rejects(
      tools.callGameTool(claims({ chatId: 'chat-without-projects' }), call('openmotion_game_get', {}, r2)),
      (error: unknown) => {
        status(403, 'project_not_mounted')(error);
        assert.match((error as Error).message, /0 game projects are currently mounted/);
        assert.match((error as Error).message, /opendesign_project_write\(action="create", studio="game"/);
        return true;
      },
    );
    await assert.rejects(
      tools.callGameTool(claims({ chatId: 'chat-without-projects' }), gameCall('_outputs', 'openmotion_game_validate', {}, r2)),
      (error: unknown) => {
        status(403, 'project_not_mounted')(error);
        assert.match((error as Error).message, /conversation outputs folder \(_outputs\)/);
        assert.match((error as Error).message, /opendesign_project_write\(action="create", studio="game"/);
        return true;
      },
    );
    await assert.rejects(
      tools.getDesign(claims({ chatId: 'chat-without-projects' }), '_outputs'),
      (error: unknown) => {
        status(403, 'project_not_mounted')(error);
        assert.match((error as Error).message, /conversation outputs folder \(_outputs\)/);
        assert.match((error as Error).message, /opendesign_project_write\(action="create", studio="design"/);
        return true;
      },
    );
    const { superAgentConversations } = await import('../gateway/super-agent.ts');
    const convs = superAgentConversations(await storeFor(OWNER));
    const outputsChat = await convs.create({ title: 'Generic Entry' });
    await convs.update(outputsChat.id, { title: 'Generic Entry' });
    const rawChat = await convs.get(outputsChat.id);
    rawChat.remote = { outputsShelfProjectId: 'shelf-outputs-proj-99' };
    await writeFile(
      path.join((await storeFor(OWNER)).directory, 'super-agent', 'chats', `${outputsChat.id}.json`),
      JSON.stringify(rawChat, null, 2),
      'utf8',
    );
    await assert.rejects(
      tools.callGameTool(claims({ chatId: outputsChat.id }), gameCall('shelf-outputs-proj-99', 'openmotion_game_get', {}, r2)),
      (error: unknown) => {
        status(403, 'project_not_mounted')(error);
        assert.match((error as Error).message, /conversation outputs folder \(_outputs\)/);
        assert.match((error as Error).message, /opendesign_project_write\(action="create", studio="game"/);
        return true;
      },
    );
    const refChat = 'chat-with-reference';
    await projects.forOwner(OWNER).add(refChat, { studio: 'game', projectId: gameId, shelfProjectId: projectId, access: 'ro' });
    const read = await tools.callGameTool(claims({ chatId: refChat }), call('openmotion_game_get', {}, r2)) as any;
    assert.equal(read.revision, r2);
    for (const name of ['openmotion_game_set_status', 'openmotion_game_update_meta', 'openmotion_game_publish', 'openmotion_game_capture_cover']) {
      await assert.rejects(tools.callGameTool(claims({ chatId: refChat }), call(name, { status: 'ready' }, r2)),
        status(403, 'project_read_only'), name);
    }
    const noTable = createCloudGameTools({ storeFor, shelf: shelf.client, projects: undefined, revisionWaitMs: WAIT_MS, tmpDir: snapshotDir });
    await assert.rejects(noTable.callGameTool(claims(), call('openmotion_game_get', {}, r2)), status(503, 'projects_unavailable'));
  });

  test("each game reads its own Shelf project's revision from X-Shelf-Revisions", async () => {
    const byProject = { [projectId]: r2, 'p-other': r3 };
    const got = await tools.callGameTool(claims(), { ...call('openmotion_game_get', {}, r3), revisions: { byProject, single: r3 } }) as any;
    assert.equal(got.revision, r2, 'the per-project revision wins over the single one');
    await assert.rejects(
      tools.callGameTool(claims(), { ...call('openmotion_game_get', {}, r2), revisions: { byProject: { 'p-other': r3 } } }),
      status(400, 'shelf_revision_required'),
    );
    // With a per-project map, a game missing from it never borrows the single revision, which may be another project's.
    await assert.rejects(
      tools.callGameTool(claims(), { ...call('openmotion_game_get', {}, r2), revisions: { byProject: { 'p-other': r3 }, single: r2 } }),
      status(400, 'shelf_revision_required'),
    );
  });

  test('create makes a game, records it for the conversation as writable and returns where it is mounted', async () => {
    const mounts: Array<{ chatId: string; turnId: string; projectId: string; shelfProjectId?: string; access: string }> = [];
    let failMount = true;
    const creator = createCloudGameTools({
      storeFor, shelf: shelf.client, projects, revisionWaitMs: WAIT_MS, tmpDir: snapshotDir,
      mountProject: async (_owner, turn, project): Promise<PilotProjectMount> => {
        mounts.push({ chatId: turn.chatId, turnId: turn.turnId, ...project });
        if (failMount) throw new PilotSessionError('pilot_unavailable', 'Pilot is restarting.');
        return { name: project.projectId, shelfProjectId: project.shelfProjectId!, path: `/workspace/projects/${project.projectId}/`, access: 'rw', writable: true };
      },
    });
    const chatId = 'chat-that-creates';
    const create = { action: 'create' as const, requestId: 'req-create', fields: { prompt: 'Pop balloons for points', title: 'Balloon Pop' } };

    // The mount fails: the game and its record stay, and repeating the call mounts the same game.
    await assert.rejects(creator.createGame(claims({ chatId }), create), status(503, 'pilot_unavailable'));
    const [recorded] = await projects.forOwner(OWNER).list(chatId);
    assert.equal(recorded?.access, 'rw');
    failMount = false;
    const created = await creator.createGame(claims({ chatId }), create);
    assert.equal(created.projectId, recorded.projectId);
    assert.equal(created.title, 'Balloon Pop');
    assert.deepEqual(created.mount, { path: `/workspace/projects/${created.projectId}/`, writable: true });
    assert.equal((await projects.forOwner(OWNER).list(chatId)).length, 1);
    assert.deepEqual(mounts.map(mount => [mount.chatId, mount.projectId, mount.access]), [[chatId, created.projectId, 'rw'], [chatId, created.projectId, 'rw']]);
    const games = gameProjectsFor((await storeFor(OWNER)).directory);
    assert.equal(mounts[1].shelfProjectId, await games.getShelfBinding(created.projectId));

    // The same request ID in another conversation makes another game.
    const elsewhere = await creator.createGame(claims({ chatId: 'another-chat' }), create);
    assert.notEqual(elsewhere.projectId, created.projectId);

    // The new game is the conversation's own: its tools may write it.
    const ready = await creator.callGameTool(claims({ chatId }), gameCall(created.projectId, 'openmotion_game_set_status', { status: 'ready' }, 'r1')) as any;
    assert.equal(ready.status, 'ready');
  });

  test('Pilot mounts a blank first Shelf revision for solo games unless runtimeKits opts in, and installs runtime kits directly onto Shelf', async () => {
    const mounted: string[] = [];
    const creator = createCloudGameTools({
      storeFor, shelf: shelf.client, projects, revisionWaitMs: WAIT_MS, tmpDir: snapshotDir,
      mountProject: async (_owner, _turn, project): Promise<PilotProjectMount> => {
        mounted.push(project.shelfProjectId!);
        return { name: project.projectId, shelfProjectId: project.shelfProjectId!, path: `/workspace/projects/${project.projectId}/`, access: 'rw', writable: true };
      },
    });
    for (const genre of ['casual', 'racing'] as const) {
      const fields = genre === 'racing'
        ? { prompt: 'Build a 3D racing game', genre, style: '3d' as const }
        : { prompt: 'Catch coins for 30 seconds in portrait', genre, orientation: 'portrait' as const };
      const created = await creator.createGame(claims({ chatId: `blank-${genre}` }), { action: 'create', requestId: genre, fields });
      const { files } = shelf.snapshot(mounted.at(-1)!, 'r1');
      assert.equal(created.mount.writable, true);
      assert.deepEqual([...files.keys()], ['index.html']);
      assert.doesNotMatch(files.get('index.html')!.toString(), /<script|<canvas/i);
    }

    // Explicit create-time runtimeKits copies vendor/* directly into Shelf rev 1.
    const created3d = await creator.createGame(claims({ chatId: 'opt-in-3d' }), {
      action: 'create',
      requestId: 'opt-in-3d',
      fields: { prompt: 'Build a 3D racing game', genre: 'racing', style: '3d', runtimeKits: ['three-3d'] },
    });
    const shelf3dId = mounted.at(-1)!;
    const rev1Files = shelf.snapshot(shelf3dId, 'r1').files;
    assert.equal(rev1Files.has('vendor/three.module.min.js'), true);
    assert.equal(rev1Files.has('vendor/HumanoidRigController.js'), true);

    // Post-create server-side install commits runtime kits to Shelf without echoing raw source bytes.
    const installRes = await creator.callGameTool(claims({ chatId: 'opt-in-3d' }), {
      gameId: created3d.projectId,
      name: 'openmotion_game_install_runtime_kit',
      args: { kitIds: ['one-hand-input', 'safe-audio'] },
      write: true,
      revisions: { single: 'r1' },
    }) as Record<string, any>;
    assert.equal(installRes.projectId, created3d.projectId);
    assert.equal(installRes.catalogId, 'game-kit:one-hand-input');
    assert.deepEqual(installRes.kitIds, ['one-hand-input', 'safe-audio']);
    assert.deepEqual(installRes.installed, ['kits/OneHandInput.js', 'kits/SafeAudioKit.js']);
    assert.equal(installRes.revision, 'r2');
    assert.doesNotMatch(JSON.stringify(installRes), /OneHandInput\s*\{|SafeAudioKit\s*\{|createDynamicsCompressor/);
    const rev2Files = shelf.snapshot(shelf3dId, 'r2').files;
    assert.match(rev2Files.get('kits/OneHandInput.js')!.toString(), /export class OneHandInput/);
    assert.match(rev2Files.get('kits/SafeAudioKit.js')!.toString(), /export class SafeAudioKit/);
    // Delivery metadata advances to r2 while preserving the immutable creation pin r1.
    const games = gameProjectsFor((await storeFor(OWNER)).directory);
    const gameAfterRev2 = await games.get(created3d.projectId);
    assert.equal(gameAfterRev2.deliveredShelfRevision, 'r2');
    assert.equal(gameAfterRev2.shelfRevision, 'r1');

    // A second install pinned to the stale r1 revision fails fast with 409 revision_conflict instead of losing r2 kits.
    await assert.rejects(
      creator.callGameTool(claims({ chatId: 'opt-in-3d' }), {
        gameId: created3d.projectId,
        name: 'openmotion_game_install_runtime_kit',
        args: { kitIds: ['playable-shell'] },
        write: true,
        revisions: { single: 'r1' },
      }),
      (err: any) => err?.status === 409 && err?.code === 'revision_conflict',
    );

    // Chaining a second install with expectedRevision='r2' (even before header updates) commits r3 preserving all kits.
    const chainedRes = await creator.callGameTool(claims({ chatId: 'opt-in-3d' }), {
      gameId: created3d.projectId,
      name: 'openmotion_game_install_runtime_kit',
      args: { kitIds: ['playable-shell'], expectedRevision: 'r2' },
      write: true,
      revisions: { single: 'r1' },
    }) as Record<string, any>;
    assert.deepEqual(chainedRes.installed, ['kits/PlayableShell.js']);
    assert.equal(chainedRes.revision, 'r3');
    const rev3Files = shelf.snapshot(shelf3dId, 'r3').files;
    assert.equal(rev3Files.has('kits/OneHandInput.js'), true);
    assert.equal(rev3Files.has('kits/SafeAudioKit.js'), true);
    assert.equal(rev3Files.has('kits/PlayableShell.js'), true);
    assert.equal((await games.get(created3d.projectId)).deliveredShelfRevision, 'r3');

    // Re-installing at the new revision is idempotent (no new Shelf commit).
    const repeatRes = await creator.callGameTool(claims({ chatId: 'opt-in-3d' }), {
      gameId: created3d.projectId,
      name: 'openmotion_game_install_runtime_kit',
      args: { kitIds: ['one-hand-input'] },
      write: true,
      revisions: { single: 'r3' },
    }) as Record<string, any>;
    assert.deepEqual(repeatRes.installed, []);
    assert.deepEqual(repeatRes.skipped, ['kits/OneHandInput.js']);
    assert.equal(repeatRes.revision, 'r3');

    // Locally modified kit file fails with 409 instead of clobbering author edits.
    const r4 = shelf.commit(shelf3dId, { 'index.html': rev3Files.get('index.html')!, 'kits/OneHandInput.js': '// customized by author' });
    await assert.rejects(
      creator.callGameTool(claims({ chatId: 'opt-in-3d' }), {
        gameId: created3d.projectId,
        name: 'openmotion_game_install_runtime_kit',
        args: { kitIds: ['one-hand-input'] },
        write: true,
        revisions: { single: r4 },
      }),
      (err: any) => err?.status === 409 && err?.code === 'RUNTIME_KIT_CONFLICT',
    );

    // Read-only mounted conversation cannot install runtime kits onto the game.
    await projects.forOwner(OWNER).add('chat-ro-kit', { studio: 'game', projectId: created3d.projectId, shelfProjectId: shelf3dId, access: 'ro' });
    await assert.rejects(
      creator.callGameTool(claims({ chatId: 'chat-ro-kit' }), {
        gameId: created3d.projectId,
        name: 'openmotion_game_install_runtime_kit',
        args: { kitIds: ['playable-shell'] },
        write: true,
        revisions: { single: r4 },
      }),
      (err: any) => err?.status === 403 && err?.code === 'project_read_only',
    );
  });

  test('create allows at most one new game per turn across different requestIds, preserves same-requestId replay, and allows next turn / duplicate / design (OPEND-6677)', async () => {
    const mounts: Array<{ chatId: string; turnId: string; projectId: string }> = [];
    let createProjectCalls = 0;
    const countedShelf = {
      ...shelf.client,
      async createProject(input: { requestId: string; files?: Array<{ path: string; body: Uint8Array | string }> }) {
        createProjectCalls += 1;
        return shelf.client.createProject(input as never);
      },
    } as unknown as ShelfClient;
    const store = await storeFor(OWNER);
    const games = gameProjectsFor(store.directory);
    games.setShelfClient(countedShelf, dataDir);
    try {
      const creator = createCloudGameTools({
        storeFor, shelf: countedShelf, projects, revisionWaitMs: WAIT_MS, tmpDir: snapshotDir,
        mountProject: async (_owner, turn, project): Promise<PilotProjectMount> => {
          mounts.push({ chatId: turn.chatId, turnId: turn.turnId, projectId: project.projectId });
          return { name: project.projectId, shelfProjectId: project.shelfProjectId!, path: `/workspace/projects/${project.projectId}/`, access: 'rw', writable: true };
        },
      });
      const chatId = 'chat-one-game-per-turn';
      const turn1 = claims({ chatId, turnId: 'og-turn:one-per-turn:1' });
      const firstCall = {
        action: 'create' as const,
        requestId: 'req-turn1-a',
        fields: { prompt: 'Pop balloons for points', title: 'Balloon Pop' },
      };
      const first = await creator.createGame(turn1, firstCall);
      assert.equal(first.alreadyExists, undefined);
      assert.equal(first.note, undefined);
      assert.equal(createProjectCalls, 1);

      // Same turn, SAME requestId and same brief: exact idempotent replay (identical shape, no alreadyExists/note).
      const replay = await creator.createGame(turn1, firstCall);
      assert.deepEqual(replay, first);
      assert.equal(replay.alreadyExists, undefined);
      assert.equal(replay.note, undefined);
      assert.equal(createProjectCalls, 1);

      // Same turn, SAME requestId with DIFFERENT brief: preserves existing 409 conflict.
      await assert.rejects(
        creator.createGame(turn1, { ...firstCall, fields: { prompt: 'Different brief', title: 'Other' } }),
        status(409),
      );
      assert.equal(createProjectCalls, 1);

      // Same turn, DIFFERENT requestId and DIFFERENT brief: returns first game with alreadyExists + note.
      const secondDiffBrief = await creator.createGame(turn1, {
        action: 'create',
        requestId: 'req-turn1-b',
        fields: { prompt: 'Dodge asteroids in space', title: 'Space Dodge' },
      });
      assert.equal(secondDiffBrief.projectId, first.projectId);
      assert.equal(secondDiffBrief.title, first.title);
      assert.equal(secondDiffBrief.status, first.status);
      assert.deepEqual(secondDiffBrief.mount, first.mount);
      assert.equal(secondDiffBrief.alreadyExists, true);
      assert.match(secondDiffBrief.note ?? '', new RegExp(first.projectId));
      assert.match(secondDiffBrief.note ?? '', new RegExp(first.mount.path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      assert.equal(createProjectCalls, 1);

      // Same turn, DIFFERENT requestId with IDENTICAL brief: still detected as alreadyExists!
      const secondSameBrief = await creator.createGame(turn1, {
        ...firstCall,
        requestId: 'req-turn1-c',
      });
      assert.equal(secondSameBrief.projectId, first.projectId);
      assert.equal(secondSameBrief.alreadyExists, true);
      assert.match(secondSameBrief.note ?? '', new RegExp(first.projectId));
      assert.equal(createProjectCalls, 1);

      // Live metadata updates (title/status) are reflected when returning the existing game of this turn.
      await creator.callGameTool(turn1, gameCall(first.projectId, 'openmotion_game_update_meta', { title: 'Balloon Pop Deluxe' }, 'r1'));
      await creator.callGameTool(turn1, gameCall(first.projectId, 'openmotion_game_set_status', { status: 'ready' }, 'r1'));
      const afterMeta = await creator.createGame(turn1, {
        action: 'create',
        requestId: 'req-turn1-d',
        fields: { prompt: 'Another game', title: 'Ignored' },
      });
      assert.equal(afterMeta.projectId, first.projectId);
      assert.equal(afterMeta.title, 'Balloon Pop Deluxe');
      assert.equal(afterMeta.status, 'ready');
      assert.equal(afterMeta.alreadyExists, true);
      assert.equal(createProjectCalls, 1);

      // duplicate is NOT blocked by a turn's create and still creates a distinct copy without alreadyExists.
      const copy = await creator.createGame(turn1, {
        action: 'duplicate',
        requestId: 'req-turn1-dup',
        sourceGameId: first.projectId,
      });
      assert.notEqual(copy.projectId, first.projectId);
      assert.equal(copy.alreadyExists, undefined);
      assert.equal(copy.note, undefined);
      assert.equal(createProjectCalls, 2);

      // Next turn (different turnId) CAN create a brand-new game, even if it reuses the earlier requestId string.
      const turn2 = claims({ chatId, turnId: 'og-turn:one-per-turn:2' });
      const nextTurn = await creator.createGame(turn2, {
        action: 'create',
        requestId: firstCall.requestId,
        fields: { prompt: 'Build a racing game', title: 'Turbo Drift' },
      });
      assert.notEqual(nextTurn.projectId, first.projectId);
      assert.equal(nextTurn.title, 'Turbo Drift');
      assert.equal(nextTurn.alreadyExists, undefined);
      assert.equal(nextTurn.note, undefined);
      assert.equal(createProjectCalls, 3);

      // Second create in turn 2 returns turn 2's game (not turn 1's).
      const turn2Second = await creator.createGame(turn2, {
        action: 'create',
        requestId: 'req-turn2-b',
        fields: { prompt: 'Something else', title: 'Extra' },
      });
      assert.equal(turn2Second.projectId, nextTurn.projectId);
      assert.equal(turn2Second.title, 'Turbo Drift');
      assert.equal(turn2Second.alreadyExists, true);
      assert.equal(createProjectCalls, 3);

      // duplicate first in a fresh turn does NOT block a subsequent create in that turn.
      const turn3 = claims({ chatId, turnId: 'og-turn:one-per-turn:3' });
      const copyFirst = await creator.createGame(turn3, {
        action: 'duplicate',
        requestId: 'req-turn3-dup',
        sourceGameId: first.projectId,
      });
      assert.equal(copyFirst.alreadyExists, undefined);
      const createdAfterDup = await creator.createGame(turn3, {
        action: 'create',
        requestId: 'req-turn3-create',
        fields: { prompt: 'Puzzle blocks', title: 'Block Match' },
      });
      assert.notEqual(createdAfterDup.projectId, copyFirst.projectId);
      assert.equal(createdAfterDup.alreadyExists, undefined);
      assert.equal(createProjectCalls, 5);
    } finally {
      games.setShelfClient(shelf.client, dataDir);
    }
  });

  test('a failed first create before completion does not lock out the turn (OPEND-6677)', async () => {
    const { ShelfError } = loadShelfSdk();
    let failNext = true;
    let createProjectCalls = 0;
    const shelfByRequestId = new Map<string, { projectId: string; revision: string; title?: string; filePaths: string[] }>();
    const shelfCalls: Array<{ requestId: string; title?: string; filePaths: string[] }> = [];
    const flakyShelf = {
      ...shelf.client,
      async createProject(input: { requestId: string; title?: string; files?: Array<{ path: string; body: Uint8Array | string }> }) {
        createProjectCalls += 1;
        const filePaths = (input.files ?? []).map(file => file.path).sort();
        shelfCalls.push({ requestId: input.requestId, title: input.title, filePaths });
        if (failNext) {
          failNext = false;
          throw new ShelfError('unavailable', 'Shelf temporarily unavailable', { status: 503 });
        }
        const existing = shelfByRequestId.get(input.requestId);
        if (existing) return { projectId: existing.projectId, revision: existing.revision };
        const created = await shelf.client.createProject(input as never);
        shelfByRequestId.set(input.requestId, { ...created, title: input.title, filePaths });
        return created;
      },
    } as unknown as ShelfClient;
    const store = await storeFor(OWNER);
    const games = gameProjectsFor(store.directory);
    games.setShelfClient(flakyShelf, dataDir);
    try {
      const creator = createCloudGameTools({
        storeFor, shelf: flakyShelf, projects, revisionWaitMs: WAIT_MS, tmpDir: snapshotDir,
        mountProject: async (_owner, _turn, project): Promise<PilotProjectMount> =>
          ({ name: project.projectId, shelfProjectId: project.shelfProjectId!, path: `/workspace/projects/${project.projectId}/`, access: 'rw', writable: true }),
      });
      const chatId = 'chat-failed-first-create';
      const turn = claims({ chatId, turnId: 'og-turn:fail-recover:1' });

      // Attempt 1 fails inside Shelf before any game is committed, but its pending turn intent is persisted.
      await assert.rejects(
        creator.createGame(turn, { action: 'create', requestId: 'req-fail-1', fields: { prompt: 'First try', title: 'First Try' } }),
        status(503),
      );
      assert.equal((await projects.forOwner(OWNER).list(chatId)).length, 0);
      assert.equal(createProjectCalls, 1);

      // Reusing Attempt 1's requestId with a different brief is rejected before touching Shelf.
      await assert.rejects(
        creator.createGame(turn, { action: 'create', requestId: 'req-fail-1', fields: { prompt: 'Mutated brief', title: 'Mutated' } }),
        status(409),
      );
      assert.equal(createProjectCalls, 1);

      // Attempt 2 with a NEW requestId and NEW brief takes over without locking out the turn, preserving Attempt 1's brief.
      const recovered = await creator.createGame(turn, {
        action: 'create',
        requestId: 'req-recover-2',
        fields: { prompt: 'Second try works', title: 'Recovered Game' },
      });
      assert.equal(recovered.title, 'First Try');
      assert.equal(recovered.alreadyExists, true);
      assert.match(recovered.note ?? '', new RegExp(recovered.projectId));
      assert.equal(createProjectCalls, 2);
      assert.equal((await projects.forOwner(OWNER).list(chatId)).length, 1);

      // Repeating Attempt 1's requestId + brief replays the original shape cleanly; Attempt 2 keeps alreadyExists: true.
      const replayedFirst = await creator.createGame(turn, {
        action: 'create',
        requestId: 'req-fail-1',
        fields: { prompt: 'First try', title: 'First Try' },
      });
      assert.equal(replayedFirst.projectId, recovered.projectId);
      assert.equal(replayedFirst.title, 'First Try');
      assert.equal(replayedFirst.alreadyExists, undefined);
      assert.equal(replayedFirst.note, undefined);
      const replayedSecond = await creator.createGame(turn, {
        action: 'create',
        requestId: 'req-recover-2',
        fields: { prompt: 'Second try works', title: 'Recovered Game' },
      });
      assert.deepEqual(replayedSecond, recovered);
      assert.equal(createProjectCalls, 2);

      // Retrying a pre-Shelf 503 with the SAME requestId succeeds directly without alreadyExists.
      const turnSameReq = claims({ chatId, turnId: 'og-turn:fail-recover:same-req' });
      failNext = true;
      await assert.rejects(
        creator.createGame(turnSameReq, { action: 'create', requestId: 'req-same-1', fields: { prompt: 'Retry same', title: 'Retry Same' } }),
        status(503),
      );
      const retriedSame = await creator.createGame(turnSameReq, {
        action: 'create',
        requestId: 'req-same-1',
        fields: { prompt: 'Retry same', title: 'Retry Same' },
      });
      assert.equal(retriedSame.title, 'Retry Same');
      assert.equal(retriedSame.alreadyExists, undefined);
      assert.equal(retriedSame.note, undefined);

      // Validation errors fail before installing a pending intent so the next call creates its own brief cleanly.
      const turnInvalid = claims({ chatId, turnId: 'og-turn:fail-recover:invalid' });
      await assert.rejects(
        creator.createGame(turnInvalid, { action: 'create', requestId: 'req-bad-1', fields: { prompt: '   ' } }),
        status(400),
      );
      const afterInvalid = await creator.createGame(turnInvalid, {
        action: 'create',
        requestId: 'req-valid-2',
        fields: { prompt: 'Valid brief after validation error', title: 'Valid Game' },
      });
      assert.equal(afterInvalid.title, 'Valid Game');
      assert.equal(afterInvalid.alreadyExists, undefined);
    } finally {
      games.setShelfClient(shelf.client, dataDir);
    }
  });

  test('post-Shelf-create completion failure preserves the first attempt brief and Shelf files on takeover (OPEND-6677)', async () => {
    const dedicatedDir = await mkdtemp(path.join(tmpdir(), 'cloud-game-shelf-takeover-'));
    const ownerDir = cloudDataDir(dedicatedDir, OWNER);
    await mkdir(ownerDir, { recursive: true });
    const shelfByRequestId = new Map<string, { projectId: string; revision: string; title?: string; filePaths: string[] }>();
    const shelfCalls: Array<{ requestId: string; title?: string; filePaths: string[] }> = [];
    const idempotentShelf = {
      ...shelf.client,
      async createProject(input: { requestId: string; title?: string; files?: Array<{ path: string; body: Uint8Array | string }> }) {
        const filePaths = (input.files ?? []).map(file => file.path).sort();
        shelfCalls.push({ requestId: input.requestId, title: input.title, filePaths });
        const existing = shelfByRequestId.get(input.requestId);
        if (existing) return { projectId: existing.projectId, revision: existing.revision };
        const created = await shelf.client.createProject(input as never);
        shelfByRequestId.set(input.requestId, { ...created, title: input.title, filePaths });
        return created;
      },
    } as unknown as ShelfClient;

    const storedGames = new Map<string, StoredGameRecord>();
    const storedReceipts = new Map<string, { intent: GameReceiptRecord; completion?: GameReceiptRecord }>();
    let failCompleteOnce = true;
    const backingStore: GameStore = {
      read: async id => {
        const found = storedGames.get(id);
        return found ? structuredClone(found) : null;
      },
      ids: async () => [...storedGames.keys()].sort(),
      save: async game => {
        if (!storedGames.has(game.id)) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
        storedGames.set(game.id, structuredClone(game));
      },
      remove: async id => { storedGames.delete(id); },
      readIntent: async key => {
        const intent = storedReceipts.get(key)?.intent;
        return intent ? structuredClone(intent) : undefined;
      },
      installIntent: async (key, intent) => {
        const existing = storedReceipts.get(key)?.intent;
        if (!existing) {
          storedReceipts.set(key, { intent: structuredClone(intent) });
          return structuredClone(intent);
        }
        if (existing.fingerprint !== intent.fingerprint) {
          throw Object.assign(new Error('requestId was already used for a different game'), { code: GAME_RECEIPT_CONFLICT });
        }
        return structuredClone(existing);
      },
      readCompletion: async key => {
        const completion = storedReceipts.get(key)?.completion;
        return completion ? structuredClone(completion) : undefined;
      },
      complete: async (key, completion, game) => {
        if (failCompleteOnce) {
          failCompleteOnce = false;
          throw new Error('Simulated DB commit failure after Shelf createProject');
        }
        const entry = storedReceipts.get(key);
        if (!entry) throw new Error(`Missing receipt ${key}`);
        if (entry.completion) return structuredClone(entry.completion);
        entry.completion = structuredClone(completion);
        if (!storedGames.has(game.id)) storedGames.set(game.id, structuredClone(game));
        return structuredClone(completion);
      },
      settle: async (_key, completion) => {
        const found = storedGames.get(completion.gameId);
        return found ? structuredClone(found) : null;
      },
      place: async game => { storedGames.set(game.id, structuredClone(game)); },
      withDeliveryLock: (_gameId, work) => work(),
    };

    const ws = new WorkspaceStore(ownerDir);
    const games = gameProjectsFor(ws.directory);
    games.setShelfClient(idempotentShelf, dedicatedDir);
    games.setGameStore(backingStore);
    try {
      const localProjects = memoryChatProjects();
      const creator = createCloudGameTools({
        storeFor: async () => ws,
        shelf: idempotentShelf,
        projects: localProjects,
        revisionWaitMs: WAIT_MS,
        tmpDir: snapshotDir,
        mountProject: async (_owner, _turn, project): Promise<PilotProjectMount> =>
          ({ name: project.projectId, shelfProjectId: project.shelfProjectId!, path: `/workspace/projects/${project.projectId}/`, access: 'rw', writable: true }),
      });
      const turn = claims({ chatId: 'chat-post-shelf-fail', turnId: 'og-turn:post-shelf-fail:1' });

      // Attempt 1 (3D landscape brief with explicit runtimeKits -> includes vendor/ files) creates its Shelf project, then fails before games.complete commits.
      await assert.rejects(
        creator.createGame(turn, {
          action: 'create',
          requestId: 'req-3d-first',
          fields: {
            prompt: 'Build a 3D crystal arena defense game',
            title: 'Crystal 3D Arena',
            style: '3d',
            orientation: 'landscape',
            runtimeKits: ['three-3d'],
          },
        }),
        /Simulated DB commit failure after Shelf createProject/,
      );
      assert.equal(shelfCalls.length, 1);
      assert.equal(shelfByRequestId.size, 1);
      const firstShelfCall = shelfCalls[0]!;
      assert.ok(firstShelfCall.filePaths.some(file => file.startsWith('vendor/')), '3D brief includes vendor starter files');
      assert.equal(storedGames.size, 0);

      // Attempt 2 arrives with a different requestId and a different 2D portrait brief.
      const takeover = await creator.createGame(turn, {
        action: 'create',
        requestId: 'req-2d-second',
        fields: {
          prompt: 'Build a 2D pixel endless runner',
          title: 'Pixel 2D Runner',
          style: 'pixel',
          orientation: 'portrait',
        },
      });

      // Only one Shelf project exists, and Attempt 2 sent the exact same requestId, title, and starter files as Attempt 1.
      assert.equal(shelfByRequestId.size, 1);
      assert.equal(shelfCalls.length, 2);
      assert.deepEqual(shelfCalls[1], firstShelfCall);
      assert.equal(takeover.title, 'Crystal 3D Arena');
      assert.equal(takeover.alreadyExists, true);
      assert.match(takeover.note ?? '', new RegExp(takeover.projectId));

      // Stored game metadata agrees with the Shelf project's starter files (3D landscape Crystal 3D Arena).
      const storedCard = await games.get(takeover.projectId);
      assert.equal(storedCard.title, 'Crystal 3D Arena');
      assert.equal(storedCard.description, 'Build a 3D crystal arena defense game');
      assert.equal(storedCard.style, '3d');
      assert.equal(storedCard.orientation, 'landscape');
      assert.equal(storedCard.shelfProjectId, shelfByRequestId.get(firstShelfCall.requestId)!.projectId);

      // Attempt 1's original requestId replays cleanly without alreadyExists; Attempt 1 with a different brief still gets 409.
      const replayFirst = await creator.createGame(turn, {
        action: 'create',
        requestId: 'req-3d-first',
        fields: {
          prompt: 'Build a 3D crystal arena defense game',
          title: 'Crystal 3D Arena',
          style: '3d',
          orientation: 'landscape',
          runtimeKits: ['three-3d'],
        },
      });
      assert.equal(replayFirst.projectId, takeover.projectId);
      assert.equal(replayFirst.alreadyExists, undefined);
      assert.equal(replayFirst.note, undefined);
      await assert.rejects(
        creator.createGame(turn, {
          action: 'create',
          requestId: 'req-3d-first',
          fields: { prompt: 'Different brief', title: 'Different' },
        }),
        status(409),
      );
    } finally {
      forgetGameProjects(ownerDir);
      await rm(dedicatedDir, { recursive: true, force: true });
    }
  });

  test('two independent replicas racing concurrently on the same turn create only one game and bound wait time (OPEND-6677)', async () => {
    const sharedDir = await mkdtemp(path.join(tmpdir(), 'cloud-game-replicas-'));
    const replicaADir = path.join(sharedDir, 'replica-a');
    const replicaBDir = path.join(sharedDir, 'replica-b');
    await Promise.all([mkdir(replicaADir, { recursive: true }), mkdir(replicaBDir, { recursive: true })]);
    const ownerDirA = cloudDataDir(replicaADir, OWNER);
    const ownerDirB = cloudDataDir(replicaBDir, OWNER);
    const sharedProjects = memoryChatProjects();

    // Shared backing store matching `createPgGameStores` (atomic receipts + advisory lock across independent replicas).
    const storedGames = new Map<string, StoredGameRecord>();
    const storedReceipts = new Map<string, { intent: GameReceiptRecord; completion?: GameReceiptRecord }>();
    const makeSharedGameStore = (): GameStore => ({
      read: async id => {
        const found = storedGames.get(id);
        return found ? structuredClone(found) : null;
      },
      ids: async () => [...storedGames.keys()].sort(),
      save: async game => {
        if (!storedGames.has(game.id)) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
        storedGames.set(game.id, structuredClone(game));
      },
      remove: async id => { storedGames.delete(id); },
      readIntent: async key => {
        const intent = storedReceipts.get(key)?.intent;
        return intent ? structuredClone(intent) : undefined;
      },
      installIntent: async (key, intent) => {
        const existing = storedReceipts.get(key)?.intent;
        if (!existing) {
          storedReceipts.set(key, { intent: structuredClone(intent) });
          return structuredClone(intent);
        }
        if (existing.fingerprint !== intent.fingerprint) {
          throw Object.assign(new Error('requestId was already used for a different game'), { code: GAME_RECEIPT_CONFLICT });
        }
        return structuredClone(existing);
      },
      readCompletion: async key => {
        const completion = storedReceipts.get(key)?.completion;
        return completion ? structuredClone(completion) : undefined;
      },
      complete: async (key, completion, game) => {
        const entry = storedReceipts.get(key);
        if (!entry) throw new Error(`Missing receipt ${key}`);
        if (entry.completion) return structuredClone(entry.completion);
        entry.completion = structuredClone(completion);
        if (!storedGames.has(game.id)) storedGames.set(game.id, structuredClone(game));
        return structuredClone(completion);
      },
      settle: async (_key, completion) => {
        const found = storedGames.get(completion.gameId);
        return found ? structuredClone(found) : null;
      },
      place: async game => { storedGames.set(game.id, structuredClone(game)); },
      withDeliveryLock: (id, work) => withProcessLock(path.join(sharedDir, `.delivery-${id}.lock`), work),
    });

    let createProjectCalls = 0;
    let enteredShelf!: () => void;
    let releaseShelf!: () => void;
    let gateActive = false;
    const armGate = () => {
      gateActive = true;
      const entered = new Promise<void>(resolve => { enteredShelf = resolve; });
      const released = new Promise<void>(resolve => { releaseShelf = resolve; });
      return { entered, released };
    };
    let gate = armGate();
    const gatedShelf = {
      ...shelf.client,
      async createProject(input: { requestId: string; files?: Array<{ path: string; body: Uint8Array | string }> }) {
        createProjectCalls += 1;
        if (gateActive) {
          gateActive = false;
          enteredShelf();
          await gate.released;
        }
        return shelf.client.createProject(input as never);
      },
    } as unknown as ShelfClient;

    const makeReplica = (rootDir: string, turnCreateWaitMs: number) => {
      const cache = new Map<string, WorkspaceStore>();
      return createCloudGameTools({
        storeFor: async owner => {
          const key = `${owner.workspaceId}/${owner.userId}`;
          let store = cache.get(key);
          if (!store) {
            store = new WorkspaceStore(cloudDataDir(rootDir, owner));
            await mkdir(store.directory, { recursive: true });
            const games = gameProjectsFor(store.directory);
            games.setShelfClient(gatedShelf, rootDir);
            games.setGameStore(makeSharedGameStore());
            cache.set(key, store);
          }
          return store;
        },
        shelf: gatedShelf,
        projects: sharedProjects,
        revisionWaitMs: WAIT_MS,
        turnCreateWaitMs,
        tmpDir: snapshotDir,
        mountProject: async (_owner, _turn, project): Promise<PilotProjectMount> =>
          ({ name: project.projectId, shelfProjectId: project.shelfProjectId!, path: `/workspace/projects/${project.projectId}/`, access: 'rw', writable: true }),
      });
    };

    try {
      const replicaA = makeReplica(replicaADir, 5_000);
      const replicaB = makeReplica(replicaBDir, 5_000);
      const chatId = 'chat-two-replicas';
      const turn1 = claims({ chatId, turnId: 'og-turn:replicas:1' });

      // Start Replica A first and pause it inside Shelf, then race Replica B with a different requestId and brief.
      const pendingA = replicaA.createGame(turn1, {
        action: 'create',
        requestId: 'req-rep-a',
        fields: { prompt: 'Replica A game', title: 'Replica A Game' },
      });
      await gate.entered;
      const pendingB = replicaB.createGame(turn1, {
        action: 'create',
        requestId: 'req-rep-b',
        fields: { prompt: 'Replica B game', title: 'Replica B Game' },
      });
      await new Promise(resolve => setTimeout(resolve, 60));
      releaseShelf();
      const [resA, resB] = await Promise.all([pendingA, pendingB]);
      assert.equal(createProjectCalls, 1, 'only one Shelf project is created across concurrent replicas');
      assert.equal(resA.projectId, resB.projectId);
      assert.equal(resA.title, 'Replica A Game');
      assert.equal(resB.title, 'Replica A Game');
      assert.equal(resA.alreadyExists, undefined);
      assert.equal(resB.alreadyExists, true);
      assert.match(resB.note ?? '', new RegExp(resA.projectId));

      // Cross-replica check: Replica B distinguishes same requestId replay vs different requestId with identical brief.
      const replayOnB = await replicaB.createGame(turn1, {
        action: 'create',
        requestId: 'req-rep-a',
        fields: { prompt: 'Replica A game', title: 'Replica A Game' },
      });
      assert.deepEqual(replayOnB, resA);
      const sameBriefDiffReqOnB = await replicaB.createGame(turn1, {
        action: 'create',
        requestId: 'req-rep-c',
        fields: { prompt: 'Replica A game', title: 'Replica A Game' },
      });
      assert.equal(sameBriefDiffReqOnB.projectId, resA.projectId);
      assert.equal(sameBriefDiffReqOnB.alreadyExists, true);
      assert.equal(createProjectCalls, 1);

      // Bounded wait timeout: Replica B times out with retryable 503 instead of hanging or creating a second game.
      const shortWaitReplicaB = makeReplica(replicaBDir, 80);
      gate = armGate();
      const turn2 = claims({ chatId, turnId: 'og-turn:replicas:2' });
      const slowA = replicaA.createGame(turn2, {
        action: 'create',
        requestId: 'req-slow-a',
        fields: { prompt: 'Slow create', title: 'Slow Game' },
      });
      await gate.entered;
      const started = Date.now();
      await assert.rejects(
        shortWaitReplicaB.createGame(turn2, {
          action: 'create',
          requestId: 'req-waiter-b',
          fields: { prompt: 'Waiter create', title: 'Waiter Game' },
        }),
        status(503, 'game_creation_in_progress'),
      );
      assert.ok(Date.now() - started < 2_000, 'bounded wait returns promptly instead of waiting indefinitely');
      assert.equal(createProjectCalls, 2, 'timed-out waiter never starts a second Shelf create');
      releaseShelf();
      const finishedA = await slowA;
      assert.equal(finishedA.title, 'Slow Game');
      // Let any background lock attempt from the timed-out waiter settle and verify it performs zero writes.
      await new Promise(resolve => setTimeout(resolve, 60));
      assert.equal(createProjectCalls, 2);
      const retryAfterA = await shortWaitReplicaB.createGame(turn2, {
        action: 'create',
        requestId: 'req-waiter-b',
        fields: { prompt: 'Waiter create', title: 'Waiter Game' },
      });
      assert.equal(retryAfterA.projectId, finishedA.projectId);
      assert.equal(retryAfterA.alreadyExists, true);
      assert.equal(createProjectCalls, 2);
    } finally {
      forgetGameProjects(ownerDirA);
      forgetGameProjects(ownerDirB);
      await rm(sharedDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  test('MCP opendesign_project_write(studio="game", action="create") returns existing turn game with alreadyExists + note (OPEND-6677)', async () => {
    const store = await storeFor(OWNER);
    const chat = await superAgentConversations(store).create({ title: 'MCP turn guard' });
    const file = await superAgentConversations(store).file(chat.id);
    const turnId = `og-turn:${chat.id}:1`;
    const saved = JSON.parse(await readFile(file, 'utf8'));
    await writeFile(file, JSON.stringify({
      ...saved,
      state: 'running',
      remote: {
        session: { seq: 1, instructionsVersion: 1 },
        activeInput: { requestId: turnId, sessionId: 'p-mcp', startedAt: Date.now() },
      },
    }));
    const mcpTools = createCloudGameTools({
      storeFor, shelf: shelf.client, projects, revisionWaitMs: WAIT_MS, tmpDir: snapshotDir,
      mountProject: async (_owner, _turn, project): Promise<PilotProjectMount> =>
        ({ name: project.projectId, shelfProjectId: project.shelfProjectId!, path: `/workspace/projects/${project.projectId}/`, access: 'rw', writable: true }),
    });
    const authStore = new InMemoryAuthStore();
    authStore.seedWorkspace(OWNER);
    const secret = 'm'.repeat(32);
    const config = parseConfig({
      NODE_ENV: 'test', WORKER_ROLE: 'api', APP_PUBLIC_ORIGIN: 'https://game.example.test',
      AUTH_MODE: 'oidc', OIDC_ISSUER: 'https://idp.example.test', OIDC_CLIENT_ID: 'game',
      SESSION_SECRET: secret, MODEL_GATEWAY_MODE: 'mock', DATABASE_URL: 'postgres://localhost/test',
      REDIS_URL: 'redis://localhost',
    });
    const { accessToken } = await issuePilotTurnTokens(authStore, secret, claims({ chatId: chat.id, turnId }));
    const app = createMcpHttpRoutes({
      config,
      dispatcher: new McpToolDispatcher(config, { pilotGames: mcpTools }),
      sessionStore: new InMemoryMcpSessionStore(),
      auth: { config, store: authStore, isPilotTurnActive: mcpTools.isPilotTurnActive },
    });
    const invokeCreate = async (args: Record<string, unknown>) => {
      const response = await app.request('https://game.example.test/mcp', {
        method: 'POST',
        headers: {
          Host: 'game.example.test', 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0', id: 1, method: 'tools/call',
          params: { name: 'opendesign_project_write', arguments: { studio: 'game', action: 'create', ...args } },
        }),
      });
      assert.equal(response.status, 200);
      return (await response.json()).result;
    };

    const firstRes = await invokeCreate({ requestId: 'mcp-req-1', prompt: 'Arcade shooter', title: 'Star Blaster' });
    assert.notEqual(firstRes.isError, true, JSON.stringify(firstRes));
    assert.equal(firstRes.structuredContent.alreadyExists, undefined);
    assert.equal(firstRes.structuredContent.note, undefined);

    const secondRes = await invokeCreate({ requestId: 'mcp-req-2', prompt: 'Different arcade game', title: 'Laser Run' });
    assert.notEqual(secondRes.isError, true, JSON.stringify(secondRes));
    assert.equal(secondRes.structuredContent.projectId, firstRes.structuredContent.projectId);
    assert.equal(secondRes.structuredContent.title, 'Star Blaster');
    assert.deepEqual(secondRes.structuredContent.mount, firstRes.structuredContent.mount);
    assert.equal(secondRes.structuredContent.alreadyExists, true);
    assert.match(String(secondRes.structuredContent.note ?? ''), new RegExp(firstRes.structuredContent.projectId));
    assert.equal(JSON.parse(secondRes.content[0].text).alreadyExists, true);
  });

  test('duplicate copies a game the conversation has mounted, even read-only, into a writable game', async () => {
    const creator = createCloudGameTools({
      storeFor, shelf: shelf.client, projects, revisionWaitMs: WAIT_MS, tmpDir: snapshotDir,
      mountProject: async (_owner, _turn, project) =>
        ({ name: project.projectId, shelfProjectId: project.shelfProjectId!, path: `/workspace/projects/${project.projectId}/`, access: 'rw', writable: true }),
    });
    const chatId = 'chat-that-copies';
    const duplicate = { action: 'duplicate' as const, requestId: 'req-copy', sourceGameId: gameId };
    await assert.rejects(creator.createGame(claims({ chatId }), duplicate), status(403, 'project_not_mounted'));
    await projects.forOwner(OWNER).add(chatId, { studio: 'game', projectId: gameId, shelfProjectId: projectId, access: 'ro' });
    const copy = await creator.createGame(claims({ chatId }), duplicate);
    assert.notEqual(copy.projectId, gameId);
    assert.deepEqual((await projects.forOwner(OWNER).list(chatId)).map(item => [item.projectId, item.access]), [[gameId, 'ro'], [copy.projectId, 'rw']]);
    assert.equal((await creator.createGame(claims({ chatId }), duplicate)).projectId, copy.projectId, 'the same request returns the same copy');

    const noTable = createCloudGameTools({ storeFor, shelf: shelf.client, projects: undefined });
    await assert.rejects(noTable.createGame(claims({ chatId }), duplicate), status(503, 'projects_unavailable'));
  });

  test('create makes a design project from a template, records it as writable and mounts it (OPEND-6489)', async () => {
    const mounts: Array<{ chatId: string; projectId: string; shelfProjectId?: string; access: string }> = [];
    let failMount = true;
    const creator = createCloudGameTools({
      storeFor, shelf: shelf.client, projects, revisionWaitMs: WAIT_MS, tmpDir: snapshotDir,
      mountProject: async (_owner, turn, project): Promise<PilotProjectMount> => {
        mounts.push({ chatId: turn.chatId, ...project });
        if (failMount) throw new PilotSessionError('pilot_unavailable', 'Pilot is restarting.');
        return { name: project.projectId, shelfProjectId: project.shelfProjectId!, path: `/workspace/projects/${project.projectId}/`, writable: true };
      },
    });
    const designs = designProjectsFor((await storeFor(OWNER)).directory);
    const shelfOf = designs.shelfProject.bind(designs);
    const chatId = 'chat-that-designs';
    const create = { requestId: 'req-deck', title: 'Launch deck', templateId: 'dashboard' };
    try {
      // A design project kept on disk has no Shelf project to mount.
      await assert.rejects(creator.createDesign(claims({ chatId }), create), status(503, 'design_not_on_shelf'));
      designs.shelfProject = async id => { await designs.get(id); return `shelf-${id}`; };

      // The mount fails: the project and its record stay, and repeating the call mounts the same project.
      await assert.rejects(creator.createDesign(claims({ chatId }), create), status(503, 'pilot_unavailable'));
      failMount = false;
      const created = await creator.createDesign(claims({ chatId }), create);
      assert.equal(created.studio, 'design');
      assert.equal(created.title, 'Launch deck');
      assert.deepEqual(created.mount, { path: `/workspace/projects/${created.projectId}/`, writable: true });
      assert.deepEqual((await projects.forOwner(OWNER).list(chatId)).map(item => [item.studio, item.projectId, item.shelfProjectId, item.access]),
        [['design', created.projectId, `shelf-${created.projectId}`, 'rw']]);
      assert.deepEqual(mounts.slice(-2).map(mount => mount.projectId), [created.projectId, created.projectId]);

      // Another design create in the SAME turn with a different requestId is NOT capped by the game turn guard.
      const secondInTurn = await creator.createDesign(claims({ chatId }), { requestId: 'req-deck-2', title: 'Second deck', templateId: 'dashboard' });
      assert.notEqual(secondInTurn.projectId, created.projectId);

      // The same request ID in another conversation makes another project.
      const elsewhere = await creator.createDesign(claims({ chatId: 'another-chat' }), create);
      assert.notEqual(elsewhere.projectId, created.projectId);

      // Poster, document, and slides/ppt aliases normalize cleanly through createDesign.
      const poster = await creator.createDesign(claims({ chatId }), { requestId: 'req-poster', title: 'Launch Poster', scenario: 'poster' });
      assert.equal(poster.scenario, 'poster');
      const doc = await creator.createDesign(claims({ chatId }), { requestId: 'req-doc', title: 'Spec Doc', scenario: 'document' });
      assert.equal(doc.scenario, 'document');
      const fromSlides = await creator.createDesign(claims({ chatId }), { requestId: 'req-slides', title: 'Slides Deck', scenario: 'slides' });
      assert.equal(fromSlides.scenario, 'deck');
      const fromPpt = await creator.createDesign(claims({ chatId }), { requestId: 'req-ppt', title: 'Pitch PPT', scenario: 'ppt' });
      assert.equal(fromPpt.scenario, 'deck');

      await assert.rejects(creator.createDesign(claims({ chatId }), { requestId: 'req-missing', templateId: 'no-such-template' }), status(404));
    } finally {
      designs.shelfProject = shelfOf;
    }
  });

  // Runs last: it commits revisions after r3.
  test('capture_cover makes the screenshot the Agent saved in the revision the cover, without a browser', async () => {
    const games = gameProjectsFor((await storeFor(OWNER)).directory);
    const coverOf = async () => JSON.parse(await readFile(path.join(games.root, gameId, 'game.json'), 'utf8')).cover;
    const capture = (revision: string) => tools.callGameTool(claims(), call('openmotion_game_capture_cover', { id: gameId }, revision));
    const before = await coverOf();

    await assert.rejects(capture(r2), status(404, 'GAME_COVER_NOT_FOUND'));
    const notImage = shelf.commit(projectId, { 'index.html': playableHtml, 'assets/cover.png': 'not an image' });
    await assert.rejects(capture(notImage), status(400, 'GAME_COVER_INVALID'));
    const truncatedHeaderOnly = shelf.commit(projectId, { 'index.html': playableHtml, 'assets/cover.png': pngHeader(1280, 720) });
    await assert.rejects(capture(truncatedHeaderOnly), status(400, 'GAME_COVER_INVALID'));
    const tooSmall = shelf.commit(projectId, { 'index.html': playableHtml, 'assets/cover.png': scenePng(320, 180) });
    await assert.rejects(capture(tooSmall), status(400, 'GAME_COVER_INVALID'));
    const blank = shelf.commit(projectId, { 'index.html': playableHtml, 'assets/cover.png': solidPng(1280, 720) });
    await assert.rejects(capture(blank), status(422, 'GAME_BLANK_SCREEN'));
    assert.equal(await coverOf(), before, 'a rejected cover leaves the game unchanged');

    // The cover is checked at the revision the call names, not at a later one (OPEND-6489).
    const pinnedTooSmall = shelf.commit(projectId, { 'index.html': playableHtml, 'assets/cover.png': scenePng(320, 180) });
    shelf.commit(projectId, { 'index.html': playableHtml, 'assets/cover.png': scenePng(1280, 720) });
    await assert.rejects(capture(pinnedTooSmall), status(400, 'GAME_COVER_INVALID'));
    assert.equal(await coverOf(), before);
    const pinnedGood = shelf.commit(projectId, { 'index.html': playableHtml, 'assets/cover.png': scenePng(1280, 720) });
    shelf.commit(projectId, { 'index.html': playableHtml });
    const pinned = await capture(pinnedGood) as { cover: string };
    assert.equal(pinned.cover, 'assets/cover.png');

    const validCoverBytes = scenePng(1280, 720);
    const saved = shelf.commit(projectId, { 'index.html': playableHtml, 'main.js': playableMain, 'assets/cover.png': validCoverBytes });
    const commits = shelf.commits();
    const coverUrlBefore = (await games.get(gameId)).cover;
    await new Promise(resolve => setTimeout(resolve, 5));
    const captured = await kernelCall('opendesign_studio_action', { action: 'capture_cover' }, saved);
    assert.equal(captured.cover, 'assets/cover.png');
    assert.equal(captured.revision, saved);
    const current = await games.get(gameId);
    assert.equal(captured.game.cover, current.playUrl.replace(/index\.html$/, '') + `assets/cover.png?updatedAt=${encodeURIComponent(current.updatedAt)}`);
    assert.notEqual(current.cover, coverUrlBefore, 'a captured cover gets a new URL so edge caches cannot serve the old image');
    assert.equal(await coverOf(), 'assets/cover.png');
    const served = await games.staticFile(gameId, 'assets/cover.png');
    assert.equal(served.mime, 'image/png');
    assert.deepEqual(served.data, validCoverBytes);
    assert.equal(shelf.commits(), commits, 'the tool never writes Shelf');
    assert.deepEqual(await readdir(snapshotDir), [], 'no snapshot is made');
  });

  test('validate records selfTestReport + 1–3 gameplayScreenshots, enforces write access, and ignores cover/screenshot churn on delivery', async () => {
    const store = await storeFor(OWNER);
    const games = gameProjectsFor(store.directory);
    const shot1 = scenePng(800, 450);
    const shot2 = scenePng(800, 450);
    const shot3 = scenePng(800, 450);
    const shot4 = scenePng(800, 450);

    const revWithShots = shelf.commit(projectId, {
      'index.html': playableHtml,
      'main.js': playableMain,
      'assets/playtest-shot-1.png': shot1,
      'assets/playtest-shot-2.png': shot2,
      'assets/playtest-shot-3.png': shot3,
      'assets/playtest-shot-4.png': shot4,
    });

    // Read-only mounted reference games cannot record selfTestReport writes.
    const roChat = 'chat-ro-selftest';
    await projects.forOwner(OWNER).add(roChat, { studio: 'game', projectId: gameId, shelfProjectId: projectId, access: 'ro' });
    await assert.rejects(
      tools.callGameTool(claims({ chatId: roChat }), {
        ...call('openmotion_game_validate', {
          id: gameId,
          selfTestReport: { outcome: 'verified', checks: [{ name: 'boot', pass: true }] },
        }, revWithShots),
        write: true,
      }),
      status(403, 'project_read_only'),
    );

    // Invalid traversal paths, missing screenshot files, blank PNG screenshots, and failed checks are rejected.
    await assert.rejects(
      tools.callGameTool(claims(), {
        ...call('openmotion_game_validate', {
          id: gameId,
          selfTestReport: { outcome: 'verified', checks: [{ name: 'boot', pass: true }], screenshotPaths: ['../secret.png'] },
        }, revWithShots),
        write: true,
      }),
      status(400, 'INVALID_ARGUMENT'),
    );
    await assert.rejects(
      tools.callGameTool(claims(), {
        ...call('openmotion_game_validate', {
          id: gameId,
          selfTestReport: { outcome: 'verified', checks: [{ name: 'boot', pass: true }], screenshotPaths: ['assets/missing-shot.png'] },
        }, revWithShots),
        write: true,
      }),
      status(404, 'GAME_SCREENSHOT_NOT_FOUND'),
    );
    await assert.rejects(
      tools.callGameTool(claims(), {
        ...call('openmotion_game_validate', {
          id: gameId,
          selfTestReport: { outcome: 'verified', checks: [{ name: 'score', pass: false }] },
        }, revWithShots),
        write: true,
      }),
      status(422, 'GAME_SELF_TEST_FAILED'),
    );
    const revBlankShot = shelf.commit(projectId, {
      'index.html': playableHtml,
      'main.js': playableMain,
      'assets/playtest-shot-1.png': solidPng(640, 360),
    });
    await assert.rejects(
      tools.callGameTool(claims(), {
        ...call('openmotion_game_validate', {
          id: gameId,
          selfTestReport: { outcome: 'verified', checks: [{ name: 'boot', pass: true }], screenshotPath: 'assets/playtest-shot-1.png' },
        }, revBlankShot),
        write: true,
      }),
      status(422, 'GAME_BLANK_SCREEN'),
    );

    // Kernel MCP opendesign_verify(verifier="validate") normalizes screenshotPaths + legacy screenshotPath, deduplicating and capping to 3.
    const verified = await kernelCall('opendesign_verify', {
      verifier: 'validate',
      params: {
        selfTestReport: {
          outcome: 'verified',
          checks: [{ name: 'boot', pass: true }, { name: 'move', pass: true, detail: 'x advanced' }],
          screenshotPaths: [
            './assets/playtest-shot-1.png',
            'assets/playtest-shot-1.png',
            'assets/playtest-shot-2.png',
            'assets/playtest-shot-3.png',
          ],
          screenshotPath: 'assets/playtest-shot-4.png',
        },
      },
    }, revWithShots);
    assert.equal(verified.passed, true);
    assert.equal(verified.selfTestVerification.outcome, 'verified');
    assert.equal(verified.selfTestVerification.shelfRevision, revWithShots);
    assert.deepEqual(verified.gameplayScreenshots, [
      'assets/playtest-shot-1.png',
      'assets/playtest-shot-2.png',
      'assets/playtest-shot-3.png',
    ]);

    const reloaded = await games.get(gameId);
    assert.equal(reloaded.selfTestVerification?.outcome, 'verified');
    assert.deepEqual(reloaded.gameplayScreenshots, [
      'assets/playtest-shot-1.png',
      'assets/playtest-shot-2.png',
      'assets/playtest-shot-3.png',
    ]);

    // update_meta also normalizes, persists, and clears gameplayScreenshots via MCP.
    await kernelCall('opendesign_project_write', {
      action: 'update_meta',
      params: { gameplayScreenshots: ['assets/playtest-shot-2.png', 'assets/playtest-shot-1.png', 'assets/playtest-shot-2.png'] },
    }, revWithShots);
    assert.deepEqual((await games.get(gameId)).gameplayScreenshots, ['assets/playtest-shot-2.png', 'assets/playtest-shot-1.png']);
    await kernelCall('opendesign_project_write', { action: 'update_meta', params: { gameplayScreenshots: null } }, revWithShots);
    assert.equal((await games.get(gameId)).gameplayScreenshots, undefined);

    // Content-addressed Shelf delivery check: adding cover/playtest screenshots keeps selfTestVerification="verified",
    // whereas editing playable source (main.js) without re-verifying transitions outcome to "unverified_missing".
    const casFiles = new Map<string, Buffer>([
      ['index.html', Buffer.from(playableHtml)],
      ['main.js', Buffer.from(playableMain)],
      ['assets/playtest-shot-1.png', shot1],
    ]);
    let casRev = 'cas-1';
    const casShelf = {
      async getRevision() { return { revision: casRev }; },
      async list(input: { revision?: string }) {
        const rev = input.revision ?? casRev;
        const entries = [...casFiles.entries()]
          .sort(([a], [b]) => (a < b ? -1 : 1))
          .map(([name, body]) => ({
            kind: 'file' as const,
            path: name,
            size: body.length,
            etag: createHash('sha256').update(body).digest('hex'),
          }));
        return { revision: rev, entries };
      },
      async read(input: { path: string; revision?: string }) {
        const body = casFiles.get(input.path)!;
        return {
          status: 'ok' as const,
          body: new Uint8Array(body),
          revision: input.revision ?? casRev,
          etag: createHash('sha256').update(body).digest('hex'),
        };
      },
      async stat(input: { path: string }) {
        const body = casFiles.get(input.path);
        return body ? { path: input.path, size: body.length, etag: createHash('sha256').update(body).digest('hex') } : null;
      },
    } as unknown as ShelfClient;

    const casTools = createCloudGameTools({ storeFor, shelf: casShelf, projects, revisionWaitMs: WAIT_MS, tmpDir: snapshotDir });
    await casTools.callGameTool(claims(), {
      ...call('openmotion_game_validate', {
        id: gameId,
        selfTestReport: {
          outcome: 'verified',
          checks: [{ name: 'boot', pass: true }],
          screenshotPath: 'assets/playtest-shot-1.png',
        },
      }, 'cas-1'),
      write: true,
    });
    assert.equal((await games.get(gameId)).selfTestVerification?.outcome, 'verified');

    // Follow-up commit adding cover + another playtest screenshot does NOT invalidate selfTestVerification!
    casFiles.set('assets/cover.png', scenePng(1280, 720));
    casFiles.set('assets/playtest-shot-2.png', shot2);
    casRev = 'cas-2';
    assert.equal(await checkPilotDelivery({ gameId, games, shelf: casShelf, revision: 'cas-2' }), 'delivered');
    assert.equal((await games.get(gameId)).selfTestVerification?.outcome, 'verified');

    // Screenshot-only turn afterwards reports 'unchanged' (no spurious delivery loop) and stays 'verified'.
    casFiles.set('assets/playtest-shot-3.png', shot3);
    casRev = 'cas-3';
    assert.equal(await checkPilotDelivery({ gameId, games, shelf: casShelf, revision: 'cas-3' }), 'unchanged');
    assert.equal((await games.get(gameId)).selfTestVerification?.outcome, 'verified');

    // Editing playable JS without submitting a new selfTestReport marks selfTestVerification 'unverified_missing'.
    casFiles.set('main.js', Buffer.from(playableMain + '\n// speed tweaked\n'));
    casRev = 'cas-4';
    assert.equal(await checkPilotDelivery({ gameId, games, shelf: casShelf, revision: 'cas-4' }), 'delivered');
    assert.equal((await games.get(gameId)).selfTestVerification?.outcome, 'unverified_missing');
  });

  test('blank-screen detection rejects solid JPEG/WebP/GIF/AVIF screenshots, corrupt payloads, and non-PNG blank covers', async () => {
    const makeSolid = (fmt: 'jpeg' | 'webp' | 'gif' | 'avif', bg: { r: number; g: number; b: number }, width = 320, height = 180) =>
      sharp({ create: { width, height, channels: 3, background: bg } })[fmt]().toBuffer();

    const makeScene = async (fmt: 'jpeg' | 'webp', width = 320, height = 180) => {
      const raw = Buffer.alloc(width * height * 3);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const offset = (y * width + x) * 3;
          const stripe = (Math.floor(x / 32) + Math.floor(y / 32)) % 2 === 0;
          raw[offset] = stripe ? 32 : 220;
          raw[offset + 1] = stripe ? 64 : 140;
          raw[offset + 2] = stripe ? 180 : 40;
        }
      }
      return sharp(raw, { raw: { width, height, channels: 3 } })[fmt]().toBuffer();
    };

    const [blankJpg, blankWebpNavy, blankGif, blankAvif, blankCoverJpg, validJpg, validWebp, largeBlankJpg, largeValidWebp] = await Promise.all([
      makeSolid('jpeg', { r: 0, g: 0, b: 0 }),
      // Dark navy WebP triggers lossy chroma dithering (+/-2 per channel) that exact RGBA matching misses.
      makeSolid('webp', { r: 26, g: 27, b: 38 }),
      makeSolid('gif', { r: 255, g: 255, b: 255 }),
      makeSolid('avif', { r: 17, g: 85, b: 153 }),
      makeSolid('jpeg', { r: 12, g: 16, b: 24 }, 1280, 720),
      makeScene('jpeg'),
      makeScene('webp'),
      makeSolid('jpeg', { r: 0, g: 0, b: 0 }, 1600, 900),
      makeScene('webp', 1600, 900),
    ]);

    // Verify bounded downscale path on >1024px images directly.
    assert.equal((await analyzeImageFrame(largeBlankJpg))?.isBlank, true);
    assert.equal((await analyzeImageFrame(largeValidWebp))?.isBlank, false);

    for (const [shotName, payload] of [
      ['assets/playtest-blank.jpg', blankJpg],
      ['assets/playtest-blank.webp', blankWebpNavy],
      ['assets/playtest-blank.gif', blankGif],
      ['assets/playtest-blank.avif', blankAvif],
    ] as const) {
      const rev = shelf.commit(projectId, {
        'index.html': playableHtml,
        'main.js': playableMain,
        [shotName]: payload,
      });
      await assert.rejects(
        tools.callGameTool(claims(), {
          ...call('openmotion_game_validate', {
            id: gameId,
            selfTestReport: { outcome: 'verified', checks: [{ name: 'boot', pass: true }], screenshotPath: shotName },
          }, rev),
          write: true,
        }),
        status(422, 'GAME_BLANK_SCREEN'),
        `${shotName} must be rejected as blank`,
      );
    }

    // Corrupt non-image payload and bare-IHDR truncated PNG screenshots are rejected with GAME_SCREENSHOT_INVALID.
    const revCorrupt = shelf.commit(projectId, {
      'index.html': playableHtml,
      'main.js': playableMain,
      'assets/playtest-corrupt.jpg': Buffer.from('not a real image'),
      'assets/playtest-truncated.png': pngHeader(800, 450),
    });
    for (const invalidShot of ['assets/playtest-corrupt.jpg', 'assets/playtest-truncated.png']) {
      await assert.rejects(
        tools.callGameTool(claims(), {
          ...call('openmotion_game_validate', {
            id: gameId,
            selfTestReport: { outcome: 'verified', checks: [{ name: 'boot', pass: true }], screenshotPath: invalidShot },
          }, revCorrupt),
          write: true,
        }),
        status(400, 'GAME_SCREENSHOT_INVALID'),
      );
    }

    // A monochrome JPEG saved at assets/cover.png is caught by capture_cover's blank-screen check.
    const revBlankCoverJpg = shelf.commit(projectId, {
      'index.html': playableHtml,
      'main.js': playableMain,
      'assets/cover.png': blankCoverJpg,
    });
    await assert.rejects(
      tools.callGameTool(claims(), call('openmotion_game_capture_cover', { id: gameId }, revBlankCoverJpg)),
      status(422, 'GAME_BLANK_SCREEN'),
    );

    // Real non-blank JPEG and WebP gameplay screenshots pass validation and persist cleanly.
    const revValidNonPng = shelf.commit(projectId, {
      'index.html': playableHtml,
      'main.js': playableMain,
      'assets/playtest-shot-1.jpg': validJpg,
      'assets/playtest-shot-2.webp': validWebp,
    });
    const accepted = await kernelCall('opendesign_verify', {
      verifier: 'validate',
      params: {
        selfTestReport: {
          outcome: 'verified',
          checks: [{ name: 'boot', pass: true }],
          screenshotPaths: ['assets/playtest-shot-1.jpg', 'assets/playtest-shot-2.webp'],
        },
      },
    }, revValidNonPng);
    assert.equal(accepted.passed, true);
    assert.equal(accepted.selfTestVerification.outcome, 'verified');
    assert.deepEqual(accepted.gameplayScreenshots, ['assets/playtest-shot-1.jpg', 'assets/playtest-shot-2.webp']);
  });

  test('listGames, getGameVersions, getDesign, and indexGameAssets honor conversation mount isolation and real Shelf indexing', async () => {
    const isolatedChatId = '00000000-0000-4000-8000-0000000000c9';
    const isolatedClaims = () => ({ ...claims(), chatId: isolatedChatId });
    const store = await storeFor(OWNER);
    const games = gameProjectsFor(store.directory);
    const { game } = await games.create({ prompt: 'Arcade Runner', multiplayer: false });
    const shelfProjectId = (await games.getShelfBinding(game.id))!;
    const heroPng = scenePng(64, 64);
    const rev = shelf.commit(shelfProjectId, {
      'index.html': '<!doctype html><html><body></body></html>',
      'assets/hero.png': heroPng,
    });
    await projects.forOwner(OWNER).add(isolatedChatId, { studio: 'game', projectId: game.id, shelfProjectId, access: 'rw' });

    const indexedPayloads: LibraryIndexInput[] = [];
    let receipt: Record<string, unknown> | undefined;
    setLibraryAccess(store.directory, {
      queueCancelledOutputs: async () => assert.fail('game tools do not index cancelled conversation outputs'),
      index: async input => {
        indexedPayloads.push(input);
        if (input.checkJobId) return { queued: 0, receipts: [receipt] };
        return { queued: input.files.length };
      },
      versionFile: async () => null,
    });
    try {
      const listed = await tools.listGames(isolatedClaims());
      assert.equal(listed.studio, 'game');
      assert.equal(listed.total, 1);
      assert.equal((listed.games as Array<{ projectId: string }>)[0].projectId, game.id);

      const versions = await tools.getGameVersions(isolatedClaims(), { gameId: game.id, revisions: { single: rev } });
      assert.deepEqual(versions, {
        studio: 'game',
        projectId: game.id,
        versioningSupported: false,
        currentRevision: rev,
        versions: [{ versionId: rev, revision: rev, current: true }],
      });

      const indexed = await tools.indexGameAssets(isolatedClaims(), {
        gameId: game.id,
        paths: ['assets/hero.png'],
        revisions: { single: rev },
      });
      assert.deepEqual(indexed, {
        studio: 'game',
        projectId: game.id,
        revision: rev,
        indexedPaths: ['assets/hero.png'],
        queued: 1,
      });
      assert.equal(indexedPayloads.length, 1);
      assert.equal(indexedPayloads[0].projectId, shelfProjectId);
      assert.equal(indexedPayloads[0].revision, rev);
      assert.deepEqual(indexedPayloads[0].files.map(f => f.path), ['assets/hero.png']);

      const { superAgentConversations } = await import('../gateway/super-agent.ts');
      const chat = await superAgentConversations(store).create({ title: 'Standalone' });
      const { projectId: storageId } = await shelf.client.createProject({ requestId: 'outputs', title: 'Outputs' });
      const outputRev = shelf.commit(storageId, { 'assets/hero.png': heroPng });
      const outputClaims = claims({ chatId: chat.id });
      const outputCall = {
        outputPath: 'assets/hero.png',
        revisions: { byProject: { [storageId]: outputRev, [shelfProjectId]: rev } },
      };
      await assert.rejects(tools.indexGameAssets(outputClaims, outputCall), status(403, 'project_not_mounted'));
      await writeFile(path.join(store.directory, 'super-agent', 'chats', chat.id + '.json'), JSON.stringify({
        ...chat, remote: { outputsShelfProjectId: storageId, session: {
          seq: 1, modelProvider: 'test', modelId: 'test', instructionsVersion: 1,
          mounts: [{ projectId: '_outputs', shelfProjectId: storageId, access: 'rw' }],
        } },
      }));
      for (const gameId of [storageId, game.id]) {
        await assert.rejects(tools.indexGameAssets(outputClaims, { gameId, revisions: outputCall.revisions, paths: [outputCall.outputPath] }), status(403, 'project_not_mounted'));
      }
      await assert.rejects(tools.indexGameAssets(outputClaims, {
        ...outputCall, revisions: { byProject: { [shelfProjectId]: rev }, single: rev },
      }), status(400, 'shelf_revision_required'));
      assert.equal(indexedPayloads.length, 1);
      const output = await tools.indexGameAssets(outputClaims, outputCall);
      assert.equal(output.source, 'conversation_outputs');
      assert.equal(output.projectId, undefined);
      assert.equal(indexedPayloads[1].source, 'generated');
      assert.equal(indexedPayloads[1].projectId, storageId);
      assert.equal(indexedPayloads[1].revision, outputRev);
      const checkJobId = 'shelfidx__' + 'a'.repeat(64);
      const empty = shelf.commit(storageId, {});
      const check = { ...outputCall, revisions: { single: empty }, checkJobId };
      await assert.rejects(tools.indexGameAssets(outputClaims, { ...check, revisions: {} }), status(400, 'shelf_revision_required'));
      receipt = { path: outputCall.outputPath, status: 'pending', jobId: checkJobId };
      const checked = await tools.indexGameAssets(outputClaims, check);
      assert.deepEqual(checked.receipts, [receipt]);
      assert.deepEqual(indexedPayloads.at(-1)?.files, []);
      assert.equal(indexedPayloads.at(-1)?.revision, empty);
      assert.deepEqual(checked.indexedPaths, [outputCall.outputPath]);
      assert.equal(indexedPayloads.at(-1)?.checkPath, outputCall.outputPath);
      assert.equal(indexedPayloads.at(-1)?.checkJobId, checkJobId);

      // A stale mount must not let a real game ID select another project's Shelf files.
      const staleChat = 'stale-index-binding';
      await projects.forOwner(OWNER).add(staleChat, {
        studio: 'game', projectId: game.id, shelfProjectId: storageId, access: 'rw',
      });
      await assert.rejects(tools.indexGameAssets(claims({ chatId: staleChat }), {
        gameId: game.id, paths: [outputCall.outputPath], revisions: outputCall.revisions,
      }), status(403, 'project_not_mounted'));
      await assert.rejects(tools.indexGameAssets(claims({ chatId: staleChat }), {
        gameId: game.id, paths: [outputCall.outputPath], revisions: outputCall.revisions, checkJobId,
      }), status(403, 'project_not_mounted'));
      assert.equal(indexedPayloads.length, 3);
      receipt = { path: 'assets/missing.png', status: 'failed', reason: 'version_unavailable' };
      const gameCheck = await tools.indexGameAssets(isolatedClaims(), {
        gameId: game.id, paths: ['assets/missing.png'], revisions: { single: rev }, checkJobId,
      });
      assert.equal(indexedPayloads.at(-1)?.checkPath, 'assets/missing.png');
      assert.deepEqual(gameCheck.receipts, [receipt]);
      assert.deepEqual(gameCheck.indexedPaths, ['assets/missing.png']);
      receipt = { path: 'assets/hero.png', status: 'confirmed', assetId: 'hero', versionId: 'restored' };
      const restored = await tools.indexGameAssets(isolatedClaims(), {
        gameId: game.id, paths: ['assets/hero.png'], revisions: { single: rev }, checkJobId,
      });
      assert.deepEqual(restored.receipts, [receipt]);
      assert.equal(indexedPayloads.at(-1)?.game?.id, game.id);
      assert.equal(indexedPayloads.at(-1)?.checkPath, 'assets/hero.png');

      // Unmounted game and missing asset path fail cleanly
      await assert.rejects(
        tools.getGameVersions(isolatedClaims(), { gameId: 'unmounted-game', revisions: { single: rev } }),
        (error: Error & { status?: number }) => error.status === 403,
      );
      await assert.rejects(
        tools.indexGameAssets(isolatedClaims(), { gameId: game.id, paths: ['assets/missing.png'], revisions: { single: rev } }),
        (error: Error & { status?: number }) => error.status === 404,
      );

      // Mounted design project lookup succeeds; unmounted design project returns 403
      const design = await designProjectsFor(store.directory).create({
        title: 'Slide Deck',
        scenario: 'deck',
        requestId: 'req-design-get-test',
      });
      const createdDesignShelf = await shelf.client.createProject({
        requestId: 'req-design-shelf-seed',
        files: [
          { path: 'index.html', body: '<!doctype html><html><body>Slide Deck</body></html>' },
          { path: 'assets/poster.png', body: Buffer.from([137, 80, 78, 71]) },
        ],
      });
      const designShelfId = createdDesignShelf.projectId;
      await projects.forOwner(OWNER).add(isolatedChatId, { studio: 'design', projectId: design.id, shelfProjectId: designShelfId, access: 'rw' });
      const readDesign = await tools.getDesign(isolatedClaims(), design.id);
      assert.equal(readDesign.studio, 'design');
      assert.equal(readDesign.projectId, design.id);
      assert.equal(readDesign.title, 'Slide Deck');
      const indexedDesign = await tools.indexGameAssets(isolatedClaims(), {
        gameId: design.id,
        paths: ['assets/poster.png'],
        revisions: { byProject: { [designShelfId]: createdDesignShelf.revision } },
      });
      assert.equal(indexedDesign.studio, 'design');
      assert.equal(indexedDesign.projectId, design.id);
      assert.deepEqual(indexedDesign.indexedPaths, ['assets/poster.png']);
      assert.equal(indexedPayloads.at(-1)?.source, 'generated');
      const otherChat = claims({ chatId: randomUUID() });
      for (const [actor, id] of [
        [isolatedClaims(), 'unmounted-design'],
        [isolatedClaims(), game.id],
        [otherChat, design.id],
      ] as const) {
        await assert.rejects(tools.getDesign(actor, id), { status: 403, code: 'project_not_mounted' });
      }
      await projects.forOwner(OWNER).add(otherChat.chatId, { studio: 'design', projectId: design.id, shelfProjectId: designShelfId, access: 'ro' });
      const reference = await tools.getDesign(otherChat, design.id);
      assert.equal(reference.access, 'ro');
      assert.deepEqual(reference.mount, { path: `/workspace/refs/${design.id}/`, writable: false });
    } finally {
      setLibraryAccess(store.directory, undefined);
    }
  });

  test('applyDesignSystem writes DESIGN.md + tokens.css + link directly to Cloud Shelf without clobbering user HTML', async () => {
    const applyChatId = '00000000-0000-4000-8000-0000000000ca';
    const applyClaims = () => ({ ...claims(), chatId: applyChatId });
    const store = await storeFor(OWNER);
    const designs = designProjectsFor(store.directory);
    designs.setStores({
      records: diskDesignRecords(path.join(store.directory, 'design')),
      files: shelfDesignFiles({ client: shelf.client, ownerKey: 'test-cloud-owner' }),
      local: false,
    });

    const design = await designs.create({
      title: 'Cloud Shelf Slide Deck',
      scenario: 'deck',
      requestId: 'req-design-apply-shelf-test',
    });
    const designShelfId = (await designs.shelfProject(design.id))!;
    assert.ok(designShelfId, 'cloud design project must be backed by Shelf');
    await projects.forOwner(OWNER).add(applyChatId, {
      studio: 'design',
      projectId: design.id,
      shelfProjectId: designShelfId,
      access: 'rw',
    });

    // Apply a catalog Design System directly onto the Shelf-backed Design project without clobbering user HTML.
    const customHtml = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Custom Deck</title></head><body><section class="slide active"><h1>Custom Slide Copy</h1></section><script>window.__kept = true;</script></body></html>';
    const revEdited = shelf.commit(designShelfId, { 'index.html': customHtml });
    const appliedStripe = await tools.applyDesignSystem(applyClaims(), {
      projectId: design.id,
      designSystemId: 'stripe',
      requestId: 'req-apply-stripe',
      revisions: { byProject: { [designShelfId]: revEdited } },
    });
    assert.equal(appliedStripe.studio, 'design');
    assert.equal(appliedStripe.projectId, design.id);
    assert.equal(appliedStripe.designSystemId, 'stripe');
    assert.equal(appliedStripe.linkedEntry, 'index.html');
    assert.deepEqual(appliedStripe.files.sort(), ['DESIGN.md', 'index.html', 'tokens.css']);
    assert.notEqual(appliedStripe.revision, revEdited);
    assert.equal('tokensCss' in appliedStripe, false);
    assert.equal('designMd' in appliedStripe, false);

    const stripeTokensRead = await shelf.client.read({ projectId: designShelfId, path: 'tokens.css', revision: appliedStripe.revision });
    const stripeMdRead = await shelf.client.read({ projectId: designShelfId, path: 'DESIGN.md', revision: appliedStripe.revision });
    const linkedHtmlRead = await shelf.client.read({ projectId: designShelfId, path: 'index.html', revision: appliedStripe.revision });
    assert.equal(stripeTokensRead.status, 'ok');
    assert.equal(stripeMdRead.status, 'ok');
    assert.equal(linkedHtmlRead.status, 'ok');
    assert.ok(Buffer.from(stripeTokensRead.body).toString('utf8').includes('--'));
    assert.ok(Buffer.from(stripeMdRead.body).toString('utf8').length > 50);
    const linkedHtmlText = Buffer.from(linkedHtmlRead.body).toString('utf8');
    assert.ok(linkedHtmlText.includes('<link rel="stylesheet" href="./tokens.css" />'));
    assert.ok(linkedHtmlText.includes('Custom Slide Copy'));
    assert.ok(linkedHtmlText.includes('window.__kept = true;'));

    const refreshedDesign = await designs.get(design.id);
    assert.equal(refreshedDesign.designSystemId, 'stripe');
    assert.equal(refreshedDesign.versionLabel, 'v2');

    // OPEND-8628 & OPEND-8629: applyDesignSystem triggers Pilot remount=true, and createDesign retries once on mount_conflict.
    const mountCalls: Array<{ projectId: string; remount: boolean }> = [];
    let conflictOnce = true;
    const remountTools = createCloudGameTools({
      storeFor,
      shelf: shelf.client,
      projects,
      revisionWaitMs: WAIT_MS,
      mountConflictRetryMs: 1,
      tmpDir: snapshotDir,
      mountProject: async (_owner, _claims, project, opts) => {
        mountCalls.push({ projectId: project.projectId, remount: Boolean(opts?.remount) });
        if (conflictOnce && !opts?.remount) {
          conflictOnce = false;
          throw new PilotSessionError('mount_conflict', 'sandbox busy mounting');
        }
        return {
          name: project.projectId,
          shelfProjectId: project.shelfProjectId ?? 'shelf-x',
          path: `/workspace/projects/${project.projectId}/`,
          writable: project.access === 'rw',
        };
      },
    });
    const createdWithRetry = await remountTools.createDesign(applyClaims(), {
      requestId: 'req-create-mount-conflict-retry',
      title: 'Conflict Retry Page',
      scenario: 'prototype',
    });
    assert.equal(
      mountCalls.filter(c => c.projectId === createdWithRetry.projectId && !c.remount).length,
      2,
      'createDesign should retry once after transient mount_conflict',
    );
    const createdShelfId = (await designs.shelfProject(createdWithRetry.projectId))!;
    const rev1 = (await shelf.client.getRevision({ projectId: createdShelfId })).revision;
    await remountTools.applyDesignSystem(applyClaims(), {
      projectId: createdWithRetry.projectId,
      designSystemId: 'linear',
      requestId: 'req-apply-linear-remount',
      revisions: { byProject: { [createdShelfId]: rev1 } },
    });
    assert.equal(
      mountCalls.some(c => c.projectId === createdWithRetry.projectId && c.remount),
      true,
      'applyDesignSystem must remount Pilot sandbox after server-side Shelf commit',
    );

    // Switching to a second design system updates DESIGN.md + tokens.css without duplicating the stylesheet link.
    const appliedApple = await tools.applyDesignSystem(applyClaims(), {
      projectId: design.id,
      designSystemId: 'apple',
      requestId: 'req-apply-apple',
      revisions: { byProject: { [designShelfId]: appliedStripe.revision } },
    });
    assert.equal(appliedApple.designSystemId, 'apple');
    assert.deepEqual(appliedApple.files.sort(), ['DESIGN.md', 'tokens.css']);
    const appleHtmlRead = await shelf.client.read({ projectId: designShelfId, path: 'index.html', revision: appliedApple.revision });
    assert.equal(appleHtmlRead.status, 'ok');
    const appleHtmlText = Buffer.from(appleHtmlRead.body).toString('utf8');
    assert.equal((appleHtmlText.match(/tokens\.css/g) ?? []).length, 1);
    assert.ok(appleHtmlText.includes('Custom Slide Copy'));
    assert.equal((await designs.get(design.id)).designSystemId, 'apple');

    // Explicit expectedRevision guards against stale writes both without a Shelf header and when it disagrees with the header.
    await assert.rejects(
      tools.applyDesignSystem(applyClaims(), {
        projectId: design.id,
        designSystemId: 'stripe',
        requestId: 'req-apply-stale-no-header',
        expectedRevision: revEdited,
        revisions: {},
      }),
      status(409, 'VERSION_CONFLICT'),
    );
    await assert.rejects(
      tools.applyDesignSystem(applyClaims(), {
        projectId: design.id,
        designSystemId: 'stripe',
        requestId: 'req-apply-disagree-header',
        expectedRevision: revEdited,
        revisions: { byProject: { [designShelfId]: appliedApple.revision } },
      }),
      status(409, 'VERSION_CONFLICT'),
    );
    assert.equal((await designs.get(design.id)).designSystemId, 'apple');

    // Matching explicit expectedRevision succeeds even when no Shelf header revision is provided.
    const appliedWithExplicitRev = await tools.applyDesignSystem(applyClaims(), {
      projectId: design.id,
      designSystemId: 'stripe',
      requestId: 'req-apply-explicit-match',
      expectedRevision: appliedApple.revision,
      revisions: {},
    });
    assert.equal(appliedWithExplicitRev.designSystemId, 'stripe');
    assert.notEqual(appliedWithExplicitRev.revision, appliedApple.revision);
    assert.equal((await designs.get(design.id)).designSystemId, 'stripe');

    // Unmounted, read-only, and unknown design system calls fail cleanly.
    await assert.rejects(
      tools.applyDesignSystem(applyClaims(), {
        projectId: 'unmounted-design',
        designSystemId: 'stripe',
        revisions: {},
      }),
      status(403, 'project_not_mounted'),
    );
    const roDesign = await designs.create({
      title: 'Read Only Ref',
      scenario: 'prototype',
      requestId: 'req-design-ro-test',
    });
    const roShelfId = (await designs.shelfProject(roDesign.id))!;
    await projects.forOwner(OWNER).add(applyChatId, { studio: 'design', projectId: roDesign.id, shelfProjectId: roShelfId, access: 'ro' });
    await assert.rejects(
      tools.applyDesignSystem(applyClaims(), {
        projectId: roDesign.id,
        designSystemId: 'stripe',
        revisions: {},
      }),
      status(403, 'project_read_only'),
    );
    await assert.rejects(
      tools.applyDesignSystem(applyClaims(), {
        projectId: design.id,
        designSystemId: 'nonexistent-system-999',
        revisions: { byProject: { [designShelfId]: appliedApple.revision } },
      }),
      (error: Error & { status?: number }) => error.status === 404,
    );
  });

  test('OPEND-8585: proactive safe remount after all direct Shelf writes, no-op skip, and non-fatal dirty-slot handling', async () => {
    const mountCalls: Array<{
      projectId: string;
      shelfProjectId?: string;
      access: string;
      opts?: Record<string, unknown>;
    }> = [];
    let nextMountError: (() => Error | null) | undefined;
    const remountTools = createCloudGameTools({
      storeFor,
      shelf: shelf.client,
      projects,
      revisionWaitMs: WAIT_MS,
      mountConflictRetryMs: 1,
      tmpDir: snapshotDir,
      mountProject: async (_owner, _claims, project, opts) => {
        mountCalls.push({
          projectId: project.projectId,
          shelfProjectId: project.shelfProjectId,
          access: project.access,
          opts: opts ? { ...opts } : undefined,
        });
        const err = nextMountError?.();
        if (err) throw err;
        return {
          name: project.projectId,
          shelfProjectId: project.shelfProjectId!,
          access: project.access,
          path: `/workspace/projects/${project.projectId}/`,
          writable: project.access === 'rw',
        };
      },
    });
    const chatId = 'opend-8585-remount-chat';
    const turnClaims = claims({ chatId });
    const created = await remountTools.createGame(turnClaims, {
      action: 'create',
      requestId: 'req-opend-8585-game',
      fields: { prompt: 'Build a 3D arcade game', genre: 'casual', style: '3d' },
    });
    const store = await storeFor(OWNER);
    const games = gameProjectsFor(store.directory);
    const shelfProjectId = (await games.getShelfBinding(created.projectId))!;
    mountCalls.length = 0;

    // A1: import_game_prop advances Shelf rev 1 -> 2 -> 3 and triggers safe remount=true (never force) each time.
    const prop1 = await remountTools.callGameTool(turnClaims, {
      gameId: created.projectId,
      name: 'openmotion_game_import_game_prop',
      args: { catalogId: 'opengame-kits:environment/brazier_pillar' },
      write: true,
      revisions: { byProject: { [shelfProjectId]: 'r1' } },
    }) as { revision: string; path: string };
    assert.equal(prop1.revision, 'r2');
    assert.equal(mountCalls.length, 1);
    assert.deepEqual(mountCalls[0], {
      projectId: created.projectId,
      shelfProjectId,
      access: 'rw',
      opts: { remount: true },
    });
    assert.equal('force' in (mountCalls[0].opts ?? {}), false, 'proactive remount must never set force');

    const prop2 = await remountTools.callGameTool(turnClaims, {
      gameId: created.projectId,
      name: 'openmotion_game_import_game_prop',
      args: { catalogId: 'opengame-kits:pickups/credit_coin' },
      write: true,
      revisions: { byProject: { [shelfProjectId]: prop1.revision } },
    }) as { revision: string };
    assert.equal(prop2.revision, 'r3');
    assert.equal(mountCalls.length, 2);

    // Idempotent re-import (no new Shelf commit, revision unchanged) must NOT call mountProject.
    const prop1Replay = await remountTools.callGameTool(turnClaims, {
      gameId: created.projectId,
      name: 'openmotion_game_import_game_prop',
      args: { catalogId: 'opengame-kits:environment/brazier_pillar' },
      write: true,
      revisions: { byProject: { [shelfProjectId]: prop2.revision } },
    }) as { revision: string };
    assert.equal(prop1Replay.revision, prop2.revision);
    assert.equal(mountCalls.length, 2, 'idempotent prop re-import must skip remount');

    // A2: install_runtime_kit remounts when installed, skips when already present (no-op).
    const kit1 = await remountTools.callGameTool(turnClaims, {
      gameId: created.projectId,
      name: 'openmotion_game_install_runtime_kit',
      args: { kitIds: ['one-hand-input'] },
      write: true,
      revisions: { byProject: { [shelfProjectId]: prop2.revision } },
    }) as { revision: string; installed: string[] };
    assert.notEqual(kit1.revision, prop2.revision);
    assert.ok(kit1.installed.length > 0);
    assert.equal(mountCalls.length, 3);
    assert.deepEqual(mountCalls[2].opts, { remount: true });

    const kit1Replay = await remountTools.callGameTool(turnClaims, {
      gameId: created.projectId,
      name: 'openmotion_game_install_runtime_kit',
      args: { kitIds: ['one-hand-input'] },
      write: true,
      revisions: { byProject: { [shelfProjectId]: kit1.revision } },
    }) as { revision: string; installed: string[] };
    assert.equal(kit1Replay.revision, kit1.revision);
    assert.deepEqual(kit1Replay.installed, []);
    assert.equal(mountCalls.length, 3, 'idempotent runtime kit re-install must skip remount');

    // A4: tune(commit) remounts; tune(get) and tune(apply_draft) do not.
    const tuningDoc = JSON.stringify({
      version: 1,
      values: [{ id: 'pace', label: 'Pace', type: 'number', value: 2, min: 1, max: 10 }],
    });
    const existingFiles = Object.fromEntries(shelf.snapshot(shelfProjectId, kit1.revision).files);
    const tuningRev = shelf.commit(shelfProjectId, { ...existingFiles, 'tuning.json': tuningDoc });
    await remountTools.callGameTool(turnClaims, {
      gameId: created.projectId,
      name: 'openmotion_game_tune',
      args: { action: 'get' },
      write: false,
      revisions: { byProject: { [shelfProjectId]: tuningRev } },
    });
    await remountTools.callGameTool(turnClaims, {
      gameId: created.projectId,
      name: 'openmotion_game_tune',
      args: { action: 'apply_draft', patch: { pace: 5 } },
      write: true,
      revisions: { byProject: { [shelfProjectId]: tuningRev } },
    });
    assert.equal(mountCalls.length, 3, 'tune get/apply_draft must not remount');

    const tuned = await remountTools.callGameTool(turnClaims, {
      gameId: created.projectId,
      name: 'openmotion_game_tune',
      args: { action: 'commit', patch: { pace: 8 } },
      write: true,
      revisions: { byProject: { [shelfProjectId]: tuningRev } },
    }) as { state: { shelfRevision: string } };
    assert.notEqual(tuned.state.shelfRevision, tuningRev);
    assert.equal(mountCalls.length, 4);
    assert.deepEqual(mountCalls[3].opts, { remount: true });

    // A3: customize(save) remounts; customize(get) does not.
    const metaPath = path.join(store.directory, 'games', created.projectId, 'game.json');
    const storedMeta = JSON.parse(await readFile(metaPath, 'utf8')) as Record<string, unknown>;
    storedMeta.remix = {
      skins: [{ id: 'original', label: 'Original' }, { id: 'night', label: 'Night' }],
      params: [{ id: 'tempo', label: 'Tempo', type: 'number', default: 2, min: 1, max: 10 }],
    };
    await writeFile(metaPath, JSON.stringify(storedMeta));
    await remountTools.callGameTool(turnClaims, {
      gameId: created.projectId,
      name: 'openmotion_game_customize',
      args: { subAction: 'get' },
      write: false,
      revisions: { byProject: { [shelfProjectId]: tuned.state.shelfRevision } },
    });
    assert.equal(mountCalls.length, 4, 'customize get must not remount');

    const customized = await remountTools.callGameTool(turnClaims, {
      gameId: created.projectId,
      name: 'openmotion_game_customize',
      args: {
        subAction: 'save',
        shelfRevision: tuned.state.shelfRevision,
        customization: { skinId: 'night', params: { tempo: 6 } },
      },
      write: true,
      revisions: { byProject: { [shelfProjectId]: tuned.state.shelfRevision } },
    }) as { shelfRevision: string };
    assert.notEqual(customized.shelfRevision, tuned.state.shelfRevision);
    assert.equal(mountCalls.length, 5);
    assert.deepEqual(mountCalls[4].opts, { remount: true });

    // Non-fatal dirty-slot handling: when Pilot rejects remount with 409 mount_conflict (retries once)
    // or 409 open_write_handles / PilotSessionError, the durable Shelf commit receipt is STILL returned
    // cleanly without throwing and without ever passing force=true.
    const beforeConflictCalls = mountCalls.length;
    nextMountError = () => Object.assign(new Error('slot has uncommitted local edits'), { status: 409, code: 'mount_conflict' });
    const propUnderDirtyConflict = await remountTools.callGameTool(turnClaims, {
      gameId: created.projectId,
      name: 'openmotion_game_import_game_prop',
      args: { catalogId: 'opengame-kits:pickups/field_medkit' },
      write: true,
      revisions: { byProject: { [shelfProjectId]: customized.shelfRevision } },
    }) as { revision: string; path: string };
    assert.notEqual(propUnderDirtyConflict.revision, customized.shelfRevision);
    assert.match(propUnderDirtyConflict.path, /field_medkit\.glb$/);
    assert.equal(mountCalls.length - beforeConflictCalls, 2, 'mount_conflict retries once before degrading non-fatally');

    const beforeHandlesCalls = mountCalls.length;
    nextMountError = () => Object.assign(new Error('open write handles'), { status: 409, code: 'open_write_handles' });
    const propUnderOpenHandles = await remountTools.callGameTool(turnClaims, {
      gameId: created.projectId,
      name: 'openmotion_game_import_game_prop',
      args: { catalogId: 'opengame-kits:pickups/relic_gem' },
      write: true,
      revisions: { byProject: { [shelfProjectId]: propUnderDirtyConflict.revision } },
    }) as { revision: string };
    assert.notEqual(propUnderOpenHandles.revision, propUnderDirtyConflict.revision);
    assert.equal(mountCalls.length - beforeHandlesCalls, 1, 'open_write_handles degrades cleanly without retry');

    // A5: applyDesignSystem also preserves committed Shelf result when PilotSessionError occurs on remount.
    nextMountError = undefined;
    const designCreated = await remountTools.createDesign(turnClaims, {
      requestId: 'req-opend-8585-design',
      title: 'Remount Safety Design',
      scenario: 'prototype',
    });
    const designs = designProjectsFor(store.directory);
    const designShelfId = (await designs.shelfProject(designCreated.projectId))!;
    const designRev1 = (await shelf.client.getRevision({ projectId: designShelfId })).revision;
    nextMountError = () => new PilotSessionError('pilot_unavailable', 'sandbox temporarily unreachable');
    const appliedUnderError = await remountTools.applyDesignSystem(turnClaims, {
      projectId: designCreated.projectId,
      designSystemId: 'stripe',
      requestId: 'req-opend-8585-ds-error',
      revisions: { byProject: { [designShelfId]: designRev1 } },
    });
    assert.notEqual(appliedUnderError.revision, designRev1);
    assert.equal(appliedUnderError.designSystemId, 'stripe');
    assert.ok(mountCalls.every(call => !('force' in (call.opts ?? {}))), 'no remount call ever passes force');
  });
});

test('PostgreSQL two-replica turn create guard: concurrent creates make 1 game, failed first rolls back, receipt never expires (OPEND-6677)',
  { skip: !process.env.OPENMOTION_TEST_DATABASE_URL }, async () => {
    const { createDbHandle } = await import('../src/db/client.ts');
    const { runMigrations } = await import('../src/db/migrate.ts');
    const { createPgChatProjectStores } = await import('../src/services/agent-chat-projects.ts');
    const { createPgGameStores } = await import('../src/services/game-stores.ts');
    const { ShelfError } = loadShelfSdk();
    const connectionString = process.env.OPENMOTION_TEST_DATABASE_URL!;
    await runMigrations({ connectionString });
    const handleA = createDbHandle({ connectionString });
    const handleB = createDbHandle({ connectionString });
    const owner = { workspaceId: randomUUID(), userId: randomUUID() };
    const chatId = `chat-pg-g1-${randomUUID()}`;
    const rootDir = await mkdtemp(path.join(tmpdir(), 'pg-game-turn-guard-'));
    const replicaADir = path.join(rootDir, 'replica-a');
    const replicaBDir = path.join(rootDir, 'replica-b');
    const ownerDirA = cloudDataDir(replicaADir, owner);
    const ownerDirB = cloudDataDir(replicaBDir, owner);
    await Promise.all([mkdir(ownerDirA, { recursive: true }), mkdir(ownerDirB, { recursive: true })]);
    setGameShelfForTesting(null);

    try {
      await handleA.pool.query('INSERT INTO users(id,oidc_sub,display_name) VALUES($1,$2,$2)', [owner.userId, owner.userId]);
      await handleA.pool.query('INSERT INTO workspaces(id,slug,name,owner_user_id) VALUES($1,$2,$2,$3)', [owner.workspaceId, owner.workspaceId, owner.userId]);
      await handleA.pool.query(
        'INSERT INTO agent_chats(workspace_id,user_id,chat_id,version,data) VALUES($1,$2,$3,1,$4::jsonb)',
        [owner.workspaceId, owner.userId, chatId, JSON.stringify({ id: chatId, title: 'G1 PG', state: 'running', artifacts: [], createdAt: 1, updatedAt: 1 })],
      );

      let shelfCreates = 0;
      let failNextShelf = false;
      let failCompleteOnReplicaA = false;
      let gateActive = false;
      let enteredShelf!: () => void;
      let releaseShelf!: () => void;
      const armGate = () => {
        gateActive = true;
        const entered = new Promise<void>(resolve => { enteredShelf = resolve; });
        const released = new Promise<void>(resolve => { releaseShelf = resolve; });
        return { entered, released };
      };
      let gate = armGate();
      const shelfByRequestId = new Map<string, { projectId: string; revision: string; title?: string; filePaths: string[] }>();
      const shelfCallLog: Array<{ requestId: string; title?: string; filePaths: string[] }> = [];
      const shelf = {
        async createProject(input: { requestId: string; title?: string; files?: Array<{ path: string; body: Uint8Array | string }> }) {
          shelfCreates += 1;
          const filePaths = (input.files ?? []).map(file => file.path).sort();
          shelfCallLog.push({ requestId: input.requestId, title: input.title, filePaths });
          if (failNextShelf) {
            failNextShelf = false;
            throw new ShelfError('unavailable', 'Shelf down', { status: 503 });
          }
          if (gateActive) {
            gateActive = false;
            enteredShelf();
            await gate.released;
          }
          const existing = shelfByRequestId.get(input.requestId);
          if (existing) return { projectId: existing.projectId, revision: existing.revision };
          const created = { projectId: `shelf-${shelfByRequestId.size + 1}`, revision: 'r1' };
          shelfByRequestId.set(input.requestId, { ...created, title: input.title, filePaths });
          return created;
        },
      } as unknown as ShelfClient;

      const makeReplica = (db: typeof handleA.db, dataDir: string, turnCreateWaitMs: number, isReplicaA = false) => {
        const gameStores = createPgGameStores(db);
        const chatProjects = createPgChatProjectStores(db);
        let store: WorkspaceStore | undefined;
        return createCloudGameTools({
          storeFor: async () => {
            if (!store) {
              store = new WorkspaceStore(cloudDataDir(dataDir, owner));
              const games = gameProjectsFor(store.directory);
              games.setShelfClient(shelf, dataDir);
              const pgStore = gameStores.forOwner(owner);
              games.setGameStore(isReplicaA
                ? {
                    ...pgStore,
                    async complete(key, completion, game, stage) {
                      if (failCompleteOnReplicaA) {
                        failCompleteOnReplicaA = false;
                        throw new Error('Simulated PG commit failure after Shelf createProject');
                      }
                      return pgStore.complete(key, completion, game, stage);
                    },
                  }
                : pgStore);
            }
            return store;
          },
          shelf,
          projects: chatProjects,
          turnCreateWaitMs,
          mountProject: async (_owner, _claims, project) => ({
            name: project.projectId,
            shelfProjectId: project.shelfProjectId!,
            path: `/workspace/projects/${project.projectId}/`,
            access: 'rw',
            writable: true,
          }),
        });
      };

      const replicaA = makeReplica(handleA.db, replicaADir, 5_000, true);
      const replicaB = makeReplica(handleB.db, replicaBDir, 5_000);

      const turn1 = { ...owner, chatId, turnId: `og-turn:${chatId}:1` };
      const pendingA = replicaA.createGame(turn1, {
        action: 'create',
        requestId: 'pg-req-a',
        fields: { prompt: 'First PG game', title: 'First PG Game' },
      });
      await gate.entered;
      const pendingB = replicaB.createGame(turn1, {
        action: 'create',
        requestId: 'pg-req-b',
        fields: { prompt: 'Second PG game', title: 'Second PG Game' },
      });
      await new Promise(resolve => setTimeout(resolve, 60));
      releaseShelf();
      const [resA, resB] = await Promise.all([pendingA, pendingB]);
      assert.equal(shelfCreates, 1);
      assert.equal(shelfByRequestId.size, 1);
      assert.equal(resA.projectId, resB.projectId);
      assert.equal(resA.title, 'First PG Game');
      assert.equal(resB.title, 'First PG Game');
      assert.equal(resA.alreadyExists, undefined);
      assert.equal(resB.alreadyExists, true);
      assert.match(resB.note ?? '', new RegExp(resA.projectId));

      const gameRows = (await handleA.pool.query(
        'SELECT game_id FROM games WHERE workspace_id = $1 AND user_id = $2',
        [owner.workspaceId, owner.userId],
      )).rows;
      assert.equal(gameRows.length, 1);
      const chatProjectRows = (await handleA.pool.query(
        'SELECT project_id FROM agent_chat_projects WHERE workspace_id = $1 AND user_id = $2 AND chat_id = $3',
        [owner.workspaceId, owner.userId, chatId],
      )).rows;
      assert.equal(chatProjectRows.length, 1);
      const receiptRows = (await handleA.pool.query(
        `SELECT state, expires_at = 'infinity'::timestamptz AS forever FROM idempotency_receipts WHERE workspace_id = $1 AND scope = $2`,
        [owner.workspaceId, `og-game:${owner.userId}`],
      )).rows;
      assert.deepEqual(receiptRows, [{ state: 'completed', forever: true }]);

      const replayOnB = await replicaB.createGame(turn1, {
        action: 'create',
        requestId: 'pg-req-a',
        fields: { prompt: 'First PG game', title: 'First PG Game' },
      });
      assert.deepEqual(replayOnB, resA);
      const sameBriefDiffReqOnB = await replicaB.createGame(turn1, {
        action: 'create',
        requestId: 'pg-req-c',
        fields: { prompt: 'First PG game', title: 'First PG Game' },
      });
      assert.equal(sameBriefDiffReqOnB.projectId, resA.projectId);
      assert.equal(sameBriefDiffReqOnB.alreadyExists, true);
      assert.equal(shelfCreates, 1);

      // Turn 2: Attempt 1 fails on Shelf 503; durable pending intent survives, and Replica B takes over with Attempt 1's brief.
      const turn2 = { ...owner, chatId, turnId: `og-turn:${chatId}:2` };
      failNextShelf = true;
      await assert.rejects(
        replicaA.createGame(turn2, {
          action: 'create',
          requestId: 'pg-fail-1',
          fields: { prompt: 'Failing first attempt', title: 'Failing Attempt' },
        }),
        status(503),
      );
      const afterFailStates = (await handleA.pool.query(
        `SELECT state FROM idempotency_receipts WHERE workspace_id = $1 AND scope = $2 ORDER BY state`,
        [owner.workspaceId, `og-game:${owner.userId}`],
      )).rows.map(row => row.state);
      assert.deepEqual(afterFailStates, ['completed', 'pending']);
      const recovered = await replicaB.createGame(turn2, {
        action: 'create',
        requestId: 'pg-recover-2',
        fields: { prompt: 'Recovered PG game', title: 'Recovered PG Game' },
      });
      assert.notEqual(recovered.projectId, resA.projectId);
      assert.equal(recovered.title, 'Failing Attempt');
      assert.equal(recovered.alreadyExists, true);
      assert.equal(shelfCreates, 3);
      assert.equal(shelfByRequestId.size, 2);

      // Turn 3: Attempt 1 creates its 3D Shelf project, then fails before games.complete commits (PG rolls back transaction).
      // Replica B takes over with a different requestId and 2D brief: Shelf gets the exact same payload and PG metadata matches.
      const turn3 = { ...owner, chatId, turnId: `og-turn:${chatId}:3` };
      const callsBeforeTurn3 = shelfCallLog.length;
      failCompleteOnReplicaA = true;
      await assert.rejects(
        replicaA.createGame(turn3, {
          action: 'create',
          requestId: 'pg-post-shelf-1',
          fields: { prompt: 'Build a 3D crystal arena', title: 'PG 3D Arena', style: '3d', orientation: 'landscape', runtimeKits: ['three-3d'] },
        }),
        /Simulated PG commit failure after Shelf createProject/,
      );
      assert.equal(shelfByRequestId.size, 3, 'Shelf project survived PG rollback');
      const turn3FirstShelfCall = shelfCallLog[callsBeforeTurn3]!;
      assert.ok(turn3FirstShelfCall.filePaths.some(file => file.startsWith('vendor/')));
      const gamesBeforeTurn3Takeover = (await handleA.pool.query(
        'SELECT game_id FROM games WHERE workspace_id = $1 AND user_id = $2',
        [owner.workspaceId, owner.userId],
      )).rows;
      assert.equal(gamesBeforeTurn3Takeover.length, 2, 'rolled-back PG transaction wrote no games row');

      const turn3Takeover = await replicaB.createGame(turn3, {
        action: 'create',
        requestId: 'pg-post-shelf-2',
        fields: { prompt: 'Build a 2D pixel runner', title: 'PG 2D Runner', style: 'pixel', orientation: 'portrait' },
      });
      assert.equal(shelfByRequestId.size, 3, 'takeover reused the existing Shelf project instead of creating a second one');
      assert.deepEqual(shelfCallLog[callsBeforeTurn3 + 1], turn3FirstShelfCall, 'takeover sent identical requestId, title, and files to Shelf');
      assert.equal(turn3Takeover.title, 'PG 3D Arena');
      assert.equal(turn3Takeover.alreadyExists, true);
      assert.match(turn3Takeover.note ?? '', new RegExp(turn3Takeover.projectId));
      const storedTurn3 = (await handleB.pool.query(
        'SELECT data FROM games WHERE workspace_id = $1 AND user_id = $2 AND game_id = $3',
        [owner.workspaceId, owner.userId, turn3Takeover.projectId],
      )).rows[0]?.data as Record<string, unknown>;
      assert.equal(storedTurn3.title, 'PG 3D Arena');
      assert.equal(storedTurn3.description, 'Build a 3D crystal arena');
      assert.equal(storedTurn3.style, '3d');
      assert.equal(storedTurn3.orientation, 'landscape');
      assert.equal(storedTurn3.shelfProjectId, shelfByRequestId.get(turn3FirstShelfCall.requestId)!.projectId);
      const replayTurn3First = await replicaA.createGame(turn3, {
        action: 'create',
        requestId: 'pg-post-shelf-1',
        fields: { prompt: 'Build a 3D crystal arena', title: 'PG 3D Arena', style: '3d', orientation: 'landscape', runtimeKits: ['three-3d'] },
      });
      assert.equal(replayTurn3First.projectId, turn3Takeover.projectId);
      assert.equal(replayTurn3First.alreadyExists, undefined);
      assert.equal(replayTurn3First.note, undefined);

      // Turn 4: lock wait timeout returns retryable 503, then retry returns the completed game.
      const shortWaitReplicaB = makeReplica(handleB.db, replicaBDir, 120);
      gate = armGate();
      const turn4 = { ...owner, chatId, turnId: `og-turn:${chatId}:4` };
      const slowA = replicaA.createGame(turn4, {
        action: 'create',
        requestId: 'pg-slow-a',
        fields: { prompt: 'Slow PG game', title: 'Slow PG Game' },
      });
      await gate.entered;
      const callsBeforeTimeout = shelfCreates;
      await assert.rejects(
        shortWaitReplicaB.createGame(turn4, {
          action: 'create',
          requestId: 'pg-waiter-b',
          fields: { prompt: 'Waiter PG game', title: 'Waiter PG Game' },
        }),
        status(503, 'game_creation_in_progress'),
      );
      assert.equal(shelfCreates, callsBeforeTimeout);
      releaseShelf();
      const slowResult = await slowA;
      assert.equal(slowResult.title, 'Slow PG Game');
      await new Promise(resolve => setTimeout(resolve, 300));
      assert.equal(shelfCreates, callsBeforeTimeout);
      const afterRetry = await shortWaitReplicaB.createGame(turn4, {
        action: 'create',
        requestId: 'pg-waiter-b',
        fields: { prompt: 'Waiter PG game', title: 'Waiter PG Game' },
      });
      assert.equal(afterRetry.projectId, slowResult.projectId);
      assert.equal(afterRetry.alreadyExists, true);
      assert.equal(shelfCreates, callsBeforeTimeout);
    } finally {
      setGameShelfForTesting(undefined);
      forgetGameProjects(ownerDirA);
      forgetGameProjects(ownerDirB);
      try {
        await handleA.pool.query('DELETE FROM workspaces WHERE id = $1', [owner.workspaceId]);
        await handleA.pool.query('DELETE FROM users WHERE id = $1', [owner.userId]);
      } finally {
        await Promise.all([handleA.close(), handleB.close()]);
        await rm(rootDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      }
    }
  });
