/**
 * Channel-agnostic OpenDesignGameSDK baseline adapter (Tier-1) for starlight-bastion.
 * Works standalone, in Studio preview, Online Share, Playgama, SUD OpenPaaS,
 * WeChat MiniGame, and Douyin MiniGame without external dependencies.
 */
(function (global) {
  'use strict';

  const getSdk = () => globalThis.OpenDesignGameSDK;
  const TEMPLATE_ID = "starlight-bastion";
  const cache = new Map();
  const trackedContexts = new Set();
  let audioPatched = false;
  let hostAudioEnabled = true;
  let hostPaused = false;
  let readySent = false;
  let gameplayActive = false;
  let hasUserStarted = false;
  let bootstrapped = false;

  function patchAudioContexts() {
    if (audioPatched || !global) return;
    audioPatched = true;
    for (const key of ['AudioContext', 'webkitAudioContext']) {
      const Native = global[key];
      if (typeof Native !== 'function') continue;
      const Wrapped = function (...args) {
        const ctx = new Native(...args);
        trackedContexts.add(ctx);
        if ((!hostAudioEnabled || hostPaused) && typeof ctx.suspend === 'function') {
          try { Promise.resolve(ctx.suspend()).catch(() => {}); } catch {}
        }
        return ctx;
      };
      Wrapped.prototype = Native.prototype;
      try { Object.setPrototypeOf(Wrapped, Native); } catch {}
      try { global[key] = Wrapped; } catch {}
    }
  }

  patchAudioContexts();

  function syncAudioState() {
    const shouldPlay = hostAudioEnabled && !hostPaused;
    for (const ctx of trackedContexts) {
      try {
        if (shouldPlay && ctx.state === 'suspended') ctx.resume?.().catch?.(() => {});
        else if (!shouldPlay && ctx.state === 'running') ctx.suspend?.().catch?.(() => {});
      } catch {}
    }
    if (typeof document !== 'undefined') {
      for (const el of document.querySelectorAll('audio, video')) {
        try { el.muted = !shouldPlay; } catch {}
      }
    }
  }

  function applyHostAudio(enabled) {
    hostAudioEnabled = Boolean(enabled);
    syncAudioState();
  }

  const sdkStorage = {
    getItem(key) {
      if (cache.has(key)) return cache.get(key);
      let local = null;
      try { local = global.localStorage?.getItem(key) ?? null; } catch {}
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
      try { global.localStorage?.setItem(key, str); } catch {}
    },
    removeItem(key) {
      cache.delete(key);
      const storage = getSdk()?.storage;
      if (storage?.remove) {
        Promise.resolve(storage.remove(key)).catch(() => {});
      }
      try { global.localStorage?.removeItem(key); } catch {}
    },
    clear() {
      cache.clear();
      const storage = getSdk()?.storage;
      if (storage?.clear) {
        Promise.resolve(storage.clear()).catch(() => {});
      }
      try { global.localStorage?.clear(); } catch {}
    },
  };

  global.__ogSdkStorage = sdkStorage;

  function readOmPhase() {
    const game = global.__omGame;
    if (!game || typeof game.getState !== 'function') return null;
    try {
      const st = game.getState();
      if (typeof st === 'string') return st;
      if (st && typeof st.phase === 'string') return st.phase;
      if (st && typeof st.running === 'boolean') return st.running ? 'playing' : 'paused';
    } catch {}
    return 'ready';
  }

  function setGameplayActive(active) {
    const next = Boolean(active);
    if (next === gameplayActive) return;
    gameplayActive = next;
    const lifecycle = getSdk()?.lifecycle;
    if (next) lifecycle?.gameplayStart?.();
    else lifecycle?.gameplayStop?.();
  }

  function requestHostPause(paused) {
    hostPaused = Boolean(paused);
    syncAudioState();
    if (hostPaused) {
      const game = global.__omGame;
      let handled = false;
      if (game) {
        try {
          if (readOmPhase() === 'playing') {
            if (typeof game.sendAction === 'function') { game.sendAction('pause'); handled = true; }
            else if (typeof game.pause === 'function') { game.pause(); handled = true; }
          }
        } catch {}
      }
      if (!handled) {
        try { global.dispatchEvent(new Event('blur')); } catch {}
      }
      setGameplayActive(false);
    } else if (!(typeof document !== 'undefined' && document.hidden)) {
      if (global.__omGame) {
        if (readOmPhase() === 'playing') setGameplayActive(true);
      } else if (hasUserStarted) {
        setGameplayActive(true);
      }
    }
  }

  function bootstrapGameSdk() {
    if (bootstrapped) return;
    bootstrapped = true;

    const progressKey = TEMPLATE_ID + ':sdk-progress';
    let bestScore = 0;
    let bestLevel = 0;

    function persistProgress() {
      const stats = global.__omGame?.getStats?.();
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
    }

    (async () => {
      const sdk = getSdk();
      try { await sdk?.init?.(); } catch {}

      sdk?.platform?.onAudioChange?.((enabled) => applyHostAudio(enabled));
      sdk?.platform?.onPauseChange?.((paused) => requestHostPause(paused));
      if (sdk?.platform?.isAudioEnabled === false) applyHostAudio(false);

      sdk?.ads?.setPauseHandler?.({
        onPause: () => requestHostPause(true),
        onResume: () => requestHostPause(false),
      });

      const vp = sdk?.device?.getViewport?.();
      if (vp && typeof document !== 'undefined' && document.documentElement) {
        const capsuleBottom = vp.menuButton ? vp.menuButton.bottom + 8 : 0;
        const topInset = Math.max(0, vp.safeArea?.top ?? 0, capsuleBottom);
        if (topInset > 0) document.documentElement.style.setProperty('--sdk-top-inset', topInset + 'px');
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

    let lastPhase = readOmPhase();
    if (lastPhase !== null) setGameplayActive(lastPhase === 'playing');

    function onInteraction() {
      if (global.__omGame) return;
      hasUserStarted = true;
      if (!hostPaused && !(typeof document !== 'undefined' && document.hidden)) {
        setGameplayActive(true);
      }
    }

    global.addEventListener?.('pointerdown', onInteraction, { passive: true });
    global.addEventListener?.('keydown', onInteraction, { passive: true });
    global.addEventListener?.('pagehide', () => setGameplayActive(false));
    if (typeof document !== 'undefined') {
      document.addEventListener?.('visibilitychange', () => {
        if (document.hidden) {
          setGameplayActive(false);
        } else if (!global.__omGame && hasUserStarted && !hostPaused) {
          setGameplayActive(true);
        }
      });
    }

    if (typeof global.setInterval === 'function') {
      global.setInterval(() => {
        const phase = readOmPhase();
        if (phase === null) return;
        if (phase !== lastPhase) {
          lastPhase = phase;
          setGameplayActive(phase === 'playing');
          if (phase === 'win' || phase === 'victory' || phase === 'loss' || phase === 'gameover') {
            persistProgress();
          }
        }
      }, 200);
    }
  }

  bootstrapGameSdk();
})(typeof window !== 'undefined' ? window : globalThis);
