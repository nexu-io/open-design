/**
 * PlayableShell — single-master top-slot config hydrator, MRAID dual-gate lifecycle,
 * visibility/blur pause coordinator, and multi-network CTA dispatcher.
 * Zero floating tuning HUD: live tuning belongs to Studio's native panel.
 */

function deepClone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function mergeObject(target, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return target;
  for (const [key, val] of Object.entries(patch)) {
    if (val === undefined) continue;
    if (val && typeof val === 'object' && !Array.isArray(val) && target[key] && typeof target[key] === 'object' && !Array.isArray(target[key])) {
      mergeObject(target[key], val);
    } else {
      target[key] = deepClone(val);
    }
  }
  return target;
}

/**
 * Hydrate a single-master top-level config from defaults, injected window.__OM_PLAYABLE_CONFIG__,
 * and URL query overrides (?diff=, ?lang=, ?cta=, ?ios=, ?android=, ?level=, ?mode=).
 */
export function hydrateConfig(defaults, search = globalThis.location?.search ?? '') {
  const cfg = deepClone(defaults ?? {});
  const injected = typeof globalThis !== 'undefined' ? globalThis.__OM_PLAYABLE_CONFIG__ : undefined;
  if (injected && typeof injected === 'object') mergeObject(cfg, injected);

  const params = new URLSearchParams(typeof search === 'string' ? search : '');
  const diff = params.get('diff') || params.get('difficulty');
  if (diff) cfg.difficulty = diff;
  const lang = params.get('lang');
  if (lang) cfg.lang = lang;
  const cta = params.get('cta');
  if (cta) {
    if (cfg.cta && typeof cfg.cta === 'object') cfg.cta.label = cta;
    else cfg.cta = cta;
  }
  const ios = params.get('ios');
  const android = params.get('android');
  if (ios || android) {
    cfg.store = { ...(cfg.store && typeof cfg.store === 'object' ? cfg.store : {}), ...(ios ? { ios } : {}), ...(android ? { android } : {}) };
  }
  const levelRaw = params.get('level');
  if (levelRaw !== null && levelRaw !== '') {
    const parsed = Number.parseInt(levelRaw, 10);
    if (Number.isFinite(parsed) && parsed >= 1) cfg.startLevel = parsed;
  }
  const mode = params.get('mode');
  if (mode) cfg.mode = mode;
  return cfg;
}

export function createPlayableShell(options = {}) {
  const config = options.config ?? {};
  const allowWindowOpen = options.allowWindowOpen !== false && config.allowWindowOpen !== false;
  const onPauseChange = typeof options.onPauseChange === 'function' ? options.onPauseChange : null;
  const onCta = typeof options.onCta === 'function' ? options.onCta : null;
  const nowFn = () => globalThis.performance?.now?.() ?? Date.now();

  const pauseReasons = new Set();
  const adEvents = [];
  if (typeof globalThis !== 'undefined') globalThis.__adEvents = adEvents;

  let lastCtaAt = -1e9;
  let started = false;
  let disposed = false;

  const track = (name, data = {}) => {
    adEvents.push({ name, t: +(nowFn() / 1000).toFixed(2), ...data });
    if (adEvents.length > 200) adEvents.splice(0, adEvents.length - 200);
  };

  const setPaused = (reason, on) => {
    const prev = pauseReasons.size > 0;
    if (on) pauseReasons.add(reason);
    else pauseReasons.delete(reason);
    const next = pauseReasons.size > 0;
    if (prev !== next) onPauseChange?.(next, [...pauseReasons]);
    return next;
  };

  const storeUrl = () => {
    const store = config.store ?? {};
    const ua = globalThis.navigator?.userAgent ?? '';
    const isAndroid = /android/i.test(ua);
    return (isAndroid ? store.android : store.ios) || store.ios || store.android || '';
  };

  const openStore = (source = 'cta') => {
    const now = nowFn();
    if (now - lastCtaAt < 300) return false;
    lastCtaAt = now;
    track('cta_click', { source });
    onCta?.(source);
    const url = storeUrl();
    try {
      if (typeof globalThis.__omCta === 'function') { globalThis.__omCta(url, source); return true; }
      if (globalThis.mraid?.open) { globalThis.mraid.open(url); return true; }
      if (globalThis.FbPlayableAd?.onCTAClick) { globalThis.FbPlayableAd.onCTAClick(); return true; }
      if (globalThis.ExitApi?.exit) { globalThis.ExitApi.exit(); return true; }
      if (globalThis.playableSDK?.openAppStore) { globalThis.playableSDK.openAppStore(); return true; }
      if (globalThis.TencentGDT?.NATIVE?.doClick) { globalThis.TencentGDT.NATIVE.doClick(); return true; }
      if (typeof globalThis.openAppStore === 'function') { globalThis.openAppStore(); return true; }
      if (typeof globalThis.install === 'function') { globalThis.install(); return true; }
    } catch {}
    try {
      if (globalThis.parent && globalThis.parent !== globalThis) {
        globalThis.parent.postMessage({ type: 'openmotion:cta', url, source }, '*');
      }
    } catch {}
    if (allowWindowOpen && url && typeof globalThis.open === 'function') {
      globalThis.open(url, '_blank', 'noopener');
    }
    return true;
  };

  const whenVisible = (startFn) => {
    const mraid = globalThis.mraid;
    const launch = () => {
      if (started || disposed) return;
      started = true;
      try { globalThis.gameReady?.(); } catch {}
      startFn?.();
    };
    if (!mraid) {
      launch();
      return;
    }
    let mraidReady = typeof mraid.getState === 'function' ? mraid.getState() !== 'loading' : true;
    let mraidViewable = Boolean(mraid.isViewable?.());
    let viewableChanged = false;
    const syncContainer = () => {
      const active = mraidReady && mraidViewable;
      setPaused('container', !active);
      if (active) launch();
    };
    mraid.addEventListener?.('ready', () => {
      mraidReady = true;
      if (!viewableChanged && typeof mraid.isViewable === 'function') mraidViewable = Boolean(mraid.isViewable());
      syncContainer();
    });
    mraid.addEventListener?.('viewableChange', (on) => {
      viewableChanged = true;
      mraidViewable = Boolean(on);
      syncContainer();
    });
    syncContainer();
  };

  const onVisibility = () => setPaused('page', Boolean(globalThis.document?.hidden));
  const onBlur = () => setPaused('blur', true);
  const onFocus = () => setPaused('blur', false);

  if (globalThis.document?.hidden) setPaused('page', true);
  globalThis.document?.addEventListener?.('visibilitychange', onVisibility);
  globalThis.addEventListener?.('blur', onBlur);
  globalThis.addEventListener?.('focus', onFocus);

  return {
    config,
    track,
    setPaused,
    openStore,
    storeUrl,
    whenVisible,
    isPaused: () => pauseReasons.size > 0,
    getPauseReasons: () => [...pauseReasons],
    getEvents: () => adEvents.slice(-40),
    notifyEndCard: () => {
      track('end_card');
      try { globalThis.gameEnd?.(); } catch {}
    },
    notifyReplay: () => {
      track('replay');
      try { globalThis.gameRetry?.(); } catch {}
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      globalThis.document?.removeEventListener?.('visibilitychange', onVisibility);
      globalThis.removeEventListener?.('blur', onBlur);
      globalThis.removeEventListener?.('focus', onFocus);
    },
  };
}
