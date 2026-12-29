/**
 * Zero-runtime types-only subpath (`@opengame/sdk/types`).
 * Import for full TypeScript autocomplete on `window.OpenDesignGameSDK` with zero bundle cost.
 */
export type * from './core/types.ts';
export type * from './core/driver.ts';
export type { PlatformDetector } from './core/detector.ts';
export type { StandardGameBridge, GameBridgePlatformHooks, GetOrCreateGameBridgeOptions } from './facade.ts';
export type {
  AdAdapter,
  AdAdapterContext,
  AdEvent,
  AdEventListener,
  AdEventType,
  AdHooks,
  AdKind,
  AdResult,
  AdStatus,
  BannerOptions,
  GameAdPlacement,
  GameAdsManifest,
  GameBridgeAds,
  MockAdMode,
  MockAdsTestController,
  MockAdsTestRecord,
} from './modules/ads/types.ts';
export type { GameBridgeStorage, StorageModuleOptions } from './modules/storage.ts';
export type {
  CapsuleMenuRect,
  DeviceViewportInfo,
  GameBridgeDevice,
  HapticStyle,
  SafeAreaInsets,
} from './modules/device.ts';
export type { GameBridgeShare, SharePayload } from './modules/share.ts';
export type { GameBridgeUi, ModalOptions, ToastOptions } from './modules/ui.ts';
export type { GameBridgeEngagement } from './modules/engagement.ts';
export type {
  AnalyticsBatchMeta,
  AnalyticsEnvironment,
  AnalyticsEventRecord,
  AnalyticsEventSource,
  AnalyticsMockTestHandle,
  AnalyticsModuleOptions,
  AnalyticsProperties,
  AnalyticsPropertyValue,
  AnalyticsRecordUsageDetails,
  AnalyticsSendResult,
  AnalyticsTransport,
  GameBridgeAnalytics,
  SdkApiOutcome,
  SdkUsageBucket,
  SdkUsageSnapshot,
  TracertCollectorBatchPayload,
  TracertCollectorEnvelope,
} from './modules/analytics/types.ts';
export type { WxLikeProfile } from './drivers/wx-like/profiles.ts';
export type { QuickGameVendor, QuickGameVendorProfile } from './drivers/quickgame/driver.ts';
export type { BindCocosEngineOptions, CocosDirectorLike, CocosGameLike } from './engines/cocos.ts';
export type { BindLayaEngineOptions, LayaGlobalLike, LayaSoundManagerLike, LayaTimerLike } from './engines/laya.ts';
