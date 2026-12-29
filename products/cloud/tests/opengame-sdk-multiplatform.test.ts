import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { JSDOM } from 'jsdom';

import {
  GAME_SDK_ALL_GLOBAL_NAMES,
  collectGlobalScopes,
  createGameBridge,
  detectSdkHostPlatform,
  findInstalledGameBridge,
  getOrCreateGameBridge,
  installGameBridge,
  installStandardGameBridge,
  readGlobalProp,
  writeGlobalPropAll,
} from '../packages/opengame-sdk/src/index.ts';
import { bindCocosEngine } from '../packages/opengame-sdk/src/engines/cocos.ts';
import { bindLayaEngine } from '../packages/opengame-sdk/src/engines/laya.ts';
import { installMockGameBridge } from '../packages/opengame-sdk/src/mock.ts';
import { installMiniGameBridge } from '../packages/opengame-sdk/src/presets/minigame.ts';
import { lintGameAds } from '../shared/game-sdk/lint.ts';

test('GlobalScope resolves GameGlobal without window and installGameBridge mirrors singleton across scopes', () => {
  const gameGlobal: Record<string, unknown> = {
    wx: {
      getSystemInfoSync: () => ({ windowWidth: 375, windowHeight: 812, pixelRatio: 3 }),
    },
  };
  const explicit: Record<string, unknown> = { GameGlobal: gameGlobal };

  assert.equal(collectGlobalScopes(explicit).length, 2);
  assert.equal(readGlobalProp('wx', explicit), gameGlobal.wx);
  assert.equal(detectSdkHostPlatform(explicit), 'wechat');

  const bridge = installStandardGameBridge({ globalScope: explicit });
  assert.equal(bridge.env.host, 'wechat');
  for (const name of GAME_SDK_ALL_GLOBAL_NAMES) {
    assert.equal(explicit[name], bridge);
    assert.equal(gameGlobal[name], bridge);
  }
  assert.equal(bridge.device.getViewport().width, 375);

  writeGlobalPropAll('__og_probe__', 42, explicit);
  assert.equal(explicit.__og_probe__, 42);
  assert.equal(gameGlobal.__og_probe__, 42);
  bridge.dispose();
});

test('Priority detector prevents fake wx spoofing and disambiguates QuickGame qg/hbs vendors', () => {
  const stub = { getSystemInfoSync: () => ({}) };
  assert.equal(detectSdkHostPlatform({ wx: stub, tt: stub }), 'douyin');
  assert.equal(detectSdkHostPlatform({ wx: stub, qq: stub }), 'qq');
  assert.equal(detectSdkHostPlatform({ wx: stub, ks: stub }), 'kuaishou');
  assert.equal(detectSdkHostPlatform({ wx: stub, bl: stub }), 'bilibili');
  assert.equal(detectSdkHostPlatform({ wx: stub, xhs: stub }), 'xiaohongshu');
  assert.equal(detectSdkHostPlatform({ wx: stub, my: { createRewardedAd: () => ({}) } }), 'alipay');
  assert.equal(detectSdkHostPlatform({ wx: stub, swan: stub }), 'baidu');

  // QuickGame vendor brand disambiguation
  assert.equal(detectSdkHostPlatform({ qg: { getSystemInfoSync: () => ({ brand: 'OPPO' }) } }), 'oppo');
  assert.equal(detectSdkHostPlatform({ qg: { getSystemInfoSync: () => ({ brand: 'vivo' }) } }), 'vivo');
  assert.equal(detectSdkHostPlatform({ qg: { getSystemInfoSync: () => ({ brand: 'Redmi' }) } }), 'xiaomi');
  assert.equal(detectSdkHostPlatform({ qg: { getSystemInfoSync: () => ({ brand: 'HONOR' }) } }), 'huawei');
  assert.equal(detectSdkHostPlatform({ hbs: { getSystemInfoSync: () => ({}) } }), 'huawei');

  // Explicit build macro override wins over runtime globals
  assert.equal(
    detectSdkHostPlatform({ __OPENGAME_PLATFORM__: 'kuaishou', wx: stub, tt: stub }),
    'kuaishou',
  );
});

test('WxLikeDriver handles Alipay object-style storage & toast clamping and QQ cloud score', async () => {
  const alipayMap = new Map<string, string>();
  const toastCalls: Array<Record<string, unknown>> = [];
  const my = {
    getSystemInfoSync: () => ({ windowWidth: 390, windowHeight: 844, pixelRatio: 2 }),
    getStorageSync: ({ key }: { key: string }) => ({ data: alipayMap.get(key) ?? '' }),
    setStorageSync: ({ key, data }: { key: string; data: string }) => { alipayMap.set(key, data); },
    removeStorageSync: ({ key }: { key: string }) => { alipayMap.delete(key); },
    getStorageInfoSync: () => ({ keys: [...alipayMap.keys()] }),
    showToast: (opts: Record<string, unknown>) => { toastCalls.push(opts); },
  };

  const alipayBridge = installStandardGameBridge({ globalScope: { my } });
  assert.equal(alipayBridge.env.host, 'alipay');
  await alipayBridge.storage.set('level', '7');
  assert.equal(alipayMap.get('og:level'), '7');
  assert.equal(await alipayBridge.storage.get('level'), '7');
  await alipayBridge.ui.showToast({ title: 'Oops', icon: 'error' });
  assert.equal(toastCalls[0]?.icon, 'none', 'Alipay profile clamps unsupported error icon to none');
  alipayBridge.dispose();

  // QQ cloud score & vibrateShort without type option
  let vibrateArgsLen = -1;
  let submittedKv: unknown = null;
  const qq = {
    getSystemInfoSync: () => ({ windowWidth: 360, windowHeight: 780, pixelRatio: 2 }),
    vibrateShort(...args: unknown[]) { vibrateArgsLen = args.length; },
    setUserCloudStorage(opts: { KVDataList?: unknown; success?: () => void }) {
      submittedKv = opts.KVDataList;
      opts.success?.();
    },
  };
  const qqBridge = installStandardGameBridge({ globalScope: { qq, wx: { getSystemInfoSync: () => ({}) } } });
  assert.equal(qqBridge.env.host, 'qq');
  assert.equal(qqBridge.device.vibrate('light').ok, true);
  assert.equal(vibrateArgsLen, 0, 'QQ profile calls vibrateShort() without type options');
  const scoreRes = await qqBridge.engagement.submitScore(1280);
  assert.equal(scoreRes.ok, true);
  assert.deepEqual(submittedKv, [{ key: 'score', value: '1280' }]);
  qqBridge.dispose();
});

test('QuickGameDriver maps VIVO posId ads, modal dialog, and host lifecycle', async () => {
  const createdOpts: Array<Record<string, unknown>> = [];
  let onCloseFn: ((res?: { isEnded?: boolean }) => void) | null = null;
  let hideFn: (() => void) | null = null;
  const qg = {
    getSystemInfoSync: () => ({ brand: 'vivo', windowWidth: 360, windowHeight: 800, pixelRatio: 2 }),
    onHide: (fn: () => void) => { hideFn = fn; },
    createRewardedVideoAd: (opts: Record<string, unknown>) => {
      createdOpts.push(opts);
      return {
        load: async () => {},
        show: async () => {
          setTimeout(() => onCloseFn?.({ isEnded: true }), 0);
        },
        onClose: (fn: (res?: { isEnded?: boolean }) => void) => { onCloseFn = fn; },
        onError: () => {},
      };
    },
    showDialog: (opts: { success?: (res: { index: number }) => void }) => {
      opts.success?.({ index: 1 });
    },
  };

  const bridge = installMiniGameBridge({
    globalScope: { qg },
    adUnits: { units: { revive: 'vivo-pos-999' } },
  });
  assert.equal(bridge.env.host, 'vivo');

  let suspended = 0;
  bridge.lifecycle.onSuspend(() => { suspended += 1; });
  hideFn?.();
  assert.equal(suspended, 1);

  const adRes = await bridge.ads.showRewarded('revive');
  assert.equal(adRes.rewarded, true);
  assert.equal(adRes.provider, 'vivo');
  assert.equal(createdOpts[0]?.posId, 'vivo-pos-999');

  const modalRes = await bridge.ui.showModal({ title: 'Revive', content: 'Continue?' });
  assert.equal(modalRes.ok, true);
  assert.equal(modalRes.data?.confirmed, true);
  bridge.dispose();
});

test('Host-First getOrCreateGameBridge reuses preinstalled host bridge and installs standalone otherwise', () => {
  const preinstalled = {
    sdkVersion: '0.1.0',
    ads: { provider: 'playgama' },
    lifecycle: { ready: () => {} },
  };
  const hostScope: Record<string, unknown> = { OpenDesignGameSDK: preinstalled };

  assert.equal(findInstalledGameBridge(hostScope), preinstalled);
  assert.equal(getOrCreateGameBridge({ globalScope: hostScope }), preinstalled);

  // Standalone scope without preinstalled host installs standard 6-module singleton
  const standalone: Record<string, unknown> = {};
  const created = getOrCreateGameBridge({ globalScope: standalone });
  assert.equal(created.has('ads'), true);
  assert.equal(created.has('storage'), true);
  assert.equal(getOrCreateGameBridge({ globalScope: standalone }), created);
  created.dispose();
});

test('bindCocosEngine and bindLayaEngine manage ref-counted pause/mute and preserve user mute state', async () => {
  // Cocos adapter test
  const cocosEvents: string[] = [];
  let audioChangeListener: ((enabled: boolean) => void) | null = null;
  let pauseChangeListener: ((paused: boolean) => void) | null = null;
  let hideListener: (() => void) | null = null;

  const { bridge: cocosBridge, controller: cocosCtrl, dispose: disposeCocos } = installMockGameBridge({
    globalScope: {},
    mock: { mode: 'rewarded', delayMs: 0 },
  });
  const cocosBridgeWithPlatform = Object.assign(cocosBridge, {
    platform: {
      onAudioChange: (fn: (enabled: boolean) => void) => {
        audioChangeListener = fn;
        return () => { audioChangeListener = null; };
      },
      onPauseChange: (fn: (paused: boolean) => void) => {
        pauseChangeListener = fn;
        return () => { pauseChangeListener = null; };
      },
    },
  });

  const unbindCocos = bindCocosEngine(cocosBridgeWithPlatform, {
    director: {
      pause: () => cocosEvents.push('director:pause'),
      resume: () => cocosEvents.push('director:resume'),
    },
    game: {
      EVENT_HIDE: 'game_on_hide',
      EVENT_SHOW: 'game_on_show',
      on: (ev, fn) => { if (ev === 'game_on_hide') hideListener = fn; },
      off: () => { hideListener = null; },
    },
    setMuted: (m) => cocosEvents.push(`mute:${m}`),
  });

  cocosBridge.lifecycle.gameplayStart();
  const rewardedRes = await cocosBridge.ads.showRewarded('revive');
  assert.equal(rewardedRes.rewarded, true);
  assert.deepEqual(cocosEvents, ['mute:true', 'director:pause', 'director:resume', 'mute:false']);

  // Overlapping portal pause + audio mute should not double-pause
  cocosEvents.length = 0;
  pauseChangeListener?.(true);
  audioChangeListener?.(false);
  pauseChangeListener?.(false);
  audioChangeListener?.(true);
  assert.deepEqual(cocosEvents, ['director:pause', 'mute:true', 'director:resume', 'mute:false']);

  // All 3 mock branches via installMockGameBridge controller
  cocosCtrl.setNextResult({ status: 'dismissed', rewarded: false, ok: false }, 'revive');
  assert.equal((await cocosBridge.ads.showRewarded('revive')).rewarded, false);
  cocosCtrl.setNextResult({ status: 'unavailable', rewarded: false, ok: false }, 'revive');
  assert.equal((await cocosBridge.ads.showRewarded('revive')).status, 'unavailable');

  hideListener?.();
  unbindCocos();
  disposeCocos();

  // Laya adapter test: preserves custom timer.scale and user's prior muted=true state
  const { bridge: layaBridge, dispose: disposeLaya } = installMockGameBridge({
    globalScope: {},
    mock: { mode: 'rewarded', delayMs: 0 },
  });
  const timer = { scale: 1.5 };
  const SoundManager = { muted: true };
  let seenDuringAdScale = -1;
  const unbindLaya = bindLayaEngine(layaBridge, {
    Laya: { timer, SoundManager },
    onPause: () => { seenDuringAdScale = timer.scale; },
  });

  await layaBridge.ads.showRewarded('revive');
  assert.equal(seenDuringAdScale, 0);
  assert.equal(timer.scale, 1.5, 'Restores custom Laya.timer.scale after ad');
  assert.equal(SoundManager.muted, true, 'Preserves user pre-ad muted=true state');
  unbindLaya();
  disposeLaya();
});

test('lintGameAds tracks ESM @opendesignai/game-sdk & @opengame/sdk imports, GameGlobal, QuickGame AD001, and engine binders for SDK002', () => {
  const manifest = { placements: [{ id: 'revive', kind: 'rewarded', label: 'Revive' }] };

  // 1. Unguarded ESM sdk.ads.showRewarded triggers AD002
  const badEsm = lintGameAds({
    manifest,
    moduleSources: new Map([
      [
        'main.js',
        `
        import { sdk } from '@opendesignai/game-sdk';
        async function revive() {
          await sdk.ads.showRewarded('revive');
          grantLife();
        }
        `,
      ],
    ]),
  });
  assert.equal(badEsm.passed, false);
  assert.ok(badEsm.diagnostics.some((d) => d.code === 'AD002'));

  // 2. Clean Cocos ESM integration with bindCocosEngine passes AD001-AD004 & SDK001-SDK002
  const goodCocos = lintGameAds({
    manifest,
    target: 'portal',
    moduleSources: new Map([
      [
        'main.js',
        `
        import { getOrCreateGameBridge } from '@opendesignai/game-sdk';
        import { bindCocosEngine } from '@opendesignai/game-sdk/cocos';
        const sdk = getOrCreateGameBridge();
        bindCocosEngine(sdk, { director: null });
        sdk.lifecycle.ready();
        sdk.lifecycle.gameplayStart();
        async function revive() {
          const res = await sdk.ads.showRewarded('revive');
          if (res.rewarded === true) grantLife();
        }
        sdk.lifecycle.gameplayStop();
        `,
      ],
    ]),
  });
  assert.equal(goodCocos.passed, true, JSON.stringify(goodCocos.diagnostics));
  assert.equal(goodCocos.diagnostics.length, 0);

  // Backwards-compatible @opengame/sdk specifier is also tracked
  const badLegacyPkg = lintGameAds({
    manifest,
    moduleSources: new Map([
      [
        'legacy.js',
        `
        import { sdk } from '@opengame/sdk';
        async function revive() {
          await sdk.ads.showRewarded('revive');
          grantLife();
        }
        `,
      ],
    ]),
  });
  assert.equal(badLegacyPkg.passed, false);
  assert.ok(badLegacyPkg.diagnostics.some((d) => d.code === 'AD002'));

  // 3. Direct QuickGame qg.createRewardedVideoAd triggers AD001; GameGlobal unguarded triggers AD002
  const badQuickGame = lintGameAds({
    manifest,
    moduleSources: new Map([
      [
        'qg.js',
        `
        qg.createRewardedVideoAd({ posId: '123' });
        async function test() {
          await GameGlobal.OpenDesignGameSDK.ads.showRewarded('revive');
          grantLife();
        }
        `,
      ],
    ]),
  });
  assert.ok(badQuickGame.diagnostics.some((d) => d.code === 'AD001'));
  assert.ok(badQuickGame.diagnostics.some((d) => d.code === 'AD002'));
});

test('Built dist artifacts (ESM, CJS, UMD, CLI) run cleanly end-to-end', async () => {
  const pkgDir = path.resolve(import.meta.dirname, '..', 'packages', 'opengame-sdk');
  const distDir = path.join(pkgDir, 'dist');

  // Ensure dist is built
  execFileSync(process.execPath, [path.join(pkgDir, 'scripts', 'build.mjs')], { cwd: pkgDir, stdio: 'pipe' });

  // 1. ESM import check
  const esmMod = await import(path.join(distDir, 'index.mjs'));
  assert.equal(typeof esmMod.getOrCreateGameBridge, 'function');
  const cocosMod = await import(path.join(distDir, 'engines', 'cocos.mjs'));
  assert.equal(typeof cocosMod.bindCocosEngine, 'function');
  const layaMod = await import(path.join(distDir, 'engines', 'laya.mjs'));
  assert.equal(typeof layaMod.bindLayaEngine, 'function');

  // 2. CJS require check
  const req = createRequire(import.meta.url);
  const cjsMod = req(path.join(distDir, 'index.cjs'));
  assert.equal(typeof cjsMod.getOrCreateGameBridge, 'function');
  const cjsBridge = cjsMod.getOrCreateGameBridge({ globalScope: {} });
  assert.equal(cjsBridge.has('ads'), true);
  cjsBridge.dispose();

  // 3. UMD single-file evaluation in JSDOM
  const umdCode = await fs.readFile(path.join(distDir, 'umd', 'opengame-sdk.min.js'), 'utf8');
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'dangerously' });
  try {
    dom.window.eval(umdCode);
    const win = dom.window as unknown as Record<string, any>;
    assert.ok(win.OpenDesignGameSDK, 'UMD mounts OpenDesignGameSDK');
    assert.equal(win.OpenGameSDK, win.OpenDesignGameSDK);
    assert.equal(typeof win.OpenGameSdkHelpers?.bindCocosEngine, 'function');
    assert.equal(typeof win.OpenGameSdkHelpers?.bindLayaEngine, 'function');
  } finally {
    dom.window.close();
  }

  // 4. Standalone CLI `check` against a temporary game folder
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'og-sdk-cli-'));
  try {
    await fs.writeFile(
      path.join(tmpDir, 'game.json'),
      JSON.stringify({ ads: { placements: [{ id: 'revive', kind: 'rewarded', label: 'Revive' }] } }),
      'utf8',
    );
    await fs.writeFile(
      path.join(tmpDir, 'main.js'),
      `
      import { sdk } from '@opendesignai/game-sdk';
      import { bindCocosEngine } from '@opendesignai/game-sdk/cocos';
      bindCocosEngine(sdk, {});
      sdk.lifecycle.ready();
      sdk.lifecycle.gameplayStart();
      async function run() {
        const res = await sdk.ads.showRewarded('revive');
        if (res.rewarded === true) console.log('revived');
      }
      sdk.lifecycle.gameplayStop();
      `,
      'utf8',
    );
    const cliOut = execFileSync(
      process.execPath,
      [path.join(distDir, 'cli.mjs'), 'check', tmpDir, '--target', 'portal', '--json'],
      { encoding: 'utf8' },
    );
    const parsed = JSON.parse(cliOut) as { passed: boolean; diagnostics: unknown[] };
    assert.equal(parsed.passed, true);
    assert.equal(parsed.diagnostics.length, 0);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('OpenPaaS driver routes ad flights through single-use SUD adapter and maps -22001 to unavailable', async () => {
  let createdCount = 0;
  let destroyedCount = 0;
  let nextMode: 'rewarded' | 'nofill' = 'rewarded';
  let fakeNow = 100_000;

  const sud = {
    getContainerInfo: () => ({ containerWidth: 390, containerHeight: 844, pixelRatio: 2 }),
    createRewardedVideoAd: () => {
      createdCount += 1;
      let loadCb: (() => void) | undefined;
      let closeCb: ((res?: { isEnded?: boolean }) => void) | undefined;
      let errCb: ((err?: { errCode?: number; errMsg?: string }) => void) | undefined;
      return {
        onLoad: (cb: () => void) => { loadCb = cb; },
        onClose: (cb: (res?: { isEnded?: boolean }) => void) => { closeCb = cb; },
        onError: (cb: (err?: { errCode?: number; errMsg?: string }) => void) => { errCb = cb; },
        load: () => {
          queueMicrotask(() => {
            if (nextMode === 'nofill') {
              errCb?.({ errCode: -22001, errMsg: 'no ad available' });
            } else {
              loadCb?.();
            }
          });
          return Promise.resolve();
        },
        show: () => {
          setTimeout(() => closeCb?.({ isEnded: true }), 0);
          return Promise.resolve();
        },
        destroy: () => { destroyedCount += 1; },
      };
    },
  };

  const bridge = installMiniGameBridge({
    globalScope: { sud },
    adUnits: {
      units: { revive: 'sud-unit-1' },
      noFillCooldownMs: 5_000,
      now: () => fakeNow,
    },
  });

  const first = await bridge.ads.showRewarded('revive');
  assert.equal(first.status, 'rewarded');
  assert.equal(first.provider, 'openpaas');
  assert.equal(createdCount, 1);
  assert.equal(destroyedCount, 1);

  // Advance past OpenPaaS 10s minLoadIntervalMs and verify a second flight creates & destroys a fresh instance
  fakeNow += 15_000;
  const second = await bridge.ads.showRewarded('revive');
  assert.equal(second.status, 'rewarded');
  assert.equal(createdCount, 2);
  assert.equal(destroyedCount, 2);

  // SUD -22001 no-fill must surface as unavailable (not error)
  fakeNow += 15_000;
  nextMode = 'nofill';
  const noFill = await bridge.ads.showRewarded('revive');
  assert.equal(noFill.status, 'unavailable');
  assert.equal(noFill.provider, 'openpaas');
  assert.equal(destroyedCount, 3);

  bridge.dispose();
});

test('Wx-like driver honours profile noFillCodes (120002) and single-use reuseInterstitial=false on Douyin', async () => {
  let interstitialCreated = 0;
  let interstitialDestroyed = 0;
  let rewardNoFill = false;

  const tt = {
    getSystemInfoSync: () => ({ windowWidth: 375, windowHeight: 667 }),
    createRewardedVideoAd: () => {
      let errCb: ((err?: { errCode?: number }) => void) | undefined;
      return {
        onClose: () => {},
        onError: (cb: (err?: { errCode?: number }) => void) => { errCb = cb; },
        load: () => Promise.resolve(),
        show: () => {
          if (rewardNoFill) {
            errCb?.({ errCode: 120002 });
            return Promise.reject({ errCode: 120002 });
          }
          return Promise.resolve();
        },
      };
    },
    createInterstitialAd: () => {
      interstitialCreated += 1;
      let closeCb: (() => void) | undefined;
      return {
        onClose: (cb: () => void) => { closeCb = cb; },
        onError: () => {},
        load: () => Promise.resolve(),
        show: () => {
          setTimeout(() => closeCb?.(), 0);
          return Promise.resolve();
        },
        destroy: () => { interstitialDestroyed += 1; },
      };
    },
  };

  const bridge = installMiniGameBridge({
    globalScope: { tt },
    ads: { defaultInterstitialIntervalSec: 0 },
    adUnits: { units: { revive: 'tt-r-1', pause_int: 'tt-i-1' }, noFillCooldownMs: 0 },
  });

  const i1 = await bridge.ads.showInterstitial('pause_int');
  assert.equal(i1.status, 'completed');
  assert.equal(interstitialCreated, 1);
  assert.equal(interstitialDestroyed, 1);

  const i2 = await bridge.ads.showInterstitial('pause_int');
  assert.equal(i2.status, 'completed');
  assert.equal(interstitialCreated, 2);
  assert.equal(interstitialDestroyed, 2);

  rewardNoFill = true;
  const r = await bridge.ads.showRewarded('revive');
  assert.equal(r.status, 'unavailable');
  assert.equal(r.code, '120002');
  bridge.dispose();
});

test('QuickGame storage enumerates keys on clear() and reports explicit failures when host lacks remove/listKeys', async () => {
  const store = new Map<string, string>([['other:keep', '1']]);
  const fullQg = {
    getSystemInfoSync: () => ({ brand: 'oppo', windowWidth: 360, windowHeight: 640 }),
    getStorageSync: (k: string) => store.get(k) ?? '',
    setStorageSync: (k: string, v: string) => { store.set(k, v); },
    removeStorageSync: (k: string) => { store.delete(k); },
    getStorageInfoSync: () => ({ keys: [...store.keys()] }),
  };

  const bridgeFull = installStandardGameBridge({ globalScope: { qg: fullQg } });
  await bridgeFull.storage.set('progress', '7');
  assert.equal(await bridgeFull.storage.get('progress'), '7');

  const cleared = await bridgeFull.storage.clear();
  assert.equal(cleared.ok, true);
  assert.equal(await bridgeFull.storage.get('progress'), null);
  assert.equal(store.get('other:keep'), '1', 'clear() preserves non-namespaced keys');
  bridgeFull.dispose();

  // Host without getStorageInfoSync or removeStorageSync must not lie about success
  const limitedStore = new Map<string, string>();
  const limitedQg = {
    getSystemInfoSync: () => ({ brand: 'vivo', windowWidth: 360, windowHeight: 640 }),
    getStorageSync: (k: string) => limitedStore.get(k) ?? '',
    setStorageSync: (k: string, v: string) => { limitedStore.set(k, v); },
  };
  const bridgeLimited = installStandardGameBridge({ globalScope: { qg: limitedQg } });
  await bridgeLimited.storage.set('progress', '7');

  const removeRes = await bridgeLimited.storage.remove('progress');
  assert.equal(removeRes.ok, false);
  assert.equal(removeRes.code, 'STORAGE_REMOVE_UNSUPPORTED');

  const clearRes = await bridgeLimited.storage.clear();
  assert.equal(clearRes.ok, false);
  assert.equal(clearRes.code, 'STORAGE_CLEAR_UNSUPPORTED');
  assert.equal(await bridgeLimited.storage.get('progress'), '7');
  bridgeLimited.dispose();
});
