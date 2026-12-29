/**
 * Default silent Web Fallback SDK HTML injector for `web_publish` and standalone web hosts
 * where no channel-specific host bridge (Playgama, Studio preview mock, SUD OpenPaaS) runs.
 *
 * - Installs `window.OpenDesignGameSDK` plus compatibility aliases (`OpenGameSDK`, `GameBridge`,
 *   `OpenGamePlaygama`) via `GAME_SDK_CONFIG`.
 * - Never overwrites a pre-installed host bridge or non-`'web'` `ads` adapter.
 * - Silences monetization (`ads.isAvailable()` returns `false`; `showRewarded` /
 *   `showInterstitial` / `showBanner` resolve quietly with `status: 'unavailable'`,
 *   `code: 'AD_PLATFORM_UNSUPPORTED'`, zero UI modals, zero network calls).
 * - Reuses `buildStandaloneAudioGuardSnippet()` and `buildStandardSdkModulesSnippet('web', ...)`.
 * - Namespaces `storage` per `gameId` (`og:<safeGameId>:`) and degrades safely to in-memory
 *   storage when `localStorage` throws (for example inside sandboxed snapshots without
 *   `allow-same-origin`).
 */
import {
  buildInstallSdkGlobalsSnippet,
  buildReadOrInitSdkGlobalSnippet,
  buildStandaloneAudioGuardSnippet,
  buildStandardSdkModulesSnippet,
  extractExecutableScriptTags,
  findFirstExecutableHtmlAnchor,
  safeJson,
} from '../../packages/opengame-sdk/src/bridges/common.ts';
import { GAME_SDK_CONFIG } from './config.ts';

export interface WebFallbackAnalyticsOptions {
  enabled?: boolean;
  endpoint?: string;
  spmA?: number;
  scopeId?: string;
  environment?: 'prod' | 'test';
  captureRuntimeErrors?: boolean;
}

export interface WebFallbackSdkOptions {
  gameId?: string;
  publicationId?: string;
  publishVersion?: string;
  channel?: string;
  namespace?: string;
  analytics?: WebFallbackAnalyticsOptions;
  isExternalCallsSupported?: boolean;
  isExternalLinksAllowed?: boolean;
}

const FALLBACK_MARKER_ATTR = 'data-om-game-sdk-fallback';

function resolveWebFallbackNamespace(options: WebFallbackSdkOptions): string {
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

function hasExecutableFallbackScript(html: string): boolean {
  for (const tag of extractExecutableScriptTags(html)) {
    if (new RegExp(`(?:^|[\\s/])${FALLBACK_MARKER_ATTR}(?:\\s*=|[\\s/>]|$)`, 'i').test(tag.attrs)) {
      return true;
    }
  }
  return false;
}

/**
 * Generates the inline `<script data-om-game-sdk-fallback="1">` block implementing the default
 * silent Web Fallback `OpenDesignGameSDK` runtime (ES5-compatible).
 */
export function buildWebFallbackSdkScript(options: WebFallbackSdkOptions = {}): string {
  const namespace = resolveWebFallbackNamespace(options);
  const audioGuardSnippet = buildStandaloneAudioGuardSnippet();
  const readExistingSnippet = buildReadOrInitSdkGlobalSnippet('root', 'existing');
  const installGlobalsSnippet = buildInstallSdkGlobalsSnippet('root', 'existing');
  const hasTracertConfig = Boolean(
    options.analytics
    && typeof options.analytics.endpoint === 'string'
    && options.analytics.endpoint.trim().length > 0
    && typeof options.analytics.spmA === 'number'
    && Number.isFinite(options.analytics.spmA)
    && options.analytics.spmA > 0,
  );
  const externalCallsSupported = options.isExternalCallsSupported !== false;
  const externalLinksAllowed = options.isExternalLinksAllowed !== false;
  const standardModulesSnippet = buildStandardSdkModulesSnippet('web', {
    namespace,
    preserveExisting: true,
    analytics: {
      transport: hasTracertConfig ? 'tracert' : 'noop',
      enabled: options.analytics?.enabled !== false,
      gameId: options.gameId,
      scopeId: options.analytics?.scopeId ?? options.gameId,
      publicationId: options.publicationId,
      publishVersion: options.publishVersion,
      channel: options.channel ?? 'web_publish',
      endpoint: options.analytics?.endpoint,
      spmA: options.analytics?.spmA,
      environment: options.analytics?.environment ?? 'prod',
      captureRuntimeErrors: options.analytics?.captureRuntimeErrors === true,
    },
  });
  const primaryNameJson = safeJson(GAME_SDK_CONFIG.globalName);

  return `<script ${FALLBACK_MARKER_ATTR}="1">
(function () {
  var root = typeof globalThis !== 'undefined' ? globalThis : window;
  if (root.__omWebFallbackSdkInstalled) return;
  if (
    root.__omPlaygamaBridgeInstalled
    || root.__omGameAdsMockInstalled
    || root.__omOpenPaaSAdsBridgeInstalled
    || root.__omOpenPaaSAdsInstalled
  ) {
    return;
  }

  ${readExistingSnippet}
  if (
    existing.ads
    && typeof existing.ads === 'object'
    && typeof existing.ads.provider === 'string'
    && existing.ads.provider
    && existing.ads.provider !== 'web'
  ) {
    return;
  }

  root.__omWebFallbackSdkInstalled = true;
${audioGuardSnippet}

  var doc = root.document || null;
  var visibilityHidden = Boolean(doc && (doc.hidden === true || doc.visibilityState === 'hidden'));
  var audioListeners = new Set();
  var pauseListeners = new Set();
  var adEventListeners = new Set();
  var globalPauseHandler = null;

  function getAudioCtrl() {
    var ctrl = root.__OM_AUDIO_GUARD_CTRL__;
    return ctrl && typeof ctrl.acquireMute === 'function' && typeof ctrl.releaseMute === 'function' ? ctrl : null;
  }

  function readLanguage() {
    try {
      return root.navigator && root.navigator.language ? String(root.navigator.language).slice(0, 2) : 'en';
    } catch (_) {
      return 'en';
    }
  }

  function isAudioEnabledNow() {
    var ac = getAudioCtrl();
    var guardMuted = Boolean(ac && typeof ac.isMuted === 'function' && ac.isMuted());
    return !visibilityHidden && !guardMuted;
  }

  if (visibilityHidden) {
    var initialAc = getAudioCtrl();
    if (initialAc) {
      try { initialAc.acquireMute('web_visibility'); } catch (_) {}
    }
  }

  if (doc && typeof doc.addEventListener === 'function') {
    doc.addEventListener('visibilitychange', function () {
      var nextHidden = Boolean(doc.hidden === true || doc.visibilityState === 'hidden');
      if (nextHidden === visibilityHidden) return;
      visibilityHidden = nextHidden;
      var ac = getAudioCtrl();
      if (ac) {
        try {
          if (visibilityHidden) ac.acquireMute('web_visibility');
          else ac.releaseMute('web_visibility');
        } catch (_) {}
      }
      var audioEnabled = isAudioEnabledNow();
      audioListeners.forEach(function (fn) { try { fn(audioEnabled); } catch (_) {} });
      pauseListeners.forEach(function (fn) { try { fn(visibilityHidden); } catch (_) {} });
    });
  }

  function unsupportedAdResult() {
    return Promise.resolve({
      ok: false,
      rewarded: false,
      status: 'unavailable',
      provider: 'web',
      code: 'AD_PLATFORM_UNSUPPORTED'
    });
  }

  var platformApi = {
    id: function () { return 'web'; },
    language: readLanguage,
    isAudioEnabled: isAudioEnabledNow,
    isPaused: function () { return visibilityHidden; },
    isExternalCallsSupported: function () { return ${externalCallsSupported ? 'true' : 'false'}; },
    isExternalLinksAllowed: function () { return ${externalLinksAllowed ? 'true' : 'false'}; },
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
    get provider() { return 'web'; },
    isAvailable: function () { return false; },
    isInterstitialSupported: function () { return false; },
    isRewardedSupported: function () { return false; },
    showRewarded: unsupportedAdResult,
    showInterstitial: unsupportedAdResult,
    showBanner: unsupportedAdResult,
    hideBanner: function () {},
    trackButtonShown: function () {},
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

  function initWebSdk() {
    return Promise.resolve({
      ok: true,
      provider: 'web',
      platformId: 'web',
      language: readLanguage(),
      isAudioEnabled: isAudioEnabledNow(),
      isPaused: visibilityHidden
    });
  }

  if (!existing.primaryGlobal) existing.primaryGlobal = ${primaryNameJson};
  if (!existing.provider) existing.provider = 'web';
  if (typeof existing.init !== 'function') existing.init = initWebSdk;
  if (!(existing.platform && typeof existing.platform === 'object')) existing.platform = platformApi;
  if (!(existing.ads && typeof existing.ads === 'object')) existing.ads = adsApi;
  ${installGlobalsSnippet}
${standardModulesSnippet}
})();
</script>`;
}

/**
 * Idempotently injects the silent Web Fallback SDK script right after the first active
 * `<head>` / `<body>` / `<html>` / `<!doctype>` anchor, ignoring comments and inline script strings.
 */
export function injectWebFallbackSdkHtml(
  rawHtml: Buffer | string,
  options: WebFallbackSdkOptions = {},
): Buffer {
  const buf = Buffer.isBuffer(rawHtml) ? rawHtml : Buffer.from(rawHtml, 'utf8');
  const html = buf.toString('utf8');
  if (hasExecutableFallbackScript(html)) return buf;
  const script = buildWebFallbackSdkScript(options);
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
