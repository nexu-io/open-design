import { runtimeEnv } from '../shared/runtime-env.ts';
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, readdir, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { CommunityFeedLoader, CommunityStore, communityViewerId, parseCommunityFeed } from '../gateway/game-community.ts';
import { gameHttp, gameProjectsFor } from '../game-projects.ts';
import { communityPresetLikes, communityPresetReactions } from '../shared/game-community-presets.ts';
import { DEFAULT_COMMUNITY_FEED_URL } from '../shared/trend-board-feed.ts';

async function bundledPreset(id: string) {
  const raw = JSON.parse(await readFile(new URL('../shared/game-community-feed.json', import.meta.url), 'utf8'));
  const item = raw.find((entry: { id: string }) => entry.id === id);
  return { likes: communityPresetLikes(item), reactions: communityPresetReactions(item) as Record<string, number> };
}
const plus = (base: Record<string, number>, extra: Record<string, number>) => {
  const out: Record<string, number> = { ...base };
  for (const [id, value] of Object.entries(extra)) out[id] = (out[id] ?? 0) + value;
  return out;
};

beforeEach(t => {
  t.mock.property(process, 'env', { ...process.env });
  runtimeEnv.set('communityFeedUrl', undefined);
  runtimeEnv.set('feedsOffline', undefined);
  runtimeEnv.set('accountDir', undefined);
  // All remote responses are mocked. No test may access the network.
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('Network disabled in community tests'); });
});

async function fixture(run: (workspace: string) => Promise<void>) {
  const workspace = await mkdtemp(path.join(tmpdir(), 'openmotion-community-'));
  try { await run(workspace); } finally { await rm(workspace, { recursive: true, force: true }); }
}
const item = (id = 'post', publishedAt = '2026-12-01') => ({
  id, type: 'howto', sourceUrl: 'https://example.invalid/post', publishedAt,
  verified: true, title: { en: 'A community post', 'zh-CN': '一条社区帖子' }, summary: { en: 'A verified summary', 'zh-CN': '核实过的摘要' },
  sourceName: 'Example', sourceSite: 'official', sourceType: 'official', gamePlatform: 'web', region: 'global',
});
const statePath = (workspace: string) => path.join(workspace, '.community-state.json');
const persistedViewer = (liked: string[] = [], reactions: Record<string, string[]> = {}) => ({
  liked, reactions, follows: { communities: [], topics: [] }, updatedAt: '2026-12-01T00:00:00.000Z',
});

async function route(workspace: string, method: string, endpoint: string, body?: unknown, raw?: string) {
  const request = Readable.from([raw ?? JSON.stringify(body ?? {})]) as IncomingMessage;
  request.method = method;
  let status = 0;
  let result: any;
  let bodyLimit: number | undefined;
  const headers: Record<string, string> = {};
  const response = {
    setHeader(name: string, value: string) { headers[name] = value; },
    writeHead(code: number, values: Record<string, string>) { status = code; Object.assign(headers, values); },
    end(value: string) { result = JSON.parse(value); },
  } as unknown as ServerResponse;
  const handled = await gameHttp(request, response, new URL(endpoint, 'http://localhost'), workspace, async (req, maxBytes) => {
    bodyLimit = maxBytes;
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      const bytes = Buffer.from(chunk);
      size += bytes.length;
      if (size > maxBytes!) throw new Error('Payload too large');
      chunks.push(bytes);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  });
  assert.equal(handled, true);
  return { status, body: result, headers, bodyLimit };
}

async function bundledItem() {
  return (await new CommunityFeedLoader().load()).items[0].id;
}

test('bundled snapshot loads its array shape, validates items and sorts newest first', async () => {
  const raw = JSON.parse(await readFile(new URL('../shared/game-community-feed.json', import.meta.url), 'utf8'));
  assert.ok(Array.isArray(raw));
  const feed = await new CommunityFeedLoader().load();
  assert.equal(feed.source, 'bundled');
  assert.ok(feed.items.length > 0);
  assert.deepEqual(feed.items, parseCommunityFeed(raw));
  assert.equal(new Set(feed.items.map(entry => entry.id)).size, feed.items.length);
  assert.ok(Number.isFinite(Date.parse(feed.generatedAt)));
  for (let index = 1; index < feed.items.length; index++) {
    assert.ok(Date.parse(feed.items[index - 1].publishedAt) >= Date.parse(feed.items[index].publishedAt));
  }
});

test('feed drops invalid fields, invalid calendar dates and duplicates while preserving authored fields', () => {
  const valid = item('old', '2026-01-01');
  const invalid = [null, {}, { ...valid, id: 1 }, { ...valid, type: 'unknown' },
    { ...valid, sourceUrl: 'http://example.invalid' }, { ...valid, verified: false },
    { ...valid, publishedAt: '2026-02-30' }, { ...valid, publishedAt: '12/01/2026' },
    { ...valid, title: {} }, { ...valid, summary: { en: 1 } }, { ...valid, title: { en: 'English only' } },
    { ...valid, region: undefined }, { ...valid, gamePlatform: '' }, { ...valid, sourceType: 'rumour' },
    // Studio shows YYYY-MM-DD dates only, so the server serves only those.
    item('timestamped', '2026-12-01T00:00:00Z')];
  assert.deepEqual(parseCommunityFeed([valid, ...invalid, { ...valid, summary: { en: 'duplicate', 'zh-CN': '重复' } }, item('new', '2026-12-01')]),
    [item('new', '2026-12-01'), valid]);
  assert.equal(parseCommunityFeed({ items: [valid] }), null);
  assert.equal(parseCommunityFeed(invalid), null);
  assert.deepEqual(parseCommunityFeed([]), []);
});

test('cleans optional fields without dropping valid posts, pictures or tags', () => {
  const original = item();
  assert.deepEqual(parseCommunityFeed([{
    ...original, images: 'invalid', keyPoints: { en: 3, 'zh-CN': ['ok'] }, excerpt: { text: 42, lang: 'en' },
    engagement: { likes: -2 }, tags: 'bad', sourceAvatar: 'file:///unavailable', topicId: [], genre: {},
    addedAt: '2026-02-30', presetLikes: NaN, presetReactions: [], lang: {}, signal: [], selfReported: 'false',
  }]), [original]);
  assert.deepEqual(parseCommunityFeed([{
    ...original, images: [false, 'https://image.example.org/pic', 'http://invalid.test'], tags: ['stage-build', 7],
    presetReactions: { fire: 2, love: -1, money: 'many', invalid: 1 },
  }]), [{ ...original, images: ['https://image.example.org/pic'], tags: ['stage-build'], presetReactions: { fire: 2 } }]);
});

test('requests the hosted R2 feed by default outside automated tests', async t => {
  t.mock.property(process, 'execArgv', []);
  delete process.env.NODE_TEST_CONTEXT;
  delete process.env.VITEST;
  const upstream = t.mock.method(globalThis, 'fetch', async () => Response.json([item()]));
  const loader = new CommunityFeedLoader();
  assert.equal((await loader.load()).source, 'remote');
  assert.equal(DEFAULT_COMMUNITY_FEED_URL, 'https://releases.open-design.ai/open-game/feeds/game-community-feed.json');
  assert.deepEqual(upstream.mock.calls.map(call => call.arguments[0]), [DEFAULT_COMMUNITY_FEED_URL]);

  process.env.VITEST = 'true';
  assert.equal((await loader.load()).source, 'bundled');
  delete process.env.VITEST;
  process.execArgv.push('--test');
  assert.equal((await loader.load()).source, 'bundled');
  process.execArgv.pop();
  process.env.NODE_TEST_CONTEXT = 'child-v8';
  assert.equal((await loader.load()).source, 'bundled');
  assert.equal(upstream.mock.callCount(), 1);
});

test('bundled cache expires after five minutes and filters invalid snapshot entries', t => fixture(async workspace => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const snapshot = path.join(workspace, 'feed.json');
  await writeFile(snapshot, JSON.stringify([item(), { ...item('bad'), verified: false }]));
  const loader = new CommunityFeedLoader(snapshot);
  assert.deepEqual((await loader.load()).items.map(entry => entry.id), ['post']);
  await writeFile(snapshot, JSON.stringify([item('updated')]));
  assert.equal((await loader.load()).items[0].id, 'post');
  now += 300001;
  assert.equal((await loader.load()).items[0].id, 'updated');
}));

test('remote success uses HTTPS with no redirects, deduplicates in-flight requests and caches for five minutes', async t => {
  runtimeEnv.set('communityFeedUrl', 'https://community.invalid/feed.json');
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    calls++;
    assert.equal(url, runtimeEnv.get('communityFeedUrl'));
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    return new Response(JSON.stringify([item('remote'), { ...item('bad'), verified: false }]));
  });
  const loader = new CommunityFeedLoader();
  const feeds = await Promise.all(Array.from({ length: 8 }, () => loader.load()));
  assert.equal(calls, 1);
  for (const feed of feeds) {
    assert.equal(feed.source, 'remote');
    assert.deepEqual(feed.items, [item('remote')]);
  }
  await loader.load();
  assert.equal(calls, 1);
  now += 300001;
  await loader.load();
  assert.equal(calls, 2);
});

test('remote failure falls back and is negatively cached for one minute before recovery', async t => {
  runtimeEnv.set('communityFeedUrl', 'https://community.invalid/failing.json');
  let now = 1000;
  let fail = true;
  let calls = 0;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    if (fail) throw new Error('Offline');
    return new Response(JSON.stringify([item('recovered')]));
  });
  const loader = new CommunityFeedLoader();
  assert.equal((await loader.load()).source, 'bundled');
  fail = false;
  assert.equal((await loader.load()).source, 'bundled');
  assert.equal(calls, 1);
  now += 60001;
  assert.equal((await loader.load()).items[0].id, 'recovered');
  assert.equal(calls, 2);
});

test('unsafe remote URLs never fetch and remote URL changes bypass unrelated caches', async t => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => { calls++; return new Response(JSON.stringify([item('remote')])); });
  const loader = new CommunityFeedLoader();
  for (const url of ['http://example.invalid', 'https://user:password@example.invalid', 'https://example.invalid:444/feed',
    'https://127.0.0.1/feed.json', 'https://feed.internal/feed.json', 'invalid', 'OFF', 'none', 'local', 'false', '0']) {
    runtimeEnv.set('communityFeedUrl', url);
    assert.equal((await loader.load()).source, 'bundled');
  }
  assert.equal(calls, 0);
  for (const url of ['https://one.invalid/feed', 'https://two.invalid/feed']) {
    runtimeEnv.set('communityFeedUrl', url);
    assert.equal((await loader.load()).source, 'remote');
  }
  assert.equal(calls, 2);
});

test('overlapping sources retain separate last-good snapshots and cooldowns, then recover to an empty feed', async t => {
  const loader = new CommunityFeedLoader();
  const a = 'https://community.invalid/a.json', b = 'https://community.invalid/b.json';
  const pendingA = Promise.withResolvers<void>();
  let state: 'healthy' | 'failed' | 'empty' = 'healthy';
  const upstream = t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (state === 'failed') return url === a ? Response.json([{ id: 'invalid' }]) : new Response(null, { status: 503 });
    if (state === 'empty') return Response.json([]);
    if (url === a) await pendingA.promise;
    return Response.json([item(url === a ? 'a' : 'b')]);
  });
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  runtimeEnv.set('communityFeedUrl', a);
  const requestA = loader.load();
  runtimeEnv.set('communityFeedUrl', b);
  const snapshotB = await loader.load();
  pendingA.resolve();
  const snapshotA = await requestA;
  assert.deepEqual([snapshotA.items[0].id, snapshotB.items[0].id], ['a', 'b']);
  assert.equal(await loader.load(), snapshotB);

  t.mock.timers.tick(300_001);
  state = 'failed';
  for (const [url, snapshot] of [[a, snapshotA], [b, snapshotB], [a, snapshotA]] as const) {
    runtimeEnv.set('communityFeedUrl', url);
    assert.equal(await loader.load(), snapshot);
  }
  assert.equal(upstream.mock.callCount(), 4);
  runtimeEnv.set('feedsOffline', '1');
  assert.equal((await loader.load()).source, 'bundled');
  runtimeEnv.set('feedsOffline', undefined);
  runtimeEnv.set('communityFeedUrl', 'off');
  assert.equal((await loader.load()).source, 'bundled');
  assert.equal(upstream.mock.callCount(), 4);

  runtimeEnv.set('communityFeedUrl', 'https://community.invalid/unavailable.json');
  assert.equal((await loader.load()).source, 'bundled');
  runtimeEnv.set('communityFeedUrl', a);
  t.mock.timers.tick(60_001);
  state = 'empty';
  const empty = await loader.load();
  assert.equal(empty.source, 'remote');
  assert.deepEqual(empty.items, []);
  assert.equal(upstream.mock.callCount(), 6);
});

test('evicts old source snapshots and failure cooldowns as configured URLs change', async t => {
  let available = true;
  const upstream = t.mock.method(globalThis, 'fetch', async () => available ? Response.json([item()]) : new Response(null, { status: 503 }));
  const loader = new CommunityFeedLoader();
  const urls = Array.from({ length: 9 }, (_, i) => `https://community.invalid/feed-${i}.json`);
  for (const url of urls) {
    runtimeEnv.set('communityFeedUrl', url);
    assert.equal((await loader.load()).source, 'remote');
  }
  available = false;
  runtimeEnv.set('communityFeedUrl', urls[0]);
  assert.equal((await loader.load()).source, 'bundled');
  for (const url of urls.slice(1)) {
    runtimeEnv.set('communityFeedUrl', url + '?new');
    assert.equal((await loader.load()).source, 'bundled');
  }
  available = true;
  runtimeEnv.set('communityFeedUrl', urls[0]);
  assert.equal((await loader.load()).source, 'remote');
  assert.equal(upstream.mock.callCount(), 19);
});

test('remote HTTP errors, bad JSON, wrong shape and oversized declared or streamed bodies fall back', async t => {
  runtimeEnv.set('communityFeedUrl', 'https://community.invalid/bad.json');
  const responses = [
    () => new Response('', { status: 302, headers: { location: 'https://other.invalid' } }),
    () => new Response('', { status: 503 }),
    () => new Response('{'),
    () => new Response(JSON.stringify({ items: [item()] })),
    () => new Response('[]', { headers: { 'content-length': String(8 * 1024 * 1024 + 1) } }),
    () => new Response(new ReadableStream({ start(controller) {
      controller.enqueue(new Uint8Array(8 * 1024 * 1024));
      controller.enqueue(new Uint8Array(1));
      controller.close();
    } })),
  ];
  for (const response of responses) {
    t.mock.method(globalThis, 'fetch', async () => response());
    assert.equal((await new CommunityFeedLoader().load()).source, 'bundled');
  }
});

test('missing bundled snapshot produces an explicit server error', () => fixture(async workspace => {
  await assert.rejects(new CommunityFeedLoader(path.join(workspace, 'missing.json')).load(), { status: 503 });
}));

test('likes are idempotent, totals aggregate viewers and writes survive reload', () => fixture(async workspace => {
  const store = new CommunityStore(workspace);
  assert.deepEqual(await store.snapshot('one'), { totals: {}, viewer: { liked: [], reactions: {}, follows: { communities: [], topics: [] } } });
  assert.deepEqual(await store.like('one', 'post', true), { itemId: 'post', liked: true, likes: 1 });
  assert.equal((await store.like('one', 'post', true)).likes, 1);
  assert.equal((await store.like('two', 'post', true)).likes, 2);
  assert.equal((await store.like('one', 'post', false)).likes, 1);
  assert.equal((await store.like('one', 'post', false)).likes, 1);
  const reloaded = new CommunityStore(workspace);
  assert.deepEqual((await reloaded.snapshot('two')).viewer.liked, ['post']);
  assert.equal((await reloaded.snapshot('one')).totals.post.likes, 1);
  await reloaded.like('two', 'post', false);
  assert.deepEqual((await reloaded.snapshot('two')).totals, {});
  const saved = JSON.parse(await readFile(statePath(workspace), 'utf8'));
  assert.equal(saved.version, 1);
  assert.ok(Number.isFinite(Date.parse(saved.viewers.one.updatedAt)));
  assert.equal((await readdir(workspace)).filter(name => name.endsWith('.tmp')).length, 0);
}));

test('concurrent likes and reactions preserve all viewers and share real totals', () => fixture(async workspace => {
  const store = new CommunityStore(workspace);
  await Promise.all(Array.from({ length: 20 }, (_, index) => store.like(`viewer-${index}`, 'post', true)));
  await Promise.all(Array.from({ length: 20 }, (_, index) => store.react(`viewer-${index}`, 'post', 'fire', true)));
  const { totals } = await store.snapshot('viewer-0');
  assert.deepEqual(totals.post, { likes: 20, reactions: { fire: 20 } });
}));

test('reactions validate IDs, are idempotent and remove empty totals', () => fixture(async workspace => {
  const store = new CommunityStore(workspace);
  for (const reaction of ['love', 'unicorn', 'mindblown', 'hands', 'fire', 'money']) {
    const result = await store.react('one', 'post', reaction, true);
    assert.equal(result.reactions[reaction], 1);
    assert.equal((await store.react('one', 'post', reaction, true)).reactions[reaction], 1);
  }
  assert.equal((await store.react('two', 'post', 'love', true)).reactions.love, 2);
  assert.equal((await store.react('one', 'post', 'love', false)).reactions.love, 1);
  assert.equal((await store.react('one', 'post', 'love', false)).reactions.love, 1);
  assert.throws(() => store.react('one', 'post', 'invalid', true), { status: 400 });
  for (const reaction of ['unicorn', 'mindblown', 'hands', 'fire', 'money']) await store.react('one', 'post', reaction, false);
  await store.react('two', 'post', 'love', false);
  assert.deepEqual((await store.snapshot('one')).totals, {});
  assert.deepEqual((await store.snapshot('one')).viewer.reactions, {});
}));

test('arbitrary feed IDs remain data rather than object prototype keys', () => fixture(async workspace => {
  const store = new CommunityStore(workspace);
  for (const id of ['__proto__', 'constructor', 'toString']) {
    await store.like('one', id, true);
    assert.equal((await store.react('one', id, 'love', true)).reactions.love, 1);
    assert.equal((await store.snapshot('one')).totals[id].likes, 1);
  }
  assert.equal((await new CommunityStore(workspace).snapshot('one')).totals.__proto__.likes, 1);
}));

test('follows validate array size and identifier syntax, deduplicate and replace', () => fixture(async workspace => {
  const store = new CommunityStore(workspace);
  assert.deepEqual(await store.follow('one', { communities: ['A.b_1-x', 'A.b_1-x'], topics: ['topic'] }), { communities: ['A.b_1-x'], topics: ['topic'] });
  await store.follow('one', { communities: [], topics: ['new'] });
  assert.deepEqual((await new CommunityStore(workspace).snapshot('one')).viewer.follows, { communities: [], topics: ['new'] });
  for (const bad of [null, {}, { communities: 'bad', topics: [] }, { communities: [], topics: [null] },
    ...['', '-bad', 'a b', 'a/b', 'a'.repeat(65)].map(id => ({ communities: [id], topics: [] })),
    { communities: Array.from({ length: 201 }, (_, index) => `a${index}`), topics: [] }]) {
    assert.throws(() => store.follow('one', bad), { status: 400 });
  }
  await store.follow('one', { communities: Array.from({ length: 200 }, (_, index) => `a${index}`), topics: ['a'.repeat(64)] });
}));

test('likes and individual reaction assignments are capped at 2000 without applying rejected writes', () => fixture(async workspace => {
  const liked = Array.from({ length: 2000 }, (_, index) => `post-${index}`);
  const reactions = Object.fromEntries(Array.from({ length: 1000 }, (_, index) => [`post-${index}`, ['love', 'fire']]));
  await writeFile(statePath(workspace), JSON.stringify({ version: 1, viewers: { local: persistedViewer(liked, reactions) } }));
  const store = new CommunityStore(workspace);
  assert.equal((await store.like('local', 'post-0', true)).liked, true);
  assert.equal((await store.react('local', 'post-0', 'love', true)).mine.length, 2);
  for (const operation of [() => store.like('local', 'overflow', true), () => store.react('local', 'post-0', 'money', true), () => store.react('local', 'overflow', 'love', true)]) {
    await assert.rejects(operation(), { status: 409, code: 'COMMUNITY_STATE_FULL' });
  }
  const saved = JSON.parse(await readFile(statePath(workspace), 'utf8'));
  assert.equal(saved.viewers.local.liked.length, 2000);
  assert.equal(saved.viewers.local.reactions.overflow, undefined);
  await store.like('local', 'post-0', false);
  await store.like('local', 'replacement', true);
  await store.react('local', 'post-0', 'fire', false);
  await store.react('local', 'replacement', 'fire', true);
}));

test('corrupt JSON and invalid schemas are backed up before starting with empty state', () => fixture(async workspace => {
  for (const content of ['{bad json', JSON.stringify({ version: 2, viewers: {} }), JSON.stringify({ version: 1, viewers: { local: { liked: 'invalid' } } })]) {
    await writeFile(statePath(workspace), content);
    const store = new CommunityStore(workspace);
    assert.deepEqual((await store.snapshot('local')).totals, {});
    await store.like('local', 'recovered', true);
    const backups = (await readdir(workspace)).filter(name => name.startsWith('.community-state.json.corrupt-'));
    assert.ok((await Promise.all(backups.map(name => readFile(path.join(workspace, name), 'utf8')))).includes(content));
    assert.equal((await new CommunityStore(workspace).snapshot('local')).totals.recovered.likes, 1);
  }
}));

test('state file, workspace and ancestor symlinks are refused, including after a cached read', () => fixture(async workspace => {
  const target = path.join(workspace, 'target.json');
  await writeFile(target, '{}');
  const store = new CommunityStore(workspace);
  await store.snapshot('local');
  await symlink(target, statePath(workspace));
  await assert.rejects(store.like('local', 'post', true), /Symlink/);
  await assert.rejects(store.snapshot('local'), /Symlink/);
  assert.equal(await readFile(target, 'utf8'), '{}');
  await rm(statePath(workspace));
  const real = path.join(workspace, 'real');
  const link = path.join(workspace, 'link');
  await mkdir(path.join(real, 'nested'), { recursive: true });
  await symlink(real, link, 'dir');
  await assert.rejects(new CommunityStore(link).snapshot('local'), /Symlink/);
  await assert.rejects(new CommunityStore(path.join(link, 'nested')).snapshot('local'), /Symlink/);
}));

test('viewer IDs hash stable signed-in account IDs, survive session rotation and fall back locally', () => fixture(async workspace => {
  process.env.APP_ACCOUNT_DIR = path.join(workspace, 'account');
  const credentials = path.join(process.env.APP_ACCOUNT_DIR, 'credentials');
  await mkdir(credentials, { recursive: true });
  assert.equal(await communityViewerId(workspace), 'local');
  const profile = { controlKey: 'test-control', controlKeyId: 'test-key-id', runtimeKey: 'test-runtime', user: { id: 'account-id', email: 'private@example.invalid' } };
  const save = async (value: unknown) => writeFile(path.join(credentials, 'config.json'), JSON.stringify({ profiles: { prod: value } }));
  await save(profile);
  await writeFile(path.join(process.env.APP_ACCOUNT_DIR, 'session.json'), JSON.stringify({ id: 'session-one' }));
  const viewer = await communityViewerId(workspace);
  assert.match(viewer, /^account-[a-f0-9]{64}$/);
  await writeFile(path.join(process.env.APP_ACCOUNT_DIR, 'session.json'), JSON.stringify({ id: 'session-two' }));
  assert.equal(await communityViewerId(workspace), viewer);
  await save({ ...profile, user: { id: 'other-account' } });
  assert.notEqual(await communityViewerId(workspace), viewer);
  await save({ ...profile, pendingLogin: true });
  assert.equal(await communityViewerId(workspace), 'local');
  await save({ ...profile, runtimeKey: undefined });
  assert.equal(await communityViewerId(workspace), 'local');
  await new CommunityStore(workspace).like(viewer, 'post', true);
  const saved = await readFile(statePath(workspace), 'utf8');
  for (const privateValue of ['private@example.invalid', 'test-control', 'test-runtime', 'account-id']) assert.ok(!saved.includes(privateValue));
}));

test('both feed route prefixes reserve the namespace and never call game service.get', t => fixture(async workspace => {
  const get = t.mock.method(gameProjectsFor(workspace), 'get', async () => { throw new Error('Community route treated as a game ID'); });
  for (const prefix of ['/api/games', '/motion-api/games']) {
    const result = await route(workspace, 'GET', `${prefix}/community-feed`);
    assert.equal(result.status, 200);
    assert.equal(result.body.source, 'bundled');
    assert.ok(result.body.items.length > 0);
    // Shown totals carry every post's preset; recorded marks start empty.
    assert.deepEqual(result.body.recorded, {});
    const first = result.body.items[0];
    assert.equal(result.body.totals[first.id].likes, (await bundledPreset(first.id)).likes);
    assert.ok(result.body.totals[first.id].likes > 0);
    assert.deepEqual(result.body.viewer, { liked: [], reactions: {}, follows: { communities: [], topics: [] } });
    assert.equal(result.headers['Cache-Control'], 'no-store');
    assert.equal((await route(workspace, 'GET', `${prefix}/community-follows`)).status, 200);
  }
  assert.equal(get.mock.callCount(), 0);
}));

test('HTTP like, reactions and follows implement their exact response shapes and persist viewer state', () => fixture(async workspace => {
  const id = await bundledItem();
  const preset = await bundledPreset(id);
  const base = `/motion-api/games/community-feed/${encodeURIComponent(id)}`;
  for (let index = 0; index < 2; index++) {
    const result = await route(workspace, 'PUT', `${base}/like`, { liked: true });
    assert.equal(result.status, 200);
    assert.equal(result.bodyLimit, 4096);
    assert.deepEqual(result.body, { itemId: id, liked: true, likes: preset.likes + 1, recordedLikes: 1 });
  }
  const reaction = await route(workspace, 'PUT', `${base}/reactions`, { reaction: 'fire', on: true });
  assert.equal(reaction.status, 200);
  assert.deepEqual(reaction.body, { itemId: id, mine: ['fire'], reactions: plus(preset.reactions, { fire: 1 }), recordedReactions: { fire: 1 } });
  const follows = { communities: ['official'], topics: ['web'] };
  assert.deepEqual((await route(workspace, 'PUT', '/api/games/community-follows', follows)).body, follows);
  assert.deepEqual((await route(workspace, 'GET', '/motion-api/games/community-follows')).body, follows);
  const feed = (await route(workspace, 'GET', '/api/games/community-feed')).body;
  assert.deepEqual(feed.recorded, { [id]: { likes: 1, reactions: { fire: 1 } } });
  assert.deepEqual(feed.totals[id], { likes: preset.likes + 1, reactions: plus(preset.reactions, { fire: 1 }) });
  assert.deepEqual(feed.viewer, { liked: [id], reactions: { [id]: ['fire'] }, follows });
  assert.deepEqual((await route(workspace, 'PUT', `${base}/like`, { liked: false })).body, { itemId: id, liked: false, likes: preset.likes, recordedLikes: 0 });
  assert.deepEqual((await route(workspace, 'PUT', `${base}/reactions`, { reaction: 'fire', on: false })).body, { itemId: id, mine: [], reactions: preset.reactions, recordedReactions: {} });
}));

test('HTTP unknown items, malformed or oversized bodies, invalid fields and unsupported methods return JSON errors', () => fixture(async workspace => {
  const id = await bundledItem();
  for (const prefix of ['/api/games', '/motion-api/games']) {
    const base = `${prefix}/community-feed/${encodeURIComponent(id)}`;
    for (const action of ['like', 'reactions']) {
      assert.equal((await route(workspace, 'PUT', `${prefix}/community-feed/unknown/${action}`, {})).status, 404);
      for (const method of ['GET', 'POST', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS']) {
        const result = await route(workspace, method, `${base}/${action}`);
        assert.equal(result.status, 405);
        assert.equal(result.headers.Allow, 'PUT');
        assert.equal(typeof result.body.error, 'string');
      }
      assert.equal((await route(workspace, 'PUT', `${base}/${action}`, undefined, '{')).status, 400);
      assert.equal((await route(workspace, 'PUT', `${base}/${action}`, { value: 'x'.repeat(4096) })).status, 400);
    }
    for (const bad of [null, [], {}, { liked: 'true' }, { liked: 1 }]) {
      assert.equal((await route(workspace, 'PUT', `${base}/like`, bad)).status, 400);
    }
    for (const bad of [{ reaction: 'invalid', on: true }, { reaction: 'fire', on: 'true' }, { on: true }, null]) {
      assert.equal((await route(workspace, 'PUT', `${base}/reactions`, bad)).status, 400);
    }
    for (const method of ['PUT', 'POST', 'DELETE', 'HEAD', 'OPTIONS']) assert.equal((await route(workspace, method, `${prefix}/community-feed`)).status, 405);
    for (const method of ['POST', 'DELETE', 'HEAD', 'OPTIONS']) assert.equal((await route(workspace, method, `${prefix}/community-follows`)).status, 405);
    assert.equal((await route(workspace, 'PUT', `${prefix}/community-follows`, { communities: ['a/b'], topics: [] })).status, 400);
    assert.equal((await route(workspace, 'PUT', `${prefix}/community-follows`, undefined, '{')).status, 400);
    assert.equal((await route(workspace, 'GET', `${prefix}/community-feed/unknown`)).status, 404);
    assert.equal((await route(workspace, 'GET', `${prefix}/community-follows/unknown`)).status, 404);
  }
}));

test('standalone HTTP capacity errors expose COMMUNITY_STATE_FULL', () => fixture(async workspace => {
  const id = await bundledItem();
  await writeFile(statePath(workspace), JSON.stringify({ version: 1, viewers: { local: persistedViewer(Array.from({ length: 2000 }, (_, index) => `old-${index}`)) } }));
  const result = await route(workspace, 'PUT', `/api/games/community-feed/${encodeURIComponent(id)}/like`, { liked: true });
  assert.equal(result.status, 409);
  assert.equal(result.body.code, 'COMMUNITY_STATE_FULL');
}));

test('HTTP viewers stay separate across accounts while totals combine their likes', () => fixture(async workspace => {
  process.env.APP_ACCOUNT_DIR = path.join(workspace, 'account');
  const credentials = path.join(process.env.APP_ACCOUNT_DIR, 'credentials');
  await mkdir(credentials, { recursive: true });
  await writeFile(path.join(process.env.APP_ACCOUNT_DIR, 'session.json'), JSON.stringify({ id: 'active-session' }));
  const signIn = async (id: string) => writeFile(path.join(credentials, 'config.json'), JSON.stringify({ profiles: { prod: {
    controlKey: 'test-control', controlKeyId: 'test-key-id', runtimeKey: 'test-runtime', user: { id },
  } } }));
  const id = await bundledItem();
  const like = `/api/games/community-feed/${encodeURIComponent(id)}/like`;
  await signIn('account-one');
  assert.equal((await route(workspace, 'PUT', like, { liked: true })).body.recordedLikes, 1);
  await route(workspace, 'PUT', '/api/games/community-follows', { communities: ['one'], topics: [] });
  await signIn('account-two');
  let feed = (await route(workspace, 'GET', '/api/games/community-feed')).body;
  assert.deepEqual(feed.viewer.liked, []);
  assert.deepEqual(feed.viewer.follows, { communities: [], topics: [] });
  assert.equal(feed.recorded[id].likes, 1);
  assert.equal((await route(workspace, 'PUT', like, { liked: true })).body.recordedLikes, 2);
  await signIn('account-one');
  feed = (await route(workspace, 'GET', '/api/games/community-feed')).body;
  assert.deepEqual(feed.viewer.liked, [id]);
  assert.deepEqual(feed.viewer.follows.communities, ['one']);
  assert.equal(feed.recorded[id].likes, 2);
  await rm(path.join(process.env.APP_ACCOUNT_DIR, 'session.json'));
  feed = (await route(workspace, 'GET', '/api/games/community-feed')).body;
  assert.deepEqual(feed.viewer.liked, []);
  assert.equal(feed.recorded[id].likes, 2);
}));
