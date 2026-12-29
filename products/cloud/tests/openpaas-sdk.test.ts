import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { inflateRawSync } from 'node:zlib';
import { parse as parseAcorn } from 'acorn';
import { JSDOM } from 'jsdom';
import { gameHttp } from '../game-projects.ts';
import { buildChannelExportPackage } from '../gateway/playable-exporter.ts';
import { Phase1Service } from '../phase1.ts';
import { WorkspaceStore } from '../workspace.ts';

import {
  GAME_SDK_ALL_GLOBAL_NAMES,
  GAME_SDK_CONFIG,
  createAdsModule,
  createDeviceModule,
  createGameBridge,
  createOpenPaaSAdAdapter,
  installStandardGameBridge,
  type OpenPaaSCloseEvent,
  type OpenPaaSErrorDiagnostic,
  type OpenPaaSErrorEvent,
  type OpenPaaSHostApi,
  type OpenPaaSRewardedVideoAd,
} from '../packages/opengame-sdk/src/index.ts';
import {
  OPENPAAS_ADS_CONFIG_FILE,
  OPENPAAS_BRIDGE_SCRIPT_FILE,
  buildOpenPaaSAdsConfig,
  buildOpenPaaSBridgeScript,
  injectOpenPaaSBridgeHtml,
} from '../shared/game-sdk/index.ts';

function createFakeOpenPaaSRewarded(options: {
  destroyImpl?: () => void | Promise<unknown>;
  keepListenersOnOff?: boolean;
} = {}) {
  const loadListeners = new Set<() => void>();
  const closeListeners = new Set<(res?: OpenPaaSCloseEvent) => void>();
  const errorListeners = new Set<(err?: OpenPaaSErrorEvent) => void>();
  let loadCalls = 0;
  let showCalls = 0;
  let destroyCalls = 0;
  let ssvData: { userId?: string; customData?: string } | null = null;
  const events: string[] = [];

  const ad: OpenPaaSRewardedVideoAd = {
    load() {
      loadCalls += 1;
      events.push('load');
      return Promise.resolve();
    },
    show() {
      showCalls += 1;
      events.push('show');
      return Promise.resolve();
    },
    onLoad(fn) { loadListeners.add(fn); },
    offLoad(fn) { if (!options.keepListenersOnOff) loadListeners.delete(fn); },
    onClose(fn) { closeListeners.add(fn); },
    offClose(fn) { if (!options.keepListenersOnOff) closeListeners.delete(fn); },
    onError(fn) { errorListeners.add(fn); },
    offError(fn) { if (!options.keepListenersOnOff) errorListeners.delete(fn); },
    setServerSideVerificationData(data) { ssvData = data; },
    destroy() {
      destroyCalls += 1;
      events.push('destroy');
      return options.destroyImpl?.();
    },
  };

  return {
    ad,
    get loadCalls() { return loadCalls; },
    get showCalls() { return showCalls; },
    get destroyCalls() { return destroyCalls; },
    get ssvData() { return ssvData; },
    get listenerCount() { return loadListeners.size + closeListeners.size + errorListeners.size; },
    events,
    emitLoad() { for (const fn of [...loadListeners]) fn(); },
    emitClose(res?: OpenPaaSCloseEvent) { for (const fn of [...closeListeners]) fn(res); },
    emitError(err?: OpenPaaSErrorEvent) { for (const fn of [...errorListeners]) fn(err); },
  };
}

function createCoreWithAdapter(adapter: ReturnType<typeof createOpenPaaSAdAdapter>, now?: () => number) {
  return createGameBridge(now ? { now } : {}).use(createAdsModule({ adapter }));
}

async function captureUnhandledRejections(run: () => Promise<void>): Promise<unknown[]> {
  const rejections: unknown[] = [];
  const onRejection = (reason: unknown) => {
    rejections.push(reason);
  };
  process.on('unhandledRejection', onRejection);
  try {
    await run();
    await new Promise((resolve) => setTimeout(resolve, 15));
  } finally {
    process.off('unhandledRejection', onRejection);
  }
  return rejections;
}

test('OpenPaaSAdapter uses single-use load->onLoad->show->destroy lifecycle, enforces 10s throttle, and passes SSV data', async () => {
  let clock = 100_000;
  const created: Array<ReturnType<typeof createFakeOpenPaaSRewarded>> = [];
  const sud: OpenPaaSHostApi = {
    createRewardedVideoAd() {
      const fake = createFakeOpenPaaSRewarded();
      created.push(fake);
      return fake.ad;
    },
  };

  const adapter = createOpenPaaSAdAdapter({
    hostApi: sud,
    units: { revive: 'adunit-openpaas-revive' },
    minLoadIntervalMs: 10_000,
    serverSideVerification: (placement) => ({ userId: 'u-42', customData: `slot=${placement}` }),
    now: () => clock,
  });
  const bridge = createCoreWithAdapter(adapter, () => clock);

  // 1. First flight: load -> wait for onLoad -> show -> close(isEnded:true) -> destroy.
  const f1 = bridge.ads.showRewarded('revive');
  await Promise.resolve();
  assert.equal(created.length, 1);
  assert.deepEqual(created[0].events, ['load']);
  assert.equal(created[0].showCalls, 0, 'Must wait for onLoad before show()');
  assert.deepEqual(created[0].ssvData, { userId: 'u-42', customData: 'slot=revive' });

  created[0].emitLoad();
  assert.deepEqual(created[0].events, ['load', 'show']);
  created[0].emitClose({ isEnded: true });
  // Duplicate close must be ignored after destroy/settlement.
  created[0].emitClose({ isEnded: true });

  const r1 = await f1;
  assert.deepEqual(r1, { ok: true, rewarded: true, status: 'rewarded', provider: 'openpaas' });
  assert.equal(created[0].destroyCalls, 1);
  assert.equal(created[0].listenerCount, 0);

  // 2. Within 10s rate-limit window -> unavailable without creating another instance.
  clock += 4_000;
  assert.equal(bridge.ads.isAvailable('revive'), false);
  const throttled = await bridge.ads.showRewarded('revive');
  assert.equal(throttled.status, 'unavailable');
  assert.equal(throttled.code, 'OPENPAAS_COOLDOWN');
  assert.equal(created.length, 1);

  // 3. After 10s -> creates a brand-new single-use instance; early close yields dismissed.
  clock += 6_001;
  assert.equal(bridge.ads.isAvailable('revive'), true);
  const f2 = bridge.ads.showRewarded('revive');
  await Promise.resolve();
  assert.equal(created.length, 2);
  created[1].emitLoad();
  created[1].emitClose({ isEnded: false });
  const r2 = await f2;
  assert.deepEqual(r2, { ok: false, rewarded: false, status: 'dismissed', provider: 'openpaas' });
  assert.equal(created[1].destroyCalls, 1);
});

test('OpenPaaSAdapter classifies -21001/-22001/-22005/-23001/-29001/-10104 errors, preserves message, and lays out banners in logical pixels', async () => {
  let clock = 50_000;
  const diagnostics: OpenPaaSErrorDiagnostic[] = [];
  const bannerStyles: Array<{ left: number; top: number; width: number; height: number }> = [];
  let bannerDestroyed = 0;
  let nextErr: OpenPaaSErrorEvent = { errCode: -22001, errMsg: 'No ad placement matches this adUnitId (raw_code=1004)' };

  const sud: OpenPaaSHostApi = {
    getContainerInfo: () => ({ width: 390, height: 844, pixelRatio: 3 }),
    createRewardedVideoAd() {
      const fake = createFakeOpenPaaSRewarded();
      const origLoad = fake.ad.load;
      fake.ad.load = () => {
        origLoad();
        queueMicrotask(() => fake.emitError(nextErr));
      };
      return fake.ad;
    },
    createInterstitialAd() {
      const fake = createFakeOpenPaaSRewarded();
      return {
        load: () => { fake.ad.load(); queueMicrotask(() => fake.emitLoad()); },
        show: () => { fake.ad.show(); queueMicrotask(() => fake.emitClose()); },
        onLoad: (fn) => fake.ad.onLoad(fn),
        offLoad: (fn) => fake.ad.offLoad?.(fn),
        onClose: (fn) => fake.ad.onClose(() => fn()),
        offClose: (fn) => fake.ad.offClose?.(fn),
        onError: (fn) => fake.ad.onError(fn),
        offError: (fn) => fake.ad.offError?.(fn),
        destroy: () => fake.ad.destroy?.(),
      };
    },
    createBannerAd(params) {
      bannerStyles.push(params.style);
      return {
        show: () => Promise.resolve(),
        hide: () => {},
        onError: () => {},
        offError: () => {},
        destroy: () => { bannerDestroyed += 1; },
      };
    },
  };

  const adapter = createOpenPaaSAdAdapter({
    hostApi: sud,
    units: { revive: 'adunit-r1', stage_clear: 'adunit-i1', bottom_bar: 'adunit-b1' },
    minLoadIntervalMs: 0,
    errorCooldownMs: 10_000,
    onErrorDiagnostic: (diag) => diagnostics.push(diag),
    now: () => clock,
  });
  const bridge = createCoreWithAdapter(adapter, () => clock);

  // -22001 maps to unavailable + preserves full errMsg on both AdResult.message and diagnostics + triggers cooldown.
  const e1 = await bridge.ads.showRewarded('revive');
  assert.deepEqual(e1, {
    ok: false,
    rewarded: false,
    status: 'unavailable',
    provider: 'openpaas',
    code: 'OPENPAAS_22001',
    message: 'No ad placement matches this adUnitId (raw_code=1004)',
  });
  assert.equal(diagnostics.length, 1);
  assert.match(diagnostics[0].errMsg ?? '', /No ad placement matches/);
  assert.equal(bridge.ads.isAvailable('revive'), false);

  // After cooldown, -22005 maps to error with cooldown.
  clock += 10_001;
  nextErr = { errCode: -22005, errMsg: 'config request rejected' };
  const e2 = await bridge.ads.showRewarded('revive');
  assert.deepEqual(e2, {
    ok: false,
    rewarded: false,
    status: 'error',
    provider: 'openpaas',
    code: 'OPENPAAS_22005',
    message: 'config request rejected',
  });
  assert.equal(bridge.ads.isAvailable('revive'), false);

  // iOS HelloPinK -10104 (including numeric string form) preserves code + message without cooldown.
  clock += 10_001;
  nextErr = { errCode: '-10104', errMsg: 'ad delegate not available' };
  const e3 = await bridge.ads.showRewarded('revive');
  assert.deepEqual(e3, {
    ok: false,
    rewarded: false,
    status: 'error',
    provider: 'openpaas',
    code: 'OPENPAAS_10104',
    message: 'ad delegate not available',
  });
  assert.equal(bridge.ads.isAvailable('revive'), true);

  // -21001 rate-limit maps to unavailable + cooldown.
  nextErr = { errCode: -21001, errMsg: 'load called too frequently (10s limit)' };
  const e4 = await bridge.ads.showRewarded('revive');
  assert.equal(e4.status, 'unavailable');
  assert.equal(e4.code, 'OPENPAAS_21001');
  assert.equal(bridge.ads.isAvailable('revive'), false);

  // Interstitial completes cleanly.
  const iRes = await bridge.ads.showInterstitial('stage_clear');
  assert.deepEqual(iRes, { ok: true, rewarded: false, status: 'completed', provider: 'openpaas' });

  // Banner uses logical pixels directly (no pixelRatio multiplication).
  const bRes = await bridge.ads.showBanner('bottom_bar', { position: 'bottom', width: 320 });
  assert.deepEqual(bRes, { ok: true, rewarded: false, status: 'completed', provider: 'openpaas' });
  assert.deepEqual(bannerStyles[0], { left: 35, top: 784, width: 320, height: 60 });

  bridge.ads.hideBanner('bottom_bar');
  assert.equal(bannerDestroyed, 1);
});

test('OpenPaaSAdapter swallows async rejected and sync throwing destroy()/hide() without unhandled rejections', async () => {
  let destroyCount = 0;
  let hideCount = 0;
  const rejections = await captureUnhandledRejections(async () => {
    const sud: OpenPaaSHostApi = {
      createRewardedVideoAd() {
        const fake = createFakeOpenPaaSRewarded({
          destroyImpl: () => {
            destroyCount += 1;
            return Promise.reject(new Error('reward video ad destroy unhandled: ad delegate not available'));
          },
        });
        fake.ad.load = () => {
          queueMicrotask(() => fake.emitError({ errCode: -10104, errMsg: 'ad delegate not available' }));
          return Promise.resolve();
        };
        return fake.ad;
      },
      createInterstitialAd() {
        let onLoadCb: (() => void) | undefined;
        let onCloseCb: (() => void) | undefined;
        return {
          onLoad: (fn) => { onLoadCb = fn; },
          onClose: (fn) => { onCloseCb = fn; },
          onError: () => {},
          load: () => { queueMicrotask(() => onLoadCb?.()); },
          show: () => { queueMicrotask(() => onCloseCb?.()); },
          destroy: () => {
            destroyCount += 1;
            // Custom thenable without .catch()
            return {
              then: (_res: unknown, rej?: (reason: unknown) => void) => {
                rej?.(new Error('interstitial destroy thenable rejected'));
              },
            } as unknown as Promise<unknown>;
          },
        };
      },
      createBannerAd() {
        return {
          show: () => Promise.resolve(),
          hide: () => {
            hideCount += 1;
            return Promise.reject(new Error('banner hide unhandled'));
          },
          destroy: () => {
            destroyCount += 1;
            return Promise.reject(new Error('banner destroy unhandled'));
          },
        };
      },
    };

    const adapter = createOpenPaaSAdAdapter({
      hostApi: sud,
      defaultRewardedUnitId: 'u-r',
      defaultInterstitialUnitId: 'u-i',
      defaultBannerUnitId: 'u-b',
      minLoadIntervalMs: 0,
      errorCooldownMs: 0,
    });
    const bridge = createCoreWithAdapter(adapter);

    const r = await bridge.ads.showRewarded('revive');
    assert.equal(r.code, 'OPENPAAS_10104');
    assert.equal(r.message, 'ad delegate not available');

    const i = await bridge.ads.showInterstitial('stage_clear');
    assert.equal(i.status, 'completed');

    const b = await bridge.ads.showBanner('footer');
    assert.equal(b.status, 'completed');
    bridge.ads.hideBanner('footer');
    bridge.dispose();

    // Synchronous throwing destroy() must also be swallowed cleanly.
    const syncAdapter = createOpenPaaSAdAdapter({
      hostApi: {
        createRewardedVideoAd() {
          const fake = createFakeOpenPaaSRewarded({
            destroyImpl: () => {
              destroyCount += 1;
              throw new Error('sync destroy threw');
            },
          });
          fake.ad.load = () => {
            queueMicrotask(() => fake.emitError({ errCode: -29001, errMsg: 'internal error' }));
          };
          return fake.ad;
        },
      },
      defaultRewardedUnitId: 'u-r-sync',
      minLoadIntervalMs: 0,
    });
    const syncBridge = createCoreWithAdapter(syncAdapter);
    const rSync = await syncBridge.ads.showRewarded('revive');
    assert.equal(rSync.code, 'OPENPAAS_29001');
    syncBridge.dispose();
  });

  assert.equal(destroyCount, 4);
  assert.equal(hideCount, 1);
  assert.deepEqual(rejections, []);
});

test('OpenPaaSAdapter deduplicates repeated onError callbacks in a single load/show cycle and preserves banner error codes', async () => {
  const diagnostics: OpenPaaSErrorDiagnostic[] = [];

  // 1. Rewarded: host does not detach listeners on offError, fires onError twice AND rejects load().
  const fakeRewarded = createFakeOpenPaaSRewarded({ keepListenersOnOff: true });
  fakeRewarded.ad.load = () => {
    fakeRewarded.emitError({ errCode: -10104, errMsg: 'ad delegate not available' });
    fakeRewarded.emitError({ errCode: -10104, errMsg: 'ad delegate not available' });
    return Promise.reject({ errCode: -10104, errMsg: 'ad delegate not available' });
  };

  // 2. Banner with onLoad: show() emits duplicate onError(-23001) and rejects generically.
  let bannerLoadCb: (() => void) | undefined;
  let bannerErrCb: ((err?: OpenPaaSErrorEvent) => void) | undefined;
  let bannerMode: 'with-onload' | 'no-onload' = 'with-onload';
  let bannerDestroyCalls = 0;
  let bannerOnLoadShowCalls = 0;

  const adapter = createOpenPaaSAdAdapter({
    minLoadIntervalMs: 0,
    errorCooldownMs: 0,
    defaultRewardedUnitId: 'u-r',
    defaultBannerUnitId: 'u-b',
    onErrorDiagnostic: (d) => diagnostics.push(d),
    hostApi: {
      createRewardedVideoAd: () => fakeRewarded.ad,
      createBannerAd: () => {
        if (bannerMode === 'with-onload') {
          return {
            onLoad: (cb) => { bannerLoadCb = cb; },
            onError: (cb) => { bannerErrCb = cb; },
            show: () => {
              bannerOnLoadShowCalls += 1;
              bannerErrCb?.({ errCode: -23001, errMsg: 'banner delegate missing' });
              bannerErrCb?.({ errCode: -23001, errMsg: 'banner delegate missing' });
              return Promise.reject(new Error('generic show failed'));
            },
            hide: () => {},
            destroy: () => { bannerDestroyCalls += 1; },
          };
        }
        return {
          onError: (cb) => { bannerErrCb = cb; },
          show: async () => {
            bannerErrCb?.({ errCode: -22001, errMsg: 'banner no fill' });
            bannerErrCb?.({ errCode: -22001, errMsg: 'banner no fill' });
            throw new Error('generic banner reject without errCode');
          },
          hide: () => {},
          destroy: () => { bannerDestroyCalls += 1; },
        };
      },
    },
  });
  const bridge = createCoreWithAdapter(adapter);

  const rRes = await bridge.ads.showRewarded('revive');
  assert.equal(rRes.code, 'OPENPAAS_10104');
  // Late duplicate emission after settlement must also be ignored.
  fakeRewarded.emitError({ errCode: -10104, errMsg: 'late duplicate' });
  assert.equal(diagnostics.filter((d) => d.kind === 'rewarded').length, 1);

  // Banner with onLoad: duplicate onLoad only invokes show() once, keeps OPENPAAS_23001, and reports once.
  const b1Promise = bridge.ads.showBanner('footer');
  bannerLoadCb?.();
  bannerLoadCb?.();
  const b1 = await b1Promise;
  assert.equal(bannerOnLoadShowCalls, 1);
  assert.equal(b1.status, 'unavailable');
  assert.equal(b1.code, 'OPENPAAS_23001');
  assert.equal(b1.message, 'banner delegate missing');
  assert.equal(diagnostics.filter((d) => d.kind === 'banner').length, 1);
  assert.equal(bannerDestroyCalls, 1);

  // Banner without onLoad: preserves numeric errCode from onError when show() rejects generically, and deduplicates diagnostics.
  bannerMode = 'no-onload';
  const b2 = await bridge.ads.showBanner('footer');
  assert.equal(b2.status, 'unavailable');
  assert.equal(b2.code, 'OPENPAAS_22001');
  assert.equal(b2.message, 'banner no fill');
  assert.equal(diagnostics.filter((d) => d.kind === 'banner').length, 2);
  assert.equal(bannerDestroyCalls, 2);
});

test('OpenPaaS banner reads containerWidth/containerHeight, normalizes physical pixels, waits for onLoad, and cancels on hideBanner', async () => {
  const styles: Array<{ left: number; top: number; width: number; height: number }> = [];
  const order: string[] = [];
  let loadCb: (() => void) | undefined;
  let errorCb: ((e: { errCode: number; errMsg?: string }) => void) | undefined;
  let destroyed = 0;

  const globalScope: Record<string, unknown> = {};
  const adapter = createOpenPaaSAdAdapter({
    minLoadIntervalMs: 0,
    errorCooldownMs: 0,
    defaultBannerUnitId: 'adunit-ban-1',
    globalScope,
    hostApi: {
      getContainerInfo: () => (
        globalScope.__OM_OPENPAAS_SCREEN_PX__
          ? { containerWidth: 1170, containerHeight: 2532, pixelRatio: 3 }
          : { containerWidth: 412, containerHeight: 915, pixelRatio: 3 }
      ),
      createBannerAd: ({ style }) => {
        styles.push(style);
        return {
          onLoad: (cb) => { loadCb = cb; order.push('onLoad:bound'); },
          offLoad: () => { order.push('offLoad'); },
          onError: (cb) => { errorCb = cb; },
          offError: () => {},
          show: () => { order.push('show'); return Promise.resolve(); },
          hide: () => { order.push('hide'); },
          destroy: () => { destroyed += 1; },
        };
      },
    },
  });
  const bridge = createCoreWithAdapter(adapter);

  const p1 = bridge.ads.showBanner('bottom_bar', { position: 'bottom', width: 320 });
  assert.deepEqual(styles[0], { left: 46, top: 855, width: 320, height: 60 });
  assert.deepEqual(order, ['onLoad:bound']); // show() must not run before onLoad.
  loadCb?.();
  const r1 = await p1;
  assert.deepEqual(r1, { ok: true, rewarded: false, status: 'completed', provider: 'openpaas' });
  assert.ok(order.includes('show'));

  // Error before onLoad must settle with OPENPAAS_22001 (not OPENPAAS_BANNER_DISMISSED) and destroy banner instance.
  const p2 = bridge.ads.showBanner('bottom_bar', { position: 'top' });
  errorCb?.({ errCode: -22001, errMsg: 'no banner unit' });
  const r2 = await p2;
  assert.equal(r2.status, 'unavailable');
  assert.equal(r2.code, 'OPENPAAS_22001');
  assert.equal(r2.message, 'no banner unit');
  assert.ok(destroyed >= 2);

  // hideBanner while waiting for onLoad immediately settles with OPENPAAS_BANNER_DISMISSED.
  globalScope.__OM_OPENPAAS_SCREEN_PX__ = { width: 1170, height: 2532 };
  const p3 = bridge.ads.showBanner('bottom_bar', { position: 'bottom', width: 320 });
  // Physical 1170x2532 @3x normalized to logical 390x844.
  assert.deepEqual(styles[2], { left: 35, top: 784, width: 320, height: 60 });
  bridge.ads.hideBanner('bottom_bar');
  const r3 = await p3;
  assert.equal(r3.status, 'unavailable');
  assert.equal(r3.code, 'OPENPAAS_BANNER_DISMISSED');
});

test('OpenPaaS export bridge mounts OpenDesignGameSDK and mirrors all legacyGlobalAliases to the exact same instance', async () => {
  assert.equal(OPENPAAS_BRIDGE_SCRIPT_FILE, 'openpaas-ads-bridge.js');
  assert.equal(OPENPAAS_ADS_CONFIG_FILE, 'publish/ads-config.json');

  const cfg = buildOpenPaaSAdsConfig({
    placements: [
      { id: 'revive', kind: 'rewarded', label: 'Revive' },
      { id: 'bottom_bar', kind: 'banner', label: 'Banner' },
    ],
    defaultRewardedUnitId: '  adunit-export-r1  ',
    defaultBannerUnitId: 'adunit-export-b1',
  });
  assert.deepEqual(cfg.units, { revive: 'adunit-export-r1', bottom_bar: 'adunit-export-b1' });

  const script = buildOpenPaaSBridgeScript({
    placements: cfg.placements,
    defaultRewardedUnitId: 'adunit-export-r1',
    defaultBannerUnitId: 'adunit-export-b1',
  });
  const html = injectOpenPaaSBridgeHtml('<!doctype html><html><head><title>G</title></head><body></body></html>');
  assert.match(html, /<script data-om-openpaas-bridge="1" src="\.\/openpaas-ads-bridge\.js"><\/script>/);
  assert.equal(injectOpenPaaSBridgeHtml(html), html);

  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
    runScripts: 'dangerously',
    url: 'https://openpaas.example/',
  });
  try {
    const win = dom.window as unknown as Record<string, any>;
    const createdUnits: string[] = [];
    let destroyed = 0;
    let bannerStyle: Record<string, number> | null = null;
    win.sud = {
      getContainerInfo: () => ({ width: 400, height: 700, pixelRatio: 2 }),
      createRewardedVideoAd: (params: { adUnitId: string }) => {
        createdUnits.push(params.adUnitId);
        let onLoadCb: (() => void) | null = null;
        let onCloseCb: ((res?: { isEnded?: boolean }) => void) | null = null;
        return {
          onLoad: (fn: () => void) => { onLoadCb = fn; },
          offLoad: () => { onLoadCb = null; },
          onClose: (fn: (res?: { isEnded?: boolean }) => void) => { onCloseCb = fn; },
          offClose: () => { onCloseCb = null; },
          onError: () => {},
          offError: () => {},
          load: () => { queueMicrotask(() => onLoadCb?.()); },
          show: () => { queueMicrotask(() => onCloseCb?.({ isEnded: true })); },
          destroy: () => { destroyed += 1; },
        };
      },
      createBannerAd: (params: { adUnitId: string; style: Record<string, number> }) => {
        bannerStyle = params.style;
        return { show: () => Promise.resolve(), hide: () => {}, destroy: () => {} };
      },
    };
    dom.window.eval(script);

    const primary = win[GAME_SDK_CONFIG.globalName];
    assert.ok(primary && typeof primary === 'object');
    for (const alias of GAME_SDK_ALL_GLOBAL_NAMES) {
      assert.strictEqual(win[alias], primary, `Expected window.${alias} === window.${GAME_SDK_CONFIG.globalName}`);
    }
    assert.equal(primary.env.host, 'openpaas');
    assert.equal(primary.ads.provider, 'openpaas');
    assert.equal(primary.has('ads'), true);
    assert.equal(primary.ads.isAvailable('revive'), true);

    // installStandardGameBridge reuses the preinstalled openpaas bridge ads module.
    const wrapped = installStandardGameBridge({ globalScope: win });
    assert.strictEqual(wrapped.ads, primary.ads);

    const res = await primary.ads.showRewarded('revive');
    assert.equal(res.ok, true);
    assert.equal(res.rewarded, true);
    assert.equal(res.status, 'rewarded');
    assert.deepEqual(createdUnits, ['adunit-export-r1']);
    assert.equal(destroyed, 1);

    const throttled = await primary.ads.showRewarded('revive');
    assert.equal(throttled.status, 'unavailable');
    assert.equal(throttled.code, 'OPENPAAS_COOLDOWN');
    assert.equal(createdUnits.length, 1);

    const bRes = await primary.ads.showBanner('bottom_bar', { position: 'bottom', width: 320 });
    assert.equal(bRes.ok, true);
    assert.deepEqual(JSON.parse(JSON.stringify(bannerStyle)), { left: 40, top: 640, width: 320, height: 60 });
  } finally {
    dom.window.close();
  }
});

test('OpenPaaS export bridge swallows async rejected destroy(), deduplicates onError, hardens null instances, LIFO pause/audio, cooldown, and scriptPath XSS', async () => {
  assert.throws(() => injectOpenPaaSBridgeHtml('<html><head></head></html>', ''));
  assert.throws(() => injectOpenPaaSBridgeHtml('<html><head></head></html>', 'javascript:alert(1)'));
  const escapedHtml = injectOpenPaaSBridgeHtml('<html><head></head></html>', './bridge"x.js');
  assert.match(escapedHtml, /src="\.\/bridge&quot;x\.js"/);

  // Premature onClose before show() in adapter is ignored (no reward smuggling).
  let prematureCloseHandler: ((res?: { isEnded?: boolean }) => void) | null = null;
  let loadHandler: (() => void) | null = null;
  let returnNull = true;
  const host: OpenPaaSHostApi = {
    createRewardedVideoAd: () => {
      if (returnNull) return null as unknown as OpenPaaSRewardedVideoAd;
      return {
        onLoad: (fn) => { loadHandler = fn; },
        offLoad: () => {},
        onClose: (fn) => { prematureCloseHandler = fn; },
        offClose: () => {},
        onError: () => {},
        offError: () => {},
        load: () => {
          queueMicrotask(() => {
            prematureCloseHandler?.({ isEnded: true });
            loadHandler?.();
          });
        },
        show: () => {
          queueMicrotask(() => prematureCloseHandler?.({ isEnded: false }));
        },
        destroy: () => {},
      };
    },
  };
  const core = createCoreWithAdapter(
    createOpenPaaSAdAdapter({ hostApi: host, defaultRewardedUnitId: 'u-1', minLoadIntervalMs: 0 }),
  );
  assert.equal((await core.ads.showRewarded('revive')).status, 'error');
  returnNull = false;
  const realRes = await core.ads.showRewarded('revive');
  assert.equal(realRes.rewarded, false);
  assert.equal(realRes.status, 'dismissed');

  // Inline bridge checks in a pure DOM-less VM context (like iOS HelloPinK Runtime 3 JSC).
  const script = buildOpenPaaSBridgeScript({
    placements: [
      { id: 'revive', kind: 'rewarded', label: 'Revive' },
      { id: 'stage_clear', kind: 'interstitial', label: 'Stage', minIntervalSec: 60 },
      { id: 'footer', kind: 'banner', label: 'Footer' },
    ],
    defaultRewardedUnitId: 'adunit-r',
    defaultInterstitialUnitId: 'adunit-i',
    defaultBannerUnitId: 'adunit-b',
    minLoadIntervalMs: 0,
    errorCooldownMs: 0,
  });

  const rejections = await captureUnhandledRejections(async () => {
    const audioOps: string[] = [];
    const lifecycleOrder: string[] = [];
    const adEvents: Array<{ type: string; kind: string; code?: string }> = [];
    let rewardedAttempt = 0;
    const sandbox: Record<string, unknown> = {
      console,
      Math, Number, String, Boolean, Array, Object, Date, JSON, Error, RegExp, Set, Promise, isFinite,
      setTimeout, clearTimeout,
      __OM_AUDIO_GUARD_CTRL__: {
        acquireMute: (src: string) => audioOps.push(`acquire:${src}`),
        releaseMute: (src: string) => audioOps.push(`release:${src}`),
      },
      sud: {
        createRewardedVideoAd: () => {
          rewardedAttempt += 1;
          if (rewardedAttempt === 1) return null;
          let errCb: ((e: unknown) => void) | null = null;
          return {
            onLoad: () => {},
            onClose: () => {},
            onError: (fn: (e: unknown) => void) => { errCb = fn; },
            load: () => {
              errCb?.({ errCode: -10104, errMsg: 'ad delegate not available' });
              errCb?.({ errCode: -10104, errMsg: 'ad delegate not available' });
              return Promise.reject({ errCode: -10104, errMsg: 'ad delegate not available' });
            },
            show: () => {},
            destroy: () => Promise.reject(new Error('reward video ad destroy unhandled: ad delegate not available')),
          };
        },
        createInterstitialAd: () => {
          let onL: (() => void) | null = null;
          let onC: (() => void) | null = null;
          return {
            onLoad: (fn: () => void) => { onL = fn; },
            offLoad: () => {},
            onClose: (fn: () => void) => { onC = fn; },
            offClose: () => {},
            onError: () => {},
            offError: () => {},
            load: () => { queueMicrotask(() => { onC?.(); onL?.(); }); },
            show: () => { queueMicrotask(() => onC?.()); },
            destroy: () => Promise.reject(new Error('interstitial destroy rejected')),
          };
        },
        createBannerAd: () => {
          let onErr: ((e: unknown) => void) | null = null;
          return {
            onLoad: () => {
              queueMicrotask(() => {
                onErr?.({ errCode: -22001, errMsg: 'banner unavailable' });
                onErr?.({ errCode: -22001, errMsg: 'banner unavailable' });
              });
            },
            onError: (fn: (e: unknown) => void) => { onErr = fn; },
            show: () => Promise.resolve(),
            hide: () => Promise.reject(new Error('banner hide rejected')),
            destroy: () => Promise.reject(new Error('banner destroy rejected')),
          };
        },
      },
    };
    sandbox.globalThis = sandbox;
    vm.runInContext(script, vm.createContext(sandbox));
    const sdk = sandbox[GAME_SDK_CONFIG.globalName] as Record<string, any>;
    for (const name of GAME_SDK_ALL_GLOBAL_NAMES) {
      assert.strictEqual(sandbox[name], sdk);
    }
    sdk.ads.onEvent((ev: { type: string; kind: string; code?: string }) => {
      adEvents.push({ type: ev.type, kind: ev.kind, code: ev.code });
    });
    sdk.ads.setPauseHandler({
      onPause: () => lifecycleOrder.push('global:pause'),
      onResume: () => lifecycleOrder.push('global:resume'),
    });

    // 1. Null rewarded instance releases mutex, audio mute, and LIFO pause handlers.
    const rNull = await sdk.ads.showRewarded('revive', {
      onPause: () => lifecycleOrder.push('call:pause'),
      onResume: () => lifecycleOrder.push('call:resume'),
    });
    assert.equal(rNull.status, 'error');
    assert.deepEqual(audioOps, ['acquire:ads', 'release:ads']);
    assert.deepEqual(lifecycleOrder, ['global:pause', 'call:pause', 'call:resume', 'global:resume']);

    // 2. Duplicate onError + rejected load() emits only one error event and swallows async destroy() rejection.
    const rErr = await sdk.ads.showRewarded('revive');
    assert.equal(rErr.code, 'OPENPAAS_10104');
    assert.equal(rErr.message, 'ad delegate not available');
    assert.equal(
      adEvents.filter((e) => e.kind === 'rewarded' && e.type === 'error' && e.code === 'OPENPAAS_10104').length,
      1,
    );

    // 3. Interstitial completes and enforces minIntervalSec cooldown status.
    const i1 = await sdk.ads.showInterstitial('stage_clear');
    assert.equal(i1.ok, true);
    assert.equal(i1.status, 'completed');
    const i2 = await sdk.ads.showInterstitial('stage_clear');
    assert.equal(i2.status, 'cooldown');
    assert.equal(i2.code, 'COOLDOWN_ACTIVE');

    // 4. Banner preserves OPENPAAS_22001 (not shadowed by OPENPAAS_BANNER_DISMISSED) and deduplicates onError.
    const bErr = await sdk.ads.showBanner('footer');
    assert.equal(bErr.status, 'unavailable');
    assert.equal(bErr.code, 'OPENPAAS_22001');
    assert.equal(bErr.message, 'banner unavailable');
    assert.equal(adEvents.filter((e) => e.kind === 'banner' && e.type === 'unavailable').length, 1);
  });

  assert.deepEqual(rejections, []);
});

test('Device module normalizes 3x physical-pixel OpenPaaS viewports without disturbing logical hosts or tablets', () => {
  // 1. iPhone 3x returning physical pixels (observed on iOS HelloPinK Runtime 3)
  const physScope: Record<string, unknown> = {
    __OM_OPENPAAS_SCREEN_PX__: { width: 1179, height: 2556 },
    sud: {
      getWindowInfo: () => ({
        windowWidth: 1179,
        windowHeight: 2556,
        pixelRatio: 3,
        safeArea: { top: 177, left: 0, right: 1179, bottom: 2454 },
      }),
      getMenuButtonBoundingClientRect: () => ({ top: 165, left: 879, width: 261, height: 96, right: 1140, bottom: 261 }),
    },
  };
  const physVp = createGameBridge({ globalScope: physScope }).use(createDeviceModule()).device.getViewport();
  assert.equal(physVp.width, 393);
  assert.equal(physVp.height, 852);
  assert.equal(physVp.pixelRatio, 3);
  assert.equal(physVp.safeArea.top, 87);
  assert.equal(physVp.safeArea.bottom, 34);
  assert.equal(physVp.menuButton?.bottom, 87);

  // 2. Host flattens pixelRatio to 1 while reporting 3x capsule & window
  const flatDprScope: Record<string, unknown> = {
    sud: {
      getSystemInfoSync: () => ({ windowWidth: 1179, windowHeight: 2556, pixelRatio: 1 }),
      getMenuButtonBoundingClientRect: () => ({ top: 165, left: 879, width: 261, height: 96, right: 1140, bottom: 261 }),
    },
  };
  const flatVp = createGameBridge({ globalScope: flatDprScope }).use(createDeviceModule()).device.getViewport();
  assert.equal(flatVp.width, 393);
  assert.equal(flatVp.height, 852);
  assert.equal(flatVp.pixelRatio, 3);
  assert.equal(flatVp.safeArea.top, 87);

  // 3. Logical getContainerInfo() is preferred over deprecated physical getSystemInfoSync()
  const mixedScope: Record<string, unknown> = {
    sud: {
      getContainerInfo: () => ({ containerWidth: 390, containerHeight: 844, pixelRatio: 3 }),
      getSystemInfoSync: () => ({
        windowWidth: 1170,
        windowHeight: 2532,
        pixelRatio: 3,
        safeArea: { top: 141, left: 0, right: 1170, bottom: 2430 },
      }),
      getMenuButtonBoundingClientRect: () => ({ top: 165, left: 879, width: 261, height: 96, right: 1140, bottom: 261 }),
    },
  };
  const mixedVp = createGameBridge({ globalScope: mixedScope }).use(createDeviceModule()).device.getViewport();
  assert.equal(mixedVp.width, 390);
  assert.equal(mixedVp.height, 844);
  assert.equal(mixedVp.safeArea.top, 87);
  assert.equal(mixedVp.safeArea.bottom, 34);

  // 4. Compliant logical iPad Pro stays untouched
  const ipadScope: Record<string, unknown> = {
    __OM_OPENPAAS_SCREEN_PX__: { width: 2048, height: 2732 },
    sud: {
      getWindowInfo: () => ({ windowWidth: 1024, windowHeight: 1366, pixelRatio: 2 }),
      getMenuButtonBoundingClientRect: () => ({ top: 28, left: 920, width: 87, height: 32, right: 1007, bottom: 60 }),
    },
  };
  const ipadVp = createGameBridge({ globalScope: ipadScope }).use(createDeviceModule()).device.getViewport();
  assert.equal(ipadVp.width, 1024);
  assert.equal(ipadVp.height, 1366);
  assert.equal(ipadVp.safeArea.top, 60);
});

test('OpenPaaS export bridge emits valid ES5 and transparently presents 2D canvases over WebGL with 3x logical scaling', () => {
  const script = buildOpenPaaSBridgeScript({ defaultRewardedUnitId: 'adunit-test' });
  assert.doesNotThrow(() => {
    parseAcorn(script, { ecmaVersion: 5, sourceType: 'script' });
  });

  function makeMockGl(uploadKind: 'texCanvas' | 'getData' | 'texElem' | 'imgData' | 'none') {
    let lastErr = 0;
    const stats = { clears: 0, draws: 0, uploads: 0, flushes: 0 };
    const gl: Record<string, unknown> = {
      NO_ERROR: 0,
      VERTEX_SHADER: 35633,
      FRAGMENT_SHADER: 35632,
      COMPILE_STATUS: 35713,
      LINK_STATUS: 35714,
      COLOR_BUFFER_BIT: 16384,
      ARRAY_BUFFER: 34962,
      STATIC_DRAW: 35044,
      STREAM_DRAW: 35040,
      TEXTURE0: 33984,
      TEXTURE_2D: 3553,
      TEXTURE_WRAP_S: 10242,
      TEXTURE_WRAP_T: 10243,
      TEXTURE_MIN_FILTER: 10241,
      TEXTURE_MAG_FILTER: 10240,
      CLAMP_TO_EDGE: 33071,
      LINEAR: 9729,
      RGBA: 6408,
      UNSIGNED_BYTE: 5121,
      FLOAT: 5126,
      TRIANGLES: 4,
      DEPTH_TEST: 2929,
      STENCIL_TEST: 2960,
      SCISSOR_TEST: 3089,
      CULL_FACE: 2884,
      BLEND: 3042,
      drawingBufferWidth: 1179,
      drawingBufferHeight: 2556,
      getError: () => { const e = lastErr; lastErr = 0; return e; },
      viewport() {},
      clearColor() {},
      clear: () => { stats.clears += 1; },
      flush: () => { stats.flushes += 1; },
      disable() {},
      createShader: () => ({}),
      shaderSource() {},
      compileShader() {},
      getShaderParameter: () => true,
      createProgram: () => ({}),
      attachShader() {},
      linkProgram() {},
      getProgramParameter: () => true,
      useProgram() {},
      getAttribLocation: () => 0,
      getUniformLocation: () => ({}),
      uniform1i() {},
      uniform4f() {},
      createBuffer: () => ({}),
      bindBuffer() {},
      bufferData() {},
      enableVertexAttribArray() {},
      vertexAttribPointer() {},
      createTexture: () => ({}),
      activeTexture() {},
      bindTexture() {},
      texParameteri() {},
      drawArrays: () => { stats.draws += 1; },
      texImage2D: (...args: unknown[]) => {
        if (uploadKind === 'texElem' && args.length === 6) { stats.uploads += 1; return; }
        if ((uploadKind === 'getData' || uploadKind === 'imgData') && args.length === 9) { stats.uploads += 1; return; }
        lastErr = 1282;
      },
      texSubImage2D: (...args: unknown[]) => {
        if ((uploadKind === 'getData' || uploadKind === 'imgData') && args.length === 9) { stats.uploads += 1; return; }
        lastErr = 1282;
      },
    };
    if (uploadKind === 'texCanvas') {
      gl.texImage2D_canvas = () => { stats.uploads += 1; };
      gl.texSubImage2D_canvas = () => { stats.uploads += 1; };
    }
    return { gl, stats };
  }

  for (const uploadKind of ['texCanvas', 'getData', 'texElem', 'imgData', 'none'] as const) {
    const rafQueue: Array<(ts: number) => void> = [];
    const { gl, stats } = makeMockGl(uploadKind);
    let rawCanvasCount = 0;
    const sud = {
      createCanvas() {
        rawCanvasCount += 1;
        if (rawCanvasCount === 1) {
          const screen: Record<string, unknown> = {};
          Object.defineProperty(screen, 'width', {
            get: () => 1179,
            set: () => { throw new Error('Must not mutate WebGL screenCanvas.width'); },
          });
          Object.defineProperty(screen, 'height', {
            get: () => 2556,
            set: () => { throw new Error('Must not mutate WebGL screenCanvas.height'); },
          });
          screen.getContext = (type: string) => (type === 'webgl' ? gl : {});
          return screen;
        }
        const off: Record<string, unknown> = { width: 300, height: 150 };
        off.getContext = (type: string) => {
          if (type !== '2d') return null;
          const ctx2d: Record<string, unknown> = { fillRect() {} };
          if (uploadKind === 'getData') ctx2d._getData = () => new Uint8Array((off.width as number) * (off.height as number) * 4);
          if (uploadKind === 'imgData') ctx2d.getImageData = (_x: number, _y: number, w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) });
          return ctx2d;
        };
        return off;
      },
      getWindowInfo: () => ({ windowWidth: 1179, windowHeight: 2556, pixelRatio: 3 }),
      getMenuButtonBoundingClientRect: () => ({ top: 165, left: 879, width: 261, height: 96, right: 1140, bottom: 261 }),
    };
    const sandbox: Record<string, unknown> = {
      sud,
      console,
      Float32Array,
      Uint8Array,
      Uint8ClampedArray,
      Math, Number, String, Boolean, Array, Object, Date, JSON, Error, RegExp, Set, Promise, isFinite,
      setTimeout, clearTimeout,
      requestAnimationFrame: (cb: (ts: number) => void) => { rafQueue.push(cb); return rafQueue.length; },
    };
    sandbox.globalThis = sandbox;
    const ctxVm = vm.createContext(sandbox);
    vm.runInContext(script, ctxVm);
    vm.runInContext(`
      var c = sud.createCanvas();
      c.width = 786;
      c.height = 1704;
      var ctx = c.getContext('2d');
      requestAnimationFrame(function () { ctx.fillRect(0, 0, 786, 1704); });
    `, ctxVm);
    while (rafQueue.length) rafQueue.shift()!(16);

    const presenter = sandbox.__OM_OPENPAAS_PRESENTER__ as Record<string, any>;
    const sdk = sandbox[GAME_SDK_CONFIG.globalName] as Record<string, any>;
    assert.equal(rawCanvasCount, 2, `${uploadKind}: expected 2 native canvases`);
    assert.equal(presenter.active, true, `${uploadKind}: presenter should be active`);
    assert.equal(presenter.uploadMode, uploadKind);
    assert.ok(stats.clears >= 2 && stats.draws >= 1 && stats.flushes >= 2);
    if (uploadKind !== 'none') assert.ok(stats.uploads >= 2);
    const vp = sdk.device.getViewport();
    assert.equal(vp.width, 393);
    assert.equal(vp.height, 852);
    assert.equal(vp.safeArea.top, 87);
    assert.equal(presenter.getTouchScale(), 3);
    // Presenter getTouchScale reads primary OpenDesignGameSDK even if legacy GameBridge is cleared.
    delete sandbox.GameBridge;
    assert.equal(presenter.getTouchScale(), 3);
  }

  // Native WebGL/3D game passes directly through without allocating a 2nd canvas.
  const { gl: directGl } = makeMockGl('texCanvas');
  let glCanvasCount = 0;
  const glScope: Record<string, unknown> = {
    sud: {
      createCanvas() {
        glCanvasCount += 1;
        return { width: 1179, height: 2556, getContext: (t: string) => (t === 'webgl' ? directGl : null) };
      },
    },
    console, Float32Array, Math, Number, String, Boolean, Array, Object, Date, JSON, Error, RegExp, Set, Promise, isFinite,
    setTimeout, clearTimeout,
  };
  glScope.globalThis = glScope;
  vm.runInContext(script, vm.createContext(glScope));
  assert.equal((glScope.sud as any).createCanvas().getContext('webgl'), directGl);
  assert.equal(glCanvasCount, 1);
  assert.equal((glScope.__OM_OPENPAAS_PRESENTER__ as any).active, false);

  // Frozen native `sud` object does not throw; explicit helper still mounts the presenter.
  const { gl: frozenGl } = makeMockGl('texCanvas');
  let frozenCount = 0;
  const frozenSud = Object.freeze({
    createCanvas() {
      frozenCount += 1;
      return frozenCount === 1
        ? { width: 750, height: 1334, getContext: (t: string) => (t === 'webgl' ? frozenGl : null) }
        : { width: 375, height: 667, getContext: (t: string) => (t === '2d' ? { fillRect() {} } : null) };
    },
  });
  const frozenScope: Record<string, unknown> = {
    sud: frozenSud,
    console, Float32Array, Math, Number, String, Boolean, Array, Object, Date, JSON, Error, RegExp, Set, Promise, isFinite,
    setTimeout, clearTimeout,
  };
  frozenScope.globalThis = frozenScope;
  vm.runInContext(script, vm.createContext(frozenScope));
  const frozenPresenter = frozenScope.__OM_OPENPAAS_PRESENTER__ as any;
  assert.equal(frozenPresenter.patched, false);
  assert.ok(frozenPresenter.createCanvas().getContext('2d'));
  assert.equal(frozenPresenter.active, true);

  // Pure-2D mock host (no WebGL) falls back cleanly to direct2d.
  let mock2dCount = 0;
  const mock2dScope: Record<string, unknown> = {
    sud: {
      createCanvas() {
        mock2dCount += 1;
        return { width: 390, height: 844, getContext: (t: string) => (t === '2d' ? { fillRect() {} } : null) };
      },
    },
    console, Float32Array, Math, Number, String, Boolean, Array, Object, Date, JSON, Error, RegExp, Set, Promise, isFinite,
    setTimeout, clearTimeout,
  };
  mock2dScope.globalThis = mock2dScope;
  vm.runInContext(script, vm.createContext(mock2dScope));
  assert.ok((mock2dScope.sud as any).createCanvas().getContext('2d'));
  assert.equal(mock2dCount, 1);
  assert.equal((mock2dScope.__OM_OPENPAAS_PRESENTER__ as any).active, false);
});

test('OpenPaaS presenter allows webgl2->webgl1 fallback and wraps host rAF even when sharing global rAF function', () => {
  const script = buildOpenPaaSBridgeScript({ defaultRewardedUnitId: 'adunit-test' });

  // 1. Failed webgl2 probe must leave mode pending so webgl1 fallback succeeds and resize protection activates after acquisition.
  let widthWrites = 0;
  const webgl1Ctx = { clear() {}, drawingBufferWidth: 1179, drawingBufferHeight: 2556 };
  const glCalls: string[] = [];
  const fallbackScope: Record<string, unknown> = {
    sud: {
      createCanvas() {
        const canvas: Record<string, unknown> = {
          getContext(type: string) {
            glCalls.push(type);
            return type === 'webgl' ? webgl1Ctx : null;
          },
        };
        Object.defineProperty(canvas, 'width', {
          get: () => 1179,
          set: () => { widthWrites += 1; },
        });
        Object.defineProperty(canvas, 'height', {
          get: () => 2556,
          set: () => {},
        });
        return canvas;
      },
    },
    console, Float32Array, Math, Number, String, Boolean, Array, Object, Date, JSON, Error, RegExp, Set, Promise, isFinite,
    setTimeout, clearTimeout,
  };
  fallbackScope.globalThis = fallbackScope;
  vm.runInContext(script, vm.createContext(fallbackScope));
  const c = (fallbackScope.sud as any).createCanvas();
  assert.equal(c.getContext('webgl2'), null);
  assert.strictEqual(c.getContext('webgl'), webgl1Ctx);
  assert.strictEqual(c.getContext('webgl'), webgl1Ctx);
  assert.equal(c.getContext('webgl2'), null);
  assert.deepEqual(glCalls, ['webgl2', 'webgl']);
  c.width = 500;
  assert.equal(widthWrites, 0, 'Resize writes must be ignored after WebGL context acquisition');

  // 2. Shared requestAnimationFrame reference on both globalThis and sud must wrap both and preserve receiver.
  const receivers: unknown[] = [];
  const queued: Array<(ts: number) => void> = [];
  function sharedRaf(this: unknown, cb: (ts: number) => void) {
    receivers.push(this);
    queued.push(cb);
    return queued.length;
  }
  let rawCount = 0;
  let flushCount = 0;
  const gl = {
    NO_ERROR: 0, VERTEX_SHADER: 35633, FRAGMENT_SHADER: 35632, COMPILE_STATUS: 35713, LINK_STATUS: 35714,
    COLOR_BUFFER_BIT: 16384, ARRAY_BUFFER: 34962, STATIC_DRAW: 35044, STREAM_DRAW: 35040,
    TEXTURE0: 33984, TEXTURE_2D: 3553, TEXTURE_WRAP_S: 10242, TEXTURE_WRAP_T: 10243,
    TEXTURE_MIN_FILTER: 10241, TEXTURE_MAG_FILTER: 10240, CLAMP_TO_EDGE: 33071, LINEAR: 9729,
    RGBA: 6408, UNSIGNED_BYTE: 5121, FLOAT: 5126, TRIANGLES: 4,
    DEPTH_TEST: 2929, STENCIL_TEST: 2960, SCISSOR_TEST: 3089, CULL_FACE: 2884, BLEND: 3042,
    drawingBufferWidth: 780, drawingBufferHeight: 1688,
    getError: () => 0, viewport() {}, clearColor() {}, clear() {},
    flush: () => { flushCount += 1; }, disable() {},
    createShader: () => ({}), shaderSource() {}, compileShader() {}, getShaderParameter: () => true,
    createProgram: () => ({}), attachShader() {}, linkProgram() {}, getProgramParameter: () => true,
    useProgram() {}, getAttribLocation: () => 0, getUniformLocation: () => ({}),
    uniform1i() {}, uniform4f() {}, createBuffer: () => ({}), bindBuffer() {}, bufferData() {},
    enableVertexAttribArray() {}, vertexAttribPointer() {}, createTexture: () => ({}),
    activeTexture() {}, bindTexture() {}, texParameteri() {}, drawArrays() {},
    texImage2D_canvas() {}, texSubImage2D_canvas() {},
  };
  const sharedSud: Record<string, unknown> = {
    requestAnimationFrame: sharedRaf,
    createCanvas() {
      rawCount += 1;
      if (rawCount === 1) return { width: 780, height: 1688, getContext: (t: string) => (t === 'webgl' ? gl : null) };
      return { width: 390, height: 844, getContext: (t: string) => (t === '2d' ? { fillRect() {} } : null) };
    },
  };
  const sharedScope: Record<string, unknown> = {
    sud: sharedSud,
    requestAnimationFrame: sharedRaf,
    console, Float32Array, Math, Number, String, Boolean, Array, Object, Date, JSON, Error, RegExp, Set, Promise, isFinite,
    setTimeout, clearTimeout,
  };
  sharedScope.globalThis = sharedScope;
  const ctxVm = vm.createContext(sharedScope);
  vm.runInContext(script, ctxVm);
  vm.runInContext(`
    // Cache sud.requestAnimationFrame BEFORE creating canvas or calling getContext('2d').
    var cachedHostRaf = sud.requestAnimationFrame.bind(sud);
    var sc = sud.createCanvas();
    var sctx = sc.getContext('2d');
    cachedHostRaf(function () { sctx.fillRect(0, 0, 10, 10); });
    cachedHostRaf(function () { sctx.fillRect(0, 0, 20, 20); });
    cachedHostRaf(function () { sctx.fillRect(0, 0, 30, 30); });
  `, ctxVm);
  while (queued.length) queued.shift()!(16);
  const presenter = sharedScope.__OM_OPENPAAS_PRESENTER__ as Record<string, any>;
  assert.equal(presenter.active, true);
  assert.equal(presenter.frameCount, 4, 'Expected 1 bootstrap kick + 3 cached host rAF frame blits');
  assert.ok(flushCount >= 5);
  assert.ok(receivers.includes(sharedSud), 'Host rAF wrapper must preserve sud as `this` receiver');
});

test('OpenPaaS presenter flushes buffered canvas dimensions before the WebGL context probe', () => {
  const script = buildOpenPaaSBridgeScript({ defaultRewardedUnitId: 'adunit-test' });

  // Minimal GL stub: enough for initGlPipeline() and the presentation helpers to run.
  function createGlStub() {
    return {
      NO_ERROR: 0, VERTEX_SHADER: 35633, FRAGMENT_SHADER: 35632, COMPILE_STATUS: 35713, LINK_STATUS: 35714,
      COLOR_BUFFER_BIT: 16384, ARRAY_BUFFER: 34962, STATIC_DRAW: 35044, TEXTURE0: 33984, TEXTURE_2D: 3553,
      TEXTURE_WRAP_S: 10242, TEXTURE_WRAP_T: 10243, TEXTURE_MIN_FILTER: 10241, TEXTURE_MAG_FILTER: 10240,
      CLAMP_TO_EDGE: 33071, LINEAR: 9729, RGBA: 6408, UNSIGNED_BYTE: 5121, FLOAT: 5126, TRIANGLES: 4,
      depthFunc() {}, enable() {}, colorMask() {}, disable() {},
      getError: () => 0, viewport() {}, clearColor() {}, clear() {}, flush() {},
      createShader: () => ({}), shaderSource() {}, compileShader() {}, getShaderParameter: () => true,
      createProgram: () => ({}), attachShader() {}, linkProgram() {}, getProgramParameter: () => true,
      useProgram() {}, getAttribLocation: () => 0, getUniformLocation: () => null,
      createBuffer: () => ({}), bindBuffer() {}, bufferData() {},
      createTexture: () => ({}), activeTexture() {}, bindTexture() {}, texParameteri() {},
      uniform1f() {}, uniform1i() {}, uniform4f() {},
      enableVertexAttribArray() {}, vertexAttribPointer() {}, drawArrays() {},
    };
  }

  function makeScope(sud: Record<string, unknown>): Record<string, any> {
    const scope: Record<string, unknown> = {
      sud,
      console, Float32Array, Uint8Array, Uint8ClampedArray,
      Math, Number, String, Boolean, Array, Object, Date, JSON, Error, RegExp, Set, Promise, isFinite,
      setTimeout, clearTimeout,
    };
    scope.globalThis = scope;
    vm.runInContext(script, vm.createContext(scope));
    return scope as Record<string, any>;
  }

  // 1. Buffered width/height must reach the native canvas before getContext('webgl') grabs the context.
  {
    const gl = createGlStub();
    const native: Record<string, unknown> = { width: 1179, height: 2556 };
    native.getContext = (type: string) => (type === 'webgl' ? gl : null);
    const scope = makeScope({ createCanvas: () => native });
    const c = scope.sud.createCanvas();
    c.width = 786;
    c.height = 1704;
    assert.strictEqual(c.getContext('webgl'), gl);
    assert.equal(native.width, 786, 'buffered width must be flushed before the WebGL probe');
    assert.equal(native.height, 1704, 'buffered height must be flushed before the WebGL probe');
    assert.equal(c.width, 786);
    assert.equal(c.height, 1704);
    c.width = 1000;
    c.height = 1000;
    assert.equal(native.width, 786, 'post-acquisition width writes stay ignored in webgl mode');
    assert.equal(native.height, 1704, 'post-acquisition height writes stay ignored in webgl mode');
    assert.equal(c.width, 786);
    assert.equal(c.height, 1704);
  }

  // 2. A failed webgl2 probe keeps the buffered size so the webgl fallback still flushes it.
  {
    const gl = createGlStub();
    const native: Record<string, unknown> = { width: 1179, height: 2556 };
    native.getContext = (type: string) => (type === 'webgl' ? gl : null);
    const scope = makeScope({ createCanvas: () => native });
    const c = scope.sud.createCanvas();
    c.width = 786;
    c.height = 1704;
    assert.equal(c.getContext('webgl2'), null);
    assert.equal(native.width, 1179, 'failed probe must restore the native width');
    assert.equal(native.height, 2556, 'failed probe must restore the native height');
    assert.equal(c.width, 786, 'buffered width must survive the failed probe');
    assert.equal(c.height, 1704, 'buffered height must survive the failed probe');
    assert.strictEqual(c.getContext('webgl'), gl);
    assert.equal(native.width, 786);
    assert.equal(native.height, 1704);
    assert.equal(c.width, 786);
    assert.equal(c.height, 1704);
  }

  // 3. A webgl2 -> 2d fallback restores the native size while the off-screen 2D canvas gets the buffered size.
  {
    const gl = createGlStub();
    const native: Record<string, unknown> = { width: 1179, height: 2556 };
    native.getContext = (type: string) => (type === 'webgl' ? gl : null);
    const off: Record<string, unknown> = { width: 300, height: 150 };
    off.getContext = (type: string) => (type === '2d' ? { fillRect() {} } : null);
    let rawCount = 0;
    const scope = makeScope({
      createCanvas: () => {
        rawCount += 1;
        return rawCount === 1 ? native : off;
      },
    });
    const c = scope.sud.createCanvas();
    c.width = 786;
    c.height = 1704;
    assert.equal(c.getContext('webgl2'), null);
    assert.ok(c.getContext('2d'), '2d fallback should return the off-screen context');
    assert.equal(native.width, 1179, 'native canvas keeps its full-screen width after the 2d fallback');
    assert.equal(native.height, 2556, 'native canvas keeps its full-screen height after the 2d fallback');
    assert.equal(off.width, 786, 'off-screen 2D canvas uses the buffered width');
    assert.equal(off.height, 1704, 'off-screen 2D canvas uses the buffered height');
    assert.equal(c.width, 786);
    assert.equal(c.height, 1704);
    assert.equal((scope.__OM_OPENPAAS_PRESENTER__ as Record<string, any>).active, true);
  }

  // 4. A read-only (throwing) native width setter must not throw during the GL probe.
  {
    const gl = createGlStub();
    const native: Record<string, unknown> = {};
    let nativeHeight = 2556;
    Object.defineProperty(native, 'width', {
      get: () => 1179,
      set: () => { throw new Error('Must not mutate WebGL canvas.width'); },
    });
    Object.defineProperty(native, 'height', {
      get: () => nativeHeight,
      set: (value: number) => { nativeHeight = value; },
    });
    native.getContext = (type: string) => (type === 'webgl' ? gl : null);
    const scope = makeScope({ createCanvas: () => native });
    const c = scope.sud.createCanvas();
    c.width = 786;
    c.height = 1704;
    assert.strictEqual(c.getContext('webgl'), gl);
    assert.equal(native.width, 1179, 'read-only width stays at the native value');
    assert.equal(c.width, 1179, 'proxy width reflects the real native canvas width after entering webgl mode');
    assert.equal(native.height, 1704);
  }
});

test('OpenPaaS cancellation never calls native show() after hideBanner/dispose, settles pending no-onLoad banners, deduplicates A->B->A post-show errors, and keeps logical tablets intact', async () => {
  // 1. Banner adapter: hideBanner right after onLoad prevents queued native show().
  let loadCb: (() => void) | undefined;
  let errCb: ((err?: OpenPaaSErrorEvent) => void) | undefined;
  let showCalls = 0;
  let rejectPendingShow: ((err: unknown) => void) | undefined;
  let mode: 'cancel-onload' | 'pending-no-onload' | 'post-show-dedup' | 'tablet' = 'cancel-onload';
  const bannerStyles: Array<{ left: number; top: number; width: number; height: number }> = [];
  const diagnostics: OpenPaaSErrorDiagnostic[] = [];
  let clock = 10_000;
  const globalScope: Record<string, unknown> = { __OM_OPENPAAS_SCREEN_PX__: { width: 1024, height: 1366 } };

  const adapter = createOpenPaaSAdAdapter({
    minLoadIntervalMs: 0,
    errorCooldownMs: 0,
    defaultBannerUnitId: 'u-b',
    defaultRewardedUnitId: 'u-r',
    globalScope,
    now: () => clock,
    onErrorDiagnostic: (d) => diagnostics.push(d),
    hostApi: {
      getContainerInfo: () => ({ containerWidth: 1024, containerHeight: 1366, pixelRatio: 2 }),
      createBannerAd({ style }) {
        bannerStyles.push(style);
        if (mode === 'cancel-onload') {
          return {
            onLoad: (cb) => { loadCb = cb; },
            onError: (cb) => { errCb = cb; },
            show: () => { showCalls += 1; return Promise.resolve(); },
            hide: () => {},
            destroy: () => {},
          };
        }
        if (mode === 'pending-no-onload') {
          return {
            onError: (cb) => { errCb = cb; },
            show: () => new Promise((_res, rej) => { rejectPendingShow = rej; }),
            hide: () => {},
            destroy: () => {},
          };
        }
        return {
          onError: (cb) => { errCb = cb; },
          show: () => Promise.resolve(),
          hide: () => {},
          destroy: () => {},
        };
      },
      createRewardedVideoAd() {
        const fake = createFakeOpenPaaSRewarded();
        return fake.ad;
      },
    },
  });
  const bridge = createCoreWithAdapter(adapter, () => clock);

  const cancelledPromise = bridge.ads.showBanner('footer');
  loadCb?.();
  bridge.ads.hideBanner('footer');
  const cancelledRes = await cancelledPromise;
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(cancelledRes.code, 'OPENPAAS_BANNER_DISMISSED');
  assert.equal(showCalls, 0, 'hideBanner before microtask must prevent native show()');
  // Logical 1024x1366 @2x tablet with matching drawing buffer must NOT be halved to 512.
  assert.deepEqual(bannerStyles[0], { left: 0, top: 1306, width: 1024, height: 60 });

  // 2. No-onLoad banner with hung show() settles immediately on hideBanner and ignores late rejection.
  mode = 'pending-no-onload';
  const pendingHide = bridge.ads.showBanner('footer');
  await Promise.resolve();
  bridge.ads.hideBanner('footer');
  const pendingHideRes = await pendingHide;
  rejectPendingShow?.(new Error('late reject after cancel'));
  assert.equal(pendingHideRes.code, 'OPENPAAS_BANNER_DISMISSED');

  // 3. No-onLoad banner with hung show() settles immediately on onError(-23001).
  const pendingErr = bridge.ads.showBanner('footer');
  await Promise.resolve();
  errCb?.({ errCode: -23001, errMsg: 'no delegate' });
  const pendingErrRes = await pendingErr;
  assert.equal(pendingErrRes.code, 'OPENPAAS_23001');
  assert.equal(pendingErrRes.message, 'no delegate');

  // 4. Post-show banner A -> B -> A within 1000ms reports A only once.
  diagnostics.length = 0;
  mode = 'post-show-dedup';
  const live = await bridge.ads.showBanner('footer');
  assert.equal(live.ok, true);
  errCb?.({ errCode: -29001, errMsg: 'err-a' });
  errCb?.({ errCode: -10104, errMsg: 'err-b' });
  errCb?.({ errCode: -29001, errMsg: 'err-a' });
  assert.equal(diagnostics.length, 2);
  clock += 1_001;
  errCb?.({ errCode: -29001, errMsg: 'err-a' });
  assert.equal(diagnostics.length, 3);
  bridge.dispose();

  // 5. Fullscreen adapter: dispose() inside impression listener (notifyStart) must skip native show().
  let rewardedShowCalls = 0;
  let rewardedLoadCb: (() => void) | undefined;
  const disposeAdapter = createOpenPaaSAdAdapter({
    minLoadIntervalMs: 0,
    defaultRewardedUnitId: 'u-r',
    hostApi: {
      createRewardedVideoAd: () => ({
        onLoad: (cb) => { rewardedLoadCb = cb; },
        onClose: () => {},
        onError: () => {},
        load: () => {},
        show: () => { rewardedShowCalls += 1; },
        destroy: () => {},
      }),
    },
  });
  const disposeBridge = createCoreWithAdapter(disposeAdapter);
  disposeBridge.ads.onEvent((ev) => {
    if (ev.type === 'impression') disposeBridge.dispose();
  });
  const disposedFlight = disposeBridge.ads.showRewarded('revive');
  await Promise.resolve();
  rewardedLoadCb?.();
  const disposedRes = await disposedFlight;
  assert.equal(disposedRes.code, 'AD_DISPOSED');
  assert.equal(rewardedShowCalls, 0, 'dispose() during notifyStart() must prevent native show()');

  // 6. Export bridge: hideBanner right after onLoad also skips native show() and preserves logical tablet dimensions.
  const bridgeScript = buildOpenPaaSBridgeScript({ defaultBannerUnitId: 'u-b', minLoadIntervalMs: 0, errorCooldownMs: 0 });
  let vmLoadCb: (() => void) | undefined;
  let vmShowCalls = 0;
  const vmStyles: Array<Record<string, number>> = [];
  const sandbox: Record<string, unknown> = {
    __OM_OPENPAAS_SCREEN_PX__: { width: 1024, height: 1366 },
    sud: {
      getContainerInfo: () => ({ containerWidth: 1024, containerHeight: 1366, pixelRatio: 2 }),
      createBannerAd: ({ style }: { style: Record<string, number> }) => {
        vmStyles.push(style);
        return {
          onLoad: (cb: () => void) => { vmLoadCb = cb; },
          onError: () => {},
          show: () => { vmShowCalls += 1; return Promise.resolve(); },
          hide: () => {},
          destroy: () => {},
        };
      },
    },
    console, Math, Number, String, Boolean, Array, Object, Date, JSON, Error, RegExp, Set, Promise, isFinite,
    setTimeout, clearTimeout,
  };
  sandbox.globalThis = sandbox;
  vm.runInContext(bridgeScript, vm.createContext(sandbox));
  const sdk = sandbox[GAME_SDK_CONFIG.globalName] as Record<string, any>;
  const vmBannerP = sdk.ads.showBanner('footer');
  vmLoadCb?.();
  sdk.ads.hideBanner('footer');
  const vmBannerRes = await vmBannerP;
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(vmBannerRes.code, 'OPENPAAS_BANNER_DISMISSED');
  assert.equal(vmShowCalls, 0);
  assert.deepEqual(JSON.parse(JSON.stringify(vmStyles[0])), { left: 0, top: 1306, width: 1024, height: 60 });

  // 7. Export bridge: calling hideBanner() synchronously inside `request` listener settles immediately without binding onLoad.
  let onLoadBoundAfterSyncHide = false;
  const syncHideScope: Record<string, unknown> = {
    sud: {
      createBannerAd: () => ({
        onLoad: () => { onLoadBoundAfterSyncHide = true; },
        onError: () => {},
        show: () => Promise.resolve(),
        hide: () => {},
        destroy: () => {},
      }),
    },
    console, Math, Number, String, Boolean, Array, Object, Date, JSON, Error, RegExp, Set, Promise, isFinite,
    setTimeout, clearTimeout,
  };
  syncHideScope.globalThis = syncHideScope;
  vm.runInContext(bridgeScript, vm.createContext(syncHideScope));
  const syncHideSdk = syncHideScope[GAME_SDK_CONFIG.globalName] as Record<string, any>;
  syncHideSdk.ads.onEvent((ev: { type: string; kind: string }) => {
    if (ev.kind === 'banner' && ev.type === 'request') {
      syncHideSdk.ads.hideBanner('footer');
    }
  });
  const syncHideRes = await syncHideSdk.ads.showBanner('footer');
  assert.equal(syncHideRes.code, 'OPENPAAS_BANNER_DISMISSED');
  assert.equal(onLoadBoundAfterSyncHide, false);

  // 8. Adapter generic show() rejection works cleanly even when global queueMicrotask is absent.
  const origQueueMicrotask = globalThis.queueMicrotask;
  (globalThis as Record<string, unknown>).queueMicrotask = undefined;
  try {
    let noQmErrCb: ((e?: OpenPaaSErrorEvent) => void) | undefined;
    const noQmAdapter = createOpenPaaSAdAdapter({
      minLoadIntervalMs: 0,
      errorCooldownMs: 0,
      defaultBannerUnitId: 'u-b',
      hostApi: {
        createBannerAd: () => ({
          onError: (cb) => { noQmErrCb = cb; },
          show: () => {
            void Promise.resolve().then(() => noQmErrCb?.({ errCode: -23001, errMsg: 'delayed native err' }));
            return Promise.reject(new Error('generic reject'));
          },
          hide: () => {},
          destroy: () => {},
        }),
      },
    });
    const noQmBridge = createCoreWithAdapter(noQmAdapter);
    const noQmRes = await noQmBridge.ads.showBanner('footer');
    assert.equal(noQmRes.code, 'OPENPAAS_23001');
    assert.equal(noQmRes.message, 'delayed native err');
    noQmBridge.dispose();
  } finally {
    globalThis.queueMicrotask = origQueueMicrotask;
  }
});

function readExportZipEntries(zip: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  let offset = 0;
  while (offset + 30 <= zip.length && zip.readUInt32LE(offset) === 0x04034b50) {
    const method = zip.readUInt16LE(offset + 8);
    const compSize = zip.readUInt32LE(offset + 18);
    const nameLen = zip.readUInt16LE(offset + 26);
    const extraLen = zip.readUInt16LE(offset + 28);
    const name = zip.subarray(offset + 30, offset + 30 + nameLen).toString('utf8');
    const bodyStart = offset + 30 + nameLen + extraLen;
    const raw = zip.subarray(bodyStart, bodyStart + compSize);
    out.set(name, method === 8 ? inflateRawSync(raw) : Buffer.from(raw));
    offset = bodyStart + compSize;
  }
  return out;
}

test('Kernel MCP export action and HTTP GET /export support format=openpaas with shared Runtime 3 validation', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'openpaas-export-routes-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const store = new WorkspaceStore(dir);
  const phase1 = new Phase1Service(store, repoRoot, {
    origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: task => task(),
    cancel: async (_pid, jobId) => ({ id: jobId, state: 'cancelled' }),
  });

  const created: any = await phase1.callKernel('opendesign_project_write', {
    action: 'create',
    studio: 'game',
    prompt: 'OpenPaaS route verification game',
    title: 'Star Dodge',
    orientation: 'portrait',
  });
  const projectId: string = created.game.id;
  await phase1.callKernel('opendesign_project_write', {
    action: 'update_meta',
    studio: 'game',
    projectId,
    params: {
      ads: {
        placements: [
          { id: 'revive', kind: 'rewarded', label: 'Revive' },
          { id: 'stage_clear', kind: 'interstitial', label: 'Stage clear', minIntervalSec: 30 },
        ],
      },
    },
  });
  await phase1.callKernel('opendesign_file_write', {
    action: 'write',
    studio: 'game',
    projectId,
    files: [
      { path: 'index.html', content: '<!DOCTYPE html><html><head><title>Star Dodge</title></head><body><canvas></canvas></body></html>' },
    ],
  });
  await phase1.callKernel('opendesign_project_write', {
    action: 'set_status',
    studio: 'game',
    projectId,
    status: 'ready',
  });

  // 1. Plain browser H5 game reports passed=false (missing-entry) instead of silently claiming ready.
  const plainRes: any = await phase1.callKernel('opendesign_studio_action', {
    studio: 'game',
    projectId,
    action: 'export',
    params: { format: 'openpaas' },
  });
  assert.equal(plainRes.studio, 'game');
  assert.equal(plainRes.format, 'openpaas');
  assert.equal(plainRes.passed, false);
  assert.equal('data' in plainRes, false);
  assert.ok(plainRes.checks.some((c: { id: string; tone: string; detail: string }) =>
    c.id === 'runtime3_entry' && c.tone === 'fail' && c.detail.includes('Missing openpaas-minigame/main.js')));

  // 2. Whitespace inside adUnitId fails with GAME_EXPORT_INVALID schema recovery error.
  await assert.rejects(
    () => phase1.callKernel('opendesign_studio_action', {
      studio: 'game',
      projectId,
      action: 'export',
      params: { format: 'openpaas', rewardedUnitId: 'adunit with space' },
    }),
    (err: any) => /cannot contain spaces/i.test(String(err?.message)) && err?.code === 'GAME_EXPORT_INVALID',
  );

  // 3. Verified openpaas-minigame/ port flattens to zip root, injects fresh ES5 bridge & units, strips test/HTML files, and preserves ready status.
  const mainSrc = "require('./openpaas-ads-bridge.js');\nconst core = require('./game-core.js');\ncore.boot();\n";
  const coreSrc = 'exports.boot = function () { return sud.createCanvas(); };\n';
  await phase1.callKernel('opendesign_file_write', {
    action: 'write',
    studio: 'game',
    projectId,
    files: [
      { path: 'openpaas-minigame/main.js', content: mainSrc },
      { path: 'openpaas-minigame/game-core.js', content: coreSrc },
      { path: 'openpaas-minigame/openpaas-ads-bridge.js', content: '// stale copy' },
      { path: 'openpaas-minigame/index.html', content: '<!doctype html><title>stray</title>' },
      { path: 'openpaas-minigame/mock-sud-test.js', content: 'console.log("ok");' },
      {
        path: 'openpaas-minigame/port-report.json',
        content: JSON.stringify({
          smokeTest: 'passed',
          files: [
            { path: 'main.js', bytes: Buffer.byteLength(mainSrc) },
            { path: 'game-core.js', bytes: Buffer.byteLength(coreSrc) },
          ],
        }),
      },
    ],
  });
  const gameAfterPort: any = await phase1.callKernel('opendesign_project_read', {
    action: 'get',
    studio: 'game',
    projectId,
  });
  assert.equal((gameAfterPort.game ?? gameAfterPort.project ?? gameAfterPort).status, 'ready');

  const okRes: any = await phase1.callKernel('opendesign_studio_action', {
    studio: 'game',
    projectId,
    action: 'export',
    params: {
      format: 'openpaas',
      rewardedUnitId: 'sud-rew-01',
      interstitialUnitId: 'sud-int-02',
    },
  });
  assert.equal(okRes.passed, true);
  assert.equal(okRes.mimeType, 'application/zip');
  assert.equal(okRes.fileName, 'star-dodge-openpaas.zip');
  const entries = readExportZipEntries(await readFile(okRes.outputPath));
  assert.equal(entries.has('main.js'), true);
  assert.equal(entries.has('game-core.js'), true);
  assert.equal(entries.has(OPENPAAS_BRIDGE_SCRIPT_FILE), true);
  assert.equal(entries.has(OPENPAAS_ADS_CONFIG_FILE), true);
  assert.equal(entries.has('mock-sud-test.js'), false);
  assert.equal(entries.has('port-report.json'), false);
  assert.equal(entries.has('index.html'), false);
  const bridgeText = entries.get(OPENPAAS_BRIDGE_SCRIPT_FILE)!.toString('utf8');
  assert.equal(bridgeText.includes('stale copy'), false);
  assert.doesNotThrow(() => parseAcorn(bridgeText, { ecmaVersion: 5, sourceType: 'script' }));
  assert.deepEqual(JSON.parse(entries.get(OPENPAAS_ADS_CONFIG_FILE)!.toString('utf8')).units, {
    revive: 'sud-rew-01',
    stage_clear: 'sud-int-02',
  });

  // 4. HTTP GET /motion-api/games/:id/export?format=openpaas forwards ad unit query parameters.
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    void gameHttp(req, res, url, store.directory, async () => ({}), repoRoot).then(handled => {
      if (!handled) {
        res.statusCode = 404;
        res.end('Not found');
      }
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const port = (server.address() as AddressInfo).port;
  const httpRes = await fetch(`http://127.0.0.1:${port}/motion-api/games/${encodeURIComponent(projectId)}/export?format=openpaas&bannerUnitId=sud-ban-03`);
  assert.equal(httpRes.status, 200);
  assert.equal(httpRes.headers.get('x-openmotion-export-passed'), 'true');
  const httpEntries = readExportZipEntries(Buffer.from(await httpRes.arrayBuffer()));
  assert.equal(JSON.parse(httpEntries.get(OPENPAAS_ADS_CONFIG_FILE)!.toString('utf8')).defaultBannerUnitId, 'sud-ban-03');

  // 5. Shared validator parity: conditional pre-bridge createCanvas fails, and VFS-packed dual-runtime deps restore cleanly.
  const badConditional = await buildChannelExportPackage([], {
    slug: 'cond',
    format: 'openpaas',
    openpaasPortFiles: [
      { path: 'main.js', data: Buffer.from("if (globalThis.sud) sud.createCanvas(); require('./openpaas-ads-bridge.js');") },
      { path: 'port-report.json', data: Buffer.from(JSON.stringify({ smokeTest: 'passed' })) },
    ],
  });
  assert.equal(badConditional.passed, false);

  const dualVfs = await buildChannelExportPackage(
    [
      { path: 'index.html', data: Buffer.from('<!doctype html><html><head><script src="./_om_packs/vfs.js"></script></head><body></body></html>') },
      { path: '_om_packs/vfs.js', data: Buffer.from('/* vfs */') },
      { path: 'main.js', data: Buffer.from("require('./openpaas-ads-bridge.js'); const lv = require('./levels.json'); sud.createCanvas(lv);") },
    ],
    {
      slug: 'dual',
      format: 'openpaas',
      rawRootFiles: [{ path: 'levels.json', data: Buffer.from('{"stages":[1,2]}') }],
    },
  );
  assert.equal(dualVfs.passed, true);
  assert.equal(readExportZipEntries(dualVfs.data).get('levels.json')?.toString('utf8'), '{"stages":[1,2]}');
});

test('OpenPaaS export bridge exposes ES5-safe init() and platform audio/pause hooks wired to sud lifecycle events', async () => {
  const script = buildOpenPaaSBridgeScript({
    placements: [{ id: 'revive', kind: 'rewarded', label: 'Revive' }],
    defaultRewardedUnitId: 'adunit-r1',
    minLoadIntervalMs: 0,
    errorCooldownMs: 0,
  });
  assert.doesNotThrow(() => {
    parseAcorn(script, { ecmaVersion: 5, sourceType: 'script' });
  });

  let onHideCb: (() => void) | undefined;
  let onShowCb: (() => void) | undefined;
  let onIntBeginCb: (() => void) | undefined;
  let onIntEndCb: (() => void) | undefined;
  let closeAdCb: ((res?: { isEnded?: boolean }) => void) | undefined;

  const sandbox: Record<string, unknown> = {
    console,
    Math, Number, String, Boolean, Array, Object, Date, JSON, Error, RegExp, Set, Promise, isFinite,
    setTimeout, clearTimeout,
    sud: {
      getSystemInfoSync: () => ({ language: 'zh_CN', windowWidth: 390, windowHeight: 844, pixelRatio: 2 }),
      onHide: (fn: () => void) => { onHideCb = fn; },
      onShow: (fn: () => void) => { onShowCb = fn; },
      onAudioInterruptionBegin: (fn: () => void) => { onIntBeginCb = fn; },
      onAudioInterruptionEnd: (fn: () => void) => { onIntEndCb = fn; },
      createRewardedVideoAd: () => {
        let onLoadCb: (() => void) | undefined;
        return {
          onLoad: (fn: () => void) => { onLoadCb = fn; },
          onClose: (fn: (res?: { isEnded?: boolean }) => void) => { closeAdCb = fn; },
          onError: () => {},
          load: () => { queueMicrotask(() => onLoadCb?.()); return Promise.resolve(); },
          show: () => Promise.resolve(),
          destroy: () => {},
        };
      },
    },
  };
  sandbox.globalThis = sandbox;
  vm.runInContext(script, vm.createContext(sandbox));

  const sdk = sandbox[GAME_SDK_CONFIG.globalName] as Record<string, any>;
  const initInfo = await sdk.init();
  assert.deepEqual(JSON.parse(JSON.stringify(initInfo)), {
    ok: true,
    provider: 'openpaas',
    platformId: 'openpaas',
    language: 'zh',
    isAudioEnabled: true,
    isPaused: false,
  });
  assert.equal(sdk.platform.id(), 'openpaas');
  assert.equal(sdk.platform.language(), 'zh');

  const audioLog: boolean[] = [];
  const pauseLog: boolean[] = [];
  let audioMutedOnDisable: boolean | null = null;
  const offAudio = sdk.platform.onAudioChange((v: boolean) => {
    audioLog.push(v);
    if (v === false) {
      const ctrl = sandbox.__OM_AUDIO_GUARD_CTRL__ as { isMuted?: () => boolean } | undefined;
      audioMutedOnDisable = Boolean(ctrl?.isMuted?.());
    }
  });
  const offPause = sdk.platform.onPauseChange((v: boolean) => pauseLog.push(v));

  onHideCb?.();
  assert.equal(sdk.platform.isPaused(), true);
  assert.equal(sdk.platform.isAudioEnabled(), false);
  onShowCb?.();
  assert.equal(sdk.platform.isPaused(), false);
  assert.equal(sdk.platform.isAudioEnabled(), true);

  onIntBeginCb?.();
  assert.equal(sdk.platform.isPaused(), true);
  assert.equal(sdk.platform.isAudioEnabled(), false);
  onIntEndCb?.();
  assert.equal(sdk.platform.isPaused(), false);
  assert.equal(sdk.platform.isAudioEnabled(), true);

  audioMutedOnDisable = null;
  let pausedInsideResume: boolean | null = null;
  let audioInsideResume: boolean | null = null;
  const flight = sdk.ads.showRewarded('revive', {
    onResume: () => {
      pausedInsideResume = sdk.platform.isPaused();
      audioInsideResume = sdk.platform.isAudioEnabled();
    },
  });
  assert.equal(audioMutedOnDisable, true, 'AudioGuard must already be muted when onAudioChange(false) fires on ad enter');
  assert.equal(sdk.platform.isPaused(), true);
  assert.equal(sdk.platform.isAudioEnabled(), false);
  await new Promise(resolve => setTimeout(resolve, 5));
  closeAdCb?.({ isEnded: true });
  assert.equal((await flight).rewarded, true);
  assert.equal(pausedInsideResume, false, 'platform.isPaused() must be false inside onResume');
  assert.equal(audioInsideResume, true, 'platform.isAudioEnabled() must be true inside onResume');
  assert.equal(sdk.platform.isPaused(), false);
  assert.equal(sdk.platform.isAudioEnabled(), true);

  offAudio();
  offPause();
  assert.deepEqual(audioLog, [false, true, false, true, false, true]);
  assert.deepEqual(pauseLog, [true, false, true, false, true, false]);
});
