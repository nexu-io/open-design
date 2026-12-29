import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { inflateRawSync } from 'node:zlib';
import { GameProjects, gameHttp } from '../game-projects.ts';
import {
  createAdsModule,
  createGameBridge,
  installStandardGameBridge,
  type AdResult,
} from '../packages/opengame-sdk/src/index.ts';
import { Phase1Service } from '../phase1.ts';
import {
  buildPlaygamaOpenGameBridgeScript,
  findPlaygamaExternalHosts,
  GAME_SDK_ALL_GLOBAL_NAMES,
  hasOrderedPlaygamaBridgeScripts,
  hasPlaygamaBridgeScript,
  injectPlaygamaBridgeHtml,
  resolvePlaygamaInterstitialDelay,
  stripPlaygamaExternalSocialMeta,
  PLAYGAMA_ADAPTER_SCRIPT_FILE,
  PLAYGAMA_BRIDGE_CDN_URL,
  PLAYGAMA_BRIDGE_CONFIG_FILE,
  PLAYGAMA_MAX_ARCHIVE_MB,
} from '../shared/game-sdk/index.ts';
import { buildChannelExportPackage } from '../gateway/playable-exporter.ts';
import { WorkspaceStore } from '../workspace.ts';

function readZipEntries(buf: Buffer): Map<string, string> {
  const out = new Map<string, string>();
  let offset = 0;
  while (offset + 30 <= buf.length && buf.readUInt32LE(offset) === 0x04034b50) {
    const method = buf.readUInt16LE(offset + 8);
    const compSize = buf.readUInt32LE(offset + 18);
    const uncompSize = buf.readUInt32LE(offset + 22);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const name = buf.toString('utf8', offset + 30, offset + 30 + nameLen);
    const payload = buf.subarray(offset + 30 + nameLen + extraLen, offset + 30 + nameLen + extraLen + compSize);
    const raw = method === 8 ? inflateRawSync(payload) : payload;
    assert.equal(raw.length, uncompSize);
    out.set(name, raw.toString('utf8'));
    offset += 30 + nameLen + extraLen + compSize;
  }
  return out;
}

test('injectPlaygamaBridgeHtml prepends Bridge CDN and OpenDesign adapter inside head idempotently', () => {
  const raw = '<!DOCTYPE html><html><head><title>Orbital Dash</title><script src="main.js"></script></head><body></body></html>';
  const once = injectPlaygamaBridgeHtml(raw);
  const twice = injectPlaygamaBridgeHtml(once);

  assert.equal(once, twice);
  const cdnPos = once.indexOf(PLAYGAMA_BRIDGE_CDN_URL);
  const adapterPos = once.indexOf(PLAYGAMA_ADAPTER_SCRIPT_FILE);
  const mainPos = once.indexOf('src="main.js"');
  assert.ok(cdnPos !== -1 && adapterPos !== -1 && mainPos !== -1);
  assert.ok(cdnPos < adapterPos && adapterPos < mainPos);
});

test('buildChannelExportPackage exports root-layout Playgama zip with OpenDesignGameSDK hook detection and checks', async () => {
  const pkg = await buildChannelExportPackage([
    {
      path: 'index.html',
      data: Buffer.from('<!doctype html><html><head><title>Orbital Dash</title></head><body><script src="./game.js"></script></body></html>'),
    },
    {
      path: 'game.js',
      data: Buffer.from('async function start() { await window.OpenDesignGameSDK.init(); window.OpenDesignGameSDK.ads.showInterstitial("game_over"); }'),
    },
  ], { slug: 'orbital-dash', format: 'playgama' });

  assert.equal(pkg.fileName, 'orbital-dash-playgama.zip');
  assert.equal(pkg.passed, true);
  assert.equal(pkg.checks.find(c => c.id === 'ad_hooks')?.tone, 'ok');
  assert.equal(pkg.checks.find(c => c.id === 'external_resources')?.tone, 'ok');
  assert.equal(pkg.checks.find(c => c.id === 'ascii_filenames')?.tone, 'ok');

  const files = readZipEntries(pkg.data);
  assert.ok(files.has('index.html'));
  assert.ok(files.has(PLAYGAMA_BRIDGE_CONFIG_FILE));
  assert.ok(files.has(PLAYGAMA_ADAPTER_SCRIPT_FILE));
  assert.ok(files.has('game.js'));

  const cfg = JSON.parse(files.get(PLAYGAMA_BRIDGE_CONFIG_FILE)!);
  assert.equal(cfg.game.adaptToSafeArea, true);
  assert.equal(cfg.advertisement.minimumDelayBetweenInterstitial, 60);
});

test('buildChannelExportPackage preserves custom config and flags missing ads, non-ASCII paths, and extra external URLs', async () => {
  const customCfg = JSON.stringify({ game: { adaptToSafeArea: false }, advertisement: { minimumDelayBetweenInterstitial: 30 } });
  const pkg = await buildChannelExportPackage([
    {
      path: 'index.html',
      data: Buffer.from('<html><head></head><body><script src="https://cdn.example.com/lib.js"></script></body></html>'),
    },
    {
      path: PLAYGAMA_BRIDGE_CONFIG_FILE,
      data: Buffer.from(customCfg),
    },
    {
      path: 'assets/图标.png',
      data: Buffer.from('png'),
    },
  ], { slug: 'bad-game', format: 'playgama' });

  assert.equal(pkg.passed, false);
  assert.equal(pkg.checks.find(c => c.id === 'ascii_filenames')?.tone, 'fail');
  assert.equal(pkg.checks.find(c => c.id === 'external_resources')?.tone, 'fail');
  const adHooksCheck = pkg.checks.find(c => c.id === 'ad_hooks');
  assert.equal(adHooksCheck?.tone, 'warn');
  assert.match(adHooksCheck?.detail ?? '', /OpenDesignGameSDK\.ads\.showInterstitial/);

  const files = readZipEntries(pkg.data);
  assert.equal(files.get(PLAYGAMA_BRIDGE_CONFIG_FILE), customCfg);
});

test('Playgama bridge script mounts OpenDesignGameSDK + aliases and aligns all 5 contract behaviors', async () => {
  const sentMessages: string[] = [];
  const progressCalls: number[] = [];
  const callOrder: string[] = [];
  const bannerCalls: Array<{ position?: string; placement?: string | null }> = [];
  const store = new Map<string, unknown>();
  const platformListeners = new Map<string, Array<(val: unknown) => void>>();
  const adListeners = new Map<string, Array<(state: string) => void>>();
  let queuedOutcome: 'rewarded' | 'early_close' | 'fail' | 'hang' = 'rewarded';

  const emitPlatform = (event: string, val: unknown) => {
    for (const fn of platformListeners.get(event) ?? []) fn(val);
  };
  const emitAd = (event: string, state: string) => {
    for (const fn of [...(adListeners.get(event) ?? [])]) fn(state);
  };

  let ctxState: 'running' | 'suspended' = 'running';
  class FakeAudioContext {
    get state() { return ctxState; }
    suspend() { ctxState = 'suspended'; return Promise.resolve(); }
    resume() { ctxState = 'running'; return Promise.resolve(); }
  }

  const fakeWindow: Record<string, unknown> = {
    AudioContext: FakeAudioContext,
    navigator: { language: 'en-US' },
    localStorage: {
      getItem: (k: string) => (store.has(k) ? String(store.get(k)) : null),
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
    },
    bridge: {
      isInitialized: false,
      initialize() {
        callOrder.push('initialize');
        (fakeWindow.bridge as { isInitialized: boolean }).isInitialized = true;
        return Promise.resolve();
      },
      setGameLoadingProgress(pct: number) {
        callOrder.push(`progress:${pct}`);
        progressCalls.push(pct);
      },
      platform: {
        id: 'qa_tool',
        language: 'en',
        isAudioEnabled: true,
        isPaused: false,
        on(event: string, fn: (val: unknown) => void) {
          platformListeners.set(event, [...(platformListeners.get(event) ?? []), fn]);
        },
        sendMessage(msg: string) {
          callOrder.push(`msg:${msg}`);
          sentMessages.push(msg);
          return Promise.resolve();
        },
      },
      storage: {
        get: async (keys: string | string[]) => (Array.isArray(keys) ? keys.map(k => store.get(k) ?? null) : (store.get(keys) ?? null)),
        set: async (keys: string | string[], vals: unknown) => {
          const ks = Array.isArray(keys) ? keys : [keys];
          const vs = Array.isArray(keys) ? (vals as unknown[]) : [vals];
          ks.forEach((k, i) => store.set(k, vs[i]));
        },
        delete: async (keys: string | string[]) => {
          const ks = Array.isArray(keys) ? keys : [keys];
          ks.forEach(k => store.delete(k));
        },
        flush: async () => {},
      },
      advertisement: {
        isInterstitialSupported: true,
        isRewardedSupported: true,
        isBannerSupported: true,
        on(event: string, fn: (state: string) => void) {
          adListeners.set(event, [...(adListeners.get(event) ?? []), fn]);
        },
        off(event: string, fn: (state: string) => void) {
          adListeners.set(event, (adListeners.get(event) ?? []).filter(item => item !== fn));
        },
        showInterstitial(_placement: string | null) {
          emitAd('interstitial_state_changed', 'loading');
          emitAd('interstitial_state_changed', 'opened');
          assert.equal(ctxState, 'suspended', 'AudioContext must suspend while interstitial ad is open');
          emitAd('interstitial_state_changed', 'closed');
        },
        showRewarded(_placement: string | null) {
          if (queuedOutcome === 'hang') {
            emitAd('rewarded_state_changed', 'opened');
            return;
          }
          emitAd('rewarded_state_changed', 'loading');
          if (queuedOutcome === 'fail') {
            emitAd('rewarded_state_changed', 'failed');
            return;
          }
          emitAd('rewarded_state_changed', 'opened');
          assert.equal(ctxState, 'suspended', 'AudioContext must suspend while rewarded ad is open');
          if (queuedOutcome === 'rewarded') {
            emitAd('rewarded_state_changed', 'rewarded');
          }
          emitAd('rewarded_state_changed', 'closed');
        },
        showBanner(position?: string, placement?: string | null) {
          bannerCalls.push({ position, placement });
        },
        hideBanner() {},
      },
    },
  };
  fakeWindow.window = fakeWindow;
  fakeWindow.globalThis = fakeWindow;

  const ctx = vm.createContext({
    ...fakeWindow,
    Set,
    Promise,
    Error,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Math,
    JSON,
    Date,
    setTimeout,
    clearTimeout,
  });
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.runInContext(buildPlaygamaOpenGameBridgeScript(), ctx);

  // Instantiate AudioContext after bridge wrapper installed.
  vm.runInContext('new AudioContext();', ctx);

  const sdk = (ctx as unknown as Record<string, any>).OpenDesignGameSDK;
  for (const alias of GAME_SDK_ALL_GLOBAL_NAMES) {
    assert.equal((ctx as unknown as Record<string, any>)[alias], sdk, `${alias} must alias OpenDesignGameSDK`);
  }

  // Calling setLoadingProgress before init() resolves must still invoke initialize() strictly first.
  const earlyProgress = sdk.lifecycle.setLoadingProgress(25);
  const initInfo = await sdk.init();
  await earlyProgress;
  assert.equal(initInfo.ok, true);
  assert.equal(initInfo.provider, 'playgama');
  assert.equal(initInfo.platformId, 'qa_tool');

  await sdk.lifecycle.firstFrameReady();
  await sdk.lifecycle.ready();
  await sdk.lifecycle.ready();
  await sdk.lifecycle.gameplayStart();
  await sdk.lifecycle.gameplayStop();
  assert.equal(callOrder[0], 'initialize');
  assert.deepEqual(callOrder.slice(0, 4), ['initialize', 'progress:25', 'progress:100', 'msg:game_ready']);
  assert.deepEqual(progressCalls, [25, 100]);
  assert.deepEqual(sentMessages, ['game_ready', 'gameplay_started', 'gameplay_stopped']);

  // Standard AdEventType events & LIFO pause ordering
  const adEvents: string[] = [];
  const offAd = sdk.ads.onEvent((ev: { type: string }) => adEvents.push(ev.type));
  const pauseOrder: string[] = [];
  sdk.ads.setPauseHandler({
    onPause: () => pauseOrder.push('global:pause'),
    onResume: () => pauseOrder.push('global:resume'),
  });

  const inter = await sdk.ads.showInterstitial('game_over', {
    onPause: () => pauseOrder.push('call:pause'),
    onResume: () => pauseOrder.push('call:resume'),
  });
  assert.equal(inter.ok, true);
  assert.equal(inter.rewarded, false);
  assert.equal(inter.status, 'completed');
  assert.deepEqual(pauseOrder, ['global:pause', 'call:pause', 'call:resume', 'global:resume']);
  assert.deepEqual(adEvents, ['request', 'pause', 'impression', 'completed', 'resume']);
  assert.equal(ctxState, 'running');

  adEvents.length = 0;
  queuedOutcome = 'rewarded';
  const rewOk = await sdk.ads.showRewarded('revive');
  assert.equal(rewOk.ok, true);
  assert.equal(rewOk.rewarded, true);
  assert.equal(rewOk.status, 'rewarded');
  assert.ok(adEvents.includes('rewarded'));
  assert.equal(ctxState, 'running');

  queuedOutcome = 'early_close';
  const rewSkipped = await sdk.ads.showRewarded('revive');
  assert.equal(rewSkipped.ok, false);
  assert.equal(rewSkipped.rewarded, false);
  assert.equal(rewSkipped.status, 'dismissed');

  queuedOutcome = 'fail';
  const rewFailed = await sdk.ads.showRewarded('revive');
  assert.equal(rewFailed.ok, false);
  assert.equal(rewFailed.rewarded, false);
  assert.equal(rewFailed.status, 'error');
  assert.equal(rewFailed.code, 'PLAYGAMA_AD_FAILED');

  // Concurrent busy check while an ad is in flight
  queuedOutcome = 'hang';
  const inflight = sdk.ads.showRewarded('revive');
  await new Promise(r => setTimeout(r, 0));
  const busyRes = await sdk.ads.showInterstitial('game_over');
  assert.equal(busyRes.ok, false);
  assert.equal(busyRes.status, 'busy');
  assert.equal(busyRes.code, 'AD_IN_FLIGHT');
  emitAd('rewarded_state_changed', 'closed');
  await inflight;

  // showBanner(placement, options)
  const bRes = await sdk.ads.showBanner('bottom_bar', { position: 'top' });
  assert.equal(bRes.ok, true);
  assert.equal(bRes.status, 'completed');
  assert.deepEqual(bannerCalls[0], { position: 'top', placement: 'bottom_bar' });
  offAd();

  // Single-key storage + JSON helpers + remove/clear
  await sdk.storage.set('bestScore', '420');
  assert.equal(await sdk.storage.get('bestScore'), '420');
  await sdk.storage.setJson('prefs', { sound: true, level: 3 });
  assert.deepEqual(await sdk.storage.getJson('prefs', { sound: false }), { sound: true, level: 3 });
  await sdk.storage.remove('bestScore');
  assert.equal(await sdk.storage.get('bestScore'), null);
  await sdk.storage.clear();
  assert.deepEqual(await sdk.storage.getJson('prefs', { sound: false }), { sound: false });

  // Verify platform audio mute/unmute listeners suspend/resume audio cleanly.
  emitPlatform('audio_state_changed', false);
  assert.equal(ctxState, 'suspended');
  emitPlatform('audio_state_changed', true);
  assert.equal(ctxState, 'running');
});

test('Playgama bridge delegates to pre-existing __OM_AUDIO_GUARD_CTRL__ without double wrapping AudioContext and gates initialize failure', async () => {
  const hostMuteOps: string[] = [];
  let ctxCtorCalls = 0;
  class HostAudioContext {
    constructor() { ctxCtorCalls += 1; }
  }
  const hostCtrl = {
    acquireMute: (reason: string) => hostMuteOps.push(`acquire:${reason}`),
    releaseMute: (reason: string) => hostMuteOps.push(`release:${reason}`),
    isMuted: () => false,
  };
  const adListeners = new Map<string, Array<(state: string) => void>>();

  const ctx = vm.createContext({
    AudioContext: HostAudioContext,
    __OM_AUDIO_GUARD_CTRL__: hostCtrl,
    navigator: { language: 'en-US' },
    bridge: {
      isInitialized: false,
      initialize: () => Promise.reject(new Error('network_down')),
      platform: { id: 'standalone', language: 'en', on() {}, sendMessage: async () => {} },
      advertisement: {
        isRewardedSupported: true,
        on(ev: string, fn: (s: string) => void) {
          adListeners.set(ev, [...(adListeners.get(ev) ?? []), fn]);
        },
        off() {},
        showRewarded() {},
      },
    },
    Set, Promise, Error, Number, String, Boolean, Array, Object, Math, JSON, Date, setTimeout, clearTimeout,
  });
  ctx.window = ctx;
  ctx.globalThis = ctx;

  vm.runInContext(buildPlaygamaOpenGameBridgeScript(), ctx);
  assert.equal((ctx as unknown as Record<string, any>).AudioContext, HostAudioContext, 'Should NOT wrap AudioContext when host guard exists');
  new (ctx as unknown as { AudioContext: new () => unknown }).AudioContext();
  assert.equal(ctxCtorCalls, 1);

  const sdk = (ctx as unknown as Record<string, any>).OpenDesignGameSDK;
  const denied = await sdk.ads.showRewarded('revive');
  assert.equal(denied.ok, false);
  assert.equal(denied.status, 'unavailable');
  assert.equal(denied.code, 'PLAYGAMA_INIT_FAILED');
  assert.deepEqual(hostMuteOps, []);
});

test('@opengame/sdk createAdsModule auto-detects Playgama host, defers pause until opened, and forwards lifecycle', async () => {
  const adListeners = new Map<string, Array<(s: string) => void>>();
  const messages: string[] = [];
  const pauseOps: string[] = [];
  let mode: 'fail_early' | 'reward' | 'interstitial' = 'fail_early';

  const scope: Record<string, unknown> = {
    bridge: {
      isInitialized: true,
      initialize: async () => {},
      setGameLoadingProgress: () => {},
      platform: {
        id: 'playgama',
        sendMessage: async (m: string) => { messages.push(m); },
      },
      advertisement: {
        isInterstitialSupported: true,
        isRewardedSupported: true,
        isBannerSupported: true,
        on(ev: string, fn: (s: string) => void) {
          adListeners.set(ev, [...(adListeners.get(ev) ?? []), fn]);
        },
        off(ev: string, fn: (s: string) => void) {
          adListeners.set(ev, (adListeners.get(ev) ?? []).filter(f => f !== fn));
        },
        showRewarded() {
          const emit = (s: string) => { for (const fn of [...(adListeners.get('rewarded_state_changed') ?? [])]) fn(s); };
          if (mode === 'fail_early') {
            emit('failed');
            return;
          }
          emit('opened');
          emit('rewarded');
          emit('closed');
        },
        showInterstitial() {
          const emit = (s: string) => { for (const fn of [...(adListeners.get('interstitial_state_changed') ?? [])]) fn(s); };
          emit('opened');
          emit('closed');
        },
        showBanner() {},
        hideBanner() {},
      },
    },
  };

  const bridge = createGameBridge({ globalScope: scope }).use(createAdsModule());
  assert.equal(bridge.env.host, 'playgama');
  assert.equal(bridge.ads.provider, 'playgama');

  // Early failure before 'opened' must not trigger pause/resume flicker
  const failRes: AdResult = await bridge.ads.showRewarded('revive', {
    onPause: () => pauseOps.push('pause'),
    onResume: () => pauseOps.push('resume'),
  });
  assert.equal(failRes.status, 'error');
  assert.deepEqual(pauseOps, []);

  mode = 'reward';
  const okRes = await bridge.ads.showRewarded('revive', {
    onPause: () => pauseOps.push('pause'),
    onResume: () => pauseOps.push('resume'),
  });
  assert.equal(okRes.rewarded, true);
  assert.equal(okRes.status, 'rewarded');
  assert.deepEqual(pauseOps, ['pause', 'resume']);

  const interRes = await bridge.ads.showInterstitial('game_over');
  assert.equal(interRes.status, 'completed');

  const bannerRes = await bridge.ads.showBanner('bottom_bar', { position: 'bottom' });
  assert.equal(bannerRes.status, 'completed');

  bridge.lifecycle.gameplayStart();
  bridge.lifecycle.gameplayStop();
  await new Promise(r => setTimeout(r, 0));
  assert.deepEqual(messages, ['game_ready', 'gameplay_started', 'gameplay_stopped']);
});

test('Kernel export action and HTTP GET /api/games/:id/export both accept format=playgama and return valid zip packages', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'playgama-export-routes-'));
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
    prompt: 'Playgama route verification game',
    orientation: 'portrait',
  });
  const projectId: string = created.game.id;
  await phase1.callKernel('opendesign_file_write', {
    action: 'write',
    studio: 'game',
    projectId,
    files: [
      {
        path: 'index.html',
        content: '<!DOCTYPE html><html><head><title>Route Test</title></head><body><script>window.OpenDesignGameSDK.ads.showInterstitial("round_end");</script></body></html>',
      },
    ],
  });
  await phase1.callKernel('opendesign_project_write', {
    action: 'set_status',
    studio: 'game',
    projectId,
    status: 'ready',
  });

  const kernelRes: any = await phase1.callKernel('opendesign_studio_action', {
    studio: 'game',
    projectId,
    action: 'export',
    params: { format: 'playgama' },
  });
  assert.equal(kernelRes.passed, true);
  assert.equal(kernelRes.mimeType, 'application/zip');
  assert.ok(String(kernelRes.fileName).endsWith('-playgama.zip'));
  const kernelZip = await readFile(kernelRes.outputPath);
  const kernelEntries = readZipEntries(kernelZip);
  assert.ok(kernelEntries.has('index.html'));
  assert.ok(kernelEntries.has(PLAYGAMA_BRIDGE_CONFIG_FILE));
  assert.ok(kernelEntries.has(PLAYGAMA_ADAPTER_SCRIPT_FILE));
  assert.equal(hasOrderedPlaygamaBridgeScripts(kernelEntries.get('index.html')!), true);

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
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  const httpRes = await fetch(`http://127.0.0.1:${port}/api/games/${encodeURIComponent(projectId)}/export?format=playgama`);
  assert.equal(httpRes.status, 200);
  assert.equal(httpRes.headers.get('content-type'), 'application/zip');
  assert.equal(httpRes.headers.get('x-openmotion-export-passed'), 'true');
  const httpEntries = readZipEntries(Buffer.from(await httpRes.arrayBuffer()));
  assert.ok(httpEntries.has('index.html'));
  assert.ok(httpEntries.has(PLAYGAMA_BRIDGE_CONFIG_FILE));
  assert.ok(httpEntries.has(PLAYGAMA_ADAPTER_SCRIPT_FILE));
  assert.equal(hasOrderedPlaygamaBridgeScripts(httpEntries.get('index.html')!), true);
});

test('PlaygamaAdapter and standalone export bridge drain timed-out flights with AWAITING_CLOSE until closed', async () => {
  // 1. Package PlaygamaAdapter via createGameBridge + createAdsModule
  const rewardedListeners = new Set<(state: string) => void>();
  const interListeners = new Set<(state: string) => void>();
  let rewardedCalls = 0;
  let interCalls = 0;
  const mockBridge = {
    EVENT_NAME: {
      REWARDED_STATE_CHANGED: 'rewarded_state_changed',
      INTERSTITIAL_STATE_CHANGED: 'interstitial_state_changed',
      PAUSE_STATE_CHANGED: 'pause_state_changed',
      AUDIO_STATE_CHANGED: 'audio_state_changed',
    },
    isInitialized: true,
    initialize: async () => {},
    platform: { id: 'mock', language: 'en', isAudioEnabled: true, isPaused: false, sendMessage: () => {} },
    advertisement: {
      isRewardedSupported: true,
      isInterstitialSupported: true,
      on: (ev: string, fn: (s: string) => void) => {
        if (ev === 'rewarded_state_changed') rewardedListeners.add(fn);
        if (ev === 'interstitial_state_changed') interListeners.add(fn);
      },
      off: (ev: string, fn: (s: string) => void) => {
        if (ev === 'rewarded_state_changed') rewardedListeners.delete(fn);
        if (ev === 'interstitial_state_changed') interListeners.delete(fn);
      },
      showRewarded: () => { rewardedCalls += 1; },
      showInterstitial: () => { interCalls += 1; },
    },
  };
  const emitRewarded = (s: string) => { for (const fn of [...rewardedListeners]) fn(s); };
  const emitInter = (s: string) => { for (const fn of [...interListeners]) fn(s); };

  const sdk = createGameBridge({ globalScope: { bridge: mockBridge } }).use(
    createAdsModule({ loadTimeoutMs: 25, maxShowTimeoutMs: 40, defaultInterstitialIntervalSec: 0 }),
  );
  const flight1Promise = sdk.ads.showRewarded('revive');
  await new Promise(r => setTimeout(r, 5));
  emitRewarded('opened');
  const flight1 = await flight1Promise;
  assert.equal(flight1.status, 'error');
  assert.equal(flight1.code, 'AD_SHOW_TIMEOUT');

  const flight2 = await sdk.ads.showRewarded('double_coins');
  assert.equal(flight2.ok, false);
  assert.equal(flight2.rewarded, false);
  assert.equal(flight2.status, 'busy');
  assert.equal(flight2.code, 'AWAITING_CLOSE');
  assert.equal(rewardedCalls, 1);

  emitRewarded('rewarded');
  emitRewarded('closed');
  assert.equal(rewardedListeners.size, 0);

  const flight3Promise = sdk.ads.showRewarded('double_coins');
  await new Promise(r => setTimeout(r, 5));
  emitRewarded('opened');
  emitRewarded('rewarded');
  emitRewarded('closed');
  const flight3 = await flight3Promise;
  assert.equal(flight3.ok, true);
  assert.equal(flight3.rewarded, true);
  assert.equal(flight3.status, 'rewarded');
  assert.equal(rewardedCalls, 2);

  // Interstitial stale close drain on PlaygamaAdapter
  const inter1Promise = sdk.ads.showInterstitial('level_1');
  await new Promise(r => setTimeout(r, 5));
  emitInter('opened');
  const inter1 = await inter1Promise;
  assert.equal(inter1.code, 'AD_SHOW_TIMEOUT');
  const inter2 = await sdk.ads.showInterstitial('level_2');
  assert.equal(inter2.status, 'busy');
  assert.equal(inter2.code, 'AWAITING_CLOSE');
  emitInter('closed');
  const inter3Promise = sdk.ads.showInterstitial('level_3');
  await new Promise(r => setTimeout(r, 5));
  emitInter('opened');
  emitInter('closed');
  const inter3 = await inter3Promise;
  assert.equal(inter3.status, 'completed');
  assert.equal(interCalls, 2);

  // 2. Standalone exported buildPlaygamaOpenGameBridgeScript({ showTimeoutMs: 30 })
  const scriptRewarded = new Set<(s: string) => void>();
  let scriptShowCount = 0;
  const hostBridge = {
    EVENT_NAME: {
      REWARDED_STATE_CHANGED: 'rewarded_state_changed',
      INTERSTITIAL_STATE_CHANGED: 'interstitial_state_changed',
      PAUSE_STATE_CHANGED: 'pause_state_changed',
      AUDIO_STATE_CHANGED: 'audio_state_changed',
    },
    isInitialized: true,
    initialize: async () => {},
    platform: { id: 'mock', language: 'en', isAudioEnabled: true, isPaused: false, sendMessage: () => {} },
    advertisement: {
      isRewardedSupported: true,
      isInterstitialSupported: true,
      on: (ev: string, fn: (s: string) => void) => {
        if (ev === 'rewarded_state_changed') scriptRewarded.add(fn);
      },
      off: (ev: string, fn: (s: string) => void) => {
        if (ev === 'rewarded_state_changed') scriptRewarded.delete(fn);
      },
      showRewarded: () => { scriptShowCount += 1; },
      showInterstitial: () => {},
    },
  };
  const win: Record<string, unknown> = {
    bridge: hostBridge,
    setTimeout,
    clearTimeout,
    Promise,
    JSON,
    URL,
    console,
    navigator: { language: 'en-US' },
  };
  win.window = win;
  win.globalThis = win;
  vm.runInNewContext(buildPlaygamaOpenGameBridgeScript({ showTimeoutMs: 30 }), win);
  const exportedSdk = win.OpenDesignGameSDK as {
    ads: { showRewarded: (placement: string) => Promise<AdResult> };
  };

  const s1Promise = exportedSdk.ads.showRewarded('revive');
  await new Promise(r => setTimeout(r, 5));
  for (const fn of [...scriptRewarded]) fn('opened');
  const s1 = await s1Promise;
  assert.equal(s1.status, 'error');
  assert.equal(s1.code, 'PLAYGAMA_AD_TIMEOUT');

  const s2 = await exportedSdk.ads.showRewarded('double_coins');
  assert.equal(s2.status, 'busy');
  assert.equal(s2.code, 'AWAITING_CLOSE');
  assert.equal(s2.rewarded, false);
  assert.equal(scriptShowCount, 1);

  for (const fn of [...scriptRewarded]) fn('rewarded');
  for (const fn of [...scriptRewarded]) fn('closed');
  assert.equal(scriptRewarded.size, 0);

  const s3Promise = exportedSdk.ads.showRewarded('double_coins');
  await new Promise(r => setTimeout(r, 5));
  for (const fn of [...scriptRewarded]) fn('opened');
  for (const fn of [...scriptRewarded]) fn('rewarded');
  for (const fn of [...scriptRewarded]) fn('closed');
  const s3 = await s3Promise;
  assert.equal(s3.ok, true);
  assert.equal(s3.rewarded, true);
  assert.equal(s3.status, 'rewarded');
  assert.equal(scriptShowCount, 2);
});

test('Playgama standalone bridge gates failed/timed-out init across storage/hideBanner and allows lifecycle.ready retry', async () => {
  const hostCalls: string[] = [];
  let initMode: 'reject' | 'succeed' = 'reject';
  const hostBridge = {
    isInitialized: false,
    platform: {
      id: 'playgama',
      language: 'en',
      isAudioEnabled: true,
      isPaused: false,
      sendMessage: (msg: string) => { hostCalls.push(`msg:${msg}`); },
    },
    advertisement: {
      hideBanner: () => { hostCalls.push('hideBanner'); },
      showBanner: () => {},
    },
    storage: {
      get: async () => { hostCalls.push('storage.get'); return null; },
      set: async () => { hostCalls.push('storage.set'); },
      delete: async () => { hostCalls.push('storage.delete'); },
      flush: async () => { hostCalls.push('storage.flush'); },
    },
    initialize: async () => {
      if (initMode === 'reject') throw new Error('boot_offline');
      hostBridge.isInitialized = true;
    },
  };
  const win: Record<string, unknown> = {
    bridge: hostBridge,
    setTimeout,
    clearTimeout,
    Promise,
    JSON,
    URL,
    console,
    navigator: { language: 'en-US' },
  };
  win.window = win;
  win.globalThis = win;
  vm.runInNewContext(buildPlaygamaOpenGameBridgeScript(), win);
  const sdk = win.OpenDesignGameSDK as {
    lifecycle: { ready: () => Promise<void> };
    ads: { hideBanner: () => Promise<void> };
    storage: {
      set: (k: string, v: string) => Promise<void>;
      get: (k: string) => Promise<string | null>;
      remove: (k: string) => Promise<void>;
      clear: () => Promise<void>;
      flush: () => Promise<void>;
    };
  };

  await sdk.storage.set('stage', '1');
  assert.equal(await sdk.storage.get('stage'), '1');
  await sdk.storage.remove('stage');
  await sdk.storage.clear();
  await sdk.storage.flush();
  await sdk.ads.hideBanner();
  await sdk.lifecycle.ready();
  assert.deepEqual(hostCalls, []);

  // Retry lifecycle.ready once initialize starts succeeding (pending offline delete flushes on recovery too)
  initMode = 'succeed';
  await sdk.lifecycle.ready();
  assert.deepEqual(hostCalls, ['storage.delete', 'msg:game_ready']);

  // Hung initialize() settles boundedly with PLAYGAMA_INIT_TIMEOUT
  const hungWin: Record<string, unknown> = {
    bridge: {
      isInitialized: false,
      initialize: () => new Promise(() => {}),
      advertisement: { isRewardedSupported: true, showRewarded: () => {} },
    },
    setTimeout,
    clearTimeout,
    Promise,
    JSON,
    URL,
    console,
    navigator: { language: 'en-US' },
  };
  hungWin.window = hungWin;
  hungWin.globalThis = hungWin;
  vm.runInNewContext(buildPlaygamaOpenGameBridgeScript({ initTimeoutMs: 30 }), hungWin);
  const hungSdk = hungWin.OpenDesignGameSDK as {
    ads: { showRewarded: (placement: string) => Promise<AdResult> };
  };
  const timeoutRes = await hungSdk.ads.showRewarded('revive');
  assert.equal(timeoutRes.ok, false);
  assert.equal(timeoutRes.status, 'unavailable');
  assert.equal(timeoutRes.code, 'PLAYGAMA_INIT_TIMEOUT');
});

test('Playgama HTML script detection ignores comments/local paths, checks order, and scans external JS/CSS URLs', async () => {
  const commentedHtml = `<!-- <script src="${PLAYGAMA_BRIDGE_CDN_URL}"></script> --><script src="./playgama-bridge.js"></script>`;
  assert.equal(hasPlaygamaBridgeScript(commentedHtml), false);

  const reversedHtml = `<head><script src="./${PLAYGAMA_ADAPTER_SCRIPT_FILE}"></script><script src="${PLAYGAMA_BRIDGE_CDN_URL}"></script></head>`;
  assert.equal(hasOrderedPlaygamaBridgeScripts(reversedHtml), false);

  const orderedHtml = `<head><script src="${PLAYGAMA_BRIDGE_CDN_URL}"></script><script src="./${PLAYGAMA_ADAPTER_SCRIPT_FILE}"></script></head>`;
  assert.equal(hasOrderedPlaygamaBridgeScripts(orderedHtml), true);

  const hosts = findPlaygamaExternalHosts([
    { name: 'index.html', content: orderedHtml },
    { name: PLAYGAMA_ADAPTER_SCRIPT_FILE, content: 'fetch("https://ignored-adapter.example/test")' },
    { name: 'app.js', content: 'const label = `Score: ${score}`; fetch("https://evil.example/api"); fetch(`https://cdn.evil.example/${id}`);' },
    { name: 'style.css', content: 'body { background-image: url(https://fonts.example/a.woff2); }' },
  ]);
  assert.deepEqual(hosts.sort(), ['cdn.evil.example', 'evil.example', 'fonts.example']);

  const pkg = await buildChannelExportPackage(
    [
      { path: 'index.html', data: Buffer.from(`<!DOCTYPE html><html>${orderedHtml}<body><script src="./app.js"></script></body></html>`) },
      { path: 'app.js', data: Buffer.from('window.OpenDesignGameSDK.ads.showInterstitial("over"); fetch("https://evil.example/api");') },
      { path: 'style.css', data: Buffer.from('body { background: url(https://fonts.example/a.woff2); }') },
    ],
    { slug: 'external-assets', format: 'playgama' },
  );
  const extCheck = pkg.checks.find(c => c.id === 'external_resources');
  assert.equal(extCheck?.tone, 'fail');
  assert.match(extCheck?.detail ?? '', /evil\.example/);
  assert.match(extCheck?.detail ?? '', /fonts\.example/);
});

test('Playgama bridge host storage envelope survives auto-JSON.parse without double-parsing primitives', async () => {
  const rawStore = new Map<string, string>();
  const hostBridge = {
    isInitialized: true,
    storage: {
      set: async (key: string | string[], value: unknown) => {
        const keys = Array.isArray(key) ? key : [key];
        const vals = Array.isArray(key) ? (Array.isArray(value) ? value : [value]) : [value];
        for (let i = 0; i < keys.length; i += 1) {
          rawStore.set(keys[i], String(vals[i]));
        }
      },
      get: async (key: string | string[]) => {
        const readOne = (k: string) => {
          const raw = rawStore.get(k);
          if (raw === undefined) return null;
          // Simulate Playgama StorageModule automatic JSON.parse on valid JSON values
          try { return JSON.parse(raw); } catch { return raw; }
        };
        return Array.isArray(key) ? key.map(readOne) : readOne(key);
      },
      delete: async (key: string | string[]) => {
        for (const k of Array.isArray(key) ? key : [key]) rawStore.delete(k);
      },
      flush: async () => {},
    },
  };
  const win: Record<string, unknown> = {
    bridge: hostBridge,
    setTimeout,
    clearTimeout,
    Promise,
    JSON,
    URL,
    console,
    navigator: { language: 'en-US' },
  };
  win.window = win;
  win.globalThis = win;
  vm.runInNewContext(buildPlaygamaOpenGameBridgeScript(), win);
  const sdk = win.OpenDesignGameSDK as {
    storage: {
      set: (k: string, v: string) => Promise<void>;
      get: (k: string) => Promise<string | null>;
      setJson: (k: string, v: unknown) => Promise<void>;
      getJson: <T>(k: string, fallback: T) => Promise<T>;
    };
  };

  await sdk.storage.setJson('stage', 'level_1');
  assert.equal(await sdk.storage.getJson('stage', 'fallback'), 'level_1');

  await sdk.storage.set('score', '420');
  assert.equal(await sdk.storage.get('score'), '420');

  await sdk.storage.setJson('prefs', { sound: true, count: 3 });
  assert.deepEqual(await sdk.storage.getJson('prefs', {}), { sound: true, count: 3 });
});

test('Playgama bridge preserves showBanner("top") placement, single rewarded event, and captured mid-ad pause handler', async () => {
  const rewardedListeners = new Set<(s: string) => void>();
  const bannerCalls: Array<{ position: unknown; placement: unknown }> = [];
  let pauseA = 0;
  let resumeA = 0;
  let pauseB = 0;
  let resumeB = 0;

  const hostBridge = {
    EVENT_NAME: {
      REWARDED_STATE_CHANGED: 'rewarded_state_changed',
      INTERSTITIAL_STATE_CHANGED: 'interstitial_state_changed',
    },
    isInitialized: true,
    initialize: async () => {},
    platform: { id: 'mock', language: 'en', isAudioEnabled: true, isPaused: false, sendMessage: () => {} },
    advertisement: {
      isBannerSupported: true,
      isRewardedSupported: true,
      on: (ev: string, fn: (s: string) => void) => {
        if (ev === 'rewarded_state_changed') rewardedListeners.add(fn);
      },
      off: (ev: string, fn: (s: string) => void) => {
        if (ev === 'rewarded_state_changed') rewardedListeners.delete(fn);
      },
      showBanner: (position?: unknown, placement?: unknown) => {
        bannerCalls.push({ position, placement });
      },
      showRewarded: () => {},
    },
  };
  const win: Record<string, unknown> = {
    bridge: hostBridge,
    setTimeout,
    clearTimeout,
    Promise,
    JSON,
    URL,
    console,
    navigator: { language: 'en-US' },
  };
  win.window = win;
  win.globalThis = win;
  vm.runInNewContext(buildPlaygamaOpenGameBridgeScript(), win);
  const sdk = win.OpenDesignGameSDK as {
    ads: {
      setPauseHandler: (h: { onPause: () => void; onResume: () => void }) => void;
      showBanner: (placementOrPos?: string, optsOrPlacement?: string | Record<string, unknown>) => Promise<AdResult>;
      showRewarded: (placement?: string) => Promise<AdResult>;
      onEvent: (fn: (e: { type: string }) => void) => () => void;
    };
  };

  await sdk.ads.showBanner('top');
  await sdk.ads.showBanner('top', 'header');
  await sdk.ads.showBanner('top_slot', { position: 'top' });
  assert.deepEqual(bannerCalls, [
    { position: 'bottom', placement: 'top' },
    { position: 'top', placement: 'header' },
    { position: 'top', placement: 'top_slot' },
  ]);

  const events: string[] = [];
  sdk.ads.onEvent(e => { events.push(e.type); });
  sdk.ads.setPauseHandler({ onPause: () => { pauseA += 1; }, onResume: () => { resumeA += 1; } });

  const rewPromise = sdk.ads.showRewarded('revive');
  await new Promise(r => setTimeout(r, 5));
  for (const fn of [...rewardedListeners]) fn('opened');
  assert.equal(pauseA, 1);

  // Swap pause handler mid-ad; closing must invoke the captured handler A's onResume
  sdk.ads.setPauseHandler({ onPause: () => { pauseB += 1; }, onResume: () => { resumeB += 1; } });
  for (const fn of [...rewardedListeners]) fn('rewarded');
  for (const fn of [...rewardedListeners]) fn('closed');
  await rewPromise;

  assert.equal(events.filter(t => t === 'rewarded').length, 1);
  assert.equal(events.includes('completed'), false);
  assert.equal(resumeA, 1);
  assert.equal(pauseB, 0);
  assert.equal(resumeB, 0);
});

test('Timed-out rewarded ad blocks cross-kind interstitial with AWAITING_CLOSE until rewarded closes', async () => {
  const rewardedListeners = new Set<(s: string) => void>();
  const interListeners = new Set<(s: string) => void>();
  let hostInterCalls = 0;
  const mockBridge = {
    EVENT_NAME: {
      REWARDED_STATE_CHANGED: 'rewarded_state_changed',
      INTERSTITIAL_STATE_CHANGED: 'interstitial_state_changed',
    },
    isInitialized: true,
    initialize: async () => {},
    platform: { id: 'mock', language: 'en', isAudioEnabled: true, isPaused: false, sendMessage: () => {} },
    advertisement: {
      isRewardedSupported: true,
      isInterstitialSupported: true,
      on: (ev: string, fn: (s: string) => void) => {
        if (ev === 'rewarded_state_changed') rewardedListeners.add(fn);
        if (ev === 'interstitial_state_changed') interListeners.add(fn);
      },
      off: (ev: string, fn: (s: string) => void) => {
        if (ev === 'rewarded_state_changed') rewardedListeners.delete(fn);
        if (ev === 'interstitial_state_changed') interListeners.delete(fn);
      },
      showRewarded: () => {},
      showInterstitial: () => { hostInterCalls += 1; },
    },
  };

  // 1. PlaygamaAdapter via createAdsModule
  const sdk = createGameBridge({ globalScope: { bridge: mockBridge } }).use(
    createAdsModule({ loadTimeoutMs: 25, maxShowTimeoutMs: 40, defaultInterstitialIntervalSec: 0 }),
  );
  const rewPromise = sdk.ads.showRewarded('revive');
  await new Promise(r => setTimeout(r, 5));
  for (const fn of [...rewardedListeners]) fn('opened');
  const rewTimeout = await rewPromise;
  assert.equal(rewTimeout.code, 'AD_SHOW_TIMEOUT');

  const blockedInter = await sdk.ads.showInterstitial('between_levels');
  assert.equal(blockedInter.ok, false);
  assert.equal(blockedInter.status, 'busy');
  assert.equal(blockedInter.code, 'AWAITING_CLOSE');
  assert.equal(hostInterCalls, 0);

  for (const fn of [...rewardedListeners]) fn('closed');
  const interPromise = sdk.ads.showInterstitial('between_levels');
  await new Promise(r => setTimeout(r, 5));
  for (const fn of [...interListeners]) fn('opened');
  for (const fn of [...interListeners]) fn('closed');
  const interOk = await interPromise;
  assert.equal(interOk.ok, true);
  assert.equal(interOk.status, 'completed');
  assert.equal(hostInterCalls, 1);

  // 2. Standalone exported buildPlaygamaOpenGameBridgeScript
  hostInterCalls = 0;
  rewardedListeners.clear();
  interListeners.clear();
  const win: Record<string, unknown> = {
    bridge: mockBridge,
    setTimeout,
    clearTimeout,
    Promise,
    JSON,
    URL,
    console,
    navigator: { language: 'en-US' },
  };
  win.window = win;
  win.globalThis = win;
  vm.runInNewContext(buildPlaygamaOpenGameBridgeScript({ showTimeoutMs: 30 }), win);
  const exportedSdk = win.OpenDesignGameSDK as {
    ads: {
      showRewarded: (placement?: string) => Promise<AdResult>;
      showInterstitial: (placement?: string) => Promise<AdResult>;
    };
  };

  const sRewPromise = exportedSdk.ads.showRewarded('revive');
  await new Promise(r => setTimeout(r, 5));
  for (const fn of [...rewardedListeners]) fn('opened');
  const sRewTimeout = await sRewPromise;
  assert.equal(sRewTimeout.code, 'PLAYGAMA_AD_TIMEOUT');

  const sBlockedInter = await exportedSdk.ads.showInterstitial('between_levels');
  assert.equal(sBlockedInter.ok, false);
  assert.equal(sBlockedInter.status, 'busy');
  assert.equal(sBlockedInter.code, 'AWAITING_CLOSE');
  assert.equal(hostInterCalls, 0);

  for (const fn of [...rewardedListeners]) fn('closed');
  const sInterPromise = exportedSdk.ads.showInterstitial('between_levels');
  await new Promise(r => setTimeout(r, 5));
  for (const fn of [...interListeners]) fn('opened');
  for (const fn of [...interListeners]) fn('closed');
  const sInterOk = await sInterPromise;
  assert.equal(sInterOk.ok, true);
  assert.equal(sInterOk.status, 'completed');
  assert.equal(hostInterCalls, 1);
});

test('Playgama standalone bridge syncs offline writes after initialize() recovers', async () => {
  const hostStore = new Map<string, string>();
  let failInit = true;
  const hostBridge = {
    isInitialized: false,
    platform: { id: 'playgama', language: 'en', isAudioEnabled: true, isPaused: false, sendMessage: () => {} },
    storage: {
      set: async (key: string | string[], val: unknown) => {
        const keys = Array.isArray(key) ? key : [key];
        const vals = Array.isArray(key) ? (Array.isArray(val) ? val : [val]) : [val];
        for (let i = 0; i < keys.length; i += 1) hostStore.set(keys[i], String(vals[i]));
      },
      get: async (key: string | string[]) => {
        const readOne = (k: string) => {
          const raw = hostStore.get(k);
          if (raw === undefined) return null;
          try { return JSON.parse(raw); } catch { return raw; }
        };
        return Array.isArray(key) ? key.map(readOne) : readOne(key);
      },
      delete: async (key: string | string[]) => {
        for (const k of Array.isArray(key) ? key : [key]) hostStore.delete(k);
      },
      flush: async () => {},
    },
    initialize: async () => {
      if (failInit) throw new Error('boot_offline');
      hostBridge.isInitialized = true;
    },
  };
  const win: Record<string, unknown> = {
    bridge: hostBridge,
    setTimeout,
    clearTimeout,
    Promise,
    JSON,
    URL,
    console,
    navigator: { language: 'en-US' },
  };
  win.window = win;
  win.globalThis = win;
  vm.runInNewContext(buildPlaygamaOpenGameBridgeScript(), win);
  const sdk = win.OpenDesignGameSDK as {
    storage: {
      readonly provider: string;
      set: (k: string, v: string) => Promise<{ ok: boolean; provider: string }>;
      get: (k: string) => Promise<string | null>;
      remove: (k: string) => Promise<{ ok: boolean; provider: string }>;
    };
  };

  assert.equal(sdk.storage.provider, 'local');
  const writeDuringFailure = await sdk.storage.set('level', '42');
  assert.equal(writeDuringFailure.ok, true);
  assert.equal(writeDuringFailure.provider, 'local');

  failInit = false;
  assert.equal(await sdk.storage.get('level'), '42');
  assert.equal(sdk.storage.provider, 'playgama');
  assert.ok(hostStore.has('level'), 'offline write must sync to host storage upon init recovery');

  await sdk.storage.remove('level');
  assert.equal(await sdk.storage.get('level'), null);
  assert.equal(hostStore.has('level'), false);
});

test('Playgama HTML injector orders existing CDN/adapter tags, rejects async/defer/data-src, and catches srcset + // external URLs', async () => {
  // 1. Existing official CDN script inside <head> gets adapter inserted AFTER CDN
  const cdnOnlyHtml = `<!DOCTYPE html><html><head><script src="${PLAYGAMA_BRIDGE_CDN_URL}"></script></head><body><script>window.OpenDesignGameSDK.ads.showRewarded("revive");</script></body></html>`;
  const injectedAfterCdn = injectPlaygamaBridgeHtml(cdnOnlyHtml);
  assert.equal(hasOrderedPlaygamaBridgeScripts(injectedAfterCdn), true);
  const cdnOnlyPkg = await buildChannelExportPackage(
    [{ path: 'index.html', data: Buffer.from(cdnOnlyHtml) }],
    { slug: 'cdn-only', format: 'playgama' },
  );
  assert.equal(cdnOnlyPkg.checks.find(c => c.id === 'bridge_sdk')?.tone, 'ok');

  // 2. Existing data-src CDN + adapter ignores data-src and injects real CDN BEFORE adapter
  const dataSrcHtml = `<!DOCTYPE html><html><head><script data-src="${PLAYGAMA_BRIDGE_CDN_URL}"></script><script src="./${PLAYGAMA_ADAPTER_SCRIPT_FILE}"></script></head><body></body></html>`;
  assert.equal(hasPlaygamaBridgeScript(dataSrcHtml), false);
  assert.equal(hasOrderedPlaygamaBridgeScripts(dataSrcHtml), false);
  assert.equal(hasOrderedPlaygamaBridgeScripts(injectPlaygamaBridgeHtml(dataSrcHtml)), true);

  // 3. async or defer on official CDN fails classic sync script check
  const asyncHtml = `<!DOCTYPE html><html><head><script async src="${PLAYGAMA_BRIDGE_CDN_URL}"></script><script src="./${PLAYGAMA_ADAPTER_SCRIPT_FILE}"></script></head><body><script>window.OpenDesignGameSDK.ads.showInterstitial("win");</script></body></html>`;
  const deferHtml = asyncHtml.replace(' async ', ' defer ');
  assert.equal(hasPlaygamaBridgeScript(asyncHtml), false);
  assert.equal(hasOrderedPlaygamaBridgeScripts(asyncHtml), false);
  assert.equal(hasOrderedPlaygamaBridgeScripts(deferHtml), false);
  const asyncPkg = await buildChannelExportPackage(
    [{ path: 'index.html', data: Buffer.from(asyncHtml) }],
    { slug: 'async-cdn', format: 'playgama' },
  );
  assert.equal(asyncPkg.checks.find(c => c.id === 'bridge_sdk')?.tone, 'fail');

  // 4. srcset and protocol-relative // external URLs fail external_resources in HTML + CSS
  const extHosts = findPlaygamaExternalHosts([
    {
      name: 'index.html',
      content: `<html><body><img srcset="https://img1.evil.example/a.png 1x, //img2.evil.example/b.png 2x"><div style="background:url(//style.evil.example/bg.png)"></div></body></html>`,
    },
    { name: 'styles.css', content: 'body { background: url(//fonts.evil.example/a.woff2); }' },
  ]);
  assert.deepEqual(extHosts, ['fonts.evil.example', 'img1.evil.example', 'img2.evil.example', 'style.evil.example']);

  const extPkg = await buildChannelExportPackage(
    [
      {
        path: 'index.html',
        data: Buffer.from('<!DOCTYPE html><html><head></head><body><img srcset="https://img1.evil.example/a.png 1x, //img2.evil.example/b.png 2x"><script>window.OpenDesignGameSDK.ads.showInterstitial("win");</script></body></html>'),
      },
      { path: 'styles.css', data: Buffer.from('body { background: url(//fonts.evil.example/a.woff2); }') },
    ],
    { slug: 'srcset-proto', format: 'playgama' },
  );
  const extCheck = extPkg.checks.find(c => c.id === 'external_resources');
  assert.equal(extCheck?.tone, 'fail');
  assert.match(extCheck?.detail ?? '', /img1\.evil\.example/);
  assert.match(extCheck?.detail ?? '', /img2\.evil\.example/);
  assert.match(extCheck?.detail ?? '', /fonts\.evil\.example/);
});

test('installStandardGameBridge before Playgama v2.5.0 initialize() preserves Playgama host, ads, and storage', async () => {
  function createAsyncInitPlaygamaHost() {
    const rewardedListeners = new Set<(s: string) => void>();
    const hostStore = new Map<string, string>();
    const hostBridge: Record<string, any> = {
      isInitialized: false,
      EVENT_NAME: {
        REWARDED_STATE_CHANGED: 'rewarded_state_changed',
        INTERSTITIAL_STATE_CHANGED: 'interstitial_state_changed',
        PAUSE_STATE_CHANGED: 'pause_state_changed',
        AUDIO_STATE_CHANGED: 'audio_state_changed',
      },
      initialize: async () => {
        await new Promise(r => setTimeout(r, 10));
        hostBridge.platform = { id: 'poki', language: 'en', isAudioEnabled: true, isPaused: false, sendMessage: () => {} };
        hostBridge.advertisement = {
          isRewardedSupported: true,
          isInterstitialSupported: true,
          on: (ev: string, fn: (s: string) => void) => { if (ev === 'rewarded_state_changed') rewardedListeners.add(fn); },
          off: (ev: string, fn: (s: string) => void) => { if (ev === 'rewarded_state_changed') rewardedListeners.delete(fn); },
          showRewarded: () => {
            setTimeout(() => {
              for (const fn of [...rewardedListeners]) fn('opened');
              for (const fn of [...rewardedListeners]) fn('rewarded');
              for (const fn of [...rewardedListeners]) fn('closed');
            }, 5);
          },
          showInterstitial: () => {},
        };
        hostBridge.storage = {
          set: async (k: string, v: string) => { hostStore.set(k, v); },
          get: async (k: string) => {
            const raw = hostStore.get(k);
            if (raw === undefined) return null;
            try { return JSON.parse(raw); } catch { return raw; }
          },
          delete: async (k: string) => { hostStore.delete(k); },
          flush: async () => {},
        };
        hostBridge.isInitialized = true;
      },
    };
    return { hostBridge, hostStore };
  }

  // Scenario A: Direct @opengame/sdk installStandardGameBridge before bridge.initialize()
  const hostA = createAsyncInitPlaygamaHost();
  const sdkA = installStandardGameBridge({ globalScope: { bridge: hostA.hostBridge } });
  assert.equal(sdkA.env.host, 'playgama');
  assert.equal(sdkA.ads.provider, 'playgama');
  const resA = await sdkA.ads.showRewarded('revive');
  assert.equal(resA.ok, true);
  assert.equal(resA.rewarded, true);
  assert.equal(resA.provider, 'playgama');

  // Scenario B: Exported playgama-opengame-bridge.js loaded first, then game calls installStandardGameBridge before init
  const hostB = createAsyncInitPlaygamaHost();
  const winB: Record<string, unknown> = {
    bridge: hostB.hostBridge,
    setTimeout,
    clearTimeout,
    Promise,
    JSON,
    URL,
    console,
    navigator: { language: 'en-US' },
  };
  winB.window = winB;
  winB.globalThis = winB;
  vm.runInNewContext(buildPlaygamaOpenGameBridgeScript(), winB);
  const sdkB = installStandardGameBridge({ globalScope: winB });
  assert.equal(sdkB.env.host, 'playgama');
  assert.equal(sdkB.ads.provider, 'playgama');

  const resB = await sdkB.ads.showRewarded('revive');
  assert.equal(resB.ok, true);
  assert.equal(resB.rewarded, true);
  assert.equal(resB.provider, 'playgama');

  await sdkB.storage.set('stage', '2');
  assert.equal(sdkB.storage.provider, 'playgama');
  assert.equal(await sdkB.storage.get('stage'), '2');
});

test('Playgama stale flight token ignores late old rejections and respects host busy state', async () => {
  const rewardedListeners = new Set<(s: string) => void>();
  let rejectFlight1: ((err: Error) => void) | null = null;
  let showCalls = 0;
  const mockBridge: Record<string, any> = {
    EVENT_NAME: {
      REWARDED_STATE_CHANGED: 'rewarded_state_changed',
      INTERSTITIAL_STATE_CHANGED: 'interstitial_state_changed',
    },
    isInitialized: true,
    initialize: async () => {},
    platform: { id: 'mock', language: 'en', isAudioEnabled: true, isPaused: false, sendMessage: () => {} },
    advertisement: {
      isRewardedSupported: true,
      isInterstitialSupported: true,
      interstitialState: 'closed',
      rewardedState: 'closed',
      on: (ev: string, fn: (s: string) => void) => {
        if (ev === 'rewarded_state_changed') rewardedListeners.add(fn);
      },
      off: (ev: string, fn: (s: string) => void) => {
        if (ev === 'rewarded_state_changed') rewardedListeners.delete(fn);
      },
      showRewarded: () => {
        showCalls += 1;
        if (showCalls === 1) {
          return new Promise<void>((_res, rej) => { rejectFlight1 = rej; });
        }
        return undefined;
      },
      showInterstitial: () => {},
    },
  };

  // 1. PlaygamaAdapter: Flight 1 times out & closes; Flight 2 times out; late Flight 1 reject must NOT clear Flight 2 lock
  const sdk = createGameBridge({ globalScope: { bridge: mockBridge } }).use(
    createAdsModule({ loadTimeoutMs: 20, maxShowTimeoutMs: 30, defaultInterstitialIntervalSec: 0 }),
  );
  const f1 = sdk.ads.showRewarded('revive');
  await new Promise(r => setTimeout(r, 5));
  for (const fn of [...rewardedListeners]) fn('opened');
  assert.equal((await f1).code, 'AD_SHOW_TIMEOUT');
  for (const fn of [...rewardedListeners]) fn('closed');

  const f2 = sdk.ads.showRewarded('double_coins');
  await new Promise(r => setTimeout(r, 5));
  for (const fn of [...rewardedListeners]) fn('opened');
  assert.equal((await f2).code, 'AD_SHOW_TIMEOUT');

  // Late rejection from old Flight 1 must not unlock Flight 2
  rejectFlight1?.(new Error('late_reject'));
  await new Promise(r => setTimeout(r, 5));
  const blocked3 = await sdk.ads.showInterstitial('after_late_reject');
  assert.equal(blocked3.status, 'busy');
  assert.equal(blocked3.code, 'AWAITING_CLOSE');

  for (const fn of [...rewardedListeners]) fn('closed');

  // Pre-existing host fullscreen state blocks with AD_IN_FLIGHT without locking permanently in AWAITING_CLOSE
  mockBridge.advertisement.interstitialState = 'opened';
  const beforeCalls = showCalls;
  const busyRes = await sdk.ads.showRewarded('revive');
  assert.equal(busyRes.status, 'busy');
  assert.equal(busyRes.code, 'AD_IN_FLIGHT');
  assert.equal(showCalls, beforeCalls);

  mockBridge.advertisement.interstitialState = 'closed';
  const okAfterClearPromise = sdk.ads.showRewarded('revive');
  await new Promise(r => setTimeout(r, 5));
  for (const fn of [...rewardedListeners]) fn('opened');
  for (const fn of [...rewardedListeners]) fn('rewarded');
  for (const fn of [...rewardedListeners]) fn('closed');
  assert.equal((await okAfterClearPromise).rewarded, true);

  // 2. Same guarantees on standalone buildPlaygamaOpenGameBridgeScript
  rewardedListeners.clear();
  showCalls = 0;
  rejectFlight1 = null;
  const win: Record<string, unknown> = {
    bridge: mockBridge,
    setTimeout,
    clearTimeout,
    Promise,
    JSON,
    URL,
    console,
    navigator: { language: 'en-US' },
  };
  win.window = win;
  win.globalThis = win;
  vm.runInNewContext(buildPlaygamaOpenGameBridgeScript({ showTimeoutMs: 25 }), win);
  const exportedSdk = win.OpenDesignGameSDK as {
    ads: {
      showRewarded: (placement?: string) => Promise<AdResult>;
      showInterstitial: (placement?: string) => Promise<AdResult>;
    };
  };

  const sf1 = exportedSdk.ads.showRewarded('revive');
  await new Promise(r => setTimeout(r, 5));
  for (const fn of [...rewardedListeners]) fn('opened');
  assert.equal((await sf1).code, 'PLAYGAMA_AD_TIMEOUT');
  for (const fn of [...rewardedListeners]) fn('closed');

  const sf2 = exportedSdk.ads.showRewarded('double_coins');
  await new Promise(r => setTimeout(r, 5));
  for (const fn of [...rewardedListeners]) fn('opened');
  assert.equal((await sf2).code, 'PLAYGAMA_AD_TIMEOUT');

  rejectFlight1?.(new Error('late_reject'));
  await new Promise(r => setTimeout(r, 5));
  const sBlocked = await exportedSdk.ads.showInterstitial('after_late_reject');
  assert.equal(sBlocked.status, 'busy');
  assert.equal(sBlocked.code, 'AWAITING_CLOSE');

  for (const fn of [...rewardedListeners]) fn('closed');
  mockBridge.advertisement.interstitialState = 'opened';
  const sBusyHost = await exportedSdk.ads.showRewarded('revive');
  assert.equal(sBusyHost.status, 'busy');
  assert.equal(sBusyHost.code, 'AD_IN_FLIGHT');
  mockBridge.advertisement.interstitialState = 'closed';
  const sOkPromise = exportedSdk.ads.showRewarded('revive');
  await new Promise(r => setTimeout(r, 5));
  for (const fn of [...rewardedListeners]) fn('opened');
  for (const fn of [...rewardedListeners]) fn('rewarded');
  for (const fn of [...rewardedListeners]) fn('closed');
  assert.equal((await sOkPromise).rewarded, true);
});

test('Playgama persisted pending journal syncs immediately on reload init() and preserves confirmed writes on host overwrite failure', async () => {
  function createMockLocalStorage() {
    const map = new Map<string, string>();
    return {
      get length() { return map.size; },
      key: (i: number) => [...map.keys()][i] ?? null,
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => { map.set(k, String(v)); },
      removeItem: (k: string) => { map.delete(k); },
    };
  }

  const localStore = createMockLocalStorage();
  const hostStore = new Map<string, string>([
    ['level', JSON.stringify('41')],
    ['oldKey', JSON.stringify('abc')],
  ]);
  let failInit = true;
  let failHostSet = false;
  const hostBridge: Record<string, any> = {
    isInitialized: false,
    platform: { id: 'playgama', language: 'en', isAudioEnabled: true, isPaused: false, sendMessage: () => {} },
    storage: {
      set: async (key: string | string[], val: unknown) => {
        if (failHostSet) throw new Error('host_write_failed');
        const keys = Array.isArray(key) ? key : [key];
        const vals = Array.isArray(key) ? (Array.isArray(val) ? val : [val]) : [val];
        for (let i = 0; i < keys.length; i += 1) hostStore.set(keys[i], String(vals[i]));
      },
      get: async (key: string | string[]) => {
        const readOne = (k: string) => {
          const raw = hostStore.get(k);
          if (raw === undefined) return null;
          try { return JSON.parse(raw); } catch { return raw; }
        };
        return Array.isArray(key) ? key.map(readOne) : readOne(key);
      },
      delete: async (key: string | string[]) => {
        for (const k of Array.isArray(key) ? key : [key]) hostStore.delete(k);
      },
      flush: async () => {},
    },
    initialize: async () => {
      if (failInit) throw new Error('offline');
      hostBridge.isInitialized = true;
    },
  };

  // Boot 1: init fails; write level=42 and delete oldKey locally
  const win1: Record<string, unknown> = {
    bridge: hostBridge,
    localStorage: localStore,
    setTimeout,
    clearTimeout,
    Promise,
    JSON,
    URL,
    console,
    navigator: { language: 'en-US' },
  };
  win1.window = win1;
  win1.globalThis = win1;
  vm.runInNewContext(buildPlaygamaOpenGameBridgeScript(), win1);
  const sdk1 = win1.OpenDesignGameSDK as {
    storage: {
      set: (k: string, v: string) => Promise<{ ok: boolean; provider: string }>;
      remove: (k: string) => Promise<{ ok: boolean; provider: string }>;
    };
  };
  await sdk1.storage.set('level', '42');
  await sdk1.storage.remove('oldKey');

  // Boot 2: simulated page reload where init recovers immediately (before any storage.* call)
  failInit = false;
  const win2: Record<string, unknown> = {
    bridge: hostBridge,
    localStorage: localStore,
    setTimeout,
    clearTimeout,
    Promise,
    JSON,
    URL,
    console,
    navigator: { language: 'en-US' },
  };
  win2.window = win2;
  win2.globalThis = win2;
  vm.runInNewContext(buildPlaygamaOpenGameBridgeScript(), win2);
  const sdk2 = win2.OpenDesignGameSDK as {
    init: () => Promise<{ ok: boolean }>;
    storage: { get: (k: string) => Promise<string | null> };
  };
  const initRes = await sdk2.init();
  assert.equal(initRes.ok, true);
  await new Promise(r => setTimeout(r, 0));
  assert.match(hostStore.get('level') ?? '', /"42"/);
  assert.equal(hostStore.has('oldKey'), false);
  assert.equal(await sdk2.storage.get('level'), '42');
  assert.equal(await sdk2.storage.get('oldKey'), null);

  // Overwrite failure after recovery must keep previously confirmed offline value
  hostBridge.isInitialized = false;
  failInit = true;
  const local3 = createMockLocalStorage();
  const win3: Record<string, unknown> = {
    bridge: hostBridge,
    localStorage: local3,
    setTimeout,
    clearTimeout,
    Promise,
    JSON,
    URL,
    console,
    navigator: { language: 'en-US' },
  };
  win3.window = win3;
  win3.globalThis = win3;
  vm.runInNewContext(buildPlaygamaOpenGameBridgeScript(), win3);
  const sdk3 = win3.OpenDesignGameSDK as {
    init: () => Promise<{ ok: boolean }>;
    storage: {
      set: (k: string, v: string) => Promise<{ ok: boolean }>;
      get: (k: string) => Promise<string | null>;
    };
  };
  await sdk3.storage.set('level', '42');
  failInit = false;
  failHostSet = true;
  await sdk3.init();
  const fallbackWrite = await sdk3.storage.set('level', '99');
  assert.deepEqual(JSON.parse(JSON.stringify(fallbackWrite)), { ok: true, provider: 'local' });
  assert.equal(await sdk3.storage.get('level'), '99');
});

test('Playgama masks textarea scripts, catches unquoted style + //IPv4, and retries ready() through installStandardGameBridge', async () => {
  // 1. <textarea> script tags do not count as loaded bridge/adapter scripts
  const textareaHtml = `<!DOCTYPE html><html><head><title>TA</title></head><body><textarea><script src="${PLAYGAMA_BRIDGE_CDN_URL}"></script><script src="./${PLAYGAMA_ADAPTER_SCRIPT_FILE}"></script></textarea><script>window.OpenDesignGameSDK.ads.showInterstitial("win");</script></body></html>`;
  assert.equal(hasPlaygamaBridgeScript(textareaHtml), false);
  assert.equal(hasOrderedPlaygamaBridgeScripts(textareaHtml), false);
  const taPkg = await buildChannelExportPackage(
    [{ path: 'index.html', data: Buffer.from(textareaHtml) }],
    { slug: 'textarea-test', format: 'playgama' },
  );
  const taEntries = readZipEntries(taPkg.data);
  const exportedHtml = taEntries.get('index.html') ?? '';
  assert.equal(hasOrderedPlaygamaBridgeScripts(exportedHtml), true);
  assert.match(exportedHtml, new RegExp(`<head>[\\s\\S]*${PLAYGAMA_BRIDGE_CDN_URL.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*</head>`));

  // 2. Unquoted style=... and JS //1.2.3.4/... fail external_resources
  const extHosts = findPlaygamaExternalHosts([
    { name: 'index.html', content: '<div style=background:url(//unquoted.evil.example/bg.png)></div><script>fetch("//1.2.3.4/api.js");</script>' },
  ]);
  assert.deepEqual(extHosts, ['1.2.3.4', 'unquoted.evil.example']);

  // 3. Failed initialize() during first ready() allows retry once initialize() recovers via installStandardGameBridge()
  for (const mode of ['direct', 'exported'] as const) {
    let failInit = true;
    const sentMessages: string[] = [];
    const hostBridge: Record<string, any> = {
      isInitialized: false,
      EVENT_NAME: { REWARDED_STATE_CHANGED: 'rewarded_state_changed' },
      initialize: async () => {
        if (failInit) throw new Error('boot_fail');
        hostBridge.platform = {
          id: 'mock',
          language: 'en',
          isAudioEnabled: true,
          isPaused: false,
          sendMessage: (msg: string) => { sentMessages.push(msg); },
        };
        hostBridge.advertisement = {
          isRewardedSupported: true,
          on: () => {},
          off: () => {},
          showRewarded: () => {},
        };
        hostBridge.isInitialized = true;
      },
    };
    const scope: Record<string, unknown> = {
      bridge: hostBridge,
      setTimeout,
      clearTimeout,
      Promise,
      JSON,
      URL,
      console,
      navigator: { language: 'en-US' },
    };
    scope.window = scope;
    scope.globalThis = scope;
    if (mode === 'exported') {
      vm.runInNewContext(buildPlaygamaOpenGameBridgeScript(), scope);
    }
    const sdk = installStandardGameBridge({ globalScope: scope });
    sdk.lifecycle.ready();
    await new Promise(r => setTimeout(r, 15));
    assert.deepEqual(sentMessages, []);

    failInit = false;
    sdk.lifecycle.ready();
    await new Promise(r => setTimeout(r, 15));
    assert.deepEqual(sentMessages, ['game_ready']);

    sdk.lifecycle.ready();
    await new Promise(r => setTimeout(r, 15));
    assert.deepEqual(sentMessages, ['game_ready']);
  }
});

test('Playgama non-blocking recovery avoids hung storage stall, ignores nested templates and script textarea strings, catches IPv6-mapped IPv4, and retries rejected game_ready', async t => {
  // 1. Hung bridge.storage.set() must NOT block init() or game_ready on either isInitialized or async initialize()
  for (const preInitialized of [true, false]) {
    const sent: string[] = [];
    const localMap = new Map<string, string>();
    const localStorageMock = {
      get length() { return localMap.size; },
      key: (i: number) => [...localMap.keys()][i] ?? null,
      getItem: (k: string) => localMap.get(k) ?? null,
      setItem: (k: string, v: string) => { localMap.set(k, String(v)); },
      removeItem: (k: string) => { localMap.delete(k); },
    };
    let shouldFailInit = !preInitialized;
    const hostBridge: Record<string, any> = {
      isInitialized: false,
      platform: { id: 'playgama', language: 'en', isAudioEnabled: true, isPaused: false, sendMessage: (m: string) => { sent.push(m); } },
      storage: {
        set: () => new Promise(() => {}),
        get: async () => null,
        delete: async () => {},
        flush: async () => {},
      },
      initialize: async () => {
        if (shouldFailInit) throw new Error('offline');
        hostBridge.isInitialized = true;
      },
    };
    if (!preInitialized) {
      const bootWin: Record<string, unknown> = {
        bridge: hostBridge,
        localStorage: localStorageMock,
        setTimeout,
        clearTimeout,
        Promise,
        JSON,
        URL,
        console,
        navigator: { language: 'en-US' },
      };
      bootWin.window = bootWin;
      bootWin.globalThis = bootWin;
      vm.runInNewContext(buildPlaygamaOpenGameBridgeScript(), bootWin);
      await (bootWin.OpenDesignGameSDK as { storage: { set: (k: string, v: string) => Promise<unknown> } }).storage.set('level', '42');
    } else {
      localStorageMock.setItem('__om_pg_pending__', JSON.stringify({ w: { level: '42' }, d: {} }));
      hostBridge.isInitialized = true;
    }

    shouldFailInit = false;
    const win: Record<string, unknown> = {
      bridge: hostBridge,
      localStorage: localStorageMock,
      setTimeout,
      clearTimeout,
      Promise,
      JSON,
      URL,
      console,
      navigator: { language: 'en-US' },
    };
    win.window = win;
    win.globalThis = win;
    vm.runInNewContext(buildPlaygamaOpenGameBridgeScript(), win);
    const sdk = win.OpenDesignGameSDK as {
      init: () => Promise<{ ok: boolean }>;
      lifecycle: { ready: () => Promise<void> };
    };
    const raceTimeout = <T>(p: Promise<T>) => Promise.race([
      p,
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('INIT_HUNG_ON_STORAGE_SYNC')), 80)),
    ]);
    const res = await raceTimeout(sdk.init());
    assert.equal(res.ok, true);
    await raceTimeout(sdk.lifecycle.ready());
    assert.deepEqual(sent, ['game_ready']);
  }

  // 2. Nested <template> and script string "<textarea>", plus IPv6-mapped IPv4 //[::ffff:192.0.2.1]/asset
  const nestedHtml = `<!DOCTYPE html><html><head><title>N</title></head><body><template><template>inner</template><script src="${PLAYGAMA_BRIDGE_CDN_URL}"></script><script src="./${PLAYGAMA_ADAPTER_SCRIPT_FILE}"></script></template><script>window.OpenDesignGameSDK.ads.showInterstitial("win");</script></body></html>`;
  assert.equal(hasPlaygamaBridgeScript(nestedHtml), false);
  assert.equal(hasOrderedPlaygamaBridgeScripts(nestedHtml), false);
  const nestedPkg = await buildChannelExportPackage(
    [{ path: 'index.html', data: Buffer.from(nestedHtml) }],
    { slug: 'nested-template', format: 'playgama' },
  );
  assert.equal(hasOrderedPlaygamaBridgeScripts(readZipEntries(nestedPkg.data).get('index.html') ?? ''), true);

  const textareaLitHosts = findPlaygamaExternalHosts([
    { name: 'index.html', content: '<script>const s = "<textarea>"; fetch("//[::ffff:192.0.2.1]/asset");</script><img src="https://evil.example/a.png">' },
    { name: 'styles.css', content: 'body { background: url(//[::ffff:192.0.2.1]/bg.png); }' },
  ]);
  assert.deepEqual(textareaLitHosts, ['[::ffff:c000:201]', 'evil.example']);

  // 3. __pending__ user storage key must not collide with sync journal
  const pLocal = new Map<string, string>();
  const pHost = new Map<string, string>();
  let pFailInit = true;
  const pWin: Record<string, unknown> = {
    bridge: {
      isInitialized: false,
      platform: { id: 'playgama', language: 'en', isAudioEnabled: true, isPaused: false, sendMessage: () => {} },
      storage: {
        set: async (k: string, v: string) => { pHost.set(k, v); },
        get: async (k: string) => {
          const raw = pHost.get(k);
          if (raw === undefined) return null;
          try { return JSON.parse(raw); } catch { return raw; }
        },
        delete: async (k: string) => { pHost.delete(k); },
      },
      initialize: async () => { if (pFailInit) throw new Error('offline'); },
    },
    localStorage: {
      get length() { return pLocal.size; },
      key: (i: number) => [...pLocal.keys()][i] ?? null,
      getItem: (k: string) => pLocal.get(k) ?? null,
      setItem: (k: string, v: string) => { pLocal.set(k, String(v)); },
      removeItem: (k: string) => { pLocal.delete(k); },
    },
    setTimeout,
    clearTimeout,
    Promise,
    JSON,
    URL,
    console,
    navigator: { language: 'en-US' },
  };
  pWin.window = pWin;
  pWin.globalThis = pWin;
  vm.runInNewContext(buildPlaygamaOpenGameBridgeScript(), pWin);
  const pSdk = pWin.OpenDesignGameSDK as {
    storage: { set: (k: string, v: string) => Promise<unknown>; get: (k: string) => Promise<string | null> };
  };
  await pSdk.storage.set('__pending__', 'user_val');
  assert.equal(await pSdk.storage.get('__pending__'), 'user_val');
  pFailInit = false;
  assert.equal(await pSdk.storage.get('__pending__'), 'user_val');

  // 4. Async sendMessage('game_ready') rejection retries cleanly with zero unhandled rejections across direct & exported paths
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
  process.on('unhandledRejection', onUnhandled);
  t.after(() => process.off('unhandledRejection', onUnhandled));

  for (const mode of ['direct', 'exported'] as const) {
    let attempts = 0;
    let delivered = 0;
    const hostBridge: Record<string, any> = {
      isInitialized: true,
      EVENT_NAME: { REWARDED_STATE_CHANGED: 'rewarded_state_changed' },
      initialize: async () => {},
      platform: {
        id: 'mock',
        language: 'en',
        isAudioEnabled: true,
        isPaused: false,
        sendMessage: async (msg: string) => {
          if (msg !== 'game_ready') return;
          attempts += 1;
          if (attempts === 1) throw new Error('platform_send_failed');
          delivered += 1;
        },
      },
      advertisement: { isRewardedSupported: true, on: () => {}, off: () => {}, showRewarded: () => {} },
    };
    const scope: Record<string, unknown> = {
      bridge: hostBridge,
      setTimeout,
      clearTimeout,
      Promise,
      JSON,
      URL,
      console,
      navigator: { language: 'en-US' },
    };
    scope.window = scope;
    scope.globalThis = scope;
    if (mode === 'exported') {
      vm.runInNewContext(buildPlaygamaOpenGameBridgeScript(), scope);
    }
    const sdk = installStandardGameBridge({ globalScope: scope });
    sdk.lifecycle.ready();
    await new Promise(r => setTimeout(r, 15));
    assert.equal(attempts, 1);
    assert.equal(delivered, 0);

    sdk.lifecycle.ready();
    await new Promise(r => setTimeout(r, 15));
    assert.equal(attempts, 2);
    assert.equal(delivered, 1);

    sdk.lifecycle.ready();
    await new Promise(r => setTimeout(r, 15));
    assert.equal(attempts, 2);
    assert.equal(delivered, 1);
  }
  assert.deepEqual(unhandled, []);
});

test('Playgama storage.get does not block on an unrelated hung offline write sync', async () => {
  const lsStore = new Map<string, string>();
  const mockLocalStorage = {
    getItem: (k: string) => lsStore.get(k) ?? null,
    setItem: (k: string, v: string) => { lsStore.set(k, v); },
    removeItem: (k: string) => { lsStore.delete(k); },
    get length() { return lsStore.size; },
    key: (idx: number) => Array.from(lsStore.keys())[idx] ?? null,
  };

  let initSucceeded = false;
  let hostAlive = false;
  const hostStore = new Map<string, string>([['other', JSON.stringify({ __om_v: 1, s: 'from-host' })]]);
  const scope: Record<string, any> = {
    localStorage: mockLocalStorage,
    setTimeout,
    clearTimeout,
    Promise,
    JSON,
    URL,
    console,
    navigator: { language: 'en-US' },
    bridge: {
      get isInitialized() { return initSucceeded; },
      async initialize() {
        if (!hostAlive) throw new Error('offline');
        initSucceeded = true;
      },
      platform: { id: 'mock', language: 'en', sendMessage: async () => {} },
      storage: {
        get: async (k: string | string[]) => Array.isArray(k) ? k.map((item) => hostStore.get(item) ?? null) : (hostStore.get(k) ?? null),
        set: async (k: string, v: string) => {
          if (k === 'hungKey') return new Promise(() => {});
          hostStore.set(k, v);
        },
        delete: async (k: string | string[]) => {
          for (const key of Array.isArray(k) ? k : [k]) hostStore.delete(key);
        },
      },
      advertisement: {
        isRewardedSupported: true,
        isInterstitialSupported: true,
        on: () => {},
        off: () => {},
        showRewarded: async () => {},
        showInterstitial: async () => {},
      },
    },
  };
  scope.window = scope;
  scope.globalThis = scope;
  vm.runInNewContext(buildPlaygamaOpenGameBridgeScript(), scope);

  const sdk = scope.OpenDesignGameSDK;
  await sdk.storage.set('hungKey', 'offline-v1');
  assert.equal(await sdk.storage.get('hungKey'), 'offline-v1');

  hostAlive = true;
  const racedOther = await Promise.race([
    sdk.storage.get('other'),
    new Promise((resolve) => setTimeout(() => resolve('TIMED_OUT'), 50)),
  ]);
  assert.equal(racedOther, 'from-host');

  const racedHung = await Promise.race([
    sdk.storage.get('hungKey'),
    new Promise((resolve) => setTimeout(() => resolve('TIMED_OUT'), 50)),
  ]);
  assert.equal(racedHung, 'offline-v1');

  const racedBatch = await Promise.race([
    sdk.storage.get(['hungKey', 'other']),
    new Promise((resolve) => setTimeout(() => resolve('TIMED_OUT'), 50)),
  ]);
  assert.deepEqual(Array.isArray(racedBatch) ? [...racedBatch] : racedBatch, ['offline-v1', 'from-host']);
});

test('Playgama HTML injection ignores CDN <script src> inside inline JS string literals', () => {
  const htmlWithStringLiteral = `<!DOCTYPE html>
<html>
<head>
  <script>
    const docsSnippet = '<script src="${PLAYGAMA_BRIDGE_CDN_URL}"></' + 'script>';
    const rawSnippet = '<script src="${PLAYGAMA_BRIDGE_CDN_URL}">';
  </script>
</head>
<body><script src="main.js"></script></body>
</html>`;

  assert.equal(hasPlaygamaBridgeScript(htmlWithStringLiteral), false);
  const injected = injectPlaygamaBridgeHtml(htmlWithStringLiteral);
  assert.equal(hasPlaygamaBridgeScript(injected), true);
  assert.equal(hasOrderedPlaygamaBridgeScripts(injected), true);
});

test('Playgama HTML injection never anchors on a <head>/<html> that only exists inside an inline script string', () => {
  const fakeHeadsOnly = '<!doctype html><script>var tpl = "<head><title>x</title></head>";</script><body></body>';
  const injected = injectPlaygamaBridgeHtml(fakeHeadsOnly);
  assert.ok(
    injected.indexOf(PLAYGAMA_BRIDGE_CDN_URL) < injected.indexOf('var tpl'),
    'bridge scripts must load before the inline script that only mentions <head> in a string',
  );
  assert.match(injected, /<\/script><body><\/body>$/);
  assert.equal(hasPlaygamaBridgeScript(injected), true);
  assert.equal(hasOrderedPlaygamaBridgeScripts(injected), true);
  assert.equal(injectPlaygamaBridgeHtml(injected), injected);

  // A real <head> later in the document is still the preferred anchor.
  const realHeadAfterString = '<!doctype html><script>var tpl = "<head>";</script><html><head></head><body></body></html>';
  const anchored = injectPlaygamaBridgeHtml(realHeadAfterString);
  const expected = '<!doctype html><script>var tpl = "<head>";</script><html><head>\n'
    + `<script src="${PLAYGAMA_BRIDGE_CDN_URL}"></script>\n`
    + `<script src="./${PLAYGAMA_ADAPTER_SCRIPT_FILE}"></script>`
    + '</head><body></body></html>';
  assert.equal(anchored, expected);
});

test('Both PlaygamaAdapter and exported bridge send game_ready before invoking showRewarded, and retry if platform.sendMessage is initially missing', async () => {
  for (const mode of ['sdk-adapter', 'exported'] as const) {
    const order: string[] = [];
    let hasSendMessage = false;
    const listeners = new Map<string, Set<(s: string) => void>>();
    const scope: Record<string, any> = {
      setTimeout,
      clearTimeout,
      Promise,
      JSON,
      URL,
      console,
      navigator: { language: 'en-US' },
      bridge: {
        isInitialized: true,
        initialize: async () => {},
        platform: { id: 'mock', language: 'en' },
        advertisement: {
          isRewardedSupported: true,
          isInterstitialSupported: true,
          on(ev: string, fn: (s: string) => void) {
            if (!listeners.has(ev)) listeners.set(ev, new Set());
            listeners.get(ev)!.add(fn);
          },
          off(ev: string, fn: (s: string) => void) {
            listeners.get(ev)?.delete(fn);
          },
          async showRewarded() {
            order.push('showRewarded');
            const emit = (s: string) => listeners.get('rewarded_state_changed')?.forEach(fn => fn(s));
            emit('opened');
            emit('rewarded');
            emit('closed');
          },
          async showInterstitial() {},
        },
      },
    };
    scope.window = scope;
    scope.globalThis = scope;
    let preinstalledLifecycle: { isReadySent?: () => boolean } | undefined;
    if (mode === 'exported') {
      vm.runInNewContext(buildPlaygamaOpenGameBridgeScript(), scope);
      preinstalledLifecycle = scope.OpenDesignGameSDK?.lifecycle;
    }
    const sdk = installStandardGameBridge({ globalScope: scope });

    await sdk.lifecycle.ready();
    await new Promise(r => setTimeout(r, 10));
    if (mode === 'exported') {
      assert.equal(preinstalledLifecycle?.isReadySent?.(), false);
    }

    hasSendMessage = true;
    scope.bridge.platform.sendMessage = async (msg: string) => {
      await new Promise(r => setTimeout(r, 15));
      order.push(`sendMessage:${msg}:${hasSendMessage}`);
    };

    const adRes = await sdk.ads.showRewarded('revive');
    assert.equal(adRes.rewarded, true, `${mode}: ${JSON.stringify(adRes)}`);
    assert.deepEqual(order, ['sendMessage:game_ready:true', 'showRewarded'], mode);
    if (mode === 'exported') {
      assert.equal(preinstalledLifecycle?.isReadySent?.(), true);
    }

    // Calling ready() after game_ready succeeded must not double-send game_ready
    await sdk.lifecycle.ready();
    await new Promise(r => setTimeout(r, 10));
    assert.deepEqual(order, ['sendMessage:game_ready:true', 'showRewarded'], mode);
  }
});

function playgamaAdapterContext(
  placement: string,
  kind: 'rewarded' | 'interstitial' | 'banner' = 'rewarded',
  signal?: AbortSignal,
) {
  return {
    placement,
    kind,
    notifyStart: () => {},
    signal: signal ?? new AbortController().signal,
  } as any;
}

test('PlaygamaAdapter bounds bridge.initialize() so a hung host cannot stall lifecycle or ad calls', async () => {
  const { createPlaygamaAdAdapter } = await import('../packages/opengame-sdk/src/index.ts');
  const listeners = new Map<string, Set<(state: string) => void>>();
  let allowInit = false;
  const hostBridge = {
    // initialize() never settles while allowInit is false, emulating a broken portal host.
    initialize: () => (allowInit ? Promise.resolve() : new Promise<void>(() => {})),
    platform: { id: 'hung', language: 'en', sendMessage: async () => {} },
    advertisement: {
      isRewardedSupported: true,
      isBannerSupported: true,
      on(event: string, fn: (state: string) => void) {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event)!.add(fn);
      },
      off(event: string, fn: (state: string) => void) {
        listeners.get(event)?.delete(fn);
      },
      async showRewarded() {},
      async showBanner() {},
    },
  };
  const adapter = createPlaygamaAdAdapter({ bridge: hostBridge, initTimeoutMs: 25 });

  try {
    const lifecycleReady = await adapter.onLifecycle!('ready');
    assert.equal(lifecycleReady, false, 'ready() must resolve false instead of hanging');

    const rewarded = await adapter.showRewarded('revive', playgamaAdapterContext('revive'));
    assert.equal(rewarded.ok, false);
    assert.equal(rewarded.status, 'unavailable');
    assert.equal(rewarded.code, 'PLAYGAMA_INIT_FAILED');

    const banner = await adapter.showBanner!('menu_banner', { position: 'bottom' });
    assert.equal(banner.ok, false);
    assert.equal(banner.status, 'unavailable');
    assert.equal(banner.code, 'PLAYGAMA_INIT_FAILED');

    // Resetting initPromise after timeout must allow recovery once the host bridge starts responding.
    allowInit = true;
    const recoveredReady = await adapter.onLifecycle!('ready');
    assert.equal(recoveredReady, true, 'subsequent ready() must recover after failed init timeout');
  } finally {
    adapter.dispose?.();
  }
});

test('PlaygamaAdapter releases the stale-close lock when the host exposes no ad.on listener surface', async () => {
  const { createPlaygamaAdAdapter } = await import('../packages/opengame-sdk/src/index.ts');
  let showCalls = 0;
  const hostBridge = {
    isInitialized: true,
    initialize: async () => {},
    platform: { id: 'no-on', language: 'en', sendMessage: async () => {} },
    advertisement: {
      isRewardedSupported: true,
      // No on/off surface at all: the timed-out close can never be observed.
      async showRewarded() {
        showCalls += 1;
        if (showCalls === 2) {
          throw new Error('SECOND_CALL_REACHED');
        }
      },
    },
  };
  const adapter = createPlaygamaAdAdapter({ bridge: hostBridge });
  const ctrl1 = new AbortController();
  const abortTimer = setTimeout(() => ctrl1.abort(), 20);

  try {
    const first = await adapter.showRewarded('revive', playgamaAdapterContext('revive', 'rewarded', ctrl1.signal));
    assert.equal(first.status, 'error');
    assert.equal(first.code, 'AD_TIMEOUT');
    assert.equal(showCalls, 1);

    const second = await adapter.showRewarded('revive', playgamaAdapterContext('revive'));
    assert.equal(second.status, 'error', JSON.stringify(second));
    assert.equal(second.code, 'SECOND_CALL_REACHED');
    assert.notEqual(second.code, 'AWAITING_CLOSE');
    assert.equal(showCalls, 2, 'A subsequent ad must be able to reach the host again');
  } finally {
    clearTimeout(abortTimer);
    adapter.dispose?.();
  }
});

test('Exported Playgama bridge contains host platform.on subscription failures across pre-initialized and async init', async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
  process.on('unhandledRejection', onUnhandled);

  try {
    for (const preInitialized of [false, true]) {
      const handlers = new Map<string, (val: unknown) => void>();
      const scope: Record<string, any> = {
        setTimeout,
        clearTimeout,
        Promise,
        JSON,
        URL,
        console,
        navigator: { language: 'en-US' },
        bridge: {
          isInitialized: preInitialized,
          initialize: async () => {
            scope.bridge.isInitialized = true;
          },
          platform: {
            id: 'quirky-portal',
            language: 'en',
            isAudioEnabled: true,
            isPaused: false,
            sendMessage: async () => {},
            on(event: string, fn: (val: unknown) => void) {
              if (event === 'audio_state_changed') {
                throw new Error(`AUDIO_SUB_FAILED_${String(preInitialized)}`);
              }
              handlers.set(event, fn);
            },
          },
          advertisement: {
            isRewardedSupported: true,
            isInterstitialSupported: true,
            on: () => {},
            off: () => {},
            showRewarded: async () => {},
            showInterstitial: async () => {},
          },
        },
      };
      scope.window = scope;
      scope.globalThis = scope;
      vm.runInNewContext(buildPlaygamaOpenGameBridgeScript(), scope);

      const sdk = scope.OpenDesignGameSDK;
      const initRes = await sdk.init();
      assert.equal(initRes.ok, true, `preInitialized=${String(preInitialized)}`);
      assert.equal(initRes.platformId, 'quirky-portal');

      await sdk.lifecycle.ready();

      const pauseChanges: boolean[] = [];
      sdk.platform.onPauseChange((paused: boolean) => pauseChanges.push(paused));
      handlers.get('pause_state_changed')?.(true);
      assert.deepEqual(pauseChanges, [true]);
    }

    // Even a throwing bridge.platform getter must not reject init() or escape bindBridgeEvents().
    const getterScope: Record<string, any> = {
      setTimeout,
      clearTimeout,
      Promise,
      JSON,
      URL,
      console,
      navigator: { language: 'en-US' },
      bridge: {
        isInitialized: false,
        initialize: async () => {},
        get platform() {
          throw new Error('PLATFORM_GETTER_THREW');
        },
        advertisement: {
          isRewardedSupported: true,
          on: () => {},
          off: () => {},
          showRewarded: async () => {},
        },
      },
    };
    getterScope.window = getterScope;
    getterScope.globalThis = getterScope;
    vm.runInNewContext(buildPlaygamaOpenGameBridgeScript(), getterScope);
    const getterInit = await getterScope.OpenDesignGameSDK.init();
    assert.equal(getterInit.ok, true);
    assert.equal(getterInit.platformId, 'standalone');

    await new Promise(r => setTimeout(r, 15));
    assert.deepEqual(unhandled, []);
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});

test('Exported Playgama bridge settles immediately with error and clears inFlight if ad.on throws synchronously', async () => {
  let throwOnSubscribe = true;
  let showCalls = 0;
  const listeners = new Map<string, Set<(state: string) => void>>();
  const scope: Record<string, any> = {
    setTimeout,
    clearTimeout,
    Promise,
    JSON,
    URL,
    console,
    navigator: { language: 'en-US' },
    bridge: {
      isInitialized: true,
      initialize: async () => {},
      platform: { id: 'mock', language: 'en', sendMessage: async () => {} },
      advertisement: {
        isRewardedSupported: true,
        isInterstitialSupported: true,
        on(event: string, fn: (state: string) => void) {
          if (throwOnSubscribe) {
            throw new Error('AD_ON_THREW');
          }
          if (!listeners.has(event)) listeners.set(event, new Set());
          listeners.get(event)!.add(fn);
        },
        off(event: string, fn: (state: string) => void) {
          listeners.get(event)?.delete(fn);
        },
        async showRewarded() {
          showCalls += 1;
          const emit = (s: string) => listeners.get('rewarded_state_changed')?.forEach(fn => fn(s));
          emit('opened');
          emit('rewarded');
          emit('closed');
        },
        async showInterstitial() {},
      },
    },
  };
  scope.window = scope;
  scope.globalThis = scope;
  vm.runInNewContext(buildPlaygamaOpenGameBridgeScript({ showTimeoutMs: 5000 }), scope);

  const sdk = scope.OpenDesignGameSDK;
  const events: Array<{ type: string; code?: string }> = [];
  sdk.ads.onEvent((ev: { type: string; code?: string }) => events.push(ev));

  const startedAt = Date.now();
  const first = await sdk.ads.showRewarded('revive');
  const elapsedMs = Date.now() - startedAt;
  assert.ok(elapsedMs < 500, `ad.on throw must settle promptly instead of waiting 5000ms timeout (took ${elapsedMs}ms)`);
  assert.equal(first.ok, false);
  assert.equal(first.status, 'error');
  assert.equal(first.code, 'AD_ON_THREW');
  assert.equal(showCalls, 0);
  assert.ok(events.some(ev => ev.type === 'error' && ev.code === 'AD_ON_THREW'));

  // Subsequent show must not be stuck behind stale inFlight state.
  throwOnSubscribe = false;
  const second = await sdk.ads.showRewarded('revive');
  assert.equal(second.ok, true);
  assert.equal(second.rewarded, true);
  assert.equal(second.status, 'rewarded');
  assert.equal(showCalls, 1);
});

test('Playgama showBanner and hideBanner surface errors and never leave unhandled promise rejections', async () => {
  const { createPlaygamaAdAdapter } = await import('../packages/opengame-sdk/src/index.ts');
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
  process.on('unhandledRejection', onUnhandled);

  try {
    // 1. Standalone exported bridge
    let syncThrowShow = false;
    let syncThrowHide = false;
    const scope: Record<string, any> = {
      setTimeout,
      clearTimeout,
      Promise,
      JSON,
      URL,
      console,
      navigator: { language: 'en-US' },
      bridge: {
        isInitialized: true,
        initialize: async () => {},
        platform: { id: 'mock', language: 'en', sendMessage: async () => {} },
        advertisement: {
          isBannerSupported: true,
          showBanner() {
            if (syncThrowShow) throw new Error('BANNER_SYNC_FAIL');
            return Promise.reject(new Error('BANNER_ASYNC_FAIL'));
          },
          hideBanner() {
            if (syncThrowHide) throw new Error('HIDE_SYNC_FAIL');
            return Promise.reject(new Error('HIDE_ASYNC_FAIL'));
          },
        },
      },
    };
    scope.window = scope;
    scope.globalThis = scope;
    vm.runInNewContext(buildPlaygamaOpenGameBridgeScript(), scope);

    const sdk = scope.OpenDesignGameSDK;
    const events: Array<{ type: string; code?: string }> = [];
    sdk.ads.onEvent((ev: { type: string; code?: string }) => events.push(ev));

    const asyncRes = await sdk.ads.showBanner('menu_banner', { position: 'bottom' });
    assert.equal(asyncRes.ok, false);
    assert.equal(asyncRes.status, 'error');
    assert.equal(asyncRes.code, 'BANNER_ASYNC_FAIL');
    assert.equal(events.some(ev => ev.type === 'impression' || ev.type === 'completed'), false);
    assert.ok(events.some(ev => ev.type === 'error' && ev.code === 'BANNER_ASYNC_FAIL'));

    syncThrowShow = true;
    const syncRes = await sdk.ads.showBanner('menu_banner', { position: 'top' });
    assert.equal(syncRes.ok, false);
    assert.equal(syncRes.status, 'error');
    assert.equal(syncRes.code, 'BANNER_SYNC_FAIL');

    sdk.ads.hideBanner();
    syncThrowHide = true;
    sdk.ads.hideBanner();

    // 2. SDK PlaygamaAdAdapter
    let adapterSyncThrow = false;
    const adapter = createPlaygamaAdAdapter({
      bridge: {
        isInitialized: true,
        initialize: async () => {},
        platform: { id: 'mock', language: 'en', sendMessage: async () => {} },
        advertisement: {
          isBannerSupported: true,
          showBanner() {
            if (adapterSyncThrow) throw new Error('ADAPTER_BANNER_SYNC');
            return Promise.reject(new Error('ADAPTER_BANNER_ASYNC'));
          },
          hideBanner() {
            return Promise.reject(new Error('ADAPTER_HIDE_ASYNC'));
          },
        },
      },
    });
    try {
      const aAsync = await adapter.showBanner!('menu_banner', { position: 'bottom' });
      assert.equal(aAsync.ok, false);
      assert.equal(aAsync.status, 'error');
      assert.equal(aAsync.code, 'ADAPTER_BANNER_ASYNC');

      adapterSyncThrow = true;
      const aSync = await adapter.showBanner!('menu_banner', { position: 'bottom' });
      assert.equal(aSync.ok, false);
      assert.equal(aSync.status, 'error');
      assert.equal(aSync.code, 'ADAPTER_BANNER_SYNC');

      adapter.hideBanner!();
    } finally {
      adapter.dispose?.();
    }

    await new Promise(r => setTimeout(r, 20));
    assert.deepEqual(unhandled, []);
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});

test('Playgama HTML checker and injector enforce bridge placement before executable game scripts', async () => {
  const lateBodyHtml = `<!DOCTYPE html>
<html>
<head><title>Late Tags</title></head>
<body>
  <script src="./app.js"></script>
  <script src="${PLAYGAMA_BRIDGE_CDN_URL}"></script>
  <script src="./${PLAYGAMA_ADAPTER_SCRIPT_FILE}"></script>
</body>
</html>`;

  assert.equal(hasOrderedPlaygamaBridgeScripts(lateBodyHtml), false);

  const injected = injectPlaygamaBridgeHtml(lateBodyHtml);
  assert.equal(hasOrderedPlaygamaBridgeScripts(injected), true);

  const cdnIdx = injected.indexOf(PLAYGAMA_BRIDGE_CDN_URL);
  const adapterIdx = injected.indexOf(PLAYGAMA_ADAPTER_SCRIPT_FILE);
  const headCloseIdx = injected.indexOf('</head>');
  const appIdx = injected.indexOf('./app.js');
  assert.ok(cdnIdx !== -1 && adapterIdx !== -1 && headCloseIdx !== -1 && appIdx !== -1);
  assert.ok(cdnIdx < adapterIdx && adapterIdx < headCloseIdx && headCloseIdx < appIdx);

  const pkg = await buildChannelExportPackage(
    [
      { path: 'index.html', data: Buffer.from(lateBodyHtml, 'utf8') },
      { path: 'app.js', data: Buffer.from('window.OpenDesignGameSDK.ads.showInterstitial("win");', 'utf8') },
    ],
    { slug: 'late-tags', format: 'playgama' },
  );
  assert.equal(pkg.checks.find(c => c.id === 'bridge_sdk')?.tone, 'ok');
  const packagedEntries = readZipEntries(pkg.data);
  assert.equal(hasOrderedPlaygamaBridgeScripts(packagedEntries.get('index.html') ?? ''), true);

  // Non-executable data script blocks (application/json) before CDN must still be accepted.
  const jsonBeforeCdn = `<!DOCTYPE html>
<html>
<head>
  <script type="application/json">{"version":1}</script>
  <script src="${PLAYGAMA_BRIDGE_CDN_URL}"></script>
  <script src="./${PLAYGAMA_ADAPTER_SCRIPT_FILE}"></script>
</head>
<body><script src="./app.js"></script></body>
</html>`;
  assert.equal(hasOrderedPlaygamaBridgeScripts(jsonBeforeCdn), true);
});

test('findPlaygamaExternalHosts restricts XML-namespace exemptions to JS string literals rather than resource URLs', () => {
  const mixedHosts = findPlaygamaExternalHosts([
    {
      name: 'index.html',
      content: `<!DOCTYPE html><html><head>
  <script src="http://schemas.example.com/loader.js"></script>
  <link rel="stylesheet" href="http://www.w3.org/evil.css">
</head><body><svg xmlns="http://www.w3.org/2000/svg"></svg></body></html>`,
    },
    {
      name: 'styles.css',
      content: 'body { background: url(http://www.w3.org/bg.png); }',
    },
    {
      name: 'app.js',
      content: [
        "export const svgNs = 'http://www.w3.org/2000/svg';",
        "export const officeNs = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';",
      ].join('\n'),
    },
  ]);
  assert.deepEqual(mixedHosts, ['schemas.example.com', 'www.w3.org']);

  assert.deepEqual(
    findPlaygamaExternalHosts([
      { name: 'ns-only.js', content: "export const svgNs = 'http://www.w3.org/2000/svg';" },
    ]),
    [],
  );

  assert.deepEqual(
    findPlaygamaExternalHosts([
      { name: 'api.js', content: "export const api = 'http://schemas.example.com/api';" },
    ]),
    ['schemas.example.com'],
  );
});

test('GameProjects.exportChannel enforces PLAYGAMA_MAX_ARCHIVE_MB for Playgama while keeping the 64 MiB cap for other formats', async t => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'playgama-archive-cap-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));

  const projects = new GameProjects(workspace, path.join(workspace, 'templates'), path.join(workspace, 'kits'));
  const created = await projects.create({
    prompt: 'Playgama large archive boundary test',
    multiplayer: false,
    orientation: 'portrait',
    genre: null,
    style: null,
    setting: null,
  });
  await projects.write(
    created.game.id,
    [
      {
        path: 'index.html',
        content: '<!DOCTYPE html><html><head><title>Large Bundle</title></head><body><script>window.OpenDesignGameSDK.ads.showInterstitial("round_end");</script></body></html>',
      },
    ],
    { replaceAll: true },
  );

  const { dir } = await projects.locate(created.game.id, true);
  await mkdir(path.join(dir, 'assets'), { recursive: true });
  await writeFile(path.join(dir, 'assets/blob.dat'), Buffer.alloc(65 * 1024 * 1024, 0x41));

  const playgamaExport = await projects.exportChannel(created.game.id, { format: 'playgama' });
  assert.equal(playgamaExport.passed, true);
  assert.equal(playgamaExport.limitBytes, PLAYGAMA_MAX_ARCHIVE_MB * 1024 * 1024);
  assert.equal(playgamaExport.checks.find(c => c.id === 'package_size')?.tone, 'ok');

  await assert.rejects(
    projects.exportChannel(created.game.id, { format: 'taptap' }),
    /exceeds 64 MiB/i,
  );

  // HTTP /api/games/:id/export keeps the 64 MiB cap by default while honoring ?target=playgama for Studio packaging.
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    void gameHttp(req, res, url, workspace, async () => ({})).then(handled => {
      if (!handled) {
        res.statusCode = 404;
        res.end('Not found');
      }
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  const bareRes = await fetch(`http://127.0.0.1:${port}/api/games/${encodeURIComponent(created.game.id)}/export`);
  assert.equal(bareRes.status, 413);
  assert.match(await bareRes.text(), /exceeds 64 MiB/i);

  const taptapRes = await fetch(`http://127.0.0.1:${port}/api/games/${encodeURIComponent(created.game.id)}/export?format=taptap`);
  assert.equal(taptapRes.status, 413);
  assert.match(await taptapRes.text(), /exceeds 64 MiB/i);

  const studioPlaygamaRes = await fetch(`http://127.0.0.1:${port}/api/games/${encodeURIComponent(created.game.id)}/export?target=playgama`);
  assert.equal(studioPlaygamaRes.status, 200);
  assert.equal(studioPlaygamaRes.headers.get('content-type'), 'application/zip');
  const studioZipHead = Buffer.from(await studioPlaygamaRes.arrayBuffer());
  assert.equal(studioZipHead.readUInt32LE(0), 0x04034b50);
  assert.ok(studioZipHead.length >= 65 * 1024 * 1024);
});

test('Playgama bridge handles storage rejections, stale write epochs, detached new Audio() muting, and standard module parity', async () => {
  const localMap = new Map<string, string>();
  const adListeners = new Map<string, Array<(state: string) => void>>();
  let rejectHostGet = false;
  let rejectHostSet = false;
  let rejectHostDelete = false;
  let rejectHostFlush = false;
  let deferredSetReject: ((err: Error) => void) | null = null;
  let setCallCount = 0;

  class FakeAudio {
    src: string;
    muted = false;
    volume = 0.8;
    constructor(src = '') {
      this.src = src;
    }
  }

  const fakeWin: Record<string, unknown> = {
    Audio: FakeAudio,
    navigator: { language: 'zh-CN' },
    innerWidth: 412,
    innerHeight: 915,
    devicePixelRatio: 2,
    localStorage: {
      getItem: (k: string) => (localMap.has(k) ? localMap.get(k)! : null),
      setItem: (k: string, v: string) => { localMap.set(k, String(v)); },
      removeItem: (k: string) => { localMap.delete(k); },
      key: (i: number) => [...localMap.keys()][i] ?? null,
      get length() { return localMap.size; },
    },
    bridge: {
      isInitialized: true,
      initialize: async () => {},
      platform: {
        id: 'playgama',
        language: 'zh',
        isAudioEnabled: true,
        isPaused: false,
        on() {},
        sendMessage: async () => {},
      },
      storage: {
        get: async () => {
          if (rejectHostGet) throw new Error('STORAGE_NOT_AVAILABLE');
          return null;
        },
        set: () => {
          setCallCount += 1;
          if (setCallCount === 2) {
            return new Promise((_resolve, reject) => { deferredSetReject = reject; });
          }
          if (rejectHostSet) return Promise.reject(new Error('STORAGE_NOT_SUPPORTED'));
          return Promise.resolve();
        },
        delete: async () => {
          if (rejectHostDelete) throw new Error('STORAGE_QUOTA_EXCEEDED');
        },
        flush: async () => {
          if (rejectHostFlush) throw new Error('STORAGE_NOT_AVAILABLE');
        },
      },
      advertisement: {
        isInterstitialSupported: true,
        isRewardedSupported: true,
        on(ev: string, fn: (s: string) => void) {
          adListeners.set(ev, [...(adListeners.get(ev) ?? []), fn]);
        },
        off(ev: string, fn: (s: string) => void) {
          adListeners.set(ev, (adListeners.get(ev) ?? []).filter(item => item !== fn));
        },
        showInterstitial() {
          const emit = (s: string) => { for (const fn of [...(adListeners.get('interstitial_state_changed') ?? [])]) fn(s); };
          emit('opened');
          assert.equal(detached.muted, true, 'Detached new Audio() must be muted while ad is open');
          assert.equal(detached.volume, 0);
          emit('closed');
        },
        showRewarded() {},
      },
    },
    Set, Promise, Error, Number, String, Boolean, Array, Object, Math, JSON, Date, WeakMap, WeakRef, setTimeout, clearTimeout,
  };
  fakeWin.window = fakeWin;
  fakeWin.globalThis = fakeWin;
  const ctx = vm.createContext(fakeWin);
  vm.runInContext(buildPlaygamaOpenGameBridgeScript(), ctx);

  // Guard exports both globals pointing to the exact same controller.
  assert.equal((ctx as any).__OM_PLAYGAMA_AUDIO_GUARD__, (ctx as any).__OM_AUDIO_GUARD_CTRL__);

  // Detached new Audio() created by game code is muted during ad overlay and restored afterwards.
  const detached = vm.runInContext('new Audio("bgm.mp3")', ctx) as FakeAudio;
  assert.equal(detached.muted, false);
  assert.equal(detached.volume, 0.8);

  const sdk = (ctx as any).OpenDesignGameSDK;
  const interRes = await sdk.ads.showInterstitial('level_end');
  assert.equal(interRes.ok, true);
  assert.equal(detached.muted, false);
  assert.equal(detached.volume, 0.8);

  // Standard SDK modules are exposed without clobbering Playgama lifecycle/storage/ads/platform.
  assert.equal(sdk.provider, 'playgama');
  assert.equal(sdk.ads.provider, 'playgama');
  assert.equal(sdk.storage.provider, 'playgama');
  assert.equal(sdk.platform.id(), 'playgama');
  assert.equal(typeof sdk.lifecycle.levelStart, 'function');
  assert.equal(sdk.has('device'), true);
  assert.equal(sdk.has('share'), true);
  assert.equal(sdk.has('ui'), true);
  assert.equal(sdk.has('engagement'), true);
  assert.deepEqual(JSON.parse(JSON.stringify(sdk.device.getViewport())), {
    width: 412,
    height: 915,
    pixelRatio: 2,
    safeArea: { top: 0, right: 0, bottom: 0, left: 0 },
    menuButton: null,
  });

  // 1. Storage set/get/array-get/remove/clear/flush rejection fallbacks.
  rejectHostSet = true;
  const setRes1 = await sdk.storage.set('best', '100');
  assert.deepEqual(JSON.parse(JSON.stringify(setRes1)), { ok: true, provider: 'local' });
  assert.equal(localMap.get('og_pg:best'), '100');

  // Seed another local-only fallback value without pending write to exercise host get rejection.
  localMap.set('og_pg:cached', 'hello');
  rejectHostGet = true;
  assert.equal(await sdk.storage.get('cached'), 'hello');
  assert.deepEqual(JSON.parse(JSON.stringify(await sdk.storage.get(['best', 'cached', 'missing']))), ['100', 'hello', null]);

  // 2. Stale rejected write must not clobber a newer write (`keyEpochs` protection).
  rejectHostSet = false;
  const staleWrite = sdk.storage.set('score', 'stale-1'); // setCallCount === 2 (deferred reject)
  await Promise.resolve();
  const newerWrite = await sdk.storage.set('score', 'fresh-2'); // setCallCount === 3 (resolves)
  assert.deepEqual(JSON.parse(JSON.stringify(newerWrite)), { ok: true, provider: 'playgama' });
  assert.ok(deferredSetReject);
  deferredSetReject!(new Error('STORAGE_NOT_AVAILABLE'));
  await staleWrite;
  assert.equal(localMap.has('og_pg:score'), false, 'Stale failure must not overwrite newer confirmed epoch');

  // 3. remove & clear catch rejections and persist pending deletes locally.
  rejectHostDelete = true;
  assert.deepEqual(JSON.parse(JSON.stringify(await sdk.storage.remove('best'))), { ok: true, provider: 'local' });
  assert.equal(await sdk.storage.get('best'), null);
  assert.deepEqual(JSON.parse(JSON.stringify(await sdk.storage.get(['best', 'cached']))), [null, 'hello']);

  assert.deepEqual(JSON.parse(JSON.stringify(await sdk.storage.clear())), { ok: true, provider: 'local' });
  assert.equal(await sdk.storage.get('cached'), null);

  // 4. flush swallows host rejection without throwing.
  rejectHostFlush = true;
  await assert.doesNotReject(() => sdk.storage.flush());

  // 5. setJson catches circular objects and non-serializable values.
  const circular: Record<string, unknown> = {};
  circular.self = circular;
  const circRes = await sdk.storage.setJson('bad', circular);
  assert.equal(circRes.ok, false);
  assert.equal(circRes.code, 'SERIALIZE_FAILED');
  const fnRes = await sdk.storage.setJson('fn', () => {});
  assert.equal(fnRes.ok, false);
  assert.equal(fnRes.code, 'SERIALIZE_FAILED');
});

test('resolvePlaygamaInterstitialDelay and stripPlaygamaExternalSocialMeta wire cleanly through Playgama exports', async t => {
  assert.equal(resolvePlaygamaInterstitialDelay(null), undefined);
  assert.equal(resolvePlaygamaInterstitialDelay({ placements: [{ id: 'revive', kind: 'rewarded' }] }), undefined);
  assert.equal(
    resolvePlaygamaInterstitialDelay({
      ads: {
        placements: [
          { id: 'revive', kind: 'rewarded', label: 'Revive' },
          { id: 'stage_clear', kind: 'interstitial', label: 'Stage', minIntervalSec: 90 },
          { id: 'game_over', kind: 'interstitial', label: 'Over', minIntervalSec: 45 },
        ],
      },
    }),
    45,
  );
  assert.equal(
    resolvePlaygamaInterstitialDelay({
      sdk: { ads: { placements: [{ id: 'instant', kind: 'interstitial', minIntervalSec: 0 }] } },
    }),
    0,
  );
  assert.equal(
    resolvePlaygamaInterstitialDelay({
      placements: [{ id: 'frac', kind: 'interstitial', minIntervalSec: 29.6 }],
    }),
    30,
  );

  const rawMetaHtml = [
    '<!doctype html><html><head>',
    '<meta property="og:title" content="Neon Hop" />',
    '<meta property="og:image" content="https://releases.open-design.ai/open-motion/media/card.jpg" />',
    '<meta name="twitter:image" content="https://releases.open-design.ai/open-motion/media/card.jpg" />',
    '<meta property="og:image" content="./local-card.png" />',
    '<!-- <meta property="og:image" content="https://comment.example/keep.jpg" /> -->',
    '</head><body><script>const s = \'<meta property="og:image" content="https://str.example/keep.jpg">\';</script></body></html>',
  ].join('\n');
  const stripped = stripPlaygamaExternalSocialMeta(rawMetaHtml);
  assert.equal(stripped.includes('releases.open-design.ai'), false);
  assert.equal(stripped.includes('og:title'), true);
  assert.equal(stripped.includes('./local-card.png'), true);
  assert.equal(stripped.includes('comment.example/keep.jpg'), true);
  assert.equal(stripped.includes('str.example/keep.jpg'), true);

  // Direct buildChannelExportPackage passes minimum interstitial delay & strips external og/twitter image meta.
  const pkg = await buildChannelExportPackage(
    [{ path: 'index.html', data: Buffer.from(rawMetaHtml) }],
    {
      slug: 'neon-hop',
      format: 'playgama',
      placements: [
        { id: 'stage_clear', kind: 'interstitial', label: 'Clear', minIntervalSec: 90 },
        { id: 'retry', kind: 'interstitial', label: 'Retry', minIntervalSec: 35 },
      ],
    },
  );
  const pkgFiles = readZipEntries(pkg.data);
  assert.equal(JSON.parse(pkgFiles.get(PLAYGAMA_BRIDGE_CONFIG_FILE)!).advertisement.minimumDelayBetweenInterstitial, 35);
  assert.equal(pkgFiles.get('index.html')!.includes('releases.open-design.ai'), false);

  // GameProjects.exportChannel passes game.json ads.placements delay and omits injected cloud social meta.
  const workspace = await mkdtemp(path.join(tmpdir(), 'playgama-delay-meta-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const games = new GameProjects(workspace);
  const created = await games.create({ prompt: 'Playgama delay test', multiplayer: false });
  await games.updateMeta(created.game.id, {
    ads: {
      placements: [
        { id: 'revive', kind: 'rewarded', label: 'Revive' },
        { id: 'round_end', kind: 'interstitial', label: 'Round end', minIntervalSec: 42 },
      ],
    },
  });
  await games.write(created.game.id, [
    {
      path: 'index.html',
      content: '<!doctype html><html><head><title>Delay Test</title></head><body><script>window.OpenDesignGameSDK.ads.showInterstitial("round_end");</script></body></html>',
    },
  ]);
  const exported = await games.exportChannel(created.game.id, { format: 'playgama' });
  assert.equal(exported.passed, true);
  const exportedEntries = readZipEntries(exported.data);
  assert.equal(JSON.parse(exportedEntries.get(PLAYGAMA_BRIDGE_CONFIG_FILE)!).advertisement.minimumDelayBetweenInterstitial, 42);
  const exportedHtml = exportedEntries.get('index.html')!;
  assert.equal(exportedHtml.includes('releases.open-design.ai'), false);
  assert.equal(exportedHtml.includes('og:image'), false);
  assert.equal(exportedHtml.includes('twitter:image'), false);
  assert.equal(exportedHtml.includes('data-om-game-sdk-fallback'), false);
});

test('Playgama storage avoids stale pending-journal retry racing newer set/remove/clear mutations', async () => {
  const hostStore = new Map<string, string>();
  const setCalls: Array<{ key: unknown; value: unknown; resolve: () => void; reject: (err: Error) => void }> = [];
  const delCalls: Array<{ key: unknown; resolve: () => void; reject: (err: Error) => void }> = [];
  let failNextSet = true;

  const rawBridge = {
    isInitialized: true,
    initialize: () => Promise.resolve(),
    platform: { id: 'qa_tool', language: 'en', isAudioEnabled: true, isPaused: false, on: () => {}, sendMessage: () => Promise.resolve() },
    advertisement: { isInterstitialSupported: true, isRewardedSupported: true, on: () => {}, off: () => {} },
    storage: {
      get: (k: string) => Promise.resolve(hostStore.has(k) ? hostStore.get(k)! : null),
      set: (key: string, value: string) => {
        if (failNextSet) {
          failNextSet = false;
          return Promise.reject(new Error('STORAGE_NOT_AVAILABLE'));
        }
        return new Promise<void>((resolve, reject) => {
          setCalls.push({
            key,
            value,
            resolve: () => { hostStore.set(key, value); resolve(); },
            reject,
          });
        });
      },
      delete: (key: string | string[]) => new Promise<void>((resolve, reject) => {
        delCalls.push({
          key,
          resolve: () => {
            const list = Array.isArray(key) ? key : [key];
            for (const item of list) hostStore.delete(item);
            resolve();
          },
          reject,
        });
      }),
    },
  };

  const sandbox: Record<string, unknown> = {
    bridge: rawBridge,
    navigator: { language: 'en-US' },
    setTimeout,
    clearTimeout,
    Promise,
    Set,
    Map,
    WeakMap,
    WeakRef,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(buildPlaygamaOpenGameBridgeScript(), sandbox);
  const sdk = sandbox.OpenDesignGameSDK as {
    init: () => Promise<unknown>;
    storage: {
      get: (k: string) => Promise<string | null>;
      set: (k: string, v: string) => Promise<{ ok: boolean; provider: string }>;
      remove: (k: string) => Promise<{ ok: boolean; provider: string }>;
      clear: () => Promise<{ ok: boolean; provider: string }>;
    };
  };

  // First write fails and records '10' in pendingLocalWrites.
  const first = await sdk.storage.set('best', '10');
  assert.equal(first.provider, 'local');

  // Second write to the same key must NOT spawn a concurrent stale retry of '10'.
  const secondPromise = sdk.storage.set('best', '20');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(setCalls.length, 1, 'Expected only one host set call for the latest value');
  assert.ok(String(setCalls[0].value).includes('"20"'));
  setCalls[0].resolve();
  assert.equal((await secondPromise).provider, 'playgama');
  assert.equal(await sdk.storage.get('best'), '20');

  // When an unrelated init() already started syncing a failed write '30', a newer set('40') waits for it first.
  failNextSet = true;
  assert.equal((await sdk.storage.set('best', '30')).provider, 'local');
  await sdk.init();
  assert.equal(setCalls.length, 2, 'init() should kick off pending retry for 30');
  const fourthPromise = sdk.storage.set('best', '40');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(setCalls.length, 2, 'Newer set(40) must wait for in-flight retry(30) to finish');
  setCalls[1].resolve();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(setCalls.length, 3, 'Newer set(40) dispatches strictly after retry(30) resolves');
  assert.ok(String(setCalls[2].value).includes('"40"'));
  setCalls[2].resolve();
  await fourthPromise;
  assert.equal(await sdk.storage.get('best'), '40');

  // Removing a key with a failed write must not re-sync the stale write.
  failNextSet = true;
  assert.equal((await sdk.storage.set('best', '50')).provider, 'local');
  const remPromise = sdk.storage.remove('best');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(setCalls.length, 3, 'remove() must skip syncing stale pendingLocalWrites for the same key');
  assert.equal(delCalls.length, 1);
  delCalls[0].resolve();
  await remPromise;
  assert.equal(await sdk.storage.get('best'), null);
});

test('Standalone AudioGuard resumes AudioContext after async suspend resolves on fast mute/unmute', async () => {
  let state: 'running' | 'suspended' = 'running';
  let resumeCalls = 0;
  let settleSuspend!: () => void;
  class AsyncAudioContext {
    get state() { return state; }
    suspend() {
      return new Promise<void>((resolve) => {
        settleSuspend = () => {
          state = 'suspended';
          resolve();
        };
      });
    }
    resume() {
      resumeCalls += 1;
      state = 'running';
      return Promise.resolve();
    }
  }
  let autoplayState: 'running' | 'suspended' = 'suspended';
  let autoplayResumeCalls = 0;
  class AutoplaySuspendedContext {
    get state() { return autoplayState; }
    suspend() { return Promise.resolve(); }
    resume() { autoplayResumeCalls += 1; autoplayState = 'running'; return Promise.resolve(); }
  }

  const sandbox: Record<string, unknown> = {
    AudioContext: AsyncAudioContext,
    webkitAudioContext: AutoplaySuspendedContext,
    navigator: { language: 'en-US' },
    setTimeout,
    clearTimeout,
    Promise,
    Set,
    WeakMap,
    WeakRef,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(buildPlaygamaOpenGameBridgeScript(), sandbox);

  const guard = sandbox.__OM_AUDIO_GUARD_CTRL__ as { acquireMute: (r: string) => void; releaseMute: (r: string) => void; isMuted: () => boolean };
  vm.runInContext('new AudioContext(); new webkitAudioContext();', sandbox);

  // Fast mute -> unmute before async suspend transitions state from 'running' to 'suspended'.
  guard.acquireMute('ads');
  guard.releaseMute('ads');
  assert.equal(guard.isMuted(), false);
  settleSuspend();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(state, 'running', 'AudioContext must not stay stuck suspended after fast mute/unmute');
  assert.equal(resumeCalls, 1);
  assert.equal(autoplayResumeCalls, 0, 'Autoplay-suspended context must never be resumed by guard');
});

test('stripPlaygamaExternalSocialMeta ignores raw script/style bodies and quoted attributes while stripping tricky active meta tags', () => {
  const input = [
    '<!doctype html><html><head>',
    '<script>var fake = "<style>"; var m = \'<meta property="og:image" content="https://keep.example/in-script.png">\';</script>',
    '<meta property="og:image" content="https://releases.open-design.ai/a.jpg">',
    '<meta property="og:image" data-note="a > b" content="https://releases.open-design.ai/b.jpg">',
    '<meta property=og:image content=https://releases.example/unquoted.jpg>',
    '<meta property=og:image content=//cdn.example/proto-relative.png>',
    '<meta name=twitter:image content=https://releases.example/self-closing.jpg/>',
    '<meta property=og:image content=./unquoted-local.png>',
    '<meta data-note=\'property="og:image"\' name="description" content="https://keep.example/desc">',
    '<meta property="og:image" content="./local-cover.png">',
    '<style>.x { content: "<meta property=\\"og:image\\" content=\\"https://keep.example/in-style.png\\">"; }</style>',
    '</head><body>',
    '<div data-tpl=\'<meta property="og:image" content="https://cdn.example.com/in-attr.png">\'></div>',
    '<style>.unclosed { content: "<meta property=\\"og:image\\" content=\\"https://keep.example/unclosed.png\\">";',
    '</body></html>',
  ].join('\n');

  const out = stripPlaygamaExternalSocialMeta(input);
  assert.equal(out.includes('releases.open-design.ai/a.jpg'), false, 'Script string "<style>" must not swallow subsequent real <meta>');
  assert.equal(out.includes('releases.open-design.ai/b.jpg'), false, '">" inside quoted attribute must not truncate <meta> match');
  assert.equal(out.includes('releases.example/unquoted.jpg'), false, 'Unquoted external https:// content URL must be stripped');
  assert.equal(out.includes('cdn.example/proto-relative.png'), false, 'Unquoted protocol-relative // content URL must be stripped');
  assert.equal(out.includes('releases.example/self-closing.jpg'), false, 'Unquoted self-closing external content URL must be stripped');
  assert.equal(out.includes('./unquoted-local.png'), true, 'Unquoted relative local image must be preserved');
  assert.equal(out.includes('keep.example/in-script.png'), true);
  assert.equal(out.includes('keep.example/desc'), true, 'Attribute-like substring inside data-note must not cause false strip');
  assert.equal(out.includes('./local-cover.png'), true);
  assert.equal(out.includes('keep.example/in-style.png'), true);
  assert.equal(out.includes('cdn.example.com/in-attr.png'), true, 'Quoted attribute template must stay intact');
  assert.equal(out.includes('keep.example/unclosed.png'), true, 'Unclosed <style> body must stay intact');
});

test('Playgama bridge enforces per-placement interstitial minIntervalSec cooldowns and exposes share.canShare()', async () => {
  let fakeNow = 1_000_000;
  const FakeDate = class extends Date {
    static override now() { return fakeNow; }
  };
  const listeners = new Map<string, Set<(state: string) => void>>();
  const shown: string[] = [];
  const rawBridge = {
    isInitialized: true,
    initialize: () => Promise.resolve(),
    platform: { id: 'qa_tool', language: 'en', isAudioEnabled: true, isPaused: false, on: () => {}, sendMessage: () => Promise.resolve() },
    advertisement: {
      isInterstitialSupported: true,
      isRewardedSupported: true,
      on: (ev: string, fn: (state: string) => void) => {
        if (!listeners.has(ev)) listeners.set(ev, new Set());
        listeners.get(ev)!.add(fn);
      },
      off: (ev: string, fn: (state: string) => void) => { listeners.get(ev)?.delete(fn); },
      showInterstitial: (place: string) => {
        shown.push(place);
        queueMicrotask(() => {
          listeners.get('interstitial_state_changed')?.forEach(fn => fn('opened'));
          listeners.get('interstitial_state_changed')?.forEach(fn => fn('closed'));
        });
      },
    },
  };

  const sandbox: Record<string, unknown> = {
    bridge: rawBridge,
    navigator: { language: 'en-US' },
    Date: FakeDate,
    setTimeout,
    clearTimeout,
    Promise,
    Set,
    WeakMap,
    WeakRef,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(
    buildPlaygamaOpenGameBridgeScript({
      gameId: 'cooldown-game',
      placements: [
        { id: 'stage_clear', kind: 'interstitial', label: 'Stage', minIntervalSec: 90 },
        { id: 'retry', kind: 'interstitial', label: 'Retry', minIntervalSec: 35 },
      ],
    }),
    sandbox,
  );
  const sdk = sandbox.OpenDesignGameSDK as {
    ads: { showInterstitial: (p: string) => Promise<{ ok: boolean; status: string; code?: string }> };
    share: { canShare: () => boolean };
  };
  assert.equal(typeof sdk.share.canShare, 'function');
  assert.equal(sdk.share.canShare(), false);

  const first = await sdk.ads.showInterstitial('stage_clear');
  assert.equal(first.status, 'completed');

  // 40s later: retry (35s) is allowed, stage_clear (90s) is in cooldown.
  fakeNow += 40_000;
  const cooled = await sdk.ads.showInterstitial('stage_clear');
  assert.equal(cooled.ok, false);
  assert.equal(cooled.status, 'cooldown');
  assert.equal(cooled.code, 'AD_COOLDOWN');
  const retryRes = await sdk.ads.showInterstitial('retry');
  assert.equal(retryRes.status, 'completed');

  // 20s after retry (60s after stage_clear): both retry and stage_clear are in cooldown.
  fakeNow += 20_000;
  assert.equal((await sdk.ads.showInterstitial('retry')).status, 'cooldown');
  assert.equal((await sdk.ads.showInterstitial('stage_clear')).status, 'cooldown');

  // 95s after stage_clear: stage_clear can show again.
  fakeNow += 35_000;
  assert.equal((await sdk.ads.showInterstitial('stage_clear')).status, 'completed');
  assert.deepEqual(shown, ['stage_clear', 'retry', 'stage_clear']);
});

test('Playgama bridge isolates pending storage journal and local fallback per gameId on a shared origin', async () => {
  const sharedLsMap = new Map<string, string>();
  const sharedLocalStorage = {
    get length() { return sharedLsMap.size; },
    key: (i: number) => [...sharedLsMap.keys()][i] ?? null,
    getItem: (k: string) => (sharedLsMap.has(k) ? sharedLsMap.get(k)! : null),
    setItem: (k: string, v: string) => { sharedLsMap.set(k, String(v)); },
    removeItem: (k: string) => { sharedLsMap.delete(k); },
  };

  // Game A fails a cloud write; journal & fallback are scoped under game-a.
  const sandboxA: Record<string, unknown> = {
    bridge: {
      isInitialized: true,
      initialize: () => Promise.resolve(),
      platform: { id: 'qa_tool', language: 'en', isAudioEnabled: true, isPaused: false, on: () => {}, sendMessage: () => Promise.resolve() },
      advertisement: { isInterstitialSupported: true, isRewardedSupported: true, on: () => {}, off: () => {} },
      storage: {
        get: () => Promise.resolve(null),
        set: () => Promise.reject(new Error('STORAGE_NOT_AVAILABLE')),
        delete: () => Promise.resolve(),
      },
    },
    localStorage: sharedLocalStorage,
    navigator: { language: 'en-US' },
    setTimeout,
    clearTimeout,
    Promise,
    Set,
    WeakMap,
    WeakRef,
  };
  sandboxA.window = sandboxA;
  sandboxA.globalThis = sandboxA;
  vm.createContext(sandboxA);
  vm.runInContext(buildPlaygamaOpenGameBridgeScript({ gameId: 'game-a' }), sandboxA);
  const sdkA = sandboxA.OpenDesignGameSDK as { storage: { set: (k: string, v: string) => Promise<{ provider: string }> } };
  assert.equal((await sdkA.storage.set('best', '999')).provider, 'local');
  assert.equal(sharedLsMap.has('__om_pg_pending__:game-a'), true);
  assert.equal(sharedLsMap.has('og_pg:game-a:best'), true);

  // Game B on the same origin must NOT replay Game A's journal into Game B's cloud storage.
  const gameBHostWrites: Array<[string, string]> = [];
  const sandboxB: Record<string, unknown> = {
    bridge: {
      isInitialized: true,
      initialize: () => Promise.resolve(),
      platform: { id: 'qa_tool', language: 'en', isAudioEnabled: true, isPaused: false, on: () => {}, sendMessage: () => Promise.resolve() },
      advertisement: { isInterstitialSupported: true, isRewardedSupported: true, on: () => {}, off: () => {} },
      storage: {
        get: () => Promise.resolve(null),
        set: (k: string, v: string) => { gameBHostWrites.push([k, v]); return Promise.resolve(); },
        delete: () => Promise.resolve(),
      },
    },
    localStorage: sharedLocalStorage,
    navigator: { language: 'en-US' },
    setTimeout,
    clearTimeout,
    Promise,
    Set,
    WeakMap,
    WeakRef,
  };
  sandboxB.window = sandboxB;
  sandboxB.globalThis = sandboxB;
  vm.createContext(sandboxB);
  vm.runInContext(buildPlaygamaOpenGameBridgeScript({ gameId: 'game-b' }), sandboxB);
  const sdkB = sandboxB.OpenDesignGameSDK as {
    init: () => Promise<unknown>;
    storage: { get: (k: string) => Promise<string | null> };
  };
  await sdkB.init();
  assert.deepEqual(gameBHostWrites, [], 'Game B must not replay Game A pending writes');
  assert.equal(await sdkB.storage.get('best'), null, 'Game B must not read Game A local fallback');
});
