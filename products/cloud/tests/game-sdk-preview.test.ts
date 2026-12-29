import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { gameHttp, GameProjects } from '../game-projects.ts';
import { installStandardGameBridge } from '../packages/opengame-sdk/src/index.ts';
import { buildAudioGuardScript, buildGameAudioBridgeScript } from '../shared/preview-bridge.ts';
import {
  buildGameAdsMockScript,
  buildWebFallbackSdkScript,
  GAME_SDK_ALL_GLOBAL_NAMES,
  injectWebFallbackSdkHtml,
} from '../shared/game-sdk/index.ts';

function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function extractScriptBody(tag: string): string {
  const match = tag.match(/<script\b[^>]*>([\s\S]*?)<\/script>/i);
  assert.ok(match, 'Expected inline <script> tag');
  return match[1];
}

test('Game HTTP preview injects OpenDesignGameSDK MockAdapter without relaxing preview CSP', async () => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'opengame-sdk-preview-'));
  const games = new GameProjects(workspace);
  const created = await games.create({ prompt: 'Test preview ads injection', multiplayer: false });
  await games.updateMeta(created.game.id, {
    ads: {
      placements: [
        { id: 'revive', kind: 'rewarded', label: 'Revive once' },
        { id: 'level_end', kind: 'interstitial', label: 'Stage end', minIntervalSec: 60 },
      ],
    },
  });
  await games.write(created.game.id, [
    { path: 'index.html', content: '<!doctype html><html><head><title>Preview</title></head><body><div id="game"></div></body></html>' },
  ]);

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    void gameHttp(req, res, url, workspace, async () => ({}));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const base = `http://127.0.0.1:${address.port}`;

  try {
    const res = await fetch(`${base}/api/games/${encodeURIComponent(created.game.id)}/play/index.html?adsMock=rewarded`);
    assert.equal(res.status, 200);
    const csp = res.headers.get('content-security-policy') ?? '';
    // Preview CSP must never allow external ad SDK origins.
    assert.doesNotMatch(csp, /adsgram|libtl|poki|crazygames|googlesyndication|applixir/i);

    const html = await res.text();
    assert.match(html, /<script data-om-game-ads-mock="1">/);
    assert.match(html, /"id":"revive"/);
    assert.match(html, /"minIntervalSec":60/);

    // Raw fetch (`sec-fetch-dest: empty`, no preview flags) keeps source HTML untouched for code viewer/export.
    const rawRes = await fetch(`${base}/api/games/${encodeURIComponent(created.game.id)}/play/index.html`, {
      headers: { 'sec-fetch-dest': 'empty' },
    });
    assert.equal(rawRes.status, 200);
    const rawHtml = await rawRes.text();
    assert.doesNotMatch(rawHtml, /data-om-game-ads-mock/);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(workspace, { recursive: true, force: true });
  }
});

test('Preview MockAdapter mounts OpenDesignGameSDK + aliases, supports ?adsMock=, __OM_ADS_TEST__, and AudioGuard mute', async () => {
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
    url: 'http://127.0.0.1/api/games/demo/play/index.html?adsMock=rewarded&adsMockDelay=0',
    runScripts: 'dangerously',
  });
  try {
    const win = dom.window as unknown as Record<string, any>;
    dom.window.eval(extractScriptBody(buildAudioGuardScript()));
    dom.window.eval(extractScriptBody(buildGameAdsMockScript({
      placements: [
        { id: 'revive', kind: 'rewarded', label: 'Revive' },
        { id: 'level_end', kind: 'interstitial', label: 'End', minIntervalSec: 60 },
      ],
    })));

    for (const globalName of GAME_SDK_ALL_GLOBAL_NAMES) {
      assert.equal(win[globalName], win.OpenDesignGameSDK, `${globalName} should alias OpenDesignGameSDK`);
    }
    assert.equal(win.OpenDesignGameSDK.ads.provider, 'mock');
    assert.equal(win.__OM_AUDIO_GUARD_CTRL__.isMuted(), false);

    // 1. Rewarded branch via ?adsMock=rewarded
    let pauseSeenMuted = false;
    let resumed = false;
    const rewarded = await win.OpenDesignGameSDK.ads.showRewarded('revive', {
      onPause: () => { pauseSeenMuted = win.__OM_AUDIO_GUARD_CTRL__.isMuted(); },
      onResume: () => { resumed = true; },
    });
    assert.deepEqual(plain(rewarded), { ok: true, rewarded: true, status: 'rewarded', provider: 'mock' });
    assert.equal(pauseSeenMuted, true);
    assert.equal(resumed, true);
    assert.equal(win.__OM_AUDIO_GUARD_CTRL__.isMuted(), false);

    // 2. Manual user mute must NOT be unmuted when an ad finishes via legacy GameBridge alias!
    win.__OM_AUDIO_GUARD_CTRL__.acquireMute('user');
    assert.equal(win.__OM_AUDIO_GUARD_CTRL__.isMuted(), true);
    win.__OM_ADS_TEST__.setMode('dismissed');
    const dismissed = await win.GameBridge.ads.showRewarded('revive');
    assert.deepEqual(plain(dismissed), { ok: false, rewarded: false, status: 'dismissed', provider: 'mock' });
    assert.equal(win.__OM_AUDIO_GUARD_CTRL__.isMuted(), true, 'Ad release must preserve user mute');
    win.__OM_AUDIO_GUARD_CTRL__.releaseMute('user');
    assert.equal(win.__OM_AUDIO_GUARD_CTRL__.isMuted(), false);

    // 3. Unavailable branch via __OM_ADS_TEST__
    win.__OM_ADS_TEST__.setMode('unavailable');
    assert.equal(win.OpenDesignGameSDK.ads.isAvailable('revive'), false);
    const unavailable = await win.OpenDesignGameSDK.ads.showRewarded('revive');
    assert.equal(unavailable.status, 'unavailable');
    assert.equal(unavailable.rewarded, false);

    // 4. Interstitial cooldown
    win.__OM_ADS_TEST__.setMode('rewarded');
    const firstInt = await win.OpenDesignGameSDK.ads.showInterstitial('level_end');
    const secondInt = await win.OpenDesignGameSDK.ads.showInterstitial('level_end');
    assert.equal(firstInt.status, 'completed');
    assert.equal(secondInt.status, 'cooldown');

    // 5. Lifecycle logging preserves ready -> gameplayStart -> gameplayStop sequence and optional firstFrameReady
    win.OpenDesignGameSDK.lifecycle.ready();
    win.OpenDesignGameSDK.lifecycle.gameplayStart();
    win.OpenDesignGameSDK.lifecycle.gameplayStop();
    assert.deepEqual(plain(win.__OM_ADS_TEST__.getLifecycle()), ['ready', 'gameplayStart', 'gameplayStop']);

    win.__OM_ADS_TEST__.reset();
    win.OpenDesignGameSDK.lifecycle.firstFrameReady();
    win.OpenDesignGameSDK.lifecycle.firstFrameReady();
    assert.deepEqual(plain(win.__OM_ADS_TEST__.getLifecycle()), ['firstFrameReady']);
  } finally {
    dom.window.close();
  }
});

test('Preview interactive modal renders 3 branches, respects countdown, and GameAudioBridge exposes __OM_AUDIO_GUARD_CTRL__', async () => {
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
    url: 'http://127.0.0.1/api/games/demo/play/index.html',
    runScripts: 'dangerously',
  });
  try {
    const win = dom.window as unknown as Record<string, any>;
    const doc = dom.window.document;
    dom.window.eval(extractScriptBody(buildGameAudioBridgeScript()));
    dom.window.eval(extractScriptBody(buildGameAdsMockScript({
      placements: [{ id: 'revive', kind: 'rewarded', label: 'Revive Player' }],
    })));

    assert.equal(typeof win.__OM_AUDIO_GUARD_CTRL__.acquireMute, 'function');

    // Default interactive mode with short 0ms countdown lets us click Claim Reward directly.
    win.__OM_ADS_TEST__.setDelayMs(0);
    const rewardedPromise = win.OpenDesignGameSDK.ads.showRewarded('revive');
    const modal = doc.querySelector('[data-om-ads-mock-modal="1"]');
    assert.ok(modal, 'Interactive mock modal should mount');
    assert.equal(win.__OM_AUDIO_GUARD_CTRL__.isMuted(), true);

    // Single-Flight mutex while modal is open.
    const busyRes = await win.OpenDesignGameSDK.ads.showRewarded('revive');
    assert.equal(busyRes.status, 'busy');

    const claimBtn = modal.querySelector('[data-om-ads-action="rewarded"]') as HTMLButtonElement;
    assert.ok(claimBtn);
    assert.equal(claimBtn.disabled, false);
    claimBtn.click();
    const res1 = await rewardedPromise;
    assert.deepEqual(plain(res1), { ok: true, rewarded: true, status: 'rewarded', provider: 'mock' });
    assert.equal(doc.querySelector('[data-om-ads-mock-modal="1"]'), null);
    assert.equal(win.__OM_AUDIO_GUARD_CTRL__.isMuted(), false);

    // Interactive dismiss branch during active countdown (claim button disabled before 3s).
    win.__OM_ADS_TEST__.setDelayMs(3000);
    const dismissedPromise = win.OpenDesignGameSDK.ads.showRewarded('revive');
    const modal2 = doc.querySelector('[data-om-ads-mock-modal="1"]');
    assert.ok(modal2);
    const claimBtn2 = modal2.querySelector('[data-om-ads-action="rewarded"]') as HTMLButtonElement;
    assert.equal(claimBtn2.disabled, true, 'Claim button must stay disabled during 3s countdown');
    const dismissBtn = modal2.querySelector('[data-om-ads-action="dismissed"]') as HTMLButtonElement;
    dismissBtn.click();
    const res2 = await dismissedPromise;
    assert.deepEqual(plain(res2), { ok: false, rewarded: false, status: 'dismissed', provider: 'mock' });
    assert.equal(win.__OM_AUDIO_GUARD_CTRL__.isMuted(), false);

    // Interactive unavailable branch.
    const unavailPromise = win.OpenDesignGameSDK.ads.showRewarded('revive');
    const modal3 = doc.querySelector('[data-om-ads-mock-modal="1"]');
    assert.ok(modal3);
    (modal3.querySelector('[data-om-ads-action="unavailable"]') as HTMLButtonElement).click();
    const res3 = await unavailPromise;
    assert.equal(res3.status, 'unavailable');
    assert.equal(res3.rewarded, false);

    // Mid-flight reset() must abort modal, release AudioGuard mute, fire onResume, and unlock activeFlight.
    let resetResumed = false;
    win.__OM_ADS_TEST__.setDelayMs(3000);
    const inFlightPromise = win.OpenDesignGameSDK.ads.showRewarded('revive', {
      onResume: () => { resetResumed = true; },
    });
    assert.ok(doc.querySelector('[data-om-ads-mock-modal="1"]'));
    assert.equal(win.__OM_AUDIO_GUARD_CTRL__.isMuted(), true);
    win.__OM_ADS_TEST__.reset();
    const resetSettled = await inFlightPromise;
    assert.equal(resetSettled.status, 'dismissed');
    assert.equal(resetSettled.code, 'MOCK_RESET');
    assert.equal(resetResumed, true);
    assert.equal(doc.querySelector('[data-om-ads-mock-modal="1"]'), null);
    assert.equal(win.__OM_AUDIO_GUARD_CTRL__.isMuted(), false);
    assert.equal(win.__OM_ADS_TEST__.getHistory().length, 0, 'Reset must not retain aborted flight history');

    win.__OM_ADS_TEST__.setMode('rewarded');
    win.__OM_ADS_TEST__.setDelayMs(0);
    const afterReset = await win.OpenDesignGameSDK.ads.showRewarded('revive');
    assert.equal(afterReset.rewarded, true);

    // External DOM wipe while interactive modal is open must settle via isConnected guard without leaking mute.
    win.__OM_ADS_TEST__.setMode('interactive');
    win.__OM_ADS_TEST__.setDelayMs(3000);
    const detachedPromise = win.OpenDesignGameSDK.ads.showRewarded('revive');
    assert.ok(doc.querySelector('[data-om-ads-mock-modal="1"]'));
    doc.body.innerHTML = '';
    const detachedRes = await detachedPromise;
    assert.equal(detachedRes.status, 'dismissed');
    assert.equal(win.__OM_AUDIO_GUARD_CTRL__.isMuted(), false);
  } finally {
    dom.window.close();
  }
});

test('Preview MockAdapter normalizes setNextResult, aligns banner events/error/hideBanner, and preserves postMessage mute toggles', async () => {
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
    url: 'http://127.0.0.1/api/games/demo/play/index.html?adsMock=rewarded&adsMockDelay=0',
    runScripts: 'dangerously',
  });
  try {
    const win = dom.window as unknown as Record<string, any>;
    const doc = dom.window.document;
    dom.window.eval(extractScriptBody(buildGameAudioBridgeScript()));
    dom.window.eval(extractScriptBody(buildGameAdsMockScript({
      placements: [
        { id: 'revive', kind: 'rewarded', label: 'Revive' },
        { id: 'level_end', kind: 'interstitial', label: 'End' },
        { id: 'menu_banner', kind: 'banner', label: 'Menu Banner' },
      ],
    })));

    // 1. setNextResult normalization parity with Core.
    win.__OM_ADS_TEST__.setNextResult({ status: 'completed' }, 'revive');
    assert.deepEqual(plain(await win.OpenDesignGameSDK.ads.showRewarded('revive')), {
      ok: false,
      rewarded: false,
      status: 'dismissed',
      provider: 'mock',
    });
    win.__OM_ADS_TEST__.setNextResult({ status: 'rewarded', rewarded: false }, 'revive');
    assert.deepEqual(plain(await win.OpenDesignGameSDK.ads.showRewarded('revive')), {
      ok: false,
      rewarded: false,
      status: 'dismissed',
      provider: 'mock',
    });
    win.__OM_ADS_TEST__.setNextResult({ status: 'rewarded' }, 'level_end');
    assert.deepEqual(plain(await win.OpenDesignGameSDK.ads.showInterstitial('level_end')), {
      ok: true,
      rewarded: false,
      status: 'completed',
      provider: 'mock',
    });

    // 2. Banner events, error mode, and scoped hideBanner(placement).
    const events: string[] = [];
    win.OpenDesignGameSDK.ads.onEvent((ev: any) => events.push(`${ev.kind}:${ev.type}`));
    const b1 = await win.OpenDesignGameSDK.ads.showBanner('menu_banner', { position: 'bottom' });
    assert.equal(b1.ok, true);
    assert.ok(doc.querySelector('[data-om-ads-mock-banner="menu_banner"]'));
    assert.deepEqual(events, ['banner:request', 'banner:impression', 'banner:completed']);

    win.OpenDesignGameSDK.ads.hideBanner('other_banner');
    assert.ok(doc.querySelector('[data-om-ads-mock-banner="menu_banner"]'), 'hideBanner with unrelated placement must keep active banner');
    win.OpenDesignGameSDK.ads.hideBanner('menu_banner');
    assert.equal(doc.querySelector('[data-om-ads-mock-banner="menu_banner"]'), null);

    events.length = 0;
    win.__OM_ADS_TEST__.setMode('error');
    const bErr = await win.OpenDesignGameSDK.ads.showBanner('menu_banner');
    assert.equal(bErr.ok, false);
    assert.equal(bErr.status, 'error');
    assert.equal(bErr.code, 'MOCK_ERROR');
    assert.equal(doc.querySelector('[data-om-ads-mock-banner="menu_banner"]'), null);
    assert.deepEqual(events, ['banner:request', 'banner:error']);

    // 3. Studio postMessage mute toggle during active ad preserves user mute after ad ends.
    win.__OM_ADS_TEST__.setMode('interactive');
    win.__OM_ADS_TEST__.setDelayMs(0);
    const adPromise = win.OpenDesignGameSDK.ads.showRewarded('revive');
    assert.equal(win.__OM_AUDIO_GUARD_CTRL__.isMuted(), true);
    dom.window.dispatchEvent(new dom.window.MessageEvent('message', {
      data: { type: 'om:preview-audio', muted: true },
      source: dom.window.parent,
    }));
    const claimBtn = doc.querySelector('[data-om-ads-action="rewarded"]') as HTMLButtonElement;
    claimBtn.click();
    await adPromise;
    assert.equal(win.__OM_AUDIO_GUARD_CTRL__.isMuted(), true, 'User mute sent via om:preview-audio during ad must persist after ad ends');

    dom.window.dispatchEvent(new dom.window.MessageEvent('message', {
      data: { type: 'om:preview-audio', muted: false },
      source: dom.window.parent,
    }));
    assert.equal(win.__OM_AUDIO_GUARD_CTRL__.isMuted(), false);
  } finally {
    dom.window.close();
  }
});

test('Preview MockAdapter provides single-key storage contract and survives installStandardGameBridge()', async () => {
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
    url: 'http://127.0.0.1/api/games/demo/play/index.html?adsMock=rewarded&adsMockDelay=0',
    runScripts: 'dangerously',
  });
  try {
    const win = dom.window as unknown as Record<string, any>;
    dom.window.eval(extractScriptBody(buildGameAdsMockScript({
      placements: [{ id: 'revive', kind: 'rewarded', label: 'Revive' }],
    })));

    // Preview mounts storage compatible with single-key GameBridgeStorage + JSON helpers
    assert.equal(win.OpenDesignGameSDK.storage.provider, 'mock');
    await win.OpenDesignGameSDK.storage.set('bestScore', '420');
    assert.equal(await win.OpenDesignGameSDK.storage.get('bestScore'), '420');
    await win.OpenDesignGameSDK.storage.setJson('stage', 'level_1');
    assert.equal(await win.OpenDesignGameSDK.storage.getJson('stage', 'fallback'), 'level_1');
    await win.OpenDesignGameSDK.storage.remove('bestScore');
    assert.equal(await win.OpenDesignGameSDK.storage.get('bestScore'), null);
    await win.OpenDesignGameSDK.storage.clear();
    assert.equal(await win.OpenDesignGameSDK.storage.getJson('stage', 'fallback'), 'fallback');
    await win.OpenDesignGameSDK.storage.set('level', '42');

    // Calling installStandardGameBridge() inside a preview page must NOT clobber pre-installed mock ads or storage
    const bridge = installStandardGameBridge({ globalScope: win });
    assert.equal(bridge.env.mode, 'preview');
    assert.equal(bridge.ads.provider, 'mock');
    assert.equal(bridge.storage.provider, 'mock');
    assert.equal(await bridge.storage.get('level'), '42');
    await bridge.storage.set('level', '43');
    assert.equal(await win.OpenDesignGameSDK.storage.get('level'), '43');
    assert.equal(win.OpenDesignGameSDK, bridge);
    assert.equal(win.GameBridge, bridge);

    win.__OM_ADS_TEST__.setMode('dismissed');
    const dismissedRes = await win.OpenDesignGameSDK.ads.showRewarded('revive');
    assert.equal(dismissedRes.rewarded, false);
    assert.equal(dismissedRes.status, 'dismissed');

    win.OpenDesignGameSDK.lifecycle.ready();
    win.OpenDesignGameSDK.lifecycle.gameplayStart();
    win.OpenDesignGameSDK.lifecycle.gameplayStop();
    assert.deepEqual(plain(win.__OM_ADS_TEST__.getLifecycle()), ['firstFrameReady', 'ready', 'gameplayStart', 'gameplayStop']);
  } finally {
    dom.window.close();
  }
});

test('Preview MockAdapter defaults automated browsers to rewarded while keeping explicit overrides and human interactive previews', async () => {
  const buildWindow = (url: string, webdriver: boolean) => {
    const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
      url,
      runScripts: 'dangerously',
      beforeParse(window) {
        Object.defineProperty(window.navigator, 'webdriver', { value: webdriver, configurable: true });
      },
    });
    const win = dom.window as unknown as Record<string, any>;
    dom.window.eval(extractScriptBody(buildGameAdsMockScript({
      placements: [{ id: 'revive', kind: 'rewarded', label: 'Revive' }],
    })));
    return { dom, win };
  };

  // 1. Automated browser without ?adsMock= must never wait on an unclickable interactive modal.
  const automated = buildWindow('http://127.0.0.1/api/games/demo/play/index.html', true);
  try {
    assert.equal(automated.win.__OM_ADS_TEST__.getMode(), 'rewarded');
    assert.equal(automated.dom.window.document.querySelector('[data-om-ads-mock-modal="1"]'), null);
    const automatedResult = await automated.win.OpenDesignGameSDK.ads.showRewarded('revive');
    assert.deepEqual(plain(automatedResult), { ok: true, rewarded: true, status: 'rewarded', provider: 'mock' });
    assert.equal(automated.dom.window.document.querySelector('[data-om-ads-mock-modal="1"]'), null);
  } finally {
    automated.dom.window.close();
  }

  // 2. Explicit ?adsMock=interactive always wins over webdriver detection.
  const overridden = buildWindow('http://127.0.0.1/api/games/demo/play/index.html?adsMock=interactive', true);
  try {
    assert.equal(overridden.win.__OM_ADS_TEST__.getMode(), 'interactive');
    overridden.win.__OM_ADS_TEST__.setDelayMs(0);
    const pending = overridden.win.OpenDesignGameSDK.ads.showRewarded('revive');
    const modal = overridden.dom.window.document.querySelector('[data-om-ads-mock-modal="1"]');
    assert.ok(modal, 'Explicit ?adsMock=interactive must still mount the interactive modal');
    (modal.querySelector('[data-om-ads-action="rewarded"]') as HTMLButtonElement).click();
    assert.equal((await pending).status, 'rewarded');
  } finally {
    overridden.dom.window.close();
  }

  // 3. Human preview keeps the interactive default.
  const human = buildWindow('http://127.0.0.1/api/games/demo/play/index.html', false);
  try {
    assert.equal(human.win.__OM_ADS_TEST__.getMode(), 'interactive');
    human.win.__OM_ADS_TEST__.setDelayMs(0);
    const pending = human.win.OpenDesignGameSDK.ads.showRewarded('revive');
    const modal = human.dom.window.document.querySelector('[data-om-ads-mock-modal="1"]');
    assert.ok(modal, 'Human preview must keep the interactive modal');
    (modal.querySelector('[data-om-ads-action="rewarded"]') as HTMLButtonElement).click();
    assert.equal((await pending).status, 'rewarded');
  } finally {
    human.dom.window.close();
  }
});

test('Preview MockAdapter scopes storage by gameId, exposes init/platform/level lifecycle, and adds standard SDK modules', async () => {
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
    url: 'http://127.0.0.1/api/games/game-alpha/play/index.html?adsMock=rewarded&adsMockDelay=0',
    runScripts: 'dangerously',
    beforeParse(window) {
      Object.defineProperty(window.document, 'hidden', { value: false, configurable: true });
      Object.defineProperty(window.document, 'visibilityState', { value: 'visible', configurable: true });
    },
  });
  try {
    const win = dom.window as unknown as Record<string, any>;
    dom.window.eval(extractScriptBody(buildAudioGuardScript()));
    dom.window.eval(extractScriptBody(buildGameAdsMockScript({
      gameId: 'game/alpha 1',
      placements: [{ id: 'revive', kind: 'rewarded', label: 'Revive' }],
    })));

    const sdk = win.OpenDesignGameSDK;
    assert.equal(sdk.env.mode, 'preview');
    const initRes = await sdk.init();
    assert.equal(initRes.ok, true);
    assert.equal(initRes.provider, 'mock');
    assert.equal(initRes.platformId, 'mock');
    assert.equal(initRes.isAudioEnabled, true);
    assert.equal(initRes.isPaused, false);

    // gameId scopes localStorage key cleanly while sanitizing unsafe chars.
    await sdk.storage.set('best', '77');
    assert.equal(dom.window.localStorage.getItem('og_preview:game_alpha_1:best'), '77');
    assert.equal(dom.window.localStorage.getItem('og_preview:best'), null);

    // platform hooks sync with __OM_ADS_TEST__.setAudioEnabled / setPaused, ad modal, and visibilitychange.
    const audioChanges: boolean[] = [];
    const pauseChanges: boolean[] = [];
    const offAudio = sdk.platform.onAudioChange((v: boolean) => audioChanges.push(v));
    const offPause = sdk.platform.onPauseChange((v: boolean) => pauseChanges.push(v));
    assert.equal(sdk.platform.id(), 'mock');

    win.__OM_ADS_TEST__.setAudioEnabled(false);
    assert.equal(sdk.platform.isAudioEnabled(), false);
    assert.equal(win.__OM_AUDIO_GUARD_CTRL__.isMuted(), true);
    win.__OM_ADS_TEST__.setAudioEnabled(true);
    assert.equal(sdk.platform.isAudioEnabled(), true);
    assert.equal(win.__OM_AUDIO_GUARD_CTRL__.isMuted(), false);

    win.__OM_ADS_TEST__.setPaused(true);
    assert.equal(sdk.platform.isPaused(), true);
    assert.equal(sdk.platform.isAudioEnabled(), false);
    win.__OM_ADS_TEST__.reset();
    assert.equal(sdk.platform.isPaused(), false);
    assert.equal(sdk.platform.isAudioEnabled(), true);
    assert.equal(win.__OM_AUDIO_GUARD_CTRL__.isMuted(), false);

    // Visibility change triggers pause/audio change events.
    Object.defineProperty(dom.window.document, 'hidden', { value: true, configurable: true });
    Object.defineProperty(dom.window.document, 'visibilityState', { value: 'hidden', configurable: true });
    dom.window.document.dispatchEvent(new dom.window.Event('visibilitychange'));
    assert.equal(sdk.platform.isPaused(), true);
    assert.equal(sdk.platform.isAudioEnabled(), false);
    Object.defineProperty(dom.window.document, 'hidden', { value: false, configurable: true });
    Object.defineProperty(dom.window.document, 'visibilityState', { value: 'visible', configurable: true });
    dom.window.document.dispatchEvent(new dom.window.Event('visibilitychange'));
    assert.equal(sdk.platform.isPaused(), false);
    assert.equal(sdk.platform.isAudioEnabled(), true);
    offAudio();
    offPause();
    assert.ok(audioChanges.length >= 4);
    assert.ok(pauseChanges.length >= 4);

    // Extended lifecycle methods log cleanly.
    assert.equal(sdk.lifecycle.isReadySent(), false);
    sdk.lifecycle.setLoadingProgress(30);
    sdk.lifecycle.setLoadingProgress(20);
    sdk.lifecycle.ready();
    assert.equal(sdk.lifecycle.isReadySent(), true);
    sdk.lifecycle.levelStart();
    sdk.lifecycle.levelPause();
    sdk.lifecycle.levelResume();
    sdk.lifecycle.levelComplete();
    sdk.lifecycle.levelFail();
    assert.deepEqual(plain(win.__OM_ADS_TEST__.getLifecycle()), [
      'setLoadingProgress:30',
      'ready',
      'levelStart',
      'levelPause',
      'levelResume',
      'levelComplete',
      'levelFail',
    ]);

    // Standard SDK modules are installed alongside mock ads/storage/lifecycle.
    assert.equal(sdk.has('device'), true);
    assert.equal(sdk.has('share'), true);
    assert.equal(sdk.has('ui'), true);
    assert.equal(sdk.has('engagement'), true);
    assert.equal(typeof sdk.device.getViewport, 'function');
  } finally {
    dom.window.close();
  }
});

test('Web Fallback SDK silences ads, wires visibilitychange + AudioGuard, degrades storage in sandbox, and respects existing bridges', async () => {
  const rawHtml = '<!doctype html><html><head><!-- <script data-om-game-sdk-fallback="1"></script> --><title>Share</title></head><body><script src="./app.js"></script></body></html>';
  const once = injectWebFallbackSdkHtml(rawHtml, { gameId: 'sky-hop' }).toString('utf8');
  const twice = injectWebFallbackSdkHtml(once, { gameId: 'sky-hop' }).toString('utf8');
  assert.equal(once, twice, 'injectWebFallbackSdkHtml must be idempotent');
  assert.match(once, /<script data-om-game-sdk-fallback="1">/);
  assert.ok(once.indexOf('<script data-om-game-sdk-fallback="1">') < once.indexOf('./app.js'));

  // 1. Standard browser execution: silent ads, namespaced storage, visibilitychange mute/pause, standard modules.
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
    url: 'https://share.example/game/index.html',
    runScripts: 'dangerously',
    beforeParse(window) {
      Object.defineProperty(window.document, 'hidden', { value: false, configurable: true });
      Object.defineProperty(window.document, 'visibilityState', { value: 'visible', configurable: true });
    },
  });
  try {
    const win = dom.window as unknown as Record<string, any>;
    dom.window.eval(extractScriptBody(buildWebFallbackSdkScript({ gameId: 'sky-hop' })));
    const sdk = win.OpenDesignGameSDK;
    for (const alias of GAME_SDK_ALL_GLOBAL_NAMES) {
      assert.equal(win[alias], sdk);
    }
    const initInfo = await sdk.init();
    assert.equal(initInfo.ok, true);
    assert.equal(initInfo.provider, 'web');
    assert.equal(initInfo.platformId, 'web');

    assert.equal(sdk.ads.provider, 'web');
    assert.equal(sdk.ads.isAvailable('revive'), false);
    assert.equal(sdk.ads.isInterstitialSupported(), false);
    assert.equal(sdk.ads.isRewardedSupported(), false);
    const expectedUnavailable = {
      ok: false,
      rewarded: false,
      status: 'unavailable',
      provider: 'web',
      code: 'AD_PLATFORM_UNSUPPORTED',
    };
    assert.deepEqual(plain(await sdk.ads.showRewarded('revive')), expectedUnavailable);
    assert.deepEqual(plain(await sdk.ads.showInterstitial('stage_clear')), expectedUnavailable);
    assert.deepEqual(plain(await sdk.ads.showBanner('footer')), expectedUnavailable);
    assert.equal(dom.window.document.querySelector('[role="dialog"]'), null, 'Silent fallback must render zero ad modals');
    sdk.ads.hideBanner();
    sdk.ads.trackButtonShown('revive');
    sdk.ads.setPauseHandler({ onPause() {}, onResume() {} });
    const offAd = sdk.ads.onEvent(() => {});
    assert.equal(typeof offAd, 'function');
    offAd();

    await sdk.storage.setJson('save', { best: 99 });
    assert.equal(dom.window.localStorage.getItem('og:sky-hop:save'), '{"best":99}');
    assert.deepEqual(plain(await sdk.storage.getJson('save', { best: 0 })), { best: 99 });

    const seenAudio: boolean[] = [];
    const seenPause: boolean[] = [];
    sdk.platform.onAudioChange((v: boolean) => seenAudio.push(v));
    sdk.platform.onPauseChange((v: boolean) => seenPause.push(v));
    Object.defineProperty(dom.window.document, 'hidden', { value: true, configurable: true });
    Object.defineProperty(dom.window.document, 'visibilityState', { value: 'hidden', configurable: true });
    dom.window.document.dispatchEvent(new dom.window.Event('visibilitychange'));
    assert.equal(sdk.platform.isPaused(), true);
    assert.equal(sdk.platform.isAudioEnabled(), false);
    assert.equal(win.__OM_AUDIO_GUARD_CTRL__.isMuted(), true);
    Object.defineProperty(dom.window.document, 'hidden', { value: false, configurable: true });
    Object.defineProperty(dom.window.document, 'visibilityState', { value: 'visible', configurable: true });
    dom.window.document.dispatchEvent(new dom.window.Event('visibilitychange'));
    assert.equal(sdk.platform.isPaused(), false);
    assert.equal(sdk.platform.isAudioEnabled(), true);
    assert.equal(win.__OM_AUDIO_GUARD_CTRL__.isMuted(), false);
    assert.deepEqual(seenAudio, [false, true]);
    assert.deepEqual(seenPause, [true, false]);

    assert.equal(sdk.has('device'), true);
    assert.equal(sdk.has('share'), true);
    assert.equal(sdk.has('ui'), true);
    assert.equal(sdk.has('engagement'), true);
    assert.equal(typeof sdk.share.canShare, 'function');
    assert.equal(sdk.share.canShare(), false);
    Object.defineProperty(dom.window.navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async () => {} },
    });
    assert.equal(sdk.share.canShare(), true);
    Object.defineProperty(dom.window.navigator, 'clipboard', { configurable: true, value: undefined });
    Object.defineProperty(dom.window.navigator, 'share', { configurable: true, value: async () => {} });
    assert.equal(sdk.share.canShare(), true);
  } finally {
    dom.window.close();
  }

  // 2. Sandboxed iframe without allow-same-origin: throwing localStorage degrades to in-memory without errors.
  const sandboxDom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
    runScripts: 'dangerously',
    beforeParse(window) {
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        get() { throw new Error('SecurityError: sandboxed origin'); },
      });
    },
  });
  try {
    const win = sandboxDom.window as unknown as Record<string, any>;
    sandboxDom.window.eval(extractScriptBody(buildWebFallbackSdkScript({ gameId: 'sandbox-game' })));
    assert.equal(win.OpenDesignGameSDK.storage.provider, 'memory');
    assert.deepEqual(plain(await win.OpenDesignGameSDK.storage.setJson('best', 55)), { ok: true, provider: 'memory' });
    assert.equal(await win.OpenDesignGameSDK.storage.getJson('best', 0), 55);
  } finally {
    sandboxDom.window.close();
  }

  // 3. Never overwrites pre-installed host bridges or non-'web' ads adapters.
  for (const setup of [
    (w: Record<string, any>) => { w.__omPlaygamaBridgeInstalled = true; w.OpenDesignGameSDK = { ads: { provider: 'playgama' } }; },
    (w: Record<string, any>) => { w.__omGameAdsMockInstalled = true; w.OpenDesignGameSDK = { ads: { provider: 'mock' } }; },
    (w: Record<string, any>) => { w.__omOpenPaaSAdsBridgeInstalled = true; w.OpenDesignGameSDK = { ads: { provider: 'openpaas' } }; },
    (w: Record<string, any>) => { w.OpenDesignGameSDK = { ads: { provider: 'custom-portal' } }; },
  ]) {
    const hostDom = new JSDOM('<!doctype html><html><head></head><body></body></html>', { runScripts: 'dangerously' });
    try {
      const win = hostDom.window as unknown as Record<string, any>;
      setup(win);
      const original = win.OpenDesignGameSDK;
      hostDom.window.eval(extractScriptBody(buildWebFallbackSdkScript({ gameId: 'hosted' })));
      assert.equal(win.OpenDesignGameSDK, original);
      assert.equal(win.__omWebFallbackSdkInstalled, undefined);
    } finally {
      hostDom.window.close();
    }
  }

  // 4. Studio preview mock exposes share.canShare() matching navigator capabilities.
  const previewDom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
    url: 'http://127.0.0.1:4100/api/games/share-check/play/index.html',
    runScripts: 'dangerously',
  });
  try {
    const win = previewDom.window as unknown as Record<string, any>;
    previewDom.window.eval(extractScriptBody(buildGameAdsMockScript({ gameId: 'share-check' })));
    assert.equal(typeof win.OpenDesignGameSDK.share.canShare, 'function');
    assert.equal(win.OpenDesignGameSDK.share.canShare(), false);
    Object.defineProperty(previewDom.window.navigator, 'share', {
      configurable: true,
      value: async () => {},
    });
    assert.equal(win.OpenDesignGameSDK.share.canShare(), true);
  } finally {
    previewDom.window.close();
  }
});
