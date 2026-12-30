import { z } from 'zod';
import { mergedSiteEnvSchema } from '../../src/infra/merged-site.ts';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Hono } from 'hono';
import { apiUrl } from '../../shared/api-paths.ts';
import type { AuthEnv } from '../../src/auth/middleware.ts';
import { applyHtmlCommunitySeoToDocument, mountHtmlCommunityApiRoutes } from '../../src/routes/html-community/mount.ts';
import { createHarness } from './html-community.fixture.ts';
import { rankHtmlCommunityFeed } from '../../shared/html-community-ranking.ts';
import { spaPathnameToSearch } from '../../shared/spa-routes.ts';
import {
  localizeHtmlItemText,
  localizedHtmlCommunityPath,
  localizedHtmlTagPath,
  parseLocalizedHtmlCommunityPath,
  type HtmlCommunityLocale,
} from '../../shared/localized-html-community.ts';
import { isSafeHtmlCommunityUrl, normalizeHtmlExploreSeoSlug } from '../../src/services/html-community/helpers.ts';
import {
  HTML_COMMUNITY_PRISM_RESOURCE_ID,
  PrismHtmlCommunityCatalog,
  parsePrismHtmlCommunityPublication,
} from '../../src/services/html-community/prism-catalog.ts';
import {
  injectHtmlCommunitySeo,
  renderHtmlCommunitySitemapXml,
  resolveHtmlCommunityLegacyRedirect,
} from '../../src/services/html-community/seo.ts';

const mergedSiteDefaults = z.object(mergedSiteEnvSchema).parse({});

const ALL_11_PRISM_LOCALES: Array<[string, HtmlCommunityLocale, string]> = [
  ['en', 'en', 'Breakout Siege 3D'],
  ['zh', 'zh-CN', '突围围城 3D'],
  ['ja', 'ja', 'ブレイクアウト包囲 3D'],
  ['ko', 'ko', '브레이크아웃 공성 3D'],
  ['de', 'de', 'Breakout Belagerung 3D'],
  ['fr', 'fr', 'Siège Breakout 3D'],
  ['ru', 'ru', 'Осада Прорыва 3D'],
  ['es', 'es', 'Asedio Breakout 3D'],
  ['pt-br', 'pt-BR', 'Cerco Breakout 3D'],
  ['it', 'it', 'Assedio Breakout 3D'],
  ['tr', 'tr', 'Breakout Kuşatma 3D'],
];

function build11LocalePrismPublication(overrides: {
  environment?: 'dev' | 'prod';
  omitLocales?: string[];
  duplicateJaId?: boolean;
  hubHeadingJa?: string;
} = {}) {
  const content: Record<string, unknown> = {};
  for (const [prismKey, studioLocale, title] of ALL_11_PRISM_LOCALES) {
    if (overrides.omitLocales?.includes(prismKey)) continue;
    const item = {
      id: 'tpl-game-breakout-siege-3d',
      slug: 'tpl-game-breakout-siege-3d',
      title,
      description: `${title} interactive HTML creation (${studioLocale}).`,
      category: 'games',
      tags: ['3D Art', '#arcade', 'Arcade'],
      sourceKind: 'game-template',
      shareUrl: '/html-explore/breakout-siege-3d',
      previewUrl: '/game-templates/breakout-siege-3d/index.html',
      coverImageUrl: 'https://releases.open-design.ai/explore/breakout.jpg',
      authorId: 'opendesign-studio',
      authorName: 'OpenDesign Studio',
      authorHandle: '@opendesign',
      allowRemix: true,
      moderationStatus: 'featured',
      qualityScore: 95,
    };
    const items = overrides.duplicateJaId && prismKey === 'ja' ? [item, { ...item, title: 'Dup' }] : [item];
    content[prismKey] = {
      hub: {
        seoTitle: prismKey === 'ja' ? 'カスタム日本語タイトル' : `Hub ${studioLocale}`,
        seoDescription: `Hub desc ${studioLocale}`,
        heading: prismKey === 'ja' ? (overrides.hubHeadingJa ?? 'カスタム見出し') : `Heading ${studioLocale}`,
        brandSuffix: 'OpenDesign Explore',
      },
      categories: [
        {
          id: 'games',
          label: prismKey === 'ja' ? 'HTMLゲーム' : `Games ${studioLocale}`,
          seoTitle: prismKey === 'ja' ? '無料HTMLゲーム集' : `Games SEO ${studioLocale}`,
          seoDescription: `Games desc ${studioLocale}`,
        },
      ],
      items,
    };
  }
  return {
    resourceId: HTML_COMMUNITY_PRISM_RESOURCE_ID,
    channel: 'default',
    environment: overrides.environment ?? 'dev',
    publicationId: 'pub_test_11_locales',
    versionId: 'ver_test_11_locales',
    generation: 1,
    defaultLocale: 'en',
    content,
  };
}

describe('HTML Explore Prism 11-locale consumer, clean 2-level slugs, and /zh routing', () => {
  it('strips internal prefixes for clean 2-level slugs and uses /zh/html-explore for Chinese', () => {
    assert.equal(normalizeHtmlExploreSeoSlug('tpl-game-xiangqi-endgame-pro'), 'xiangqi-endgame-pro');
    assert.equal(normalizeHtmlExploreSeoSlug('oss-2048'), '2048');
    assert.equal(localizedHtmlCommunityPath('zh-CN', null), '/zh/html-explore');
    assert.equal(localizedHtmlCommunityPath('zh-CN', 'xiangqi-endgame-pro'), '/zh/html-explore/xiangqi-endgame-pro');
    assert.equal(parseLocalizedHtmlCommunityPath('/zh/html-explore/xiangqi-endgame-pro')?.locale, 'zh-CN');
    assert.equal(parseLocalizedHtmlCommunityPath('/zh-CN/html-explore/xiangqi-endgame-pro')?.locale, 'zh-CN');
  });

  it('serves the hosted copy of a demo whose published entry still lists the original address', () => {
    const publication = build11LocalePrismPublication();
    for (const content of Object.values(publication.content) as Array<{ items: Array<{ previewUrl: string }> }>) {
      for (const item of content.items) item.previewUrl = 'https://canvas-gauges.com/';
    }
    const [item] = parsePrismHtmlCommunityPublication(publication, 'dev').items;
    assert.equal(item!.previewUrl, apiUrl('html-community/preview/demos/canvas-gauges'));
  });

  it('keeps localized tag destinations across redirects and Studio navigation', () => {
    const path = '/zh/html-explore/tag/webgl';
    assert.equal(resolveHtmlCommunityLegacyRedirect('/zh-CN/html/tag/WebGL', '?sort=new'), path + '?sort=new');
    assert.equal(resolveHtmlCommunityLegacyRedirect(path), null);
    const params = new URLSearchParams(spaPathnameToSearch(path));
    assert.equal(params.get('page'), 'html');
    assert.equal(params.get('topic'), 'webgl');
  });

  it('uses public listings for directory links, tag counts and detail FAQs', () => {
    const parsed = parsePrismHtmlCommunityPublication(build11LocalePrismPublication({ environment: 'dev' }), 'dev');
    const item = { ...parsed.items[0]!, sourceKind: 'user-published' as const, tags: ['webgl'],
      visibility: 'public' as const, moderationStatus: 'approved' as const };
    const hidden = ([
      ['public', 'pending'], ['public', 'rejected'], ['public', 'taken_down'],
      ['private', 'approved'], ['unlisted', 'approved'],
    ] as const).map(([visibility, moderationStatus], i) => ({
      ...item, id: 'hidden-' + i, slug: 'hidden-' + i, visibility, moderationStatus,
    }));
    const origin = 'https://open-design.ai';
    const shell = '<html lang="en"><head><!-- studio:metadata --><!-- /studio:metadata --></head><body><div id="root"></div><script></script></body></html>';
    const items = [item, { ...item, id: 'second', slug: 'second' }, ...hidden];
    for (const path of ['/html-explore', '/html-explore/tag/webgl']) {
      const html = injectHtmlCommunitySeo(shell, path, origin, null, { listItems: items });
      assert.ok(html.includes('/html-explore/second'));
      assert.doesNotMatch(html, /hidden-/);
    }
    assert.doesNotMatch(renderHtmlCommunitySitemapXml(origin, items), /hidden-|\/tag\/webgl/);
    assert.ok(renderHtmlCommunitySitemapXml(origin, [...items, { ...item, id: 'third', slug: 'third' }])
      .includes('/zh/html-explore/tag/webgl'));
    for (const entry of hidden) {
      const html = injectHtmlCommunitySeo(shell, '/html-explore/' + entry.slug, origin, entry);
      assert.doesNotMatch(html, /FAQPage|aria-label="FAQ"/);
      assert.match(html, /noindex/);
    }
  });

  it('parses all 11 locales, preserves remixTarget & stable timestamps, and rejects prod<-dev mismatch', () => {
    const raw = build11LocalePrismPublication({ environment: 'dev' });
    const parsedA = parsePrismHtmlCommunityPublication(raw, 'dev');
    const parsedB = parsePrismHtmlCommunityPublication(raw, 'dev');

    assert.equal(parsedA.locales.length, 11);
    assert.equal(parsedA.items.length, 1);
    const item = parsedA.items[0]!;
    assert.equal(item.slug, 'breakout-siege-3d');
    assert.equal(item.authorHandle, '@opendesign');
    assert.deepEqual(item.tags, ['3d-art', 'arcade']);
    assert.equal(item.remixTarget?.mode, 'game');
    assert.equal(item.remixTarget?.templateId, 'breakout-siege-3d');
    assert.equal(item.publishedAt, parsedB.items[0]!.publishedAt);
    assert.equal(item.updatedAt, parsedB.items[0]!.updatedAt);
    assert.equal(item.i18n?.['zh-CN']?.title, '突围围城 3D');
    assert.equal(item.i18n?.['pt-BR']?.title, 'Cerco Breakout 3D');
    assert.equal(item.i18n?.ja?.title, 'ブレイクアウト包囲 3D');

    // Client localization works across all 11 locales including aliases
    assert.equal(localizeHtmlItemText(item, 'ja').title, 'ブレイクアウト包囲 3D');
    assert.equal(localizeHtmlItemText(item, 'pt-br').title, 'Cerco Breakout 3D');
    assert.equal(localizeHtmlItemText(item, 'zh').title, '突围围城 3D');

    // Search matches Japanese & Korean translations
    const jaHits = rankHtmlCommunityFeed([item], undefined, {
      sort: 'trending',
      query: 'ブレイクアウト',
    });
    assert.equal(jaHits.items.length, 1);

    // Reject cross-env mismatch & duplicate IDs
    assert.throws(() => parsePrismHtmlCommunityPublication(raw, 'prod'), /environment mismatch/);
    assert.throws(
      () => parsePrismHtmlCommunityPublication(build11LocalePrismPublication({ duplicateJaId: true }), 'dev'),
      /duplicate item id/,
    );
  });

  it('emits clean slugs in sitemap/SSR, consumes Prism hub/category copy, and excludes missing locales from hreflang', () => {
    const partial = parsePrismHtmlCommunityPublication(
      build11LocalePrismPublication({ environment: 'dev', omitLocales: ['tr'] }),
      'dev',
    );
    const item = partial.items[0]!;
    const sitemap = renderHtmlCommunitySitemapXml('https://open-design.ai', [item]);
    assert.match(sitemap, /https:\/\/open-design\.ai\/html-explore\/breakout-siege-3d/);
    assert.match(sitemap, /https:\/\/open-design\.ai\/zh\/html-explore\/breakout-siege-3d/);
    assert.doesNotMatch(sitemap, /tpl-game-breakout-siege-3d/);
    assert.doesNotMatch(sitemap, /\/tr\/html-explore\/breakout-siege-3d/);

    const shell = '<!doctype html><html lang="en"><head><!-- studio:metadata --><title>Old</title><!-- /studio:metadata --></head><body><div id="root"></div>\n    <script></script></body></html>';
    const detailHtml = injectHtmlCommunitySeo(shell, '/ja/html-explore/breakout-siege-3d', 'https://open-design.ai', item, {
      hubCopyOverride: partial.hubByLocale.ja ?? null,
      categoryCopyOverride: partial.categoriesByLocale.ja?.games ?? null,
    });
    assert.match(detailHtml, /<title>ブレイクアウト包囲 3D — HTML5 ゲーム ライブデモ \| OpenDesign Explore<\/title>/);
    assert.match(detailHtml, /rel="canonical" href="https:\/\/open-design\.ai\/ja\/html-explore\/breakout-siege-3d"/);
    assert.match(detailHtml, /"@type":"FAQPage"/);
    assert.match(detailHtml, /オープン|ホスティング|HTML作品をオンライン/);
    assert.doesNotMatch(detailHtml, /hreflang="tr"/);

    const tagHtml = injectHtmlCommunitySeo(shell, '/html-explore/tag/webgl', 'https://open-design.ai', null, {
      listItems: [item],
    });
    assert.equal(localizedHtmlTagPath('zh-CN', 'WebGL'), '/zh/html-explore/tag/webgl');
    assert.doesNotMatch(tagHtml, /html-viewer|html-hosting|html-to-pdf|html-to-image/);
    assert.match(tagHtml, /<title>#webgl Interactive HTML Examples &amp; Live Preview \| OpenDesign Explore<\/title>/);
    assert.match(tagHtml, /rel="canonical" href="https:\/\/open-design\.ai\/html-explore\/tag\/webgl"/);

    const hubHtml = injectHtmlCommunitySeo(shell, '/ja/html-explore', 'https://open-design.ai', null, {
      hubCopyOverride: partial.hubByLocale.ja ?? null,
    });
    assert.match(hubHtml, /<title>カスタム日本語タイトル \| OpenDesign Explore<\/title>/);
    assert.match(hubHtml, /<h1>カスタム見出し<\/h1>/);

    // Templated defaultDetailFaqs containing {title} must never throw on hub, category, tag, or 404 routes
    const templatedHub = {
      ...(partial.hubByLocale.en ?? {
        seoTitle: 'Explore HTML',
        seoDescription: 'Explore HTML works',
        heading: 'Explore HTML',
        brandSuffix: 'OpenDesign Explore',
      }),
      seoTemplates: {
        defaultDetailFaqs: [
          { question: 'How does {title} work?', answer: 'Open {title} directly in your browser.' },
        ],
      },
    };
    assert.doesNotThrow(() => injectHtmlCommunitySeo(shell, '/html-explore', 'https://open-design.ai', null, { hubCopyOverride: templatedHub }));
    assert.doesNotThrow(() => injectHtmlCommunitySeo(shell, '/ja/html-explore', 'https://open-design.ai', null, { hubCopyOverride: templatedHub }));
    assert.doesNotThrow(() => injectHtmlCommunitySeo(shell, '/html-explore/category/games', 'https://open-design.ai', null, { hubCopyOverride: templatedHub }));
    assert.doesNotThrow(() => injectHtmlCommunitySeo(shell, '/html-explore/tag/webgl', 'https://open-design.ai', null, { hubCopyOverride: templatedHub, listItems: [item] }));
    assert.doesNotThrow(() => injectHtmlCommunitySeo(shell, '/html-explore/missing-slug', 'https://open-design.ai', null, { notFound: true, hubCopyOverride: templatedHub }));
    const templatedDetail = injectHtmlCommunitySeo(shell, '/html-explore/breakout-siege-3d', 'https://open-design.ai', item, { hubCopyOverride: templatedHub });
    assert.match(templatedDetail, /How does Breakout Siege 3D work\?/);
    assert.match(templatedDetail, /Open Breakout Siege 3D directly in your browser\./);
  });

  it('keeps tag indexing thresholds and available community links alongside approved detail copy', () => {
    const shell = '<html><head><!-- studio:metadata --><!-- /studio:metadata --></head><body><div id="root"></div>\n    <script></script></body></html>';
    const origin = 'https://open-design.ai';
    const item = parsePrismHtmlCommunityPublication(build11LocalePrismPublication(), 'dev').items[0]!;
    const items = [0, 1, 2].map(i => ({ ...item, id: 'item-' + i, slug: 'item-' + i }));
    const tag = (count: number, allowIndexing = true) => injectHtmlCommunitySeo(
      shell, '/html-explore/tag/webgl', origin, null, { listItems: items.slice(0, count), allowIndexing },
    );
    for (const count of [0, 1, 2]) assert.match(tag(count), /name="robots" content="noindex, follow"/);
    assert.match(tag(3), /name="robots" content="index, follow"/);
    assert.match(tag(2, false), /name="robots" content="noindex, nofollow"/);

    const detail = injectHtmlCommunitySeo(shell, '/html-explore/' + item.slug, origin, {
      ...item, description: '', i18n: {}, seoDisplay: { overview: 'Orbit & light' },
    }, { relatedItems: [items[0]!] });
    assert.match(detail, /name="description" content="[^"]*\bHTML\b/);
    assert.match(detail, /<p>Orbit &amp; light<\/p>/);
    assert.match(detail, /aria-label="FAQ"/);
    assert.match(detail, /href="\/html-explore\/item-0"/);
    const zh = injectHtmlCommunitySeo(shell, '/zh/html-explore/' + item.slug, origin, item);
    const hub = injectHtmlCommunitySeo(shell, '/zh/html-explore', origin);
    const category = injectHtmlCommunitySeo(shell, '/html-explore/category/games', origin);
    assert.match(hub, /href="\/zh\/html-explore\/category\/games"/);
    assert.match(zh, /href="\/zh\/html-explore"/);
    for (const html of [tag(2), detail, hub, zh, category]) {
      assert.doesNotMatch(html, /aria-label="HTML Tools"/);
      for (const slug of ['html-viewer', 'html-hosting', 'html-to-pdf', 'html-to-image']) {
        assert.ok(!html.includes(`/tools/${slug}`));
      }
    }
  });

  for (const failure of ['503', 'timeout', 'invalid publication']) {
    it('keeps community pages available through catalog recovery after ' + failure, async t => {
      t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
      let calls = 0;
      let healthy = false;
      const catalog = new PrismHtmlCommunityCatalog({
        env: 'dev',
        fetchImpl: async () => {
          calls++;
          if (healthy) return Response.json(build11LocalePrismPublication());
          if (failure === 'timeout') throw new DOMException('Timed out', 'TimeoutError');
          return failure === '503' ? new Response(null, { status: 503 }) : Response.json({ content: {} });
        },
      });
      const h = await createHarness({ catalog });
      t.after(h.cleanup);
      const [sample] = parsePrismHtmlCommunityPublication(build11LocalePrismPublication(), 'dev').items;
      const saved = await h.store.upsertSubmission({
        ...sample!, id: 'stored', slug: 'stored', title: 'Stored creation', tags: ['webgl'],
        i18n: undefined, sourceKind: 'user-published', visibility: 'public', moderationStatus: 'approved',
      });
      await h.store.upsertSubmission({ ...saved, id: 'private', slug: 'private', visibility: 'private' });
      const maps = new Hono<AuthEnv>();
      mountHtmlCommunityApiRoutes(maps, {
        service: h.service, config: { ...mergedSiteDefaults, APP_PUBLIC_ORIGIN: h.appOrigin, TRUST_PROXY_HOPS: 0 },
        shareOrigin: h.shareOrigin, appOrigin: h.appOrigin, previewHostIsolationEnabled: false,
        authenticate: async (_, next) => next(), db: {} as never, authDeps: {} as never,
        authStore: {} as never, gateway: {} as never, limiter: {} as never,
      });
      const page = async (path: string) => {
        const seo = await applyHtmlCommunitySeoToDocument({
          service: h.service, appPublicOrigin: h.appOrigin, pathname: '/html-explore/' + path,
          html: '<html><head><!-- studio:metadata --><!-- /studio:metadata --></head><body><div id="root"></div><script></script></body></html>',
        });
        return seo instanceof Response ? seo : new Response(seo.html, { status: seo.notFound ? 404 : 200 });
      };
      const api = (path: string) => h.app.request(apiUrl('html-community/' + path));
      const retryable = (response: Response) => {
        assert.equal(response.status, 503);
        assert.ok(Number(response.headers.get('retry-after')) > 0);
        assert.match(response.headers.get('cache-control') ?? '', /no-store/);
      };
      const remote = 'breakout-siege-3d';
      const builtin = 'webgl-fluid-simulation';
      const feeds = await Promise.all(Array.from({ length: 4 }, () => api('feed')));
      for (const feed of feeds) {
        assert.equal(feed.status, 200);
        const slugs = (await feed.json()).items.map((item: { slug: string }) => item.slug);
        assert.ok(slugs.includes(saved.slug) && slugs.includes(builtin) && !slugs.includes('private'));
      }
      for (const slug of [saved.slug, builtin]) {
        assert.equal((await api('items/' + slug)).status, 200);
        assert.equal((await page(slug)).status, 200);
      }
      assert.equal((await api('items/private')).status, 404);
      assert.equal((await page('private')).status, 404);
      retryable(await api('items/' + remote));
      retryable(await page(remote));
      const tag = await (await page('tag/webgl')).text();
      assert.ok(tag.includes('/html-explore/stored') && tag.includes('/html-explore/' + builtin));
      for (const path of ['/sitemap-html-explore.xml', '/html-explore/sitemap.xml']) {
        const map = await maps.request(path);
        retryable(map);
        assert.doesNotMatch(await map.text(), /<urlset/);
      }
      assert.equal(calls, 1);
      assert.equal(catalog.getCachedHubCopy('en'), null);
      healthy = true;
      t.mock.timers.tick(6000);
      assert.equal((await api('items/' + remote)).status, 200);
      assert.equal((await page(remote)).status, 200);
      assert.equal((await api('items/missing')).status, 404);
      assert.equal((await page('missing')).status, 404);
      const map = await maps.request('/sitemap-html-explore.xml');
      assert.equal(map.status, 200);
      const xml = await map.text();
      assert.ok(xml.includes(remote) && xml.includes('/html-explore/stored') && !xml.includes(builtin));
      assert.ok((await (await page('tag/arcade')).text()).includes('/html-explore/' + remote));
      assert.equal(calls, 2);

      healthy = false;
      t.mock.timers.tick(301_000);
      assert.equal((await api('items/' + remote)).status, 200);
      assert.equal((await page('missing')).status, 404);
      assert.equal((await maps.request('/html-explore/sitemap.xml')).status, 200);
      assert.equal(calls, 3);
    });
  }

  it('rejects links that a browser would resolve to another site', () => {
    const unsafe = [
      '//evil.example', '/\\evil.example', '/\\/evil.example', '\\\\evil.example', '/\t/evil.example',
      '/\n/evil.example', '/safe/..//evil.example', 'https:\\\\evil.example', 'https:evil.example',
      'http://evil.example', 'javascript:alert(1)', 'data:text/html,x',
    ];
    for (const url of unsafe) {
      assert.equal(isSafeHtmlCommunityUrl(url, { allowRelative: true }), false, JSON.stringify(url));
    }
    for (const url of ['/', '/share/html/demo/index.html?next=//a#top', 'https://open-design.ai/demo']) {
      assert.equal(isSafeHtmlCommunityUrl(url, { allowRelative: true }), true, url);
    }
    assert.equal(isSafeHtmlCommunityUrl('/share/html/demo', { allowRelative: false }), false);
  });

  it('throws on cold-start Prism upstream outage and serves stale cache on warm 5xx', async () => {
    let calls = 0;
    const coldFail = new PrismHtmlCommunityCatalog({
      env: 'dev',
      fetchImpl: async () => {
        calls++;
        return new Response('unavailable', { status: 503 });
      },
    });
    await assert.rejects(() => coldFail.loadCuratedItems(), /HTTP 503/);
    assert.equal(calls, 1);

    let warmCalls = 0;
    const warmCatalog = new PrismHtmlCommunityCatalog({
      env: 'dev',
      ttlMs: 1,
      fetchImpl: async () => {
        warmCalls++;
        if (warmCalls === 1) {
          return new Response(JSON.stringify(build11LocalePrismPublication({ environment: 'dev' })), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response('upstream 503', { status: 503 });
      },
    });
    const first = await warmCatalog.loadCuratedItems();
    assert.equal(first.length, 1);
    await new Promise((r) => setTimeout(r, 10));
    const second = await warmCatalog.loadCuratedItems();
    assert.equal(second.length, 1);
    assert.equal(warmCalls, 2);
  });
});
