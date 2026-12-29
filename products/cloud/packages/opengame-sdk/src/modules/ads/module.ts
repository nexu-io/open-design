/**
 * Guarded Ads module (`GameBridge.ads`) plugin for `@opengame/sdk`.
 * Integrates Single-Flight mutex, load/show timeout fuses, `deferPauseUntilStart`,
 * `minIntervalSec` interstitial pacing, `SdkKernel`'s ref-counted `AudioGuard` mute lock,
 * LIFO global+call pause/resume hooks, and structured SDK event bus telemetry.
 */
import { GAME_SDK_ALL_GLOBAL_NAMES } from '../../core/config.ts';
import type { LifecycleEventName, SdkModule, SdkModuleContext } from '../../core/types.ts';
import type {
  AdAdapter,
  AdEvent,
  AdEventListener,
  AdHooks,
  AdKind,
  AdResult,
  BannerOptions,
  GameAdPlacement,
  GameBridgeAds,
} from './types.ts';
import { createPlaygamaAdAdapter } from './adapters/playgama.ts';

export const DEFAULT_ADS_LOAD_TIMEOUT_MS = 15_000;
export const DEFAULT_ADS_SHOW_TIMEOUT_MS = 120_000;
const AUDIO_MUTE_SOURCE = 'ads';

export interface AdsModuleOptions {
  /** Explicit adapter. When omitted, reuses a preinstalled host bridge or falls back to a safe unavailable adapter. */
  adapter?: AdAdapter;
  placements?: readonly GameAdPlacement[];
  loadTimeoutMs?: number;
  maxShowTimeoutMs?: number;
  defaultInterstitialIntervalSec?: number;
  onEvent?: AdEventListener;
}

function isNonEmptyPlacement(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function errorCodeFrom(error: unknown): string {
  if (error && typeof error === 'object') {
    const rec = error as Record<string, unknown>;
    if (typeof rec.code === 'string' && rec.code.trim()) return rec.code.trim();
    if (typeof rec.errCode === 'number' || typeof rec.errCode === 'string') return String(rec.errCode);
  }
  if (error instanceof Error && error.name && error.name !== 'Error') return error.name;
  return 'AD_ERROR';
}

function normalizeResult(raw: unknown, kind: AdKind, provider: string): AdResult {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, rewarded: false, status: 'error', provider, code: 'INVALID_AD_RESULT' };
  }
  const candidate = raw as Partial<AdResult>;
  const code = typeof candidate.code === 'string' && candidate.code.trim() ? candidate.code.trim() : undefined;
  const message = typeof candidate.message === 'string' && candidate.message.trim()
    ? candidate.message.trim()
    : undefined;
  const resolvedProvider = typeof candidate.provider === 'string' && candidate.provider.trim()
    ? candidate.provider.trim()
    : provider;

  if (kind === 'rewarded') {
    if (candidate.status === 'rewarded' && candidate.rewarded === true) {
      return { ok: true, rewarded: true, status: 'rewarded', provider: resolvedProvider };
    }
    const status = candidate.status === 'dismissed'
      || candidate.status === 'unavailable'
      || candidate.status === 'cooldown'
      || candidate.status === 'busy'
      || candidate.status === 'error'
      ? candidate.status
      : 'dismissed';
    return {
      ok: false,
      rewarded: false,
      status,
      provider: resolvedProvider,
      ...(code ? { code } : {}),
      ...(message ? { message } : {}),
    };
  }

  if (candidate.status === 'completed') {
    return { ok: true, rewarded: false, status: 'completed', provider: resolvedProvider };
  }
  const status = candidate.status === 'dismissed'
    || candidate.status === 'unavailable'
    || candidate.status === 'cooldown'
    || candidate.status === 'busy'
    || candidate.status === 'error'
    ? candidate.status
    : 'error';
  return {
    ok: false,
    rewarded: false,
    status,
    provider: resolvedProvider,
    ...(code ? { code } : {}),
    ...(message ? { message } : {}),
  };
}

function createUnavailableAdAdapter(provider: string): AdAdapter {
  return {
    provider,
    isAvailable: () => false,
    showRewarded: async () => ({ ok: false, rewarded: false, status: 'unavailable', provider, code: 'AD_PROVIDER_UNAVAILABLE' }),
    showInterstitial: async () => ({ ok: false, rewarded: false, status: 'unavailable', provider, code: 'AD_PROVIDER_UNAVAILABLE' }),
  };
}

function findPreinstalledBridgeAds(
  host: Record<string, unknown>,
): { ads: GameBridgeAds; lifecycle: Record<string, unknown> | null } | null {
  const isMockHost = host.__omGameAdsMockInstalled === true;
  const isPlaygamaHost = host.__omPlaygamaBridgeInstalled === true;
  const isOpenPaaSHost = host.__omOpenPaaSAdsBridgeInstalled === true;
  if (!isMockHost && !isPlaygamaHost && !isOpenPaaSHost) return null;
  for (const name of GAME_SDK_ALL_GLOBAL_NAMES) {
    const candidate = host[name];
    if (!candidate || typeof candidate !== 'object') continue;
    const record = candidate as Record<string, unknown>;
    const ads = record.ads;
    if (!ads || typeof ads !== 'object' || typeof (ads as { showRewarded?: unknown }).showRewarded !== 'function') {
      continue;
    }
    const provider = (ads as { provider?: unknown }).provider;
    if (
      (isMockHost && provider === 'mock')
      || (isPlaygamaHost && provider === 'playgama')
      || (isOpenPaaSHost && provider === 'openpaas')
    ) {
      const lifecycle = record.lifecycle && typeof record.lifecycle === 'object'
        ? (record.lifecycle as Record<string, unknown>)
        : null;
      return { ads: ads as GameBridgeAds, lifecycle };
    }
  }
  return null;
}

function autoResolveAdapter(ctx: SdkModuleContext): AdAdapter {
  if (ctx.env.host === 'playgama') return createPlaygamaAdAdapter({ globalScope: ctx.host });
  return createUnavailableAdAdapter(ctx.env.host);
}

export function createAdsModule(options: AdsModuleOptions = {}): SdkModule<'ads', GameBridgeAds> {
  return {
    name: 'ads',
    version: '1.0.0',
    setup(ctx: SdkModuleContext) {
      if (!options.adapter) {
        const preinstalled = findPreinstalledBridgeAds(ctx.host);
        if (preinstalled) {
          const forwardLifecycle = (event: LifecycleEventName): void | boolean | Promise<void | boolean> => {
            if (!preinstalled.lifecycle) return undefined;
            if (
              event === 'firstFrameReady'
              || event === 'ready'
              || event === 'gameplayStart'
              || event === 'gameplayStop'
            ) {
              const fn = preinstalled.lifecycle[event];
              if (typeof fn !== 'function') return undefined;
              try {
                const ret = (fn as () => unknown).call(preinstalled.lifecycle);
                if (event !== 'ready') return undefined;
                const checkReadySent = () => (
                  typeof preinstalled.lifecycle?.isReadySent === 'function'
                    ? Boolean((preinstalled.lifecycle.isReadySent as () => unknown)())
                    : true
                );
                if (ret === false) return false;
                if (ret && typeof (ret as Promise<unknown>).then === 'function') {
                  return Promise.resolve(ret).then(
                    (val) => (val === false ? false : checkReadySent()),
                    () => false,
                  );
                }
                return checkReadySent();
              } catch {
                return event === 'ready' ? false : undefined;
              }
            }
            return undefined;
          };
          const offPreinstalled = ctx.onLifecycle(forwardLifecycle);
          return {
            api: preinstalled.ads,
            dispose() {
              offPreinstalled();
            },
          };
        }
      }

      const adapter = options.adapter ?? autoResolveAdapter(ctx);
      const provider = adapter.provider;
      const loadTimeoutMs = Math.max(1, options.loadTimeoutMs ?? DEFAULT_ADS_LOAD_TIMEOUT_MS);
      const maxShowTimeoutMs = Math.max(loadTimeoutMs, options.maxShowTimeoutMs ?? DEFAULT_ADS_SHOW_TIMEOUT_MS);
      const defaultInterstitialIntervalSec = Math.max(0, options.defaultInterstitialIntervalSec ?? 0);

      const placementMap = new Map<string, GameAdPlacement>();
      for (const p of options.placements ?? []) placementMap.set(p.id, p);

      const listeners = new Set<AdEventListener>();
      if (options.onEvent) listeners.add(options.onEvent);
      const offLifecycle = adapter.onLifecycle
        ? ctx.onLifecycle((event) => {
            try { return adapter.onLifecycle?.(event); } catch { return event === 'ready' ? false : undefined; }
          })
        : null;

      const lastInterstitialAt = new Map<string, number>();
      let modulePauseHandler: AdHooks | null = null;
      let activeFlight = false;
      let disposed = false;
      let abortActiveFlight: ((code: string) => void) | null = null;

      function emitAd(event: Omit<AdEvent, 'provider' | 'timestamp'>): void {
        const full: AdEvent = { ...event, provider, timestamp: ctx.now() };
        ctx.emit('ads', event.type, {
          placement: event.placement,
          kind: event.kind,
          provider,
          ...(event.code ? { code: event.code } : {}),
          ...(typeof event.durationMs === 'number' ? { durationMs: event.durationMs } : {}),
        });
        for (const fn of [...listeners]) {
          try { fn(full); } catch { /* ignore */ }
        }
      }

      async function runFullscreen(kind: 'rewarded' | 'interstitial', rawPlacement: string, hooks?: AdHooks): Promise<AdResult> {
        if (disposed) {
          return { ok: false, rewarded: false, status: 'error', provider, code: 'AD_DISPOSED' };
        }
        if (!isNonEmptyPlacement(rawPlacement)) {
          const invalid: AdResult = { ok: false, rewarded: false, status: 'error', provider, code: 'INVALID_PLACEMENT' };
          emitAd({ type: 'error', placement: String(rawPlacement ?? ''), kind, code: invalid.code });
          return invalid;
        }
        const placement = rawPlacement.trim();

        if (activeFlight) {
          const busy: AdResult = { ok: false, rewarded: false, status: 'busy', provider };
          emitAd({ type: 'busy', placement, kind });
          return busy;
        }

        if (kind === 'interstitial' && !adapter.managesInterstitialCooldown) {
          const decl = placementMap.get(placement);
          const minIntervalSec = typeof decl?.minIntervalSec === 'number' && decl.minIntervalSec >= 0
            ? decl.minIntervalSec
            : defaultInterstitialIntervalSec;
          if (minIntervalSec > 0) {
            const last = lastInterstitialAt.get(placement);
            if (last !== undefined && ctx.now() - last < minIntervalSec * 1000) {
              const cooled: AdResult = { ok: false, rewarded: false, status: 'cooldown', provider };
              emitAd({ type: 'cooldown', placement, kind });
              return cooled;
            }
          }
        }

        const invoker = kind === 'rewarded'
          ? adapter.showRewarded.bind(adapter)
          : adapter.showInterstitial?.bind(adapter);
        if (!invoker) {
          const unavailable: AdResult = { ok: false, rewarded: false, status: 'unavailable', provider, code: 'UNSUPPORTED_KIND' };
          emitAd({ type: 'unavailable', placement, kind, code: unavailable.code });
          return unavailable;
        }

        activeFlight = true;
        const abortCtrl = ctx.createAbortController();
        let paused = false;
        let muted = false;
        let impressionEmitted = false;
        let settled = false;
        let timer: ReturnType<typeof setTimeout> | undefined;

        const capturedGlobalPause = modulePauseHandler ?? ctx.getPauseHandler();

        const enterAdState = () => {
          if (paused) return;
          paused = true;
          muted = ctx.audio.acquireMute(AUDIO_MUTE_SOURCE);
          emitAd({ type: 'pause', placement, kind });
          try { capturedGlobalPause?.onPause?.(); } catch { /* ignore */ }
          try { hooks?.onPause?.(); } catch { /* ignore */ }
        };

        const exitAdState = () => {
          if (!paused) return;
          paused = false;
          if (muted) {
            muted = false;
            ctx.audio.releaseMute(AUDIO_MUTE_SOURCE);
          }
          emitAd({ type: 'resume', placement, kind });
          try { hooks?.onResume?.(); } catch { /* ignore */ }
          try { capturedGlobalPause?.onResume?.(); } catch { /* ignore */ }
        };

        try {
          const startedAt = ctx.now();
          emitAd({ type: 'request', placement, kind });
          if (!adapter.deferPauseUntilStart) enterAdState();

          const rawResult = await new Promise<AdResult>((resolve) => {
            const finish = (result: AdResult) => {
              if (settled) return;
              settled = true;
              if (timer !== undefined) {
                clearTimeout(timer);
                timer = undefined;
              }
              if (abortActiveFlight === forceAbort) abortActiveFlight = null;
              resolve(result);
            };

            const forceAbort = (code: string) => {
              if (settled) return;
              finish({ ok: false, rewarded: false, status: 'error', provider, code });
              abortCtrl.abort();
            };
            abortActiveFlight = forceAbort;

            const armTimeout = (ms: number, code: string) => {
              if (timer !== undefined) clearTimeout(timer);
              timer = setTimeout(() => forceAbort(code), ms);
            };
            armTimeout(loadTimeoutMs, 'AD_TIMEOUT');

            const notifyStart = () => {
              if (settled || impressionEmitted) return;
              impressionEmitted = true;
              emitAd({ type: 'impression', placement, kind });
              enterAdState();
              armTimeout(maxShowTimeoutMs, 'AD_SHOW_TIMEOUT');
            };

            Promise.resolve()
              .then(() => invoker(placement, {
                placement,
                kind,
                notifyStart,
                signal: abortCtrl.signal,
              }))
              .then(
                (res) => finish(normalizeResult(res, kind, provider)),
                (err) => finish({ ok: false, rewarded: false, status: 'error', provider, code: errorCodeFrom(err) }),
              );
          });

          if (kind === 'interstitial' && rawResult.status === 'completed' && !adapter.managesInterstitialCooldown) {
            lastInterstitialAt.set(placement, ctx.now());
          }
          emitAd({
            type: rawResult.status,
            placement,
            kind,
            durationMs: Math.max(0, ctx.now() - startedAt),
            ...(rawResult.code ? { code: rawResult.code } : {}),
          });
          return rawResult;
        } finally {
          if (timer !== undefined) clearTimeout(timer);
          abortActiveFlight = null;
          exitAdState();
          activeFlight = false;
        }
      }

      const api: GameBridgeAds = {
        get provider() {
          return provider;
        },
        showRewarded(placement: string, hooks?: AdHooks) {
          return runFullscreen('rewarded', placement, hooks);
        },
        showInterstitial(placement: string, hooks?: AdHooks) {
          return runFullscreen('interstitial', placement, hooks);
        },
        isAvailable(placement: string, kind: AdKind = 'rewarded'): boolean {
          if (!isNonEmptyPlacement(placement)) return false;
          try {
            return Boolean(adapter.isAvailable(placement.trim(), kind));
          } catch {
            return false;
          }
        },
        async showBanner(placement: string, bannerOptions?: BannerOptions): Promise<AdResult> {
          if (disposed) {
            return { ok: false, rewarded: false, status: 'error', provider, code: 'AD_DISPOSED' };
          }
          if (!isNonEmptyPlacement(placement)) {
            return { ok: false, rewarded: false, status: 'error', provider, code: 'INVALID_PLACEMENT' };
          }
          const clean = placement.trim();
          if (!adapter.showBanner) {
            const res: AdResult = { ok: false, rewarded: false, status: 'unavailable', provider, code: 'UNSUPPORTED_KIND' };
            emitAd({ type: 'unavailable', placement: clean, kind: 'banner', code: res.code });
            return res;
          }
          emitAd({ type: 'request', placement: clean, kind: 'banner' });
          try {
            const res = normalizeResult(await adapter.showBanner(clean, bannerOptions), 'banner', provider);
            if (res.ok) emitAd({ type: 'impression', placement: clean, kind: 'banner' });
            emitAd({ type: res.status, placement: clean, kind: 'banner', ...(res.code ? { code: res.code } : {}) });
            return res;
          } catch (err) {
            const code = errorCodeFrom(err);
            emitAd({ type: 'error', placement: clean, kind: 'banner', code });
            return { ok: false, rewarded: false, status: 'error', provider, code };
          }
        },
        hideBanner(placement?: string): void {
          try {
            adapter.hideBanner?.(typeof placement === 'string' ? placement.trim() : undefined);
          } catch { /* ignore */ }
        },
        setPauseHandler(handler: AdHooks | null): void {
          modulePauseHandler = handler && typeof handler === 'object' ? { ...handler } : null;
        },
        trackButtonShown(placement: string, kind: AdKind = 'rewarded'): void {
          if (!isNonEmptyPlacement(placement)) return;
          emitAd({ type: 'button_shown', placement: placement.trim(), kind });
        },
        onEvent(listener: AdEventListener): () => void {
          listeners.add(listener);
          return () => { listeners.delete(listener); };
        },
      };

      return {
        api,
        dispose() {
          if (disposed) return;
          disposed = true;
          abortActiveFlight?.('AD_DISPOSED');
          offLifecycle?.();
          listeners.clear();
          try { adapter.dispose?.(); } catch { /* ignore */ }
        },
      };
    },
  };
}
