/**
 * Thin Cocos Creator engine adapter (`@opengame/sdk/cocos`).
 * Zero dependency on `'cc'` — pass `director` / `game` at startup so this adapter works
 * cleanly across Cocos Creator 3.6 / 3.7 / 3.8+ (and 2.x via UMD) without bundler conflicts.
 */
import type { StandardGameBridge } from '../facade.ts';

export interface CocosDirectorLike {
  pause?(): void;
  resume?(): void;
  isPaused?(): boolean;
}

export interface CocosGameLike {
  EVENT_HIDE?: string;
  EVENT_SHOW?: string;
  on?(event: string, listener: () => void): void;
  off?(event: string, listener: () => void): void;
}

export interface BindCocosEngineOptions {
  director?: CocosDirectorLike | null;
  game?: CocosGameLike | null;
  /** Toggle your Cocos audio manager / AudioSource mute state. */
  setMuted?: (muted: boolean) => void;
  /** Optional custom pause/resume hooks executed alongside `director.pause/resume`. */
  onPause?: () => void;
  onResume?: () => void;
  /** Sync Cocos `EVENT_HIDE` / `EVENT_SHOW` with SDK lifecycle. Defaults to `true`. */
  bindVisibility?: boolean;
}

/**
 * Connects `@opengame/sdk` pause/mute signals (ads, host backgrounding, portal pause)
 * to Cocos Creator's `director` and audio controller with ref-counted safety.
 * Returns an `unbind()` cleanup function.
 */
export function bindCocosEngine(
  sdk: Pick<StandardGameBridge, 'setPauseHandler' | 'platform' | 'lifecycle'>,
  options: BindCocosEngineOptions = {},
): () => void {
  const { director, game, setMuted, onPause, onResume, bindVisibility = true } = options;
  let pauseDepth = 0;
  let muteDepth = 0;
  let portalAudioMuted = false;
  let portalPaused = false;
  const cleanups: Array<() => void> = [];

  const applyPause = () => {
    pauseDepth += 1;
    if (pauseDepth !== 1) return;
    try { director?.pause?.(); } catch { /* ignore */ }
    try { onPause?.(); } catch { /* ignore */ }
  };

  const releasePause = () => {
    if (pauseDepth <= 0) return;
    pauseDepth -= 1;
    if (pauseDepth !== 0) return;
    try { director?.resume?.(); } catch { /* ignore */ }
    try { onResume?.(); } catch { /* ignore */ }
  };

  const applyMute = () => {
    muteDepth += 1;
    if (muteDepth !== 1) return;
    try { setMuted?.(true); } catch { /* ignore */ }
  };

  const releaseMute = () => {
    if (muteDepth <= 0) return;
    muteDepth -= 1;
    if (muteDepth !== 0) return;
    try { setMuted?.(false); } catch { /* ignore */ }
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

  if (bindVisibility && game && typeof game.on === 'function') {
    const hideEvent = game.EVENT_HIDE ?? 'game_on_hide';
    const showEvent = game.EVENT_SHOW ?? 'game_on_show';
    const handleHide = () => {
      try { sdk.lifecycle?.gameplayStop?.(); } catch { /* ignore */ }
    };
    const handleShow = () => {
      // Leave gameplayStart up to game state so menus don't falsely start rounds.
    };
    game.on(hideEvent, handleHide);
    game.on(showEvent, handleShow);
    if (typeof game.off === 'function') {
      cleanups.push(() => {
        game.off?.(hideEvent, handleHide);
        game.off?.(showEvent, handleShow);
      });
    }
  }

  return () => {
    for (const fn of cleanups) {
      try { fn(); } catch { /* ignore */ }
    }
    cleanups.length = 0;
  };
}
