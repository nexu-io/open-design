/**
 * MiniGame adapter for WeChat (`wx`) and Douyin (`tt`) pure-Canvas Mini Games.
 * Zero DOM dependencies. Implements:
 * - per-`adUnitId` singleton instance pool;
 * - explicit flight phase state machine (`idle | loading | showing | awaiting_stale_close`)
 *   with single bound `onClose` / `onError` listeners so duplicate or delayed stale `onClose`
 *   events can never smuggle a false reward into a subsequent flight;
 * - single `show().catch(() => load().then(() => show()))` recovery retry (not aborted by
 *   transient non-1004 `onError` events during initial load);
 * - `errCode 1004` cooldown backoff across rewarded, interstitial, and banner ads without
 *   recursive `onError` retries.
 */
import type {
  AdAdapter,
  AdAdapterContext,
  AdKind,
  AdResult,
  BannerOptions,
} from '../types.ts';

export const DEFAULT_MINIGAME_NO_FILL_COOLDOWN_MS = 30_000;

export interface MiniGameCloseEvent {
  isEnded?: boolean;
}

export interface MiniGameErrorEvent {
  errCode?: number;
  errMsg?: string;
}

export interface MiniGameRewardedVideoAd {
  load(): Promise<unknown>;
  show(): Promise<unknown>;
  onClose(listener: (res?: MiniGameCloseEvent) => void): void;
  offClose?(listener: (res?: MiniGameCloseEvent) => void): void;
  onError(listener: (err?: MiniGameErrorEvent) => void): void;
  offError?(listener: (err?: MiniGameErrorEvent) => void): void;
  destroy?(): void;
}

export interface MiniGameInterstitialAd {
  load?(): Promise<unknown>;
  show(): Promise<unknown>;
  onClose(listener: () => void): void;
  offClose?(listener: () => void): void;
  onError(listener: (err?: MiniGameErrorEvent) => void): void;
  offError?(listener: (err?: MiniGameErrorEvent) => void): void;
  destroy?(): void;
}

export interface MiniGameBannerAd {
  show(): Promise<unknown>;
  hide(): void;
  onError?(listener: (err?: MiniGameErrorEvent) => void): void;
  offError?(listener: (err?: MiniGameErrorEvent) => void): void;
  destroy?(): void;
}

export interface MiniGameHostApi {
  createRewardedVideoAd?(options: { adUnitId: string; multiton?: boolean }): MiniGameRewardedVideoAd;
  createInterstitialAd?(options: { adUnitId: string }): MiniGameInterstitialAd;
  createBannerAd?(options: {
    adUnitId: string;
    style?: { left: number; top: number; width: number };
  }): MiniGameBannerAd;
  getSystemInfoSync?(): { windowWidth?: number; windowHeight?: number };
}

export interface MiniGameAdAdapterOptions {
  /** Target platform name; `'auto'` detects `tt` (Douyin) before `wx` (WeChat) on the global host. */
  platform?: 'wechat' | 'douyin' | 'auto';
  /** Placement ID -> platform `adUnitId` map. */
  units?: Record<string, string>;
  /** Fallback rewarded `adUnitId` when a placement has no explicit mapping. */
  defaultRewardedUnitId?: string;
  /** Fallback interstitial `adUnitId` when a placement has no explicit mapping. */
  defaultInterstitialUnitId?: string;
  /** Fallback banner `adUnitId` when a placement has no explicit mapping. */
  defaultBannerUnitId?: string;
  /** Pass `multiton: true` when creating rewarded video instances (WeChat base lib >= 2.8.0). */
  multiton?: boolean;
  /** Error codes treated as no-fill / unavailable (triggers backoff cooldown). Defaults to `[1004]`. */
  noFillCodes?: readonly number[];
  /** Whether interstitial instances may be reused across flights. Set `false` on single-use hosts (e.g. Douyin). Defaults to `true`. */
  reuseInterstitial?: boolean;
  /** Cooldown window in ms after a no-fill error. Defaults to 30,000 ms. */
  noFillCooldownMs?: number;
  /** Explicit host Mini Game API object (`wx` or `tt`) for tests or custom bootstraps. */
  hostApi?: MiniGameHostApi | null;
  /** Optional global object used when auto-detecting `wx`/`tt`. Defaults to `globalThis`. */
  globalScope?: Record<string, unknown>;
  /** Optional clock for deterministic backoff tests. Defaults to `Date.now`. */
  now?: () => number;
}

type PoolFlightPhase = 'idle' | 'loading' | 'showing' | 'awaiting_stale_close';

interface RewardedPoolEntry {
  adUnitId: string;
  instance: MiniGameRewardedVideoAd;
  phase: PoolFlightPhase;
  activeResolver: ((result: AdResult) => void) | null;
  onCloseHandler: (res?: MiniGameCloseEvent) => void;
  onErrorHandler: (err?: MiniGameErrorEvent) => void;
}

interface InterstitialPoolEntry {
  adUnitId: string;
  instance: MiniGameInterstitialAd;
  phase: PoolFlightPhase;
  activeResolver: ((result: AdResult) => void) | null;
  onCloseHandler: () => void;
  onErrorHandler: (err?: MiniGameErrorEvent) => void;
}

interface BannerPoolEntry {
  adUnitId: string;
  instance: MiniGameBannerAd;
  onErrorHandler: (err?: MiniGameErrorEvent) => void;
}

function extractErrCode(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const record = err as Record<string, unknown>;
  if (typeof record.errCode === 'number' && Number.isFinite(record.errCode)) return record.errCode;
  if (typeof record.errCode === 'string' && /^-?\d+$/.test(record.errCode)) return Number(record.errCode);
  if (typeof record.code === 'number' && Number.isFinite(record.code)) return record.code;
  if (typeof record.code === 'string' && /^-?\d+$/.test(record.code)) return Number(record.code);
  return undefined;
}

function isNoFillError(err: unknown, errCode: number | undefined, noFillCodeSet?: ReadonlySet<number>): boolean {
  if (errCode !== undefined && (noFillCodeSet ? noFillCodeSet.has(errCode) : errCode === 1004)) return true;
  if (err && typeof err === 'object') {
    const msg = String((err as Record<string, unknown>).errMsg ?? (err as Record<string, unknown>).message ?? '');
    if (/no\s*suitable\s*ad|no\s*fill|1004/i.test(msg)) return true;
  }
  return false;
}

function resolveHost(
  options: MiniGameAdAdapterOptions,
): { provider: 'wechat' | 'douyin'; api: MiniGameHostApi | null } {
  const scope = options.globalScope ?? (globalThis as Record<string, unknown>);
  if (options.hostApi !== undefined) {
    const provider = options.platform === 'douyin' ? 'douyin' : 'wechat';
    return { provider, api: options.hostApi };
  }
  if (options.platform === 'wechat') {
    const wx = scope.wx;
    return { provider: 'wechat', api: wx && typeof wx === 'object' ? (wx as MiniGameHostApi) : null };
  }
  if (options.platform === 'douyin') {
    const tt = scope.tt;
    return { provider: 'douyin', api: tt && typeof tt === 'object' ? (tt as MiniGameHostApi) : null };
  }
  if (scope.tt && typeof scope.tt === 'object') {
    return { provider: 'douyin', api: scope.tt as MiniGameHostApi };
  }
  if (scope.wx && typeof scope.wx === 'object') {
    return { provider: 'wechat', api: scope.wx as MiniGameHostApi };
  }
  return { provider: 'wechat', api: null };
}

export function createMiniGameAdAdapter(options: MiniGameAdAdapterOptions = {}): AdAdapter {
  const { provider, api } = resolveHost(options);
  const now = options.now ?? Date.now;
  const noFillCooldownMs = Math.max(0, options.noFillCooldownMs ?? DEFAULT_MINIGAME_NO_FILL_COOLDOWN_MS);
  const noFillCodeSet = new Set<number>(
    options.noFillCodes && options.noFillCodes.length > 0 ? options.noFillCodes : [1004],
  );
  const reuseInterstitial = options.reuseInterstitial !== false;
  const units = options.units ?? {};

  const isNoFill = (err: unknown, errCode: number | undefined): boolean => isNoFillError(err, errCode, noFillCodeSet);

  const rewardedPool = new Map<string, RewardedPoolEntry>();
  const interstitialPool = new Map<string, InterstitialPoolEntry>();
  const bannerPool = new Map<string, BannerPoolEntry>();
  const backoffUntilByUnit = new Map<string, number>();

  const resolveUnitId = (placement: string, kind: AdKind): string | null => {
    const mapped = units[placement];
    if (typeof mapped === 'string' && mapped.trim()) return mapped.trim();
    const fallback = kind === 'rewarded'
      ? options.defaultRewardedUnitId
      : kind === 'interstitial'
        ? options.defaultInterstitialUnitId
        : options.defaultBannerUnitId;
    return typeof fallback === 'string' && fallback.trim() ? fallback.trim() : null;
  };

  const markNoFillBackoff = (adUnitId: string): void => {
    if (noFillCooldownMs > 0) {
      backoffUntilByUnit.set(adUnitId, now() + noFillCooldownMs);
    }
  };

  const isInBackoff = (adUnitId: string): boolean => {
    const until = backoffUntilByUnit.get(adUnitId);
    if (until === undefined) return false;
    if (now() < until) return true;
    backoffUntilByUnit.delete(adUnitId);
    return false;
  };

  const getOrCreateRewarded = (adUnitId: string): RewardedPoolEntry | null => {
    const existing = rewardedPool.get(adUnitId);
    if (existing) return existing;
    if (!api || typeof api.createRewardedVideoAd !== 'function') return null;

    const instance = api.createRewardedVideoAd({
      adUnitId,
      ...(options.multiton ? { multiton: true } : {}),
    });

    const entry: RewardedPoolEntry = {
      adUnitId,
      instance,
      phase: 'idle',
      activeResolver: null,
      onCloseHandler: (res?: MiniGameCloseEvent) => {
        if (entry.phase === 'awaiting_stale_close') {
          // Drain the delayed close from a previously timed-out flight without granting rewards.
          entry.phase = 'idle';
          return;
        }
        if (entry.phase !== 'showing') return;
        const resolver = entry.activeResolver;
        entry.activeResolver = null;
        entry.phase = 'idle';
        if (!resolver) return;
        // Per WeChat & Douyin official docs, older base libraries pass `undefined` on full watch.
        const isEnded = res === undefined || res === null || res.isEnded === true;
        resolver(
          isEnded
            ? { ok: true, rewarded: true, status: 'rewarded', provider }
            : { ok: false, rewarded: false, status: 'dismissed', provider },
        );
      },
      onErrorHandler: (err?: MiniGameErrorEvent) => {
        const errCode = extractErrCode(err);
        const noFill = isNoFill(err, errCode);
        if (noFill) markNoFillBackoff(adUnitId);
        if (entry.phase === 'awaiting_stale_close') {
          entry.phase = 'idle';
          return;
        }
        // During initial `loading`, let the `show().catch(() => load().then(() => show()))`
        // recovery chain handle non-1004 errors instead of aborting the retry prematurely.
        if (entry.phase === 'loading' && !noFill) {
          return;
        }
        // Never recursively trigger `load()` from `onError`: settle the active request cleanly.
        const resolver = entry.activeResolver;
        entry.activeResolver = null;
        entry.phase = 'idle';
        if (!resolver) return;
        resolver({
          ok: false,
          rewarded: false,
          status: noFill ? 'unavailable' : 'error',
          provider,
          code: errCode !== undefined ? String(errCode) : noFill ? '1004' : 'AD_ERROR',
        });
      },
    };

    instance.onClose(entry.onCloseHandler);
    instance.onError(entry.onErrorHandler);
    rewardedPool.set(adUnitId, entry);
    return entry;
  };

  const disposeInterstitialEntry = (entry: InterstitialPoolEntry): void => {
    if (interstitialPool.get(entry.adUnitId) === entry) {
      interstitialPool.delete(entry.adUnitId);
    }
    try {
      entry.instance.offClose?.(entry.onCloseHandler);
      entry.instance.offError?.(entry.onErrorHandler);
      entry.instance.destroy?.();
    } catch {
      // Best-effort cleanup.
    }
  };

  const getOrCreateInterstitial = (adUnitId: string): InterstitialPoolEntry | null => {
    const existing = interstitialPool.get(adUnitId);
    if (existing) return existing;
    if (!api || typeof api.createInterstitialAd !== 'function') return null;

    const instance = api.createInterstitialAd({ adUnitId });
    const entry: InterstitialPoolEntry = {
      adUnitId,
      instance,
      phase: 'idle',
      activeResolver: null,
      onCloseHandler: () => {
        if (entry.phase === 'awaiting_stale_close') {
          entry.phase = 'idle';
          if (!reuseInterstitial) disposeInterstitialEntry(entry);
          return;
        }
        if (entry.phase !== 'showing') return;
        const resolver = entry.activeResolver;
        entry.activeResolver = null;
        entry.phase = 'idle';
        if (!resolver) return;
        resolver({ ok: true, rewarded: false, status: 'completed', provider });
      },
      onErrorHandler: (err?: MiniGameErrorEvent) => {
        const errCode = extractErrCode(err);
        const noFill = isNoFill(err, errCode);
        if (noFill) markNoFillBackoff(adUnitId);
        if (entry.phase === 'awaiting_stale_close') {
          entry.phase = 'idle';
          if (!reuseInterstitial) disposeInterstitialEntry(entry);
          return;
        }
        if (entry.phase === 'loading' && !noFill) {
          return;
        }
        const resolver = entry.activeResolver;
        entry.activeResolver = null;
        entry.phase = 'idle';
        if (!resolver) return;
        resolver({
          ok: false,
          rewarded: false,
          status: noFill ? 'unavailable' : 'error',
          provider,
          code: errCode !== undefined ? String(errCode) : noFill ? '1004' : 'AD_ERROR',
        });
      },
    };

    instance.onClose(entry.onCloseHandler);
    instance.onError(entry.onErrorHandler);
    interstitialPool.set(adUnitId, entry);
    return entry;
  };

  const showWithSingleLoadRetry = (
    adUnitId: string,
    entry: {
      phase: PoolFlightPhase;
      activeResolver: ((result: AdResult) => void) | null;
      instance: { show(): Promise<unknown>; load?(): Promise<unknown> };
    },
    ctx: AdAdapterContext,
  ): Promise<AdResult> => {
    if (entry.phase === 'awaiting_stale_close') {
      return Promise.resolve({ ok: false, rewarded: false, status: 'busy', provider, code: 'AWAITING_CLOSE' });
    }
    if (entry.phase !== 'idle') {
      return Promise.resolve({ ok: false, rewarded: false, status: 'busy', provider });
    }

    return new Promise<AdResult>((resolve) => {
      let settled = false;
      const settle = (result: AdResult, nextPhase: PoolFlightPhase = 'idle'): void => {
        if (settled) return;
        settled = true;
        if (entry.activeResolver === settle) entry.activeResolver = null;
        entry.phase = nextPhase;
        ctx.signal.removeEventListener('abort', onAbort);
        resolve(result);
      };

      const onAbort = (): void => {
        const wasShowing = entry.phase === 'showing';
        settle(
          { ok: false, rewarded: false, status: 'error', provider, code: 'AD_TIMEOUT' },
          wasShowing ? 'awaiting_stale_close' : 'idle',
        );
      };

      if (ctx.signal.aborted) {
        onAbort();
        return;
      }
      ctx.signal.addEventListener('abort', onAbort, { once: true });
      entry.phase = 'loading';
      entry.activeResolver = settle;

      const handleFailure = (err: unknown): void => {
        const errCode = extractErrCode(err);
        const noFill = isNoFill(err, errCode);
        if (noFill) markNoFillBackoff(adUnitId);
        settle({
          ok: false,
          rewarded: false,
          status: noFill ? 'unavailable' : 'error',
          provider,
          code: errCode !== undefined ? String(errCode) : noFill ? '1004' : 'AD_SHOW_FAILED',
        });
      };

      const onShown = (): void => {
        if (settled || ctx.signal.aborted) {
          // Native ad opened after Core already timed out: wait for its stale close before reusing.
          entry.phase = 'awaiting_stale_close';
          return;
        }
        entry.phase = 'showing';
        ctx.notifyStart();
      };

      Promise.resolve()
        .then(() => entry.instance.show())
        .then(onShown, (firstErr: unknown) => {
          if (settled || ctx.signal.aborted) return;
          const firstCode = extractErrCode(firstErr);
          if (isNoFill(firstErr, firstCode) || typeof entry.instance.load !== 'function') {
            handleFailure(firstErr);
            return;
          }
          // Standard Mini Game recovery: single `load().then(() => show())` retry.
          Promise.resolve()
            .then(() => entry.instance.load!())
            .then(() => {
              if (settled || ctx.signal.aborted) return;
              return entry.instance.show();
            })
            .then(
              () => {
                if (settled || ctx.signal.aborted) {
                  if (entry.phase !== 'idle') entry.phase = 'awaiting_stale_close';
                  return;
                }
                onShown();
              },
              (retryErr: unknown) => {
                if (!settled) handleFailure(retryErr);
              },
            );
        });
    });
  };

  return {
    provider,
    isAvailable(placement: string, kind: AdKind): boolean {
      const adUnitId = resolveUnitId(placement, kind);
      if (!adUnitId || !api) return false;
      if (isInBackoff(adUnitId)) return false;
      if (kind === 'rewarded') return typeof api.createRewardedVideoAd === 'function';
      if (kind === 'interstitial') return typeof api.createInterstitialAd === 'function';
      return typeof api.createBannerAd === 'function';
    },
    async showRewarded(placement: string, ctx: AdAdapterContext): Promise<AdResult> {
      const adUnitId = resolveUnitId(placement, 'rewarded');
      if (!adUnitId) {
        return { ok: false, rewarded: false, status: 'unavailable', provider, code: 'NO_AD_UNIT_ID' };
      }
      if (isInBackoff(adUnitId)) {
        return { ok: false, rewarded: false, status: 'unavailable', provider, code: '1004' };
      }
      const entry = getOrCreateRewarded(adUnitId);
      if (!entry) {
        return { ok: false, rewarded: false, status: 'unavailable', provider, code: 'SDK_UNAVAILABLE' };
      }
      return showWithSingleLoadRetry(adUnitId, entry, ctx);
    },
    async showInterstitial(placement: string, ctx: AdAdapterContext): Promise<AdResult> {
      const adUnitId = resolveUnitId(placement, 'interstitial');
      if (!adUnitId) {
        return { ok: false, rewarded: false, status: 'unavailable', provider, code: 'NO_AD_UNIT_ID' };
      }
      if (isInBackoff(adUnitId)) {
        return { ok: false, rewarded: false, status: 'unavailable', provider, code: '1004' };
      }
      const entry = getOrCreateInterstitial(adUnitId);
      if (!entry) {
        return { ok: false, rewarded: false, status: 'unavailable', provider, code: 'SDK_UNAVAILABLE' };
      }
      const result = await showWithSingleLoadRetry(adUnitId, entry, ctx);
      if (!reuseInterstitial && entry.phase === 'idle') {
        disposeInterstitialEntry(entry);
      }
      return result;
    },
    async showBanner(placement: string, bannerOptions?: BannerOptions): Promise<AdResult> {
      const adUnitId = resolveUnitId(placement, 'banner');
      if (!adUnitId) {
        return { ok: false, rewarded: false, status: 'unavailable', provider, code: 'NO_AD_UNIT_ID' };
      }
      if (isInBackoff(adUnitId)) {
        return { ok: false, rewarded: false, status: 'unavailable', provider, code: '1004' };
      }
      if (!api || typeof api.createBannerAd !== 'function') {
        return { ok: false, rewarded: false, status: 'unavailable', provider, code: 'SDK_UNAVAILABLE' };
      }
      let entry = bannerPool.get(adUnitId);
      if (!entry) {
        const sys = api.getSystemInfoSync?.() ?? {};
        const winW = typeof sys.windowWidth === 'number' && sys.windowWidth > 0 ? sys.windowWidth : 375;
        const winH = typeof sys.windowHeight === 'number' && sys.windowHeight > 0 ? sys.windowHeight : 667;
        const width = Math.max(300, Math.min(winW, bannerOptions?.width ?? winW));
        const top = bannerOptions?.position === 'top' ? 0 : Math.max(0, winH - 100);
        const instance = api.createBannerAd({
          adUnitId,
          style: { left: Math.max(0, Math.floor((winW - width) / 2)), top, width },
        });
        const onErrorHandler = (err?: MiniGameErrorEvent): void => {
          const errCode = extractErrCode(err);
          if (isNoFill(err, errCode)) markNoFillBackoff(adUnitId);
        };
        instance.onError?.(onErrorHandler);
        entry = { adUnitId, instance, onErrorHandler };
        bannerPool.set(adUnitId, entry);
      }
      try {
        await entry.instance.show();
        return { ok: true, rewarded: false, status: 'completed', provider };
      } catch (err) {
        const errCode = extractErrCode(err);
        const noFill = isNoFill(err, errCode);
        if (noFill) markNoFillBackoff(adUnitId);
        return {
          ok: false,
          rewarded: false,
          status: noFill ? 'unavailable' : 'error',
          provider,
          code: errCode !== undefined ? String(errCode) : noFill ? '1004' : 'BANNER_SHOW_FAILED',
        };
      }
    },
    hideBanner(placement?: string): void {
      if (placement) {
        const adUnitId = resolveUnitId(placement, 'banner');
        if (adUnitId) {
          bannerPool.get(adUnitId)?.instance.hide();
        }
        return;
      }
      for (const entry of bannerPool.values()) {
        entry.instance.hide();
      }
    },
    dispose(): void {
      for (const entry of rewardedPool.values()) {
        const resolver = entry.activeResolver;
        entry.activeResolver = null;
        entry.phase = 'idle';
        resolver?.({ ok: false, rewarded: false, status: 'error', provider, code: 'AD_DISPOSED' });
        try {
          entry.instance.offClose?.(entry.onCloseHandler);
          entry.instance.offError?.(entry.onErrorHandler);
          entry.instance.destroy?.();
        } catch {
          // Best-effort cleanup across all pooled instances.
        }
      }
      rewardedPool.clear();
      for (const entry of interstitialPool.values()) {
        const resolver = entry.activeResolver;
        entry.activeResolver = null;
        entry.phase = 'idle';
        resolver?.({ ok: false, rewarded: false, status: 'error', provider, code: 'AD_DISPOSED' });
        try {
          entry.instance.offClose?.(entry.onCloseHandler);
          entry.instance.offError?.(entry.onErrorHandler);
          entry.instance.destroy?.();
        } catch {
          // Best-effort cleanup across all pooled instances.
        }
      }
      interstitialPool.clear();
      for (const entry of bannerPool.values()) {
        try {
          entry.instance.offError?.(entry.onErrorHandler);
          entry.instance.hide();
          entry.instance.destroy?.();
        } catch {
          // Best-effort cleanup across all pooled banners.
        }
      }
      bannerPool.clear();
      backoffUntilByUnit.clear();
    },
  };
}
