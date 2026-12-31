import assert from 'node:assert/strict';
import test from 'node:test';
import {
  renderRoutePreloadHints,
  resolvePreloadLocale,
  resolvePreloadLocaleNamespaces,
  routePreloadKeyForPath,
  type RoutePreloadManifest,
} from '../../src/entrypoints/route-preloads.ts';

test('Game editor bookmarks preload the requested game even with stale page selectors', () => {
  for (const path of ['/game/editor/p1', '/studios/game/editor/p1', '/studios/game/app/editor/p1']) {
    for (const selector of ['scene=text-to-video', 'templates=1']) {
      assert.equal(routePreloadKeyForPath(path, new URLSearchParams(selector + '&game=old')), 'game');
    }
  }
  assert.equal(routePreloadKeyForPath('/game/play/p1', new URLSearchParams('scene=text-to-video')), null);
});

test('the root preloads Create unless an explicit destination takes precedence', () => {
  assert.equal(routePreloadKeyForPath('/'), 'agent');
  assert.equal(routePreloadKeyForPath('/agent'), 'agent');
  assert.equal(routePreloadKeyForPath('/', new URLSearchParams('utm_source=campaign')), 'agent');
  assert.equal(routePreloadKeyForPath('/', new URLSearchParams('page=explore')), 'explore');
  for (const search of ['project=p1', 'session=s1', 'templates=1', 'hostChrome=1']) {
    assert.equal(routePreloadKeyForPath('/', new URLSearchParams(search)), null);
  }
});

test('routePreloadKeyForPath covers canonical and alias Explore, Design, and Game Studio routes', () => {
  assert.equal(routePreloadKeyForPath('/explore'), 'explore');
  assert.equal(routePreloadKeyForPath('/explore/'), 'explore');

  // Canonical Design Studio routes and scene subpaths
  assert.equal(routePreloadKeyForPath('/design'), 'design');
  assert.equal(routePreloadKeyForPath('/design/'), 'design');
  assert.equal(routePreloadKeyForPath('/design/prototype'), 'design');
  assert.equal(routePreloadKeyForPath('/design/mobile-app/'), 'design');
  assert.equal(routePreloadKeyForPath('/studios/design'), 'design');
  assert.equal(routePreloadKeyForPath('/studios/design', new URLSearchParams('scene=deck')), 'design');
  assert.equal(routePreloadKeyForPath('/studios/design', new URLSearchParams('scene=website')), 'design');
  assert.equal(routePreloadKeyForPath('/studios/design/deck'), 'design');
  // OpenDesign Cloud hosts Design Studio and project companion routes inside Super Agent
  assert.equal(routePreloadKeyForPath('/studios/design', undefined, { opendesignCloud: true }), 'agent');
  assert.equal(routePreloadKeyForPath('/studios/design', new URLSearchParams('scene=deck'), { opendesignCloud: true }), 'agent');
  assert.equal(routePreloadKeyForPath('/design/projects/abc-123', undefined, { opendesignCloud: true }), 'agent');
  assert.equal(routePreloadKeyForPath('/studios/design/projects/abc-123', undefined, { opendesignCloud: true }), 'agent');
  assert.equal(routePreloadKeyForPath('/design/projects', undefined, { opendesignCloud: true }), null);
  // Project editor routes must not preload the scene gallery chunk when OpenDesign Cloud is off
  assert.equal(routePreloadKeyForPath('/design/projects'), null);
  assert.equal(routePreloadKeyForPath('/design/projects/abc-123'), null);
  assert.equal(routePreloadKeyForPath('/studios/design/projects/abc-123'), null);

  // Canonical Motion Studio route preloads Super Agent (even with ?template= preview)
  assert.equal(routePreloadKeyForPath('/studios/motion'), 'agent');
  assert.equal(routePreloadKeyForPath('/studios/motion', new URLSearchParams('template=promo')), 'agent');
  assert.equal(routePreloadKeyForPath('/studios/motion', new URLSearchParams('templates=1')), null);

  // Game Studio routes (canonical + legacy alias, excluding explore/project aliases)
  assert.equal(routePreloadKeyForPath('/game'), 'game');
  assert.equal(routePreloadKeyForPath('/game/'), 'game');
  assert.equal(routePreloadKeyForPath('/game/play/game-123'), 'game');
  assert.equal(routePreloadKeyForPath('/game/explore'), 'explore');
  assert.equal(routePreloadKeyForPath('/game/app/explore'), 'explore');
  assert.equal(routePreloadKeyForPath('/studios/game/explore'), 'explore');
  assert.equal(routePreloadKeyForPath('/game/editor/game-123'), 'game');
  assert.equal(routePreloadKeyForPath('/studios/game/editor/game-123'), 'game');
  assert.equal(routePreloadKeyForPath('/game/app/editor/game-123'), 'game');
  assert.equal(routePreloadKeyForPath('/game/projects'), null);
  assert.equal(routePreloadKeyForPath('/game/projects/game-123'), null);
  assert.equal(routePreloadKeyForPath('/studios/game'), 'game');
  assert.equal(routePreloadKeyForPath('/studios/game', new URLSearchParams('game=g1&templates=1')), null);
  assert.equal(routePreloadKeyForPath('/explore', new URLSearchParams('templates=1')), null);

  // Sidebar entry routes covered by full 13-entry SSR route-preload manifest
  assert.equal(routePreloadKeyForPath('/odi'), 'odi');
  assert.equal(routePreloadKeyForPath('/assets'), 'assets');
  assert.equal(routePreloadKeyForPath('/mcp-setup'), 'mcp');
  assert.equal(routePreloadKeyForPath('/studios/ads'), 'ads');
  assert.equal(routePreloadKeyForPath('/scenarios'), 'ads');
  assert.equal(routePreloadKeyForPath('/studios/tv'), 'tv');
  assert.equal(routePreloadKeyForPath('/motion'), 'motion');
  assert.equal(routePreloadKeyForPath('/create/text-to-video'), 'create');
  assert.equal(routePreloadKeyForPath('/create/text-to-image'), 'create');
  assert.equal(routePreloadKeyForPath('/sound'), 'sound');
  assert.equal(routePreloadKeyForPath('/audio/tts'), 'sound');
  assert.equal(routePreloadKeyForPath('/audio', new URLSearchParams('home=1')), 'create');
  assert.equal(routePreloadKeyForPath('/sound', new URLSearchParams('home=1')), 'create');

  // Cinema landing renders LazyCinemaStudioPage (no manifest bucket); scene/editor routes use Create.
  assert.equal(routePreloadKeyForPath('/cinema'), null);
  assert.equal(routePreloadKeyForPath('/cinema/'), null);
  assert.equal(routePreloadKeyForPath('/studios/cinema'), null);
  assert.equal(routePreloadKeyForPath('/cinema/text-to-video'), 'create');
  assert.equal(routePreloadKeyForPath('/cinema/image-to-video'), 'create');
  assert.equal(routePreloadKeyForPath('/cinema', new URLSearchParams('model=v1')), 'create');

  // Unrelated routes
  assert.equal(routePreloadKeyForPath('/settings/account'), null);
  assert.equal(routePreloadKeyForPath('/editor'), null);
  assert.equal(routePreloadKeyForPath('/pricing'), null);
  assert.equal(routePreloadKeyForPath('/ja/pricing'), null);
  assert.equal(routePreloadKeyForPath('/ja/studios/game'), 'game');
});

test('resolvePreloadLocale picks the highest-priority supported non-English locale and skips English', () => {
  assert.equal(resolvePreloadLocale(null), null);
  assert.equal(resolvePreloadLocale('en-US,en;q=0.9,zh-CN;q=0.8'), null);
  assert.equal(resolvePreloadLocale('zh-CN,zh;q=0.9,en;q=0.8'), 'zh-CN');
  assert.equal(resolvePreloadLocale('zh_TW;q=0.8,ja-JP;q=0.9'), 'ja');
  assert.equal(resolvePreloadLocale('pt-PT,en;q=0.5'), 'pt-BR');
  assert.equal(resolvePreloadLocale('zh-CN;q=0,ko;q=0.7'), 'ko');
  assert.equal(resolvePreloadLocale('xx-YY,zz;q=0.5'), null);
});

test('renderRoutePreloadHints emits locale namespace modulepreloads for non-English Accept-Language', () => {
  const manifest: RoutePreloadManifest = {
    agent: {
      modules: ['/editor-assets/SuperAgentWorkspace-abc123.js'],
    },
    locales: {
      'zh-CN': {
        core: '/editor-assets/locale-zh-CN-core-aaa111.js',
        'super-agent': '/editor-assets/locale-zh-CN-super-agent-bbb222.js',
        game: '/editor-assets/locale-zh-CN-game-ccc333.js',
        settings: '/editor-assets/locale-zh-CN-settings-ddd444.js',
        design: '/editor-assets/locale-zh-CN-design-eee555.js',
      },
    },
  };

  const zhAgentHtml = renderRoutePreloadHints(manifest, 'agent', '', {
    acceptLanguage: 'zh-CN,zh;q=0.9,en;q=0.8',
  });
  assert.match(zhAgentHtml, /href="\/editor-assets\/SuperAgentWorkspace-abc123\.js"/);
  assert.match(zhAgentHtml, /href="\/editor-assets\/locale-zh-CN-core-aaa111\.js"/);
  assert.match(zhAgentHtml, /href="\/editor-assets\/locale-zh-CN-super-agent-bbb222\.js"/);
  assert.match(zhAgentHtml, /href="\/editor-assets\/locale-zh-CN-game-ccc333\.js"/);
  assert.match(zhAgentHtml, /href="\/editor-assets\/locale-zh-CN-settings-ddd444\.js"/);
  assert.doesNotMatch(zhAgentHtml, /locale-zh-CN-design-eee555\.js/);

  // OpenDesign Cloud `/studios/design` preloads Super Agent chunks plus both agent and design locale bundles.
  const zhDesignCloudHtml = renderRoutePreloadHints(
    manifest,
    routePreloadKeyForPath('/studios/design', new URLSearchParams('scene=deck'), { opendesignCloud: true }),
    '',
    {
      acceptLanguage: 'zh-CN,zh;q=0.9,en;q=0.8',
      pathname: '/studios/design',
      query: new URLSearchParams('scene=deck'),
      opendesignCloud: true,
    },
  );
  assert.match(zhDesignCloudHtml, /href="\/editor-assets\/SuperAgentWorkspace-abc123\.js"/);
  assert.match(zhDesignCloudHtml, /href="\/editor-assets\/locale-zh-CN-core-aaa111\.js"/);
  assert.match(zhDesignCloudHtml, /href="\/editor-assets\/locale-zh-CN-super-agent-bbb222\.js"/);
  assert.match(zhDesignCloudHtml, /href="\/editor-assets\/locale-zh-CN-game-ccc333\.js"/);
  assert.match(zhDesignCloudHtml, /href="\/editor-assets\/locale-zh-CN-settings-ddd444\.js"/);
  assert.match(zhDesignCloudHtml, /href="\/editor-assets\/locale-zh-CN-design-eee555\.js"/);

  // Non-route pages still preload `core` locale chunk so React mount is not blocked.
  const zhEditorHtml = renderRoutePreloadHints(manifest, null, '', {
    acceptLanguage: 'zh-CN,zh;q=0.9',
  });
  assert.match(zhEditorHtml, /href="\/editor-assets\/locale-zh-CN-core-aaa111\.js"/);
  assert.doesNotMatch(zhEditorHtml, /locale-zh-CN-super-agent/);

  // English requests emit zero locale chunk preloads.
  const enAgentHtml = renderRoutePreloadHints(manifest, 'agent', '', {
    acceptLanguage: 'en-US,en;q=0.9,zh-CN;q=0.5',
  });
  assert.doesNotMatch(enAgentHtml, /locale-zh-CN/);

  // Localized model-hub paths override Accept-Language to match studio/src/main.tsx.
  const hubManifest: RoutePreloadManifest = {
    locales: {
      'zh-CN': {
        core: '/editor-assets/locale-zh-CN-core-aaa111.js',
        'model-hub': '/editor-assets/locale-zh-CN-model-hub-fff666.js',
        game: '/editor-assets/locale-zh-CN-game-ccc333.js',
      },
      ja: {
        core: '/editor-assets/locale-ja-core-111.js',
        'model-hub': '/editor-assets/locale-ja-model-hub-222.js',
        game: '/editor-assets/locale-ja-game-333.js',
      },
    },
  };
  const zhPathEnHeader = renderRoutePreloadHints(hubManifest, null, '', {
    acceptLanguage: 'en-US,en;q=0.9',
    pathname: '/zh-CN/models/nano-banana-3',
  });
  assert.match(zhPathEnHeader, /locale-zh-CN-core-aaa111\.js/);
  assert.match(zhPathEnHeader, /locale-zh-CN-model-hub-fff666\.js/);
  assert.match(zhPathEnHeader, /locale-zh-CN-game-ccc333\.js/);

  const zhPathJaHeader = renderRoutePreloadHints(hubManifest, null, '', {
    acceptLanguage: 'ja,en;q=0.8',
    pathname: '/zh-CN/models/nano-banana-3',
  });
  assert.match(zhPathJaHeader, /locale-zh-CN-model-hub-fff666\.js/);
  assert.doesNotMatch(zhPathJaHeader, /locale-ja-/);

  const enPathZhHeader = renderRoutePreloadHints(hubManifest, null, '', {
    acceptLanguage: 'zh-CN,zh;q=0.9',
    pathname: '/en/models/nano-banana-3',
  });
  assert.doesNotMatch(enPathZhHeader, /locale-zh-CN-/);
});

test('resolvePreloadLocaleNamespaces matches client resolveInitialI18nNamespaces across routes', () => {
  const cases: Array<[string, string, string[]]> = [
    ['/', '', ['core', 'super-agent', 'game', 'settings']],
    ['/agent', '', ['core', 'super-agent', 'game', 'settings']],
    ['/agent/chat-123', '', ['core', 'super-agent', 'game', 'settings']],
    ['/game', '', ['core', 'super-agent', 'game', 'settings']],
    ['/studios/game', '', ['core', 'super-agent', 'game', 'settings']],
    ['/studios/motion', '', ['core', 'super-agent', 'game', 'settings']],
    ['/studios/motion', 'template=promo', ['core', 'super-agent', 'game', 'settings']],
    ['/studios/design', '', ['core', 'design']],
    ['/studios/design', 'scene=deck', ['core', 'design']],
    ['/studios/design', 'scene=website', ['core', 'design']],
    ['/studios/design/projects/proj-1', '', ['core', 'design', 'super-agent']],
    ['/short-drama', '', ['core']],
    ['/game/projects', '', ['core']],
    ['/explore', '', ['core', 'skills', 'design']],
    ['/explore', 'templates=1', ['core']],
    ['/studios/game', 'game=g1&templates=1', ['core']],
    ['/', 'page=explore', ['core', 'skills', 'design']],
    ['/', 'hostChrome=1', ['core', 'editor', 'settings', 'super-agent', 'mcp', 'assets']],
    ['/explore', 'hostChrome=1', ['core']],
    ['/design/projects', '', ['core', 'design']],
    ['/design/projects/proj-1', '', ['core', 'design', 'super-agent']],
    ['/editor/proj-1', '', ['core', 'editor', 'settings', 'super-agent', 'mcp', 'assets']],
    ['/', 'project=proj-1', ['core', 'editor', 'settings', 'super-agent', 'mcp', 'assets']],
    ['/create/text-to-image', '', ['core', 'assets', 'game', 'super-agent']],
    ['/sound', '', ['core', 'assets', 'game', 'super-agent']],
    ['/audio/tts', '', ['core', 'assets', 'game', 'super-agent']],
    ['/cinema/text-to-video', '', ['core', 'assets', 'game', 'super-agent']],
    ['/studios/shorts', '', ['core', 'skills', 'assets']],
    ['/studios/marketing', '', ['core', 'skills', 'assets']],
    ['/studios/explainer', '', ['core', 'skills', 'assets']],
    ['/studios/3d', '', ['core', 'skills', 'assets']],
    ['/assets', '', ['core', 'assets', 'game', 'super-agent']],
    ['/apps', '', ['core', 'assets']],
    ['/apps/drama-ad', '', ['core', 'assets']],
    ['/skills', '', ['core', 'skills', 'assets']],
    ['/plugins', '', ['core', 'mcp', 'skills', 'settings', 'assets']],
    ['/settings/general', '', ['core', 'settings', 'super-agent']],
    ['/odi', '', ['core', 'settings', 'super-agent']],
    ['/mcp-setup', '', ['core', 'mcp', 'settings']],
    ['/mcp-setup/claude', '', ['core', 'mcp', 'settings']],
    ['/models/seedance-2-5', '', ['core', 'model-hub']],
    ['/studios/ads', '', ['core', 'scenario']],
    ['/model-hub/seedance-2-5', '', ['core', 'model-hub', 'game']],
    ['/zh-CN/models/nano-banana-3', '', ['core', 'model-hub', 'game']],
    ['/pricing', '', ['core']],
    ['/ja/pricing', '', ['core']],
    ['/ja/studios/game', '', ['core', 'super-agent', 'game', 'settings']],
    ['/studios/tv', '', ['core']],
    ['/zh/studios/tv', '', ['core']],
  ];
  for (const [pathname, search, expected] of cases) {
    assert.deepEqual(
      [...resolvePreloadLocaleNamespaces(pathname, search ? new URLSearchParams(search) : undefined)],
      expected,
      `Namespace mismatch for ${pathname}${search ? `?${search}` : ''}`,
    );
  }

  assert.deepEqual(
    [...resolvePreloadLocaleNamespaces('/studios/design', new URLSearchParams('scene=deck'), { opendesignCloud: true })],
    ['core', 'super-agent', 'game', 'settings', 'design'],
  );

  const manifest: RoutePreloadManifest = {
    locales: {
      'zh-CN': {
        core: '/editor-assets/locale-zh-CN-core-1.js',
        design: '/editor-assets/locale-zh-CN-design-2.js',
        'super-agent': '/editor-assets/locale-zh-CN-super-agent-3.js',
        editor: '/editor-assets/locale-zh-CN-editor-4.js',
        settings: '/editor-assets/locale-zh-CN-settings-5.js',
        mcp: '/editor-assets/locale-zh-CN-mcp-6.js',
        assets: '/editor-assets/locale-zh-CN-assets-7.js',
      },
    },
  };
  const designProjHtml = renderRoutePreloadHints(manifest, null, '', {
    acceptLanguage: 'zh-CN',
    pathname: '/design/projects/proj-1',
  });
  assert.match(designProjHtml, /locale-zh-CN-core-1\.js/);
  assert.match(designProjHtml, /locale-zh-CN-design-2\.js/);
  assert.match(designProjHtml, /locale-zh-CN-super-agent-3\.js/);

  const editorHtml = renderRoutePreloadHints(manifest, null, '', {
    acceptLanguage: 'zh-CN',
    pathname: '/editor/proj-1',
  });
  assert.match(editorHtml, /locale-zh-CN-editor-4\.js/);
  assert.match(editorHtml, /locale-zh-CN-settings-5\.js/);
  assert.match(editorHtml, /locale-zh-CN-mcp-6\.js/);
  assert.match(editorHtml, /locale-zh-CN-assets-7\.js/);
});

test('renderRoutePreloadHints emits image, module, and style preloads while deduplicating existing HTML links', () => {
  const manifest: RoutePreloadManifest = {
    design: {
      images: ['/editor-assets/studio-glass-sculpture-D8YlUmGd.avif'],
      modules: ['/editor-assets/DesignScenePage-BAOM39Es.js', '/editor-assets/HomeTopNav-B6XBGywO.js'],
      styles: ['/editor-assets/DesignScenePage-abc123.css'],
    },
  };
  const existingHtml = '<link rel="modulepreload" crossorigin href="/editor-assets/HomeTopNav-B6XBGywO.js" />';
  const html = renderRoutePreloadHints(manifest, routePreloadKeyForPath('/design/prototype'), existingHtml);

  assert.match(html, /<link rel="preload" as="image" href="\/editor-assets\/studio-glass-sculpture-D8YlUmGd\.avif" fetchpriority="high">/);
  assert.match(html, /<link rel="modulepreload" crossorigin href="\/editor-assets\/DesignScenePage-BAOM39Es\.js">/);
  assert.match(html, /<link rel="preload" as="style" crossorigin href="\/editor-assets\/DesignScenePage-abc123\.css">/);
  assert.doesNotMatch(html, /HomeTopNav-B6XBGywO\.js/);
  assert.equal(renderRoutePreloadHints(manifest, routePreloadKeyForPath('/design/projects/p1'), existingHtml), '');
});

test('message index hints follow the initial locale and reuse existing hints', () => {
  const meta = '/editor-assets/meta-abc.js';
  const coreKeys = '/editor-assets/core-keys-def.js';
  const manifest = { messageIndex: { meta, coreKeys } };
  const hints = (acceptLanguage: string, pathname = '/', html = '') =>
    renderRoutePreloadHints(manifest, null, html, { acceptLanguage, pathname });
  const shared = `<link rel="modulepreload" crossorigin href="${meta}">`;
  const english = `<link rel="modulepreload" crossorigin href="${coreKeys}">`;
  assert.equal(hints('en-US'), shared + english);
  assert.equal(hints('ja'), shared);
  assert.equal(renderRoutePreloadHints(manifest, null, '', {
    acceptLanguage: 'en',
    query: new URLSearchParams('od_locale=ja&locale=en'),
  }), shared);
  assert.equal(hints('en', '/zh-CN/models/nano-banana-3'), shared);
  assert.equal(hints('zh-CN', '/en/models/nano-banana-3', shared), english);
  assert.equal(hints('en', '/', shared + english), '');
});

test('routePreloadKeyForPath and renderRoutePreloadHints preload workflow app routes (/apps/drama-ad)', () => {
  assert.equal(routePreloadKeyForPath('/apps'), 'workflowApps');
  assert.equal(routePreloadKeyForPath('/apps/drama-ad'), 'workflowApps');
  assert.equal(routePreloadKeyForPath('/apps/drama-ad/'), 'workflowApps');
  assert.equal(routePreloadKeyForPath('/apps/drama-ad', new URLSearchParams('templates=1')), null);
  assert.equal(routePreloadKeyForPath('/apps/drama-ad', new URLSearchParams('hostChrome=1')), null);

  const manifest: RoutePreloadManifest = {
    workflowApps: {
      modules: ['/editor-assets/WorkflowAppPage-abc123.js'],
      styles: ['/editor-assets/WorkflowAppPage-def456.css'],
    },
    locales: {
      'zh-CN': {
        core: '/editor-assets/locale-zh-CN-core-1.js',
        assets: '/editor-assets/locale-zh-CN-assets-7.js',
        design: '/editor-assets/locale-zh-CN-design-2.js',
      },
    },
  };
  const html = renderRoutePreloadHints(manifest, routePreloadKeyForPath('/apps/drama-ad'), '', {
    acceptLanguage: 'zh-CN,zh;q=0.9',
    pathname: '/apps/drama-ad',
  });
  assert.match(html, /<link rel="modulepreload" crossorigin href="\/editor-assets\/WorkflowAppPage-abc123\.js">/);
  assert.match(html, /<link rel="preload" as="style" crossorigin href="\/editor-assets\/WorkflowAppPage-def456\.css">/);
  assert.match(html, /locale-zh-CN-core-1\.js/);
  assert.match(html, /locale-zh-CN-assets-7\.js/);
  assert.doesNotMatch(html, /locale-zh-CN-design-2\.js/);
});
