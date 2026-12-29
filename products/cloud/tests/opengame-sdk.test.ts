import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { JSDOM } from 'jsdom';

import {
  GAME_SDK_ALL_GLOBAL_NAMES,
  GAME_SDK_CONFIG,
  OPENGAME_SDK_VERSION,
  buildStandardSdkModulesSnippet,
  createAdsModule,
  createDeviceModule,
  createEngagementModule,
  createGameBridge,
  createMockAdAdapter,
  createSdkAbortController,
  createShareModule,
  createStorageModule,
  createUiModule,
  detectSdkEnvironment,
  detectSdkHostPlatform,
  extractExecutableScriptTags,
  hasExecutableBridgeScript,
  injectScriptTagsHtml,
  installGameBridge,
  installStandardGameBridge,
  maskNonExecutableHtml,
} from '../packages/opengame-sdk/src/index.ts';

test('GAME_SDK_CONFIG mounts OpenDesignGameSDK primary global and preserves compatibility aliases', () => {
  assert.equal(GAME_SDK_CONFIG.globalName, 'OpenDesignGameSDK');
  assert.deepEqual(GAME_SDK_ALL_GLOBAL_NAMES, [
    'OpenDesignGameSDK',
    'OpenGameSDK',
    'GameBridge',
    'OpenGamePlaygama',
  ]);

  const scope: Record<string, unknown> = {};
  const bridge = installGameBridge(createGameBridge({ globalScope: scope }), scope);

  for (const name of GAME_SDK_ALL_GLOBAL_NAMES) {
    assert.equal(scope[name], bridge, `globalThis.${name} should reference the mounted bridge`);
  }
});

test('OPENGAME_SDK_VERSION, bridge.sdkVersion snippet, and @opendesignai/game-sdk package.json stay aligned at 0.1.0', async () => {
  const pkgPath = path.resolve(import.meta.dirname, '..', 'packages', 'opengame-sdk', 'package.json');
  const pkg = JSON.parse(await fs.readFile(pkgPath, 'utf8')) as { version: string };
  assert.equal(OPENGAME_SDK_VERSION, '0.1.0');
  assert.equal(pkg.version, OPENGAME_SDK_VERSION);
  const bridge = createGameBridge({ globalScope: {} });
  assert.equal(bridge.sdkVersion, OPENGAME_SDK_VERSION);
  const snippet = buildStandardSdkModulesSnippet('playgama', { preserveExisting: true });
  assert.match(snippet, /bridge\.sdkVersion\s*=\s*'0\.1\.0'/);
  assert.match(snippet, /sdk_version:\s*'0\.1\.0'/);
  assert.match(snippet, /name:\s*'opengame-sdk',\s*version:\s*'0\.1\.0'/);
  assert.doesNotMatch(snippet, /0\.1\.0-next/);
});

test('detectSdkHostPlatform resolves host priority including playgama and detectSdkEnvironment reports preview/prod mode', () => {
  assert.equal(detectSdkHostPlatform({}), 'unknown');
  assert.equal(detectSdkHostPlatform({ window: {}, document: {} }), 'web');
  assert.equal(detectSdkHostPlatform({ bridge: { initialize: async () => {}, advertisement: {} } }), 'playgama');
  assert.equal(detectSdkHostPlatform({ playgamaBridge: { initialize: async () => {}, platform: {} } }), 'playgama');
  // openpaas takes precedence over playgama/wechat if both exist
  assert.equal(detectSdkHostPlatform({ sud: { getContainerInfo: () => ({}) }, bridge: { initialize: async () => {}, advertisement: {} } }), 'openpaas');
  // playgama takes precedence over standard MiniGame/Web portals
  assert.equal(detectSdkHostPlatform({ bridge: { initialize: async () => {}, advertisement: {} }, wx: { getSystemInfoSync: () => ({}) } }), 'playgama');
  assert.equal(detectSdkHostPlatform({ wx: { getSystemInfoSync: () => ({}) } }), 'wechat');
  assert.equal(detectSdkHostPlatform({ tt: { getSystemInfoSync: () => ({}) } }), 'douyin');
  // Douyin (`tt`) takes precedence over WeChat (`wx`) when a Douyin host aliases `wx`
  assert.equal(
    detectSdkHostPlatform({ wx: { getSystemInfoSync: () => ({}) }, tt: { getSystemInfoSync: () => ({}) } }),
    'douyin',
  );
  // Unsupported direct portal globals fall back cleanly instead of creating dedicated hosts
  assert.equal(detectSdkHostPlatform({ Telegram: { WebApp: { initData: 'abc', platform: 'ios' } } }), 'unknown');
  assert.equal(detectSdkHostPlatform({ ytgame: { IN_PLAYABLES_ENV: true } }), 'unknown');
  assert.equal(detectSdkHostPlatform({ CrazyGames: { SDK: { ad: {} } } }), 'unknown');
  assert.equal(detectSdkHostPlatform({ PokiSDK: { rewardedBreak: async () => false } }), 'unknown');

  const env = detectSdkEnvironment({
    globalScope: { bridge: { initialize: async () => {}, advertisement: {} } },
    mode: 'preview',
  });
  assert.equal(env.host, 'playgama');
  assert.equal(env.mode, 'preview');
  assert.equal(env.hasDom, false);
});

test('Core kernel AudioGuard, AbortController fallback, lifecycle dispatching, LIFO pause handlers, and event bus', async () => {
  const hostAudioOps: string[] = [];
  const scope: Record<string, unknown> = {
    __OM_AUDIO_GUARD_CTRL__: {
      acquireMute: (reason: string) => hostAudioOps.push(`acquire:${reason}`),
      releaseMute: (reason: string) => hostAudioOps.push(`release:${reason}`),
    },
  };
  let capturedAudio: {
    acquireMute: (source: string) => boolean;
    releaseMute: (source: string) => void;
    isMuted: () => boolean;
  } | null = null;
  const bridge = createGameBridge({ globalScope: scope }).use({
    name: 'audioProbe',
    setup: (ctx) => {
      capturedAudio = ctx.audio;
      return { api: ctx.audio };
    },
  });

  // Ref-counted AudioGuard lock across concurrent callers
  assert.ok(capturedAudio);
  assert.equal(capturedAudio.isMuted(), false);
  capturedAudio.acquireMute('ads');
  capturedAudio.acquireMute('host_suspend');
  assert.equal(capturedAudio.isMuted(), true);
  capturedAudio.releaseMute('ads');
  assert.equal(capturedAudio.isMuted(), true);
  capturedAudio.releaseMute('host_suspend');
  assert.equal(capturedAudio.isMuted(), false);
  assert.deepEqual(hostAudioOps, [
    'acquire:ads',
    'acquire:host_suspend',
    'release:ads',
    'release:host_suspend',
  ]);

  // AbortController fallback
  const abortCtrl = createSdkAbortController();
  let abortFired = 0;
  abortCtrl.signal.addEventListener('abort', () => {
    abortFired += 1;
  }, { once: true });
  abortCtrl.abort();
  assert.equal(abortCtrl.signal.aborted, true);
  assert.equal(abortFired, 1);

  // Lifecycle & event bus
  const receivedEvents: string[] = [];
  const off = bridge.onEvent((ev) => {
    if (ev.module === 'core') receivedEvents.push(ev.type);
  });
  bridge.lifecycle.ready();
  bridge.lifecycle.ready(); // idempotent ready() should emit firstFrameReady + ready only once
  bridge.lifecycle.gameplayStart();
  bridge.lifecycle.gameplayStop();
  assert.deepEqual(receivedEvents, ['firstFrameReady', 'ready', 'gameplayStart', 'gameplayStop']);
  off();

  // Mock adapter + LIFO pause ordering
  const mock = createMockAdAdapter({ mode: 'rewarded' });
  bridge.use(createAdsModule({ adapter: mock.adapter }));
  const order: string[] = [];
  bridge.setPauseHandler({
    onPause: () => order.push('g:pause'),
    onResume: () => order.push('g:resume'),
  });
  const adRes = await bridge.ads.showRewarded('revive', {
    onPause: () => order.push('c:pause'),
    onResume: () => order.push('c:resume'),
  });
  assert.equal(adRes.rewarded, true);
  assert.deepEqual(order, ['g:pause', 'c:pause', 'c:resume', 'g:resume']);
});

test('OpenPaaS/MiniGame host modules isolate namespaced storage, bind lifecycle, and snippet helper guards unsafe src', async () => {
  const rawStore = new Map<string, string>([['host:keep', '1']]);
  let hideHandler: (() => void) | undefined;
  let showHandler: (() => void) | undefined;
  const lifecycleEvents: string[] = [];

  const sud = {
    getContainerInfo: () => ({ containerWidth: 390, containerHeight: 844, pixelRatio: 2 }),
    getMenuButtonBoundingClientRect: () => ({ top: 44, left: 290, width: 88, height: 32, right: 378, bottom: 76 }),
    getStorageSync: (key: string) => rawStore.get(key) ?? '',
    setStorageSync: (key: string, val: string) => { rawStore.set(key, val); },
    removeStorageSync: (key: string) => { rawStore.delete(key); },
    getStorageInfoSync: () => ({ keys: [...rawStore.keys()] }),
    onHide: (fn: () => void) => { hideHandler = fn; },
    onShow: (fn: () => void) => { showHandler = fn; },
    vibrateShort: () => {},
    shareAppMessage: (opts: { success?: () => void }) => { opts.success?.(); },
    showToast: () => {},
  };

  const bridge = installStandardGameBridge({ globalScope: { sud } });
  assert.equal(bridge.env.host, 'openpaas');
  bridge.lifecycle.onSuspend(() => lifecycleEvents.push('suspend'));
  bridge.lifecycle.onResume(() => lifecycleEvents.push('resume'));
  hideHandler?.();
  showHandler?.();
  assert.deepEqual(lifecycleEvents, ['suspend', 'resume']);

  await bridge.storage.set('coins', '250');
  assert.equal(await bridge.storage.get('coins'), '250');
  await bridge.storage.clear();
  assert.equal(await bridge.storage.get('coins'), null);
  assert.equal(rawStore.get('host:keep'), '1', 'clear() must keep non-SDK host keys intact');

  const vp = bridge.device.getViewport();
  assert.equal(vp.width, 390);
  assert.equal(vp.safeArea.top, 76);
  assert.equal(bridge.device.vibrate('light').ok, true);
  assert.equal((await bridge.share.share({ query: 'room=1' })).ok, true);
  assert.equal((await bridge.ui.showToast({ title: 'Ready' })).ok, true);

  // Without an explicit adapter, ads degrade safely to unavailable.
  const adRes = await bridge.ads.showRewarded('revive');
  assert.equal(adRes.status, 'unavailable');
  assert.equal(adRes.provider, 'openpaas');
  bridge.dispose();

  // Common HTML script helper rejects unsafe URL schemes and standard snippet mounts OpenDesignGameSDK aliases.
  assert.throws(() => injectScriptTagsHtml('<html></html>', [{ markerAttr: 'data-om-bad', src: 'javascript:alert(1)' }]));
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'dangerously' });
  try {
    dom.window.eval(`(function () { var root = window; ${buildStandardSdkModulesSnippet('web')} })();`);
    const win = dom.window as unknown as Record<string, any>;
    assert.ok(win.OpenDesignGameSDK);
    assert.equal(win.OpenGameSDK, win.OpenDesignGameSDK);
    assert.equal(win.GameBridge, win.OpenDesignGameSDK);
    assert.equal(win.OpenDesignGameSDK.env.host, 'web');
    assert.equal(win.OpenDesignGameSDK.has('storage'), true);
    assert.equal(win.OpenDesignGameSDK.has('device'), true);
    assert.equal(win.OpenDesignGameSDK.has('share'), true);
  } finally {
    dom.window.close();
  }
});

test('Web fallback modules (storage/device/share/ui/engagement) and pure zero-Node-builtin package boundary', async () => {
  const mem = new Map<string, string>();
  const scope: Record<string, unknown> = {
    document: {},
    localStorage: {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => mem.set(k, v),
      removeItem: (k: string) => mem.delete(k),
      clear: () => mem.clear(),
      key: (i: number) => [...mem.keys()][i] ?? null,
      get length() {
        return mem.size;
      },
    },
    innerWidth: 375,
    innerHeight: 667,
    devicePixelRatio: 2,
  };
  scope.window = scope;

  const bridge = createGameBridge({ globalScope: scope })
    .use(createStorageModule())
    .use(createDeviceModule())
    .use(createShareModule())
    .use(createUiModule())
    .use(createEngagementModule());

  await bridge.storage.set('best_score', '120');
  assert.equal(await bridge.storage.get('best_score'), '120');
  await bridge.storage.setJson('prefs', { sound: true });
  assert.deepEqual(await bridge.storage.getJson('prefs', { sound: false }), { sound: true });
  await bridge.storage.remove('best_score');
  assert.equal(await bridge.storage.get('best_score'), null);

  const vp = bridge.device.getViewport();
  assert.equal(vp.width, 375);
  assert.equal(vp.height, 667);

  const toastRes = await bridge.ui.showToast({ title: 'Saved' });
  assert.equal(toastRes.provider, 'web');

  const shareRes = await bridge.share.share({ title: 'Play now' });
  assert.equal(shareRes.provider, 'web');

  const scoreRes = await bridge.engagement.submitScore(900);
  assert.equal(scoreRes.ok, true);

  // Verify packages/opengame-sdk/src/** has zero Node built-ins and zero Studio/Gateway imports
  const sdkRoot = path.resolve(import.meta.dirname, '..', 'packages', 'opengame-sdk', 'src');
  const walk = async (dir: string): Promise<string[]> => {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    const out: string[] = [];
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...(await walk(full)));
      else if (entry.name.endsWith('.ts')) out.push(full);
    }
    return out;
  };
  const files = await walk(sdkRoot);
  assert.ok(files.length >= 15);
  for (const file of files) {
    const content = await fs.readFile(file, 'utf8');
    assert.doesNotMatch(content, /from\s+['"]node:/, `${file} must not import node: built-ins`);
    assert.doesNotMatch(content, /from\s+['"][^'"]*(?:studio|gateway)\//, `${file} must not import studio/gateway`);
  }
});

test('installStandardGameBridge preserves preinstalled Studio preview mock ads and forwards lifecycle', async () => {
  const lifecycleCalls: string[] = [];
  const mockAds = {
    provider: 'mock',
    showRewarded: async (placement: string) => ({ ok: true, rewarded: placement === 'revive', status: 'rewarded' as const, provider: 'mock' }),
    showInterstitial: async () => ({ ok: true, rewarded: false, status: 'completed' as const, provider: 'mock' }),
    isAvailable: () => true,
    showBanner: async () => ({ ok: true, rewarded: false, status: 'completed' as const, provider: 'mock' }),
    hideBanner: () => {},
    setPauseHandler: () => {},
    trackButtonShown: () => {},
    onEvent: () => () => {},
  };
  const preinstalled = {
    ads: mockAds,
    lifecycle: {
      firstFrameReady: () => lifecycleCalls.push('firstFrameReady'),
      ready: () => lifecycleCalls.push('ready'),
      gameplayStart: () => lifecycleCalls.push('gameplayStart'),
      gameplayStop: () => lifecycleCalls.push('gameplayStop'),
    },
  };
  const scope: Record<string, unknown> = {
    __omGameAdsMockInstalled: true,
    __OM_ADS_TEST__: { getMode: () => 'rewarded' },
    OpenDesignGameSDK: preinstalled,
  };

  const bridge = installStandardGameBridge({ globalScope: scope });
  assert.equal(bridge.env.mode, 'preview');
  assert.equal(bridge.ads.provider, 'mock');
  assert.equal(bridge.ads, mockAds);
  const res = await bridge.ads.showRewarded('revive');
  assert.equal(res.rewarded, true);

  bridge.lifecycle.ready();
  bridge.lifecycle.gameplayStart();
  bridge.lifecycle.gameplayStop();
  assert.deepEqual(lifecycleCalls, ['firstFrameReady', 'ready', 'gameplayStart', 'gameplayStop']);

  for (const name of GAME_SDK_ALL_GLOBAL_NAMES) {
    assert.equal(scope[name], bridge);
    assert.equal((scope[name] as { ads: { provider: string } }).ads.provider, 'mock');
  }
});

test('detectSdkHostPlatform detects pre-init Playgama Bridge v2.5.0 and hasExecutableBridgeScript ignores data-src', () => {
  assert.equal(
    detectSdkHostPlatform({
      bridge: {
        isInitialized: false,
        initialize: async () => {},
        EVENT_NAME: { REWARDED_STATE_CHANGED: 'rewarded_state_changed' },
      },
    }),
    'playgama',
  );
  assert.equal(
    detectSdkHostPlatform({
      __omPlaygamaBridgeInstalled: true,
    }),
    'playgama',
  );
  assert.equal(
    hasExecutableBridgeScript(
      '<script data-src="https://bridge.playgama.com/v2/stable/playgama-bridge.js"></script>',
      'https://bridge.playgama.com/v2/stable/playgama-bridge.js',
    ),
    false,
  );
});

test('installStandardGameBridge preserves preinstalled mock storage and Playgama export ads + storage', async () => {
  const mockStore = new Map<string, string>();
  const mockScope: Record<string, unknown> = {
    __omGameAdsMockInstalled: true,
    localStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
      clear: () => {},
      key: () => null,
      length: 0,
    },
    OpenDesignGameSDK: {
      ads: {
        provider: 'mock',
        showRewarded: async () => ({ ok: true, rewarded: true, status: 'rewarded', provider: 'mock' }),
        showInterstitial: async () => ({ ok: true, rewarded: false, status: 'completed', provider: 'mock' }),
        isAvailable: () => true,
        showBanner: async () => ({ ok: true, rewarded: false, status: 'completed', provider: 'mock' }),
        hideBanner: () => {},
        setPauseHandler: () => {},
        trackButtonShown: () => {},
        onEvent: () => () => {},
      },
      storage: {
        provider: 'mock',
        get: async (k: string) => mockStore.get(k) ?? null,
        set: async (k: string, v: string) => { mockStore.set(k, v); return { ok: true, provider: 'mock' }; },
        remove: async (k: string) => { mockStore.delete(k); return { ok: true, provider: 'mock' }; },
        clear: async () => { mockStore.clear(); return { ok: true, provider: 'mock' }; },
      },
    },
  };
  await (mockScope.OpenDesignGameSDK as { storage: { set: (k: string, v: string) => Promise<unknown> } }).storage.set('level', '42');
  const mockInstalled = installStandardGameBridge({ globalScope: mockScope });
  assert.equal(mockInstalled.storage.provider, 'mock');
  assert.equal(await mockInstalled.storage.get('level'), '42');
  await mockInstalled.storage.setJson('prefs', { sound: false });
  assert.deepEqual(await mockInstalled.storage.getJson('prefs', { sound: true }), { sound: false });

  // Preinstalled Playgama bridge + storage must survive installStandardGameBridge even before bridge.initialize() completes
  const pgLifecycle: string[] = [];
  const pgHostStore = new Map<string, string>();
  let storageProvider = 'local';
  const pgScope: Record<string, unknown> = {
    __omPlaygamaBridgeInstalled: true,
    bridge: {
      isInitialized: false,
      initialize: async () => { storageProvider = 'playgama'; },
      EVENT_NAME: { REWARDED_STATE_CHANGED: 'rewarded_state_changed' },
    },
    localStorage: mockScope.localStorage,
    OpenDesignGameSDK: {
      ads: {
        provider: 'playgama',
        showRewarded: async () => ({ ok: true, rewarded: true, status: 'rewarded', provider: 'playgama' }),
        showInterstitial: async () => ({ ok: true, rewarded: false, status: 'completed', provider: 'playgama' }),
        isAvailable: () => true,
        showBanner: async () => ({ ok: true, rewarded: false, status: 'completed', provider: 'playgama' }),
        hideBanner: () => {},
        setPauseHandler: () => {},
        trackButtonShown: () => {},
        onEvent: () => () => {},
      },
      lifecycle: {
        firstFrameReady: () => pgLifecycle.push('firstFrameReady'),
        ready: () => pgLifecycle.push('ready'),
        gameplayStart: () => pgLifecycle.push('gameplayStart'),
        gameplayStop: () => pgLifecycle.push('gameplayStop'),
      },
      storage: {
        get provider() { return storageProvider; },
        get: async (k: string) => pgHostStore.get(k) ?? null,
        set: async (k: string, v: string) => { pgHostStore.set(k, v); return { ok: true, provider: storageProvider }; },
        remove: async (k: string) => { pgHostStore.delete(k); return { ok: true, provider: storageProvider }; },
        clear: async () => { pgHostStore.clear(); return { ok: true, provider: storageProvider }; },
      },
    },
  };
  const pgInstalled = installStandardGameBridge({ globalScope: pgScope });
  assert.equal(pgInstalled.env.host, 'playgama');
  assert.equal(pgInstalled.ads.provider, 'playgama');
  assert.equal(pgInstalled.storage.provider, 'local');
  storageProvider = 'playgama';
  assert.equal(pgInstalled.storage.provider, 'playgama');
  await pgInstalled.storage.set('score', '99');
  assert.equal(await pgInstalled.storage.get('score'), '99');
  pgInstalled.lifecycle.ready();
  assert.ok(pgLifecycle.includes('ready'));
});

test('hasExecutableBridgeScript masks RCDATA containers and installStandardGameBridge retries failed ready()', async () => {
  const cdnUrl = 'https://bridge.playgama.com/v2/stable/playgama-bridge.js';
  assert.equal(
    hasExecutableBridgeScript(`<textarea><script src="${cdnUrl}"></script></textarea>`, cdnUrl),
    false,
  );
  assert.equal(
    hasExecutableBridgeScript(`<title><script src="${cdnUrl}"></script></title>`, cdnUrl),
    false,
  );
  assert.equal(
    hasExecutableBridgeScript(`<iframe src="https://evil.example"><script src="${cdnUrl}"></script></iframe>`, cdnUrl),
    false,
  );

  // Preinstalled bridge whose ready() fails first (isReadySent() === false) must retry when sdk.lifecycle.ready() is called again
  let readyAttempts = 0;
  let hostReadySent = false;
  let succeedNextReady = false;
  const scope: Record<string, unknown> = {
    __omPlaygamaBridgeInstalled: true,
    OpenDesignGameSDK: {
      ads: {
        provider: 'playgama',
        showRewarded: async () => ({ ok: true, rewarded: true, status: 'rewarded', provider: 'playgama' }),
        showInterstitial: async () => ({ ok: true, rewarded: false, status: 'completed', provider: 'playgama' }),
        isAvailable: () => true,
        showBanner: async () => ({ ok: true, rewarded: false, status: 'completed', provider: 'playgama' }),
        hideBanner: () => {},
        setPauseHandler: () => {},
        trackButtonShown: () => {},
        onEvent: () => () => {},
      },
      lifecycle: {
        firstFrameReady: async () => {},
        isReadySent: () => hostReadySent,
        ready: async () => {
          readyAttempts += 1;
          if (!succeedNextReady) return;
          hostReadySent = true;
        },
        gameplayStart: () => {},
        gameplayStop: () => {},
      },
    },
  };
  const sdk = installStandardGameBridge({ globalScope: scope });
  sdk.lifecycle.ready();
  await new Promise(r => setTimeout(r, 0));
  assert.equal(readyAttempts, 1);
  assert.equal(hostReadySent, false);

  succeedNextReady = true;
  sdk.lifecycle.ready();
  await new Promise(r => setTimeout(r, 0));
  assert.equal(readyAttempts, 2);
  assert.equal(hostReadySent, true);

  sdk.lifecycle.ready();
  await new Promise(r => setTimeout(r, 0));
  assert.equal(readyAttempts, 2);
});

test('maskNonExecutableHtml handles nested template/noscript and script strings containing <textarea>', () => {
  const cdnUrl = 'https://bridge.playgama.com/v2/stable/playgama-bridge.js';
  const nestedTemplate = `<template><template>inner</template><script src="${cdnUrl}"></script></template>`;
  assert.equal(hasExecutableBridgeScript(nestedTemplate, cdnUrl), false);
  assert.equal(maskNonExecutableHtml(nestedTemplate).length, nestedTemplate.length);

  const nestedNoscript = `<noscript><noscript>inner</noscript><script src="${cdnUrl}"></script></noscript>`;
  assert.equal(hasExecutableBridgeScript(nestedNoscript, cdnUrl), false);

  const scriptWithTextareaLiteral = '<script>const s = "<textarea>";</script><img src="https://evil.example/a.png">';
  const masked = maskNonExecutableHtml(scriptWithTextareaLiteral);
  assert.equal(masked.length, scriptWithTextareaLiteral.length);
  assert.ok(masked.includes('<img src="https://evil.example/a.png">'));
});

test('extractExecutableScriptTags and hasExecutableBridgeScript ignore <script src> literals inside inline JS strings', () => {
  const cdnUrl = 'https://bridge.playgama.com/v2/stable/playgama-bridge.js';
  const htmlWithStringScript = `
    <script>
      const hint = '<script src="${cdnUrl}">';
      const escaped = '<script src="${cdnUrl}"><\\/script>';
    </script>
    <div id="root"></div>
  `;
  assert.equal(hasExecutableBridgeScript(htmlWithStringScript, cdnUrl), false);
  const tags = extractExecutableScriptTags(htmlWithStringScript);
  assert.equal(tags.length, 1);
  assert.equal(tags[0].attrs.trim(), '');

  const htmlWithRealAfterString = `${htmlWithStringScript}\n<script src="${cdnUrl}"></script>`;
  assert.equal(hasExecutableBridgeScript(htmlWithRealAfterString, cdnUrl), true);
  assert.equal(extractExecutableScriptTags(htmlWithRealAfterString).length, 2);
});

test('ui.showModal settles with UI_DISPOSED and removes its scrim when the bridge is disposed', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  const doc = dom.window.document as unknown as Document;
  const scope: Record<string, unknown> = { document: doc, window: dom.window };
  const bridge = createGameBridge({ globalScope: scope }).use(createUiModule());

  const pendingModal = bridge.ui.showModal({ title: 'Quit?', content: 'Progress will be lost' });
  assert.equal(doc.querySelectorAll('[data-og-sdk-modal]').length, 1);

  bridge.dispose();
  assert.deepEqual(await pendingModal, {
    ok: false,
    provider: 'web',
    code: 'UI_DISPOSED',
    data: { confirmed: false },
  });
  assert.equal(doc.querySelectorAll('[data-og-sdk-modal]').length, 0);

  // A disposed bridge must not open a new modal or leave a hanging promise.
  assert.deepEqual(await bridge.ui.showModal({ title: 'Again' }), {
    ok: false,
    provider: 'web',
    code: 'UI_DISPOSED',
    data: { confirmed: false },
  });
  assert.equal(doc.querySelectorAll('[data-og-sdk-modal]').length, 0);
  dom.window.close();
});

test('injectScriptTagsHtml anchors after the real <body> instead of tag text inside an inline script string', () => {
  const html = '<!doctype html><script>var t = "<head><body>";</script><body></body>';
  const injected = injectScriptTagsHtml(html, [{ markerAttr: 'data-om-test-bridge', src: './bridge.js' }]);
  assert.equal(
    injected,
    '<!doctype html><script>var t = "<head><body>";</script><body>\n'
      + '<script data-om-test-bridge="1" src="./bridge.js"></script></body>',
  );
  assert.ok(injected.indexOf('data-om-test-bridge') > injected.indexOf('";</script>'));
});

test('injectScriptTagsHtml ignores tag-like text and closing brackets inside quoted attributes', () => {
  const html = '<!doctype html><div data-template="<head><body>" data-alt=\'<body>\'></div><body data-gt=">"></body>';
  const injected = injectScriptTagsHtml(html, [{ markerAttr: 'data-om-test-bridge', src: './bridge.js' }]);
  assert.equal(
    injected,
    '<!doctype html><div data-template="<head><body>" data-alt=\'<body>\'></div><body data-gt=">">\n'
      + '<script data-om-test-bridge="1" src="./bridge.js"></script></body>',
  );
});

test('buildStandardSdkModulesSnippet derives has()/capabilities from installed modules and persists WeChat scores', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'dangerously' });
  try {
    dom.window.eval(`(function () { var root = window; ${buildStandardSdkModulesSnippet('web')} })();`);
    const win = dom.window as unknown as Record<string, any>;
    assert.equal(win.OpenDesignGameSDK.ads, undefined);
    assert.equal(win.OpenDesignGameSDK.has('ads'), false);
    assert.deepEqual([...win.OpenDesignGameSDK.capabilities], ['storage', 'device', 'share', 'ui', 'engagement', 'analytics']);
    win.OpenDesignGameSDK.ads = { showRewarded: async () => ({ ok: false, rewarded: false, status: 'unavailable' }) };
    assert.equal(win.OpenDesignGameSDK.has('ads'), true);
    assert.equal(win.OpenDesignGameSDK.capabilities.includes('ads'), true);
  } finally {
    dom.window.close();
  }

  const wxDom = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'dangerously' });
  try {
    const win = wxDom.window as unknown as Record<string, any>;
    const saved: Array<Array<{ key: string; value: string }>> = [];
    let shouldFail = false;
    win.wx = {
      setUserCloudStorage(opts: { KVDataList: Array<{ key: string; value: string }>; success?: () => void; fail?: (err: { errMsg: string }) => void }) {
        if (shouldFail) {
          opts.fail?.({ errMsg: 'quota exceeded' });
          return;
        }
        saved.push(opts.KVDataList);
        opts.success?.();
      },
    };
    wxDom.window.eval(`(function () { var root = window; ${buildStandardSdkModulesSnippet('wechat')} })();`);
    const okRes = await win.OpenDesignGameSDK.engagement.submitScore(420.9);
    assert.deepEqual(JSON.parse(JSON.stringify(okRes)), { ok: true, provider: 'wechat', data: { score: 420 } });
    assert.deepEqual(JSON.parse(JSON.stringify(saved)), [[{ key: 'score', value: '420' }]]);

    shouldFail = true;
    const failRes = await win.OpenDesignGameSDK.engagement.submitScore(500);
    assert.deepEqual(JSON.parse(JSON.stringify(failRes)), { ok: false, provider: 'wechat', code: 'SCORE_SUBMIT_FAILED', message: 'quota exceeded' });
  } finally {
    wxDom.window.close();
  }
});
