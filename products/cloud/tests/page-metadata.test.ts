import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pageMetadata, renderPageMetadata, resolveStudioRouteKey, socialImage } from '../packages/design-system/metadata.js';
import { designTokens } from '../scripts/design-tokens.ts';

test('generated entry heads contain one complete metadata set before JavaScript runs', async () => {
  await designTokens(true);
  for (const [file, surface] of [['studio/index.html', 'studio'], ['packages/design-system/index.html', 'design-system']]) {
    const html = await readFile(new URL('../' + file, import.meta.url), 'utf8');
    assert.ok(html.includes(renderPageMetadata(surface === 'design-system' ? 'zh-CN' : 'en', surface)));
    const head = html.split('</head>')[0];
    for (const key of ['description', 'og:title', 'og:description', 'og:image', 'og:locale', 'twitter:card', 'twitter:title', 'twitter:image']) {
      assert.equal([...head.matchAll(new RegExp(`(?:name|property)="${key}"`, 'g'))].length, 1, `${file}: ${key}`);
    }
    assert.equal([...head.matchAll(/<title>/g)].length, 1);
    assert.match(head, /name="robots" content="noindex, nofollow"/);
    assert.doesNotMatch(head, /rel="canonical"|property="og:url"/);
  }
});

test('sharing copy stays public, localized and HTML-safe', () => {
  for (const locale of ['en', 'zh-CN', 'ja', 'ko', 'de', 'fr', 'ru', 'es', 'pt-BR', 'it', 'tr']) {
    const meta = pageMetadata(locale);
    assert.equal(meta.title, 'OpenDesign — Open-Source AI Creative Suite');
    assert.equal(meta.property['og:site_name'], 'OpenDesign');
    assert.equal(meta.name['application-name'], 'OpenDesign');
    assert.equal(meta.property['og:title'], meta.name['twitter:title']);
    assert.equal(meta.property['og:title'], 'OpenDesign — Open-Source AI Creative Suite');
    assert.equal(meta.property['og:description'], meta.name.description);
    assert.match(meta.property['og:locale'], /^[a-z]{2}_[A-Z]{2}$/);
    assert.doesNotMatch(JSON.stringify(meta), /localhost|127\.0\.0\.1|session=|project=/);
  }
  assert.match(renderPageMetadata('en'), /Open-Source AI Creative Suite/);
  assert.equal(pageMetadata('unsupported').title, pageMetadata('en').title);
  assert.match(socialImage.url, /^https:\/\/r\.open-design\.ai\/files\/[0-9a-f]{64}$/);
  assert.equal(pageMetadata().property['og:image:secure_url'], socialImage.url);
});

test('social previews use the shared creative suite artwork and matching card fields', async () => {
  assert.equal(socialImage.width, 2000);
  assert.equal(socialImage.height, 1050);
  assert.equal(socialImage.type, 'image/jpeg');
  const meta = pageMetadata();
  assert.equal(meta.name['twitter:image'], meta.property['og:image']);
  assert.equal(meta.name['twitter:image:alt'], meta.property['og:image:alt']);
  assert.equal(meta.property['og:image:secure_url'], meta.property['og:image']);
  assert.equal(meta.property['og:image:type'], 'image/jpeg');
});

test('bookmark assets retain the product symbol and correctly sized PNG fallbacks', async () => {
  const directory = new URL('../packages/design-system/brand/', import.meta.url);
  const mark = await readFile(new URL('loading-mark.svg', directory), 'utf8');
  const icon = await readFile(new URL('favicon.svg', directory), 'utf8');
  assert.deepEqual([...icon.matchAll(/ d="([^"]+)"/g)].map(m => m[1]), [...mark.matchAll(/ d="([^"]+)"/g)].map(m => m[1]));
  assert.match(icon, /prefers-color-scheme:dark/);
  for (const [file, size] of [['favicon-32.png', 32], ['apple-touch-icon.png', 180]] as const) {
    const png = await readFile(new URL(file, directory));
    assert.equal(png.subarray(1, 4).toString(), 'PNG');
    assert.equal(png.readUInt32BE(16), size);
    assert.equal(png.readUInt32BE(20), size);
  }
});

test('Studio route metadata resolves MCP, account settings, and nested compat paths', () => {
  for (const path of ['/mcp', '/studio/mcp', '/studio/mcp/', '/studio/mcp-setup', '/studio/mcp-setup/claude', '/studio/settings/mcp']) {
    assert.equal(resolveStudioRouteKey(path), '/mcp-setup', path);
    const meta = pageMetadata('en', true, path);
    assert.equal(meta.title, 'MCP Setup — Connect Coding Agents | OpenDesign', path);
    assert.equal(meta.property['og:title'], 'MCP Setup — Connect Coding Agents | OpenDesign', path);
  }
  for (const path of ['/account', '/studio/account', '/studio/account/general', '/studio/account/subscription', '/studio/settings/general']) {
    assert.equal(resolveStudioRouteKey(path), '/settings/general', path);
    const meta = pageMetadata('en', true, path);
    assert.equal(meta.title, 'Workspace Settings | OpenDesign', path);
    assert.equal(meta.property['og:title'], 'Workspace Settings | OpenDesign', path);
  }
  assert.equal(resolveStudioRouteKey('/studio/assets/asset-1'), '/assets');
  assert.equal(resolveStudioRouteKey('/studio/studios/tv'), '/short-drama');
  assert.equal(resolveStudioRouteKey('/studio/tv/'), '/short-drama');
  assert.equal(resolveStudioRouteKey('/studio/tv/projects/p1/canvas/c1'), '/short-drama');
  assert.equal(resolveStudioRouteKey('/studio/open-tv/ep-1'), '/short-drama');
  for (const path of ['/ads', '/studio/ads', '/studio/ads/', '/studio/ads/campaign', '/studio/studios/ads', '/studio/studios/ads/launch']) {
    assert.equal(resolveStudioRouteKey(path), '/marketing', path);
    const meta = pageMetadata('en', true, path);
    assert.equal(meta.title, 'Marketing Studio — AI Ads, Banners & Promo Videos | OpenMotion', path);
  }
  for (const locale of ['en', 'zh-CN', 'ja', 'ko', 'de', 'fr', 'ru', 'es', 'pt-BR', 'it', 'tr']) {
    const meta = pageMetadata(locale, true, '/studio/audio/music');
    assert.doesNotMatch(`${meta.name.description} ${meta.name.keywords}`, /royalty[- ]free|免版税|ロイヤリティフリー|lizenzfrei|libres de droits|libre de derechos|livres de royalties|telifsiz/i, locale);
  }
  assert.equal(resolveStudioRouteKey('/studio/audio'), '/sound');
});
