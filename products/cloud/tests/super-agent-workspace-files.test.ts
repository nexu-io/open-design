import assert from 'node:assert/strict';
import fs, { mkdir, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { isInternalSdkInstalled } from '../gateway/cloud/internal-sdk.ts';
import { createGameShelfClient, listShelfFilesAt, setGameShelfForTesting, type ShelfClient } from '../gateway/cloud/shelf/client.ts';
import { registerGameRequestContextBridge } from '../gateway/cloud/shelf/request-context.ts';
import { superAgentConversations } from '../gateway/super-agent.ts';
import { listTaskWorkspaceFilesPage } from '../gateway/super-agent-workspace.ts';
import { handler } from '../server.ts';
import { runtimeEnv } from '../shared/runtime-env.ts';
import type { SuperAgentResourceAttachment } from '../shared/super-agent.ts';
import type { WorkspaceStore } from '../workspace.ts';
import { fixture } from './fixtures.ts';
import { nodeHttpFetch } from './harness/channel-simulator.ts';
import { transport } from './http.ts';

const endpoint = '/cloud-api/super-agent/files';

async function workspace(store: WorkspaceStore) {
  const chat = await superAgentConversations(store).create();
  const dir = path.join(store.directory, 'super-agent', 'work', chat.id);
  const request = transport(store);
  const url = `${endpoint}?chatId=${chat.id}&scope=workspace`;
  const page = async (query = '', status = 200) => {
    const response = await request(url + query);
    assert.equal(response.status, status, query);
    return response.json();
  };
  return { chat, dir, page, request, url };
}

async function put(dir: string, file: string, data = 'output') {
  const target = path.join(dir, file);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, data);
}

const paths = (items: SuperAgentResourceAttachment[]) => items.map(item => item.filePath);

test('workspace scope rejects ambiguous filters, invalid paging and unknown chats', () => fixture(async store => {
  const { page, request } = await workspace(store);
  for (const query of [
    'scope=other', 'scope=workspace', 'scope=workspace&chatId=', 'scope=workspace&rootId=abc',
  ]) {
    assert.equal((await request(`${endpoint}?${query}`)).status, 400, query);
  }
  assert.equal((await request(`${endpoint}?scope=workspace&chatId=missing`)).status, 404);
  for (const query of [
    'query=png', 'query=&query=png', 'rootId=local', 'workingDir=local', 'offset=1', 'offset=1&revision=',
    'offset=-1', 'offset=0.5', 'offset=9007199254740992', 'offset=', 'offset=NaN', 'limit=',
    'limit=0', 'limit=201', 'limit=1.5', 'limit=1e2', 'limit=Infinity',
    'scope=workspace', 'chatId=other', 'offset=0&offset=200', 'limit=1&limit=201', 'revision=a&revision=b',
    'revision=', 'rootId=&rootId=x', 'workingDir=&workingDir=x', 'query=&query=', 'rootId=&rootId=',
  ]) await page('&' + query, 400);
}, false));

test('a missing or empty workspace has the same complete empty page', () => fixture(async store => {
  const { dir, page } = await workspace(store);
  const first = await page();
  assert.match(first.revision, /^disk:[a-f0-9]{64}$/);
  assert.deepEqual(first, {
    items: [], scope: 'workspace', revision: first.revision, offset: 0, limit: 200, total: 0,
    hasMore: false, nextOffset: null, scanTruncated: false,
  });
  await mkdir(dir, { recursive: true });
  assert.deepEqual(await page('&query='), first);
  assert.deepEqual(await page('&revision=stale', 409), {
    error: 'WORKSPACE_REVISION_MISMATCH', revision: first.revision,
  });
}, false));

test('default search keeps uploads, ranked files and folders while workspace pages isolate visible chat files', () => fixture(async store => {
  const service = superAgentConversations(store);
  const chat = await service.create({ initialArtifact: { kind: 'motion-project', projectId: 'project', title: 'Linked' } });
  const dir = path.join(store.directory, 'super-agent', 'work', chat.id);
  await service.saveUploadedFile('input.txt', Buffer.from('input'), 'text/plain', undefined, chat.id);
  await put(store.directory, 'project/linked.txt');
  for (const file of ['root.txt', 'docs/notes.txt', 'mcp-private.json', '.hidden', 'annotations/a.txt',
    'docs/node_modules/private.txt', 'build/artifact.js', '.openmotion/attachments/upload.png']) await put(dir, file);
  const request = transport(store);
  const url = `${endpoint}?chatId=${chat.id}`;
  const legacy = await (await request(url)).json();
  assert.deepEqual(Object.keys(legacy), ['items']);
  assert.deepEqual(legacy.items.map((item: SuperAgentResourceAttachment) => [item.rootKey, item.kind, item.title]), [
    ['upload', 'file', 'input.txt'],
    ['motion:project', 'file', 'linked.txt'],
    [`workspace:${chat.id}`, 'file', 'root.txt'],
    [`workspace:${chat.id}`, 'file', 'notes.txt'],
    [`workspace:${chat.id}`, 'folder', 'docs'],
  ]);
  assert.deepEqual(await (await request(url + '&scope=&offset=42&revision=unused')).json(), legacy);
  assert.deepEqual(await (await request(url + '&query=notes')).json(), { items: [legacy.items[3]] });
  const result = await (await request(url + '&scope=workspace')).json();
  assert.deepEqual(paths(result.items), ['docs/notes.txt', 'root.txt']);
  assert.equal(result.total, 2);
  assert.equal(result.scanTruncated, false);
  assert.ok(result.items.every((item: SuperAgentResourceAttachment) => item.rootKey === `workspace:${chat.id}` && item.kind === 'file'));
  assert.equal(result.items[0].sizeBytes, 6);
  assert.equal(result.items[0].mimeType, 'text/plain');
}, false));

test('the protected path policy also excludes a configured account directory inside the workspace', t => fixture(async store => {
  const { dir, page } = await workspace(store);
  await put(dir, 'account-vault/session.json');
  await put(dir, 'visible.txt');
  const previous = runtimeEnv.raw('accountDir');
  runtimeEnv.set('accountDir', path.join(dir, 'account-vault'));
  t.after(() => runtimeEnv.set('accountDir', previous));
  const result = await page();
  assert.deepEqual(paths(result.items), ['visible.txt']);
  assert.equal(result.total, 1);
  assert.equal(result.scanTruncated, false);
}, false));

test('248 disk files form stable pages of 200 and 48 in path order, independent of legacy search', () => fixture(async store => {
  const { page, dir, chat, request } = await workspace(store);
  const names = Array.from({ length: 248 }, (_, i) => `${i % 2 ? 'assets' : 'Z'}/${247 - i}.png`);
  await Promise.all(names.map(name => put(dir, name)));
  const legacy = await (await request(`${endpoint}?chatId=${chat.id}&limit=999`)).json();
  assert.deepEqual(Object.keys(legacy), ['items']);
  assert.equal(legacy.items.length, 200);
  const { items: first, ...meta } = await page();
  assert.equal(first.length, 200);
  assert.deepEqual(meta, {
    scope: 'workspace', revision: meta.revision, offset: 0, limit: 200, total: 248,
    hasMore: true, nextOffset: 200, scanTruncated: false,
  });
  const { items: last, ...lastMeta } = await page(`&offset=200&revision=${meta.revision}`);
  assert.equal(last.length, 48);
  assert.deepEqual(lastMeta, { ...meta, offset: 200, hasMore: false, nextOffset: null });
  assert.deepEqual(paths([...first, ...last]), names.sort());
  const past = await page(`&offset=249&limit=1&revision=${meta.revision}`);
  assert.deepEqual(past, { ...lastMeta, items: [], offset: 249, limit: 1 });
}, false));

test('adding, deleting or editing a file outside the requested page invalidates a disk revision', () => fixture(async store => {
  const { dir, page } = await workspace(store);
  await put(dir, 'a.txt');
  await put(dir, 'b.txt');
  let first = await page('&limit=1');
  assert.equal(first.nextOffset, 1);
  for (const change of [
    () => put(dir, 'z.txt'),
    () => rm(path.join(dir, 'z.txt')),
    async () => {
      await put(dir, 'a.txt', 'edited');
      await utimes(path.join(dir, 'a.txt'), 100, 100);
    },
  ]) {
    await change();
    const mismatch = await page(`&offset=1&limit=1&revision=${first.revision}`, 409);
    assert.notEqual(mismatch.revision, first.revision);
    first = await page('&limit=1');
    assert.deepEqual(mismatch, { error: 'WORKSPACE_REVISION_MISMATCH', revision: first.revision });
  }
}, false));

for (const change of ['overwrite', 'replace'] as const) {
  test(`a same-size ${change} with restored mtime invalidates even a first-page revision`, () => fixture(async store => {
    const { dir, page } = await workspace(store);
    const file = path.join(dir, 'a.txt');
    await put(dir, 'a.txt', 'before');
    await utimes(file, 100, 100);
    const before = await fs.lstat(file, { bigint: true });
    const first = await page('&limit=1');
    if (change === 'replace') {
      const replacement = path.join(dir, 'new.txt');
      await writeFile(replacement, 'second');
      await fs.rename(replacement, file);
    } else {
      await writeFile(file, 'second');
    }
    await utimes(file, 100, 100);
    const after = await fs.lstat(file, { bigint: true });
    assert.equal(before.size, after.size);
    assert.equal(before.mtimeNs, after.mtimeNs);
    assert.equal(before.ino === after.ino, change === 'overwrite');
    const mismatch = await page(`&offset=0&limit=1&revision=${first.revision}`, 409);
    assert.notEqual(mismatch.revision, first.revision);
    assert.deepEqual(mismatch, { error: 'WORKSPACE_REVISION_MISMATCH', revision: (await page()).revision });
  }, false));
}

test('only a scan with remaining work at 2,000 entries has an unknown total, including on its last page', () => fixture(async store => {
  const { dir, page } = await workspace(store);
  await mkdir(dir, { recursive: true });
  for (let i = 0; i < 2000; i += 50) {
    await Promise.all(Array.from({ length: 50 }, (_, j) => writeFile(path.join(dir, `${i + j}.txt`), '')));
  }
  const exact = await page();
  assert.equal(exact.scanTruncated, false);
  assert.equal(exact.total, 2000);
  await put(dir, 'z.txt');
  const partial = await page();
  assert.notEqual(partial.revision, exact.revision);
  assert.equal(partial.total, null);
  assert.equal(partial.scanTruncated, true);
  assert.equal(partial.hasMore, true);
  assert.equal(partial.nextOffset, 200);
  const last = await page(`&offset=1800&revision=${partial.revision}`);
  assert.equal(last.items.length, 200);
  assert.equal(last.total, null);
  assert.equal(last.scanTruncated, true);
  assert.equal(last.hasMore, false);
  assert.equal(last.nextOffset, null);
}, false));

test('disk scans flag unvisited subdirectories beyond depth six', () => fixture(async store => {
  const { dir, page } = await workspace(store);
  await put(dir, 'a/b/c/d/e/f/visible.txt');
  assert.equal((await page()).total, 1);
  await put(dir, 'a/b/c/d/e/f/g/deep.txt');
  const result = await page();
  assert.deepEqual(paths(result.items), ['a/b/c/d/e/f/visible.txt']);
  assert.equal(result.total, null);
  assert.equal(result.scanTruncated, true);
}, false));

test('visible symbolic links are never followed and mark the disk scan incomplete', () => fixture(async store => {
  const { dir, page } = await workspace(store);
  await put(dir, 'ok.txt');
  await put(store.directory, 'outside/private.txt');
  await symlink(path.join(store.directory, 'outside'), path.join(dir, 'alias'), 'dir');
  const result = await page();
  assert.deepEqual(paths(result.items), ['ok.txt']);
  assert.equal(result.total, null);
  assert.equal(result.scanTruncated, true);
}, false));

test('a failed directory read leaves other files visible with an unknown total', t => fixture(async store => {
  const { dir, page } = await workspace(store);
  await put(dir, 'visible.txt');
  await put(dir, 'blocked/other.txt');
  const original = fs.readdir;
  const blocked = await fs.realpath(path.join(dir, 'blocked'));
  t.mock.method(fs, 'readdir', async (directory, options) => {
    if (directory === blocked) throw Object.assign(new Error('I/O error'), { code: 'EIO' });
    return original(directory, options);
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  const result = await page();
  assert.deepEqual(paths(result.items), ['visible.txt']);
  assert.equal(result.total, null);
  assert.equal(result.scanTruncated, true);
}, false));

const file = (name: string) => ({ kind: 'file' as const, path: name, size: 10, etag: 'tag' });

async function shelfWorkspace(t: TestContext, store: WorkspaceStore, shelf: Pick<ShelfClient, 'list'>) {
  const result = await workspace(store);
  result.chat.remote = { outputsShelfProjectId: 'private-project' };
  await writeFile(path.join(store.directory, 'super-agent', 'chats', `${result.chat.id}.json`), JSON.stringify(result.chat));
  setGameShelfForTesting(shelf as ShelfClient);
  t.after(() => setGameShelfForTesting(undefined));
  return result;
}

test('Shelf enumeration pins all cursors, filters paths, and rejects a newer revision', t => fixture(async store => {
  const names = Array.from({ length: 248 }, (_, i) => `assets/${247 - i}.png`);
  const calls: Parameters<ShelfClient['list']>[0][] = [];
  let latest = 'r1';
  const { page } = await shelfWorkspace(t, store, {
    async list(input) {
      calls.push(input);
      if (!input.cursor) return {
        revision: latest, nextCursor: 'remaining',
        entries: [{ kind: 'directory', path: 'assets' }, ...names.slice(0, 100).map(file)],
      };
      return {
        revision: latest,
        entries: [...names.slice(100), 'annotations/private.txt',
          'assets/.hidden/a.png', 'dist/output', 'assets/node_modules/secret', 'mcp-test.json',
          '.openmotion/attachments/upload.png'].map(file),
      };
    },
  });

  const first = await page();
  assert.match(first.revision, /^shelf:[a-f0-9]{64}$/);
  assert.equal(first.total, 248);
  assert.equal(first.hasMore, true);
  assert.equal(first.nextOffset, 200);
  assert.equal(first.scanTruncated, false);
  const next = `&offset=200&revision=${first.revision}`;
  const last = await page(next);
  assert.equal(last.revision, first.revision);
  assert.equal(last.items.length, 48);
  assert.equal(last.nextOffset, null);
  assert.deepEqual(paths([...first.items, ...last.items]), [...names].sort());
  const start = { projectId: 'private-project', recursive: true, revision: undefined };
  const continuation = { ...start, cursor: 'remaining', revision: 'r1' };
  assert.deepEqual(calls, [start, continuation, start, continuation]);

  latest = 'r2';
  const mismatch = await page(next, 409);
  assert.notEqual(mismatch.revision, first.revision);
  assert.deepEqual(mismatch, { error: 'WORKSPACE_REVISION_MISMATCH', revision: (await page()).revision });
}, false));

test('unstable Shelf reads return 503 on both initial and continuation requests and allow retry', t => fixture(async store => {
  let failure: 'unavailable' | 'abort' | 'drift' | 'repeated-cursor' | 'missing-revision' | undefined;
  const { page } = await shelfWorkspace(t, store, {
    async list({ cursor }) {
      if (!cursor) return {
        revision: failure === 'missing-revision' ? '' : 'r1', nextCursor: 'remaining', entries: [file('a.txt')],
      };
      if (failure === 'unavailable') throw new Error('Shelf unavailable');
      if (failure === 'abort') throw new DOMException('Canceled', 'AbortError');
      return {
        revision: failure === 'drift' ? 'unexpected' : 'r1',
        nextCursor: failure === 'repeated-cursor' ? 'remaining' : undefined,
        entries: [file('b.txt')],
      };
    },
  });
  const first = await page('&limit=1');
  const next = `&offset=1&limit=1&revision=${first.revision}`;
  const last = await page(next);
  assert.deepEqual(paths(last.items), ['b.txt']);
  for (failure of ['drift', 'repeated-cursor', 'missing-revision', 'unavailable', 'abort'] as const) {
    for (const query of ['&limit=1', next]) {
      assert.deepEqual(await page(query, 503), { error: 'GAME_FILES_UNAVAILABLE' }, failure);
    }
  }
  failure = undefined;
  assert.deepEqual(await page(next), last);
}, false));

test('Shelf ignores top-level annotations and ignored directories at any depth', t => fixture(async store => {
  const { page } = await shelfWorkspace(t, store, {
    list: async () => ({
      revision: 'r1',
      entries: ['annotations/a.txt', 'assets/annotations/b.txt', 'assets/nested/node_modules/c.txt'].map(file),
    }),
  });
  const result = await page();
  assert.deepEqual(paths(result.items), ['assets/annotations/b.txt']);
  assert.equal(result.total, 1);
}, false));

test('invalid or duplicate Shelf paths discard the whole listing instead of aliasing a valid file', t => fixture(async store => {
  let key = '';
  const { page } = await shelfWorkspace(t, store, {
    list: async () => ({ revision: 'r1', entries: [file('p.png'), file(key)] }),
  });
  for (key of ['', ' p.png', 'p.png ', 'p.png', 'folder/', '/root', 'a//b', 'a\\b', 'a\0b', './p.png', 'a/./b', '../p.png', 'a/../b']) {
    const result = await page();
    assert.equal(result.scanTruncated, true, JSON.stringify(key));
    assert.equal(result.total, null);
    assert.deepEqual(result.items, []);
    assert.equal(result.hasMore, false);
    assert.equal(result.nextOffset, null);
  }
}, false));

test('a visibility change invalidates paging even if the Shelf revision is unchanged', t => fixture(async store => {
  const { page, dir } = await shelfWorkspace(t, store, {
    list: async () => ({ revision: 'r1', entries: [file('a/one'), file('b/two')] }),
  });
  const first = await page('&limit=1');
  assert.equal(first.total, 2);
  const previous = runtimeEnv.raw('accountDir');
  runtimeEnv.set('accountDir', path.join(dir, 'a'));
  t.after(() => runtimeEnv.set('accountDir', previous));
  const conflict = await page(`&offset=1&limit=1&revision=${first.revision}`, 409);
  assert.equal(conflict.error, 'WORKSPACE_REVISION_MISMATCH');
  assert.deepEqual(paths((await page()).items), ['b/two']);
}, false));

test('Shelf budgets count raw entries and cursor pages and never publish a partial snapshot', t => fixture(async store => {
  let calls = 0;
  let pageCount = 50;
  let entryCount = 2000;
  const { page } = await shelfWorkspace(t, store, {
    async list({ cursor }) {
      calls++;
      const index = Number(cursor ?? 0);
      return {
        revision: 'r1',
        entries: index === 0 ? Array.from({ length: entryCount }, (_, i) => file(`${i}.txt`)) : [],
        nextCursor: index + 1 < pageCount ? String(index + 1) : undefined,
      };
    },
  });
  const exact = await page();
  assert.equal(exact.total, 2000);
  assert.equal(exact.scanTruncated, false);
  assert.equal(calls, 50);
  for (const [pages, entries, expectedCalls] of [[51, 1, 50], [1, 2001, 1]]) {
    calls = 0;
    pageCount = pages;
    entryCount = entries;
    const result = await page();
    assert.equal(calls, expectedCalls);
    assert.equal(result.scanTruncated, true);
    assert.equal(result.total, null);
    assert.deepEqual(result.items, []);
  }
}, false));

test('unbounded Shelf callers retain their revision, prefix and full cursor traversal', async () => {
  const snapshot = await listShelfFilesAt({
    async list(input) {
      assert.equal(input.revision, 'pinned');
      assert.equal(input.prefix, 'assets/');
      const index = Number(input.cursor ?? 0);
      return {
        revision: 'pinned', nextCursor: index < 50 ? String(index + 1) : undefined,
        entries: index < 50 ? [] : Array.from({ length: 2001 }, (_, i) => file(`assets/${i}.png`)),
      };
    },
  }, 'project', undefined, 'pinned', 'assets/');
  assert.equal(snapshot.revision, 'pinned');
  assert.equal(snapshot.files.length, 2001);
});

test('cancelled workspace scans stop before I/O and between cursor reads', () => fixture(async store => {
  const signal = AbortSignal.abort();
  const options = { storeDir: store.directory, chatId: 'chat', offset: 0, limit: 1, signal };
  const root = { key: 'workspace:chat', kind: 'workspace' as const, dir: store.directory, label: 'workspace' };
  await assert.rejects(listTaskWorkspaceFilesPage([root], options), { name: 'AbortError' });
  const controller = new AbortController();
  let calls = 0;
  const shelf = {
    async list() {
      calls++;
      controller.abort();
      return { revision: 'r1', entries: [], nextCursor: 'more' };
    },
  };
  await assert.rejects(listShelfFilesAt(shelf, 'project', signal, { maxPages: 50 }), { name: 'AbortError' });
  assert.equal(calls, 0);
  await assert.rejects(listShelfFilesAt(shelf, 'project', controller.signal, { maxPages: 50 }), { name: 'AbortError' });
  assert.equal(calls, 1);
}, false));

test('a disconnected HTTP caller aborts the in-flight Shelf SDK request', {
  skip: !isInternalSdkInstalled('@powerformer-internal/shelf-sdk'), timeout: 10_000,
}, t => fixture(async store => {
  const shelf = createGameShelfClient({ SHELF_BASE_URL: 'https://shelf.example.test', SHELF_SERVICE_TOKEN: 'fixture' });
  assert.ok(shelf);
  const { url } = await shelfWorkspace(t, store, shelf);
  const started = Promise.withResolvers<AbortSignal>();
  const done = Promise.withResolvers<void>();
  t.after(registerGameRequestContextBridge({
    hasActiveContext: () => true,
    async fetchImpl(_url, init) {
      const signal = init?.signal;
      assert.ok(signal);
      started.resolve(signal);
      await once(signal, 'abort');
      throw signal.reason;
    },
  }));
  const server = createServer((req, res) => {
    handler(req, res, store).then(done.resolve, done.reject);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const controller = new AbortController();
  const response = nodeHttpFetch(`http://127.0.0.1:${address.port}${url}`, { signal: controller.signal });
  const upstream = await started.promise;
  assert.equal(upstream.aborted, false);
  controller.abort();
  await assert.rejects(response, { name: 'AbortError' });
  await done.promise;
  assert.equal(upstream.aborted, true);
}, false));
