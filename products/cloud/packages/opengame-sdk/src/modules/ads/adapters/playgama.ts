/**
 * Portal Adapter for Playgama Bridge SDK v2 (`window.bridge`).
 * Official script (`LGPL-3.0-or-later`, loaded unmodified via CDN at export):
 * `https://bridge.playgama.com/v2/stable/playgama-bridge.js`.
 *
 * - Zero `adUnitId` configuration: Playgama manages portal ad demand centrally.
 * - `deferPauseUntilStart: true`: waits for Playgama's `'opened'` state before pausing/muting.
 * - `managesInterstitialCooldown: true`: Playgama enforces `minimumDelayBetweenInterstitial` natively.
 * - Drains stale timed-out fullscreen ad callbacks (`awaitingStaleClose`) so a late `'rewarded'`
 *   or `'closed'` event from a timed-out flight never corrupts a subsequent ad call.
 * - Awaits `bridge.initialize()` (deduped) and sends `game_ready` once before ad requests.
 * - Zero Node.js or DOM hard dependencies.
 */
import type {
  AdAdapter,
  AdAdapterContext,
  AdKind,
  AdResult,
  BannerOptions,
  LifecycleEventName,
} from '../types.ts';

export const PLAYGAMA_BRIDGE_CDN_URL = 'https://bridge.playgama.com/v2/stable/playgama-bridge.js';

export type PlaygamaAdState = 'loading' | 'opened' | 'closed' | 'failed' | 'rewarded' | string;

export interface PlaygamaBridgeAdvertisement {
  isInterstitialSupported?: boolean;
  isRewardedSupported?: boolean;
  isBannerSupported?: boolean;
  interstitialState?: PlaygamaAdState;
  rewardedState?: PlaygamaAdState;
  on?(event: string, listener: (state: PlaygamaAdState) => void): void;
  off?(event: string, listener: (state: PlaygamaAdState) => void): void;
  showInterstitial?(placement?: string | null): Promise<void> | void;
  showRewarded?(placement?: string | null): Promise<void> | void;
  showBanner?(position?: 'top' | 'bottom', placement?: string | null): Promise<void> | void;
  hideBanner?(): Promise<void> | void;
}

export interface PlaygamaBridgePlatform {
  id?: string;
  language?: string;
  isAudioEnabled?: boolean;
  isPaused?: boolean;
  sendMessage?(message: string, options?: Record<string, unknown>): Promise<void> | void;
  on?(event: string, listener: (value: unknown) => void): void;
}

export interface PlaygamaBridgeGlobal {
  isInitialized?: boolean;
  initialize?(): Promise<void>;
  setGameLoadingProgress?(percent: number): void;
  platform?: PlaygamaBridgePlatform;
  advertisement?: PlaygamaBridgeAdvertisement;
}

export interface PlaygamaAdAdapterOptions {
  /** Override host Bridge global (defaults to `globalThis.bridge ?? globalThis.playgamaBridge`). */
  bridge?: PlaygamaBridgeGlobal | null;
  /** Optional custom global scope for deterministic tests. */
  globalScope?: Record<string, unknown>;
  /** Maximum wait for `bridge.initialize()` before init fails (default 8000ms). */
  initTimeoutMs?: number;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object';
}

function isHostFullscreenBusy(ad: PlaygamaBridgeAdvertisement | undefined): boolean {
  if (!ad) return false;
  return (
    ad.interstitialState === 'loading'
    || ad.interstitialState === 'opened'
    || ad.rewardedState === 'loading'
    || ad.rewardedState === 'opened'
    || ad.rewardedState === 'rewarded'
  );
}

export function createPlaygamaAdAdapter(options: PlaygamaAdAdapterOptions = {}): AdAdapter {
  const provider = 'playgama';
  const scope = options.globalScope ?? (globalThis as unknown as Record<string, unknown>);
  const initTimeoutMs = typeof options.initTimeoutMs === 'number'
    && Number.isFinite(options.initTimeoutMs)
    && options.initTimeoutMs > 0
    ? Math.round(options.initTimeoutMs)
    : 8000;
  let initPromise: Promise<boolean> | null = null;
  let initTimer: ReturnType<typeof setTimeout> | null = null;
  let settleInit: ((ok: boolean) => void) | null = null;
  let readyPromise: Promise<boolean> | null = null;
  let readySent = false;
  let disposed = false;
  let nextFlightToken = 0;
  let activeStaleToken = 0;
  const drainCleanups = new Set<() => void>();

  function resolveBridge(): PlaygamaBridgeGlobal | null {
    if (options.bridge !== undefined) return options.bridge;
    const candidate = isObject(scope.bridge)
      ? scope.bridge
      : isObject(scope.playgamaBridge)
        ? scope.playgamaBridge
        : null;
    return candidate as unknown as PlaygamaBridgeGlobal | null;
  }

  /**
   * Starts a single init attempt, racing the host `initialize()` against `initTimeoutMs` so a
   * host that never settles can never leave ad calls hanging forever.
   */
  function startInit(sdk: PlaygamaBridgeGlobal): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const settle = (ok: boolean) => {
        if (settled) return;
        settled = true;
        if (initTimer !== null) {
          clearTimeout(initTimer);
          initTimer = null;
        }
        if (settleInit === settle) settleInit = null;
        resolve(ok);
      };
      settleInit = settle;
      initTimer = setTimeout(() => settle(false), initTimeoutMs);
      // Never keep the Node.js event loop alive on a hung host initialize().
      (initTimer as unknown as { unref?: () => void }).unref?.();
      Promise.resolve()
        .then(() => sdk.initialize?.())
        .then(() => settle(true), () => settle(false));
    });
  }

  async function ensureInit(sdk: PlaygamaBridgeGlobal): Promise<boolean> {
    if (sdk.isInitialized === true || typeof sdk.initialize !== 'function') {
      return true;
    }
    if (!initPromise) {
      const pending = startInit(sdk);
      let tracked: Promise<boolean> | null = null;
      tracked = pending.then((ok) => {
        if (!ok && initPromise === tracked) initPromise = null;
        return ok;
      });
      initPromise = tracked;
    }
    return initPromise;
  }

  async function ensureReadySent(sdk: PlaygamaBridgeGlobal): Promise<boolean> {
    if (readySent) return true;
    if (readyPromise) return readyPromise;
    try {
      sdk.setGameLoadingProgress?.(100);
    } catch {
      // Ignore host progress errors.
    }
    if (!sdk.platform || typeof sdk.platform.sendMessage !== 'function') {
      return false;
    }
    const sendMessage = sdk.platform.sendMessage.bind(sdk.platform);
    const p = Promise.resolve()
      .then(() => sendMessage('game_ready'))
      .then(
        () => {
          readySent = true;
          if (readyPromise === p) readyPromise = null;
          return true;
        },
        () => {
          if (readyPromise === p) readyPromise = null;
          return false;
        },
      );
    readyPromise = p;
    return p;
  }

  async function runFullscreen(
    kind: 'rewarded' | 'interstitial',
    placement: string,
    ctx: AdAdapterContext,
  ): Promise<AdResult> {
    if (disposed || ctx.signal.aborted) {
      return { ok: false, rewarded: false, status: 'error', provider, code: 'AD_TIMEOUT' };
    }
    if (activeStaleToken !== 0) {
      return { ok: false, rewarded: false, status: 'busy', provider, code: 'AWAITING_CLOSE' };
    }
    const sdk = resolveBridge();
    if (!sdk) {
      return { ok: false, rewarded: false, status: 'unavailable', provider, code: 'PLAYGAMA_SDK_UNAVAILABLE' };
    }
    const ready = await ensureInit(sdk);
    if (!ready) {
      return { ok: false, rewarded: false, status: 'unavailable', provider, code: 'PLAYGAMA_INIT_FAILED' };
    }
    if (disposed || ctx.signal.aborted) {
      return { ok: false, rewarded: false, status: 'error', provider, code: 'AD_TIMEOUT' };
    }
    if (activeStaleToken !== 0) {
      return { ok: false, rewarded: false, status: 'busy', provider, code: 'AWAITING_CLOSE' };
    }

    const ad = sdk.advertisement;
    const supported = Boolean(
      ad
        && (kind === 'rewarded'
          ? ad.isRewardedSupported !== false && typeof ad.showRewarded === 'function'
          : ad.isInterstitialSupported !== false && typeof ad.showInterstitial === 'function'),
    );
    if (!ad || !supported) {
      return { ok: false, rewarded: false, status: 'unavailable', provider, code: 'AD_PROVIDER_UNAVAILABLE' };
    }
    if (isHostFullscreenBusy(ad)) {
      return { ok: false, rewarded: false, status: 'busy', provider, code: 'AD_IN_FLIGHT' };
    }

    if (!readySent) {
      await new Promise<void>((resolveReady) => {
        if (disposed || ctx.signal.aborted) {
          resolveReady();
          return;
        }
        const onReadyAbort = () => {
          ctx.signal.removeEventListener('abort', onReadyAbort);
          resolveReady();
        };
        ctx.signal.addEventListener('abort', onReadyAbort, { once: true });
        void ensureReadySent(sdk).finally(() => {
          ctx.signal.removeEventListener('abort', onReadyAbort);
          resolveReady();
        });
      });
    }
    if (disposed || ctx.signal.aborted) {
      return { ok: false, rewarded: false, status: 'error', provider, code: 'AD_TIMEOUT' };
    }
    if (activeStaleToken !== 0) {
      return { ok: false, rewarded: false, status: 'busy', provider, code: 'AWAITING_CLOSE' };
    }
    if (isHostFullscreenBusy(ad)) {
      return { ok: false, rewarded: false, status: 'busy', provider, code: 'AD_IN_FLIGHT' };
    }

    const eventName = kind === 'rewarded' ? 'rewarded_state_changed' : 'interstitial_state_changed';
    const flightToken = ++nextFlightToken;

    return new Promise<AdResult>((resolve) => {
      let settled = false;
      let rewarded = false;
      let showInvoked = false;
      let cleanupActiveDrain: (() => void) | null = null;

      const onAbort = () => {
        if (showInvoked && !settled) {
          activeStaleToken = flightToken;
          const onDrain = (state: PlaygamaAdState) => {
            if (state === 'closed' || state === 'failed') {
              if (activeStaleToken === flightToken) activeStaleToken = 0;
              cleanupDrain();
            }
          };
          const cleanupDrain = () => {
            if (cleanupActiveDrain === cleanupDrain) cleanupActiveDrain = null;
            drainCleanups.delete(cleanupDrain);
            try {
              ad.off?.('rewarded_state_changed', onDrain);
            } catch {
              // Ignore listener detach errors.
            }
            try {
              ad.off?.('interstitial_state_changed', onDrain);
            } catch {
              // Ignore listener detach errors.
            }
          };
          drainCleanups.add(cleanupDrain);
          if (typeof ad.on !== 'function') {
            // No host listener surface: a stale close can never be observed, so the lock must not
            // stay held or every later ad call would report AWAITING_CLOSE forever.
            cleanupDrain();
            if (activeStaleToken === flightToken) activeStaleToken = 0;
          } else {
            try {
              ad.on('rewarded_state_changed', onDrain);
              ad.on('interstitial_state_changed', onDrain);
              cleanupActiveDrain = cleanupDrain;
            } catch {
              cleanupDrain();
              if (activeStaleToken === flightToken) activeStaleToken = 0;
            }
          }
        }
        finish({ ok: false, rewarded: false, status: 'error', provider, code: 'AD_TIMEOUT' });
      };

      const finish = (result: AdResult) => {
        if (settled) return;
        settled = true;
        ctx.signal.removeEventListener('abort', onAbort);
        try {
          ad.off?.(eventName, onStateChange);
        } catch {
          // Ignore listener detach errors.
        }
        resolve(result);
      };

      const onStateChange = (state: PlaygamaAdState) => {
        if (settled) return;
        if (state === 'opened') {
          ctx.notifyStart();
          return;
        }
        if (kind === 'rewarded' && state === 'rewarded') {
          rewarded = true;
          return;
        }
        if (state === 'closed') {
          if (kind === 'interstitial') {
            finish({ ok: true, rewarded: false, status: 'completed', provider });
          } else if (rewarded) {
            finish({ ok: true, rewarded: true, status: 'rewarded', provider });
          } else {
            finish({ ok: false, rewarded: false, status: 'dismissed', provider });
          }
          return;
        }
        if (state === 'failed') {
          finish({ ok: false, rewarded: false, status: 'error', provider, code: 'PLAYGAMA_AD_FAILED' });
        }
      };

      ctx.signal.addEventListener('abort', onAbort, { once: true });
      try {
        ad.on?.(eventName, onStateChange);
      } catch {
        // Proceed even if host lacks event subscription.
      }

      try {
        const call = kind === 'rewarded'
          ? ad.showRewarded?.(placement)
          : ad.showInterstitial?.(placement);
        showInvoked = !settled;
        if (call && typeof (call as Promise<void>).catch === 'function') {
          void (call as Promise<void>).catch((err: unknown) => {
            cleanupActiveDrain?.();
            if (activeStaleToken === flightToken) activeStaleToken = 0;
            const msg = err instanceof Error && err.message ? err.message : 'PLAYGAMA_SHOW_THREW';
            finish({ ok: false, rewarded: false, status: 'error', provider, code: msg });
          });
        }
      } catch (err) {
        const msg = err instanceof Error && err.message ? err.message : 'PLAYGAMA_SHOW_THREW';
        finish({ ok: false, rewarded: false, status: 'error', provider, code: msg });
      }
    });
  }

  return {
    provider,
    deferPauseUntilStart: true,
    managesInterstitialCooldown: true,

    isAvailable(_placement: string, kind: AdKind): boolean {
      if (disposed) return false;
      const ad = resolveBridge()?.advertisement;
      if (!ad) return false;
      if (kind === 'banner') return Boolean(ad.isBannerSupported && typeof ad.showBanner === 'function');
      if (kind === 'interstitial') return ad.isInterstitialSupported !== false && typeof ad.showInterstitial === 'function';
      return ad.isRewardedSupported !== false && typeof ad.showRewarded === 'function';
    },

    showRewarded(placement: string, ctx: AdAdapterContext): Promise<AdResult> {
      return runFullscreen('rewarded', placement, ctx);
    },

    showInterstitial(placement: string, ctx: AdAdapterContext): Promise<AdResult> {
      return runFullscreen('interstitial', placement, ctx);
    },

    async showBanner(placement: string, bannerOptions?: BannerOptions): Promise<AdResult> {
      if (disposed) {
        return { ok: false, rewarded: false, status: 'error', provider, code: 'AD_DISPOSED' };
      }
      const sdk = resolveBridge();
      if (!sdk) {
        return { ok: false, rewarded: false, status: 'unavailable', provider, code: 'PLAYGAMA_SDK_UNAVAILABLE' };
      }
      const ready = await ensureInit(sdk);
      if (!ready) {
        return { ok: false, rewarded: false, status: 'unavailable', provider, code: 'PLAYGAMA_INIT_FAILED' };
      }
      const ad = sdk.advertisement;
      if (!ad || !ad.isBannerSupported || typeof ad.showBanner !== 'function') {
        return { ok: false, rewarded: false, status: 'unavailable', provider, code: 'PLAYGAMA_BANNER_UNAVAILABLE' };
      }
      try {
        await ad.showBanner(bannerOptions?.position ?? 'bottom', placement);
        return { ok: true, rewarded: false, status: 'completed', provider };
      } catch (err) {
        const msg = err instanceof Error && err.message ? err.message : 'PLAYGAMA_SHOW_THREW';
        return { ok: false, rewarded: false, status: 'error', provider, code: msg };
      }
    },

    hideBanner(): void {
      try {
        const call = resolveBridge()?.advertisement?.hideBanner?.();
        if (call && typeof (call as Promise<void>).catch === 'function') {
          void (call as Promise<void>).catch(() => {
            // Ignore asynchronous banner hide rejections.
          });
        }
      } catch {
        // Ignore banner hide failures.
      }
    },

    onLifecycle(event: LifecycleEventName): void | boolean | Promise<void | boolean> {
      if (disposed) return event === 'ready' ? false : undefined;
      const sdk = resolveBridge();
      if (!sdk) return event === 'ready' ? false : undefined;
      const p = ensureInit(sdk).then(async (ok) => {
        if (!ok || disposed) return false;
        if (event === 'ready') {
          return ensureReadySent(sdk);
        }
        if (event === 'gameplayStart') {
          try { void sdk.platform?.sendMessage?.('gameplay_started'); } catch { /* ignore */ }
        } else if (event === 'gameplayStop') {
          try { void sdk.platform?.sendMessage?.('gameplay_stopped'); } catch { /* ignore */ }
        }
        return true;
      });
      return event === 'ready' ? p : undefined;
    },

    dispose(): void {
      disposed = true;
      activeStaleToken = 0;
      // Release a pending initialize() wait so in-flight ad calls settle instead of hanging.
      settleInit?.(false);
      for (const cleanup of [...drainCleanups]) cleanup();
    },
  };
}
