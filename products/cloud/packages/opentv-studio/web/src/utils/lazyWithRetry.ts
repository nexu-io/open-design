import {
  createContext,
  createElement,
  lazy,
  useContext,
  type ComponentProps,
  type ComponentType,
  type LazyExoticComponent,
  type ReactElement,
} from 'react';

declare const __OPENTV_MOUNTED__: boolean;

export const CHUNK_RELOAD_STORAGE_KEY = 'opentv:chunk-reload-guard';
export const DEFAULT_RETRY_DELAYS_MS: readonly number[] = [200, 500];
export const DEFAULT_RELOAD_COOLDOWN_MS = 30_000;
export const DEFAULT_RELOAD_FALLBACK_MS = 4_000;

export const LazyBoundaryEpochContext = createContext<number>(0);

let nextBoundaryEpoch = 1;

export function allocateLazyBoundaryEpoch(): number {
  const epoch = nextBoundaryEpoch;
  nextBoundaryEpoch += 1;
  return epoch;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export interface PreloadErrorEventLike {
  payload?: unknown;
  preventDefault?: () => void;
}

export interface EventTargetLike {
  addEventListener(type: string, listener: (event: PreloadErrorEventLike) => void): void;
  removeEventListener(type: string, listener: (event: PreloadErrorEventLike) => void): void;
}

export interface ChunkReloadGuardRecord {
  path: string;
  timestamp: number;
}

export interface ChunkRecoveryOptions {
  storage?: StorageLike | null;
  storageKey?: string;
  cooldownMs?: number;
  now?: () => number;
  getPath?: () => string;
  reload?: () => void;
}

export interface LoadModuleWithRetryOptions extends ChunkRecoveryOptions {
  retryDelaysMs?: readonly number[];
  delay?: (ms: number) => Promise<void>;
  allowReload?: boolean;
  reloadFallbackMs?: number;
}

export interface LazyWithRetryOptions extends LoadModuleWithRetryOptions {
  name?: string;
}

export type ResilientLazyComponent<T extends ComponentType<any>> = ((
  props: ComponentProps<T>,
) => ReactElement | null) & {
  preload: () => Promise<void>;
  reset: () => void;
  displayName?: string;
};

interface BrowserGlobalLike {
  sessionStorage?: StorageLike;
  location?: {
    pathname?: string;
    reload?: () => void;
  };
  addEventListener?: (type: string, listener: (event: PreloadErrorEventLike) => void) => void;
  removeEventListener?: (type: string, listener: (event: PreloadErrorEventLike) => void) => void;
}

interface FailedLoaderEntry {
  error: unknown;
  reset: () => void;
}

const CSS_PRELOAD_ERROR_PATTERNS = [
  'unable to preload css',
  'loading css chunk',
] as const;

const CHUNK_ERROR_PATTERNS = [
  'failed to fetch dynamically imported module',
  'importing a module script failed',
  'error loading dynamically imported module',
  ...CSS_PRELOAD_ERROR_PATTERNS,
  'loading chunk',
  'failed to load module script',
] as const;

let activeManagedImports = 0;
let reloadTriggeredAt: number | null = null;
const failedLoaders = new Set<FailedLoaderEntry>();

function getBrowserGlobal(): BrowserGlobalLike {
  return globalThis as unknown as BrowserGlobalLike;
}

function getSafeSessionStorage(): StorageLike | null {
  try {
    const storage = getBrowserGlobal().sessionStorage;
    if (
      storage &&
      typeof storage.getItem === 'function' &&
      typeof storage.setItem === 'function'
    ) {
      return storage;
    }
    return null;
  } catch {
    return null;
  }
}

function getDefaultPath(): string {
  try {
    const loc = getBrowserGlobal().location;
    return loc?.pathname || '/';
  } catch {
    return '/';
  }
}

function resolveReloadFn(options?: ChunkRecoveryOptions): (() => void) | null {
  if (typeof options?.reload === 'function') {
    return options.reload;
  }
  try {
    const loc = getBrowserGlobal().location;
    if (loc && typeof loc.reload === 'function') {
      return () => loc.reload?.();
    }
  } catch {
    return null;
  }
  return null;
}

function defaultDelay(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function extractErrorDetails(error: unknown): { name: string; message: string } {
  if (error instanceof Error) {
    return { name: error.name || '', message: error.message || '' };
  }
  if (typeof error === 'string') {
    return { name: '', message: error };
  }
  if (error && typeof error === 'object') {
    const maybe = error as { name?: unknown; message?: unknown };
    return {
      name: typeof maybe.name === 'string' ? maybe.name : '',
      message: typeof maybe.message === 'string' ? maybe.message : '',
    };
  }
  return { name: '', message: '' };
}

export function isCssPreloadError(error: unknown): boolean {
  const { message } = extractErrorDetails(error);
  const lower = message.toLowerCase();
  if (!lower) return false;
  return CSS_PRELOAD_ERROR_PATTERNS.some((pattern) => lower.includes(pattern));
}

export function isOptionalTrackingChunkError(error: unknown): boolean {
  const { message } = extractErrorDetails(error);
  return message.toLowerCase().includes('vendor-tracking');
}

export function isChunkLoadError(error: unknown): boolean {
  const { name, message } = extractErrorDetails(error);
  if (name === 'ChunkLoadError') {
    return true;
  }
  const lower = message.toLowerCase();
  if (!lower) {
    return false;
  }
  if (CHUNK_ERROR_PATTERNS.some((pattern) => lower.includes(pattern))) {
    return true;
  }
  return lower.includes('expected a javascript') && lower.includes('module script');
}

function parseGuardRecord(raw: string | null): ChunkReloadGuardRecord | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ChunkReloadGuardRecord> | null;
    if (
      parsed &&
      typeof parsed === 'object' &&
      typeof parsed.timestamp === 'number' &&
      Number.isFinite(parsed.timestamp)
    ) {
      return {
        path: typeof parsed.path === 'string' ? parsed.path : '/',
        timestamp: parsed.timestamp,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function isChunkReloadPending(
  now: () => number = Date.now,
  pendingWindowMs: number = DEFAULT_RELOAD_FALLBACK_MS,
): boolean {
  if (reloadTriggeredAt === null) return false;
  const elapsed = now() - reloadTriggeredAt;
  return elapsed >= 0 && elapsed < pendingWindowMs;
}

/**
 * Attempts a single loop-guarded page reload when a stale chunk / preload error occurs.
 * Returns true if a reload was initiated, or false if the error is not a chunk error,
 * sessionStorage or location.reload is unavailable (fail-safe against infinite loops),
 * or a reload already occurred within the cooldown window.
 */
export function tryRecoverFromChunkError(
  error: unknown,
  options: ChunkRecoveryOptions = {},
): boolean {
  // The shell owns navigation. Mounted imports can retry but must never
  // read the standalone reload guard or reload the host document.
  if (typeof __OPENTV_MOUNTED__ !== 'undefined' && __OPENTV_MOUNTED__) return false;
  if (!isChunkLoadError(error)) {
    return false;
  }

  const triggerReload = resolveReloadFn(options);
  if (!triggerReload) {
    return false;
  }

  const storage = options.storage !== undefined ? options.storage : getSafeSessionStorage();
  if (!storage) {
    return false;
  }

  const storageKey = options.storageKey ?? CHUNK_RELOAD_STORAGE_KEY;
  const cooldownMs = options.cooldownMs ?? DEFAULT_RELOAD_COOLDOWN_MS;
  const now = options.now ?? Date.now;
  const currentTime = now();

  let existing: ChunkReloadGuardRecord | null = null;
  try {
    existing = parseGuardRecord(storage.getItem(storageKey));
  } catch {
    return false;
  }

  if (existing && Math.abs(currentTime - existing.timestamp) < cooldownMs) {
    return false;
  }

  const nextRecord: ChunkReloadGuardRecord = {
    path: options.getPath ? options.getPath() : getDefaultPath(),
    timestamp: currentTime,
  };

  try {
    storage.setItem(storageKey, JSON.stringify(nextRecord));
  } catch {
    return false;
  }

  reloadTriggeredAt = currentTime;
  triggerReload();
  return true;
}

async function runManagedImport<M>(importer: () => Promise<M>): Promise<M> {
  activeManagedImports += 1;
  try {
    return await importer();
  } finally {
    activeManagedImports = Math.max(0, activeManagedImports - 1);
  }
}

/**
 * Runs an optional, non-critical dynamic import (such as analytics) without letting
 * Vite's global `vite:preloadError` listener escalate a blocked chunk into a page reload.
 */
export function runOptionalImport<M>(importer: () => Promise<M>): Promise<M> {
  return runManagedImport(importer);
}

/**
 * Loads a dynamic module with short backoff retries for transient JS chunk fetch failures
 * and loop-guarded reload recovery for stale chunks after rebuilds/deploys.
 * CSS preload errors skip in-place retries because Vite's preload helper memoizes failed
 * CSS deps in `seen[dep]` and would otherwise resolve without applying styles.
 */
export async function loadModuleWithRetry<M>(
  importer: () => Promise<M>,
  options: LoadModuleWithRetryOptions = {},
): Promise<M> {
  const retryDelaysMs = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  const wait = options.delay ?? defaultDelay;
  const allowReload = options.allowReload ?? true;
  const reloadFallbackMs = options.reloadFallbackMs ?? DEFAULT_RELOAD_FALLBACK_MS;
  const now = options.now ?? Date.now;

  let attempt = 0;
  while (true) {
    try {
      const mod = await runManagedImport(importer);
      if (mod === undefined || mod === null) {
        throw new Error('Failed to fetch dynamically imported module: empty module export');
      }
      return mod;
    } catch (error) {
      if (isChunkLoadError(error) && !isCssPreloadError(error) && attempt < retryDelaysMs.length) {
        const waitMs = retryDelaysMs[attempt] ?? 0;
        attempt += 1;
        await wait(waitMs);
        continue;
      }

      if (allowReload && isChunkLoadError(error)) {
        const reloadStarted =
          isChunkReloadPending(now, reloadFallbackMs) ||
          tryRecoverFromChunkError(error, options);
        if (reloadStarted) {
          await wait(reloadFallbackMs);
        }
      }

      throw error;
    }
  }
}

export interface VitePreloadErrorHandlerOptions extends ChunkRecoveryOptions {
  target?: EventTargetLike | null;
}

/**
 * Installs a window listener for Vite's `vite:preloadError` event.
 * Preload errors raised inside `lazyWithRetry`, `loadModuleWithRetry`, or `runOptionalImport`
 * are deferred to their caller so transient blips retry silently and optional analytics
 * chunks never trigger page reloads. Unmanaged chunk preload errors trigger the loop-guarded
 * reload and only call `event.preventDefault()` when a reload is actually initiated.
 */
export function installVitePreloadErrorHandler(
  options: VitePreloadErrorHandlerOptions = {},
): () => void {
  const browserGlobal = getBrowserGlobal();
  const target: EventTargetLike | null =
    options.target !== undefined
      ? options.target
      : typeof browserGlobal.addEventListener === 'function' &&
          typeof browserGlobal.removeEventListener === 'function'
        ? {
            addEventListener: browserGlobal.addEventListener.bind(browserGlobal),
            removeEventListener: browserGlobal.removeEventListener.bind(browserGlobal),
          }
        : null;

  if (!target) {
    return () => undefined;
  }

  const listener = (event: PreloadErrorEventLike) => {
    if (activeManagedImports > 0) {
      return;
    }
    const payload = event.payload;
    if (payload !== undefined) {
      if (isOptionalTrackingChunkError(payload) || !isChunkLoadError(payload)) {
        return;
      }
    }
    const recoveryError =
      payload !== undefined
        ? payload
        : new Error('Loading chunk failed (vite:preloadError)');
    const reloaded = tryRecoverFromChunkError(recoveryError, options);
    if (reloaded) {
      event.preventDefault?.();
    }
  };

  target.addEventListener('vite:preloadError', listener);
  return () => {
    target.removeEventListener('vite:preloadError', listener);
  };
}

export function resetFailedLazyModuleForError(error: unknown): void {
  let matched = false;
  for (const entry of [...failedLoaders]) {
    if (entry.error === error) {
      matched = true;
      entry.reset();
    }
  }
  if (!matched && error !== null && error !== undefined && isChunkLoadError(error)) {
    resetFailedLazyModules();
  }
}

export function resetFailedLazyModules(): void {
  for (const entry of [...failedLoaders]) {
    entry.reset();
  }
}

export function resetChunkRecoveryRuntime(): void {
  activeManagedImports = 0;
  reloadTriggeredAt = null;
  resetFailedLazyModules();
}

/**
 * Drop-in resilient replacement for `React.lazy`.
 * - Preserves React 19 fiber `elementType` identity after cold loads so subsequent parent
 *   re-renders never unmount/remount loaded subtrees.
 * - Retries transient JS chunk failures with short backoff before failing, while escalating
 *   CSS preload errors directly to loop-guarded reload (avoiding Vite's `seen[dep]` trap).
 * - Never permanently poisons the lazy cache for transient JS chunk failures: failed loaders
 *   reset on boundary epoch change (route switch / Retry click),
 *   `RouteErrorBoundary.componentDidCatch`, or `.reset()`. CSS preload failures (both silent
 *   preload and interactive/promoted loads) stay sticky because Vite's preload helper
 *   permanently marks the failed CSS dep in `seen[dep]` until a full page reload.
 * - Supports silent best-effort `.preload()` (never triggers reload or caches rejections).
 */
export function lazyWithRetry<T extends ComponentType<any>>(
  importer: () => Promise<{ default: T }>,
  options: LazyWithRetryOptions = {},
): ResilientLazyComponent<T> {
  const retryDelaysMs = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  const wait = options.delay ?? defaultDelay;
  const allowReload = options.allowReload ?? true;
  const reloadFallbackMs = options.reloadFallbackMs ?? DEFAULT_RELOAD_FALLBACK_MS;
  const now = options.now ?? Date.now;
  const readPath = options.getPath ?? getDefaultPath;

  let status: 'idle' | 'pending' | 'resolved' | 'rejected' = 'idle';
  let interactive = false;
  let loadGeneration = 0;
  let lazyGeneration = 0;
  let activeBoundaryEpoch = 0;
  let failedBoundaryEpoch: number | null = null;
  let activeStartPath: string | null = null;
  let poisonedCssError: unknown = null;
  let inFlightPromise: Promise<{ default: T }> | null = null;
  let lazyComponent: LazyExoticComponent<T> | null = null;
  let resolvedModule: { default: T } | null = null;

  const failedEntry: FailedLoaderEntry = {
    error: null,
    reset: () => {
      if (status === 'resolved') return;
      loadGeneration += 1;
      lazyGeneration = 0;
      status = 'idle';
      interactive = false;
      failedBoundaryEpoch = null;
      activeStartPath = null;
      inFlightPromise = null;
      lazyComponent = null;
      failedEntry.error = null;
      failedLoaders.delete(failedEntry);
      // Intentionally keep `poisonedCssError` across automatic resets: Vite's `seen[dep]`
      // marks the failed CSS dep permanently until a full page reload, so Retry after
      // cooldown must still escalate through the CSS-preload recovery path.
    },
  };

  const startLoad = (asInteractive: boolean, boundaryEpoch: number): Promise<{ default: T }> => {
    if (status === 'resolved' && resolvedModule) {
      return Promise.resolve(resolvedModule);
    }
    if (status === 'pending' && inFlightPromise) {
      if (asInteractive) {
        interactive = true;
        activeBoundaryEpoch = boundaryEpoch;
        activeStartPath = readPath();
      }
      return inFlightPromise;
    }

    const myGeneration = ++loadGeneration;
    status = 'pending';
    interactive = asInteractive;
    activeStartPath = asInteractive ? readPath() : null;
    activeBoundaryEpoch = boundaryEpoch;
    failedBoundaryEpoch = null;
    lazyComponent = null;
    lazyGeneration = 0;
    failedEntry.error = null;
    failedLoaders.delete(failedEntry);

    const runPromise = (async (): Promise<{ default: T }> => {
      let attempt = 0;
      while (true) {
        try {
          if (poisonedCssError !== null) {
            throw poisonedCssError;
          }
          const mod = await runManagedImport(importer);
          if (!mod || !('default' in mod) || !mod.default) {
            throw new Error('Failed to fetch dynamically imported module: empty module export');
          }
          if (myGeneration === loadGeneration) {
            status = 'resolved';
            resolvedModule = mod;
            inFlightPromise = null;
            failedBoundaryEpoch = null;
            failedEntry.error = null;
            failedLoaders.delete(failedEntry);
          }
          return mod;
        } catch (error) {
          if (myGeneration !== loadGeneration) {
            throw error;
          }

          if (isCssPreloadError(error)) {
            poisonedCssError = error;
          }

          if (!interactive) {
            status = 'idle';
            activeStartPath = null;
            inFlightPromise = null;
            lazyComponent = null;
            lazyGeneration = 0;
            failedBoundaryEpoch = null;
            failedEntry.error = null;
            throw error;
          }

          if (
            isChunkLoadError(error) &&
            !isCssPreloadError(error) &&
            attempt < retryDelaysMs.length
          ) {
            const waitMs = retryDelaysMs[attempt] ?? 0;
            attempt += 1;
            await wait(waitMs);
            if (myGeneration !== loadGeneration) {
              throw error;
            }
            continue;
          }

          if (
            allowReload &&
            isChunkLoadError(error) &&
            activeStartPath !== null &&
            readPath() === activeStartPath
          ) {
            const reloadStarted =
              isChunkReloadPending(now, reloadFallbackMs) ||
              tryRecoverFromChunkError(error, options);
            if (reloadStarted) {
              await wait(reloadFallbackMs);
              if (myGeneration !== loadGeneration) {
                throw error;
              }
            }
          }

          status = 'rejected';
          inFlightPromise = null;
          failedBoundaryEpoch = activeBoundaryEpoch;
          failedEntry.error = error;
          failedLoaders.add(failedEntry);
          throw error;
        }
      }
    })();

    // Prevent unhandledrejection warnings if React discards a concurrent render before
    // React.lazy attaches its own handler; callers still receive the rejected `runPromise`.
    runPromise.catch(() => undefined);
    inFlightPromise = runPromise;
    return runPromise;
  };

  const ResilientLazy = ((props: ComponentProps<T>): ReactElement | null => {
    const boundaryEpoch = useContext(LazyBoundaryEpochContext);

    // If a preload completed before this component ever created a React.lazy wrapper,
    // render the resolved component directly so elementType stays stable on all renders.
    // Once a lazyComponent has been rendered, keep returning it to preserve fiber identity.
    if (status === 'resolved' && resolvedModule && !lazyComponent) {
      return createElement(resolvedModule.default, props);
    }

    // If a previous failure occurred in an earlier navigation/retry epoch (including an
    // unmounted pending load that rejected after the user navigated away), clear the
    // rejected wrapper synchronously before starting a fresh import.
    if (status === 'rejected' && failedBoundaryEpoch !== null && failedBoundaryEpoch !== boundaryEpoch) {
      failedEntry.reset();
    }

    if (status === 'pending' && inFlightPromise) {
      interactive = true;
      activeBoundaryEpoch = boundaryEpoch;
      activeStartPath = readPath();
      if (!lazyComponent || lazyGeneration !== loadGeneration) {
        const currentPromise = inFlightPromise;
        lazyGeneration = loadGeneration;
        lazyComponent = lazy(() => currentPromise);
      }
    } else if (!lazyComponent || lazyGeneration !== loadGeneration) {
      const nextPromise = startLoad(true, boundaryEpoch);
      lazyGeneration = loadGeneration;
      lazyComponent = lazy(() => nextPromise);
    }

    return createElement(lazyComponent, props);
  }) as ResilientLazyComponent<T>;

  ResilientLazy.displayName = options.name ? `LazyWithRetry(${options.name})` : 'LazyWithRetry';
  ResilientLazy.preload = () => {
    if (status === 'resolved') return Promise.resolve();
    return startLoad(false, activeBoundaryEpoch).then(
      () => undefined,
      () => undefined,
    );
  };
  ResilientLazy.reset = () => {
    failedEntry.reset();
    poisonedCssError = null;
  };

  return ResilientLazy;
}
