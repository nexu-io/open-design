/**
 * Channel-agnostic OpenDesignGameSDK wrapper for Master Hunter 3D.
 * Uses optional chaining so the template runs standalone, in Studio preview,
 * Online Share, Playgama, SUD OpenPaaS, WeChat MiniGame, and Douyin MiniGame.
 */
const getSdk = () => window.OpenDesignGameSDK;

let readySent = false;
let gameplayActive = false;

export async function initSdk({ onAudioChange, onPauseChange, onAdPause, onAdResume }) {
  const sdk = getSdk();
  try {
    await sdk?.init?.();
  } catch {
    // Keep playable if host init is unavailable or rejects.
  }

  sdk?.platform?.onAudioChange?.(enabled => onAudioChange?.(Boolean(enabled)));
  sdk?.platform?.onPauseChange?.(paused => onPauseChange?.(Boolean(paused)));

  if (sdk?.platform?.isAudioEnabled === false) onAudioChange?.(false);
  if (sdk?.platform?.isPaused === true) onPauseChange?.(true);

  sdk?.ads?.setPauseHandler?.({
    onPause: () => onAdPause?.(),
    onResume: () => onAdResume?.(),
  });

  const vp = sdk?.device?.getViewport?.();
  if (vp) {
    const capsuleBottom = vp.menuButton ? vp.menuButton.bottom + 8 : 0;
    const topInset = Math.max(0, vp.safeArea?.top ?? 0, capsuleBottom);
    if (topInset > 0) document.documentElement.style.setProperty('--sdk-top-inset', `${topInset}px`);
  }
}

export function signalReady() {
  if (readySent) return;
  readySent = true;
  const lifecycle = getSdk()?.lifecycle;
  lifecycle?.firstFrameReady?.();
  lifecycle?.ready?.();
}

export function syncGameplayLifecycle(active) {
  const next = Boolean(active);
  if (next === gameplayActive) return;
  gameplayActive = next;
  const lifecycle = getSdk()?.lifecycle;
  if (next) lifecycle?.gameplayStart?.();
  else lifecycle?.gameplayStop?.();
}

export async function loadSave(key, fallback) {
  const storage = getSdk()?.storage;
  if (storage?.getJson) {
    try {
      const value = await storage.getJson(key, fallback);
      return value ?? fallback;
    } catch {
      return fallback;
    }
  }
  try {
    const raw = window.localStorage?.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

export async function writeSave(key, value) {
  const storage = getSdk()?.storage;
  if (storage?.setJson) {
    try {
      return await storage.setJson(key, value);
    } catch {
      // Fall through to local fallback.
    }
  }
  try {
    window.localStorage?.setItem(key, JSON.stringify(value));
  } catch {
    // Progress remains available in memory.
  }
  return { ok: true, provider: 'local' };
}

export function canOfferExtraTimeAd() {
  const ads = getSdk()?.ads;
  if (!ads?.showRewarded) return false;
  return ads.isAvailable?.('extra_time') !== false;
}

export function trackExtraTimeAdShown() {
  getSdk()?.ads?.trackButtonShown?.('extra_time');
}

export async function showExtraTimeAd({ onPause, onResume }) {
  const ads = getSdk()?.ads;
  if (!ads?.showRewarded) return { ok: false, rewarded: false, status: 'unavailable' };
  const res = await ads.showRewarded('extra_time', { onPause, onResume });
  if (res.rewarded === true) {
    return { ok: true, rewarded: true, status: res.status ?? 'rewarded' };
  }
  return { ok: false, rewarded: false, status: res.status ?? 'dismissed' };
}

export async function showStageClearAd({ onPause, onResume }) {
  const ads = getSdk()?.ads;
  if (!ads?.showInterstitial) return { ok: false, rewarded: false, status: 'unavailable' };
  return ads.showInterstitial('stage_clear', { onPause, onResume });
}

export function submitScore(score) {
  if (Number.isFinite(score) && score > 0) {
    getSdk()?.engagement?.submitScore?.(score)?.catch?.(() => {});
  }
}

export function vibrate(style = 'light') {
  getSdk()?.device?.vibrate?.(style);
}
