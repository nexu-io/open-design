import { MODEL_HUB_LOCALES, injectLocalizedModelHubSeo, localizedModelHubRedirect } from '../shared/localized-model-hub.ts';
import { internalStudioPath, isStudioHome, mergedStudioPath } from '../shared/merged-studio-path.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RESERVED_BACKEND_PREFIXES,
  SPA_ROUTE_PREFIXES,
  editorProjectIdFromPath,
  gameBookmarkRedirect,
  isEditorSpaPath,
  isLocalizedStudioRedirectPath,
  isNotFoundSpaPath,
  isPricingRedirectPath,
  isReservedBackendPath,
  isSpaRoutePath,
  isStandaloneSpaPath,
  openTemplateTarget,
  spaPathnameToSearch,
} from '../shared/spa-routes.ts';

test('SPA route prefixes never collide with reserved backend or cloud prefixes', () => {
  for (const spa of SPA_ROUTE_PREFIXES) {
    if (spa === '/') continue;
    assert.equal(isReservedBackendPath(spa), false, `SPA prefix "${spa}" collides with reserved backend prefix`);
    for (const reserved of RESERVED_BACKEND_PREFIXES) {
      assert.notEqual(spa, reserved, `Exact collision on "${spa}"`);
      assert.equal(spa.startsWith(reserved + '/'), false, `SPA prefix "${spa}" nests under "${reserved}"`);
      assert.equal(reserved.startsWith(spa + '/'), false, `Reserved prefix "${reserved}" nests under "${spa}"`);
    }
  }
  // Explicitly guard /mcp (cloud Streamable HTTP MCP) vs /mcp-setup (frontend page).
  assert.equal(isReservedBackendPath('/mcp'), true);
  assert.equal(isReservedBackendPath('/mcp/stream'), true);
  assert.equal(isSpaRoutePath('/mcp'), false);
  assert.equal(isSpaRoutePath('/mcp/stream'), false);
  assert.equal(isSpaRoutePath('/mcp-setup'), true);
  assert.equal(isSpaRoutePath('/mcp-setup/claude'), true);
});

test('whitelisted SPA routes match while backend, missing asset, and source paths are rejected', () => {
  const allowed = [
    '/',
    '/explore',
    '/explore/',
    '/explore/film',
    '/create/text-to-image',
    '/motion',
    '/cinema',
    '/cinema/text-to-video',
    '/design/prototype',
    '/design/projects/demo-1',
    '/sound/speech',
    '/audio',
    '/audio/sfx',
    '/studios/3d',
    '/studios/3d/text-to-video',
    '/studios/game',
    '/studios/motion',
    '/studios/design',
    '/studios/design/projects/demo-1',
    '/scenarios',
    '/scenarios/product-launch',
    '/apps',
    '/apps/drama-ad',
    '/game',
    '/skills',
    '/skills/kinetic-type',
    '/models/gemini-4.0',
    '/models/fal%3Afal-ai%2Fsuno%2Fv4',
    '/model-hub/gemini-4',
    '/models/hub/gemini-4',
    '/assets',
    '/assets/asset-1',
    '/brand-kit',
    '/brand-kit/mine',
    '/settings',
    '/settings/providers',
    '/account',
    '/account/subscription',
    '/mcp-setup',
    '/pricing',
    '/pricing/',
    '/ja/pricing',
    '/zh/pricing/',
    '/pt-BR/pricing',
    '/pt-br/pricing',
    '/ja/studios/game',
    '/zh/studios/tv',
    '/en/studios/agent',
    '/templates',
    '/editor/project',
    '/editor/project.v2',
    '/odi',
    '/channels',
    '/404',
  ];
  for (const route of allowed) {
    assert.equal(isSpaRoutePath(route), true, `expected SPA route: ${route}`);
  }

  const rejected = [
    '/api',
    '/api/unknown',
    '/motion-api/projects',
    '/design-api/sessions',
    '/mcp',
    '/mcp/tools',
    '/mcp-ui/card',
    '/connect/config',
    '/sessions/abc',
    '/editor-assets/missing.js',
    '/guide-assets/viewer.js',
    '/design-system',
    '/web/app.ts',
    '/.well-known/oauth-protected-resource',
    '/__hyperframes_config',
    '/workspace.ts',
    '/studio/src/main.tsx',
    '/explore/chunk.js',
    '/settings/style.css',
    '/unknown-page',
    '/apps/en',
    '/apps/zh-CN',
    '/apps/drama-ad/extra',
    '/apps/en/models/nano-banana-3',
  ];
  for (const route of rejected) {
    assert.equal(isSpaRoutePath(route), false, `must not match SPA fallback: ${route}`);
  }
});

test('standalone SPA paths skip native Studio pre-launch while editor paths extract project IDs', () => {
  assert.equal(isStandaloneSpaPath('/explore'), true);
  assert.equal(isStandaloneSpaPath('/cinema/text-to-video'), true);
  assert.equal(isStandaloneSpaPath('/design/prototype'), true);
  assert.equal(isStandaloneSpaPath('/settings/providers', '?project=project'), true);
  assert.equal(isStandaloneSpaPath('/mcp-setup', '?project=project'), true);
  assert.equal(isStandaloneSpaPath('/model-hub/gemini-4', '?session=conversation'), true);
  assert.equal(isStandaloneSpaPath('/models/veo-3', '?session=conversation'), true);
  assert.equal(isStandaloneSpaPath('/model-hub', '?session=conversation'), true);
  assert.equal(isStandaloneSpaPath('/models', '?session=conversation'), false);
  assert.equal(isStandaloneSpaPath('/audio/sfx', '?session=conversation'), true);
  assert.equal(isStandaloneSpaPath('/sound', '?session=conversation'), true);
  assert.equal(isStandaloneSpaPath('/studios/3d', '?session=conversation'), true);
  assert.equal(isStandaloneSpaPath('/studios/3d/text-to-video', '?session=conversation'), true);
  assert.equal(isStandaloneSpaPath('/studios/game', '?session=conversation&game=done'), true);
  assert.equal(isStandaloneSpaPath('/studios/motion', '?session=conversation'), true);
  assert.equal(isStandaloneSpaPath('/studios/motion', '?template=promo'), true);
  assert.equal(isStandaloneSpaPath('/studios/motion/unknown'), false);
  assert.equal(isStandaloneSpaPath('/studios/design', '?session=conversation'), true);
  assert.equal(isStandaloneSpaPath('/studios/design', '?scene=deck'), true);
  assert.equal(isStandaloneSpaPath('/studios/design/projects/demo-1'), true);
  assert.equal(isStandaloneSpaPath('/studios', '?session=conversation'), false);
  assert.equal(isStandaloneSpaPath('/studios/unknown', '?session=conversation'), false);
  assert.equal(isStandaloneSpaPath('/create/text-to-image', '?session=conversation'), true);
  assert.equal(isStandaloneSpaPath('/create/missing', '?session=conversation'), false);
  assert.equal(isStandaloneSpaPath('/create', '?session=conversation'), false);
  assert.equal(isStandaloneSpaPath('/', '?page=settings&section=providers'), true);

  assert.equal(isStandaloneSpaPath('/', '?project=project'), false);
  assert.equal(isStandaloneSpaPath('/editor/project'), false);
  assert.equal(isStandaloneSpaPath('/models'), false);
  assert.equal(isStandaloneSpaPath('/templates'), true);
  assert.equal(isStandaloneSpaPath('/odi'), true);
  assert.equal(isStandaloneSpaPath('/channels'), true);
  assert.equal(isStandaloneSpaPath('/404'), true);
  assert.equal(editorProjectIdFromPath('/editor/my%20proj'), 'my proj');
  assert.equal(editorProjectIdFromPath('/explore'), null);
});

test('unknown and incomplete routes are classified as 404 rather than editor routes', () => {
  for (const [pathname, search, hash] of [
    ['/editor', '', ''],
    ['/editor/proj-1', '', ''],
    ['/', '?page=editor', ''],
    ['/', '?project=proj-1', ''],
    ['/', '?session=sess-1', ''],
    ['/', '', '#project/proj-1'],
    ['/', '?templates=1&embed=1', ''],
    ['/', '?page=api&project=proj-1', '#project/proj-1'],
  ] as const) {
    assert.equal(isEditorSpaPath(pathname, search, hash), true, `expected editor route: ${pathname}${search}${hash}`);
    assert.equal(isNotFoundSpaPath(pathname, search, hash), false, `editor route must not be 404: ${pathname}${search}${hash}`);
  }

  for (const [pathname, search, hash] of [
    ['/404', '', ''],
    ['/404/extra', '', ''],
    ['/', '?page=404', ''],
    ['/brand-kits', '', ''],
    ['/brand-kits', '?project=proj-1', '#project/proj-1'],
    ['/unknown-page', '', ''],
    ['/projects/client-route', '', ''],
    ['/create', '', ''],
    ['/create/missing', '', ''],
    ['/models', '', ''],
    ['/studios', '', ''],
    ['/studios/unknown', '', ''],
    ['/studios/motion/unknown', '', ''],
    ['/templates/unknown', '', ''],
    ['/editor/proj-1/extra', '', ''],
    ['/', '?page=unknown', ''],
    ['/', '?page=create&scene=missing', ''],
    ['/', '?page=model', ''],
  ] as const) {
    assert.equal(isEditorSpaPath(pathname, search, hash), false, `must not classify as editor: ${pathname}${search}${hash}`);
    assert.equal(isNotFoundSpaPath(pathname, search, hash), true, `expected 404 route: ${pathname}${search}${hash}`);
  }

  assert.equal(isNotFoundSpaPath('/', '?page=model-hub'), false);
  for (const route of ['/model-hub', '/explore', '/brand-kit', '/design/deck', '/studios/design', '/studios/motion', '/studios/design/projects/d-1', '/scenarios', '/apps', '/apps/drama-ad', '/studios/game', '/settings/local', '/templates', '/odi', '/channels', '/']) {
    assert.equal(isNotFoundSpaPath(route), false, `valid route must not be 404: ${route}`);
  }
  assert.equal(isNotFoundSpaPath('/studios/motion', '?template=promo'), false);
  assert.equal(isNotFoundSpaPath('/studios/design', '?scene=deck'), false);
});

test('spaPathnameToSearch maps semantic SPA pathnames to workspace query parameters', () => {
  assert.equal(spaPathnameToSearch('/settings/providers'), '?page=settings&section=providers');
  assert.equal(spaPathnameToSearch('/cinema/text-to-video'), '?page=cinema&scene=text-to-video');
  assert.equal(spaPathnameToSearch('/design/projects/d-1'), '?page=design&scene=projects&designProject=d-1');
  assert.equal(spaPathnameToSearch('/mcp-setup/claude', '?setup=manual'), '?setup=manual&page=mcp&host=claude');
  assert.equal(spaPathnameToSearch('/model-hub/gemini-4'), '?page=model-hub&hub=gemini-4');
  assert.equal(spaPathnameToSearch('/models/hub/gemini-4'), '?page=model-hub&hub=gemini-4');
  assert.equal(spaPathnameToSearch('/models/veo-3'), '?page=model&model=veo-3');
  assert.equal(spaPathnameToSearch('/models/fal:fal-ai/suno/v4'), '?page=model&model=fal%3Afal-ai%2Fsuno%2Fv4');
  assert.equal(spaPathnameToSearch('/models/fal%3Afal-ai%2Fsuno%2Fv4'), '?page=model&model=fal%3Afal-ai%2Fsuno%2Fv4');
  assert.equal(spaPathnameToSearch('/sound'), '?page=sound&home=1');
  assert.equal(spaPathnameToSearch('/sound/speech'), '?page=sound&scene=speech');
  assert.equal(spaPathnameToSearch('/audio'), '?page=audio');
  assert.equal(spaPathnameToSearch('/audio/sfx'), '?page=audio&scene=sfx');
  assert.equal(spaPathnameToSearch('/studios/3d'), '?page=3d');
  assert.equal(spaPathnameToSearch('/studios/3d/text-to-video'), '?page=3d&scene=text-to-video');
  assert.equal(spaPathnameToSearch('/studios/game', '?game=done'), '?game=done&page=game');
  assert.equal(spaPathnameToSearch('/studios/game', '?id=done'), '?page=game&game=done');
  assert.equal(spaPathnameToSearch('/studios/motion'), '?page=agent&mode=motion');
  assert.equal(spaPathnameToSearch('/studios/motion', '?template=promo'), '?template=promo&page=agent&mode=motion');
  assert.equal(spaPathnameToSearch('/studios/design'), '?page=design');
  assert.equal(spaPathnameToSearch('/studios/design', '?scene=deck'), '?scene=deck&page=design');
  assert.equal(spaPathnameToSearch('/studios/design/projects/d-1'), '?page=design&scene=projects&designProject=d-1');
  assert.equal(spaPathnameToSearch('/studios/design/projects/d-1', '?scene=deck'), '?scene=deck&page=design&designProject=d-1');
  assert.deepEqual(openTemplateTarget('?type=motion&slug=product-promo&embed=1'), {
    slug: 'product-promo',
    href: '/studios/motion?template=product-promo&embed=1',
    detail: '/templates/product-promo',
  });
  assert.deepEqual(openTemplateTarget('?type=game&slug=lantern'), {
    slug: 'lantern',
    href: '/studios/game?game=lantern',
    detail: '/games/lantern/card',
  });
  assert.equal(spaPathnameToSearch('/game', '?id=done'), '?page=game&game=done');
  assert.equal(spaPathnameToSearch('/game', '?game=explicit&id=legacy'), '?game=explicit&page=game');
  assert.equal(spaPathnameToSearch('/studios'), '?page=studios');
  assert.equal(spaPathnameToSearch('/apps'), '?page=apps');
  assert.equal(spaPathnameToSearch('/apps/drama-ad'), '?page=apps&appSlug=drama-ad');
  assert.equal(spaPathnameToSearch('/apps/en/models/nano-banana-3'), '');
  assert.equal(spaPathnameToSearch('/templates'), '?templates=1');
  assert.equal(spaPathnameToSearch('/editor/proj-1'), '?page=editor&project=proj-1');
  assert.equal(spaPathnameToSearch('/odi'), '?page=odi');
  assert.equal(spaPathnameToSearch('/channels'), '?page=settings&section=channels');
  assert.equal(spaPathnameToSearch('/', '?page=assets'), '?page=assets');
  assert.equal(isStandaloneSpaPath('/account'), true);
  assert.equal(isStandaloneSpaPath('/account/subscription'), true);
  assert.equal(isNotFoundSpaPath('/account'), false);
  const mcpAccountQuery = new URLSearchParams(
    spaPathnameToSearch(
      '/account',
      '?hook_id=mcp_balance_low&od_origin=opengame&od_placement_id=local_app__mcp__all__media__mcp_402',
    ),
  );
  assert.equal(mcpAccountQuery.get('page'), 'settings');
  assert.equal(mcpAccountQuery.get('section'), 'account');
  assert.equal(mcpAccountQuery.get('hook_id'), 'mcp_balance_low');
  assert.equal(mcpAccountQuery.get('od_origin'), 'opengame');
  assert.equal(mcpAccountQuery.get('od_placement_id'), 'local_app__mcp__all__media__mcp_402');
  assert.equal(spaPathnameToSearch('/account/subscription'), '?page=settings&section=subscription');
});

test('only allowlisted locale and NB3 slug pairs are standalone SPA routes', () => {
  for (const locale of [...MODEL_HUB_LOCALES, 'zh']) {
    const path = `/${locale}/models/nano-banana-3`;
    assert.equal(isSpaRoutePath(path), true);
    assert.equal(isStandaloneSpaPath(path, '?session=conversation'), true);
    assert.equal(isNotFoundSpaPath(path), false);
    const query = new URLSearchParams(spaPathnameToSearch(path, '?prompt=hello&page=model&hub=other'));
    assert.equal(query.get('page'), 'model-hub');
    assert.equal(query.get('hub'), 'nano-banana-3');
    assert.equal(query.get('prompt'), 'hello');
  }
  for (const path of ['/en/models/other', '/xx/models/nano-banana-3', '/zh-cn/models/nano-banana-3',
    '/en/models/nano-banana-3/extra', '/en/models/nano-banana-3//', '/en/explore', '/en/api', '/apps/en/models/nano-banana-3']) {
    assert.equal(isSpaRoutePath(path), false, path);
    assert.equal(isNotFoundSpaPath(path), true, path);
  }
  assert.equal(spaPathnameToSearch('/models/nano-banana-3'), '?page=model&model=nano-banana-3');
  assert.equal(spaPathnameToSearch('/model-hub/happywan'), '?page=model-hub&hub=happywan');
});

test('NB3 canonical replacement preserves the original search and hash bytes', () => {
  const search = '?prompt=hello%20world&ref=a&ref=b&empty=&utm_source=old';
  const hash = '#draft%2F123';
  assert.equal(localizedModelHubRedirect('/model-hub/nano-banana-3', search, hash, 'pt-BR'),
    `/pt-BR/models/nano-banana-3${search}${hash}`);
  assert.equal(localizedModelHubRedirect('/models/hub/nano-banana-3', search, hash, 'en'),
    `/en/models/nano-banana-3${search}${hash}`);
  assert.equal(localizedModelHubRedirect('/zh/models/nano-banana-3', search, hash, 'en'),
    `/zh-CN/models/nano-banana-3${search}${hash}`);
  assert.equal(localizedModelHubRedirect('/model-hub/happywan', search, hash, 'en'), null);
  assert.equal(localizedModelHubRedirect('/models/nano-banana-3', search, hash, 'en'), null);
});

test('NB3 HTML advertises canonical and reciprocal language alternates without changing other pages', () => {
  const html = '<html lang="en"><head><title>Studio</title></head></html>';
  const origin = 'https://studio.example.test';
  for (const locale of MODEL_HUB_LOCALES) {
    const localized = injectLocalizedModelHubSeo(html, `/${locale}/models/nano-banana-3`, origin);
    assert.ok(localized.includes(`<html lang="${locale}">`));
    assert.ok(localized.includes(`rel="canonical" href="${origin}/${locale}/models/nano-banana-3"`));
    for (const other of MODEL_HUB_LOCALES) {
      assert.ok(localized.includes(`rel="alternate" href="${origin}/${other}/models/nano-banana-3" hreflang="${other}"`));
    }
    assert.ok(localized.includes(`href="${origin}/en/models/nano-banana-3" hreflang="x-default"`));
    assert.equal([...localized.matchAll(/hreflang=/g)].length, MODEL_HUB_LOCALES.length + 1);
  }
  assert.equal(injectLocalizedModelHubSeo(html, '/models/nano-banana-3', origin), html);
  assert.equal(injectLocalizedModelHubSeo(html, '/model-hub/happywan', origin), html);
});

test('Game editor bookmarks discard competing destinations and preserve unrelated query fields', () => {
  const discarded = [
    'page=agent&game=old&id=stale',
    'scene=text-to-video',
    'templates=1',
    'template=abc',
    'chat=other',
    'templates=1&template=abc&%74emplate=other&scene=text-to-video',
  ];
  const retained = [
    'templatePublicationId=release',
    'view=templates&tab=community&home=1',
    'project=x&session=s&openArtifact=1',
    'embed=1&sidebar=0&conversation=0&hostChrome=1',
    'superAgent=1&saBridge=example&projectList=collapsed',
    'mode=game&prompt=hello',
    'info=news&earnings=sample&community=real',
    'skill=x&collection=x&industry=x&creator=x&medium=video',
    'model=x&designProject=x&cinemaTemplate=x&hub=x',
    'scenario=x&category=x&run=x&step=x&entry=workspace',
    'asset=x&version=x&kit=x&section=x&provider=x&skillCategory=x',
    'host=x&setup=manual&example=x',
    'type=motion&slug=x',
    'remix=x&ratio=1&aspect=1&duration=5',
    'auth_cancelled=1&billingReturn=1',
    'previewGate=plan&remixSignedOut=1&remixPlan=free',
    'preview=yearend&bf_modal_preview=1&bf_modal_variant=x&od_bf_seen=1',
    'tracking_context=x&entry_from=x&od_ref_share=x&ref=x',
    'utm_source=x&utm_medium=x&utm_campaign=x&utm_content=x&utm_term=x',
    'od_origin=x&od_entry_id=x&od_entry_source=x&od_entry_at=x&od_campaign_id=x&od_placement_id=x&od_conversion_source=x',
    'lang=ja&mobile=1&via=a%20b&tag=a&tag=b',
  ];
  for (const path of ['/game/editor/p1', '/studios/game/app/editor/p1/']) {
    for (const fields of [...discarded, ...retained]) {
      const keep = retained.includes(fields) ? fields + '&' : '';
      assert.equal(gameBookmarkRedirect(path, '?' + fields, '#clip'), '/studios/game?' + keep + 'game=p1#clip', fields);
      const page = new URLSearchParams(spaPathnameToSearch(path, '?' + fields));
      assert.deepEqual([...page], [...new URLSearchParams(keep + 'game=p1&page=game')], fields);
    }
  }
});

test('Game editor bookmarks open Game Studio and leave service routes and unrelated paths untouched', () => {
  for (const prefix of ['/game', '/studios/game']) {
    for (const suffix of ['/app/editor/p1', '/editor/p1/']) {
      const path = prefix + suffix;
      assert.equal(isSpaRoutePath(path), true);
      assert.equal(isEditorSpaPath(path), false);
      assert.equal(isStandaloneSpaPath(path), true);
      assert.equal(editorProjectIdFromPath(path), null);
      assert.equal(gameBookmarkRedirect(path, '?game=old&id=other&project=x&tag=a&tag=b', '#tab'),
        '/studios/game?project=x&tag=a&tag=b&game=p1#tab');
      const query = new URLSearchParams(spaPathnameToSearch(path, '?game=old'));
      assert.equal(query.get('page'), 'game');
      assert.equal(query.get('game'), 'p1');
    }
    for (const suffix of ['/app/unknown', '/app//explore', '/app/editor', '/app/editor/a%2Fb', '/play/a%5Cb', '/play/fail.js']) {
      assert.equal(gameBookmarkRedirect(prefix + suffix, ''), null);
      assert.equal(isNotFoundSpaPath(prefix + suffix), true);
    }
  }
  assert.equal(isStandaloneSpaPath('/studios/game/text-to-video'), true);
  assert.equal(isNotFoundSpaPath('/studios/game/shorts'), true);
  for (const path of ['/game/application', '/game/app-other', '/Game/app', '/studios/gamemaker',
    '/studios/game/shorts', '/studios/game/arcade/level', '/motion/studios/game',
    '/share/game/lantern', ...RESERVED_BACKEND_PREFIXES.flatMap(prefix => [
      prefix + '/gameplay', prefix + '/games/lantern/play/index.html',
      prefix + '/games/lantern/play/.publication/locked/index.html',
    ])]) {
    assert.equal(gameBookmarkRedirect(path, '?id=old'), null, path);
  }
});

test('pricing and localized studio redirect routes are allowlisted as standalone SPA routes', () => {
  for (const path of ['/pricing', '/pricing/', '/en/pricing', '/zh/pricing', '/zh-CN/pricing', '/zh-cn/pricing', '/ja/pricing', '/ja/pricing/', '/pt-BR/pricing', '/pt-br/pricing']) {
    assert.equal(isPricingRedirectPath(path), true, path);
    assert.equal(isSpaRoutePath(path), true, path);
    assert.equal(isStandaloneSpaPath(path, '?project=p1'), true, path);
    assert.equal(isNotFoundSpaPath(path), false, path);
  }
  for (const path of ['/pricing/extra', '/pricing/team', '/ja/pricing/extra', '/ja/pricing/team', '/xx/pricing', '/pricing/chunk.js', '/Pricing', '/JA/pricing']) {
    assert.equal(isPricingRedirectPath(path), false, path);
    assert.equal(isSpaRoutePath(path), false, path);
    assert.equal(isStandaloneSpaPath(path), false, path);
    assert.equal(isNotFoundSpaPath(path), true, path);
  }

  for (const path of [
    '/en/studios/agent',
    '/ja/studios/game',
    '/ja/studios/game/',
    '/zh/studios/tv',
    '/zh-cn/studios/game',
    '/zh-CN/studios/tv/projects/p1/canvas/c1',
    '/pt-br/studios/ads',
    '/ja/studios/game/editor/p1',
  ]) {
    assert.equal(isLocalizedStudioRedirectPath(path), true, path);
    assert.equal(isSpaRoutePath(path), true, path);
    assert.equal(isStandaloneSpaPath(path, '?session=s1'), true, path);
    assert.equal(isNotFoundSpaPath(path), false, path);
  }
  assert.equal(spaPathnameToSearch('/ja/studios/game', '?game=done'), '?game=done&page=game');
  assert.equal(spaPathnameToSearch('/zh/studios/tv/projects/p1/canvas/c1'), '?page=tv&tvPath=%2Fprojects%2Fp1%2Fcanvas%2Fc1');

  for (const path of ['/ja/studios', '/ja/studios/unknown', '/xx/studios/game', '/ja/studios/chunk.js', '/JA/studios/game']) {
    assert.equal(isStandaloneSpaPath(path), false, path);
    assert.equal(isNotFoundSpaPath(path), true, path);
  }
  assert.equal(isSpaRoutePath('/xx/studios/game'), false);
  assert.equal(isSpaRoutePath('/JA/studios/game'), false);
  assert.equal(isSpaRoutePath('/ja/studios/chunk.js'), false);
});

test('merged studio path round-trips TV studio home and nested project routes', () => {
  assert.equal(isStudioHome('/tv'), true);
  assert.equal(isStudioHome('/tv/'), true);
  assert.equal(isStudioHome('/tv/projects/p1'), false);
  assert.equal(mergedStudioPath('/studios/tv'), '/tv/');
  assert.equal(mergedStudioPath('/studios/tv/?src=a&src=b#top'), '/tv/?src=a&src=b#top');
  assert.equal(mergedStudioPath('/studios/tv/projects/p1/canvas/c1?mode=edit#sec'), '/tv/projects/p1/canvas/c1?mode=edit#sec');
  assert.equal(internalStudioPath('/tv/'), '/studios/tv');
  assert.equal(internalStudioPath('/tv/?src=a#top'), '/studios/tv?src=a#top');
  assert.equal(internalStudioPath('/tv/projects/p1/canvas/c1?mode=edit#sec'), '/studios/tv/projects/p1/canvas/c1?mode=edit#sec');
  assert.equal(internalStudioPath(mergedStudioPath('/studios/tv')), '/studios/tv');
  assert.equal(internalStudioPath(mergedStudioPath('/studios/tv/projects/p1/canvas/c1?x=1')), '/studios/tv/projects/p1/canvas/c1?x=1');
});

test('shared legacy redirect engine enforces Tier A permanent deprecations, Tier B guarded redirects, and strict exemptions', async () => {
  const {
    CANONICAL_SOUND_TAB_IDS,
    canonicalizeAuthReturnUrl,
    isDeprecatedMergedStudioPath,
    isDeprecatedMergedStudioSegment,
    isStudioDesignHtmlScenarioPath,
    resolveLegacyRedirect,
  } = await import('../shared/legacy-redirects.ts');

  const cloudEnabled = {
    cloudDiskless: true,
    designStudioEnabled: true,
    opendesignCloudEnabled: true,
    gameStudioEnabled: true,
    opentvCloudEnabled: true,
    motionLane: false,
    gameShellEnabled: false,
  } as const;

  // Tier A — permanent deprecations
  for (const [pathname, search, expectedTarget] of [
    ['/studios/marketing', '?utm=1', '/studios/ads?utm=1'],
    ['/studios/marketing/', '?skill=openmotion-flat-lay-product&utm=1', '/studios/ads?skill=openmotion-flat-lay-product&utm=1'],
    ['/studios/marketing', '?skill=openmotion-growth-teardown&utm=1', '/skills/openmotion-growth-teardown?utm=1'],
    ['/studios/3d', '?utm=1', '/explore/3d-motion?utm=1'],
    ['/studios/3d/', '?skill=three-js&utm=1', '/skills/three-js?utm=1'],
    ['/studios/shorts', '?utm=1', '/studios/motion?utm=1'],
    ['/studios/shorts', '?skill=openmotion-caption-styling', '/skills/openmotion-caption-styling'],
    ['/studios/explainer', '?utm=1', '/studios/motion?utm=1'],
    ['/studios/explainer', '?skill=openmotion-clay-explainer', '/skills/openmotion-clay-explainer'],
    ['/cinema', '?model=v1', '/create/text-to-video?model=v1'],
    ['/studios/cinema/', '?tab=community', '/create/text-to-video?tab=community'],
    ['/cinema/image-to-video', '?cinemaTemplate=t1', '/create/image-to-video?cinemaTemplate=t1'],
    ['/cinema/camera-control', '', '/create/video-camera-control'],
    ['/studios/cinema/video-native-audio', '?model=m1', '/create/text-to-video?model=m1'],
    ['/cinema/unknown-video-scene', '?utm=1', '/create/text-to-video?utm=1'],
    ['/scenarios', '?category=campaign', '/studios/ads?category=campaign'],
    ['/scenarios/', '', '/studios/ads'],
    ['/sound', '', '/audio'],
    ['/sound', '?home=1&model=suno', '/audio?home=1&model=suno'],
    ['/studios/sound/', '?home=1', '/audio?home=1'],
    ['/sound/unknown-tab', '?utm=1', '/audio?utm=1'],
    ['/studios/sound/sfx', '?home=1&utm=1', '/audio/sfx?utm=1'],
    ['/models/hub/seedance-2-5', '?utm=1', '/model-hub/seedance-2-5?utm=1'],
    ['/design/projects', '?utm=1', '/assets?utm=1'],
    ['/studios/design/projects/', '', '/assets'],
    ['/design/projects', '?designProject=proj-42&utm=1', '/design/projects/proj-42?utm=1'],
    ['/studios/design/projects', '?designProject=proj-42', '/design/projects/proj-42'],
    ['/design/image-edit', '?model=img1', '/create/image-edit?model=img1'],
    ['/studios/design/relight', '', '/create/relight'],
    ['/studios/3d/text-to-video', '', '/create/text-to-video'],
    ['/studios/game/image-to-video', '?utm=1', '/create/image-to-video?utm=1'],
    ['/studios/tv/text-to-video', '', '/create/text-to-video'],
    ['/studios/ads/text-to-image', '', '/create/text-to-image'],
  ] as const) {
    const match = resolveLegacyRedirect(pathname, search, '', cloudEnabled);
    assert.equal(match?.tier, 'permanent', `${pathname}${search}`);
    assert.equal(match?.target, expectedTarget, `${pathname}${search}`);
  }

  for (const tab of CANONICAL_SOUND_TAB_IDS) {
    assert.equal(resolveLegacyRedirect(`/sound/${tab}`, '', '', cloudEnabled)?.target, `/audio/${tab}`);
    assert.equal(resolveLegacyRedirect(`/studios/sound/${tab}`, '', '', cloudEnabled)?.target, `/audio/${tab}`);
  }

  // Zero-collision exemptions (must NEVER match redirect rules)
  for (const [pathname, search] of [
    ['/scenarios/black-friday', '?run=11111111-1111-4111-8111-111111111111'],
    ['/scenarios/motion-full-chain', ''],
    ['/design/projects/proj-42', ''],
    ['/studios/design/projects/proj-42', ''],
    ['/studios/tv/projects/p1/canvas/c1', ''],
    ['/studios/tv/projects/p1/interactive', '?story=s1&mode=play'],
    ['/studios/game/play/lantern', ''],
    ['/studios/game/editor/g1', ''],
    ['/studios/game/app', ''],
    ['/studios/game/explore', ''],
    ['/studios/design', ''],
    ['/studios/motion', ''],
    ['/studios/ads', ''],
    ['/studios/tv', ''],
    ['/studios/game', ''],
    ['/agent', ''],
    ['/agent/chat-123', '?mode=game'],
    ['/agent', '?mode=game&chat=chat-123'],
    ['/agent', '?mode=game&chat=&chat=chat-123'],
    ['/agent', '?mode=game&prompt=build+tetris'],
    ['/agent', '?mode=game&prompt=&prompt=build+tetris'],
    ['/agent', '?mode=research'],
    ['/agent', '?mode=coding'],
    ['/agent', '?mode=design&scene=image'],
    ['/cinema/a/b', ''],
  ] as const) {
    assert.equal(resolveLegacyRedirect(pathname, search, '', cloudEnabled), null, `must stay exempt: ${pathname}${search}`);
  }

  // Tier B — temporary guarded redirects
  for (const [pathname, search, expectedTarget] of [
    ['/design', '?utm=1', '/studios/design?utm=1'],
    ['/design/prototype', '?utm=1', '/studios/design?utm=1'],
    ['/design/website', '?utm=1', '/studios/design?utm=1'],
    ['/design/deck', '?utm=1', '/studios/design?utm=1&scene=deck'],
    ['/design/slides', '?utm=1', '/studios/design?utm=1&scene=deck'],
    ['/studios/design/prototype', '?utm=1', '/studios/design?utm=1'],
    ['/studios/design/deck', '?utm=1', '/studios/design?utm=1&scene=deck'],
    ['/studios/design/slides', '?utm=1', '/studios/design?utm=1&scene=deck'],
    ['/motion', '?template=promo&utm=1', '/studios/motion?template=promo&utm=1'],
    ['/agent', '?mode=design&utm=1', '/studios/design?utm=1'],
    ['/agent', '?mode=design&scene=prototype&utm=1', '/studios/design?utm=1'],
    ['/agent', '?mode=design&scene=slides&utm=1', '/studios/design?utm=1&scene=deck'],
    ['/agent', '?mode=motion&template=promo', '/studios/motion?template=promo'],
    ['/agent', '?mode=game&game=g1&view=templates', '/studios/game?game=g1&view=templates'],
    ['/agent', '?mode=tv&utm=1', '/studios/tv?utm=1'],
  ] as const) {
    const match = resolveLegacyRedirect(pathname, search, '', cloudEnabled);
    assert.equal(match?.tier, 'temporary', `${pathname}${search}`);
    assert.equal(match?.target, expectedTarget, `${pathname}${search}`);
  }

  // Tier B feature-flag / shell / lane exemptions
  assert.equal(resolveLegacyRedirect('/design', '', '', { ...cloudEnabled, designStudioEnabled: false }), null);
  assert.equal(resolveLegacyRedirect('/design/deck', '', '', { ...cloudEnabled, opendesignCloudEnabled: false }), null);
  assert.equal(resolveLegacyRedirect('/studios/design/deck', '', '', { ...cloudEnabled, opendesignCloudEnabled: false }), null);
  assert.equal(resolveLegacyRedirect('/studios/design/prototype', '', '', { ...cloudEnabled, designStudioEnabled: false }), null);
  assert.equal(resolveLegacyRedirect('/agent', '?mode=design', '', { ...cloudEnabled, opendesignCloudEnabled: false }), null);
  assert.equal(resolveLegacyRedirect('/motion', '', '', { ...cloudEnabled, motionLane: true }), null);
  assert.equal(resolveLegacyRedirect('/agent', '?mode=motion', '', { ...cloudEnabled, motionLane: true }), null);
  assert.equal(resolveLegacyRedirect('/agent', '?mode=game', '', { ...cloudEnabled, gameStudioEnabled: false }), null);
  assert.equal(resolveLegacyRedirect('/agent', '?mode=game', '', { ...cloudEnabled, gameShellEnabled: true }), null);
  assert.equal(resolveLegacyRedirect('/agent', '?mode=tv', '', { ...cloudEnabled, opentvCloudEnabled: false }), null);

  // Merged-site pre-Hono bypass guard (only unconditional Tier A paths; reject arbitrary depth & double slashes)
  for (const deprecated of [
    '/studios/3d',
    '/studios/shorts',
    '/studios/explainer',
    '/studios/marketing',
    '/studios/cinema',
    '/studios/cinema/unknown',
    '/studios/sound',
    '/studios/sound/unknown',
    '/studios/game/text-to-video',
    '/studios/design/projects',
    '/studios/design/image-edit',
  ]) {
    assert.equal(isDeprecatedMergedStudioPath(deprecated), true, deprecated);
  }
  for (const nonBypass of [
    '/studios/game',
    '/studios/motion',
    '/studios/design',
    '/studios/design/deck',
    '/studios/design/prototype',
    '/studios/tv',
    '/studios/ads',
    '/studios/tv/projects/p1/canvas/c1',
    '/studios/design/projects/p1',
    '/studios/game/play/g1',
    '/studios/3d/unknown',
    '/studios/shorts/a/b',
    '/studios/cinema/a/b',
    '/studios/sound/a/b',
    '/studios/marketing/foo',
    '/studios//3d',
  ]) {
    assert.equal(isDeprecatedMergedStudioPath(nonBypass), false, nonBypass);
  }
  for (const deprecatedSeg of ['3d', 'shorts', 'explainer', 'marketing', 'cinema', 'sound']) {
    assert.equal(isDeprecatedMergedStudioSegment(deprecatedSeg), true, deprecatedSeg);
  }
  for (const activeSeg of ['game', 'motion', 'design', 'tv', 'ads']) {
    assert.equal(isDeprecatedMergedStudioSegment(activeSeg), false, activeSeg);
  }

  // Prefixed merged-site `/studios/design/<htmlScenario>` allowlist guard
  for (const htmlDesignPath of ['/studios/design/deck', '/studios/design/prototype', '/studios/design/slides', '/studios/design/deck/']) {
    assert.equal(isStudioDesignHtmlScenarioPath(htmlDesignPath), true, htmlDesignPath);
  }
  for (const nonHtmlDesignPath of [
    '/studios/design',
    '/studios/design/unknown',
    '/studios/design/projects',
    '/studios/design/text-to-image',
    '/studios/design/projects/p1',
    '/studios//design/deck',
    '/design/deck',
  ]) {
    assert.equal(isStudioDesignHtmlScenarioPath(nonHtmlDesignPath), false, nonHtmlDesignPath);
  }

  // Auth return canonicalization preserves resource IDs, gates opentvCloud, & sorts query params
  const norm = (href: string, opentvCloudEnabled = false) =>
    canonicalizeAuthReturnUrl(new URL(href, 'https://app.example.test'), { opentvCloudEnabled });
  assert.deepEqual(norm('/agent?b=2&mode=game&game=g1&a=1&auth_cancelled=1'), norm('/studios/game?a=1&game=g1&b=2'));
  assert.deepEqual(norm('/design/slides?utm=1'), norm('/studios/design?scene=deck&utm=1'));
  assert.deepEqual(norm('/design/prototype'), norm('/studios/design?scene=website'));
  assert.deepEqual(norm('/short-drama?utm=1', true), norm('/studios/tv?utm=1', true));
  assert.deepEqual(norm('/agent?mode=tv&utm=1', true), norm('/studios/tv?utm=1', true));
  assert.notDeepEqual(norm('/short-drama', false), norm('/studios/tv', false));
  assert.notDeepEqual(norm('/agent?mode=tv', false), norm('/studios/tv', false));
  assert.notDeepEqual(norm('/agent?mode=game&chat=&chat=c1'), norm('/studios/game?chat=&chat=c1'));
  assert.notDeepEqual(norm('/design/projects/a'), norm('/design/projects/b'));
});
