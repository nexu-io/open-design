import assert from 'node:assert/strict';
import { readFile, rm } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';
import { Hono } from 'hono';
import { RESPONSE_ALREADY_SENT } from '@hono/node-server/utils/response';
import { resolveApiCorsAllowedOrigins } from '../../src/entrypoints/api-origins.ts';
import { installMergedSite } from '../../src/entrypoints/merged-site-middleware.ts';
import { parseConfig } from '../../src/infra/config.ts';
import {
  MERGED_SITE_ORIGIN_HEADER,
  publicLocation,
  publicSetCookie,
  renderMergedSiteDocument,
  resolveMergedSiteBase,
  rewriteMergedSiteDocument,
  validateMergedSiteConfig,
  type MergedSiteConfig,
} from '../../src/infra/merged-site.ts';
import {
  MERGED_ORIGIN,
  MERGED_SITE_BASE_ENV,
  PUBLIC_ORIGIN,
  SNAPSHOT_PATH,
  SNAPSHOT_REQUESTS,
  captureResponse,
  createMergedSiteTestApp,
  createMergedSiteTestRuntime,
  withoutServerProductLibraryMeta,
} from './merged-site-harness.ts';

// Built from segments so the fixtures do not read as API call sites.
const MOTION_API = ['', 'motion-api'].join('/');
const ENABLED = { APP_MERGED_SITE_ORIGIN: MERGED_ORIGIN, APP_COMMIT: 'abcdef0123' };
const EXPECTED_META = '<meta name="od-public-base" content="/studio" data-origin="https://site.example.test"' +
  ' data-api="/studio/_api/site" data-auth="/studio/_api/game" data-assets="/studio-assets/game/abcdef0">';
const fromMergedHost = (headers: Record<string, string> = {}) =>
  new Request('http://internal.test/', { headers: { [MERGED_SITE_ORIGIN_HEADER]: MERGED_ORIGIN, ...headers } });

function mergedConfig(overrides: Partial<MergedSiteConfig> = {}): MergedSiteConfig {
  return {
    APP_PUBLIC_ORIGIN: PUBLIC_ORIGIN,
    APP_COMMIT: 'abcdef0',
    TRUST_PROXY_HOPS: 1,
    APP_MERGED_SITE_ORIGIN: MERGED_ORIGIN,
    APP_MERGED_SITE_PAGE_PREFIX: '/studio',
    APP_MERGED_SITE_API_PREFIX: '/studio/_api/site',
    APP_MERGED_SITE_AUTH_PREFIX: '/studio/_api/game',
    APP_MERGED_SITE_ASSET_PREFIX: '/studio-assets/game',
    APP_MERGED_SITE_SESSION_PATH: '/studio',
    ...overrides,
  };
}

describe('merged-site configuration', () => {
  it('defaults every switch off with the documented prefixes', () => {
    const config = parseConfig({ ...MERGED_SITE_BASE_ENV });
    assert.equal(config.APP_MERGED_SITE_ORIGIN, undefined);
    assert.equal(config.APP_MERGED_SITE_PAGE_PREFIX, '/studio');
    assert.equal(config.APP_MERGED_SITE_API_PREFIX, '/studio/_api/site');
    assert.equal(config.APP_MERGED_SITE_AUTH_PREFIX, '/studio/_api/game');
    assert.equal(config.APP_MERGED_SITE_ASSET_PREFIX, '/studio-assets/game');
    assert.equal(config.APP_MERGED_SITE_SESSION_PATH, '/studio');
    assert.equal(config.APP_MERGED_SITE_AMR_SIGNOUT, false);
    assert.equal(resolveMergedSiteBase(config, fromMergedHost()), null);
    assert.equal(parseConfig({ ...MERGED_SITE_BASE_ENV, APP_MERGED_SITE_ORIGIN: ' ' }).APP_MERGED_SITE_ORIGIN, undefined);
  });

  it('rejects unsafe values at startup', () => {
    for (const [env, message] of [
      [{ APP_MERGED_SITE_ORIGIN: 'not a url' }, /APP_MERGED_SITE_ORIGIN/],
      [{ APP_MERGED_SITE_ORIGIN: `${MERGED_ORIGIN}/studio` }, /must be an origin/],
      [{ APP_MERGED_SITE_ORIGIN: 'https://user:pass@site.example.test' }, /must be an origin/],
      [{ APP_MERGED_SITE_ORIGIN: 'ftp://site.example.test' }, /must use https/],
      [{ APP_MERGED_SITE_ORIGIN: PUBLIC_ORIGIN }, /must differ from APP_PUBLIC_ORIGIN/],
      [{ APP_MERGED_SITE_ORIGIN: MERGED_ORIGIN, TRUST_PROXY_HOPS: '0' }, /TRUST_PROXY_HOPS > 0/],
      [{ APP_MERGED_SITE_PAGE_PREFIX: 'studio' }, /APP_MERGED_SITE_PAGE_PREFIX/],
      [{ APP_MERGED_SITE_API_PREFIX: '/studio/../api' }, /APP_MERGED_SITE_API_PREFIX/],
      [{ APP_MERGED_SITE_AUTH_PREFIX: '/studio/' }, /APP_MERGED_SITE_AUTH_PREFIX/],
      [{ APP_MERGED_SITE_ASSET_PREFIX: '//cdn.example.test' }, /APP_MERGED_SITE_ASSET_PREFIX/],
      [{ APP_MERGED_SITE_SESSION_PATH: '/studio"' }, /APP_MERGED_SITE_SESSION_PATH/],
      [{ APP_MERGED_SITE_AMR_SIGNOUT: 'maybe' }, /APP_MERGED_SITE_AMR_SIGNOUT/],
    ] as const) assert.throws(() => parseConfig({ ...MERGED_SITE_BASE_ENV, ...env }), message, JSON.stringify(env));
    assert.equal(parseConfig({ ...MERGED_SITE_BASE_ENV, APP_MERGED_SITE_ORIGIN: `${MERGED_ORIGIN}/` }).APP_MERGED_SITE_ORIGIN, `${MERGED_ORIGIN}/`);
  });

  it('requires https in production and accepts a local http proxy elsewhere', () => {
    const local = mergedConfig({ APP_MERGED_SITE_ORIGIN: 'http://127.0.0.1:8787' });
    assert.doesNotThrow(() => validateMergedSiteConfig(local, false));
    assert.throws(() => validateMergedSiteConfig(local, true), /must use https/);
    assert.doesNotThrow(() => validateMergedSiteConfig(mergedConfig(), true));
  });
});

describe('merged-host requests', () => {
  it('trust only the exact configured origin from the gateway header', () => {
    const config = mergedConfig();
    assert.deepEqual(resolveMergedSiteBase(config, fromMergedHost()), {
      origin: MERGED_ORIGIN,
      pagePrefix: '/studio',
      apiPrefix: '/studio/_api/site',
      authPrefix: '/studio/_api/game',
      assetPrefix: '/studio-assets/game/abcdef0',
    });
    assert.ok(resolveMergedSiteBase(config, fromMergedHost({ [MERGED_SITE_ORIGIN_HEADER]: ` ${MERGED_ORIGIN} ` })));
    for (const value of [`${MERGED_ORIGIN}/`, `${MERGED_ORIGIN}/studio`, 'https://SITE.example.test', `${MERGED_ORIGIN}, ${MERGED_ORIGIN}`, 'https://other.example.test', '']) {
      assert.equal(resolveMergedSiteBase(config, fromMergedHost({ [MERGED_SITE_ORIGIN_HEADER]: value })), null, value);
    }
    assert.equal(resolveMergedSiteBase(config, new Request('http://internal.test/', { headers: { 'x-forwarded-host': 'site.example.test' } })), null);
    assert.equal(resolveMergedSiteBase(mergedConfig({ TRUST_PROXY_HOPS: 0 }), fromMergedHost()), null);
    assert.equal(resolveMergedSiteBase(mergedConfig({ APP_MERGED_SITE_ORIGIN: undefined }), fromMergedHost()), null);
  });

  it('uses the configured prefixes', () => {
    const base = resolveMergedSiteBase(mergedConfig({
      APP_MERGED_SITE_PAGE_PREFIX: '/apps/studio',
      APP_MERGED_SITE_API_PREFIX: '/apps/_site',
      APP_MERGED_SITE_AUTH_PREFIX: '/apps/_auth',
      APP_MERGED_SITE_ASSET_PREFIX: '/static/studio',
      APP_COMMIT: undefined,
    }), fromMergedHost());
    assert.equal(base?.pagePrefix, '/apps/studio');
    assert.equal(base?.apiPrefix, '/apps/_site');
    assert.equal(base?.authPrefix, '/apps/_auth');
    assert.match(base?.assetPrefix ?? '', /^\/static\/studio\/[0-9a-z]+$/);
  });

  it('inserts the element literally even when a configured value contains replacement patterns', () => {
    const origin = "https://site$&$'.example.test";
    const config = mergedConfig({ APP_MERGED_SITE_ORIGIN: origin });
    const html = renderMergedSiteDocument('<head></head>', config, fromMergedHost({ [MERGED_SITE_ORIGIN_HEADER]: new URL(origin).origin }));
    assert.equal(html.match(/<\/head>/g)?.length, 1);
    assert.ok(html.includes(`data-origin="https://site$&amp;$'.example.test"`), html);
  });

  it('rewrites only merged-host documents', () => {
    const html = '<html><head><link rel="icon" href="/design-system/brand/a.png"><style>.x{background:url(\'/design-system/brand/b.svg\')}</style>' +
      `<link rel="preload" href="${MOTION_API}/x"><link rel="manifest" href="/manifest.json"><a href="/agent">a</a>` +
      '<script src="https://cdn.example.test/x.js"></script><script src="//cdn.example.test/y.js"></script></head><body></body></html>';
    assert.equal(renderMergedSiteDocument(html, mergedConfig(), new Request('http://internal.test/')), html);
    assert.equal(renderMergedSiteDocument(html, mergedConfig(), fromMergedHost()),
      '<html><head><link rel="icon" href="/studio-assets/game/abcdef0/design-system/brand/a.png">' +
      '<style>.x{background:url(\'/studio-assets/game/abcdef0/design-system/brand/b.svg\')}</style>' +
      `<link rel="preload" href="/studio/_api/site${MOTION_API}/x"><link rel="manifest" href="/manifest.json"><a href="/agent">a</a>` +
      `<script src="https://cdn.example.test/x.js"></script><script src="//cdn.example.test/y.js"></script>${EXPECTED_META}</head><body></body></html>`);
  });
});

describe('merged-host Studio documents', () => {
  let runtimeRoot = '';
  before(async () => { runtimeRoot = await createMergedSiteTestRuntime(); });
  after(() => rm(runtimeRoot, { recursive: true, force: true }));

  it('serves matching Studio language and title before hydration', async () => {
    const app = createMergedSiteTestApp(runtimeRoot, ENABLED);
    const expectedTitles: Record<string, Record<string, string>> = {
      '/': {
        en: 'OpenDesign — AI Creative Suite',
        'zh-CN': 'OpenDesign — AI 创意套件',
        ja: 'OpenDesign — AI 創作スイート',
      },
      '/game/': {
        en: 'Game Studio — Build &amp; Remix Playable AI Games | OpenGame',
        'zh-CN': '游戏工作室 — AI 创建与改编可玩小游戏 | OpenGame',
        ja: 'ゲームスタジオ — 遊べる AI ゲームを制作・リミックス | OpenGame',
      },
      '/motion/': {
        en: 'Motion Studio — AI Video &amp; Motion Graphics | OpenMotion',
        'zh-CN': '动效视频工作室 — AI 动效与可编辑视频 | OpenMotion',
        ja: 'モーションスタジオ — AI 動画・モーショングラフィックス | OpenMotion',
      },
    };
    for (const path of ['/', '/game/', '/motion/']) {
      for (const [header, locale] of [
        ['en-US', 'en'],
        ['zh-Hans', 'zh-CN'],
        ['en;q=0.3, ja-JP;q=0.9', 'ja'],
        ['xx, ja;q=0', 'en'],
      ]) {
        const response = await captureResponse(app, { name: path, path }, {
          [MERGED_SITE_ORIGIN_HEADER]: MERGED_ORIGIN, 'accept-language': header,
        });
        assert.equal(response.status, 200);
        assert.match(response.headers.vary, /Accept-Language/i);
        assert.ok(response.body.includes(`<html lang="${locale}"`), path);
        assert.ok(response.body.includes(`<title>${expectedTitles[path][locale]}</title>`), path);
      }
    }
    const localized = await app.request('/ja/models/nano-banana-3', { headers: { 'accept-language': 'en' } });
    assert.match(await localized.text(), /<title>OpenDesign — AI 創作スイート<\/title>/);
  });

  it('injects AMR sign-out runtime config only for enabled trusted passthrough pages', async () => {
    const gateway = 'gateway.example.test';
    const requestHeaders = { 'x-forwarded-host': gateway, [MERGED_SITE_ORIGIN_HEADER]: MERGED_ORIGIN };
    const enabled = createMergedSiteTestApp(runtimeRoot, {
      APP_MERGED_SITE_ORIGIN: MERGED_ORIGIN,
      APP_MERGED_SITE_GATEWAY_HOST: gateway,
      APP_MERGED_SITE_PASSTHROUGH: 'true',
      APP_MERGED_SITE_AMR_SIGNOUT: 'true',
      OPENDESIGN_API_URL: 'https://vela-api.example.test',
    });
    const disabled = createMergedSiteTestApp(runtimeRoot, {
      APP_MERGED_SITE_ORIGIN: MERGED_ORIGIN,
      APP_MERGED_SITE_GATEWAY_HOST: gateway,
      APP_MERGED_SITE_PASSTHROUGH: 'true',
      OPENDESIGN_API_URL: 'https://vela-api.example.test',
    });
    const enabledHtml = await (await enabled.request('/studio/motion', { headers: requestHeaders })).text();
    assert.match(enabledHtml, /data-amr-signout-origin="https:\/\/vela-api\.example\.test" data-amr-signout-enabled="1"/);
    const disabledHtml = await (await disabled.request('/studio/motion', { headers: requestHeaders })).text();
    assert.doesNotMatch(disabledHtml, /data-amr-signout-origin/);
    const oldHostHtml = await (await enabled.request('/motion')).text();
    assert.doesNotMatch(oldHostHtml, /data-amr-signout-origin/);
  });

  it('move static files, preloads, redirects, report endpoints and cookie paths under the public prefixes', async () => {
    const app = createMergedSiteTestApp(runtimeRoot, ENABLED);
    const expected = JSON.parse(await readFile(SNAPSHOT_PATH, 'utf8')) as Record<string, Awaited<ReturnType<typeof captureResponse>>>;
    const base = resolveMergedSiteBase(mergedConfig({ APP_COMMIT: 'abcdef0' }), fromMergedHost())!;
    const locations: Record<string, string | null> = {};
    let documents = 0;
    for (const request of SNAPSHOT_REQUESTS) {
      const old = expected[`${request.name} (plain)`];
      const actual = withoutServerProductLibraryMeta(await captureResponse(app, request, { [MERGED_SITE_ORIGIN_HEADER]: MERGED_ORIGIN }), old, request.name);
      assert.equal(actual.status, old.status, request.name);
      assert.deepEqual(actual.setCookie, old.setCookie.map(cookie => publicSetCookie(cookie, base, '/studio')), request.name);
      locations[request.name] = actual.location;
      if (old.headers.vary?.includes('X-Country-Code')) assert.equal(actual.headers.vary, `${old.headers.vary}, X-OD-Public-Origin`, request.name);
      const isDocument = (old.headers['content-type'] ?? '').startsWith('text/html') && request.method !== 'HEAD' && old.body.includes('</head>');
      if (!isDocument) {
        assert.equal(actual.body, old.body, request.name);
        continue;
      }
      documents += 1;
      assert.equal(actual.body, rewriteMergedSiteDocument(old.body, base), request.name);
      assert.equal(actual.body.split(EXPECTED_META).length, 2, request.name);
      assert.ok(!/(?:src|href)="\/(?:editor-assets|design-system|api)\//.test(actual.body), request.name);
      assert.ok(actual.body.includes('src="/studio-assets/game/abcdef0/editor-assets/index-fixture.js"'), request.name);
      assert.ok(actual.body.includes('href="/studio-assets/game/abcdef0/design-system/brand/favicon.svg?v=2"'), request.name);
      assert.equal(actual.headers['reporting-endpoints'], `studio-csp="${MERGED_ORIGIN}/studio/_api/site/api/security/csp-report"`);
      assert.match(actual.headers['content-security-policy-report-only'] ?? '', /report-uri \/studio\/_api\/site\/api\/security\/csp-report;/);
      assert.equal(actual.headers['content-security-policy'], old.headers['content-security-policy']);
    }
    assert.ok(documents >= 5, `checked ${documents} documents`);
    const projectId = '10000000-0000-4000-8000-000000000001';
    const editor = await captureResponse(app, SNAPSHOT_REQUESTS.find(request => request.name.startsWith('editor'))!, { [MERGED_SITE_ORIGIN_HEADER]: MERGED_ORIGIN });
    assert.ok(editor.body.includes(`href="/studio/_api/site/api/projects/${projectId}?view=editor"`));
    assert.deepEqual(locations, {
      ...Object.fromEntries(SNAPSHOT_REQUESTS.map(request => [request.name, expected[`${request.name} (plain)`].location])),
      'legacy agent redirect': '/studio/agent?mode=game',
      login: `https://idp.example.test/oauth/authorize?state=fixed-state&return=%2Fagent&redirect_uri=${encodeURIComponent(`${MERGED_ORIGIN}/studio/_api/game/auth/callback`)}`,
    });
  });
});

describe('merged-site response translation', () => {
  const config = mergedConfig();
  const base = resolveMergedSiteBase(config, fromMergedHost())!;

  it('maps redirect targets by route kind and leaves foreign ones', () => {
    for (const [location, expected] of [
      ['/agent?mode=game#x', '/studio/agent?mode=game#x'],
      ['/', '/studio/'],
      ['/auth/login?returnTo=%2Fagent', '/studio/_api/game/auth/login?returnTo=%2Fagent'],
      [`${MOTION_API}/games/x/play/index.html`, `/studio/_api/site${MOTION_API}/games/x/play/index.html`],
      ['/editor-assets/a.js', '/studio-assets/game/abcdef0/editor-assets/a.js'],
      [`${PUBLIC_ORIGIN}/editor/p1?session=s#project/p1`, `${MERGED_ORIGIN}/studio/editor/p1?session=s#project/p1`],
      [`${PUBLIC_ORIGIN}/auth/me`, `${MERGED_ORIGIN}/studio/_api/game/auth/me`],
      ['https://idp.example.test/authorize?x=1', 'https://idp.example.test/authorize?x=1'],
      ['https://preview.example.test/p', 'https://preview.example.test/p'],
      ['//evil.example.test/x', '//evil.example.test/x'],
      ['relative/path', 'relative/path'],
      ['/studio/agent', '/studio/agent'],
      ['/studios/tv', '/studio/tv/'],
      ['/studios/tv/projects/p1/canvas/c1?mode=edit', '/studio/tv/projects/p1/canvas/c1?mode=edit'],
      ['/studios/design?scene=deck', '/studio/design/?scene=deck'],
      ['/studios/motion?template=promo', '/studio/motion/?template=promo'],
      ['/studios/game?game=g1', '/studio/game/?game=g1'],
      ['/studio/studios/tv?a=1', '/studio/tv/?a=1'],
      ['/design/projects/proj-1', '/studio/design/projects/proj-1'],
      ['/mcp-setup?client=cursor', '/studio/mcp/?client=cursor'],
      ['/mcp', '/studio/_api/site/mcp'],
      [`${PUBLIC_ORIGIN}/studios/tv`, `${MERGED_ORIGIN}/studio/tv/`],
    ] as const) assert.equal(publicLocation(location, base, PUBLIC_ORIGIN), expected, location);
  });

  function translatingApp(response: () => Response, env: Partial<MergedSiteConfig> = {}) {
    const app = new Hono();
    installMergedSite(app, mergedConfig(env));
    app.get('*', () => response());
    return app;
  }

  it('lets the merged host frame what the application origin may frame, for every request', async () => {
    const framed = () => new Response('ok', { headers: { 'Content-Security-Policy': `default-src 'none'; frame-ancestors 'self' ${PUBLIC_ORIGIN}; sandbox` } });
    for (const headers of [{}, { [MERGED_SITE_ORIGIN_HEADER]: MERGED_ORIGIN }] as Record<string, string>[]) {
      const response = await translatingApp(framed).request(`${MOTION_API}/x`, { headers });
      assert.equal(response.headers.get('Content-Security-Policy'), `default-src 'none'; frame-ancestors 'self' ${PUBLIC_ORIGIN} ${MERGED_ORIGIN}; sandbox`);
      assert.equal(await response.text(), 'ok');
    }
    const onlyPreview = () => new Response('', { headers: { 'Content-Security-Policy-Report-Only': `frame-ancestors ${PUBLIC_ORIGIN}` } });
    assert.equal((await translatingApp(onlyPreview).request('/x')).headers.get('Content-Security-Policy-Report-Only'), `frame-ancestors ${PUBLIC_ORIGIN} ${MERGED_ORIGIN}`);
    for (const policy of ["frame-ancestors 'none'", "frame-ancestors 'self'", `frame-ancestors ${PUBLIC_ORIGIN} ${MERGED_ORIGIN}`, "default-src 'self'"]) {
      const response = await translatingApp(() => new Response('', { headers: { 'Content-Security-Policy': policy } })).request('/x');
      assert.equal(response.headers.get('Content-Security-Policy'), policy);
    }
  });

  it('translates immutable responses and leaves other hosts untouched', async () => {
    const app = translatingApp(() => Response.redirect(`${PUBLIC_ORIGIN}/agent`, 302));
    const merged = await app.request('/x', { headers: { [MERGED_SITE_ORIGIN_HEADER]: MERGED_ORIGIN } });
    assert.equal(merged.status, 302);
    assert.equal(merged.headers.get('Location'), `${MERGED_ORIGIN}/studio/agent`);
    assert.equal((await app.request('/x')).headers.get('Location'), `${PUBLIC_ORIGIN}/agent`);
  });

  it('leaves responses already written to the socket alone', async () => {
    const before = [...RESPONSE_ALREADY_SENT.headers];
    const app = new Hono();
    installMergedSite(app, mergedConfig());
    app.get('*', () => RESPONSE_ALREADY_SENT);
    const response = await app.request('/x', { headers: { [MERGED_SITE_ORIGIN_HEADER]: MERGED_ORIGIN, origin: MERGED_ORIGIN } });
    assert.equal(response, RESPONSE_ALREADY_SENT);
    assert.deepEqual([...RESPONSE_ALREADY_SENT.headers], before);
  });

  it('is not installed while the merged origin is unset', async () => {
    const app = new Hono();
    installMergedSite(app, mergedConfig({ APP_MERGED_SITE_ORIGIN: undefined }));
    app.get('*', c => c.redirect('/agent'));
    const response = await app.request('/x', { headers: { [MERGED_SITE_ORIGIN_HEADER]: MERGED_ORIGIN } });
    assert.equal(response.headers.get('Location'), '/agent');
  });

  it('allows the merged origin for cross-origin API calls only when configured', () => {
    const origins = (env: Partial<MergedSiteConfig>) => resolveApiCorsAllowedOrigins({ PREVIEW_PUBLIC_ORIGIN: 'https://preview.example.test', ...mergedConfig(env) });
    assert.deepEqual(origins({}), [PUBLIC_ORIGIN, 'https://preview.example.test', MERGED_ORIGIN]);
    assert.deepEqual(origins({ APP_MERGED_SITE_ORIGIN: `${MERGED_ORIGIN}/` }), [PUBLIC_ORIGIN, 'https://preview.example.test', MERGED_ORIGIN]);
    assert.deepEqual(origins({ APP_MERGED_SITE_ORIGIN: undefined }), [PUBLIC_ORIGIN, 'https://preview.example.test']);
  });
});
