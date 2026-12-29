import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createAdsModule,
  createGameBridge,
  createMiniGameAdAdapter,
  createMockAdAdapter,
  type MiniGameCloseEvent,
  type MiniGameErrorEvent,
  type MiniGameHostApi,
  type MiniGameRewardedVideoAd,
} from '../packages/opengame-sdk/src/index.ts';

function createFakeMiniGameRewardedAd() {
  const closeListeners: Array<(res?: MiniGameCloseEvent) => void> = [];
  const errorListeners: Array<(err?: MiniGameErrorEvent) => void> = [];
  let showCalls = 0;
  let loadCalls = 0;
  let destroyed = false;
  let showBehavior: () => Promise<unknown> = () => Promise.resolve();
  let loadBehavior: () => Promise<unknown> = () => Promise.resolve();

  const instance: MiniGameRewardedVideoAd = {
    load: () => {
      loadCalls += 1;
      return loadBehavior();
    },
    show: () => {
      showCalls += 1;
      return showBehavior();
    },
    onClose: (fn) => {
      closeListeners.push(fn);
    },
    offClose: (fn) => {
      const idx = closeListeners.indexOf(fn);
      if (idx >= 0) closeListeners.splice(idx, 1);
    },
    onError: (fn) => {
      errorListeners.push(fn);
    },
    offError: (fn) => {
      const idx = errorListeners.indexOf(fn);
      if (idx >= 0) errorListeners.splice(idx, 1);
    },
    destroy: () => {
      destroyed = true;
    },
  };

  return {
    instance,
    closeListeners,
    errorListeners,
    get showCalls() {
      return showCalls;
    },
    get loadCalls() {
      return loadCalls;
    },
    get destroyed() {
      return destroyed;
    },
    setShowBehavior(fn: () => Promise<unknown>) {
      showBehavior = fn;
    },
    setLoadBehavior(fn: () => Promise<unknown>) {
      loadBehavior = fn;
    },
    emitClose(res?: MiniGameCloseEvent) {
      for (const fn of [...closeListeners]) fn(res);
    },
    emitError(err?: MiniGameErrorEvent) {
      for (const fn of [...errorListeners]) fn(err);
    },
  };
}

// ---- MiniGameAdapter ----

test('MiniGameAdapter pools singletons per adUnitId and blocks duplicate onClose rewards', async () => {
  const createdUnits: Array<{ adUnitId: string; multiton?: boolean }> = [];
  const fakeAd = createFakeMiniGameRewardedAd();
  const wx: MiniGameHostApi = {
    createRewardedVideoAd: (opts) => {
      createdUnits.push(opts);
      return fakeAd.instance;
    },
  };

  const adapter = createMiniGameAdAdapter({
    platform: 'wechat',
    hostApi: wx,
    multiton: true,
    units: { revive: 'adunit-revive-1', refill_prop: 'adunit-revive-1' },
  });
  const bridge = createGameBridge().use(createAdsModule({ adapter }));

  let rewardCount = 0;
  const firstShow = bridge.ads.showRewarded('revive').then((res) => {
    if (res.rewarded) rewardCount += 1;
    return res;
  });
  await new Promise((r) => setTimeout(r, 0));

  // Simulate duplicated WeChat onClose events during a single view.
  fakeAd.emitClose({ isEnded: true });
  fakeAd.emitClose({ isEnded: true });
  const firstRes = await firstShow;

  assert.deepEqual(firstRes, { ok: true, rewarded: true, status: 'rewarded', provider: 'wechat' });
  assert.equal(rewardCount, 1);

  // Stray onClose between flights must be ignored.
  fakeAd.emitClose({ isEnded: true });

  // Second flight reuses the exact same singleton instance & single listener registration.
  const secondShow = bridge.ads.showRewarded('refill_prop');
  await new Promise((r) => setTimeout(r, 0));
  fakeAd.emitClose({ isEnded: false });
  const secondRes = await secondShow;

  assert.deepEqual(secondRes, { ok: false, rewarded: false, status: 'dismissed', provider: 'wechat' });
  assert.equal(createdUnits.length, 1);
  assert.deepEqual(createdUnits[0], { adUnitId: 'adunit-revive-1', multiton: true });
  assert.equal(fakeAd.closeListeners.length, 1);
  assert.equal(fakeAd.errorListeners.length, 1);

  // Legacy WeChat base library passes `undefined` to onClose on full watch.
  const thirdShow = bridge.ads.showRewarded('revive');
  await new Promise((r) => setTimeout(r, 0));
  fakeAd.emitClose(undefined);
  const thirdRes = await thirdShow;
  assert.equal(thirdRes.rewarded, true);

  bridge.dispose();
  assert.equal(fakeAd.destroyed, true);
  assert.equal(fakeAd.closeListeners.length, 0);
});

test('MiniGameAdapter recovers via single load().then(show) retry and respects 1004 cooldown backoff', async () => {
  let clock = 100_000;
  const fakeAd = createFakeMiniGameRewardedAd();
  const tt: MiniGameHostApi = {
    createRewardedVideoAd: () => fakeAd.instance,
  };

  // Auto-detect Douyin `tt` from globalScope (zero DOM).
  const adapter = createMiniGameAdAdapter({
    platform: 'auto',
    globalScope: { tt },
    defaultRewardedUnitId: 'tt-unit-1',
    noFillCooldownMs: 30_000,
    now: () => clock,
  });
  const bridge = createGameBridge({ globalScope: { tt } }).use(
    createAdsModule({ adapter, now: () => clock }),
  );
  assert.equal(bridge.ads.provider, 'douyin');

  // 1. First show() fails -> adapter retries load().then(show) once and succeeds.
  let attempt = 0;
  fakeAd.setShowBehavior(() => {
    attempt += 1;
    if (attempt === 1) return Promise.reject({ errCode: 1002, errMsg: 'not ready' });
    return Promise.resolve();
  });

  const retryFlight = bridge.ads.showRewarded('revive');
  await new Promise((r) => setTimeout(r, 5));
  fakeAd.emitClose({ isEnded: true });
  const retryRes = await retryFlight;
  assert.deepEqual(retryRes, { ok: true, rewarded: true, status: 'rewarded', provider: 'douyin' });
  assert.equal(fakeAd.loadCalls, 1);
  assert.equal(fakeAd.showCalls, 2);

  // 2. errCode 1004 triggers cooldown backoff without retrying load().
  const loadCallsBefore1004 = fakeAd.loadCalls;
  const showCallsBefore1004 = fakeAd.showCalls;
  fakeAd.setShowBehavior(() => Promise.reject({ errCode: 1004, errMsg: 'no suitable ad' }));

  const noFill1 = await bridge.ads.showRewarded('revive');
  assert.deepEqual(noFill1, { ok: false, rewarded: false, status: 'unavailable', provider: 'douyin', code: '1004' });
  assert.equal(fakeAd.loadCalls, loadCallsBefore1004, '1004 must never trigger recursive load()');
  assert.equal(fakeAd.showCalls, showCallsBefore1004 + 1);
  assert.equal(bridge.ads.isAvailable('revive'), false);

  // Inside 30s backoff window: immediately returns unavailable without calling SDK again.
  clock += 10_000;
  const noFill2 = await bridge.ads.showRewarded('revive');
  assert.deepEqual(noFill2, { ok: false, rewarded: false, status: 'unavailable', provider: 'douyin', code: '1004' });
  assert.equal(fakeAd.showCalls, showCallsBefore1004 + 1);

  // Past 30s backoff window: SDK resumes normally.
  clock += 25_000;
  assert.equal(bridge.ads.isAvailable('revive'), true);
  fakeAd.setShowBehavior(() => Promise.resolve());
  const recovered = bridge.ads.showRewarded('revive');
  await new Promise((r) => setTimeout(r, 5));
  fakeAd.emitClose({ isEnded: true });
  assert.equal((await recovered).rewarded, true);
});

test('MiniGameAdapter handles onError 1004 cleanly and degrades when adUnitId is missing', async () => {
  let clock = 50_000;
  const fakeAd = createFakeMiniGameRewardedAd();
  const wx: MiniGameHostApi = {
    createRewardedVideoAd: () => fakeAd.instance,
  };
  const adapter = createMiniGameAdAdapter({
    platform: 'wechat',
    hostApi: wx,
    units: { revive: 'adunit-1' },
    noFillCooldownMs: 20_000,
    now: () => clock,
  });
  const bridge = createGameBridge().use(createAdsModule({ adapter, now: () => clock }));

  assert.equal(bridge.ads.isAvailable('unmapped'), false);
  const unmapped = await bridge.ads.showRewarded('unmapped');
  assert.deepEqual(unmapped, { ok: false, rewarded: false, status: 'unavailable', provider: 'wechat', code: 'NO_AD_UNIT_ID' });

  const pending = bridge.ads.showRewarded('revive');
  await new Promise((r) => setTimeout(r, 0));
  fakeAd.emitError({ errCode: 1004, errMsg: 'no ad' });
  const errRes = await pending;
  assert.deepEqual(errRes, { ok: false, rewarded: false, status: 'unavailable', provider: 'wechat', code: '1004' });
  assert.equal(fakeAd.loadCalls, 0);
  assert.equal(bridge.ads.isAvailable('revive'), false);
});

test('MiniGameAdapter drains stale onClose after timeout without smuggling false rewards into next flight', async () => {
  const fakeAd = createFakeMiniGameRewardedAd();
  const wx: MiniGameHostApi = {
    createRewardedVideoAd: () => fakeAd.instance,
  };
  const adapter = createMiniGameAdAdapter({
    platform: 'wechat',
    hostApi: wx,
    units: { revive: 'adunit-stale-1' },
  });
  const bridge = createGameBridge().use(
    createAdsModule({
      adapter,
      loadTimeoutMs: 25,
      maxShowTimeoutMs: 40,
    }),
  );

  // Flight 1 opens and times out while native video is still on screen.
  const timedOut = await bridge.ads.showRewarded('revive');
  assert.deepEqual(timedOut, { ok: false, rewarded: false, status: 'error', provider: 'wechat', code: 'AD_SHOW_TIMEOUT' });

  // Flight 2 before stale close drains must return busy instead of accepting Flight 1's close event.
  const blocked = await bridge.ads.showRewarded('revive');
  assert.deepEqual(blocked, { ok: false, rewarded: false, status: 'busy', provider: 'wechat', code: 'AWAITING_CLOSE' });

  // Stale onClose({ isEnded: true }) from Flight 1 drains cleanly without triggering any reward.
  fakeAd.emitClose({ isEnded: true });

  // Flight 3 after drain works normally.
  const flight3 = bridge.ads.showRewarded('revive');
  await new Promise((r) => setTimeout(r, 5));
  fakeAd.emitClose({ isEnded: true });
  assert.deepEqual(await flight3, { ok: true, rewarded: true, status: 'rewarded', provider: 'wechat' });
});

test('MiniGameAdapter completes load().then(show) retry even when non-1004 onError fires during initial show failure', async () => {
  const fakeAd = createFakeMiniGameRewardedAd();
  let attempt = 0;
  fakeAd.setShowBehavior(() => {
    attempt += 1;
    if (attempt === 1) {
      fakeAd.emitError({ errCode: 1005, errMsg: 'ad component internal load retryable' });
      return Promise.reject({ errCode: 1005, errMsg: 'not ready' });
    }
    return Promise.resolve();
  });
  const wx: MiniGameHostApi = {
    createRewardedVideoAd: () => fakeAd.instance,
  };
  const adapter = createMiniGameAdAdapter({
    platform: 'wechat',
    hostApi: wx,
    units: { revive: 'adunit-retry-1' },
  });
  const bridge = createGameBridge().use(createAdsModule({ adapter }));

  const flight = bridge.ads.showRewarded('revive');
  await new Promise((r) => setTimeout(r, 5));
  fakeAd.emitClose({ isEnded: true });
  const res = await flight;

  assert.deepEqual(res, { ok: true, rewarded: true, status: 'rewarded', provider: 'wechat' });
  assert.equal(fakeAd.loadCalls, 1);
  assert.equal(fakeAd.showCalls, 2);
});

test('MiniGameAdapter attaches banner onError and enforces 1004 backoff on showBanner', async () => {
  let clock = 10_000;
  let showCalls = 0;
  const errorListeners: Array<(err?: MiniGameErrorEvent) => void> = [];
  const wx: MiniGameHostApi = {
    createBannerAd: () => ({
      show: async () => {
        showCalls += 1;
        throw { errCode: 1004, errMsg: 'no suitable ad' };
      },
      hide: () => {},
      onError: (fn) => {
        errorListeners.push(fn);
      },
      offError: (fn) => {
        const idx = errorListeners.indexOf(fn);
        if (idx >= 0) errorListeners.splice(idx, 1);
      },
      destroy: () => {},
    }),
  };
  const adapter = createMiniGameAdAdapter({
    platform: 'wechat',
    hostApi: wx,
    units: { footer: 'adunit-banner-1' },
    noFillCooldownMs: 30_000,
    now: () => clock,
  });
  const bridge = createGameBridge().use(createAdsModule({ adapter, now: () => clock }));

  const first = await bridge.ads.showBanner('footer');
  assert.deepEqual(first, { ok: false, rewarded: false, status: 'unavailable', provider: 'wechat', code: '1004' });
  assert.equal(errorListeners.length, 1);
  assert.equal(bridge.ads.isAvailable('footer', 'banner'), false);

  clock += 5_000;
  const second = await bridge.ads.showBanner('footer');
  assert.equal(second.status, 'unavailable');
  assert.equal(showCalls, 1);

  bridge.dispose();
  assert.equal(errorListeners.length, 0);
});

// ---- MockAdAdapter ----

test('MockAdAdapter records ads + lifecycle transitions and enforces mute/cooldown guards', async () => {
  const mutes: string[] = [];
  const unmutes: string[] = [];
  let clock = 1_000;

  const mock = createMockAdAdapter({ mode: 'rewarded' });
  const bridge = createGameBridge({
    globalScope: {
      __OM_AUDIO_GUARD_CTRL__: {
        acquireMute: (reason: string) => mutes.push(reason),
        releaseMute: (reason: string) => unmutes.push(reason),
      },
    },
  }).use(
    createAdsModule({
      adapter: mock.adapter,
      placements: [{ id: 'stage_clear', kind: 'interstitial', label: 'Stage Clear', minIntervalSec: 30 }],
      now: () => clock,
    }),
  );

  bridge.lifecycle.ready();
  bridge.lifecycle.gameplayStart();
  const r1 = await bridge.ads.showRewarded('revive');
  assert.deepEqual(r1, { ok: true, rewarded: true, status: 'rewarded', provider: 'mock' });
  assert.deepEqual(mutes, ['ads']);
  assert.deepEqual(unmutes, ['ads']);

  mock.controller.setMode('dismissed');
  const r2 = await bridge.ads.showRewarded('revive');
  assert.equal(r2.status, 'dismissed');
  assert.equal(r2.rewarded, false);

  mock.controller.setMode('rewarded');
  const i1 = await bridge.ads.showInterstitial('stage_clear');
  assert.equal(i1.status, 'completed');
  clock += 5_000;
  const iCool = await bridge.ads.showInterstitial('stage_clear');
  assert.equal(iCool.status, 'cooldown');

  bridge.lifecycle.gameplayStop();
  assert.deepEqual(mock.controller.getLifecycle(), ['firstFrameReady', 'ready', 'gameplayStart', 'gameplayStop']);
  assert.equal(mock.controller.getHistory().length, 3);

  mock.controller.setMode('unavailable');
  assert.equal(bridge.ads.isAvailable('revive'), false);
  const rUnavail = await bridge.ads.showRewarded('revive');
  assert.equal(rUnavail.status, 'unavailable');
});

test('MiniGameAdapter auto platform prefers Douyin `tt` over WeChat `wx` when both globals exist', async () => {
  const ttAd = createFakeMiniGameRewardedAd();
  const wxAd = createFakeMiniGameRewardedAd();
  const tt: MiniGameHostApi = { createRewardedVideoAd: () => ttAd.instance };
  const wx: MiniGameHostApi = { createRewardedVideoAd: () => wxAd.instance };

  // Some Douyin hosts also expose `wx`, so `tt` must win during auto-detection.
  const globalScope = { wx, tt };
  const adapter = createMiniGameAdAdapter({ platform: 'auto', globalScope, defaultRewardedUnitId: 'auto-unit-1' });
  const bridge = createGameBridge({ globalScope }).use(createAdsModule({ adapter }));
  assert.equal(bridge.ads.provider, 'douyin');

  const flight = bridge.ads.showRewarded('revive');
  await new Promise((r) => setTimeout(r, 5));
  ttAd.emitClose({ isEnded: true });
  const res = await flight;
  assert.deepEqual(res, { ok: true, rewarded: true, status: 'rewarded', provider: 'douyin' });
  assert.equal(ttAd.showCalls, 1);
  assert.equal(wxAd.showCalls, 0);
});
