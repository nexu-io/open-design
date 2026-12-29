import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { rankHtmlCommunityFeed } from '../../shared/html-community-ranking.ts';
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
} from '../../src/services/html-community/seo.ts';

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
    assert.match(detailHtml, /<title>ブレイクアウト包囲 3D — HTML5 Game Live Demo \| OpenDesign Explore<\/title>/);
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
  });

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
