/**
 * Generic Wx-like MiniGame PlatformDriver (`createWxLikeDriver`).
 * Powers WeChat (`wx`), Douyin (`tt`), QQ (`qq`), Kuaishou (`ks`), Bilibili (`bl`),
 * Xiaohongshu (`xhs`), Alipay (`my`), Baidu (`swan`), and SUD OpenPaaS (`sud`)
 * from a single shared implementation driven by declarative `WxLikeProfile` entries.
 */
import type {
  DriverAdAdapterOptions,
  DriverAnalyticsCapability,
  DriverDeviceCapability,
  DriverEngagementCapability,
  DriverHostLifecycleHandlers,
  DriverLifecycleCapability,
  DriverShareCapability,
  DriverStorageCapability,
  DriverUiCapability,
  PlatformDriver,
} from '../../core/driver.ts';
import type { SdkResult } from '../../core/types.ts';
import { createMiniGameAdAdapter, type MiniGameHostApi } from '../../modules/ads/adapters/minigame.ts';
import { createOpenPaaSAdAdapter, type OpenPaaSHostApi } from '../../modules/ads/adapters/openpaas.ts';
import type { CapsuleMenuRect, DeviceViewportInfo, HapticStyle, SafeAreaInsets } from '../../modules/device.ts';
import type { SharePayload } from '../../modules/share.ts';
import type { ModalOptions, ToastOptions } from '../../modules/ui.ts';
import type { WxLikeProfile } from './profiles.ts';

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object';
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function parseMenuRect(raw: unknown): CapsuleMenuRect | null {
  if (!isObject(raw)) return null;
  const width = finiteNumber(raw.width, 0);
  const height = finiteNumber(raw.height, 0);
  if (width <= 0 || height <= 0) return null;
  const left = finiteNumber(raw.left, 0);
  const top = finiteNumber(raw.top, 0);
  const right = finiteNumber(raw.right, left + width);
  const bottom = finiteNumber(raw.bottom, top + height);
  return { top, right, bottom, left, width, height };
}

function buildLifecycleCapability(raw: Record<string, unknown>): DriverLifecycleCapability {
  return {
    bindHostEvents(handlers: DriverHostLifecycleHandlers): () => void {
      const cleanups: Array<() => void> = [];
      if (typeof raw.onHide === 'function') {
        raw.onHide(handlers.onHide);
        if (typeof raw.offHide === 'function') {
          cleanups.push(() => (raw.offHide as (fn: () => void) => void)(handlers.onHide));
        }
      }
      if (typeof raw.onShow === 'function') {
        raw.onShow(handlers.onShow);
        if (typeof raw.offShow === 'function') {
          cleanups.push(() => (raw.offShow as (fn: () => void) => void)(handlers.onShow));
        }
      }
      if (typeof raw.onAudioInterruptionBegin === 'function') {
        raw.onAudioInterruptionBegin(handlers.onAudioInterruptBegin);
        if (typeof raw.offAudioInterruptionBegin === 'function') {
          cleanups.push(() =>
            (raw.offAudioInterruptionBegin as (fn: () => void) => void)(handlers.onAudioInterruptBegin),
          );
        }
      }
      if (typeof raw.onAudioInterruptionEnd === 'function') {
        raw.onAudioInterruptionEnd(handlers.onAudioInterruptEnd);
        if (typeof raw.offAudioInterruptionEnd === 'function') {
          cleanups.push(() =>
            (raw.offAudioInterruptionEnd as (fn: () => void) => void)(handlers.onAudioInterruptEnd),
          );
        }
      }
      return () => {
        for (const fn of cleanups) {
          try { fn(); } catch { /* ignore */ }
        }
      };
    },
  };
}

function buildStorageCapability(
  profile: WxLikeProfile,
  raw: Record<string, unknown>,
): DriverStorageCapability | undefined {
  if (typeof raw.getStorageSync !== 'function' || typeof raw.setStorageSync !== 'function') {
    return undefined;
  }
  const provider = profile.id;
  const isObjectStyle = profile.storage.apiStyle === 'object';

  return {
    provider,
    get(fullKey: string): string | null {
      const result = isObjectStyle
        ? (raw.getStorageSync as (opts: { key: string }) => unknown)({ key: fullKey })
        : (raw.getStorageSync as (key: string) => unknown)(fullKey);
      const val = isObjectStyle && isObject(result) ? result.data : result;
      if (typeof val === 'string' && val.length > 0) return val;
      if (val === '') return '';
      return null;
    },
    set(fullKey: string, value: string): SdkResult {
      try {
        if (isObjectStyle) {
          (raw.setStorageSync as (opts: { key: string; data: string }) => void)({ key: fullKey, data: value });
        } else {
          (raw.setStorageSync as (key: string, data: string) => void)(fullKey, value);
        }
        return { ok: true, provider };
      } catch (err) {
        return {
          ok: false,
          provider,
          code: 'STORAGE_WRITE_FAILED',
          message: err instanceof Error ? err.message : String(err),
        };
      }
    },
    remove(fullKey: string): SdkResult {
      if (typeof raw.removeStorageSync !== 'function') {
        return { ok: false, provider, code: 'STORAGE_REMOVE_UNSUPPORTED' };
      }
      try {
        if (isObjectStyle) {
          (raw.removeStorageSync as (opts: { key: string }) => void)({ key: fullKey });
        } else {
          (raw.removeStorageSync as (key: string) => void)(fullKey);
        }
        return { ok: true, provider };
      } catch (err) {
        return {
          ok: false,
          provider,
          code: 'STORAGE_WRITE_FAILED',
          message: err instanceof Error ? err.message : String(err),
        };
      }
    },
    ...(typeof raw.getStorageInfoSync === 'function'
      ? {
          listKeys(): string[] {
            const info = (raw.getStorageInfoSync as () => { keys?: unknown } | undefined)();
            return Array.isArray(info?.keys) ? info.keys.filter((k): k is string => typeof k === 'string') : [];
          },
        }
      : {}),
  };
}

function buildDeviceCapability(
  profile: WxLikeProfile,
  raw: Record<string, unknown>,
  scope: Record<string, unknown>,
): DriverDeviceCapability {
  const provider = profile.id;
  return {
    vibrate(style: HapticStyle): SdkResult {
      try {
        if (style === 'heavy' && typeof raw.vibrateLong === 'function') {
          (raw.vibrateLong as () => void)();
          return { ok: true, provider };
        }
        if (typeof raw.vibrateShort === 'function') {
          if (profile.haptics.supportsTypeOption) {
            (raw.vibrateShort as (opts?: { type?: HapticStyle }) => void)({ type: style });
          } else {
            (raw.vibrateShort as () => void)();
          }
          return { ok: true, provider };
        }
      } catch (err) {
        return {
          ok: false,
          provider,
          code: 'VIBRATE_FAILED',
          message: err instanceof Error ? err.message : String(err),
        };
      }
      return { ok: false, provider, code: 'VIBRATE_UNAVAILABLE' };
    },

    getViewport(): DeviceViewportInfo {
      let width = 360;
      let height = 640;
      let pixelRatio = 2;
      let hasContainerSize = false;
      let hasPixelRatio = false;
      let winWidth = 0;
      let winHeight = 0;
      let sysWidth = 0;
      let sysHeight = 0;
      let rawSafe: Record<string, unknown> | null = null;
      let rawSafeW = 0;
      let rawSafeH = 0;

      try {
        if (typeof raw.getContainerInfo === 'function') {
          const info = (raw.getContainerInfo as () => unknown)();
          if (isObject(info)) {
            const cw = finiteNumber(info.containerWidth ?? info.width, 0);
            const ch = finiteNumber(info.containerHeight ?? info.height, 0);
            if (cw > 0 && ch > 0) {
              width = cw;
              height = ch;
              hasContainerSize = true;
            }
            const cpr = finiteNumber(info.pixelRatio, 0);
            if (cpr > 0) {
              pixelRatio = cpr;
              hasPixelRatio = true;
            }
          }
        }
        if (typeof raw.getWindowInfo === 'function') {
          const winInfo = (raw.getWindowInfo as () => unknown)();
          if (isObject(winInfo)) {
            winWidth = finiteNumber(winInfo.windowWidth ?? winInfo.screenWidth, 0);
            winHeight = finiteNumber(winInfo.windowHeight ?? winInfo.screenHeight, 0);
            if (!hasContainerSize && winWidth > 0 && winHeight > 0) {
              width = winWidth;
              height = winHeight;
            }
            const wpr = finiteNumber(winInfo.pixelRatio, 0);
            if (wpr > 0 && (!hasPixelRatio || pixelRatio <= 1)) {
              pixelRatio = wpr;
              hasPixelRatio = true;
            }
            if (isObject(winInfo.safeArea)) {
              rawSafe = winInfo.safeArea;
              rawSafeW = winWidth > 0 ? winWidth : width;
              rawSafeH = winHeight > 0 ? winHeight : height;
            }
          }
        }
        if (typeof raw.getSystemInfoSync === 'function') {
          const sys = (raw.getSystemInfoSync as () => unknown)();
          if (isObject(sys)) {
            sysWidth = finiteNumber(sys.windowWidth ?? sys.screenWidth, 0);
            sysHeight = finiteNumber(sys.windowHeight ?? sys.screenHeight, 0);
            if (!hasContainerSize && winWidth <= 0 && sysWidth > 0 && sysHeight > 0) {
              width = sysWidth;
              height = sysHeight;
            }
            const spr = finiteNumber(sys.pixelRatio, 0);
            if (spr > 0 && (!hasPixelRatio || pixelRatio <= 1)) {
              pixelRatio = spr;
              hasPixelRatio = true;
            }
            if (!rawSafe && isObject(sys.safeArea)) {
              rawSafe = sys.safeArea;
              rawSafeW = sysWidth > 0 ? sysWidth : width;
              rawSafeH = sysHeight > 0 ? sysHeight : height;
            }
          }
        }
      } catch {
        // Keep safe defaults.
      }

      let menuButton: CapsuleMenuRect | null = null;
      if (typeof raw.getMenuButtonBoundingClientRect === 'function') {
        try {
          menuButton = parseMenuRect((raw.getMenuButtonBoundingClientRect as () => unknown)());
        } catch {
          menuButton = null;
        }
      }

      // Normalize physical-pixel metrics returned by some hosts (e.g. iOS HelloPinK Runtime 3)
      // back into logical points without affecting compliant logical-pixel hosts or tablets.
      const screenPx = isObject(scope.__OM_OPENPAAS_SCREEN_PX__) ? scope.__OM_OPENPAAS_SCREEN_PX__ : null;
      const screenPxW = screenPx ? finiteNumber(screenPx.width, 0) : 0;
      let displayScale = pixelRatio > 1.25 ? pixelRatio : 1;
      if (displayScale <= 1.25 && menuButton && menuButton.height >= 52) {
        displayScale = Math.min(4, Math.max(2, Math.round(menuButton.height / 32)));
      }
      const isMenuPhysical = Boolean(
        menuButton
        && displayScale >= 1.5
        && menuButton.height >= 48
        && (menuButton.height / displayScale) >= 20
        && (menuButton.height / displayScale) <= 52,
      );
      const matchesScreenPx = Boolean(
        screenPxW > 0
        && displayScale >= 1.5
        && Math.abs(width - screenPxW) <= Math.max(4, screenPxW * 0.02)
        && (width / displayScale) >= 260,
      );
      const isViewportPhysical = Boolean(
        matchesScreenPx
        || (isMenuPhysical && displayScale >= 1.5 && width >= 640 && (width / displayScale) >= 260),
      );
      if (isViewportPhysical) {
        width = Math.max(1, Math.round(width / displayScale));
        height = Math.max(1, Math.round(height / displayScale));
        if (pixelRatio <= 1.25) pixelRatio = displayScale;
      }

      let safeArea: SafeAreaInsets = { top: 0, right: 0, bottom: 0, left: 0 };
      if (rawSafe) {
        let saTop = Math.max(0, finiteNumber(rawSafe.top, 0));
        let saLeft = Math.max(0, finiteNumber(rawSafe.left, 0));
        let saRight = Math.max(0, rawSafeW - finiteNumber(rawSafe.right, rawSafeW));
        let saBottom = Math.max(0, rawSafeH - finiteNumber(rawSafe.bottom, rawSafeH));
        const safeIsPhysical = Boolean(
          displayScale >= 1.5
          && rawSafeW > 0
          && Math.abs((rawSafeW / width) - displayScale) <= 0.15,
        );
        if (safeIsPhysical) {
          saTop = Math.round(saTop / displayScale);
          saLeft = Math.round(saLeft / displayScale);
          saRight = Math.round(saRight / displayScale);
          saBottom = Math.round(saBottom / displayScale);
        }
        safeArea = { top: saTop, right: saRight, bottom: saBottom, left: saLeft };
      }

      if (menuButton) {
        if (isMenuPhysical || (displayScale >= 1.5 && menuButton.right > width * 1.25)) {
          menuButton = {
            top: Math.round(menuButton.top / displayScale),
            left: Math.round(menuButton.left / displayScale),
            width: Math.round(menuButton.width / displayScale),
            height: Math.round(menuButton.height / displayScale),
            right: Math.round(menuButton.right / displayScale),
            bottom: Math.round(menuButton.bottom / displayScale),
          };
        }
        if (safeArea.top < menuButton.bottom) {
          safeArea = { ...safeArea, top: menuButton.bottom };
        }
      }

      return { width, height, pixelRatio, safeArea, menuButton };
    },
  };
}

function buildShareCapability(
  profile: WxLikeProfile,
  raw: Record<string, unknown>,
): DriverShareCapability | undefined {
  if (typeof raw.shareAppMessage !== 'function') return undefined;
  const provider = profile.id;
  const isCallbackStyle = profile.share?.callbackStyle === 'callback';

  return {
    canShare: () => true,
    async share(payload: SharePayload = {}): Promise<SdkResult<{ method?: 'native' }>> {
      if (isCallbackStyle) {
        return new Promise((resolve) => {
          let settled = false;
          const finish = (res: SdkResult<{ method?: 'native' }>) => {
            if (!settled) {
              settled = true;
              resolve(res);
            }
          };
          try {
            (raw.shareAppMessage as (opts: Record<string, unknown>) => void)({
              ...(payload.query ? { query: payload.query } : {}),
              success: () => finish({ ok: true, provider, data: { method: 'native' } }),
              fail: (err?: { errMsg?: string }) =>
                finish({ ok: false, provider, code: 'SHARE_FAILED', message: err?.errMsg }),
            });
          } catch (err) {
            finish({
              ok: false,
              provider,
              code: 'SHARE_FAILED',
              message: err instanceof Error ? err.message : String(err),
            });
          }
        });
      }

      try {
        (raw.shareAppMessage as (opts: Record<string, unknown>) => void)({
          ...(payload.title ? { title: payload.title } : {}),
          ...(payload.query ? { query: payload.query } : {}),
          ...(payload.imageUrl ? { imageUrl: payload.imageUrl } : {}),
        });
        return { ok: true, provider, data: { method: 'native' } };
      } catch (err) {
        return {
          ok: false,
          provider,
          code: 'SHARE_FAILED',
          message: err instanceof Error ? err.message : String(err),
        };
      }
    },
  };
}

function buildUiCapability(
  profile: WxLikeProfile,
  raw: Record<string, unknown>,
): DriverUiCapability | undefined {
  const hasToast = typeof raw.showToast === 'function';
  const hasModal = typeof raw.showModal === 'function';
  if (!hasToast && !hasModal) return undefined;
  const provider = profile.id;
  const supportedIcons = profile.ui?.supportedToastIcons;

  return {
    ...(hasToast
      ? {
          async showToast(options: Required<ToastOptions>): Promise<SdkResult> {
            const icon =
              supportedIcons && !supportedIcons.includes(options.icon) ? 'none' : options.icon;
            try {
              (raw.showToast as (opts: Record<string, unknown>) => void)({
                title: options.title,
                icon,
                duration: options.durationMs,
              });
              return { ok: true, provider };
            } catch (err) {
              return {
                ok: false,
                provider,
                code: 'UI_FAILED',
                message: err instanceof Error ? err.message : String(err),
              };
            }
          },
        }
      : {}),
    ...(hasModal
      ? {
          async showModal(options: Required<ModalOptions>): Promise<SdkResult<{ confirmed: boolean }>> {
            return new Promise((resolve) => {
              let settled = false;
              const finish = (res: SdkResult<{ confirmed: boolean }>) => {
                if (!settled) {
                  settled = true;
                  resolve(res);
                }
              };
              try {
                (raw.showModal as (opts: Record<string, unknown>) => void)({
                  title: options.title,
                  content: options.content,
                  confirmText: options.confirmText,
                  cancelText: options.cancelText,
                  showCancel: options.showCancel,
                  success: (res?: { confirm?: boolean }) =>
                    finish({ ok: true, provider, data: { confirmed: res?.confirm === true } }),
                  fail: (err?: { errMsg?: string }) =>
                    finish({
                      ok: false,
                      provider,
                      code: 'UI_FAILED',
                      message: err?.errMsg,
                      data: { confirmed: false },
                    }),
                });
              } catch (err) {
                finish({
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
  };
}

function buildEngagementCapability(
  profile: WxLikeProfile,
  raw: Record<string, unknown>,
): DriverEngagementCapability | undefined {
  if (!profile.engagement?.supportsCloudScore || typeof raw.setUserCloudStorage !== 'function') {
    return undefined;
  }
  const provider = profile.id;
  return {
    async submitScore(score: number): Promise<SdkResult<{ score: number }>> {
      return new Promise((resolve) => {
        let settled = false;
        const finish = (res: SdkResult<{ score: number }>) => {
          if (!settled) {
            settled = true;
            resolve(res);
          }
        };
        try {
          (raw.setUserCloudStorage as (opts: Record<string, unknown>) => void)({
            KVDataList: [{ key: 'score', value: String(score) }],
            success: () => finish({ ok: true, provider, data: { score } }),
            fail: (err?: { errMsg?: string }) =>
              finish({ ok: false, provider, code: 'SCORE_SUBMIT_FAILED', message: err?.errMsg }),
          });
        } catch (err) {
          finish({
            ok: false,
            provider,
            code: 'SCORE_SUBMIT_FAILED',
            message: err instanceof Error ? err.message : String(err),
          });
        }
      });
    },
  };
}

function adaptHostApiForAds(profile: WxLikeProfile, raw: Record<string, unknown>): MiniGameHostApi {
  const rewardedKey = profile.ads.rewardedFactoryKey ?? 'createRewardedVideoAd';
  if (rewardedKey === 'createRewardedVideoAd' && profile.ads.unitParamKey === 'adUnitId') {
    return raw as unknown as MiniGameHostApi;
  }
  return {
    ...(typeof raw[rewardedKey] === 'function'
      ? {
          createRewardedVideoAd: (opts: { adUnitId: string; multiton?: boolean }) =>
            (raw[rewardedKey] as (o: Record<string, unknown>) => ReturnType<NonNullable<MiniGameHostApi['createRewardedVideoAd']>>)({
              [profile.ads.unitParamKey]: opts.adUnitId,
              ...(opts.multiton ? { multiton: true } : {}),
            }),
        }
      : {}),
    ...(typeof raw.createInterstitialAd === 'function'
      ? {
          createInterstitialAd: (opts: { adUnitId: string }) =>
            (raw.createInterstitialAd as (o: Record<string, unknown>) => ReturnType<NonNullable<MiniGameHostApi['createInterstitialAd']>>)({
              [profile.ads.unitParamKey]: opts.adUnitId,
            }),
        }
      : {}),
    ...(typeof raw.createBannerAd === 'function'
      ? {
          createBannerAd: (opts: { adUnitId: string; style?: { left: number; top: number; width: number } }) =>
            (raw.createBannerAd as (o: Record<string, unknown>) => ReturnType<NonNullable<MiniGameHostApi['createBannerAd']>>)({
              [profile.ads.unitParamKey]: opts.adUnitId,
              ...(opts.style ? { style: opts.style } : {}),
            }),
        }
      : {}),
    ...(typeof raw.getSystemInfoSync === 'function'
      ? {
          getSystemInfoSync: () => (raw.getSystemInfoSync as () => { windowWidth?: number; windowHeight?: number })(),
        }
      : {}),
  };
}

function buildAnalyticsCapability(
  profile: WxLikeProfile,
  raw: Record<string, unknown>,
): DriverAnalyticsCapability | undefined {
  const provider = profile.id;
  if (typeof raw.reportAnalytics === 'function') {
    return {
      provider,
      reportEvent(eventName, properties) {
        try {
          (raw.reportAnalytics as (name: string, data?: Record<string, string | number | boolean>) => void)(
            eventName,
            properties ?? {},
          );
        } catch {
          // Never let host analytics errors break game flow.
        }
      },
    };
  }
  if (typeof raw.reportEvent === 'function') {
    return {
      provider,
      reportEvent(eventName, properties) {
        try {
          (raw.reportEvent as (name: string, data?: Record<string, string | number | boolean>) => void)(
            eventName,
            properties ?? {},
          );
        } catch {
          // Never let host analytics errors break game flow.
        }
      },
    };
  }
  return undefined;
}

export function createWxLikeDriver(
  profile: WxLikeProfile,
  rawHost: Record<string, unknown>,
  scope: Record<string, unknown>,
): PlatformDriver {
  return {
    id: profile.id,
    family: 'wx-like',
    rawHost,
    isExternalCallsSupported: false,
    isExternalLinksAllowed: false,
    lifecycle: buildLifecycleCapability(rawHost),
    storage: buildStorageCapability(profile, rawHost),
    device: buildDeviceCapability(profile, rawHost, scope),
    share: buildShareCapability(profile, rawHost),
    ui: buildUiCapability(profile, rawHost),
    engagement: buildEngagementCapability(profile, rawHost),
    analytics: buildAnalyticsCapability(profile, rawHost),
    createAdAdapter(options: DriverAdAdapterOptions = {}) {
      if (profile.id === 'openpaas') {
        return createOpenPaaSAdAdapter({
          hostApi: rawHost as OpenPaaSHostApi,
          globalScope: scope,
          units: options.units,
          defaultRewardedUnitId: options.defaultRewardedUnitId,
          defaultInterstitialUnitId: options.defaultInterstitialUnitId,
          defaultBannerUnitId: options.defaultBannerUnitId,
          errorCooldownMs: options.noFillCooldownMs,
          now: options.now,
        });
      }
      const platform: 'wechat' | 'douyin' | 'auto' =
        profile.id === 'douyin' ? 'douyin' : profile.id === 'wechat' ? 'wechat' : 'auto';
      const baseAdapter = createMiniGameAdAdapter({
        platform,
        hostApi: adaptHostApiForAds(profile, rawHost),
        units: options.units,
        defaultRewardedUnitId: options.defaultRewardedUnitId,
        defaultInterstitialUnitId: options.defaultInterstitialUnitId,
        defaultBannerUnitId: options.defaultBannerUnitId,
        multiton: profile.ads.supportsMultiton,
        noFillCodes: profile.ads.noFillCodes,
        reuseInterstitial: profile.ads.reuseInterstitial,
        noFillCooldownMs: options.noFillCooldownMs,
        now: options.now,
      });
      if (baseAdapter.provider === profile.id) return baseAdapter;
      return {
        ...baseAdapter,
        provider: profile.id,
        async showRewarded(placement, ctx) {
          const res = await baseAdapter.showRewarded(placement, ctx);
          return { ...res, provider: profile.id };
        },
        ...(baseAdapter.showInterstitial
          ? {
              async showInterstitial(placement: string, ctx: Parameters<NonNullable<typeof baseAdapter.showInterstitial>>[1]) {
                const res = await baseAdapter.showInterstitial!(placement, ctx);
                return { ...res, provider: profile.id };
              },
            }
          : {}),
        ...(baseAdapter.showBanner
          ? {
              async showBanner(placement: string, opts?: Parameters<NonNullable<typeof baseAdapter.showBanner>>[1]) {
                const res = await baseAdapter.showBanner!(placement, opts);
                return { ...res, provider: profile.id };
              },
            }
          : {}),
      };
    },
  };
}
