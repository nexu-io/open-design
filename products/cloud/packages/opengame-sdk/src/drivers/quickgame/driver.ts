/**
 * QuickGame PlatformDriver for Chinese OEM Mini Games (`qg` / `hbs`):
 * OPPO, VIVO, Xiaomi, and Huawei Quick Games.
 */
import type {
  DriverAdAdapterOptions,
  DriverDeviceCapability,
  DriverHostLifecycleHandlers,
  DriverLifecycleCapability,
  DriverStorageCapability,
  DriverUiCapability,
  PlatformDriver,
} from '../../core/driver.ts';
import type { AnyGlobal } from '../../core/global-scope.ts';
import type { SdkResult } from '../../core/types.ts';
import { createMiniGameAdAdapter, type MiniGameHostApi } from '../../modules/ads/adapters/minigame.ts';
import type { DeviceViewportInfo, HapticStyle } from '../../modules/device.ts';
import type { ModalOptions, ToastOptions } from '../../modules/ui.ts';

export type QuickGameVendor = 'oppo' | 'vivo' | 'xiaomi' | 'huawei';

export interface QuickGameVendorProfile {
  readonly id: QuickGameVendor;
  readonly unitParamKey: 'adUnitId' | 'posId';
}

export const QUICKGAME_VENDOR_PROFILES: Readonly<Record<QuickGameVendor, QuickGameVendorProfile>> = {
  oppo: { id: 'oppo', unitParamKey: 'adUnitId' },
  vivo: { id: 'vivo', unitParamKey: 'posId' },
  xiaomi: { id: 'xiaomi', unitParamKey: 'adUnitId' },
  huawei: { id: 'huawei', unitParamKey: 'adUnitId' },
};

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object';
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function readBrandHint(qg: Record<string, unknown>): string {
  try {
    if (typeof qg.getProvider === 'function') {
      const p = (qg.getProvider as () => unknown)();
      if (typeof p === 'string' && p.trim()) return p.trim().toLowerCase();
    }
  } catch { /* ignore */ }
  try {
    if (typeof qg.getSystemInfoSync === 'function') {
      const info = (qg.getSystemInfoSync as () => unknown)();
      if (isObject(info)) {
        const raw = info.brand ?? info.manufacturer ?? info.platform;
        if (typeof raw === 'string' && raw.trim()) return raw.trim().toLowerCase();
      }
    }
  } catch { /* ignore */ }
  return '';
}

/**
 * Resolves the specific QuickGame OEM vendor (`huawei` | `oppo` | `vivo` | `xiaomi`)
 * and its raw host object (`hbs` or `qg`) from the collected global scopes.
 */
export function detectQuickGameHost(
  scopes: readonly AnyGlobal[],
): { vendor: QuickGameVendor; rawHost: Record<string, unknown> } | null {
  for (const scope of scopes) {
    if (isObject(scope.hbs) && (typeof scope.hbs.getSystemInfoSync === 'function' || typeof scope.hbs.createRewardedVideoAd === 'function')) {
      return { vendor: 'huawei', rawHost: scope.hbs };
    }
  }
  for (const scope of scopes) {
    const qg = scope.qg;
    if (!isObject(qg)) continue;
    const hasQuickGameApi =
      typeof qg.createRewardedVideoAd === 'function'
      || typeof qg.getSystemInfoSync === 'function'
      || typeof qg.getProvider === 'function'
      || typeof qg.onShow === 'function';
    if (!hasQuickGameApi) continue;

    const hint = readBrandHint(qg);
    if (hint.includes('huawei') || hint.includes('honor') || hint.includes('hbs')) {
      return { vendor: 'huawei', rawHost: qg };
    }
    if (hint.includes('vivo') || hint.includes('iqoo')) {
      return { vendor: 'vivo', rawHost: qg };
    }
    if (hint.includes('xiaomi') || hint.includes('redmi') || hint.includes('miui')) {
      return { vendor: 'xiaomi', rawHost: qg };
    }
    return { vendor: 'oppo', rawHost: qg };
  }
  return null;
}

export function createQuickGameDriver(
  vendor: QuickGameVendor,
  rawHost: Record<string, unknown>,
): PlatformDriver {
  const profile = QUICKGAME_VENDOR_PROFILES[vendor];
  const provider = profile.id;

  const lifecycle: DriverLifecycleCapability = {
    bindHostEvents(handlers: DriverHostLifecycleHandlers): () => void {
      const cleanups: Array<() => void> = [];
      if (typeof rawHost.onHide === 'function') {
        rawHost.onHide(handlers.onHide);
        if (typeof rawHost.offHide === 'function') {
          cleanups.push(() => (rawHost.offHide as (fn: () => void) => void)(handlers.onHide));
        }
      }
      if (typeof rawHost.onShow === 'function') {
        rawHost.onShow(handlers.onShow);
        if (typeof rawHost.offShow === 'function') {
          cleanups.push(() => (rawHost.offShow as (fn: () => void) => void)(handlers.onShow));
        }
      }
      return () => {
        for (const fn of cleanups) {
          try { fn(); } catch { /* ignore */ }
        }
      };
    },
  };

  const storage: DriverStorageCapability | undefined =
    typeof rawHost.getStorageSync === 'function' && typeof rawHost.setStorageSync === 'function'
      ? {
          provider,
          get(fullKey: string): string | null {
            const val = (rawHost.getStorageSync as (k: string) => unknown)(fullKey);
            return typeof val === 'string' && val.length > 0 ? val : val === '' ? '' : null;
          },
          set(fullKey: string, value: string): SdkResult {
            try {
              (rawHost.setStorageSync as (k: string, v: string) => void)(fullKey, value);
              return { ok: true, provider };
            } catch (err) {
              return { ok: false, provider, code: 'STORAGE_WRITE_FAILED', message: err instanceof Error ? err.message : String(err) };
            }
          },
          remove(fullKey: string): SdkResult {
            if (typeof rawHost.removeStorageSync !== 'function') {
              return { ok: false, provider, code: 'STORAGE_REMOVE_UNSUPPORTED' };
            }
            try {
              (rawHost.removeStorageSync as (k: string) => void)(fullKey);
              return { ok: true, provider };
            } catch (err) {
              return { ok: false, provider, code: 'STORAGE_WRITE_FAILED', message: err instanceof Error ? err.message : String(err) };
            }
          },
          ...(typeof rawHost.getStorageInfoSync === 'function'
            ? {
                listKeys(): string[] {
                  const info = (rawHost.getStorageInfoSync as () => { keys?: unknown } | undefined)();
                  return Array.isArray(info?.keys) ? info.keys.filter((k): k is string => typeof k === 'string') : [];
                },
              }
            : {}),
        }
      : undefined;

  const device: DriverDeviceCapability = {
    vibrate(style: HapticStyle): SdkResult {
      try {
        if (style === 'heavy' && typeof rawHost.vibrateLong === 'function') {
          (rawHost.vibrateLong as () => void)();
          return { ok: true, provider };
        }
        if (typeof rawHost.vibrateShort === 'function') {
          (rawHost.vibrateShort as () => void)();
          return { ok: true, provider };
        }
      } catch (err) {
        return { ok: false, provider, code: 'VIBRATE_FAILED', message: err instanceof Error ? err.message : String(err) };
      }
      return { ok: false, provider, code: 'VIBRATE_UNAVAILABLE' };
    },
    getViewport(): DeviceViewportInfo {
      let width = 360;
      let height = 640;
      let pixelRatio = 2;
      try {
        if (typeof rawHost.getSystemInfoSync === 'function') {
          const sys = (rawHost.getSystemInfoSync as () => unknown)();
          if (isObject(sys)) {
            width = Math.max(1, finiteNumber(sys.windowWidth ?? sys.screenWidth, width));
            height = Math.max(1, finiteNumber(sys.windowHeight ?? sys.screenHeight, height));
            pixelRatio = Math.max(1, finiteNumber(sys.pixelRatio, pixelRatio));
          }
        }
      } catch { /* ignore */ }
      return {
        width,
        height,
        pixelRatio,
        safeArea: { top: 0, right: 0, bottom: 0, left: 0 },
        menuButton: null,
      };
    },
  };

  const ui: DriverUiCapability | undefined =
    typeof rawHost.showToast === 'function' || typeof rawHost.showDialog === 'function'
      ? {
          ...(typeof rawHost.showToast === 'function'
            ? {
                async showToast(options: Required<ToastOptions>): Promise<SdkResult> {
                  try {
                    (rawHost.showToast as (o: Record<string, unknown>) => void)({
                      title: options.title,
                      message: options.title,
                      duration: options.durationMs,
                    });
                    return { ok: true, provider };
                  } catch (err) {
                    return { ok: false, provider, code: 'UI_FAILED', message: err instanceof Error ? err.message : String(err) };
                  }
                },
              }
            : {}),
          ...(typeof rawHost.showDialog === 'function'
            ? {
                async showModal(options: Required<ModalOptions>): Promise<SdkResult<{ confirmed: boolean }>> {
                  return new Promise((resolve) => {
                    try {
                      (rawHost.showDialog as (o: Record<string, unknown>) => void)({
                        title: options.title,
                        message: options.content,
                        buttons: options.showCancel
                          ? [{ text: options.cancelText }, { text: options.confirmText }]
                          : [{ text: options.confirmText }],
                        success: (res?: { index?: number }) => {
                          const confirmed = options.showCancel ? res?.index === 1 : true;
                          resolve({ ok: true, provider, data: { confirmed } });
                        },
                        cancel: () => resolve({ ok: true, provider, data: { confirmed: false } }),
                        fail: () => resolve({ ok: false, provider, code: 'UI_FAILED', data: { confirmed: false } }),
                      });
                    } catch (err) {
                      resolve({
                        ok: false,
                        provider,
                        code: 'UI_FAILED',
                        message: err instanceof Error ? err.message : String(err),
                        data: { confirmed: false },
                      });
                    }
                  });
                },
              }
            : {}),
        }
      : undefined;

  return {
    id: provider,
    family: 'quickgame',
    rawHost,
    isExternalCallsSupported: false,
    isExternalLinksAllowed: false,
    lifecycle,
    storage,
    device,
    ui,
    createAdAdapter(options: DriverAdAdapterOptions = {}) {
      const unitKey = profile.unitParamKey;
      const adaptedHost: MiniGameHostApi = {
        ...(typeof rawHost.createRewardedVideoAd === 'function'
          ? {
              createRewardedVideoAd: (opts: { adUnitId: string }) =>
                (rawHost.createRewardedVideoAd as (o: Record<string, unknown>) => ReturnType<NonNullable<MiniGameHostApi['createRewardedVideoAd']>>)({
                  [unitKey]: opts.adUnitId,
                }),
            }
          : {}),
        ...(typeof rawHost.createInterstitialAd === 'function'
          ? {
              createInterstitialAd: (opts: { adUnitId: string }) =>
                (rawHost.createInterstitialAd as (o: Record<string, unknown>) => ReturnType<NonNullable<MiniGameHostApi['createInterstitialAd']>>)({
                  [unitKey]: opts.adUnitId,
                }),
            }
          : {}),
        ...(typeof rawHost.createBannerAd === 'function'
          ? {
              createBannerAd: (opts: { adUnitId: string; style?: { left: number; top: number; width: number } }) =>
                (rawHost.createBannerAd as (o: Record<string, unknown>) => ReturnType<NonNullable<MiniGameHostApi['createBannerAd']>>)({
                  [unitKey]: opts.adUnitId,
                  ...(opts.style ? { style: opts.style } : {}),
                }),
            }
          : {}),
      };
      const base = createMiniGameAdAdapter({
        hostApi: adaptedHost,
        units: options.units,
        defaultRewardedUnitId: options.defaultRewardedUnitId,
        defaultInterstitialUnitId: options.defaultInterstitialUnitId,
        defaultBannerUnitId: options.defaultBannerUnitId,
        noFillCooldownMs: options.noFillCooldownMs,
        now: options.now,
      });
      return {
        ...base,
        provider,
        async showRewarded(placement, ctx) {
          const res = await base.showRewarded(placement, ctx);
          return { ...res, provider };
        },
        ...(base.showInterstitial
          ? {
              async showInterstitial(placement: string, ctx: Parameters<NonNullable<typeof base.showInterstitial>>[1]) {
                const res = await base.showInterstitial!(placement, ctx);
                return { ...res, provider };
              },
            }
          : {}),
        ...(base.showBanner
          ? {
              async showBanner(placement: string, opts?: Parameters<NonNullable<typeof base.showBanner>>[1]) {
                const res = await base.showBanner!(placement, opts);
                return { ...res, provider };
              },
            }
          : {}),
      };
    },
  };
}
