/**
 * Standalone ES5-safe MiniGame SDK bridge generator for WeChat (`wx`) and Douyin (`tt`)
 * Studio exports (`opengame-minigame-bridge.js` + `publish/ads-config.json`).
 *
 * - Runs cleanly in both pure `GameGlobal` MiniGame runtimes (zero `window`/`document`)
 *   and HTML5 / WebView bundles (`index.html`).
 * - Installs `OpenDesignGameSDK` + compatibility aliases (`OpenGameSDK`, `GameBridge`,
 *   `OpenGamePlaygama`) across `GameGlobal`, `globalThis`, and `window` without overwriting
 *   an already-installed host bridge (Host-First).
 * - Implements single-flight rewarded/interstitial/banner ads with `load().then(show)`
 *   recovery, per-platform no-fill cooldown backoff (`1004` + Douyin `120002`), Douyin
 *   single-use interstitial cleanup, `AudioGuard` mute locks, and `onShow`/`onHide` +
 *   `onAudioInterruptionBegin`/`End` lifecycle hooks.
 * - Reuses `buildStandardSdkModulesSnippet()` so `lifecycle`, `storage`, `device`, `share`,
 *   `ui`, `engagement`, `sdkVersion`, `env`, `capabilities`, and `has()` stay 100% aligned
 *   with `@opendesignai/game-sdk`.
 */
import {
  buildStandaloneAudioGuardSnippet,
  buildStandardSdkModulesSnippet,
  hasExecutableBridgeScript,
  injectScriptTagsHtml,
  safeJson,
} from '../../packages/opengame-sdk/src/bridges/common.ts';
import { GAME_SDK_ALL_GLOBAL_NAMES, GAME_SDK_CONFIG } from './config.ts';
import type { AdKind, GameAdPlacement } from './schema.ts';

export const MINIGAME_BRIDGE_SCRIPT_FILE = 'opengame-minigame-bridge.js';
export const MINIGAME_ADS_CONFIG_FILE = 'publish/ads-config.json';

export type MiniGameBridgePlatform = 'wechat' | 'douyin';

export interface MiniGameBridgeOptions {
  platform: MiniGameBridgePlatform;
  gameId?: string;
  namespace?: string;
  placements?: readonly GameAdPlacement[];
  units?: Record<string, string>;
  defaultRewardedUnitId?: string;
  defaultInterstitialUnitId?: string;
  defaultBannerUnitId?: string;
  noFillCooldownMs?: number;
  loadTimeoutMs?: number;
  showTimeoutMs?: number;
}

export interface MiniGameAdsConfigEntry {
  kind: AdKind;
  adUnitId: string;
  label?: string;
  minIntervalSec?: number;
}

export interface MiniGameAdsConfigFile {
  version: 1;
  platform: MiniGameBridgePlatform;
  placements: Record<string, MiniGameAdsConfigEntry>;
  defaults: {
    rewarded?: string;
    interstitial?: string;
    banner?: string;
  };
}

function cleanUnitId(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function resolveMiniGameNamespace(options: MiniGameBridgeOptions): string {
  if (typeof options.namespace === 'string' && options.namespace.trim().length > 0) {
    return options.namespace.trim();
  }
  if (typeof options.gameId === 'string' && options.gameId.trim().length > 0) {
    const safe = options.gameId
      .trim()
      .replace(/[^a-zA-Z0-9._-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 64);
    if (safe) return `og:${safe}:`;
  }
  return 'og:';
}

export function buildMiniGameAdsConfig(options: MiniGameBridgeOptions): MiniGameAdsConfigFile {
  const defaultRewarded = cleanUnitId(options.defaultRewardedUnitId);
  const defaultInterstitial = cleanUnitId(options.defaultInterstitialUnitId);
  const defaultBanner = cleanUnitId(options.defaultBannerUnitId);
  const explicitUnits = options.units ?? {};
  const placements: Record<string, MiniGameAdsConfigEntry> = {};

  for (const placement of options.placements ?? []) {
    if (!placement || typeof placement.id !== 'string' || !placement.id.trim()) continue;
    const id = placement.id.trim();
    const kind: AdKind =
      placement.kind === 'interstitial' || placement.kind === 'banner' ? placement.kind : 'rewarded';
    const fallbackUnit =
      kind === 'rewarded' ? defaultRewarded : kind === 'interstitial' ? defaultInterstitial : defaultBanner;
    const adUnitId = cleanUnitId(explicitUnits[id]) || fallbackUnit;
    placements[id] = {
      kind,
      adUnitId,
      ...(typeof placement.label === 'string' && placement.label.trim() ? { label: placement.label.trim() } : {}),
      ...(kind === 'interstitial' && typeof placement.minIntervalSec === 'number'
        ? { minIntervalSec: placement.minIntervalSec }
        : {}),
    };
  }

  for (const [id, rawUnit] of Object.entries(explicitUnits)) {
    const unit = cleanUnitId(rawUnit);
    if (!unit || placements[id]) continue;
    placements[id] = { kind: 'rewarded', adUnitId: unit };
  }

  return {
    version: 1,
    platform: options.platform,
    placements,
    defaults: {
      ...(defaultRewarded ? { rewarded: defaultRewarded } : {}),
      ...(defaultInterstitial ? { interstitial: defaultInterstitial } : {}),
      ...(defaultBanner ? { banner: defaultBanner } : {}),
    },
  };
}

export function countConfiguredMiniGameUnits(config: MiniGameAdsConfigFile): number {
  const unique = new Set<string>();
  if (config.defaults.rewarded) unique.add(config.defaults.rewarded);
  if (config.defaults.interstitial) unique.add(config.defaults.interstitial);
  if (config.defaults.banner) unique.add(config.defaults.banner);
  for (const entry of Object.values(config.placements)) {
    if (entry.adUnitId) unique.add(entry.adUnitId);
  }
  return unique.size;
}

/**
 * Generates the standalone ES5-safe `opengame-minigame-bridge.js` script for WeChat or Douyin.
 */
export function buildMiniGameBridgeScript(options: MiniGameBridgeOptions): string {
  const platform: MiniGameBridgePlatform = options.platform === 'douyin' ? 'douyin' : 'wechat';
  const config = buildMiniGameAdsConfig(options);
  const namespace = resolveMiniGameNamespace(options);
  const noFillCodes = platform === 'douyin' ? [1004, 120002] : [1004];
  const reuseInterstitial = platform !== 'douyin';
  const noFillCooldownMs = Math.max(0, options.noFillCooldownMs ?? 30_000);
  const loadTimeoutMs = Math.max(50, options.loadTimeoutMs ?? 15_000);
  const showTimeoutMs = Math.max(50, options.showTimeoutMs ?? 120_000);
  const audioGuardSnippet = buildStandaloneAudioGuardSnippet();
  const standardModulesSnippet = buildStandardSdkModulesSnippet(platform, {
    namespace,
    preserveExisting: true,
  });

  const primaryNameJson = safeJson(GAME_SDK_CONFIG.globalName);
  const allNamesJson = safeJson([...GAME_SDK_ALL_GLOBAL_NAMES]);
  const platformJson = safeJson(platform);
  const configJson = safeJson(config);
  const noFillCodesJson = safeJson(noFillCodes);

  return `/* OpenDesign Game SDK MiniGame Bridge (${platform}) — auto-generated on export */
(function () {
  var scopes = [];
  function pushScope(candidate) {
    if (!candidate || typeof candidate !== 'object') return;
    if (scopes.indexOf(candidate) === -1) scopes.push(candidate);
  }
  if (typeof globalThis !== 'undefined') pushScope(globalThis);
  if (typeof GameGlobal !== 'undefined') pushScope(GameGlobal);
  if (typeof window !== 'undefined') pushScope(window);
  if (typeof self !== 'undefined') pushScope(self);
  for (var si = 0; si < scopes.length; si++) {
    try { pushScope(scopes[si].GameGlobal); } catch (_) {}
    try { pushScope(scopes[si].window); } catch (_) {}
  }
  var root = scopes[0] || {};

  function readProp(name) {
    for (var i = 0; i < scopes.length; i++) {
      try {
        if (scopes[i][name] !== undefined) return scopes[i][name];
      } catch (_) {}
    }
    return undefined;
  }

  function writePropAll(name, value) {
    for (var i = 0; i < scopes.length; i++) {
      try { scopes[i][name] = value; } catch (_) {}
    }
  }

  if (readProp('__omMiniGameBridgeInstalled')) return;
  if (
    readProp('__omPlaygamaBridgeInstalled')
    || readProp('__omGameAdsMockInstalled')
    || readProp('__omOpenPaaSAdsBridgeInstalled')
  ) {
    return;
  }

  var PLATFORM = ${platformJson};
  var PRIMARY_NAME = ${primaryNameJson};
  var ALL_NAMES = ${allNamesJson};
  var EMBEDDED_CONFIG = ${configJson};
  var NO_FILL_CODES = ${noFillCodesJson};
  var REUSE_INTERSTITIAL = ${reuseInterstitial ? 'true' : 'false'};
  var NO_FILL_COOLDOWN_MS = ${noFillCooldownMs};
  var LOAD_TIMEOUT_MS = ${loadTimeoutMs};
  var SHOW_TIMEOUT_MS = ${showTimeoutMs};

  var existing = null;
  for (var ni = 0; ni < ALL_NAMES.length; ni++) {
    var cand = readProp(ALL_NAMES[ni]);
    if (cand && typeof cand === 'object') {
      existing = cand;
      break;
    }
  }
  if (
    existing
    && existing.ads
    && typeof existing.ads === 'object'
    && typeof existing.ads.provider === 'string'
    && existing.ads.provider
    && existing.ads.provider !== 'web'
    && existing.ads.provider !== PLATFORM
  ) {
    return;
  }
  if (!existing) existing = {};
  writePropAll('__omMiniGameBridgeInstalled', true);

${audioGuardSnippet}

  function getRawMiniHost() {
    if (PLATFORM === 'douyin') {
      var tt = readProp('tt');
      if (tt && typeof tt === 'object') return tt;
    }
    var wx = readProp('wx');
    if (wx && typeof wx === 'object') return wx;
    var ttFallback = readProp('tt');
    if (ttFallback && typeof ttFallback === 'object') return ttFallback;
    return null;
  }

  var miniHost = getRawMiniHost();
  var audioListeners = new Set();
  var pauseListeners = new Set();
  var adEventListeners = new Set();
  var globalPauseHandler = null;
  var hostPaused = false;
  var hostAudioInterrupted = false;
  var activeFlight = false;
  var rewardedPool = {};
  var interstitialPool = {};
  var bannerPool = {};
  var backoffUntil = {};
  var lastInterstitialAt = {};

  function getAudioCtrl() {
    var ctrl = readProp('__OM_AUDIO_GUARD_CTRL__');
    return ctrl && typeof ctrl.acquireMute === 'function' && typeof ctrl.releaseMute === 'function' ? ctrl : null;
  }

  function isAudioEnabledNow() {
    var ac = getAudioCtrl();
    var guardMuted = Boolean(ac && typeof ac.isMuted === 'function' && ac.isMuted());
    return !hostPaused && !hostAudioInterrupted && !guardMuted;
  }

  function notifyAudio() {
    var enabled = isAudioEnabledNow();
    audioListeners.forEach(function (fn) { try { fn(enabled); } catch (_) {} });
  }

  function notifyPause(paused) {
    pauseListeners.forEach(function (fn) { try { fn(paused); } catch (_) {} });
  }

  function emitAdEvent(type, detail) {
    var payload = {
      type: type,
      placement: (detail && typeof detail.placement === 'string') ? detail.placement : '',
      kind: (detail && typeof detail.kind === 'string') ? detail.kind : 'rewarded',
      provider: PLATFORM,
      timestamp: Date.now()
    };
    if (detail && typeof detail === 'object') {
      if (detail.code !== undefined && detail.code !== '') payload.code = String(detail.code);
      if (typeof detail.rewarded === 'boolean') payload.rewarded = detail.rewarded;
      if (typeof detail.durationMs === 'number') payload.durationMs = detail.durationMs;
    }
    adEventListeners.forEach(function (fn) { try { fn(payload); } catch (_) {} });
  }

  function unrefTimer(timer) {
    try {
      if (timer && typeof timer.unref === 'function') timer.unref();
    } catch (_) {}
  }

  function resolvePlacementKind(placement, fallbackKind) {
    var cfg = getActiveConfig();
    var pMap = cfg && cfg.placements && typeof cfg.placements === 'object' ? cfg.placements : null;
    if (pMap && placement && pMap[placement] && typeof pMap[placement].kind === 'string') {
      return pMap[placement].kind;
    }
    return fallbackKind || 'rewarded';
  }

  function readLanguage() {
    try {
      if (miniHost && typeof miniHost.getSystemInfoSync === 'function') {
        var sys = miniHost.getSystemInfoSync();
        if (sys && typeof sys.language === 'string' && sys.language) return sys.language.slice(0, 2);
      }
    } catch (_) {}
    try {
      var nav = readProp('navigator');
      if (nav && nav.language) return String(nav.language).slice(0, 2);
    } catch (_) {}
    return 'zh';
  }

  if (miniHost) {
    if (typeof miniHost.onHide === 'function') {
      try {
        miniHost.onHide(function () {
          if (hostPaused) return;
          hostPaused = true;
          var ac = getAudioCtrl();
          if (ac) { try { ac.acquireMute('minigame_hide'); } catch (_) {} }
          notifyPause(true);
          notifyAudio();
        });
      } catch (_) {}
    }
    if (typeof miniHost.onShow === 'function') {
      try {
        miniHost.onShow(function () {
          if (!hostPaused) return;
          hostPaused = false;
          var ac = getAudioCtrl();
          if (ac) { try { ac.releaseMute('minigame_hide'); } catch (_) {} }
          notifyPause(false);
          notifyAudio();
        });
      } catch (_) {}
    }
    if (typeof miniHost.onAudioInterruptionBegin === 'function') {
      try {
        miniHost.onAudioInterruptionBegin(function () {
          if (hostAudioInterrupted) return;
          hostAudioInterrupted = true;
          var ac = getAudioCtrl();
          if (ac) { try { ac.acquireMute('minigame_audio_interrupt'); } catch (_) {} }
          notifyAudio();
        });
      } catch (_) {}
    }
    if (typeof miniHost.onAudioInterruptionEnd === 'function') {
      try {
        miniHost.onAudioInterruptionEnd(function () {
          if (!hostAudioInterrupted) return;
          hostAudioInterrupted = false;
          var ac = getAudioCtrl();
          if (ac) { try { ac.releaseMute('minigame_audio_interrupt'); } catch (_) {} }
          notifyAudio();
        });
      } catch (_) {}
    }
  }

  function getActiveConfig() {
    var runtimeOverride = readProp('__OPENGAME_MINIGAME_ADS_CONFIG__');
    if (runtimeOverride && typeof runtimeOverride === 'object') return runtimeOverride;
    return EMBEDDED_CONFIG;
  }

  function resolveUnitId(placement, kind) {
    var cfg = getActiveConfig();
    var pMap = cfg && cfg.placements && typeof cfg.placements === 'object' ? cfg.placements : null;
    if (pMap && placement && pMap[placement] && typeof pMap[placement].adUnitId === 'string' && pMap[placement].adUnitId.trim()) {
      return pMap[placement].adUnitId.trim();
    }
    var defaults = cfg && cfg.defaults && typeof cfg.defaults === 'object' ? cfg.defaults : null;
    if (defaults && typeof defaults[kind] === 'string' && defaults[kind].trim()) {
      return defaults[kind].trim();
    }
    return '';
  }

  function resolveInterstitialIntervalSec(placement) {
    var cfg = getActiveConfig();
    var pMap = cfg && cfg.placements && typeof cfg.placements === 'object' ? cfg.placements : null;
    if (pMap && placement && pMap[placement] && typeof pMap[placement].minIntervalSec === 'number') {
      return Math.max(0, pMap[placement].minIntervalSec);
    }
    return 0;
  }

  function extractErrCode(err) {
    if (!err || typeof err !== 'object') return undefined;
    var raw = err.errCode !== undefined ? err.errCode : err.code;
    if (typeof raw === 'number' && isFinite(raw)) return raw;
    if (typeof raw === 'string' && /^-?\\d+$/.test(raw)) return Number(raw);
    return undefined;
  }

  function isNoFill(err, errCode) {
    if (errCode !== undefined && NO_FILL_CODES.indexOf(errCode) !== -1) return true;
    if (err && typeof err === 'object') {
      var msg = String(err.errMsg || err.message || '');
      if (/no\\s*suitable\\s*ad|no\\s*fill|1004/i.test(msg)) return true;
    }
    return false;
  }

  function isInBackoff(unitId) {
    var until = backoffUntil[unitId];
    if (!until) return false;
    if (Date.now() < until) return true;
    delete backoffUntil[unitId];
    return false;
  }

  function markBackoff(unitId) {
    if (NO_FILL_COOLDOWN_MS > 0) backoffUntil[unitId] = Date.now() + NO_FILL_COOLDOWN_MS;
  }

  function invokePause(hooks) {
    var ac = getAudioCtrl();
    if (ac) { try { ac.acquireMute('minigame_ads'); } catch (_) {} }
    notifyAudio();
    notifyPause(true);
    if (globalPauseHandler && typeof globalPauseHandler.onPause === 'function') {
      try { globalPauseHandler.onPause(); } catch (_) {}
    }
    if (hooks && typeof hooks.onPause === 'function') {
      try { hooks.onPause(); } catch (_) {}
    }
  }

  function invokeResume(hooks) {
    if (hooks && typeof hooks.onResume === 'function') {
      try { hooks.onResume(); } catch (_) {}
    }
    if (globalPauseHandler && typeof globalPauseHandler.onResume === 'function') {
      try { globalPauseHandler.onResume(); } catch (_) {}
    }
    var ac = getAudioCtrl();
    if (ac) { try { ac.releaseMute('minigame_ads'); } catch (_) {} }
    notifyPause(hostPaused);
    notifyAudio();
  }

  function getOrCreateRewarded(unitId) {
    if (rewardedPool[unitId]) return rewardedPool[unitId];
    var host = getRawMiniHost();
    if (!host || typeof host.createRewardedVideoAd !== 'function') return null;
    var instance = host.createRewardedVideoAd({ adUnitId: unitId });
    var entry = { unitId: unitId, instance: instance, phase: 'idle', resolver: null };
    entry.onClose = function (res) {
      if (entry.phase !== 'showing') return;
      var done = entry.resolver;
      entry.resolver = null;
      entry.phase = 'idle';
      if (!done) return;
      var ended = res === undefined || res === null || res.isEnded === true;
      done(ended
        ? { ok: true, rewarded: true, status: 'rewarded', provider: PLATFORM }
        : { ok: false, rewarded: false, status: 'dismissed', provider: PLATFORM });
    };
    entry.onError = function (err) {
      var code = extractErrCode(err);
      var noFill = isNoFill(err, code);
      if (noFill) markBackoff(unitId);
      if (entry.phase === 'loading' && !noFill) return;
      var done = entry.resolver;
      entry.resolver = null;
      entry.phase = 'idle';
      if (!done) return;
      done({
        ok: false,
        rewarded: false,
        status: noFill ? 'unavailable' : 'error',
        provider: PLATFORM,
        code: code !== undefined ? String(code) : (noFill ? '1004' : 'AD_ERROR')
      });
    };
    if (typeof instance.onClose === 'function') instance.onClose(entry.onClose);
    if (typeof instance.onError === 'function') instance.onError(entry.onError);
    rewardedPool[unitId] = entry;
    return entry;
  }

  function disposeInterstitialEntry(entry) {
    if (interstitialPool[entry.unitId] === entry) delete interstitialPool[entry.unitId];
    try {
      if (typeof entry.instance.offClose === 'function') entry.instance.offClose(entry.onClose);
      if (typeof entry.instance.offError === 'function') entry.instance.offError(entry.onError);
      if (typeof entry.instance.destroy === 'function') entry.instance.destroy();
    } catch (_) {}
  }

  function getOrCreateInterstitial(unitId) {
    if (interstitialPool[unitId]) return interstitialPool[unitId];
    var host = getRawMiniHost();
    if (!host || typeof host.createInterstitialAd !== 'function') return null;
    var instance = host.createInterstitialAd({ adUnitId: unitId });
    var entry = { unitId: unitId, instance: instance, phase: 'idle', resolver: null };
    entry.onClose = function () {
      if (entry.phase !== 'showing') return;
      var done = entry.resolver;
      entry.resolver = null;
      entry.phase = 'idle';
      if (!done) return;
      done({ ok: true, rewarded: false, status: 'completed', provider: PLATFORM });
    };
    entry.onError = function (err) {
      var code = extractErrCode(err);
      var noFill = isNoFill(err, code);
      if (noFill) markBackoff(unitId);
      if (entry.phase === 'loading' && !noFill) return;
      var done = entry.resolver;
      entry.resolver = null;
      entry.phase = 'idle';
      if (!done) return;
      done({
        ok: false,
        rewarded: false,
        status: noFill ? 'unavailable' : 'error',
        provider: PLATFORM,
        code: code !== undefined ? String(code) : (noFill ? '1004' : 'AD_ERROR')
      });
    };
    if (typeof instance.onClose === 'function') instance.onClose(entry.onClose);
    if (typeof instance.onError === 'function') instance.onError(entry.onError);
    interstitialPool[unitId] = entry;
    return entry;
  }

  function runEntryFlight(entry, kind, placement, hooks) {
    if (activeFlight) {
      var busyRes = { ok: false, rewarded: false, status: 'busy', provider: PLATFORM, code: 'AD_BUSY' };
      emitAdEvent('busy', { kind: kind, placement: placement, code: busyRes.code, rewarded: false });
      return Promise.resolve(busyRes);
    }
    activeFlight = true;
    var paused = false;
    var startedAt = Date.now();
    emitAdEvent('request', { kind: kind, placement: placement });
    return new Promise(function (resolve) {
      var settled = false;
      var loadTimer = null;
      var showTimer = null;

      function clearTimers() {
        if (loadTimer !== null) {
          try { clearTimeout(loadTimer); } catch (_) {}
          loadTimer = null;
        }
        if (showTimer !== null) {
          try { clearTimeout(showTimer); } catch (_) {}
          showTimer = null;
        }
      }

      function finish(res) {
        if (settled) return;
        settled = true;
        clearTimers();
        if (entry.resolver === finish) entry.resolver = null;
        entry.phase = 'idle';
        if (paused) {
          paused = false;
          invokeResume(hooks);
          emitAdEvent('resume', { kind: kind, placement: placement });
        }
        activeFlight = false;
        if (kind === 'interstitial' && !REUSE_INTERSTITIAL) {
          disposeInterstitialEntry(entry);
        }
        emitAdEvent(res.status, {
          kind: kind,
          placement: placement,
          rewarded: Boolean(res.rewarded),
          code: res.code,
          durationMs: Date.now() - startedAt
        });
        resolve(res);
      }

      function failWith(err) {
        var code = extractErrCode(err);
        var noFill = isNoFill(err, code);
        if (noFill) markBackoff(entry.unitId);
        finish({
          ok: false,
          rewarded: false,
          status: noFill ? 'unavailable' : 'error',
          provider: PLATFORM,
          code: code !== undefined ? String(code) : (noFill ? '1004' : 'AD_SHOW_FAILED')
        });
      }

      function onShown() {
        if (settled) return;
        if (loadTimer !== null) {
          try { clearTimeout(loadTimer); } catch (_) {}
          loadTimer = null;
        }
        entry.phase = 'showing';
        emitAdEvent('impression', { kind: kind, placement: placement });
        if (!paused) {
          paused = true;
          invokePause(hooks);
          emitAdEvent('pause', { kind: kind, placement: placement });
        }
        if (showTimer === null) {
          showTimer = setTimeout(function () {
            finish({ ok: false, rewarded: false, status: 'error', provider: PLATFORM, code: 'AD_SHOW_TIMEOUT' });
          }, SHOW_TIMEOUT_MS);
          unrefTimer(showTimer);
        }
      }

      entry.phase = 'loading';
      entry.resolver = finish;
      loadTimer = setTimeout(function () {
        finish({ ok: false, rewarded: false, status: 'error', provider: PLATFORM, code: 'AD_LOAD_TIMEOUT' });
      }, LOAD_TIMEOUT_MS);
      unrefTimer(loadTimer);

      Promise.resolve()
        .then(function () { return entry.instance.show(); })
        .then(onShown, function (firstErr) {
          if (settled) return;
          var firstCode = extractErrCode(firstErr);
          if (isNoFill(firstErr, firstCode) || typeof entry.instance.load !== 'function') {
            failWith(firstErr);
            return;
          }
          Promise.resolve()
            .then(function () { return entry.instance.load(); })
            .then(function () {
              if (settled) return;
              return entry.instance.show();
            })
            .then(onShown, function (retryErr) {
              if (!settled) failWith(retryErr);
            });
        });
    });
  }

  var platformApi = {
    id: function () { return PLATFORM; },
    language: readLanguage,
    isAudioEnabled: isAudioEnabledNow,
    isPaused: function () { return hostPaused; },
    onAudioChange: function (listener) {
      if (typeof listener !== 'function') return function () {};
      audioListeners.add(listener);
      return function () { audioListeners.delete(listener); };
    },
    onPauseChange: function (listener) {
      if (typeof listener !== 'function') return function () {};
      pauseListeners.add(listener);
      return function () { pauseListeners.delete(listener); };
    }
  };

  var adsApi = {
    get provider() { return PLATFORM; },
    isAvailable: function (placement, kind) {
      var host = getRawMiniHost();
      if (!host) return false;
      var k = kind || 'rewarded';
      var unitId = resolveUnitId(placement, k);
      if (!unitId || isInBackoff(unitId)) return false;
      if (k === 'interstitial') return typeof host.createInterstitialAd === 'function';
      if (k === 'banner') return typeof host.createBannerAd === 'function';
      return typeof host.createRewardedVideoAd === 'function';
    },
    isRewardedSupported: function () {
      var host = getRawMiniHost();
      return Boolean(host && typeof host.createRewardedVideoAd === 'function');
    },
    isInterstitialSupported: function () {
      var host = getRawMiniHost();
      return Boolean(host && typeof host.createInterstitialAd === 'function');
    },
    showRewarded: function (placement, hooks) {
      var unitId = resolveUnitId(placement, 'rewarded');
      if (!unitId) {
        emitAdEvent('unavailable', { kind: 'rewarded', placement: placement, code: 'NO_AD_UNIT_ID', rewarded: false });
        return Promise.resolve({ ok: false, rewarded: false, status: 'unavailable', provider: PLATFORM, code: 'NO_AD_UNIT_ID' });
      }
      if (isInBackoff(unitId)) {
        emitAdEvent('unavailable', { kind: 'rewarded', placement: placement, code: '1004', rewarded: false });
        return Promise.resolve({ ok: false, rewarded: false, status: 'unavailable', provider: PLATFORM, code: '1004' });
      }
      var entry = getOrCreateRewarded(unitId);
      if (!entry) {
        emitAdEvent('unavailable', { kind: 'rewarded', placement: placement, code: 'SDK_UNAVAILABLE', rewarded: false });
        return Promise.resolve({ ok: false, rewarded: false, status: 'unavailable', provider: PLATFORM, code: 'SDK_UNAVAILABLE' });
      }
      return runEntryFlight(entry, 'rewarded', placement, hooks);
    },
    showInterstitial: function (placement, hooks) {
      var unitId = resolveUnitId(placement, 'interstitial');
      if (!unitId) {
        emitAdEvent('unavailable', { kind: 'interstitial', placement: placement, code: 'NO_AD_UNIT_ID', rewarded: false });
        return Promise.resolve({ ok: false, rewarded: false, status: 'unavailable', provider: PLATFORM, code: 'NO_AD_UNIT_ID' });
      }
      if (isInBackoff(unitId)) {
        emitAdEvent('unavailable', { kind: 'interstitial', placement: placement, code: '1004', rewarded: false });
        return Promise.resolve({ ok: false, rewarded: false, status: 'unavailable', provider: PLATFORM, code: '1004' });
      }
      var minSec = resolveInterstitialIntervalSec(placement);
      var lastAt = lastInterstitialAt[placement || unitId] || 0;
      if (minSec > 0 && lastAt > 0 && Date.now() - lastAt < minSec * 1000) {
        emitAdEvent('cooldown', { kind: 'interstitial', placement: placement, code: 'INTERSTITIAL_COOLDOWN', rewarded: false });
        return Promise.resolve({ ok: false, rewarded: false, status: 'cooldown', provider: PLATFORM, code: 'INTERSTITIAL_COOLDOWN' });
      }
      var entry = getOrCreateInterstitial(unitId);
      if (!entry) {
        emitAdEvent('unavailable', { kind: 'interstitial', placement: placement, code: 'SDK_UNAVAILABLE', rewarded: false });
        return Promise.resolve({ ok: false, rewarded: false, status: 'unavailable', provider: PLATFORM, code: 'SDK_UNAVAILABLE' });
      }
      return runEntryFlight(entry, 'interstitial', placement, hooks).then(function (res) {
        if (res.ok) lastInterstitialAt[placement || unitId] = Date.now();
        return res;
      });
    },
    showBanner: function (placement, opts) {
      var unitId = resolveUnitId(placement, 'banner');
      if (!unitId) {
        emitAdEvent('unavailable', { kind: 'banner', placement: placement, code: 'NO_AD_UNIT_ID', rewarded: false });
        return Promise.resolve({ ok: false, rewarded: false, status: 'unavailable', provider: PLATFORM, code: 'NO_AD_UNIT_ID' });
      }
      if (isInBackoff(unitId)) {
        emitAdEvent('unavailable', { kind: 'banner', placement: placement, code: '1004', rewarded: false });
        return Promise.resolve({ ok: false, rewarded: false, status: 'unavailable', provider: PLATFORM, code: '1004' });
      }
      var host = getRawMiniHost();
      if (!host || typeof host.createBannerAd !== 'function') {
        emitAdEvent('unavailable', { kind: 'banner', placement: placement, code: 'SDK_UNAVAILABLE', rewarded: false });
        return Promise.resolve({ ok: false, rewarded: false, status: 'unavailable', provider: PLATFORM, code: 'SDK_UNAVAILABLE' });
      }
      var startedAt = Date.now();
      emitAdEvent('request', { kind: 'banner', placement: placement });
      var banner = bannerPool[unitId];
      if (!banner) {
        var sys = typeof host.getSystemInfoSync === 'function' ? (host.getSystemInfoSync() || {}) : {};
        var winW = typeof sys.windowWidth === 'number' && sys.windowWidth > 0 ? sys.windowWidth : 375;
        var winH = typeof sys.windowHeight === 'number' && sys.windowHeight > 0 ? sys.windowHeight : 667;
        var width = Math.max(300, Math.min(winW, (opts && opts.width) || winW));
        var top = opts && opts.position === 'top' ? 0 : Math.max(0, winH - 100);
        banner = host.createBannerAd({ adUnitId: unitId, style: { left: Math.max(0, Math.floor((winW - width) / 2)), top: top, width: width } });
        if (banner && typeof banner.onError === 'function') {
          banner.onError(function (err) {
            var code = extractErrCode(err);
            if (isNoFill(err, code)) markBackoff(unitId);
          });
        }
        bannerPool[unitId] = banner;
      }
      return Promise.resolve()
        .then(function () { return banner.show(); })
        .then(function () {
          var res = { ok: true, rewarded: false, status: 'completed', provider: PLATFORM };
          emitAdEvent('impression', { kind: 'banner', placement: placement });
          emitAdEvent('completed', { kind: 'banner', placement: placement, rewarded: false, durationMs: Date.now() - startedAt });
          return res;
        })
        .catch(function (err) {
          var code = extractErrCode(err);
          var noFill = isNoFill(err, code);
          if (noFill) markBackoff(unitId);
          var res = {
            ok: false,
            rewarded: false,
            status: noFill ? 'unavailable' : 'error',
            provider: PLATFORM,
            code: code !== undefined ? String(code) : (noFill ? '1004' : 'BANNER_SHOW_FAILED')
          };
          emitAdEvent(res.status, { kind: 'banner', placement: placement, code: res.code, rewarded: false, durationMs: Date.now() - startedAt });
          return res;
        });
    },
    hideBanner: function (placement) {
      if (placement) {
        var unitId = resolveUnitId(placement, 'banner');
        if (unitId && bannerPool[unitId] && typeof bannerPool[unitId].hide === 'function') {
          try { bannerPool[unitId].hide(); } catch (_) {}
        }
        return;
      }
      for (var id in bannerPool) {
        if (Object.prototype.hasOwnProperty.call(bannerPool, id) && bannerPool[id] && typeof bannerPool[id].hide === 'function') {
          try { bannerPool[id].hide(); } catch (_) {}
        }
      }
    },
    trackButtonShown: function (placement, kind) {
      emitAdEvent('button_shown', { placement: placement, kind: kind || resolvePlacementKind(placement, 'rewarded') });
    },
    setPauseHandler: function (handler) {
      globalPauseHandler = handler && typeof handler === 'object'
        ? {
            onPause: typeof handler.onPause === 'function' ? handler.onPause : undefined,
            onResume: typeof handler.onResume === 'function' ? handler.onResume : undefined
          }
        : null;
      return globalPauseHandler;
    },
    onEvent: function (listener) {
      if (typeof listener !== 'function') return function () {};
      adEventListeners.add(listener);
      return function () { adEventListeners.delete(listener); };
    }
  };

  function initMiniGameSdk() {
    return Promise.resolve({
      ok: true,
      provider: PLATFORM,
      platformId: PLATFORM,
      language: readLanguage(),
      isAudioEnabled: isAudioEnabledNow(),
      isPaused: hostPaused
    });
  }

  if (!existing.primaryGlobal) existing.primaryGlobal = PRIMARY_NAME;
  if (!existing.provider) existing.provider = PLATFORM;
  if (typeof existing.init !== 'function') existing.init = initMiniGameSdk;
  if (!(existing.platform && typeof existing.platform === 'object')) existing.platform = platformApi;
  if (!(existing.ads && typeof existing.ads === 'object')) existing.ads = adsApi;
  for (var ai = 0; ai < ALL_NAMES.length; ai++) {
    writePropAll(ALL_NAMES[ai], existing);
  }
${standardModulesSnippet}
  for (var bi = 0; bi < ALL_NAMES.length; bi++) {
    writePropAll(ALL_NAMES[bi], existing);
  }
})();
`;
}

/**
 * Idempotently injects `<script src="./opengame-minigame-bridge.js"></script>` before the
 * first executable `<script>` in `index.html`.
 */
export function injectMiniGameBridgeHtml(
  rawHtml: string,
  scriptSrc = `./${MINIGAME_BRIDGE_SCRIPT_FILE}`,
): string {
  if (hasExecutableBridgeScript(rawHtml, scriptSrc)) return rawHtml;
  return injectScriptTagsHtml(rawHtml, [
    { markerAttr: 'data-om-minigame-bridge', src: scriptSrc, allowHttps: false },
  ]);
}

/**
 * Detects whether a CommonJS MiniGame entry (`game.js`) requires `./opengame-minigame-bridge(.js)`.
 */
export function hasMiniGameBridgeRequire(source: string): boolean {
  const stripped = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
  return /\brequire\s*\(\s*['"]\.\/opengame-minigame-bridge(?:\.js)?['"]\s*\)/.test(stripped);
}
