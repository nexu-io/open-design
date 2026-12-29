/**
 * Self-contained browser & Node generator for the SUD OpenPaaS export bridge
 * (`openpaas-ads-bridge.js`) and `publish/ads-config.json`.
 *
 * Zero Node or DOM build dependencies so both OpenGame Studio's browser-side
 * `gamePackage.ts` exporter and Node-side export tools emit the exact same ES5-safe
 * production `OpenDesignGameSDK` runtime (plus `GAME_SDK_CONFIG.legacyGlobalAliases`:
 * `OpenGameSDK`, `GameBridge`, `OpenGamePlaygama`) backed by `sud.*` (Runtime 3).
 */
import {
  buildInstallSdkGlobalsSnippet,
  buildReadOrInitSdkGlobalSnippet,
  buildStandaloneAudioGuardSnippet,
  buildStandardSdkModulesSnippet,
  injectScriptTagsHtml,
  safeJson,
} from '../../packages/opengame-sdk/src/bridges/common.ts';
import { GAME_SDK_CONFIG } from './config.ts';
import { buildOpenPaaSRuntime3PresenterSnippet } from './openpaas-presenter.ts';
import type { GameAdPlacement } from './schema.ts';

export const OPENPAAS_BRIDGE_SCRIPT_FILE = 'openpaas-ads-bridge.js';
export const OPENPAAS_ADS_CONFIG_FILE = 'publish/ads-config.json';

export interface OpenPaaSExportUnits {
  units?: Record<string, string>;
  defaultRewardedUnitId?: string;
  defaultInterstitialUnitId?: string;
  defaultBannerUnitId?: string;
  minLoadIntervalMs?: number;
  errorCooldownMs?: number;
}

export interface OpenPaaSBridgeBundleInput extends OpenPaaSExportUnits {
  placements?: readonly GameAdPlacement[];
}

export interface OpenPaaSAdsConfigFile {
  provider: 'openpaas';
  placements: readonly GameAdPlacement[];
  units: Record<string, string>;
  defaultRewardedUnitId?: string;
  defaultInterstitialUnitId?: string;
  defaultBannerUnitId?: string;
}

function cleanUnitId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

/** Builds normalized `publish/ads-config.json` data mapping declared placements to OpenPaaS adUnitIds. */
export function buildOpenPaaSAdsConfig(input: OpenPaaSBridgeBundleInput = {}): OpenPaaSAdsConfigFile {
  const placements = Array.isArray(input.placements) ? input.placements : [];
  const defaultRewardedUnitId = cleanUnitId(input.defaultRewardedUnitId);
  const defaultInterstitialUnitId = cleanUnitId(input.defaultInterstitialUnitId);
  const defaultBannerUnitId = cleanUnitId(input.defaultBannerUnitId);
  const units: Record<string, string> = {};

  if (input.units && typeof input.units === 'object') {
    for (const [placementId, rawUnit] of Object.entries(input.units)) {
      const id = placementId.trim();
      const unit = cleanUnitId(rawUnit);
      if (id && unit) units[id] = unit;
    }
  }

  for (const placement of placements) {
    if (!placement?.id || units[placement.id]) continue;
    const fallback = placement.kind === 'rewarded'
      ? defaultRewardedUnitId
      : placement.kind === 'interstitial'
        ? defaultInterstitialUnitId
        : defaultBannerUnitId;
    if (fallback) units[placement.id] = fallback;
  }

  return {
    provider: 'openpaas',
    placements,
    units,
    ...(defaultRewardedUnitId ? { defaultRewardedUnitId } : {}),
    ...(defaultInterstitialUnitId ? { defaultInterstitialUnitId } : {}),
    ...(defaultBannerUnitId ? { defaultBannerUnitId } : {}),
  };
}

/**
 * Generates standalone ES5-safe `openpaas-ads-bridge.js` implementing `OpenDesignGameSDK`
 * (and mirrored compatibility aliases from `GAME_SDK_CONFIG`) on top of `sud.*`:
 * single-use `load -> onLoad -> show -> destroy` lifecycle, async-safe `destroy()` / `hide()`
 * rejection swallowing, single-cycle `onError` deduplication, strict `res.isEnded === true`
 * reward gating, 10s rate-limit cooldown, official error codes (`-21001/-22001/-22005/-23001/-29001`),
 * logical-pixel Banner via `sud.getContainerInfo` (with 3x physical-pixel normalization),
 * Single-Flight mutex, AudioGuard ref-counted mute, `minIntervalSec` interstitial pacing,
 * and transparent 2D-to-WebGL Runtime 3 presentation.
 */
export function buildOpenPaaSBridgeScript(input: OpenPaaSBridgeBundleInput = {}): string {
  const config = buildOpenPaaSAdsConfig(input);
  const minLoadIntervalMs = Math.max(0, Number.isFinite(input.minLoadIntervalMs) ? Number(input.minLoadIntervalMs) : 10_000);
  const errorCooldownMs = Math.max(0, Number.isFinite(input.errorCooldownMs) ? Number(input.errorCooldownMs) : 10_000);
  const payload = safeJson({
    ...config,
    minLoadIntervalMs,
    errorCooldownMs,
  });
  const audioGuard = buildStandaloneAudioGuardSnippet();
  const readExistingSnippet = buildReadOrInitSdkGlobalSnippet('root', 'existing');
  const installGlobalsSnippet = buildInstallSdkGlobalsSnippet('root', 'existing');
  const stdModules = buildStandardSdkModulesSnippet('openpaas');
  const presenterSnippet = buildOpenPaaSRuntime3PresenterSnippet();

  return `/* @opengame/sdk — SUD OpenPaaS Runtime 3 Bridge (${GAME_SDK_CONFIG.globalName}, auto-generated on export) */
(function () {
  var root = typeof globalThis !== 'undefined'
    ? globalThis
    : (typeof GameGlobal !== 'undefined' ? GameGlobal : (typeof window !== 'undefined' ? window : this));
  if (typeof root.sud === 'undefined') {
    if (typeof sud !== 'undefined') root.sud = sud;
    else if (typeof GameGlobal !== 'undefined' && GameGlobal.sud) root.sud = GameGlobal.sud;
    else if (typeof window !== 'undefined' && window.sud) root.sud = window.sud;
  }
  if (root.__omOpenPaaSAdsBridgeInstalled) return;
  root.__omOpenPaaSAdsBridgeInstalled = true;
${audioGuard}

  var CONFIG = ${payload};
  var PROVIDER = 'openpaas';
  var LOAD_TIMEOUT_MS = 12000;
  var SHOW_TIMEOUT_MS = 90000;
  var BANNER_POST_SHOW_DEDUP_MS = 1000;
  var MIN_LOAD_INTERVAL_MS = typeof CONFIG.minLoadIntervalMs === 'number' && isFinite(CONFIG.minLoadIntervalMs)
    ? Math.max(0, CONFIG.minLoadIntervalMs)
    : 10000;
  var ERROR_COOLDOWN_MS = typeof CONFIG.errorCooldownMs === 'number' && isFinite(CONFIG.errorCooldownMs)
    ? Math.max(0, CONFIG.errorCooldownMs)
    : 10000;

  var placementById = Object.create(null);
  var placements = Array.isArray(CONFIG.placements) ? CONFIG.placements : [];
  for (var i = 0; i < placements.length; i++) {
    if (placements[i] && placements[i].id) placementById[placements[i].id] = placements[i];
  }

  var units = Object.create(null);
  var rawUnits = CONFIG.units && typeof CONFIG.units === 'object' ? CONFIG.units : null;
  if (rawUnits) {
    var unitKeys = Object.keys(rawUnits);
    for (var u = 0; u < unitKeys.length; u++) {
      units[unitKeys[u]] = rawUnits[unitKeys[u]];
    }
  }
  var lastLoadAt = Object.create(null);
  var cooldownUntil = Object.create(null);
  var lastInterstitialAt = Object.create(null);
  var activeBanners = Object.create(null);
  var listeners = new Set();
  var audioListeners = new Set();
  var pauseListeners = new Set();
  var globalPauseHandler = null;
  var inFlight = false;
  var hostHidden = false;
  var audioInterrupted = false;

  function readPlatformLanguage() {
    var api = getHostApi();
    if (api && typeof api.getSystemInfoSync === 'function') {
      try {
        var info = api.getSystemInfoSync();
        if (info && typeof info.language === 'string' && info.language.trim()) {
          return info.language.trim().slice(0, 2);
        }
      } catch (_) {}
    }
    try {
      if (root.navigator && root.navigator.language) {
        return String(root.navigator.language).slice(0, 2);
      }
    } catch (_) {}
    return 'en';
  }

  function isPlatformPaused() {
    return Boolean(hostHidden || audioInterrupted || inFlight);
  }

  function isPlatformAudioEnabled() {
    return Boolean(!hostHidden && !audioInterrupted && !inFlight);
  }

  var lastNotifiedAudio = isPlatformAudioEnabled();
  var lastNotifiedPaused = isPlatformPaused();

  function syncPlatformState() {
    var nextAudio = isPlatformAudioEnabled();
    var nextPaused = isPlatformPaused();
    if (nextAudio !== lastNotifiedAudio) {
      lastNotifiedAudio = nextAudio;
      audioListeners.forEach(function (fn) { try { fn(nextAudio); } catch (_) {} });
    }
    if (nextPaused !== lastNotifiedPaused) {
      lastNotifiedPaused = nextPaused;
      pauseListeners.forEach(function (fn) { try { fn(nextPaused); } catch (_) {} });
    }
  }

  function swallowThenable(p) {
    if (p && typeof p.catch === 'function') {
      p.catch(function () {});
    } else if (p && typeof p.then === 'function') {
      p.then(function () {}, function () {});
    }
  }

  function safeDestroy(inst) {
    if (!inst || typeof inst.destroy !== 'function') return;
    try {
      swallowThenable(inst.destroy());
    } catch (_) {}
  }

  function safeHide(inst) {
    if (!inst || typeof inst.hide !== 'function') return;
    try {
      swallowThenable(inst.hide());
    } catch (_) {}
  }

  function attachRejection(p, handler) {
    if (p && typeof p.catch === 'function') {
      p.catch(handler);
    } else if (p && typeof p.then === 'function') {
      p.then(function () {}, handler);
    }
  }

  function unrefTimer(timer) {
    try {
      if (timer && typeof timer.unref === 'function') timer.unref();
    } catch (_) {}
  }

  function emit(type, placement, kind, extra) {
    var ev = {
      type: type,
      placement: placement,
      kind: kind,
      provider: PROVIDER,
      timestamp: Date.now()
    };
    if (extra) {
      if (extra.code) ev.code = extra.code;
      if (typeof extra.durationMs === 'number') ev.durationMs = extra.durationMs;
    }
    listeners.forEach(function (fn) {
      try { fn(ev); } catch (_) {}
    });
  }

  function getHostApi() {
    var candidate = root.sud;
    return candidate && typeof candidate === 'object' ? candidate : null;
  }

  function getAudioCtrl() {
    var ctrl = root.__OM_AUDIO_GUARD_CTRL__;
    return ctrl && typeof ctrl.acquireMute === 'function' && typeof ctrl.releaseMute === 'function' ? ctrl : null;
  }

  function resolveUnitId(placement, kind) {
    var mapped = units[placement];
    if (typeof mapped === 'string' && mapped.trim()) return mapped.trim();
    var fallback = kind === 'rewarded'
      ? CONFIG.defaultRewardedUnitId
      : kind === 'interstitial'
        ? CONFIG.defaultInterstitialUnitId
        : CONFIG.defaultBannerUnitId;
    return typeof fallback === 'string' && fallback.trim() ? fallback.trim() : null;
  }

  function unitKey(kind, adUnitId) {
    return kind + ':' + adUnitId;
  }

  function isUnitCoolingDown(kind, adUnitId) {
    var key = unitKey(kind, adUnitId);
    var now = Date.now();
    if ((cooldownUntil[key] || 0) > now) return true;
    if (MIN_LOAD_INTERVAL_MS > 0 && lastLoadAt[key] !== undefined && now - lastLoadAt[key] < MIN_LOAD_INTERVAL_MS) {
      return true;
    }
    return false;
  }

  function markCooldown(kind, adUnitId) {
    if (ERROR_COOLDOWN_MS > 0) {
      cooldownUntil[unitKey(kind, adUnitId)] = Date.now() + ERROR_COOLDOWN_MS;
    }
  }

  function parseNumericCode(value) {
    if (typeof value === 'number' && isFinite(value)) return value;
    if (typeof value === 'string' && /^-?\\d+$/.test(value.trim())) {
      var parsed = Number(value.trim());
      return isFinite(parsed) ? parsed : undefined;
    }
    return undefined;
  }

  function readErrInfo(err) {
    var errCode;
    var errMsg;
    if (err && typeof err === 'object') {
      errCode = parseNumericCode(err.errCode);
      if (errCode === undefined) errCode = parseNumericCode(err.code);
      if (typeof err.errMsg === 'string') errMsg = err.errMsg;
      else if (typeof err.message === 'string') errMsg = err.message;
    } else if (typeof err === 'string' && err) {
      errMsg = err;
    }
    return { errCode: errCode, errMsg: errMsg };
  }

  function classifyError(err) {
    var info = readErrInfo(err);
    var errCode = info.errCode;
    var errMsg = info.errMsg;
    if (errCode === -22001) return { status: 'unavailable', code: 'OPENPAAS_22001', cooldown: true, errCode: errCode, errMsg: errMsg };
    if (errCode === -23001) return { status: 'unavailable', code: 'OPENPAAS_23001', cooldown: true, errCode: errCode, errMsg: errMsg };
    if (errCode === -21001) {
      var rateLimited = typeof errMsg === 'string' && /freq|rate|frequent|10|频繁|频次/i.test(errMsg);
      return { status: rateLimited ? 'unavailable' : 'error', code: 'OPENPAAS_21001', cooldown: rateLimited, errCode: errCode, errMsg: errMsg };
    }
    if (errCode === -22005) return { status: 'error', code: 'OPENPAAS_22005', cooldown: true, errCode: errCode, errMsg: errMsg };
    if (errCode === -29001) return { status: 'error', code: 'OPENPAAS_29001', cooldown: false, errCode: errCode, errMsg: errMsg };
    return {
      status: 'error',
      code: errCode !== undefined ? ('OPENPAAS_' + Math.abs(errCode)) : 'OPENPAAS_ERROR',
      cooldown: false,
      errCode: errCode,
      errMsg: errMsg
    };
  }

  function toErrorResult(cls) {
    var res = { ok: false, rewarded: false, status: cls.status, provider: PROVIDER, code: cls.code };
    if (typeof cls.errMsg === 'string') {
      var trimmed = cls.errMsg.trim();
      if (trimmed) res.message = trimmed;
    }
    return res;
  }

  function resolveBannerContainerSize(api) {
    var info = null;
    try {
      info = typeof api.getContainerInfo === 'function' ? api.getContainerInfo() : null;
    } catch (_) {
      info = null;
    }
    var rawCw = info ? (typeof info.containerWidth === 'number' ? info.containerWidth : info.width) : 0;
    var rawCh = info ? (typeof info.containerHeight === 'number' ? info.containerHeight : info.height) : 0;
    var cw = typeof rawCw === 'number' && isFinite(rawCw) && rawCw > 0 ? rawCw : 360;
    var ch = typeof rawCh === 'number' && isFinite(rawCh) && rawCh > 0 ? rawCh : 640;
    var pr = info && typeof info.pixelRatio === 'number' && isFinite(info.pixelRatio) ? info.pixelRatio : 1;
    var menuHeight = 0;
    try {
      var mb = typeof api.getMenuButtonBoundingClientRect === 'function' ? api.getMenuButtonBoundingClientRect() : null;
      if (mb && typeof mb.height === 'number' && isFinite(mb.height) && mb.height > 0) {
        menuHeight = mb.height;
      }
    } catch (_) {
      menuHeight = 0;
    }
    var hasMenu = menuHeight > 0;
    var isMenuPhysical = hasMenu
      && pr >= 1.5
      && menuHeight >= 48
      && (menuHeight / pr) >= 20
      && (menuHeight / pr) <= 52;
    var isMenuLogical = hasMenu && menuHeight < 48;
    var screenPx = root.__OM_OPENPAAS_SCREEN_PX__;
    var screenPxW = screenPx && typeof screenPx.width === 'number' && screenPx.width > 0 ? screenPx.width : 0;
    var matchesScreenPx = screenPxW > 0
      && Math.abs(cw - screenPxW) <= Math.max(4, screenPxW * 0.02);
    var isPhysicalContainer = !isMenuLogical && (
      (isMenuPhysical && cw >= 640 && (cw / pr) >= 260)
      || (!hasMenu && matchesScreenPx && pr >= 2.5 && (cw / pr) >= 260 && (cw / pr) <= 480)
    );
    if (isPhysicalContainer) {
      cw = Math.max(1, Math.round(cw / pr));
      ch = Math.max(1, Math.round(ch / pr));
    }
    return { width: cw, height: ch };
  }

  function runFullscreen(kind, placement, opts) {
    var placementId = typeof placement === 'string' ? placement.trim() : '';
    if (!placementId) {
      emit('error', '', kind, { code: 'INVALID_PLACEMENT' });
      return Promise.resolve({ ok: false, rewarded: false, status: 'error', provider: PROVIDER, code: 'INVALID_PLACEMENT' });
    }
    if (inFlight) {
      emit('busy', placementId, kind, { code: 'AD_IN_FLIGHT' });
      return Promise.resolve({ ok: false, rewarded: false, status: 'busy', provider: PROVIDER, code: 'AD_IN_FLIGHT' });
    }
    if (kind === 'interstitial') {
      var decl = placementById[placementId];
      var minSec = decl && typeof decl.minIntervalSec === 'number' && decl.minIntervalSec > 0 ? decl.minIntervalSec : 0;
      if (minSec > 0 && lastInterstitialAt[placementId] && (Date.now() - lastInterstitialAt[placementId]) < minSec * 1000) {
        emit('cooldown', placementId, kind, { code: 'COOLDOWN_ACTIVE' });
        return Promise.resolve({ ok: false, rewarded: false, status: 'cooldown', provider: PROVIDER, code: 'COOLDOWN_ACTIVE' });
      }
    }

    var api = getHostApi();
    var creatorName = kind === 'rewarded' ? 'createRewardedVideoAd' : 'createInterstitialAd';
    if (!api || typeof api[creatorName] !== 'function') {
      emit('unavailable', placementId, kind, { code: 'OPENPAAS_API_UNAVAILABLE' });
      return Promise.resolve({ ok: false, rewarded: false, status: 'unavailable', provider: PROVIDER, code: 'OPENPAAS_API_UNAVAILABLE' });
    }
    var adUnitId = resolveUnitId(placementId, kind);
    if (!adUnitId) {
      emit('unavailable', placementId, kind, { code: 'OPENPAAS_UNIT_NOT_CONFIGURED' });
      return Promise.resolve({ ok: false, rewarded: false, status: 'unavailable', provider: PROVIDER, code: 'OPENPAAS_UNIT_NOT_CONFIGURED' });
    }
    if (isUnitCoolingDown(kind, adUnitId)) {
      emit('unavailable', placementId, kind, { code: 'OPENPAAS_COOLDOWN' });
      return Promise.resolve({ ok: false, rewarded: false, status: 'unavailable', provider: PROVIDER, code: 'OPENPAAS_COOLDOWN' });
    }

    inFlight = true;
    var startedAt = Date.now();
    var capturedGlobal = globalPauseHandler
      ? { onPause: globalPauseHandler.onPause, onResume: globalPauseHandler.onResume }
      : null;
    var callOnPause = opts && typeof opts.onPause === 'function' ? opts.onPause : null;
    var callOnResume = opts && typeof opts.onResume === 'function' ? opts.onResume : null;
    var muted = false;
    var paused = false;
    var resumed = false;

    function releasePauseAndAudio() {
      if (resumed) return;
      resumed = true;
      if (muted) {
        var releaseAudio = getAudioCtrl();
        if (releaseAudio) { try { releaseAudio.releaseMute('ads'); } catch (_) {} }
      }
      inFlight = false;
      syncPlatformState();
      if (paused) {
        emit('resume', placementId, kind);
        if (callOnResume) { try { callOnResume(); } catch (_) {} }
        if (capturedGlobal && typeof capturedGlobal.onResume === 'function') {
          try { capturedGlobal.onResume(); } catch (_) {}
        }
      }
    }

    emit('request', placementId, kind);
    var acquireAudio = getAudioCtrl();
    if (acquireAudio) {
      try {
        acquireAudio.acquireMute('ads');
        muted = true;
      } catch (_) {}
    }
    syncPlatformState();
    emit('pause', placementId, kind);
    paused = true;
    if (capturedGlobal && typeof capturedGlobal.onPause === 'function') {
      try { capturedGlobal.onPause(); } catch (_) {}
    }
    if (callOnPause) { try { callOnPause(); } catch (_) {} }

    var instance;
    try {
      instance = api[creatorName]({ adUnitId: adUnitId });
      if (!instance || typeof instance !== 'object') {
        throw new Error('OpenPaaS host returned invalid ad instance');
      }
    } catch (err) {
      var initCls = classifyError(err);
      if (initCls.cooldown) markCooldown(kind, adUnitId);
      emit(initCls.status, placementId, kind, { code: initCls.code, durationMs: Date.now() - startedAt });
      releasePauseAndAudio();
      return Promise.resolve(toErrorResult(initCls));
    }

    if (kind === 'rewarded' && typeof instance.setServerSideVerificationData === 'function') {
      try {
        var ssv = typeof root.__OM_OPENPAAS_SSV__ === 'function'
          ? root.__OM_OPENPAAS_SSV__(placementId)
          : (root.__OM_OPENPAAS_SSV__ || { customData: 'placement=' + placementId });
        if (ssv && (ssv.userId !== undefined || ssv.customData !== undefined)) {
          instance.setServerSideVerificationData(ssv);
        }
      } catch (_) {}
    }

    lastLoadAt[unitKey(kind, adUnitId)] = Date.now();

    return new Promise(function (resolve) {
      var settled = false;
      var errorReported = false;
      var showTriggered = false;
      var timer = setTimeout(function () {
        finish({ ok: false, rewarded: false, status: 'error', provider: PROVIDER, code: 'AD_LOAD_TIMEOUT' });
      }, LOAD_TIMEOUT_MS);
      unrefTimer(timer);

      function finish(result) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { if (instance.offLoad) instance.offLoad(onLoad); } catch (_) {}
        try { if (instance.offClose) instance.offClose(onClose); } catch (_) {}
        try { if (instance.offError) instance.offError(onError); } catch (_) {}
        safeDestroy(instance);

        if (kind === 'interstitial' && result.ok) {
          lastInterstitialAt[placementId] = Date.now();
        }
        emit(result.status, placementId, kind, { code: result.code, durationMs: Date.now() - startedAt });
        releasePauseAndAudio();
        resolve(result);
      }

      function onError(err) {
        if (settled || errorReported) return;
        errorReported = true;
        var cls = classifyError(err);
        if (cls.cooldown) markCooldown(kind, adUnitId);
        finish(toErrorResult(cls));
      }

      function onClose(res) {
        if (settled || !showTriggered) return;
        if (kind === 'rewarded') {
          if (res && res.isEnded === true) {
            finish({ ok: true, rewarded: true, status: 'rewarded', provider: PROVIDER });
          } else {
            finish({ ok: false, rewarded: false, status: 'dismissed', provider: PROVIDER });
          }
        } else {
          finish({ ok: true, rewarded: false, status: 'completed', provider: PROVIDER });
        }
      }

      function onLoad() {
        if (settled || showTriggered) return;
        showTriggered = true;
        clearTimeout(timer);
        timer = setTimeout(function () {
          finish({ ok: false, rewarded: false, status: 'error', provider: PROVIDER, code: 'AD_SHOW_TIMEOUT' });
        }, SHOW_TIMEOUT_MS);
        unrefTimer(timer);
        emit('impression', placementId, kind);
        if (settled) return;
        try {
          attachRejection(instance.show(), onError);
        } catch (err) {
          onError(err);
        }
      }

      try {
        instance.onLoad(onLoad);
        instance.onClose(onClose);
        instance.onError(onError);
        attachRejection(instance.load(), onError);
      } catch (err) {
        onError(err);
      }
    });
  }

  function destroyBanner(record) {
    if (!record || record.destroyed) return;
    record.destroyed = true;
    try { if (record.cancelLoad) record.cancelLoad(); } catch (_) {}
    record.cancelLoad = null;
    try { if (record.onLoad && record.instance.offLoad) record.instance.offLoad(record.onLoad); } catch (_) {}
    try { if (record.onError && record.instance.offError) record.instance.offError(record.onError); } catch (_) {}
    safeHide(record.instance);
    safeDestroy(record.instance);
  }

  function emitPostShowBannerError(placementId, adUnitId, record, err) {
    if (record.destroyed || activeBanners[placementId] !== record) return;
    var c = classifyError(err);
    var now = Date.now();
    var seen = record.postShowErrors;
    var keys = Object.keys(seen);
    for (var i = 0; i < keys.length; i++) {
      if ((now - seen[keys[i]]) >= BANNER_POST_SHOW_DEDUP_MS) {
        delete seen[keys[i]];
      }
    }
    var sig = c.code + ':' + (c.errMsg || '');
    if (seen[sig] !== undefined && (now - seen[sig]) < BANNER_POST_SHOW_DEDUP_MS) {
      return;
    }
    seen[sig] = now;
    if (c.cooldown) markCooldown('banner', adUnitId);
    emit(c.status, placementId, 'banner', { code: c.code });
  }

  var adsApi = {
    get provider() { return PROVIDER; },
    isAvailable: function (placement, kind) {
      var placementId = typeof placement === 'string' ? placement.trim() : '';
      if (!placementId) return false;
      var api = getHostApi();
      if (!api) return false;
      var decl = placementById[placementId];
      var resolvedKind = kind || (decl && decl.kind) || 'rewarded';
      var adUnitId = resolveUnitId(placementId, resolvedKind);
      if (!adUnitId) return false;
      if (resolvedKind === 'rewarded' && typeof api.createRewardedVideoAd !== 'function') return false;
      if (resolvedKind === 'interstitial' && typeof api.createInterstitialAd !== 'function') return false;
      if (resolvedKind === 'banner' && typeof api.createBannerAd !== 'function') return false;
      return !isUnitCoolingDown(resolvedKind, adUnitId);
    },
    showRewarded: function (placement, opts) { return runFullscreen('rewarded', placement, opts); },
    showInterstitial: function (placement, opts) { return runFullscreen('interstitial', placement, opts); },
    showBanner: function (placement, opts) {
      var placementId = typeof placement === 'string' ? placement.trim() : '';
      if (!placementId) {
        return Promise.resolve({ ok: false, rewarded: false, status: 'error', provider: PROVIDER, code: 'INVALID_PLACEMENT' });
      }
      var api = getHostApi();
      if (!api || typeof api.createBannerAd !== 'function') {
        emit('unavailable', placementId, 'banner', { code: 'OPENPAAS_API_UNAVAILABLE' });
        return Promise.resolve({ ok: false, rewarded: false, status: 'unavailable', provider: PROVIDER, code: 'OPENPAAS_API_UNAVAILABLE' });
      }
      var adUnitId = resolveUnitId(placementId, 'banner');
      if (!adUnitId) {
        emit('unavailable', placementId, 'banner', { code: 'OPENPAAS_UNIT_NOT_CONFIGURED' });
        return Promise.resolve({ ok: false, rewarded: false, status: 'unavailable', provider: PROVIDER, code: 'OPENPAAS_UNIT_NOT_CONFIGURED' });
      }
      if (isUnitCoolingDown('banner', adUnitId)) {
        emit('unavailable', placementId, 'banner', { code: 'OPENPAAS_COOLDOWN' });
        return Promise.resolve({ ok: false, rewarded: false, status: 'unavailable', provider: PROVIDER, code: 'OPENPAAS_COOLDOWN' });
      }
      if (activeBanners[placementId]) {
        var prev = activeBanners[placementId];
        delete activeBanners[placementId];
        destroyBanner(prev);
      }

      var containerSize = resolveBannerContainerSize(api);
      var cw = containerSize.width;
      var ch = containerSize.height;
      var reqW = opts && typeof opts.width === 'number' && isFinite(opts.width) && opts.width > 0 ? opts.width : cw;
      var w = Math.max(1, Math.min(reqW, cw));
      var h = 60;
      var left = Math.max(0, Math.floor((cw - w) / 2));
      var top = (opts && opts.position === 'top') ? 0 : Math.max(0, Math.floor(ch - h));
      lastLoadAt[unitKey('banner', adUnitId)] = Date.now();

      var instance;
      try {
        instance = api.createBannerAd({ adUnitId: adUnitId, style: { left: left, top: top, width: w, height: h } });
        if (!instance || typeof instance !== 'object') {
          throw new Error('OpenPaaS host returned invalid banner ad instance');
        }
      } catch (err) {
        var cls = classifyError(err);
        if (cls.cooldown) markCooldown('banner', adUnitId);
        emit(cls.status, placementId, 'banner', { code: cls.code });
        return Promise.resolve(toErrorResult(cls));
      }

      var record = {
        instance: instance,
        destroyed: false,
        onError: null,
        onLoad: null,
        cancelLoad: null,
        postShowErrors: Object.create(null)
      };
      activeBanners[placementId] = record;
      emit('request', placementId, 'banner');
      if (record.destroyed || activeBanners[placementId] !== record) {
        return Promise.resolve({ ok: false, rewarded: false, status: 'unavailable', provider: PROVIDER, code: 'OPENPAAS_BANNER_DISMISSED' });
      }

      var cycleErrorReported = false;
      var capturedCycleError;
      var hasCapturedCycleError = false;

      function failActiveBanner(err, codeOverride) {
        // Clear cancelLoad before destroying so failure codes are not shadowed by OPENPAAS_BANNER_DISMISSED.
        record.cancelLoad = null;
        if (activeBanners[placementId] === record) {
          delete activeBanners[placementId];
        }
        destroyBanner(record);
        if (codeOverride) {
          if (!cycleErrorReported) {
            cycleErrorReported = true;
            emit('error', placementId, 'banner', { code: codeOverride });
          }
          return { ok: false, rewarded: false, status: 'error', provider: PROVIDER, code: codeOverride };
        }
        var effectiveErr = readErrInfo(err).errCode === undefined && hasCapturedCycleError
          ? capturedCycleError
          : err;
        var c = classifyError(effectiveErr);
        if (!cycleErrorReported) {
          cycleErrorReported = true;
          if (c.cooldown) markCooldown('banner', adUnitId);
          emit(c.status, placementId, 'banner', { code: c.code });
        }
        return toErrorResult(c);
      }

      var hasOnLoad = typeof instance.onLoad === 'function';
      return new Promise(function (resolve) {
        var settled = false;
        var showQueued = false;

        function isCancelled() {
          return settled || record.destroyed || activeBanners[placementId] !== record;
        }

        function finish(res) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          record.cancelLoad = null;
          if (record.onLoad) {
            try { if (instance.offLoad) instance.offLoad(record.onLoad); } catch (_) {}
            record.onLoad = null;
          }
          resolve(res);
        }
        function finishWithFailure(err, codeOverride) {
          if (settled) return;
          finish(failActiveBanner(err, codeOverride));
        }
        function finishWithShowRejection(err) {
          if (settled) return;
          if (readErrInfo(err).errCode === undefined && !hasCapturedCycleError) {
            Promise.resolve().then(function () {
              if (!settled) finish(failActiveBanner(err));
            });
            return;
          }
          finishWithFailure(err);
        }
        function cancelPending() {
          finish({ ok: false, rewarded: false, status: 'unavailable', provider: PROVIDER, code: 'OPENPAAS_BANNER_DISMISSED' });
        }
        function invokeShowOnce() {
          if (showQueued) return;
          if (isCancelled()) {
            if (!settled) cancelPending();
            return;
          }
          showQueued = true;
          var skipped = false;
          Promise.resolve().then(function () {
            if (isCancelled()) {
              skipped = true;
              return undefined;
            }
            return instance.show();
          }).then(function () {
            if (skipped || settled) return;
            if (record.destroyed || activeBanners[placementId] !== record) {
              cancelPending();
              return;
            }
            if (hasCapturedCycleError) {
              finishWithFailure(capturedCycleError);
              return;
            }
            emit('impression', placementId, 'banner');
            emit('completed', placementId, 'banner');
            finish({ ok: true, rewarded: false, status: 'completed', provider: PROVIDER });
          }, function (err) {
            if (skipped) return;
            finishWithShowRejection(err);
          });
        }
        var timer = setTimeout(function () {
          finishWithFailure(null, 'OPENPAAS_BANNER_TIMEOUT');
        }, LOAD_TIMEOUT_MS);
        unrefTimer(timer);
        record.cancelLoad = cancelPending;
        var onError = function (err) {
          if (record.destroyed || activeBanners[placementId] !== record) return;
          if (!settled) {
            if (!hasCapturedCycleError) {
              capturedCycleError = err;
              hasCapturedCycleError = true;
            }
            finishWithFailure(err);
            return;
          }
          emitPostShowBannerError(placementId, adUnitId, record, err);
        };
        record.onError = onError;
        try {
          if (instance.onError) instance.onError(onError);
          if (hasOnLoad) {
            var onLoad = function () {
              invokeShowOnce();
            };
            record.onLoad = onLoad;
            instance.onLoad(onLoad);
          } else {
            invokeShowOnce();
          }
        } catch (err) {
          finishWithFailure(err);
        }
      });
    },
    hideBanner: function (placement) {
      if (placement !== undefined && placement !== null) {
        var placementId = typeof placement === 'string' ? placement.trim() : '';
        if (placementId && activeBanners[placementId]) {
          var rec = activeBanners[placementId];
          delete activeBanners[placementId];
          destroyBanner(rec);
        }
        return;
      }
      var keys = Object.keys(activeBanners);
      for (var k = 0; k < keys.length; k++) {
        var entry = activeBanners[keys[k]];
        delete activeBanners[keys[k]];
        destroyBanner(entry);
      }
    },
    setPauseHandler: function (handler) {
      globalPauseHandler = handler && typeof handler === 'object'
        ? {
            onPause: typeof handler.onPause === 'function' ? handler.onPause : undefined,
            onResume: typeof handler.onResume === 'function' ? handler.onResume : undefined
          }
        : null;
    },
    trackButtonShown: function (placement, kind) {
      var placementId = typeof placement === 'string' ? placement.trim() : '';
      if (!placementId) return;
      var decl = placementById[placementId];
      emit('button_shown', placementId, kind || (decl && decl.kind) || 'rewarded');
    },
    onEvent: function (listener) {
      if (typeof listener !== 'function') return function () {};
      listeners.add(listener);
      return function () { listeners.delete(listener); };
    }
  };

  var platformApi = {
    id: function () { return PROVIDER; },
    language: readPlatformLanguage,
    isAudioEnabled: isPlatformAudioEnabled,
    isPaused: isPlatformPaused,
    isExternalCallsSupported: function () { return false; },
    isExternalLinksAllowed: function () { return false; },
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

  function initOpenPaaSSdk() {
    return Promise.resolve({
      ok: true,
      provider: PROVIDER,
      platformId: PROVIDER,
      language: readPlatformLanguage(),
      isAudioEnabled: isPlatformAudioEnabled(),
      isPaused: isPlatformPaused()
    });
  }

  ${readExistingSnippet}
  existing.init = initOpenPaaSSdk;
  existing.platform = platformApi;
  existing.ads = adsApi;
  ${installGlobalsSnippet}
${stdModules}
  if (existing && typeof existing.onEvent === 'function') {
    existing.onEvent(function (ev) {
      if (!ev || ev.module !== 'core') return;
      if (ev.type === 'hostHide') {
        hostHidden = true;
        syncPlatformState();
      } else if (ev.type === 'hostShow') {
        hostHidden = false;
        syncPlatformState();
      } else if (ev.type === 'audioInterruptBegin') {
        audioInterrupted = true;
        syncPlatformState();
      } else if (ev.type === 'audioInterruptEnd') {
        audioInterrupted = false;
        syncPlatformState();
      }
    });
  }
${presenterSnippet}
})();
`;
}

/** Injects `<script src="./openpaas-ads-bridge.js"></script>` into `<head>` (or top of document) if no active executable tag exists. */
export function injectOpenPaaSBridgeHtml(html: string, scriptPath = `./${OPENPAAS_BRIDGE_SCRIPT_FILE}`): string {
  return injectScriptTagsHtml(html, [
    { markerAttr: 'data-om-openpaas-bridge', src: scriptPath, allowHttps: false },
  ]);
}
