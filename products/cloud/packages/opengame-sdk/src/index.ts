/**
 * `@opengame/sdk` — Unified cross-channel runtime SDK for OpenGame
 * (primary global `window.OpenDesignGameSDK`, backwards-compatible `GameBridge` aliases).
 * Zero Node or DOM build dependencies.
 */
export * from './core/index.ts';
export * from './modules/ads/index.ts';
export * from './modules/analytics/index.ts';
export * from './bridges/index.ts';
export {
  findInstalledGameBridge,
  getOrCreateGameBridge,
  sdk,
  type GameBridgePlatformHooks,
  type GetOrCreateGameBridgeOptions,
  type StandardGameBridge,
} from './facade.ts';
export {
  createStorageModule,
  type GameBridgeStorage,
  type StorageModuleOptions,
} from './modules/storage.ts';
export {
  createDeviceModule,
  type CapsuleMenuRect,
  type DeviceViewportInfo,
  type GameBridgeDevice,
  type HapticStyle,
  type SafeAreaInsets,
} from './modules/device.ts';
export {
  createShareModule,
  type GameBridgeShare,
  type SharePayload,
} from './modules/share.ts';
export {
  createUiModule,
  type GameBridgeUi,
  type ModalOptions,
  type ToastOptions,
} from './modules/ui.ts';
export {
  createEngagementModule,
  type GameBridgeEngagement,
} from './modules/engagement.ts';
export {
  ALIPAY_PROFILE,
  BAIDU_PROFILE,
  BILIBILI_PROFILE,
  BUILTIN_WX_LIKE_PROFILES,
  DOUYIN_PROFILE,
  KUAISHOU_PROFILE,
  OPENPAAS_PROFILE,
  QQ_PROFILE,
  WECHAT_PROFILE,
  XIAOHONGSHU_PROFILE,
  findWxLikeProfile,
  type WxLikeProfile,
} from './drivers/wx-like/profiles.ts';
export { createWxLikeDriver } from './drivers/wx-like/driver.ts';
export {
  QUICKGAME_VENDOR_PROFILES,
  createQuickGameDriver,
  detectQuickGameHost,
  type QuickGameVendor,
  type QuickGameVendorProfile,
} from './drivers/quickgame/driver.ts';

import { createGameBridge, installGameBridge, type CreateGameBridgeOptions } from './core/bridge.ts';
import { createAdsModule, type AdsModuleOptions } from './modules/ads/module.ts';
import { createAnalyticsModule } from './modules/analytics/module.ts';
import type { AnalyticsModuleOptions } from './modules/analytics/types.ts';
import { createStorageModule, type StorageModuleOptions } from './modules/storage.ts';
import { createDeviceModule } from './modules/device.ts';
import { createShareModule } from './modules/share.ts';
import { createUiModule } from './modules/ui.ts';
import { createEngagementModule } from './modules/engagement.ts';

export interface CreateFullGameBridgeOptions extends CreateGameBridgeOptions {
  ads?: AdsModuleOptions;
  storage?: StorageModuleOptions;
  analytics?: AnalyticsModuleOptions;
}

/** Convenience factory registering all 7 standard modules (`ads`, `storage`, `device`, `share`, `ui`, `engagement`, `analytics`). */
export function createStandardGameBridge(options: CreateFullGameBridgeOptions = {}) {
  return createGameBridge(options)
    .use(createAdsModule(options.ads))
    .use(createStorageModule(options.storage))
    .use(createDeviceModule())
    .use(createShareModule())
    .use(createUiModule())
    .use(createEngagementModule())
    .use(createAnalyticsModule(options.analytics));
}

/**
 * Creates and installs the standard 6-module SDK onto `globalScope[GAME_SDK_CONFIG.globalName]`
 * (default `OpenDesignGameSDK`) and mirrors compatibility aliases across `globalThis`, `GameGlobal`, and `window`.
 */
export function installStandardGameBridge(options: CreateFullGameBridgeOptions = {}) {
  const bridge = createStandardGameBridge(options);
  return installGameBridge(bridge, options.globalScope);
}
