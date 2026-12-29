/**
 * Thin `@opengame/sdk` kernel (`SdkKernel`).
 * Owns plugin registration (`use()`), unified lifecycle (including OpenPaaS / MiniGame
 * `onShow` / `onHide` / `onAudioInterruption*` hooks and adapter lifecycle forwarding),
 * ref-counted `AudioGuard` mute locks, and a structured event bus.
 */
import { createSdkAbortController } from './abort.ts';
import { GAME_SDK_ALL_GLOBAL_NAMES, GAME_SDK_CONFIG } from './config.ts';
import { resolvePlatformDriver, type PlatformDetector } from './detector.ts';
import type { PlatformDriver } from './driver.ts';
import { detectSdkEnvironment } from './env.ts';
import { collectGlobalScopes, readGlobalProp, resolvePrimaryScope, writeGlobalPropAll } from './global-scope.ts';
import type {
  GameBridgeCore,
  GameBridgeLifecycle,
  LifecycleEventName,
  SdkAudioService,
  SdkEnvironment,
  SdkEvent,
  SdkHostPlatform,
  SdkModule,
  SdkModuleContext,
  SdkPauseHandler,
  SdkRuntimeMode,
} from './types.ts';

export const OPENGAME_SDK_VERSION = '0.1.0';

export interface CreateGameBridgeOptions {
  mode?: SdkRuntimeMode;
  host?: SdkHostPlatform;
  driver?: PlatformDriver | null;
  detectors?: readonly PlatformDetector[];
  globalScope?: Record<string, unknown>;
  now?: () => number;
}

interface HostAudioCtrl {
  acquireMute?(source?: string): void;
  releaseMute?(source?: string): void;
  isMuted?(): boolean;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object';
}

function createAudioService(explicitScope?: Record<string, unknown>): SdkAudioService & { releaseAll(): void } {
  const localSources = new Map<string, Array<HostAudioCtrl | null>>();

  function hostCtrl(): HostAudioCtrl | null {
    const candidate = readGlobalProp('__OM_AUDIO_GUARD_CTRL__', explicitScope);
    if (!isObject(candidate)) return null;
    if (typeof candidate.acquireMute !== 'function' || typeof candidate.releaseMute !== 'function') {
      return null;
    }
    return candidate as HostAudioCtrl;
  }

  return {
    acquireMute(source: string): boolean {
      const key = source.trim() || 'sdk';
      const ctrl = hostCtrl();
      if (ctrl) {
        try {
          ctrl.acquireMute?.(key);
        } catch {
          return false;
        }
      }
      const stack = localSources.get(key) ?? [];
      stack.push(ctrl);
      localSources.set(key, stack);
      return true;
    },
    releaseMute(source: string): void {
      const key = source.trim() || 'sdk';
      const stack = localSources.get(key);
      if (!stack || stack.length === 0) return;
      const originalCtrl = stack.pop() ?? null;
      if (stack.length === 0) localSources.delete(key);
      const targetCtrl = originalCtrl ?? hostCtrl();
      if (targetCtrl) {
        try {
          targetCtrl.releaseMute?.(key);
        } catch {
          // Ignore host release errors.
        }
      }
    },
    releaseAll(): void {
      for (const [key, stack] of [...localSources.entries()]) {
        localSources.delete(key);
        for (let i = stack.length - 1; i >= 0; i -= 1) {
          const targetCtrl = stack[i] ?? hostCtrl();
          if (targetCtrl) {
            try {
              targetCtrl.releaseMute?.(key);
            } catch {
              // Ignore host release errors on teardown.
            }
          }
        }
      }
    },
    isMuted(): boolean {
      const ctrl = hostCtrl();
      if (ctrl && typeof ctrl.isMuted === 'function') {
        try {
          if (ctrl.isMuted()) return true;
        } catch {
          // Fall through to local count.
        }
      }
      for (const stack of localSources.values()) {
        if (stack.length > 0) return true;
      }
      return false;
    },
  };
}

export function createGameBridge(options: CreateGameBridgeOptions = {}): GameBridgeCore {
  const scope = resolvePrimaryScope(options.globalScope);
  const now = options.now ?? (() => Date.now());
  const env: SdkEnvironment = detectSdkEnvironment({
    mode: options.mode,
    host: options.host ?? options.driver?.id,
    globalScope: options.globalScope,
    detectors: options.detectors,
  });
  const driver: PlatformDriver | null =
    options.driver !== undefined ? options.driver : resolvePlatformDriver(env.host, options.globalScope);
  const audio = createAudioService(options.globalScope);

  type LifecycleListener = (event: LifecycleEventName) => void | boolean | Promise<void | boolean>;
  const eventListeners = new Set<(event: SdkEvent) => void>();
  const lifecycleListeners = new Set<LifecycleListener>();
  const readyRetryListeners = new Set<LifecycleListener>();
  const suspendListeners = new Set<() => void>();
  const resumeListeners = new Set<() => void>();
  const moduleNames: string[] = [];
  const moduleDisposers: Array<{ name: string; dispose: () => void }> = [];
  const hostCleanups: Array<() => void> = [];

  let firstFrameSent = false;
  let readySent = false;
  let gameplayActive = false;
  let disposed = false;
  let pauseHandler: SdkPauseHandler | null = null;

  function emit(module: string, type: string, payload: Record<string, unknown> = {}): void {
    if (disposed) return;
    const event: SdkEvent = { module, type, timestamp: now(), payload };
    for (const listener of [...eventListeners]) {
      try {
        listener(event);
      } catch {
        // Never let telemetry listeners break SDK execution.
      }
    }
  }

  function invokeLifecycleListener(listener: LifecycleListener, event: LifecycleEventName): void {
    try {
      const outcome = listener(event);
      if (event === 'ready') {
        if (outcome === false) {
          if (!disposed && lifecycleListeners.has(listener)) readyRetryListeners.add(listener);
        } else if (outcome && typeof (outcome as Promise<unknown>).then === 'function') {
          void (outcome as Promise<unknown>).then(
            (val) => {
              if (val === false && !disposed && lifecycleListeners.has(listener)) {
                readyRetryListeners.add(listener);
              }
            },
            () => {
              if (!disposed && lifecycleListeners.has(listener)) {
                readyRetryListeners.add(listener);
              }
            },
          );
        }
      }
    } catch {
      if (event === 'ready' && !disposed && lifecycleListeners.has(listener)) {
        readyRetryListeners.add(listener);
      }
    }
  }

  function dispatchLifecycle(event: LifecycleEventName): void {
    emit('core', event, {});
    for (const listener of [...lifecycleListeners]) {
      invokeLifecycleListener(listener, event);
    }
  }

  function triggerSuspend(reason: LifecycleEventName): void {
    if (disposed) return;
    dispatchLifecycle(reason);
    for (const fn of [...suspendListeners]) {
      try { fn(); } catch { /* ignore */ }
    }
    try { pauseHandler?.onPause?.(); } catch { /* ignore */ }
  }

  function triggerResume(reason: LifecycleEventName): void {
    if (disposed) return;
    dispatchLifecycle(reason);
    for (const fn of [...resumeListeners]) {
      try { fn(); } catch { /* ignore */ }
    }
    try { pauseHandler?.onResume?.(); } catch { /* ignore */ }
  }

  // Bind host-native suspend/resume & audio interruption hooks via active PlatformDriver.
  function bindHostLifecycle(): void {
    if (!driver?.lifecycle?.bindHostEvents) return;
    const cleanup = driver.lifecycle.bindHostEvents({
      onHide: () => triggerSuspend('hostHide'),
      onShow: () => triggerResume('hostShow'),
      onAudioInterruptBegin: () => {
        audio.acquireMute('host_interrupt');
        triggerSuspend('audioInterruptBegin');
      },
      onAudioInterruptEnd: () => {
        audio.releaseMute('host_interrupt');
        triggerResume('audioInterruptEnd');
      },
    });
    if (typeof cleanup === 'function') hostCleanups.push(cleanup);
  }
  bindHostLifecycle();

  const lifecycle: GameBridgeLifecycle = {
    firstFrameReady() {
      if (disposed || firstFrameSent) return;
      firstFrameSent = true;
      dispatchLifecycle('firstFrameReady');
    },
    ready() {
      if (disposed) return;
      if (readySent) {
        if (readyRetryListeners.size > 0) {
          const pending = [...readyRetryListeners];
          readyRetryListeners.clear();
          for (const listener of pending) {
            invokeLifecycleListener(listener, 'ready');
          }
        }
        return;
      }
      if (!firstFrameSent) {
        firstFrameSent = true;
        dispatchLifecycle('firstFrameReady');
      }
      readySent = true;
      dispatchLifecycle('ready');
    },
    gameplayStart() {
      if (disposed || gameplayActive) return;
      gameplayActive = true;
      dispatchLifecycle('gameplayStart');
    },
    gameplayStop() {
      if (disposed || !gameplayActive) return;
      gameplayActive = false;
      dispatchLifecycle('gameplayStop');
    },
    levelStart(options?: { level?: number | string }) {
      if (disposed) return;
      emit('core', 'levelStart', options?.level !== undefined ? { level: options.level } : {});
      for (const listener of [...lifecycleListeners]) {
        invokeLifecycleListener(listener, 'levelStart');
      }
    },
    levelComplete(options?: { level?: number | string }) {
      if (disposed) return;
      emit('core', 'levelComplete', options?.level !== undefined ? { level: options.level } : {});
      for (const listener of [...lifecycleListeners]) {
        invokeLifecycleListener(listener, 'levelComplete');
      }
    },
    levelFail(options?: { level?: number | string }) {
      if (disposed) return;
      emit('core', 'levelFail', options?.level !== undefined ? { level: options.level } : {});
      for (const listener of [...lifecycleListeners]) {
        invokeLifecycleListener(listener, 'levelFail');
      }
    },
    levelPause(options?: { level?: number | string }) {
      if (disposed) return;
      emit('core', 'levelPause', options?.level !== undefined ? { level: options.level } : {});
      for (const listener of [...lifecycleListeners]) {
        invokeLifecycleListener(listener, 'levelPause');
      }
    },
    levelResume(options?: { level?: number | string }) {
      if (disposed) return;
      emit('core', 'levelResume', options?.level !== undefined ? { level: options.level } : {});
      for (const listener of [...lifecycleListeners]) {
        invokeLifecycleListener(listener, 'levelResume');
      }
    },
    onSuspend(listener: () => void) {
      suspendListeners.add(listener);
      return () => { suspendListeners.delete(listener); };
    },
    onResume(listener: () => void) {
      resumeListeners.add(listener);
      return () => { resumeListeners.delete(listener); };
    },
  };

  const ctx: SdkModuleContext = {
    sdkVersion: OPENGAME_SDK_VERSION,
    env,
    host: scope,
    driver,
    now,
    audio,
    createAbortController: createSdkAbortController,
    emit,
    onEvent(listener) {
      eventListeners.add(listener);
      return () => { eventListeners.delete(listener); };
    },
    onLifecycle(listener) {
      lifecycleListeners.add(listener);
      return () => {
        lifecycleListeners.delete(listener);
        readyRetryListeners.delete(listener);
      };
    },
    getPauseHandler: () => pauseHandler,
  };

  const bridge: GameBridgeCore & Record<string, unknown> = {
    sdkVersion: OPENGAME_SDK_VERSION,
    env,
    lifecycle,
    get capabilities() {
      return [...moduleNames];
    },
    has(moduleName: string) {
      return moduleNames.includes(moduleName);
    },
    setPauseHandler(handler: SdkPauseHandler | null) {
      pauseHandler = handler
        ? {
            onPause: typeof handler.onPause === 'function' ? handler.onPause : undefined,
            onResume: typeof handler.onResume === 'function' ? handler.onResume : undefined,
          }
        : null;
    },
    onEvent(listener: (event: SdkEvent) => void) {
      eventListeners.add(listener);
      return () => { eventListeners.delete(listener); };
    },
    use<TName extends string, TApi>(module: SdkModule<TName, TApi>) {
      if (disposed) {
        throw new Error(`Cannot register module "${module.name}" after GameBridge has been disposed`);
      }
      if (!module.name || typeof module.name !== 'string') {
        throw new Error('SDK module name must be a non-empty string');
      }
      if (moduleNames.includes(module.name)) {
        throw new Error(`SDK module "${module.name}" is already registered`);
      }
      const { api, dispose } = module.setup(ctx);
      moduleNames.push(module.name);
      if (dispose) moduleDisposers.push({ name: module.name, dispose });
      bridge[module.name] = api;
      emit('core', 'module_registered', { name: module.name, version: module.version });
      return bridge as unknown as typeof bridge & Record<TName, TApi>;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const entry of [...moduleDisposers].reverse()) {
        try { entry.dispose(); } catch { /* ignore */ }
      }
      moduleDisposers.length = 0;
      for (const cleanup of [...hostCleanups]) {
        try { cleanup(); } catch { /* ignore */ }
      }
      hostCleanups.length = 0;
      try { driver?.dispose?.(); } catch { /* ignore */ }
      audio.releaseAll();
      eventListeners.clear();
      lifecycleListeners.clear();
      readyRetryListeners.clear();
      suspendListeners.clear();
      resumeListeners.clear();
      pauseHandler = null;
    },
  };

  return bridge;
}

/**
 * Installs the bridge onto `globalScope[GAME_SDK_CONFIG.globalName]` (default `OpenDesignGameSDK`)
 * and mirrors every backwards-compatible alias (`OpenGameSDK`, `GameBridge`, `OpenGamePlaygama`)
 * to the same instance while preserving unrelated existing properties and live getters.
 */
export function installGameBridge<T extends GameBridgeCore>(
  bridge: T,
  globalScope?: Record<string, unknown>,
  globalName: string = GAME_SDK_CONFIG.globalName,
): T {
  const names = [globalName, ...GAME_SDK_ALL_GLOBAL_NAMES].filter(
    (name, idx, arr) => Boolean(name) && arr.indexOf(name) === idx,
  );
  const scopes = collectGlobalScopes(globalScope);
  for (const name of names) {
    for (const scope of scopes) {
      const existing = isObject(scope[name]) ? scope[name] : null;
      if (existing && existing !== (bridge as unknown)) {
        for (const key of Object.keys(existing)) {
          if (!(key in bridge)) {
            (bridge as Record<string, unknown>)[key] = existing[key];
          }
        }
      }
    }
  }
  for (const name of names) {
    writeGlobalPropAll(name, bridge, globalScope);
  }
  return bridge;
}
