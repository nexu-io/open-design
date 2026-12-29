/**
 * Platform driver abstraction (`PlatformDriver`) for `@opengame/sdk`.
 * Decouples standard SDK modules (`ads`, `storage`, `device`, `share`, `ui`,
 * `engagement`, `lifecycle`) from host-specific globals (`wx`, `tt`, `qq`, `ks`,
 * `bl`, `xhs`, `my`, `swan`, `sud`, `qg`, `hbs`, Web).
 */
import type { AdAdapter } from '../modules/ads/types.ts';
import type { DeviceViewportInfo, HapticStyle } from '../modules/device.ts';
import type { SharePayload } from '../modules/share.ts';
import type { ModalOptions, ToastOptions } from '../modules/ui.ts';
import type { LifecycleEventName, SdkHostPlatform, SdkResult } from './types.ts';

export type PlatformDriverFamily =
  | 'wx-like'
  | 'quickgame'
  | 'web-portal'
  | 'web'
  | 'mock'
  | 'custom';

export interface DriverHostLifecycleHandlers {
  onShow: () => void;
  onHide: () => void;
  onAudioInterruptBegin: () => void;
  onAudioInterruptEnd: () => void;
}

export interface DriverLifecycleCapability {
  onLifecycle?(event: LifecycleEventName): void | Promise<void>;
  bindHostEvents?(handlers: DriverHostLifecycleHandlers): () => void;
}

export interface DriverStorageCapability {
  readonly provider: string;
  get(fullKey: string): string | null | Promise<string | null>;
  set(fullKey: string, value: string): SdkResult | Promise<SdkResult>;
  remove(fullKey: string): SdkResult | Promise<SdkResult>;
  listKeys?(): string[] | Promise<string[]>;
}

export interface DriverDeviceCapability {
  vibrate?(style: HapticStyle): SdkResult;
  getViewport?(): DeviceViewportInfo;
}

export interface DriverShareCapability {
  canShare(): boolean;
  share(payload?: SharePayload): Promise<SdkResult<{ method?: 'native' | 'web_share' | 'clipboard' }>>;
}

export interface DriverUiCapability {
  showToast?(options: Required<ToastOptions>): Promise<SdkResult>;
  showModal?(options: Required<ModalOptions>): Promise<SdkResult<{ confirmed: boolean }>>;
}

export interface DriverEngagementCapability {
  submitScore?(score: number): Promise<SdkResult<{ score: number }>>;
}

export interface DriverAnalyticsCapability {
  readonly provider: string;
  reportEvent(eventName: string, properties?: Record<string, string | number | boolean>): void;
}

export interface DriverAdAdapterOptions {
  units?: Record<string, string>;
  defaultRewardedUnitId?: string;
  defaultInterstitialUnitId?: string;
  defaultBannerUnitId?: string;
  noFillCooldownMs?: number;
  now?: () => number;
}

export interface PlatformDriver {
  readonly id: SdkHostPlatform;
  readonly family: PlatformDriverFamily;
  readonly rawHost?: Record<string, unknown> | null;
  readonly isExternalCallsSupported?: boolean;
  readonly isExternalLinksAllowed?: boolean;
  readonly lifecycle?: DriverLifecycleCapability;
  readonly storage?: DriverStorageCapability;
  readonly device?: DriverDeviceCapability;
  readonly share?: DriverShareCapability;
  readonly ui?: DriverUiCapability;
  readonly engagement?: DriverEngagementCapability;
  readonly analytics?: DriverAnalyticsCapability;
  createAdAdapter?(options?: DriverAdAdapterOptions): AdAdapter;
  dispose?(): void;
}
