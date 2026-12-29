import { runtimeEnv } from '../shared/runtime-env.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { dispatchGameTool } from '../game-projects.ts';
import { dispatchCatalogQuery } from '../catalog-service.ts';
import { mcpRegistry, rpc } from '../mcp.ts';
import { WorkspaceStore } from '../workspace.ts';
import { gameTools } from '../shared/game-tools.ts';
import { normalizeToolInput, validateInput } from '../shared/phase1-tools.ts';
import { gameGenres, isListedGameTemplate } from '../shared/game-contract.ts';
import {
  GAME_TAG_EXTRA_LOCALES, GAME_TAG_ID_PATTERN, gameBadge, gameBadges, gameGenreTag, gameMechanicTag, gamePublishPlatformTag,
  gameTagDimensions, gameTagLabel, gameTags, gameTrendRegionTags, isGameBadgeId, isGameTagId, normalizeGameBadges, normalizeGameTags,
} from '../shared/game-tags.ts';
import {
  COMMUNITY_FEED_NOTICE, COMMUNITY_FEED_TYPES, CommunityFeedQueryError, communityGamePlatformLabels, communityHotPosts, communityHotTopics,
  communityItemTags, communityTopics, deriveCommunityItemTags, invalidCommunityItemTags, isDisplayableCommunityItem, searchCommunityFeed,
  type CommunityFeedItem,
} from '../shared/game-community-feed.ts';

const shipped = JSON.parse(await readFile(new URL('../shared/game-community-feed.json', import.meta.url), 'utf8')) as CommunityFeedItem[];
const tool = gameTools.find(entry => entry.name === 'openmotion_game_community')!;

const item = (patch: Partial<CommunityFeedItem>): CommunityFeedItem => ({
  id: 'sample-item', type: 'earnings', title: { en: 'A title', 'zh-CN': '标题' }, summary: { en: 'A summary', 'zh-CN': '摘要' },
  sourceUrl: 'https://example.com/post', sourceName: 'Example', sourceSite: 'blog', sourceType: 'primary', lang: 'en', region: 'us',
  gamePlatform: 'web', publishedAt: '2026-11-20', signal: 'hot', engagement: null, selfReported: false, verified: true, ...patch,
});

test('the shared tag table has stable hyphenated ids, both names and covers the values content already uses', () => {
  const dimensions = new Set(gameTagDimensions.map(dimension => dimension.id));
  const ids = new Set<string>();
  for (const tag of gameTags) {
    assert.match(tag.id, GAME_TAG_ID_PATTERN, tag.id);
    assert.ok(tag.id.startsWith(`${tag.dimension}-`), tag.id);
    assert.ok(dimensions.has(tag.dimension), tag.id);
    assert.ok(tag.en.trim() && tag['zh-CN'].trim(), tag.id);
    assert.ok(!ids.has(tag.id), `duplicate ${tag.id}`);
    ids.add(tag.id);
  }
  for (const dimension of gameTagDimensions) assert.ok(gameTags.some(tag => tag.dimension === dimension.id), dimension.id);
  // Values that already exist for templates, boards and posts all map onto a tag.
  for (const genre of gameGenres) assert.equal(gameGenreTag(genre), `genre-${genre}`);
  for (const type of COMMUNITY_FEED_TYPES) assert.ok(ids.has(`type-${type}`));
  for (const platform of Object.keys(communityGamePlatformLabels)) assert.ok(ids.has(`platform-${platform}`), platform);
  for (const mechanic of ['match-merge', 'screw-puzzle', 'parking-sort', 'roguelike-td', 'organizing-unpack', 'simulation', 'puzzle-casual', 'action-arcade', 'rpg-idle', 'word-trivia', 'slg-sim', 'stone-gacha']) {
    assert.equal(gameMechanicTag(mechanic), `mechanic-${mechanic}`);
  }
  for (const platform of ['wechat', 'douyin-minigame', 'qq', 'taptap', 'xiaohongshu', 'douyin', 'itch', 'telegram', 'playable-ad']) assert.ok(gamePublishPlatformTag(platform), platform);
  assert.equal(gamePublishPlatformTag('douyin-minigame'), 'platform-douyin');
  assert.equal(gamePublishPlatformTag('douyin'), 'platform-douyin-interactive');
  assert.deepEqual(gameTrendRegionTags('jp-kr'), ['region-jp', 'region-kr']);
  assert.deepEqual(gameTrendRegionTags('h5'), ['platform-web']);
  assert.equal(gameGenreTag('other'), null);
  assert.deepEqual(normalizeGameTags(['stage-build', 'nope', 'type-trend', 'stage-build', 7]), ['type-trend', 'stage-build']);
});

test('community tags are derived deterministically from existing fields and merged with hand-added tags', () => {
  const post = item({ type: 'earnings', gamePlatform: 'wechat', region: 'cn', genre: 'puzzle', topicId: 'wechat-minigame-money', selfReported: true });
  assert.deepEqual(deriveCommunityItemTags(post), ['type-earnings', 'platform-wechat', 'region-cn', 'genre-puzzle', 'stage-monetize', 'signal-hot', 'signal-self-reported']);
  assert.deepEqual(deriveCommunityItemTags(post), deriveCommunityItemTags({ ...post }));
  // Unknown values add no tag instead of inventing one.
  assert.deepEqual(deriveCommunityItemTags(item({ type: 'trend', region: 'zz', genre: 'other', signal: 'evergreen' })), ['type-trend', 'platform-web', 'signal-evergreen']);
  assert.deepEqual(deriveCommunityItemTags(item({ type: 'trend', topicId: 'ai-built-overnight' })).filter(id => /^(?:build|stage)-/.test(id)), ['build-ai-generated', 'stage-build']);
  const tagged = item({ type: 'howto', tags: ['monetization-ads', 'type-howto', 'stage-launch', 'unknown-tag'] });
  assert.deepEqual(communityItemTags(tagged), ['type-howto', 'platform-web', 'region-us', 'monetization-ads', 'stage-launch', 'signal-hot']);
  assert.deepEqual(invalidCommunityItemTags(tagged), ['unknown-tag']);
  assert.deepEqual(invalidCommunityItemTags(item({})), []);
});

test('the shipped feed only carries known hand-added tags', () => {
  for (const entry of shipped) assert.deepEqual(invalidCommunityItemTags(entry), [], entry.id);
});

test('community search filters, pages and ranks with the Community tab logic', () => {
  const items = [
    item({ id: 'a', type: 'earnings', gamePlatform: 'wechat', region: 'cn', publishedAt: '2026-11-30', topicId: 'wechat-minigame-money', title: { en: 'Merge puzzle ad revenue', 'zh-CN': '合成小游戏广告收入' }, engagement: { likes: 5, views: null, comments: 10, readAt: '2026-12-02' }, selfReported: true, tags: ['monetization-ads'] }),
    item({ id: 'b', type: 'platform', gamePlatform: 'steam', region: 'global', publishedAt: '2026-11-20', topicId: 'steam-rules', signal: 'official', engagement: { likes: 100, views: 9000, comments: 1, readAt: '2026-12-02' } }),
    item({ id: 'c', type: 'howto', gamePlatform: 'wechat', region: 'cn', publishedAt: '2026-10-01', topicId: 'china-licence-filing', signal: 'evergreen' }),
    item({ id: 'hidden', verified: false }),
  ];
  const all = searchCommunityFeed({}, items);
  assert.equal(all.view, 'posts');
  assert.deepEqual(all.items.map(post => post.id), ['a', 'b', 'c']);
  assert.equal(all.notice, COMMUNITY_FEED_NOTICE);
  assert.deepEqual(all.dataSource, { kind: 'bundled', itemCount: 3, updatedAt: null });
  const first = all.items[0];
  assert.deepEqual(Object.keys(first).sort(), ['engagement', 'gamePlatform', 'genre', 'heat', 'id', 'keyPoints', 'lang', 'publishedAt', 'region', 'selfReported', 'sourceName', 'sourceType', 'sourceUrl', 'summary', 'tags', 'title', 'topic', 'topicId', 'type']);
  assert.equal(first.topic?.['zh-CN'], communityTopics['wechat-minigame-money']['zh-CN']);
  assert.equal(first.heat, 350);

  assert.deepEqual(searchCommunityFeed({ gamePlatform: 'wechat' }, items).items.map(post => post.id), ['a', 'c']);
  assert.deepEqual(searchCommunityFeed({ type: 'platform' }, items).items.map(post => post.id), ['b']);
  assert.deepEqual(searchCommunityFeed({ region: 'cn', since: '2026-11-01' }, items).items.map(post => post.id), ['a']);
  assert.deepEqual(searchCommunityFeed({ until: '2026-11-20' }, items).items.map(post => post.id), ['b', 'c']);
  assert.deepEqual(searchCommunityFeed({ topicId: 'steam-rules' }, items).items.map(post => post.id), ['b']);
  assert.deepEqual(searchCommunityFeed({ tags: ['monetization-ads', 'platform-wechat'] }, items).items.map(post => post.id), ['a']);
  assert.deepEqual(searchCommunityFeed({ tags: ['stage-launch'] }, items).items.map(post => post.id), ['c']);
  // Every word must match; titles, topic names and tag names are searched in both languages.
  assert.deepEqual(searchCommunityFeed({ query: 'MERGE revenue' }, items).items.map(post => post.id), ['a']);
  assert.deepEqual(searchCommunityFeed({ query: '广告' }, items).items.map(post => post.id), ['a']);
  assert.deepEqual(searchCommunityFeed({ query: '备案' }, items).items.map(post => post.id), ['c']);
  assert.deepEqual(searchCommunityFeed({ query: 'merge steam' }, items).items, []);
  const pointed = [...items, item({ id: 'd', keyPoints: { en: ['Rewarded ads paid for the servers'], 'zh-CN': ['激励视频广告覆盖了服务器成本'] } })];
  assert.deepEqual(searchCommunityFeed({ query: '服务器' }, pointed).items.map(post => [post.id, post.keyPoints?.en[0]]), [['d', 'Rewarded ads paid for the servers']]);
  const malformed = { ...items[0], keyPoints: { en: 42, 'zh-CN': [{}] } } as unknown as CommunityFeedItem;
  assert.equal(searchCommunityFeed({ query: 'Merge' }, [malformed]).items[0].keyPoints, null);

  const page = searchCommunityFeed({ limit: 2 }, items);
  assert.deepEqual([page.total, page.items.length, page.nextOffset], [3, 2, 2]);
  const rest = searchCommunityFeed({ limit: 2, offset: 2 }, items);
  assert.deepEqual([rest.items.map(post => post.id), rest.nextOffset], [['c'], null]);

  const hot = searchCommunityFeed({ view: 'hot_posts' }, items);
  assert.deepEqual(hot.items.map(post => [post.rank, post.id]), communityHotPosts(items).map((post, index) => [index + 1, post.id]));
  assert.deepEqual(hot.items.map(post => post.id), ['b', 'a']);
  const topics = searchCommunityFeed({ view: 'hot_topics' }, items);
  assert.deepEqual(topics.topics.map(topic => [topic.id, topic.heat, topic.postCount, topic.lead.id]), communityHotTopics(items).map(topic => [topic.id, topic.heat, topic.count, topic.lead.id]));

  const vocabulary = searchCommunityFeed({ view: 'tags' }, items);
  assert.equal(vocabulary.dimensions.length, gameTagDimensions.length);
  assert.equal(vocabulary.dimensions.flatMap(dimension => dimension.tags).find(tag => tag.id === 'platform-wechat')?.postCount, 2);
  assert.deepEqual(vocabulary.gamePlatforms, [{ id: 'wechat', postCount: 2 }, { id: 'steam', postCount: 1 }]);

  assert.equal(searchCommunityFeed({ id: 'b' }, items).post.id, 'b');
  for (const [query, field] of [[{ tags: ['nope'] }, 'tags'], [{ topicId: 'nope' }, 'topicId'], [{ id: 'hidden' }, 'id'], [{ since: 'yesterday' }, 'since']] as const) {
    assert.throws(() => searchCommunityFeed(query, items), (error: unknown) => error instanceof CommunityFeedQueryError && error.field === field);
  }
});

test('openmotion_game_community is a read-only tool that serves the shipped feed', async t => {
  t.mock.property(process, 'env', { ...process.env, APP_FEEDS_OFFLINE: '1' });
  assert.deepEqual(tool.annotations, { readOnlyHint: true, openWorldHint: false });
  for (const promise of ['sourceUrl', 'selfReported', 'never a promise of earnings', 'original art, names and levels', 'never opens a source page']) assert.ok(tool.description.includes(promise), promise);
  validateInput(tool.inputSchema, normalizeToolInput(tool.inputSchema, {}));
  validateInput(tool.inputSchema, { view: 'hot_posts', gamePlatform: 'wechat', type: 'earnings', region: 'cn', tags: ['monetization-ads'], since: '2026-11-01', until: '2026-12-01', days: 7, limit: 5, offset: 0, query: 'ad' });
  for (const bad of [{ view: 'post' }, { gamePlatform: 'xbox' }, { limit: 0 }, { limit: 51 }, { since: '2026/11/01' }, { tags: ['Not A Tag'] }, { write: true }]) assert.throws(() => validateInput(tool.inputSchema, bad), JSON.stringify(bad));

  const workspace = await mkdtemp(path.join(tmpdir(), 'openmotion-community-'));
  try {
    const shown = shipped.filter(isDisplayableCommunityItem);
    const listed = await dispatchGameTool('openmotion_game_community', { limit: 50 }, workspace) as any;
    assert.equal(listed.total, shown.length);
    assert.equal(listed.dataSource.itemCount, shown.length);
    for (const post of listed.items) {
      assert.match(post.sourceUrl, /^https:\/\//, post.id);
      assert.ok(post.title.en && post.title['zh-CN'] && post.summary.en && post.summary['zh-CN'], post.id);
      assert.ok(post.tags.includes(`type-${post.type}`) && post.tags.includes(`platform-${post.gamePlatform}`), post.id);
      assert.equal(post.images, undefined);
      assert.equal(post.excerpt, undefined);
    }
    const wechat = await dispatchGameTool('motion_game_community', { gamePlatform: 'wechat', limit: 50 }, workspace) as any;
    assert.deepEqual(wechat.items.map((post: any) => post.id), shown.filter(entry => entry.gamePlatform === 'wechat').sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)).map(entry => entry.id));
    const hot = await dispatchGameTool('openmotion_game_community', { view: 'hot_posts' }, workspace) as any;
    assert.deepEqual(hot.items.map((post: any) => post.id), communityHotPosts(shipped).map(entry => entry.id));
    const topics = await dispatchGameTool('openmotion_game_community', { view: 'hot_topics' }, workspace) as any;
    assert.deepEqual(topics.topics.map((topic: any) => topic.id), communityHotTopics(shipped).map(topic => topic.id));
    await assert.rejects(dispatchGameTool('openmotion_game_community', { tags: ['nope'] }, workspace), (error: any) => error.code === 'INVALID_ARGUMENT' && error.status === 400);
    await assert.rejects(dispatchGameTool('openmotion_game_community', { id: 'no-such-post' }, workspace), (error: any) => error.code === 'NOT_FOUND' && error.status === 404);

    // The full MCP path: discovery lists it, the host authorizes it as read-only, and the result is structured.
    const store = new WorkspaceStore(workspace);
    let authorized = false;
    const reply = await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'openmotion_game_community', arguments: { query: 'steam', limit: 3 } } }, store, mcpRegistry('phase1'), undefined, undefined, {
      authorizeToolCall: listedTool => { authorized = true; assert.equal(listedTool.annotations?.readOnlyHint, true); },
      callPhase1: async payload => dispatchGameTool(payload.name, payload.arguments, workspace),
    });
    assert(authorized);
    assert.notEqual(reply.result.isError, true);
    assert.equal(reply.result.structuredContent.view, 'posts');
    assert.ok(reply.result.structuredContent.items.length > 0 && reply.result.structuredContent.items.length <= 3);
    assert.deepEqual(JSON.parse(reply.result.content[0].text), reply.result.structuredContent);

    // The OpenDesign kernel reaches the same query through its catalog.
    const options = { origin: 'http://127.0.0.1', importAssets: async () => ({}) };
    const catalog = await dispatchCatalogQuery(store, { kind: 'community', action: 'search', query: 'steam', limit: 3 } as any, options) as any;
    assert.equal(catalog.kind, 'community');
    assert.deepEqual(catalog.items, reply.result.structuredContent.items);
    assert.equal(catalog.nextCursor, catalog.nextOffset === null ? null : String(catalog.nextOffset));
    const filtered = await dispatchCatalogQuery(store, { kind: 'community', action: 'list', filters: { view: 'hot_topics', gamePlatform: 'roblox' } } as any, options) as any;
    assert.equal(filtered.view, 'hot_topics');
    const one = await dispatchCatalogQuery(store, { kind: 'community', action: 'get', id: listed.items[0].id } as any, options) as any;
    assert.equal(one.post.id, listed.items[0].id);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test('openmotion_game_community reads through the server loader, so a configured remote feed reaches the Agent', async t => {
  t.mock.property(process, 'env', { ...process.env, APP_FEEDS_OFFLINE: '0' });
  runtimeEnv.set('communityFeedUrl', 'https://community.invalid/mcp-feed.json');
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    calls++;
    assert.equal(url, runtimeEnv.get('communityFeedUrl'));
    return new Response(JSON.stringify([
      item({ id: 'remote-wechat', gamePlatform: 'wechat', publishedAt: '2026-12-02' }),
      item({ id: 'remote-web', publishedAt: '2026-12-01' }),
      item({ id: 'remote-unverified', verified: false }),
    ]));
  });
  const listed = await dispatchGameTool('openmotion_game_community', {}, tmpdir()) as any;
  assert.equal(calls, 1);
  assert.deepEqual(listed.items.map((post: any) => post.id), ['remote-wechat', 'remote-web']);
  assert.equal(listed.dataSource.kind, 'remote');
  const wechat = await dispatchGameTool('openmotion_game_community', { tags: ['platform-wechat'] }, tmpdir()) as any;
  assert.deepEqual(wechat.items.map((post: any) => post.id), ['remote-wechat']);
  assert.equal(calls, 1, 'the five-minute cache is shared with the Community routes');
  runtimeEnv.set('feedsOffline', 'on');
  const offline = await dispatchGameTool('openmotion_game_community', { limit: 1 }, tmpdir()) as any;
  assert.equal(offline.dataSource.kind, 'bundled');
  assert.equal(calls, 1);
});

test('the expanded tag table and editorial badges provide complete 11-locale labels without CJK leaks', () => {
  const cjk = /[\u4e00-\u9fff]/;
  assert.equal(gameTagDimensions.length, 10);
  assert.equal(gameTags.length, 105);
  assert.equal(gameBadges.length, 5);

  for (const entry of [...gameTagDimensions, ...gameTags, ...gameBadges]) {
    assert.ok(entry.en.trim() && entry['zh-CN'].trim(), entry.id);
    assert.equal(gameTagLabel(entry, 'en'), entry.en);
    assert.equal(gameTagLabel(entry, 'zh-CN'), entry['zh-CN']);
    for (const locale of GAME_TAG_EXTRA_LOCALES) {
      const label = entry.i18n?.[locale];
      assert.ok(label && label.trim(), `${entry.id} missing ${locale} label`);
      assert.equal(gameTagLabel(entry, locale), label);
      if (locale !== 'ja') assert.ok(!cjk.test(label), `${entry.id} has unexpected CJK in ${locale}: ${label}`);
    }
  }

  assert.equal(gameBadge('top-earning')?.en, 'Top Earning');
  assert.equal(isGameBadgeId('ai-remake'), true);
  assert.equal(isGameBadgeId('unknown'), false);
  assert.deepEqual(normalizeGameBadges(['ai-remake', 'nope', 'hot', 'ai-remake']), ['hot', 'ai-remake']);
});

test('every listed repository game template carries valid structured tags, badges, and 11-locale metadata', async () => {
  const cjk = /[\u4e00-\u9fff]/;
  const hangul = /[\uac00-\ud7af\u1100-\u11ff\u3130-\u318f]/;
  const styleToFormatTag: Record<string, string> = {
    '3d': 'format-3d', pixel: 'format-pixel', voxel: 'format-voxel', anime: 'format-anime', minimal: 'format-2d', ascii: 'format-2d',
  };
  const visualFormatTags = new Set(['format-2d', 'format-3d', 'format-pixel', 'format-voxel', 'format-anime']);
  const requiredI18n = ['zh-CN', ...GAME_TAG_EXTRA_LOCALES];
  const templatesDir = new URL('../templates/games/', import.meta.url);
  const entries = (await readdir(templatesDir, { withFileTypes: true }))
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .sort();

  let checked = 0;
  for (const id of entries) {
    if (!isListedGameTemplate(id)) continue;
    const card = JSON.parse(await readFile(new URL(`../templates/games/${id}/game.json`, import.meta.url), 'utf8'));
    if (card.status !== 'published') continue;
    checked++;

    assert.ok(typeof card.genreId === 'string' && isGameTagId(`genre-${card.genreId}`), `${id}: invalid genreId ${card.genreId}`);
    assert.ok(Array.isArray(card.tagIds) && card.tagIds.length > 0, `${id}: missing tagIds`);
    assert.deepEqual(card.tagIds, normalizeGameTags(card.tagIds), `${id}: tagIds must be valid, unique, and in table order`);
    const expectedFormatTag = styleToFormatTag[card.style];
    if (expectedFormatTag) {
      const actualVisualTags = card.tagIds.filter((tag: string) => visualFormatTags.has(tag));
      assert.deepEqual(actualVisualTags, [expectedFormatTag], `${id}: style=${card.style} must map to ${expectedFormatTag}`);
    }
    assert.equal(
      card.tagIds.includes('format-reskinnable'),
      card.remix !== undefined,
      `${id}: format-reskinnable must match remix skin availability`,
    );
    if (card.badges !== undefined) {
      assert.ok(Array.isArray(card.badges) && card.badges.length > 0, `${id}: badges must be a non-empty array when present`);
      assert.deepEqual(card.badges, normalizeGameBadges(card.badges), `${id}: badges must be valid, unique, and in table order`);
    }

    for (const field of ['title', 'description', 'controls'] as const) {
      assert.ok(typeof card[field] === 'string' && card[field].trim(), `${id}: missing English ${field}`);
      assert.ok(!cjk.test(card[field]), `${id}: unexpected CJK in English ${field}`);
      assert.ok(!hangul.test(card[field]), `${id}: unexpected Hangul in English ${field}`);
    }

    for (const locale of requiredI18n) {
      const loc = card.i18n?.[locale];
      assert.ok(loc && typeof loc === 'object', `${id}: missing i18n.${locale}`);
      for (const field of ['title', 'description', 'controls'] as const) {
        assert.ok(typeof loc[field] === 'string' && loc[field].trim(), `${id}: missing i18n.${locale}.${field}`);
        assert.ok(!loc[field].includes('\ufffd'), `${id}: corrupted replacement character in i18n.${locale}.${field}`);
        if (locale !== 'zh-CN' && locale !== 'ja') {
          assert.ok(!cjk.test(loc[field]), `${id}: unexpected CJK in i18n.${locale}.${field}`);
        }
        if (locale !== 'ko') {
          assert.ok(!hangul.test(loc[field]), `${id}: unexpected Hangul in i18n.${locale}.${field}`);
        }
      }
    }
    assert.notEqual(
      card.i18n.ja.title,
      card.i18n['zh-CN'].title,
      `${id}: i18n.ja.title must be localized in Japanese rather than copying zh-CN`,
    );
  }
  assert.ok(checked >= 270, `expected at least 270 active templates, checked ${checked}`);
});
