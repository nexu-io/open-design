import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { inflateRawSync } from 'node:zlib';

import { buildChannelExportPackage } from '../gateway/playable-exporter.ts';
import { WechatMinigame } from '../gateway/wechat-minigame.ts';
import {
  buildMiniGameBridgeScript,
  hasMiniGameBridgeRequire,
  injectMiniGameBridgeHtml,
  MINIGAME_ADS_CONFIG_FILE,
  MINIGAME_BRIDGE_SCRIPT_FILE,
} from '../shared/game-sdk/minigame-bridge.ts';

function readZipEntries(buf: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();
  let offset = 0;
  while (offset + 30 <= buf.length && buf.readUInt32LE(offset) === 0x04034b50) {
    const method = buf.readUInt16LE(offset + 8);
    const compSize = buf.readUInt32LE(offset + 18);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const name = buf.subarray(offset + 30, offset + 30 + nameLen).toString('utf8');
    const dataStart = offset + 30 + nameLen + extraLen;
    const raw = buf.subarray(dataStart, dataStart + compSize);
    entries.set(name, method === 8 ? inflateRawSync(raw) : Buffer.from(raw));
    offset = dataStart + compSize;
  }
  return entries;
}

test('douyin_minigame export auto-injects opengame-minigame-bridge.js and executes cleanly in pure GameGlobal tt runtime', async () => {
  const pkg = await buildChannelExportPackage(
    [
      {
        path: 'index.html',
        data: Buffer.from('<!doctype html><html><head><title>Demo</title></head><body><script src="./main.js"></script></body></html>', 'utf8'),
      },
      {
        path: 'main.js',
        data: Buffer.from('console.log("game boot");', 'utf8'),
      },
    ],
    {
      slug: 'douyin-demo',
      gameId: 'demo-dy',
      format: 'douyin_minigame',
      rewardedUnitId: 'tt-rew-101',
      interstitialUnitId: 'tt-int-202',
      placements: [
        { id: 'revive', kind: 'rewarded', label: 'Revive' },
        { id: 'level_clear', kind: 'interstitial', label: 'Level clear', minIntervalSec: 0 },
      ],
    },
  );

  assert.equal(pkg.passed, true, JSON.stringify(pkg.checks));
  assert.ok(pkg.checks.some((c) => c.id === 'bridge_sdk' && c.tone === 'ok'));
  assert.ok(pkg.checks.some((c) => c.id === 'ad_units' && c.tone === 'ok'));

  const files = readZipEntries(pkg.data);
  const html = files.get('index.html')?.toString('utf8') ?? '';
  const bridgeScript = files.get(MINIGAME_BRIDGE_SCRIPT_FILE)?.toString('utf8') ?? '';
  const adsConfig = JSON.parse(files.get(MINIGAME_ADS_CONFIG_FILE)?.toString('utf8') ?? '{}');

  assert.ok(html.includes('src="./opengame-minigame-bridge.js"'));
  assert.ok(
    html.indexOf('./opengame-minigame-bridge.js') < html.indexOf('./main.js'),
    'bridge script must be injected before main.js',
  );
  assert.equal(injectMiniGameBridgeHtml(html), html, 'HTML injection must be idempotent');
  assert.equal(adsConfig.platform, 'douyin');
  assert.equal(adsConfig.placements.revive.adUnitId, 'tt-rew-101');
  assert.equal(adsConfig.placements.level_clear.adUnitId, 'tt-int-202');

  // Execute bundled bridge inside pure GameGlobal VM (zero window / document) with tt + spoofed wx
  const ttStore = new Map<string, string>();
  let interstitialCreated = 0;
  let interstitialDestroyed = 0;
  let nextRewardMode: 'ended' | 'dismissed' | 'nofill_120002' = 'ended';
  const pauseLog: string[] = [];

  const tt = {
    getSystemInfoSync: () => ({ windowWidth: 390, windowHeight: 844, pixelRatio: 3, language: 'zh_CN', safeArea: { top: 44, bottom: 810, left: 0, right: 390 } }),
    getMenuButtonBoundingClientRect: () => ({ top: 48, bottom: 80, left: 290, right: 378, width: 88, height: 32 }),
    getStorageSync: (k: string) => ttStore.get(k) ?? '',
    setStorageSync: (k: string, v: string) => { ttStore.set(k, v); },
    removeStorageSync: (k: string) => { ttStore.delete(k); },
    getStorageInfoSync: () => ({ keys: [...ttStore.keys()] }),
    createRewardedVideoAd: (opts: { adUnitId: string }) => {
      assert.equal(opts.adUnitId, 'tt-rew-101');
      let closeCb: ((res?: { isEnded?: boolean }) => void) | undefined;
      let errCb: ((err?: { errCode?: number }) => void) | undefined;
      return {
        onClose: (cb: (res?: { isEnded?: boolean }) => void) => { closeCb = cb; },
        onError: (cb: (err?: { errCode?: number }) => void) => { errCb = cb; },
        load: () => Promise.resolve(),
        show: () => {
          if (nextRewardMode === 'nofill_120002') {
            errCb?.({ errCode: 120002 });
            return Promise.reject({ errCode: 120002 });
          }
          setTimeout(() => closeCb?.({ isEnded: nextRewardMode === 'ended' }), 0);
          return Promise.resolve();
        },
      };
    },
    createInterstitialAd: (opts: { adUnitId: string }) => {
      assert.equal(opts.adUnitId, 'tt-int-202');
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

  const gameGlobal: Record<string, any> = { tt, wx: { getSystemInfoSync: () => ({}) } };
  const sandbox: Record<string, any> = { GameGlobal: gameGlobal, tt, wx: gameGlobal.wx, setTimeout, clearTimeout, Date, Promise, Set };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(bridgeScript, sandbox);

  const sdk = gameGlobal.OpenDesignGameSDK;
  assert.ok(sdk, 'mounts GameGlobal.OpenDesignGameSDK');
  assert.equal(gameGlobal.OpenGameSDK, sdk);
  assert.equal(sdk.env.host, 'douyin');
  assert.equal(sdk.platform.id(), 'douyin');

  const events: Array<Record<string, any>> = [];
  sdk.ads.onEvent((ev: Record<string, any>) => events.push(ev));
  sdk.ads.setPauseHandler({
    onPause: () => pauseLog.push('pause'),
    onResume: () => pauseLog.push('resume'),
  });

  sdk.ads.trackButtonShown('revive');
  const rew = await sdk.ads.showRewarded('revive');
  assert.equal(rew.rewarded, true);
  assert.equal(rew.status, 'rewarded');
  assert.equal(rew.provider, 'douyin');
  assert.deepEqual(pauseLog, ['pause', 'resume']);
  assert.deepEqual(
    events.map((e) => e.type),
    ['button_shown', 'request', 'impression', 'pause', 'resume', 'rewarded'],
  );
  assert.equal(events[events.length - 1].placement, 'revive');
  assert.equal(events[events.length - 1].kind, 'rewarded');
  assert.equal(events[events.length - 1].provider, 'douyin');
  assert.equal(events[events.length - 1].rewarded, true);

  nextRewardMode = 'dismissed';
  const dis = await sdk.ads.showRewarded('revive');
  assert.equal(dis.rewarded, false);
  assert.equal(dis.status, 'dismissed');
  assert.equal(events[events.length - 1].type, 'dismissed');
  assert.equal(events[events.length - 1].rewarded, false);

  nextRewardMode = 'nofill_120002';
  const nf = await sdk.ads.showRewarded('revive');
  assert.equal(nf.status, 'unavailable');
  assert.equal(nf.code, '120002');
  assert.equal(events[events.length - 1].type, 'unavailable');
  assert.equal(events[events.length - 1].code, '120002');

  // Backoff early-return also emits contract-conformant unavailable event
  const backoffRes = await sdk.ads.showRewarded('revive');
  assert.equal(backoffRes.status, 'unavailable');
  assert.equal(backoffRes.code, '1004');
  assert.equal(events[events.length - 1].type, 'unavailable');
  assert.equal(events[events.length - 1].code, '1004');

  // Missing unit early-return also emits unavailable event with NO_AD_UNIT_ID
  const noBanner = await sdk.ads.showBanner('missing_banner');
  assert.equal(noBanner.status, 'unavailable');
  assert.equal(noBanner.code, 'NO_AD_UNIT_ID');
  assert.equal(events[events.length - 1].type, 'unavailable');
  assert.equal(events[events.length - 1].kind, 'banner');
  assert.equal(events[events.length - 1].code, 'NO_AD_UNIT_ID');

  // Douyin single-use interstitial destroys and recreates across flights
  const i1 = await sdk.ads.showInterstitial('level_clear');
  const i2 = await sdk.ads.showInterstitial('level_clear');
  assert.equal(i1.status, 'completed');
  assert.equal(i2.status, 'completed');
  assert.equal(events[events.length - 1].type, 'completed');
  assert.equal(events[events.length - 1].kind, 'interstitial');
  assert.equal(interstitialCreated, 2);
  assert.equal(interstitialDestroyed, 2);

  // Verify bundled analytics module (from buildStandardSdkModulesSnippet) captured the funnel events
  if (sdk.analytics && typeof sdk.analytics.getBuffer === 'function') {
    const analyticsEvents = sdk.analytics.getBuffer().map((e: any) => e.name);
    assert.ok(analyticsEvents.includes('ad_request'), `expected ad_request in ${JSON.stringify(analyticsEvents)}`);
    assert.ok(analyticsEvents.includes('ad_rewarded'), `expected ad_rewarded in ${JSON.stringify(analyticsEvents)}`);
  }

  await sdk.storage.set('best', '42');
  assert.equal(await sdk.storage.get('best'), '42');
  assert.equal(sdk.device.getViewport().menuButton?.bottom, 80);
});

test('opengame-minigame-bridge.js enforces load/show timeouts and emits busy/cooldown events cleanly', async () => {
  const script = buildMiniGameBridgeScript({
    platform: 'wechat',
    defaultRewardedUnitId: 'wx-rew-timeout',
    defaultInterstitialUnitId: 'wx-int-cd',
    placements: [
      { id: 'revive', kind: 'rewarded', label: 'Revive' },
      { id: 'between_levels', kind: 'interstitial', label: 'Between levels', minIntervalSec: 60 },
    ],
    loadTimeoutMs: 60,
    showTimeoutMs: 70,
  });

  let rewardMode: 'never_close' | 'never_load' | 'normal' = 'never_close';
  const wx = {
    getSystemInfoSync: () => ({ windowWidth: 375, windowHeight: 667, pixelRatio: 2, language: 'zh_CN' }),
    createRewardedVideoAd: () => {
      let closeCb: ((res?: { isEnded?: boolean }) => void) | undefined;
      return {
        onClose: (cb: (res?: { isEnded?: boolean }) => void) => { closeCb = cb; },
        onError: () => {},
        load: () => new Promise(() => {}),
        show: () => {
          if (rewardMode === 'never_load') return new Promise(() => {});
          if (rewardMode === 'never_close') return Promise.resolve();
          setTimeout(() => closeCb?.({ isEnded: true }), 5);
          return Promise.resolve();
        },
      };
    },
    createInterstitialAd: () => {
      let closeCb: (() => void) | undefined;
      return {
        onClose: (cb: () => void) => { closeCb = cb; },
        onError: () => {},
        load: () => Promise.resolve(),
        show: () => {
          setTimeout(() => closeCb?.(), 5);
          return Promise.resolve();
        },
      };
    },
  };

  const gameGlobal: Record<string, any> = { wx };
  const sandbox: Record<string, any> = { GameGlobal: gameGlobal, wx, setTimeout, clearTimeout, Date, Promise, Set };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(script, sandbox);

  const sdk = gameGlobal.OpenDesignGameSDK;
  const events: Array<Record<string, any>> = [];
  const pauseLog: string[] = [];
  sdk.ads.onEvent((ev: Record<string, any>) => events.push(ev));
  sdk.ads.setPauseHandler({
    onPause: () => pauseLog.push('pause'),
    onResume: () => pauseLog.push('resume'),
  });

  // 1. Hanging show() that never fires onClose: triggers busy on concurrent call, then settles AD_SHOW_TIMEOUT & resumes
  const hangingShow = sdk.ads.showRewarded('revive');
  const concurrentBusy = await sdk.ads.showRewarded('revive');
  assert.equal(concurrentBusy.status, 'busy');
  assert.equal(concurrentBusy.code, 'AD_BUSY');
  assert.ok(events.some((e) => e.type === 'busy' && e.code === 'AD_BUSY'));

  const showTimeoutRes = await hangingShow;
  assert.equal(showTimeoutRes.status, 'error');
  assert.equal(showTimeoutRes.code, 'AD_SHOW_TIMEOUT');
  assert.deepEqual(pauseLog, ['pause', 'resume']);
  assert.equal(events[events.length - 1].type, 'error');
  assert.equal(events[events.length - 1].code, 'AD_SHOW_TIMEOUT');

  // 2. Hanging load/show promise: settles AD_LOAD_TIMEOUT without bricking future ads
  rewardMode = 'never_load';
  const loadTimeoutRes = await sdk.ads.showRewarded('revive');
  assert.equal(loadTimeoutRes.status, 'error');
  assert.equal(loadTimeoutRes.code, 'AD_LOAD_TIMEOUT');
  assert.equal(events[events.length - 1].type, 'error');
  assert.equal(events[events.length - 1].code, 'AD_LOAD_TIMEOUT');

  // 3. Subsequent normal ad recovers cleanly
  rewardMode = 'normal';
  const recovered = await sdk.ads.showRewarded('revive');
  assert.equal(recovered.status, 'rewarded');
  assert.equal(recovered.rewarded, true);

  // 4. Interstitial cooldown emits cooldown event
  const firstInt = await sdk.ads.showInterstitial('between_levels');
  assert.equal(firstInt.status, 'completed');
  const secondInt = await sdk.ads.showInterstitial('between_levels');
  assert.equal(secondInt.status, 'cooldown');
  assert.equal(secondInt.code, 'INTERSTITIAL_COOLDOWN');
  assert.equal(events[events.length - 1].type, 'cooldown');
  assert.equal(events[events.length - 1].code, 'INTERSTITIAL_COOLDOWN');
});

test('hasMiniGameBridgeRequire ignores comments and matches CommonJS requires', () => {
  assert.equal(hasMiniGameBridgeRequire(`require('./opengame-minigame-bridge.js');`), true);
  assert.equal(hasMiniGameBridgeRequire(`require("./opengame-minigame-bridge");`), true);
  assert.equal(hasMiniGameBridgeRequire(`// require('./opengame-minigame-bridge.js');\nstart();`), false);
  assert.equal(hasMiniGameBridgeRequire(`/* require('./opengame-minigame-bridge.js') */\nstart();`), false);
});

test('WechatMinigame persists ad units passed to preview and auto-bundles opengame-minigame-bridge.js when game.js requires it', async () => {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'og-wx-bridge-'));
  const gameDir = path.join(tmpRoot, 'games', 'wx-demo');
  const projectDir = path.join(gameDir, 'wechat-minigame');
  const keyDir = path.join(tmpRoot, 'keys');
  try {
    await fs.mkdir(projectDir, { recursive: true });
    await fs.writeFile(
      path.join(gameDir, 'game.json'),
      JSON.stringify({
        title: 'WX Demo',
        ads: {
          placements: [
            { id: 'revive', kind: 'rewarded', label: 'Revive' },
            { id: 'level_clear', kind: 'interstitial', label: 'Level clear', minIntervalSec: 60 },
          ],
        },
      }),
      'utf8',
    );
    await fs.writeFile(
      path.join(projectDir, 'game.js'),
      `require('./opengame-minigame-bridge.js');\nconsole.log('boot');\n`,
      'utf8',
    );
    await fs.writeFile(path.join(projectDir, 'game.json'), '{"deviceOrientation":"portrait"}', 'utf8');
    await fs.writeFile(path.join(projectDir, 'port-report.json'), '{"smokeTest":"passed"}', 'utf8');

    const wechat = new WechatMinigame(tmpRoot, {
      keyDirectory: keyDir,
      loadCi: async () => ({
        Project: class {
          options: any;
          constructor(options: any) { this.options = options; }
        },
        preview: async (opts: { qrcodeOutputDest: string }) => {
          await fs.writeFile(opts.qrcodeOutputDest, Buffer.from('fake-png'));
          return {};
        },
        upload: async () => ({}),
      }),
    });

    const appid = 'wx1234567890abcdef';
    await fs.mkdir(keyDir, { recursive: true });
    await fs.writeFile(
      path.join(keyDir, `private.${appid}.key`),
      '-----BEGIN RSA PRIVATE KEY-----\nTEST\n-----END RSA PRIVATE KEY-----\n',
      'utf8',
    );
    await wechat.action({ id: 'wx-demo', action: 'set_appid', appid });
    // Supply ad unit IDs through the supported preview action (no hand-written publish/ads-config.json)
    await wechat.action({
      id: 'wx-demo',
      action: 'preview',
      interstitialUnitId: 'adunit-wx-int-999',
      adUnits: { revive: 'adunit-wx-888' },
    });

    const persistedCfg = JSON.parse(await fs.readFile(path.join(gameDir, MINIGAME_ADS_CONFIG_FILE), 'utf8'));
    assert.equal(persistedCfg.platform, 'wechat');
    assert.equal(persistedCfg.placements.revive.adUnitId, 'adunit-wx-888');
    assert.equal(persistedCfg.placements.level_clear.adUnitId, 'adunit-wx-int-999');

    // Subsequent upload without repeating adUnits reuses persisted publish/ads-config.json
    await wechat.action({ id: 'wx-demo', action: 'upload', version: '1.0.0', desc: 'with ads' });
    const generated = await fs.readFile(path.join(projectDir, MINIGAME_BRIDGE_SCRIPT_FILE), 'utf8');
    assert.ok(generated.includes('adunit-wx-888'), 'generated bridge embeds configured WeChat adUnitId');
    assert.ok(generated.includes('adunit-wx-int-999'), 'generated bridge embeds persisted WeChat interstitial adUnitId');

    // Execute generated bridge in pure GameGlobal + wx VM
    let receivedUnitId = '';
    const wx = {
      getSystemInfoSync: () => ({ windowWidth: 414, windowHeight: 896, pixelRatio: 3, language: 'zh_CN' }),
      createRewardedVideoAd: (opts: { adUnitId: string }) => {
        receivedUnitId = opts.adUnitId;
        let closeCb: ((res?: { isEnded?: boolean }) => void) | undefined;
        return {
          onClose: (cb: (res?: { isEnded?: boolean }) => void) => { closeCb = cb; },
          onError: () => {},
          load: () => Promise.resolve(),
          show: () => {
            setTimeout(() => closeCb?.({ isEnded: true }), 0);
            return Promise.resolve();
          },
        };
      },
    };
    const gameGlobal: Record<string, any> = { wx };
    const sandbox: Record<string, any> = { GameGlobal: gameGlobal, wx, setTimeout, clearTimeout, Date, Promise, Set };
    sandbox.globalThis = sandbox;
    vm.runInNewContext(generated, sandbox);

    const res = await gameGlobal.OpenDesignGameSDK.ads.showRewarded('revive');
    assert.equal(receivedUnitId, 'adunit-wx-888');
    assert.equal(res.rewarded, true);
    assert.equal(res.provider, 'wechat');

    // status().adsConfig reflects persisted units and declared placements from game.json
    const st = await wechat.status('wx-demo');
    assert.equal(st.adsConfig?.interstitialUnitId, 'adunit-wx-int-999');
    assert.deepEqual(
      st.adsConfig?.declaredPlacements.map((p) => `${p.id}:${p.kind}`),
      ['revive:rewarded', 'level_clear:interstitial'],
    );

    // Explicit empty string clears the saved default interstitial unit and its inherited placement,
    // while preserving the explicit per-placement rewarded override (`revive`).
    await wechat.action({
      id: 'wx-demo',
      action: 'preview',
      interstitialUnitId: '',
    });
    const clearedCfg = JSON.parse(await fs.readFile(path.join(gameDir, MINIGAME_ADS_CONFIG_FILE), 'utf8'));
    assert.equal(clearedCfg.defaults.interstitial, undefined);
    assert.equal(clearedCfg.placements.level_clear.adUnitId, '');
    assert.equal(clearedCfg.placements.revive.adUnitId, 'adunit-wx-888');
    const stAfterClear = await wechat.status('wx-demo');
    assert.equal(stAfterClear.adsConfig?.interstitialUnitId, '');

    // Rejects adUnitIds containing spaces with INVALID_REQUEST
    await assert.rejects(
      () => wechat.action({ id: 'wx-demo', action: 'preview', rewardedUnitId: 'adunit with space' }),
      (err: any) => err?.code === 'INVALID_REQUEST',
    );
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
});

test('opengame-minigame-bridge.js respects Host-First and does not overwrite a preinstalled Playgama bridge', () => {
  const script = buildMiniGameBridgeScript({ platform: 'douyin', defaultRewardedUnitId: 'tt-1' });
  const preinstalled = { ads: { provider: 'playgama' } };
  const sandbox: Record<string, any> = {
    __omPlaygamaBridgeInstalled: true,
    OpenDesignGameSDK: preinstalled,
    Date,
    Promise,
    Set,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(script, sandbox);
  assert.equal(sandbox.OpenDesignGameSDK, preinstalled);
});
