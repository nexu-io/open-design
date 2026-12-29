/**
 * Core protocol types for `@opengame/sdk` (`GameBridge`).
 * Zero Node or DOM dependencies; safe in pure-JS MiniGame / Runtime 3 hosts and browsers.
 */

import type { PlatformDriver } from './driver.ts';

export type KnownHostPlatform =
  | 'web'
  | 'openpaas'
  | 'playgama'
  | 'wechat'
  | 'douyin'
  | 'qq'
  | 'kuaishou'
  | 'bilibili'
  | 'xiaohongshu'
  | 'alipay'
  | 'baidu'
  | 'oppo'
  | 'vivo'
  | 'xiaomi'
  | 'huawei'
  | 'unknown';

export type SdkHostPlatform = KnownHostPlatform | (string & {});

export type SdkRuntimeMode = 'preview' | 'production';

export interface SdkEnvironment {
  readonly mode: SdkRuntimeMode;
  readonly host: SdkHostPlatform;
  readonly hasDom: boolean;
}

export type LifecycleEventName =
  | 'firstFrameReady'
  | 'ready'
  | 'gameplayStart'
  | 'gameplayStop'
  | 'levelStart'
  | 'levelComplete'
  | 'levelFail'
  | 'levelPause'
  | 'levelResume'
  | 'hostShow'
  | 'hostHide'
  | 'audioInterruptBegin'
  | 'audioInterruptEnd';

export interface LevelLifecycleOptions {
  level?: number | string;
}

export interface GameBridgeLifecycle {
  firstFrameReady(): void;
  ready(): void;
  gameplayStart(): void;
  gameplayStop(): void;
  levelStart?(options?: LevelLifecycleOptions): void;
  levelComplete?(options?: LevelLifecycleOptions): void;
  levelFail?(options?: LevelLifecycleOptions): void;
  levelPause?(options?: LevelLifecycleOptions): void;
  levelResume?(options?: LevelLifecycleOptions): void;
  onSuspend(listener: () => void): () => void;
  onResume(listener: () => void): () => void;
}

export interface SdkEvent<TPayload = Record<string, unknown>> {
  readonly module: string;
  readonly type: string;
  readonly timestamp: number;
  readonly payload: TPayload;
}

export interface SdkPauseHandler {
  onPause?: () => void;
  onResume?: () => void;
}

export interface SdkAudioService {
  acquireMute(source: string): boolean;
  releaseMute(source: string): void;
  isMuted(): boolean;
}

export interface SdkAbortSignalLike {
  readonly aborted: boolean;
  addEventListener(type: 'abort', listener: () => void, options?: { once?: boolean }): void;
  removeEventListener(type: 'abort', listener: () => void): void;
}

export interface SdkAbortControllerLike {
  readonly signal: SdkAbortSignalLike;
  abort(): void;
}

export interface SdkModuleContext {
  readonly sdkVersion: string;
  readonly env: SdkEnvironment;
  readonly host: Record<string, unknown>;
  readonly driver: PlatformDriver | null;
  readonly now: () => number;
  readonly audio: SdkAudioService;
  createAbortController(): SdkAbortControllerLike;
  emit(module: string, type: string, payload?: Record<string, unknown>): void;
  onEvent(listener: (event: SdkEvent) => void): () => void;
  onLifecycle(listener: (event: LifecycleEventName) => void | boolean | Promise<void | boolean>): () => void;
  getPauseHandler(): SdkPauseHandler | null;
}

export interface SdkModule<TName extends string = string, TApi = unknown> {
  readonly name: TName;
  readonly version: string;
  setup(ctx: SdkModuleContext): {
    api: TApi;
    dispose?: () => void;
  };
}

export interface SdkResult<TData = undefined> {
  readonly ok: boolean;
  readonly provider: string;
  readonly data?: TData;
  readonly code?: string;
  readonly message?: string;
}

export interface GameBridgeCore {
  readonly sdkVersion: string;
  readonly env: SdkEnvironment;
  readonly lifecycle: GameBridgeLifecycle;
  readonly capabilities: readonly string[];
  has(moduleName: string): boolean;
  setPauseHandler(handler: SdkPauseHandler | null): void;
  onEvent(listener: (event: SdkEvent) => void): () => void;
  use<TName extends string, TApi>(module: SdkModule<TName, TApi>): this & Record<TName, TApi>;
  dispose(): void;
}
