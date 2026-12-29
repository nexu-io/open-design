import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { WorkspaceStore } from '../workspace.ts';
import { dispatchCatalogQuery } from '../catalog-service.ts';
import { GameError, gameProjectsFor } from '../game-projects.ts';
import { listCommunityShowcaseCards } from '../shared/community-games.ts';
import { searchGameCatalog } from '../shared/game-search.ts';
import { prismCatalogUrl } from '../shared/prism-publication.ts';
import { mediaDigest } from '../shared/repository-media.ts';
import { zip } from '../scripts/zip.mjs';

const catalogOpts = {
  origin: 'http://127.0.0.1:0',
  importAssets: async () => ({}),
};

type GameSearchPage = { total: number; templates: Array<{ id: string }>; nextCursor: string | null };

async function withTempStore<T>(fn: (store: WorkspaceStore) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(path.join(tmpdir(), 'game-template-catalog-'));
  try {
    return await fn(new WorkspaceStore(dir));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('G-01: game template catalog merges community showcase games in list, search, get, category filter, and cross-studio fallback', async () => {
  await withTempStore(async store => {
    const expectedCommunity = listCommunityShowcaseCards();
    assert.ok(expectedCommunity.length >= 43, `expected at least 43 community showcase games, got ${expectedCommunity.length}`);

    // Walk paginated list to verify built-in templates and all community showcase entries are present.
    const seen: any[] = [];
    let cursor: string | undefined;
    let total = 0;
    do {
      const page = await dispatchCatalogQuery(
        store,
        { kind: 'templates', action: 'list', studio: 'game', limit: 200, cursor },
        catalogOpts,
      ) as any;
      total = page.total;
      assert.equal(page.studio, 'game');
      assert.equal(page.kind, 'templates');
      seen.push(...page.templates);
      cursor = page.nextCursor ?? undefined;
    } while (cursor);

    assert.equal(seen.length, total);
    const builtInCount = seen.filter(item => item.source === 'template').length;
    const communityCount = seen.filter(item => item.source === 'community').length;
    assert.ok(builtInCount >= 400, `expected built-in game templates, got ${builtInCount}`);
    assert.equal(communityCount, expectedCommunity.length);

    const princeSummary = seen.find(item => item.id === 'community-little-prince');
    assert.ok(princeSummary, 'expected community-little-prince in game template list');
    assert.equal(princeSummary.source, 'community');
    assert.equal(princeSummary.zhTitle, '小王子：星辰之旅');
    assert.equal(princeSummary.external?.url, 'https://littleprince.dev/');
    assert.equal(princeSummary.external?.author, '@Saccc_c');
    assert.equal(princeSummary.hasRemixBrief, true);

    // Genre category filtering preserves cloud/main genre:* scoping across templates and community cards.
    const storyOnly = await dispatchCatalogQuery(
      store,
      { kind: 'templates', action: 'search', studio: 'game', category: 'genre:story', query: '小王子', limit: 10 },
      catalogOpts,
    ) as any;
    assert.equal(storyOnly.templates[0]?.id, 'community-little-prince');
    const racingPrince = await dispatchCatalogQuery(
      store,
      { kind: 'templates', action: 'search', studio: 'game', category: 'genre:racing', query: '小王子', limit: 10 },
      catalogOpts,
    ) as any;
    assert.equal(racingPrince.templates.some((t: any) => t.id === 'community-little-prince'), false);

    // action="get" resolves community-little-prince with studio="game" AND without studio.
    const detail = await dispatchCatalogQuery(
      store,
      { kind: 'templates', action: 'get', studio: 'game', id: 'community-little-prince' },
      catalogOpts,
    ) as any;
    assert.equal(detail.studio, 'game');
    assert.equal(detail.template.id, 'community-little-prince');
    assert.equal(detail.template.source, 'community');
    assert.equal(detail.template.i18n?.['zh-CN']?.title, '小王子：星辰之旅');
    assert.ok(detail.template.remixBrief && typeof detail.template.remixBrief === 'object');
    assert.match(detail.template.readOnlyNote, /read-only reference/i);
    assert.doesNotMatch(detail.template.readOnlyNote, /\bopenmotion_\w+/);

    const autoDetail = await dispatchCatalogQuery(
      store,
      { kind: 'templates', action: 'get', id: 'community-little-prince' },
      catalogOpts,
    ) as any;
    assert.equal(autoDetail.studio, 'game');
    assert.equal(autoDetail.template.id, 'community-little-prince');
    assert.equal(autoDetail.template.source, 'community');
    assert.ok(autoDetail.template.remixBrief);

    const originalQuery = { kind: 'templates', action: 'get', studio: 'game', id: 'community-little-prince' } as const;
    const original = await dispatchCatalogQuery(store, { ...originalQuery, referencePath: ' ORIGINAL ' }) as {
      template: { historicalSourceNotes: string[]; remixBrief?: unknown };
    };
    assert.equal(original.template.remixBrief, undefined);
    assert.match(original.template.historicalSourceNotes.join(' '), /gameplay not reached/i);
    await assert.rejects(dispatchCatalogQuery(store, { ...originalQuery, referencePath: 'orignal' }), /INVALID_ARGUMENT/);

    // Built-in template get still returns full template detail.
    const beardieDetail = await dispatchCatalogQuery(
      store,
      { kind: 'templates', action: 'get', studio: 'game', id: 'beardie-craft-survival' },
      catalogOpts,
    ) as any;
    assert.equal(beardieDetail.studio, 'game');
    assert.equal(beardieDetail.template.id, 'beardie-craft-survival');
    assert.equal(beardieDetail.template.source, 'template');
    assert.equal(beardieDetail.template.i18n?.['zh-CN']?.title, '胡子大叔方块生存');
    assert.ok(Object.keys(beardieDetail.template.i18n ?? {}).length >= 5);

    // Missing community ID still fails with GAME_NOT_FOUND.
    await assert.rejects(
      dispatchCatalogQuery(
        store,
        { kind: 'templates', action: 'get', studio: 'game', id: 'community-does-not-exist-999' },
        catalogOpts,
      ),
      (err: any) => err?.code === 'GAME_NOT_FOUND',
    );

    // Cross-studio search (studio omitted) also merges community showcase entries.
    const crossSearch = await dispatchCatalogQuery(
      store,
      { kind: 'templates', action: 'search', query: '小王子', limit: 5 },
      catalogOpts,
    ) as any;
    assert.ok(crossSearch.game.total >= 1);
    assert.equal(crossSearch.game.templates[0]?.id, 'community-little-prince');
    assert.equal(crossSearch.game.templates[0]?.source, 'community');
  });
});

test('relaxed racing searches do not match on the generic Chinese game suffix alone', async () => {
  await withTempStore(async store => {
    const search = { kind: 'templates', action: 'search', studio: 'game', category: 'genre:racing' } as const;
    const plain = await dispatchCatalogQuery(store, { ...search, query: '猫咪' }, catalogOpts) as GameSearchPage;
    for (const query of ['猫咪游戏', '猫咪小游戏']) {
      const result = await dispatchCatalogQuery(store, { ...search, query }, catalogOpts) as GameSearchPage;
      assert.deepEqual(result.templates, plain.templates);
      assert.equal(result.total, plain.total);
    }
  });
});

test('G-02: bilingual, synonym, multi-word, and relaxed game template searches recall expected games without false positives', async () => {
  await withTempStore(async store => {
    const queryExpectations: Array<{ query: string; expectedIds: string[] }> = [
      { query: '小王子', expectedIds: ['community-little-prince'] },
      { query: 'prince', expectedIds: ['community-little-prince'] },
      { query: 'idle clicker', expectedIds: ['idle-big-boss', 'idle-kingdoms-rpg'] },
      { query: 'idle', expectedIds: ['idle-big-boss', 'monkey-mart-idle'] },
      { query: '放置', expectedIds: ['idle-big-boss', 'idle-gun-survivor'] },
      { query: 'survival', expectedIds: ['beardie-craft-survival', 'doomsday-survivor'] },
      { query: 'survivor', expectedIds: ['doomsday-survivor', 'blade-spin-survivor'] },
      { query: '胡子大叔方块生存', expectedIds: ['beardie-craft-survival'] },
    ];

    for (const { query, expectedIds } of queryExpectations) {
      const res = await dispatchCatalogQuery(
        store,
        { kind: 'templates', action: 'search', studio: 'game', query, limit: 20 },
        catalogOpts,
      ) as any;
      assert.ok(res.total > 0, `expected hits for "${query}"`);
      const returnedIds = res.templates.map((t: any) => t.id);
      for (const expectedId of expectedIds) {
        assert.ok(
          returnedIds.includes(expectedId),
          `expected "${query}" top 20 to include "${expectedId}", got: ${returnedIds.slice(0, 8).join(', ')}`,
        );
      }
    }

    // Relaxed CJK fallback rescues non-exact compound Chinese queries.
    const relaxedRes = await dispatchCatalogQuery(
      store,
      { kind: 'templates', action: 'search', studio: 'game', query: '太空机甲防线守卫战', limit: 20 },
      catalogOpts,
    ) as any;
    assert.ok(relaxedRes.total > 20, 'expected qualifying matches beyond the first 20');
    assert.equal(relaxedRes.matchMode, 'relaxed');
    assert.equal(relaxedRes.nextCursor, '20');
    const beyondTwenty = await dispatchCatalogQuery(store, {
      kind: 'templates', action: 'search', studio: 'game', query: '太空机甲防线守卫战', cursor: relaxedRes.nextCursor, limit: 10,
    }, catalogOpts) as GameSearchPage;
    assert.equal(beyondTwenty.total, relaxedRes.total);
    assert.equal(beyondTwenty.templates.length, Math.min(10, relaxedRes.total - 20));
    const firstIds = new Set(relaxedRes.templates.map((t: { id: string }) => t.id));
    assert.ok(beyondTwenty.templates.every((t: { id: string }) => !firstIds.has(t.id)));

    // Missing identifier and gibberish queries must return zero hits (never false-match generic words).
    for (const missQuery of ['nonexistent-template-xyz', 'qxvzlkj blorf', 'qxvzlkj game']) {
      const miss = await dispatchCatalogQuery(
        store,
        { kind: 'templates', action: 'search', studio: 'game', query: missQuery, limit: 10 },
        catalogOpts,
      ) as any;
      assert.equal(miss.total, 0, `expected 0 hits for "${missQuery}"`);
      assert.deepEqual(miss.templates, []);
    }

    // Direct shared helper verification: empty query preserves full pool without relaxed flag.
    const communityCards = listCommunityShowcaseCards();
    const emptySearch = searchGameCatalog(communityCards, '   ');
    assert.equal(emptySearch.relaxed, false);
    assert.equal(emptySearch.matches.length, communityCards.length);
  });
});

test('G-03: game template list/search payloads strip multi-locale i18n bloat while keeping official Chinese titles and pagination', async () => {
  await withTempStore(async store => {
    const rawCatalog = await gameProjectsFor(store.directory).catalog();
    const rawTemplates = rawCatalog.games.filter(g => g.source === 'template');
    const rawSurvival = rawTemplates.filter(g =>
      [g.id, g.title, g.description, g.genre, g.style].some(
        f => typeof f === 'string' && f.toLowerCase().includes('survival'),
      ),
    );
    const rawBytes = Buffer.byteLength(JSON.stringify(rawSurvival));
    assert.ok(rawBytes > 25_000, `expected unslimmed survival cards to exceed 25 KB, got ${rawBytes}`);

    const slimSurvival = await dispatchCatalogQuery(
      store,
      { kind: 'templates', action: 'search', studio: 'game', query: 'survival', limit: 7 },
      catalogOpts,
    ) as any;
    assert.equal(slimSurvival.templates.length, 7);
    const slimBytes = Buffer.byteLength(JSON.stringify(slimSurvival.templates));
    assert.ok(slimBytes < 8_000, `expected 7 slimmed survival items < 8 KB, got ${slimBytes} bytes`);
    assert.ok(
      slimBytes < rawBytes * 0.25,
      `expected >75% payload reduction (slim=${slimBytes} vs raw=${rawBytes})`,
    );

    for (const item of slimSurvival.templates) {
      assert.equal('i18n' in item, false, `list/search item ${item.id} must not dump multi-locale i18n`);
      assert.equal('remix' in item, false, `list/search item ${item.id} must not dump remix spec`);
      assert.equal(typeof item.id, 'string');
      assert.equal(typeof item.title, 'string');
      assert.equal(typeof item.description, 'string');
      assert.equal(typeof item.genre, 'string');
      assert.equal(typeof item.playUrl, 'string');
      assert.ok(item.source === 'template' || item.source === 'community');
    }

    const beardie = slimSurvival.templates.find((t: any) => t.id === 'beardie-craft-survival');
    assert.ok(beardie, 'expected beardie-craft-survival in top survival search hits');
    assert.equal(beardie.zhTitle, '胡子大叔方块生存');
    assert.ok(typeof beardie.zhDescription === 'string' && beardie.zhDescription.length > 0);

    // Cursor pagination produces distinct pages with accurate totals.
    const page1 = await dispatchCatalogQuery(
      store,
      { kind: 'templates', action: 'search', studio: 'game', query: 'survival', limit: 5 },
      catalogOpts,
    ) as any;
    assert.equal(page1.templates.length, 5);
    assert.equal(page1.nextCursor, '5');
    const page2 = await dispatchCatalogQuery(
      store,
      { kind: 'templates', action: 'search', studio: 'game', query: 'survival', limit: 5, cursor: page1.nextCursor },
      catalogOpts,
    ) as any;
    assert.equal(page2.templates.length, 5);
    assert.equal(page2.total, page1.total);
    const page1Ids = new Set(page1.templates.map((t: any) => t.id));
    for (const item of page2.templates) {
      assert.equal(page1Ids.has(item.id), false, `duplicate item ${item.id} across pages`);
    }
  });
});

test('G-04: cloud Prism deployment resolves community showcase get/search and sets GAME_NOT_FOUND on missing IDs', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'game-template-cloud-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cache = path.join(root, 'cache');
  const origin = 'https://files.example.test';
  t.mock.property(process, 'env', {
    ...process.env,
    APP_DEPLOYMENT_MODE: 'cloud',
    APP_PRISM_ENV: 'dev',
    APP_PRISM_CACHE_DIR: cache,
    APP_PRISM_INTERNAL_ORIGIN: origin,
  });

  const resourceId = 'b298833a-6acd-4353-8244-1b9353648f67';
  const publicationId = '00000000-0000-4000-8000-000000000001';
  const archive = zip([
    { name: 'game.json', data: Buffer.from(JSON.stringify({ id: 'demo-prism', genre: 'puzzle', status: 'published' })) },
    { name: 'index.html', data: Buffer.from('<title>Prism Demo</title>') },
  ]);
  const source = `${origin}/files/${mediaDigest(archive)}`;
  const channel = new URL('.', prismCatalogUrl('dev', resourceId));
  const mainUrl = new URL('versions/v1/main.json', channel);
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url === new URL('manifest.json', channel).href) {
      return Response.json({ resourceId, environment: 'dev', channel: 'default', publicationId, mainUrl: mainUrl.href });
    }
    if (url === mainUrl.href) {
      return Response.json({
        resourceId,
        environment: 'dev',
        channel: 'default',
        publicationId,
        defaultLocale: 'en',
        content: {
          en: {
            pageId: 'templates.game',
            games: [
              { id: 'demo-prism', name: 'Prism Demo', controls: 'Click', summary: 'Cloud prism test', source, isVisible: true },
            ],
          },
        },
      });
    }
    assert.equal(url, source);
    return new Response(new Uint8Array(archive));
  });

  const store = new WorkspaceStore(path.join(root, 'workspace'));
  await assert.rejects(
    gameProjectsFor(store.directory).get('community-little-prince'),
    (err: unknown) => err instanceof GameError && err.status === 404 && err.code === 'GAME_NOT_FOUND',
  );

  const cloudSearch = await dispatchCatalogQuery(
    store,
    { kind: 'templates', action: 'search', studio: 'game', query: '小王子', limit: 10 },
    catalogOpts,
  ) as any;
  assert.equal(cloudSearch.templates[0]?.id, 'community-little-prince');

  const cloudDetail = await dispatchCatalogQuery(
    store,
    { kind: 'templates', action: 'get', studio: 'game', id: 'community-little-prince' },
    catalogOpts,
  ) as any;
  assert.equal(cloudDetail.studio, 'game');
  assert.equal(cloudDetail.template.id, 'community-little-prince');
  assert.equal(cloudDetail.template.source, 'community');
  assert.ok(cloudDetail.template.remixBrief && typeof cloudDetail.template.remixBrief === 'object');

  const autoDetail = await dispatchCatalogQuery(
    store,
    { kind: 'templates', action: 'get', id: 'community-little-prince' },
    catalogOpts,
  ) as any;
  assert.equal(autoDetail.studio, 'game');
  assert.equal(autoDetail.template.id, 'community-little-prince');

  const prismDetail = await dispatchCatalogQuery(
    store,
    { kind: 'templates', action: 'get', studio: 'game', id: 'demo-prism' },
    catalogOpts,
  ) as any;
  assert.equal(prismDetail.studio, 'game');
  assert.equal(prismDetail.template.id, 'demo-prism');
  assert.equal(prismDetail.template.source, 'template');

  await assert.rejects(
    dispatchCatalogQuery(
      store,
      { kind: 'templates', action: 'get', studio: 'game', id: 'community-does-not-exist-999' },
      catalogOpts,
    ),
    (err: unknown) => err instanceof GameError && err.status === 404 && err.code === 'GAME_NOT_FOUND',
  );
});
