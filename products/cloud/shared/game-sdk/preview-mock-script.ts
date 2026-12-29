/**
 * Studio local preview HTML injector for `@opengame/sdk` `MockAdapter`.
 * - Hard-locks Studio preview and headless playtests to the local Mock adapter (zero external
 *   ad requests, zero CSP relaxation).
 * - Mounts `window.OpenDesignGameSDK` plus compatibility aliases (`OpenGameSDK`, `GameBridge`,
 *   `OpenGamePlaygama`) from `GAME_SDK_CONFIG`.
 * - Supports `?adsMock=rewarded|dismissed|unavailable|error|interactive`, `?adsMockDelay=<ms>`,
 *   `window.__OM_ADS_TEST__` programmatic fault injection, and a solid opaque 3-second
 *   interactive simulated ad modal for human QA in Studio preview.
 * - Without an explicit `?adsMock=` value, automated browsers (`navigator.webdriver === true`)
 *   default to `rewarded` with a 0ms delay so headless playtests never wait on an unclickable
 *   modal, while human previews keep the 3000ms interactive modal.
 * - Composes cleanly with Studio's `AudioGuard` via `window.__OM_AUDIO_GUARD_CTRL__`.
 */
import type { GameAdPlacement } from '../../packages/opengame-sdk/src/modules/ads/types.ts';
import {
  buildInstallSdkGlobalsSnippet,
  buildReadOrInitSdkGlobalSnippet,
  buildStandardSdkModulesSnippet,
  findFirstExecutableHtmlAnchor,
} from '../../packages/opengame-sdk/src/bridges/common.ts';

export interface PreviewAdsMockOptions {
  placements?: readonly GameAdPlacement[];
  gameId?: string;
}

function resolvePreviewStoragePrefix(gameId?: string): string {
  if (typeof gameId !== 'string') return 'og_preview:';
  const safe = gameId.trim().replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 64);
  return safe ? `og_preview:${safe}:` : 'og_preview:';
}

function safeInlineJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function injectHeadScriptHtml(rawHtml: Buffer | string, script: string): Buffer {
  const buf = Buffer.isBuffer(rawHtml) ? rawHtml : Buffer.from(rawHtml, 'utf8');
  const html = buf.toString('utf8');
  // Anchor on active tags only, so tag-looking text inside comments or inline script strings
  // (for example a game's own HTML template literals) can never receive the mock script.
  const anchors = [
    /<head\b[^>]*>/i,
    /<body\b[^>]*>/i,
    /<html\b[^>]*>/i,
    /^\s*<!doctype[^>]*>/i,
  ];
  for (const anchor of anchors) {
    const pos = findFirstExecutableHtmlAnchor(html, anchor);
    if (!pos) continue;
    const cut = pos.index + pos.length;
    return Buffer.from(`${html.slice(0, cut)}\n${script}${html.slice(cut)}`, 'utf8');
  }
  return Buffer.from(`${script}\n${html}`, 'utf8');
}

export function buildGameAdsMockScript(options: PreviewAdsMockOptions = {}): string {
  const placementsJson = safeInlineJson(options.placements ?? []);
  const storagePrefix = resolvePreviewStoragePrefix(options.gameId);
  const storagePrefixJson = safeInlineJson(storagePrefix);
  const readExistingSnippet = buildReadOrInitSdkGlobalSnippet('root', 'existingBridge');
  const installGlobalsSnippet = buildInstallSdkGlobalsSnippet('root', 'existingBridge');
  const standardModulesSnippet = buildStandardSdkModulesSnippet('web', {
    namespace: storagePrefix,
    preserveExisting: true,
    analytics: {
      transport: 'mock',
      gameId: options.gameId,
      channel: 'preview',
      environment: 'test',
      exposeTestHook: true,
    },
  });

  return `<script data-om-game-ads-mock="1">
(function(){
  var root = typeof globalThis !== 'undefined' ? globalThis : window;
  if (root.__omGameAdsMockInstalled) return;
  root.__omGameAdsMockInstalled = true;

  var VALID_MODES = { interactive: 1, rewarded: 1, dismissed: 1, unavailable: 1, error: 1 };
  var PLACEMENTS = ${placementsJson};
  var placementById = Object.create(null);
  for (var pi = 0; pi < PLACEMENTS.length; pi++) {
    if (PLACEMENTS[pi] && PLACEMENTS[pi].id) placementById[PLACEMENTS[pi].id] = PLACEMENTS[pi];
  }

  function readParam(key) {
    try {
      var search = window.location && typeof window.location.search === 'string' ? window.location.search : '';
      if (!search) return null;
      if (typeof URLSearchParams === 'function') return new URLSearchParams(search).get(key);
    } catch (_) {}
    return null;
  }

  function isAutomatedBrowser() {
    try {
      return Boolean(window.navigator && window.navigator.webdriver === true);
    } catch (_) {
      return false;
    }
  }

  var qMode = (readParam('adsMock') || '').trim().toLowerCase();
  var explicitMode = VALID_MODES[qMode] ? qMode : null;
  // Automated browsers default to a non-interactive rewarded result because a headless playtest
  // can never click the interactive modal; an explicit ?adsMock= value always wins.
  var initialMode = explicitMode || (isAutomatedBrowser() ? 'rewarded' : 'interactive');
  var qDelayRaw = readParam('adsMockDelay');
  var qDelay = qDelayRaw !== null && qDelayRaw !== '' && Number.isFinite(Number(qDelayRaw)) && Number(qDelayRaw) >= 0
    ? Math.min(10000, Math.round(Number(qDelayRaw)))
    : null;
  var initialDelayMs = qDelay !== null ? qDelay : (initialMode === 'interactive' ? 3000 : 0);

  var mode = initialMode;
  var delayMs = initialDelayMs;
  var queue = [];
  var history = [];
  var lifecycleLog = [];
  var listeners = new Set();
  var lastInterstitialAt = Object.create(null);
  var globalPauseHandler = null;
  var activeFlight = false;
  var flightGen = 0;
  var activeFlightAbort = null;
  var firstFrameReported = false;
  var readyReported = false;
  var gameplayActive = false;
  var lastLoadingProgress = -1;
  var activeBannerEl = null;
  var activeBannerPlacement = null;
  var mockAudioEnabled = true;
  var mockPaused = false;
  var visibilityHidden = Boolean(document && (document.hidden === true || document.visibilityState === 'hidden'));
  var audioListeners = new Set();
  var pauseListeners = new Set();

  function readLanguage() {
    try {
      return window.navigator && window.navigator.language ? String(window.navigator.language).slice(0, 2) : 'en';
    } catch (_) {
      return 'en';
    }
  }

  function effectivePaused() {
    return Boolean(mockPaused || visibilityHidden || activeFlight);
  }

  function effectiveAudioEnabled() {
    return Boolean(mockAudioEnabled && !mockPaused && !visibilityHidden && !activeFlight);
  }

  var lastNotifiedAudio = effectiveAudioEnabled();
  var lastNotifiedPaused = effectivePaused();

  function syncPlatformNotifications() {
    var nextPaused = effectivePaused();
    var nextAudio = effectiveAudioEnabled();
    if (nextAudio !== lastNotifiedAudio) {
      lastNotifiedAudio = nextAudio;
      audioListeners.forEach(function(fn) { try { fn(nextAudio); } catch (_) {} });
    }
    if (nextPaused !== lastNotifiedPaused) {
      lastNotifiedPaused = nextPaused;
      pauseListeners.forEach(function(fn) { try { fn(nextPaused); } catch (_) {} });
    }
  }

  if (document && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', function() {
      var nextHidden = Boolean(document.hidden === true || document.visibilityState === 'hidden');
      if (nextHidden === visibilityHidden) return;
      visibilityHidden = nextHidden;
      syncPlatformNotifications();
    });
  }

  function emit(type, placement, kind, extra) {
    var payload = {
      type: type,
      placement: placement,
      kind: kind,
      provider: 'mock',
      timestamp: Date.now()
    };
    if (extra) {
      if (extra.code) payload.code = extra.code;
      if (typeof extra.durationMs === 'number') payload.durationMs = extra.durationMs;
    }
    listeners.forEach(function(fn) {
      try { fn(payload); } catch (_) {}
    });
  }

  function getAudioCtrl() {
    var ctrl = window.__OM_AUDIO_GUARD_CTRL__;
    return ctrl && typeof ctrl.acquireMute === 'function' && typeof ctrl.releaseMute === 'function' ? ctrl : null;
  }

  function normalizeMockResult(raw, kind) {
    var provider = raw && typeof raw.provider === 'string' && raw.provider ? raw.provider : 'mock';
    var rawStatus = raw && typeof raw.status === 'string' ? raw.status : 'error';
    var rawCode = raw && typeof raw.code === 'string' && raw.code ? raw.code : undefined;
    if (kind === 'rewarded') {
      var granted = rawStatus === 'rewarded' && raw.rewarded !== false && raw.ok !== false;
      if (granted) return { ok: true, rewarded: true, status: 'rewarded', provider: provider };
      var rStatus = rawStatus === 'rewarded' || rawStatus === 'completed' ? 'dismissed' : rawStatus;
      var rCode = rawCode || (rStatus === 'unavailable' ? 'MOCK_UNAVAILABLE' : rStatus === 'error' ? 'MOCK_ERROR' : undefined);
      var rOut = { ok: false, rewarded: false, status: rStatus, provider: provider };
      if (rCode) rOut.code = rCode;
      return rOut;
    }
    var completed = (rawStatus === 'completed' || rawStatus === 'rewarded') && raw.ok !== false;
    if (completed) return { ok: true, rewarded: false, status: 'completed', provider: provider };
    var oStatus = rawStatus === 'rewarded' || rawStatus === 'completed' ? 'dismissed' : rawStatus;
    var oCode = rawCode || (oStatus === 'unavailable' ? 'MOCK_UNAVAILABLE' : oStatus === 'error' ? 'MOCK_ERROR' : undefined);
    var oOut = { ok: false, rewarded: false, status: oStatus, provider: provider };
    if (oCode) oOut.code = oCode;
    return oOut;
  }

  function buildResult(status, kind, code) {
    return normalizeMockResult({ status: status, code: code, provider: 'mock' }, kind);
  }

  function peekOverride(placement) {
    for (var i = 0; i < queue.length; i++) {
      if (!queue[i].placement || queue[i].placement === placement) return queue[i];
    }
    return null;
  }

  function consumeOverride(placement) {
    for (var i = 0; i < queue.length; i++) {
      if (!queue[i].placement || queue[i].placement === placement) return queue.splice(i, 1)[0];
    }
    return null;
  }

  function showInteractiveModal(placement, kind, durationMs, registerCancel) {
    if (!document || !document.body || typeof document.createElement !== 'function') {
      return Promise.resolve(kind === 'rewarded' ? 'rewarded' : 'completed');
    }
    return new Promise(function(resolve) {
      var settled = false;
      var tickTimer = null;
      var totalMs = Math.max(0, durationMs);
      var remainingMs = totalMs;
      var isRewarded = kind === 'rewarded';
      var reducedMotion = false;
      try {
        reducedMotion = Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      } catch (_) {}

      var overlay = document.createElement('div');
      overlay.setAttribute('data-om-ads-mock-modal', '1');
      overlay.setAttribute('data-om-preview-ui', '1');
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');
      overlay.setAttribute('aria-label', isRewarded ? 'Simulated Rewarded Ad' : 'Simulated Interstitial Ad');
      overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483646;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(12,14,18,0.72);font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;';

      var card = document.createElement('div');
      card.setAttribute('data-om-preview-ui', '1');
      card.style.cssText = 'width:min(340px,100%);border-radius:16px;padding:20px;background:#181a20;color:#f5f7fa;box-shadow:0 16px 40px rgba(0,0,0,0.45);display:flex;flex-direction:column;gap:14px;box-sizing:border-box;';

      var badgeRow = document.createElement('div');
      badgeRow.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;color:#a5b0c2;';
      var badge = document.createElement('span');
      badge.textContent = isRewarded ? 'SIMULATED REWARDED AD' : 'SIMULATED INTERSTITIAL AD';
      badge.style.cssText = 'font-weight:700;letter-spacing:0.04em;color:#f5f7fa;background:#262a35;padding:4px 8px;border-radius:999px;';
      var slotTag = document.createElement('span');
      slotTag.textContent = placement + ' · mock';
      slotTag.style.cssText = 'font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:#a5b0c2;';
      badgeRow.appendChild(badge);
      badgeRow.appendChild(slotTag);

      var title = document.createElement('div');
      title.style.cssText = 'font-size:16px;font-weight:700;line-height:1.35;';
      var metaLabel = placementById[placement] && placementById[placement].label ? placementById[placement].label : placement;
      title.textContent = 'Preview Mock · ' + metaLabel;

      var statusText = document.createElement('div');
      statusText.setAttribute('data-om-ads-mock-countdown', '1');
      statusText.style.cssText = 'font-size:13px;color:#c2cbd9;line-height:1.45;';

      var barTrack = document.createElement('div');
      barTrack.style.cssText = 'width:100%;height:6px;border-radius:999px;background:#262a35;overflow:hidden;';
      var barFill = document.createElement('div');
      barFill.style.cssText = 'height:100%;width:0%;background:#3b82f6;' + (reducedMotion ? '' : 'transition:width 100ms linear;');
      barTrack.appendChild(barFill);

      var actions = document.createElement('div');
      actions.style.cssText = 'display:flex;flex-direction:column;gap:8px;margin-top:4px;';

      var claimBtn = document.createElement('button');
      claimBtn.type = 'button';
      claimBtn.setAttribute('data-om-ads-action', 'rewarded');
      claimBtn.style.cssText = 'width:100%;height:38px;border:0;border-radius:10px;font-size:13px;font-weight:600;cursor:pointer;background:#3b82f6;color:#ffffff;';

      var secondaryRow = document.createElement('div');
      secondaryRow.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:8px;';

      var dismissBtn = document.createElement('button');
      dismissBtn.type = 'button';
      dismissBtn.setAttribute('data-om-ads-action', 'dismissed');
      dismissBtn.textContent = 'Close Early';
      dismissBtn.style.cssText = 'height:34px;border:0;border-radius:10px;font-size:12px;font-weight:600;cursor:pointer;background:#262a35;color:#e5eaf2;';

      var unavailBtn = document.createElement('button');
      unavailBtn.type = 'button';
      unavailBtn.setAttribute('data-om-ads-action', 'unavailable');
      unavailBtn.textContent = 'Simulate No Fill';
      unavailBtn.style.cssText = 'height:34px;border:0;border-radius:10px;font-size:12px;font-weight:600;cursor:pointer;background:#262a35;color:#f5b4b4;';

      secondaryRow.appendChild(dismissBtn);
      secondaryRow.appendChild(unavailBtn);
      actions.appendChild(claimBtn);
      actions.appendChild(secondaryRow);

      card.appendChild(badgeRow);
      card.appendChild(title);
      card.appendChild(statusText);
      card.appendChild(barTrack);
      card.appendChild(actions);
      overlay.appendChild(card);

      function finish(status) {
        if (settled) return;
        settled = true;
        if (tickTimer !== null) {
          clearInterval(tickTimer);
          tickTimer = null;
        }
        try { overlay.remove(); } catch (_) {}
        resolve(status);
      }

      if (typeof registerCancel === 'function') {
        registerCancel(function() { finish('dismissed'); });
      }

      function renderCountdown() {
        var secs = Math.ceil(remainingMs / 1000);
        var pct = totalMs <= 0 ? 100 : Math.min(100, Math.round(((totalMs - remainingMs) / totalMs) * 100));
        barFill.style.width = pct + '%';
        if (remainingMs <= 0) {
          claimBtn.disabled = false;
          claimBtn.style.opacity = '1';
          claimBtn.style.cursor = 'pointer';
          claimBtn.textContent = isRewarded ? 'Claim Reward & Continue' : 'Continue';
          statusText.textContent = isRewarded
            ? 'Mock ad finished. Click Claim Reward to grant reward (res.rewarded === true).'
            : 'Mock interstitial finished. Click Continue to resume gameplay.';
        } else {
          claimBtn.disabled = true;
          claimBtn.style.opacity = '0.55';
          claimBtn.style.cursor = 'not-allowed';
          claimBtn.textContent = (isRewarded ? 'Reward ready in ' : 'Continue in ') + secs + 's...';
          statusText.textContent = 'Studio local preview is locked to MockAdapter (zero real ad requests).';
        }
      }

      claimBtn.addEventListener('click', function() {
        if (claimBtn.disabled) return;
        finish(isRewarded ? 'rewarded' : 'completed');
      });
      dismissBtn.addEventListener('click', function() { finish('dismissed'); });
      unavailBtn.addEventListener('click', function() { finish('unavailable'); });

      renderCountdown();
      document.body.appendChild(overlay);

      var started = Date.now();
      tickTimer = setInterval(function() {
        if (!overlay.isConnected) {
          finish('dismissed');
          return;
        }
        if (remainingMs > 0) {
          remainingMs = Math.max(0, totalMs - (Date.now() - started));
          renderCountdown();
        }
      }, 100);
    });
  }

  function runFullscreen(kind, rawPlacement, hooks) {
    if (typeof rawPlacement !== 'string' || !rawPlacement.trim()) {
      var invalid = { ok: false, rewarded: false, status: 'error', provider: 'mock', code: 'INVALID_PLACEMENT' };
      emit('error', String(rawPlacement || ''), kind, { code: invalid.code });
      return Promise.resolve(invalid);
    }
    var placement = rawPlacement.trim();
    if (activeFlight) {
      var busy = { ok: false, rewarded: false, status: 'busy', provider: 'mock' };
      emit('busy', placement, kind);
      return Promise.resolve(busy);
    }
    if (kind === 'interstitial') {
      var declared = placementById[placement];
      var minSec = declared && typeof declared.minIntervalSec === 'number' && declared.minIntervalSec > 0 ? declared.minIntervalSec : 0;
      if (minSec > 0 && lastInterstitialAt[placement] && Date.now() - lastInterstitialAt[placement] < minSec * 1000) {
        var cooled = { ok: false, rewarded: false, status: 'cooldown', provider: 'mock' };
        emit('cooldown', placement, kind);
        return Promise.resolve(cooled);
      }
    }

    activeFlight = true;
    var myGen = ++flightGen;
    var startedAt = Date.now();
    var settled = false;
    var pendingTimer = null;
    var cancelModal = null;
    var resolveFlight = null;

    emit('request', placement, kind);
    var audio = getAudioCtrl();
    var muted = false;
    var capturedGlobal = globalPauseHandler;
    if (audio) {
      try { audio.acquireMute('ads'); muted = true; } catch (_) { muted = false; }
    }
    syncPlatformNotifications();
    emit('pause', placement, kind);
    try { if (capturedGlobal && capturedGlobal.onPause) capturedGlobal.onPause(); } catch (_) {}
    try { if (hooks && hooks.onPause) hooks.onPause(); } catch (_) {}

    function cleanup() {
      if (muted) {
        muted = false;
        var a = getAudioCtrl();
        if (a) { try { a.releaseMute('ads'); } catch (_) {} }
      }
      activeFlight = false;
      syncPlatformNotifications();
      emit('resume', placement, kind);
      try { if (hooks && hooks.onResume) hooks.onResume(); } catch (_) {}
      try { if (capturedGlobal && capturedGlobal.onResume) capturedGlobal.onResume(); } catch (_) {}
    }

    function finalize(result, recordOutcome) {
      if (settled) return result;
      settled = true;
      if (pendingTimer !== null) {
        clearTimeout(pendingTimer);
        pendingTimer = null;
      }
      if (activeFlightAbort === abortFlight) {
        activeFlightAbort = null;
      }
      var normalized = normalizeMockResult(result, kind);
      if (recordOutcome !== false && myGen === flightGen) {
        if (kind === 'interstitial' && normalized.status === 'completed') {
          lastInterstitialAt[placement] = Date.now();
        }
        history.push({ placement: placement, kind: kind, result: Object.assign({}, normalized), timestamp: Date.now() });
        emit(normalized.status, placement, kind, { code: normalized.code, durationMs: Math.max(0, Date.now() - startedAt) });
      }
      cleanup();
      if (resolveFlight) {
        var r = resolveFlight;
        resolveFlight = null;
        r(normalized);
      }
      return normalized;
    }

    function abortFlight() {
      if (cancelModal) {
        var c = cancelModal;
        cancelModal = null;
        try { c(); } catch (_) {}
      }
      finalize({ ok: false, rewarded: false, status: 'dismissed', provider: 'mock', code: 'MOCK_RESET' }, false);
    }

    activeFlightAbort = abortFlight;

    return new Promise(function(resolve) {
      resolveFlight = resolve;
      var queued = consumeOverride(placement);
      if (queued) {
        if (queued.result.status !== 'unavailable' && queued.result.status !== 'error') {
          emit('impression', placement, kind);
        }
        var runQueued = function() {
          finalize(queued.result, true);
        };
        if (delayMs > 0) pendingTimer = setTimeout(runQueued, delayMs);
        else runQueued();
        return;
      }

      if (mode === 'unavailable') {
        finalize(buildResult('unavailable', kind, 'MOCK_UNAVAILABLE'), true);
        return;
      }
      if (mode === 'error') {
        finalize(buildResult('error', kind, 'MOCK_ERROR'), true);
        return;
      }

      emit('impression', placement, kind);
      if (mode === 'interactive') {
        showInteractiveModal(placement, kind, delayMs, function(fn) { cancelModal = fn; }).then(function(chosen) {
          finalize(buildResult(chosen, kind), true);
        });
        return;
      }
      var done = function() {
        var status = mode === 'dismissed' ? 'dismissed' : (kind === 'rewarded' ? 'rewarded' : 'completed');
        finalize(buildResult(status, kind), true);
      };
      if (delayMs > 0) pendingTimer = setTimeout(done, delayMs);
      else done();
    });
  }

  var adsApi = {
    get provider() { return 'mock'; },
    showRewarded: function(placement, hooks) { return runFullscreen('rewarded', placement, hooks); },
    showInterstitial: function(placement, hooks) { return runFullscreen('interstitial', placement, hooks); },
    isAvailable: function(placement) {
      if (typeof placement !== 'string' || !placement.trim()) return false;
      var next = peekOverride(placement.trim());
      if (next) return next.result.status !== 'unavailable';
      return mode !== 'unavailable';
    },
    showBanner: function(placement, options) {
      if (typeof placement !== 'string' || !placement.trim()) {
        var invalid = { ok: false, rewarded: false, status: 'error', provider: 'mock', code: 'INVALID_PLACEMENT' };
        emit('error', String(placement || ''), 'banner', { code: invalid.code });
        return Promise.resolve(invalid);
      }
      var clean = placement.trim();
      emit('request', clean, 'banner');
      var queued = consumeOverride(clean);
      var bannerResult;
      if (queued) {
        bannerResult = normalizeMockResult(queued.result, 'banner');
      } else if (mode === 'unavailable') {
        bannerResult = buildResult('unavailable', 'banner', 'MOCK_UNAVAILABLE');
      } else if (mode === 'error') {
        bannerResult = buildResult('error', 'banner', 'MOCK_ERROR');
      } else {
        bannerResult = buildResult('completed', 'banner');
      }
      if (!bannerResult.ok) {
        history.push({ placement: clean, kind: 'banner', result: Object.assign({}, bannerResult), timestamp: Date.now() });
        emit(bannerResult.status, clean, 'banner', { code: bannerResult.code });
        return Promise.resolve(bannerResult);
      }
      if (document && document.body && typeof document.createElement === 'function') {
        if (activeBannerEl) { try { activeBannerEl.remove(); } catch (_) {} }
        var el = document.createElement('div');
        el.setAttribute('data-om-ads-mock-banner', clean);
        el.setAttribute('data-om-preview-ui', '1');
        var pos = options && options.position === 'top' ? 'top:0;' : 'bottom:0;';
        el.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);' + pos + 'z-index:2147483645;width:min(320px,100%);height:48px;background:#181a20;color:#c2cbd9;font:600 12px/48px system-ui,sans-serif;text-align:center;';
        el.textContent = 'Simulated Banner Ad · ' + clean;
        document.body.appendChild(el);
        activeBannerEl = el;
        activeBannerPlacement = clean;
      }
      emit('impression', clean, 'banner');
      history.push({ placement: clean, kind: 'banner', result: Object.assign({}, bannerResult), timestamp: Date.now() });
      emit('completed', clean, 'banner');
      return Promise.resolve(bannerResult);
    },
    hideBanner: function(placement) {
      if (typeof placement === 'string' && placement.trim() && activeBannerPlacement && placement.trim() !== activeBannerPlacement) {
        return;
      }
      if (activeBannerEl) {
        try { activeBannerEl.remove(); } catch (_) {}
        activeBannerEl = null;
      }
      activeBannerPlacement = null;
    },
    setPauseHandler: function(handler) {
      globalPauseHandler = handler && typeof handler === 'object' ? Object.assign({}, handler) : null;
    },
    trackButtonShown: function(placement, kind) {
      if (typeof placement === 'string' && placement.trim()) {
        emit('button_shown', placement.trim(), kind || 'rewarded');
      }
    },
    onEvent: function(listener) {
      if (typeof listener !== 'function') return function() {};
      listeners.add(listener);
      return function() { listeners.delete(listener); };
    }
  };

  var lifecycleApi = {
    firstFrameReady: function() {
      if (firstFrameReported) return;
      firstFrameReported = true;
      lifecycleLog.push('firstFrameReady');
    },
    setLoadingProgress: function(percent) {
      var n = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
      if (n <= lastLoadingProgress) return;
      lastLoadingProgress = n;
      lifecycleLog.push('setLoadingProgress:' + n);
    },
    isReadySent: function() {
      return readyReported;
    },
    ready: function() {
      if (readyReported) return;
      readyReported = true;
      lifecycleLog.push('ready');
    },
    gameplayStart: function() {
      if (gameplayActive) return;
      gameplayActive = true;
      lifecycleLog.push('gameplayStart');
    },
    gameplayStop: function() {
      if (!gameplayActive) return;
      gameplayActive = false;
      lifecycleLog.push('gameplayStop');
    },
    levelStart: function() {
      lifecycleLog.push('levelStart');
    },
    levelComplete: function() {
      lifecycleLog.push('levelComplete');
    },
    levelFail: function() {
      lifecycleLog.push('levelFail');
    },
    levelPause: function() {
      lifecycleLog.push('levelPause');
    },
    levelResume: function() {
      lifecycleLog.push('levelResume');
    }
  };

  var platformApi = {
    id: function() { return 'mock'; },
    language: readLanguage,
    isAudioEnabled: effectiveAudioEnabled,
    isPaused: effectivePaused,
    isExternalCallsSupported: function() { return false; },
    isExternalLinksAllowed: function() { return false; },
    onAudioChange: function(listener) {
      if (typeof listener !== 'function') return function() {};
      audioListeners.add(listener);
      return function() { audioListeners.delete(listener); };
    },
    onPauseChange: function(listener) {
      if (typeof listener !== 'function') return function() {};
      pauseListeners.add(listener);
      return function() { pauseListeners.delete(listener); };
    }
  };

  function initMockSdk() {
    return Promise.resolve({
      ok: true,
      provider: 'mock',
      platformId: 'mock',
      language: readLanguage(),
      isAudioEnabled: effectiveAudioEnabled(),
      isPaused: effectivePaused()
    });
  }

  window.__OM_ADS_TEST__ = {
    setMode: function(nextMode) { if (VALID_MODES[nextMode]) mode = nextMode; },
    getMode: function() { return mode; },
    setDelayMs: function(ms) { if (Number.isFinite(ms) && ms >= 0) delayMs = Math.min(10000, Math.round(ms)); },
    setNextResult: function(result, placement) {
      if (!result || typeof result !== 'object') return;
      queue.push({ placement: typeof placement === 'string' && placement.trim() ? placement.trim() : undefined, result: Object.assign({}, result) });
    },
    clearNextResults: function() { queue.length = 0; },
    setAudioEnabled: function(enabled) {
      var next = Boolean(enabled);
      if (next === mockAudioEnabled) return;
      mockAudioEnabled = next;
      var ctrl = getAudioCtrl();
      if (ctrl) {
        try {
          if (!next) ctrl.acquireMute('mock_platform_audio');
          else ctrl.releaseMute('mock_platform_audio');
        } catch (_) {}
      }
      syncPlatformNotifications();
    },
    setPaused: function(paused) {
      var next = Boolean(paused);
      if (next === mockPaused) return;
      mockPaused = next;
      var ctrl = getAudioCtrl();
      if (ctrl) {
        try {
          if (next) ctrl.acquireMute('mock_platform_pause');
          else ctrl.releaseMute('mock_platform_pause');
        } catch (_) {}
      }
      syncPlatformNotifications();
    },
    getHistory: function() { return history.map(function(item) { return { placement: item.placement, kind: item.kind, result: Object.assign({}, item.result), timestamp: item.timestamp }; }); },
    getLifecycle: function() { return lifecycleLog.slice(); },
    reset: function() {
      flightGen += 1;
      if (activeFlightAbort) {
        var abort = activeFlightAbort;
        activeFlightAbort = null;
        try { abort(); } catch (_) {}
      }
      adsApi.hideBanner();
      var ctrl = getAudioCtrl();
      if (!mockAudioEnabled) {
        mockAudioEnabled = true;
        if (ctrl) { try { ctrl.releaseMute('mock_platform_audio'); } catch (_) {} }
      }
      if (mockPaused) {
        mockPaused = false;
        if (ctrl) { try { ctrl.releaseMute('mock_platform_pause'); } catch (_) {} }
      }
      visibilityHidden = Boolean(document && (document.hidden === true || document.visibilityState === 'hidden'));
      syncPlatformNotifications();
      mode = initialMode;
      delayMs = initialDelayMs;
      queue.length = 0;
      history.length = 0;
      lifecycleLog.length = 0;
      lastInterstitialAt = Object.create(null);
      firstFrameReported = false;
      readyReported = false;
      gameplayActive = false;
      lastLoadingProgress = -1;
      if (root.__OM_ANALYTICS_TEST__ && typeof root.__OM_ANALYTICS_TEST__.reset === 'function') {
        try { root.__OM_ANALYTICS_TEST__.reset(); } catch (_) {}
      }
    }
  };

  var STORAGE_PREFIX = ${storagePrefixJson};
  var memoryStorage = Object.create(null);

  function getWebStorage() {
    try {
      if (!window.localStorage) return null;
      var probe = STORAGE_PREFIX + '__probe__';
      window.localStorage.setItem(probe, '1');
      window.localStorage.removeItem(probe);
      return window.localStorage;
    } catch (_) {
      return null;
    }
  }

  var storageApi = {
    get provider() { return 'mock'; },
    get: function(key) {
      var k = String(key || '');
      if (!k) return Promise.resolve(null);
      var ls = getWebStorage();
      if (ls) {
        try {
          var v = ls.getItem(STORAGE_PREFIX + k);
          return Promise.resolve(v === null || v === undefined ? null : String(v));
        } catch (_) {}
      }
      return Promise.resolve(Object.prototype.hasOwnProperty.call(memoryStorage, k) ? String(memoryStorage[k]) : null);
    },
    set: function(key, value) {
      var k = String(key || '');
      if (!k) return Promise.resolve({ ok: false, provider: 'mock', error: 'Storage key must be non-empty' });
      var str = String(value);
      memoryStorage[k] = str;
      var ls = getWebStorage();
      if (ls) {
        try { ls.setItem(STORAGE_PREFIX + k, str); } catch (_) {}
      }
      return Promise.resolve({ ok: true, provider: 'mock' });
    },
    remove: function(key) {
      var k = String(key || '');
      if (!k) return Promise.resolve({ ok: true, provider: 'mock' });
      delete memoryStorage[k];
      var ls = getWebStorage();
      if (ls) {
        try { ls.removeItem(STORAGE_PREFIX + k); } catch (_) {}
      }
      return Promise.resolve({ ok: true, provider: 'mock' });
    },
    clear: function() {
      memoryStorage = Object.create(null);
      var ls = getWebStorage();
      if (ls) {
        try {
          var toRemove = [];
          for (var i = 0; i < ls.length; i++) {
            var full = ls.key(i);
            if (typeof full === 'string' && full.indexOf(STORAGE_PREFIX) === 0) toRemove.push(full);
          }
          for (var j = 0; j < toRemove.length; j++) ls.removeItem(toRemove[j]);
        } catch (_) {}
      }
      return Promise.resolve({ ok: true, provider: 'mock' });
    },
    getJson: function(key, fallback) {
      return storageApi.get(key).then(function(raw) {
        if (raw === null) return fallback === undefined ? null : fallback;
        try { return JSON.parse(raw); } catch (_) { return fallback === undefined ? null : fallback; }
      });
    },
    setJson: function(key, value) {
      if (value === undefined) return storageApi.remove(key);
      try {
        return storageApi.set(key, JSON.stringify(value));
      } catch (err) {
        return Promise.resolve({ ok: false, provider: 'mock', error: err && err.message ? err.message : String(err) });
      }
    }
  };

  ${readExistingSnippet}
  var hasExternalLifecycle = existingBridge.lifecycle
    && typeof existingBridge.lifecycle.ready === 'function'
    && typeof existingBridge.lifecycle.gameplayStart === 'function'
    && typeof existingBridge.lifecycle.gameplayStop === 'function';
  if (!existingBridge.env) {
    existingBridge.env = Object.freeze({
      mode: 'preview',
      host: 'web',
      hasDom: Boolean(window.document && typeof window.document.createElement === 'function')
    });
  }
  if (typeof existingBridge.init !== 'function') existingBridge.init = initMockSdk;
  if (!(existingBridge.platform && typeof existingBridge.platform === 'object')) existingBridge.platform = platformApi;
  existingBridge.ads = adsApi;
  if (!existingBridge.storage) existingBridge.storage = storageApi;
  if (!hasExternalLifecycle) {
    existingBridge.lifecycle = lifecycleApi;
  } else {
    var optionalLifecycleMethods = [
      'firstFrameReady',
      'setLoadingProgress',
      'isReadySent',
      'levelStart',
      'levelComplete',
      'levelFail',
      'levelPause',
      'levelResume'
    ];
    for (var li = 0; li < optionalLifecycleMethods.length; li++) {
      var methodName = optionalLifecycleMethods[li];
      if (typeof existingBridge.lifecycle[methodName] !== 'function') {
        existingBridge.lifecycle[methodName] = lifecycleApi[methodName];
      }
    }
  }
  ${installGlobalsSnippet}
${standardModulesSnippet}
})();
</script>`;
}

export function injectGameAdsMockHtml(rawHtml: Buffer | string, options: PreviewAdsMockOptions = {}): Buffer {
  return injectHeadScriptHtml(rawHtml, buildGameAdsMockScript(options));
}
