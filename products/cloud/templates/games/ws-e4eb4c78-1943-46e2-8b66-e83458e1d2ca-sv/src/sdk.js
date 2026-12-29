/**
 * Channel-agnostic OpenDesignGameSDK baseline adapter (Tier-1) for ws-e4eb4c78-1943-46e2-8b66-e83458e1d2ca-sv.
 * Works standalone, in Studio preview, Online Share, Playgama, SUD OpenPaaS,
 * WeChat MiniGame, and Douyin MiniGame without external dependencies.
 */
const getSdk = () => window.OpenDesignGameSDK;

const cache = new Map();
const trackedContexts = new Set();
let audioPatched = false;
let hostAudioEnabled = true;
let readySent = false;
let gameplayActive = false;
let bootstrapped = false;

function patchAudioContexts() {
  if (audioPatched || typeof window === 'undefined') return;
  audioPatched = true;
  for (const key of ['AudioContext', 'webkitAudioContext']) {
    const Native = window[key];
    if (typeof Native !== 'function') continue;
    const Wrapped = function (...args) {
      const ctx = new Native(...args);
      trackedContexts.add(ctx);
      if (!hostAudioEnabled && typeof ctx.suspend === 'function') {
        ctx.suspend().catch(() => {});
      }
      return ctx;
    };
    Wrapped.prototype = Native.prototype;
    try { Object.setPrototypeOf(Wrapped, Native); } catch {}
    try { window[key] = Wrapped; } catch {}
  }
}

patchAudioContexts();

function applyHostAudio(enabled) {
  hostAudioEnabled = Boolean(enabled);
  for (const ctx of trackedContexts) {
    try {
      if (hostAudioEnabled && ctx.state === 'suspended') ctx.resume?.().catch?.(() => {});
      else if (!hostAudioEnabled && ctx.state === 'running') ctx.suspend?.().catch?.(() => {});
    } catch {}
  }
  if (typeof document !== 'undefined') {
    for (const el of document.querySelectorAll('audio, video')) {
      try { el.muted = !hostAudioEnabled; } catch {}
    }
  }
}

export const sdkStorage = {
  getItem(key) {
    if (cache.has(key)) return cache.get(key);
    let local = null;
    try { local = window.localStorage?.getItem(key) ?? null; } catch {}
    const storage = getSdk()?.storage;
    if (storage?.get) {
      Promise.resolve(storage.get(key)).then((val) => {
        if (typeof val === 'string') cache.set(key, val);
      }).catch(() => {});
    }
    return local;
  },
  setItem(key, value) {
    const str = String(value);
    cache.set(key, str);
    const storage = getSdk()?.storage;
    if (storage?.set) {
      Promise.resolve(storage.set(key, str)).catch(() => {});
    }
    try { window.localStorage?.setItem(key, str); } catch {}
  },
  removeItem(key) {
    cache.delete(key);
    const storage = getSdk()?.storage;
    if (storage?.remove) {
      Promise.resolve(storage.remove(key)).catch(() => {});
    }
    try { window.localStorage?.removeItem(key); } catch {}
  },
  clear() {
    cache.clear();
    const storage = getSdk()?.storage;
    if (storage?.clear) {
      Promise.resolve(storage.clear()).catch(() => {});
    }
    try { window.localStorage?.clear(); } catch {}
  },
};

function readPhase() {
  const st = window.__omGame?.getState?.();
  if (typeof st === 'string') return st;
  if (st && typeof st.phase === 'string') return st.phase;
  return 'ready';
}

function syncLifecycle(phase) {
  const active = phase === 'playing';
  if (active === gameplayActive) return;
  gameplayActive = active;
  const lifecycle = getSdk()?.lifecycle;
  if (active) lifecycle?.gameplayStart?.();
  else lifecycle?.gameplayStop?.();
}

export function bootstrapGameSdk(id = 'ws-e4eb4c78-1943-46e2-8b66-e83458e1d2ca-sv') {
  if (bootstrapped) return;
  bootstrapped = true;

  const progressKey = `${id}:sdk-progress`;
  let bestScore = 0;
  let bestLevel = 0;

  const persistProgress = () => {
    const stats = window.__omGame?.getStats?.();
    if (!stats || typeof stats !== 'object') return;
    const score = Number.isFinite(stats.score) ? Math.max(0, stats.score) : 0;
    const level = Number.isFinite(stats.level) ? Math.max(0, stats.level) : 0;
    let changed = false;
    if (score > bestScore) { bestScore = score; changed = true; }
    if (level > bestLevel) { bestLevel = level; changed = true; }
    if (changed) {
      const storage = getSdk()?.storage;
      if (storage?.setJson) {
        Promise.resolve(storage.setJson(progressKey, { bestScore, bestLevel })).catch(() => {});
      }
    }
    if (score > 0) {
      getSdk()?.engagement?.submitScore?.(score)?.catch?.(() => {});
    }
  };

  (async () => {
    const sdk = getSdk();
    try { await sdk?.init?.(); } catch {}

    sdk?.platform?.onAudioChange?.((enabled) => applyHostAudio(enabled));
    sdk?.platform?.onPauseChange?.((paused) => {
      if (paused && readPhase() === 'playing') {
        try { window.__omGame?.sendAction?.('pause'); } catch {}
      }
    });
    if (sdk?.platform?.isAudioEnabled === false) applyHostAudio(false);

    sdk?.ads?.setPauseHandler?.({
      onPause: () => {
        if (readPhase() === 'playing') {
          try { window.__omGame?.sendAction?.('pause'); } catch {}
        }
      },
      onResume: () => {},
    });

    const vp = sdk?.device?.getViewport?.();
    if (vp) {
      const capsuleBottom = vp.menuButton ? vp.menuButton.bottom + 8 : 0;
      const topInset = Math.max(0, vp.safeArea?.top ?? 0, capsuleBottom);
      if (topInset > 0) document.documentElement.style.setProperty('--sdk-top-inset', `${topInset}px`);
    }

    const storage = sdk?.storage;
    if (storage?.getJson) {
      try {
        const saved = await storage.getJson(progressKey, null);
        if (saved && typeof saved === 'object') {
          if (Number.isFinite(saved.bestScore)) bestScore = Math.max(bestScore, saved.bestScore);
          if (Number.isFinite(saved.bestLevel)) bestLevel = Math.max(bestLevel, saved.bestLevel);
        }
      } catch {}
    }

    if (!readySent) {
      readySent = true;
      sdk?.lifecycle?.firstFrameReady?.();
      sdk?.lifecycle?.ready?.();
    }
  })();

  let lastPhase = readPhase();
  syncLifecycle(lastPhase);
  const poll = () => {
    const phase = readPhase();
    if (phase !== lastPhase) {
      lastPhase = phase;
      syncLifecycle(phase);
      if (phase === 'win' || phase === 'victory' || phase === 'loss' || phase === 'gameover') {
        persistProgress();
      }
    }
  };
  if (typeof window !== 'undefined') {
    window.setInterval(poll, 200);
  }
}
