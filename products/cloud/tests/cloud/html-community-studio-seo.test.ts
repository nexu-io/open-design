import assert from 'node:assert/strict';
import test from 'node:test';
import { MERGED_SITE_ORIGIN_HEADER } from '../../src/infra/merged-site.ts';
import { resolveHtmlExploreSeoOrigin } from '../../src/routes/html-community/mount.ts';
import {
  injectHtmlCommunitySeo,
  isProductionSeoOrigin,
  renderHtmlCommunitySitemapXml,
} from '../../src/services/html-community/seo.ts';

const BASE_CONFIG = {
  APP_PUBLIC_ORIGIN: 'https://apps.open-design.ai',
  APP_MERGED_SITE_ORIGIN: 'https://open-design.ai',
  APP_MERGED_SITE_GATEWAY_HOST: 'studio-gateway.internal',
  APP_MERGED_SITE_PASSTHROUGH: true,
  APP_MERGED_SITE_PAGE_PREFIX: '/studio',
  APP_MERGED_SITE_API_PREFIX: '/studio',
  APP_MERGED_SITE_AUTH_PREFIX: '/studio',
  APP_MERGED_SITE_ASSET_PREFIX: '/studio',
  APP_MERGED_SITE_SESSION_PATH: '/studio',
  TRUST_PROXY_HOPS: 1,
};

test('resolveHtmlExploreSeoOrigin uses merged-site /studio base when proxied from open-design.ai', () => {
  const proxiedReq = new Request('https://studio-gateway.internal/html-explore', {
    headers: {
      host: 'studio-gateway.internal',
      'x-forwarded-host': 'studio-gateway.internal',
      [MERGED_SITE_ORIGIN_HEADER]: 'https://open-design.ai',
    },
  });
  const seoOrigin = resolveHtmlExploreSeoOrigin(BASE_CONFIG, proxiedReq);
  assert.equal(seoOrigin, 'https://open-design.ai/studio');
  assert.equal(isProductionSeoOrigin(seoOrigin), true);

  const directReq = new Request('https://apps.open-design.ai/html-explore', {
    headers: { host: 'apps.open-design.ai' },
  });
  const directOrigin = resolveHtmlExploreSeoOrigin(BASE_CONFIG, directReq);
  assert.equal(directOrigin, 'https://apps.open-design.ai');
  assert.equal(isProductionSeoOrigin(directOrigin), false);
});

test('injectHtmlCommunitySeo and sitemap emit index,follow and /studio canonical URLs under open-design.ai/studio', () => {
  const rawHtml = '<!doctype html><html lang="en"><head><!-- studio:metadata --><title>OpenDesign</title><!-- /studio:metadata --></head><body><div id="root"></div><script></script></body></html>';
  const html = injectHtmlCommunitySeo(rawHtml, '/zh/html-explore', 'https://open-design.ai/studio', null);
  assert.match(html, /<meta name="robots" content="index, follow" \/>/);
  assert.match(html, /<link rel="canonical" href="https:\/\/open-design\.ai\/studio\/zh\/html-explore" \/>/);
  assert.match(html, /<link rel="alternate" hreflang="en" href="https:\/\/open-design\.ai\/studio\/html-explore" \/>/);
  assert.match(html, /<nav aria-label="Categories"><a href="\/studio\/zh\/html-explore\/category\//);

  const xml = renderHtmlCommunitySitemapXml('https://open-design.ai/studio', []);
  assert.match(xml, /<loc>https:\/\/open-design\.ai\/studio\/html-explore<\/loc>/);
  assert.match(xml, /<loc>https:\/\/open-design\.ai\/studio\/zh\/html-explore<\/loc>/);
});
