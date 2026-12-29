/**
 * Thin LayaAir engine adapter (`@opengame/sdk/laya`).
 * Zero dependency on `'Laya'` — pass `Laya` (or `timer` + `soundManager`) at startup so
 * this adapter works cleanly across LayaAir 3.x (npm) and 2.x (UMD) without conflicts.
 */
import type { StandardGameBridge } from '../facade.ts';

export interface LayaTimerLike {
  scale: number;
}

export interface LayaSoundManagerLike {
  muted: boolean;
}

export interface LayaGlobalLike {
  timer?: LayaTimerLike;
  SoundManager?: LayaSoundManagerLike;
}

export interface BindLayaEngineOptions {
  Laya?: LayaGlobalLike | null;
  timer?: LayaTimerLike | null;
  soundManager?: LayaSoundManagerLike | null;
  /** Optional custom mute handler in addition to `SoundManager.muted`. */
  setMuted?: (muted: boolean) => void;
  onPause?: () => void;
  onResume?: () => void;
}

/**
 * Connects `@opengame/sdk` pause/mute signals to LayaAir's `timer.scale` and
 * `SoundManager.muted`, preserving user-configured mute/scale state across ads.
 * Returns an `unbind()` cleanup function.
 */
export function bindLayaEngine(
  sdk: Pick<StandardGameBridge, 'setPauseHandler' | 'platform'>,
  options: BindLayaEngineOptions = {},
): () => void {
  const timer = options.timer ?? options.Laya?.timer ?? null;
  const soundManager = options.soundManager ?? options.Laya?.SoundManager ?? null;
  const { setMuted, onPause, onResume } = options;

  let pauseDepth = 0;
  let muteDepth = 0;
  let savedScale = 1;
  let savedMuted = false;
  let portalAudioMuted = false;
  let portalPaused = false;
  const cleanups: Array<() => void> = [];

  const applyPause = () => {
    pauseDepth += 1;
    if (pauseDepth !== 1) return;
    if (timer) {
      savedScale = typeof timer.scale === 'number' && timer.scale > 0 ? timer.scale : 1;
      try { timer.scale = 0; } catch { /* ignore */ }
    }
    try { onPause?.(); } catch { /* ignore */ }
  };

  const releasePause = () => {
    if (pauseDepth <= 0) return;
    pauseDepth -= 1;
    if (pauseDepth !== 0) return;
    if (timer) {
      try { timer.scale = savedScale; } catch { /* ignore */ }
    }
    try { onResume?.(); } catch { /* ignore */ }
  };

  const applyMute = () => {
    muteDepth += 1;
    if (muteDepth !== 1) return;
    if (soundManager) {
      savedMuted = Boolean(soundManager.muted);
      try { soundManager.muted = true; } catch { /* ignore */ }
    }
    try { setMuted?.(true); } catch { /* ignore */ }
  };

  const releaseMute = () => {
    if (muteDepth <= 0) return;
    muteDepth -= 1;
    if (muteDepth !== 0) return;
    if (soundManager) {
      try { soundManager.muted = savedMuted; } catch { /* ignore */ }
    }
    try { setMuted?.(savedMuted); } catch { /* ignore */ }
  };

  sdk.setPauseHandler({
    onPause: () => {
      applyMute();
      applyPause();
    },
    onResume: () => {
      releasePause();
      releaseMute();
    },
  });
  cleanups.push(() => sdk.setPauseHandler(null));

  if (typeof sdk.platform?.onAudioChange === 'function') {
    const off = sdk.platform.onAudioChange((enabled) => {
      const shouldMute = !enabled;
      if (shouldMute === portalAudioMuted) return;
      portalAudioMuted = shouldMute;
      if (shouldMute) applyMute();
      else releaseMute();
    });
    if (typeof off === 'function') cleanups.push(off);
  }

  if (typeof sdk.platform?.onPauseChange === 'function') {
    const off = sdk.platform.onPauseChange((paused) => {
      if (paused === portalPaused) return;
      portalPaused = paused;
      if (paused) applyPause();
      else releasePause();
    });
    if (typeof off === 'function') cleanups.push(off);
  }

  return () => {
    for (const fn of cleanups) {
      try { fn(); } catch { /* ignore */ }
    }
    cleanups.length = 0;
  };
}
