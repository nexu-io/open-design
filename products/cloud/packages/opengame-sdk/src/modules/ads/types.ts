/**
 * Standalone Ads module types for `@opengame/sdk` (`OpenDesignGameSDK.ads` / `GameBridge.ads`).
 * Zero cross-package or DOM dependencies.
 */
import type { LifecycleEventName, SdkAbortSignalLike, SdkPauseHandler } from '../../core/types.ts';

export type { LifecycleEventName };
export type AdAbortSignal = SdkAbortSignalLike;

export type AdKind = 'rewarded' | 'interstitial' | 'banner';

export type AdStatus =
  | 'rewarded'
  | 'completed'
  | 'dismissed'
  | 'unavailable'
  | 'cooldown'
  | 'busy'
  | 'error';

export interface AdResult {
  ok: boolean;
  rewarded: boolean;
  status: AdStatus;
  provider: string;
  code?: string;
  message?: string;
}

export type AdHooks = SdkPauseHandler;

export interface BannerOptions {
  position?: 'top' | 'bottom';
  width?: number;
}

export interface GameAdPlacement {
  id: string;
  kind: AdKind;
  label: string;
  minIntervalSec?: number;
}

export interface GameAdsManifest {
  placements: GameAdPlacement[];
}

export type AdEventType =
  | 'button_shown'
  | 'request'
  | 'impression'
  | 'pause'
  | 'resume'
  | 'rewarded'
  | 'completed'
  | 'dismissed'
  | 'unavailable'
  | 'cooldown'
  | 'busy'
  | 'error';

export interface AdEvent {
  type: AdEventType;
  placement: string;
  kind: AdKind;
  provider: string;
  timestamp: number;
  code?: string;
  durationMs?: number;
}

export type AdEventListener = (event: AdEvent) => void;

export interface AdAdapterContext {
  placement: string;
  kind: AdKind;
  notifyStart: () => void;
  signal: SdkAbortSignalLike;
}

export interface AdAdapter {
  readonly provider: string;
  readonly managesInterstitialCooldown?: boolean;
  readonly deferPauseUntilStart?: boolean;
  isAvailable(placement: string, kind: AdKind): boolean;
  showRewarded(placement: string, ctx: AdAdapterContext): Promise<AdResult>;
  showInterstitial?(placement: string, ctx: AdAdapterContext): Promise<AdResult>;
  showBanner?(placement: string, options?: BannerOptions): Promise<AdResult>;
  hideBanner?(placement?: string): void;
  onLifecycle?(event: LifecycleEventName): void | boolean | Promise<void | boolean>;
  dispose?(): void;
}

export type MockAdMode = 'interactive' | 'rewarded' | 'dismissed' | 'unavailable' | 'error';

export interface MockAdsTestRecord {
  placement: string;
  kind: AdKind;
  result: AdResult;
  timestamp: number;
}

export interface MockAdsTestController {
  setMode(mode: MockAdMode): void;
  getMode(): MockAdMode;
  setDelayMs(delayMs: number): void;
  setNextResult(result: Partial<AdResult> & { status: AdStatus }, placement?: string): void;
  clearNextResults(): void;
  getHistory(): MockAdsTestRecord[];
  getLifecycle(): LifecycleEventName[];
  reset(): void;
}

export interface GameBridgeAds {
  readonly provider: string;
  showRewarded(placement: string, hooks?: AdHooks): Promise<AdResult>;
  showInterstitial(placement: string, hooks?: AdHooks): Promise<AdResult>;
  isAvailable(placement: string, kind?: AdKind): boolean;
  showBanner(placement: string, options?: BannerOptions): Promise<AdResult>;
  hideBanner(placement?: string): void;
  setPauseHandler(handler: AdHooks | null): void;
  trackButtonShown(placement: string, kind?: AdKind): void;
  onEvent(listener: AdEventListener): () => void;
}
