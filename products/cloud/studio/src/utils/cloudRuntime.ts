import { useEffect, useState, useSyncExternalStore } from "react";
import { isolatedPreviewOrigin } from "../player/lib/previewLease";
import { dispatchPrivateAccountChanged, getPrivateCacheEpoch, isPrivateAccountSignOutDispatch, subscribePrivateCacheInvalidation, subscribeRemoteAccountChange } from "../motion/swrCache";
import { studioApiFetch } from "./studioApiFetch";

export type CloudAuthHint = "guest" | "authenticated" | "unknown";

let cachedCloudMode: boolean | null = null;
let inflightDetection: Promise<boolean> | null = null;
const listeners = new Set<(cloud: boolean) => void>();

let runtimeCloudAuthHint: CloudAuthHint | null = null;
const authHintListeners = new Set<(hint: CloudAuthHint) => void>();
const initialAccountHydrationEvents = new WeakSet<Event>();

/** Tag a `motion:account-changed` event emitted when a cold signed-in tab first hydrates its identity. */
export function markInitialAccountHydrationEvent(event: Event): void {
  initialAccountHydrationEvents.add(event);
}

/** True when a `motion:account-changed` event only reflects cold initial hydration of an already-authenticated session. */
export function isInitialAccountHydrationEvent(event: Event): boolean {
  return initialAccountHydrationEvents.has(event);
}

function notify(cloud: boolean): void {
  for (const listener of listeners) {
    try {
      listener(cloud);
    } catch {
      // Ignore subscriber errors.
    }
  }
}

function notifyAuthHint(hint: CloudAuthHint): void {
  for (const listener of authHintListeners) {
    try {
      listener(hint);
    } catch {
      // Ignore subscriber errors.
    }
  }
}

/** True when the serving cloud HTML declared `<meta name="openmotion-auth">`. */
export function hasDocumentCloudAuthMeta(): boolean {
  if (typeof document === "undefined") return false;
  return Boolean(document.head?.querySelector('meta[name="openmotion-auth"]'));
}

function readDocumentCloudAuthContent(): string | null {
  if (typeof document === "undefined") return null;
  return document.head
    ?.querySelector('meta[name="openmotion-auth"]')
    ?.getAttribute("content") ?? null;
}

function readDocumentCloudAuthHint(): CloudAuthHint {
  return readDocumentCloudAuthContent() === "guest" ? "guest" : "unknown";
}

/** Current cloud auth hint: runtime transition state if set, otherwise the server-injected HTML meta tag. */
export function getCloudAuthHint(): CloudAuthHint {
  if (!getCachedCloudDisklessMode()) return "unknown";
  return runtimeCloudAuthHint ?? readDocumentCloudAuthHint();
}

/** Update the in-memory cloud auth hint (e.g., on sign-in, confirmed 401, logout, or test reset). */
export function setCloudAuthHint(next: CloudAuthHint | null): void {
  const prev = getCloudAuthHint();
  runtimeCloudAuthHint = next;
  const resolved = getCloudAuthHint();
  if (resolved !== prev) notifyAuthHint(resolved);
}

export function subscribeCloudAuthHint(listener: (hint: CloudAuthHint) => void): () => void {
  authHintListeners.add(listener);
  return () => {
    authHintListeners.delete(listener);
  };
}

/** True only in cloud-diskless mode when the visitor is known to be an unauthenticated guest. */
export function isKnownCloudGuest(): boolean {
  return getCachedCloudDisklessMode() && getCloudAuthHint() === "guest";
}

/**
 * True in cloud-diskless mode when the serving document declared OIDC auth
 * (`guest` or `unknown`, not `session` or `dev`) and the runtime auth hint is
 * currently `unknown` (still hydrating or re-checking after an account event).
 */
export function isCloudAuthHintHydrating(): boolean {
  if (!getCachedCloudDisklessMode() || getCloudAuthHint() !== "unknown") return false;
  const content = readDocumentCloudAuthContent();
  return content === "unknown" || content === "guest";
}

/** React hook tracking whether the current cloud visitor is a known unauthenticated guest. */
export function useIsKnownCloudGuest(): boolean {
  const [guest, setGuest] = useState<boolean>(() => isKnownCloudGuest());
  useEffect(() => {
    const sync = () => setGuest(isKnownCloudGuest());
    sync();
    const unsubCloud = subscribeCloudDisklessMode(sync);
    const unsubAuth = subscribeCloudAuthHint(sync);
    return () => {
      unsubCloud();
      unsubAuth();
    };
  }, []);
  return guest;
}

/** React hook tracking whether cloud OIDC auth state is currently hydrating or re-checking. */
export function useIsCloudAuthHydrating(): boolean {
  const [hydrating, setHydrating] = useState<boolean>(() => isCloudAuthHintHydrating());
  useEffect(() => {
    const sync = () => setHydrating(isCloudAuthHintHydrating());
    sync();
    const unsubCloud = subscribeCloudDisklessMode(sync);
    const unsubAuth = subscribeCloudAuthHint(sync);
    return () => {
      unsubCloud();
      unsubAuth();
    };
  }, []);
  return hydrating;
}

type StudioWindowEventName =
  | "motion:account-changed"
  | "motion:account-resync"
  | "motion:gateway-changed";
type StudioWindowEventListener = (event: Event) => void;
const studioWindowEventBuckets = new Map<StudioWindowEventName, {
  listeners: Set<StudioWindowEventListener>;
  dispatch: StudioWindowEventListener;
}>();

/**
 * Subscribe to a shared studio window event using at most one DOM listener per event name,
 * avoiding O(mounted components) window listener accumulation across route switches.
 */
export function subscribeStudioWindowEvent(
  eventName: StudioWindowEventName,
  listener: StudioWindowEventListener,
): () => void {
  if (typeof window === "undefined") return () => {};
  let bucket = studioWindowEventBuckets.get(eventName);
  if (!bucket) {
    const subscribers = new Set<StudioWindowEventListener>();
    const dispatch: StudioWindowEventListener = (event) => {
      for (const fn of Array.from(subscribers)) {
        if (!subscribers.has(fn)) continue;
        try {
          fn(event);
        } catch {
          // fail-open: isolate independent studio window event subscribers
        }
      }
    };
    bucket = { listeners: subscribers, dispatch };
    studioWindowEventBuckets.set(eventName, bucket);
    window.addEventListener(eventName, dispatch);
  }
  const ownedBucket = bucket;
  ownedBucket.listeners.add(listener);
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    const current = studioWindowEventBuckets.get(eventName);
    if (!current || current !== ownedBucket) return;
    current.listeners.delete(listener);
    if (current.listeners.size === 0) {
      studioWindowEventBuckets.delete(eventName);
      window.removeEventListener(eventName, current.dispatch);
    }
  };
}

let cloudAccountEpoch = 0;
const cloudAccountEpochListeners = new Set<() => void>();
let unsubscribeCloudAccountEpoch: (() => void) | null = null;

function handleSharedCloudAccountChanged(): void {
  cloudAccountEpoch += 1;
  for (const listener of Array.from(cloudAccountEpochListeners)) {
    try {
      listener();
    } catch {
      // fail-open: isolate independent cloud account epoch subscribers
    }
  }
}

function subscribeCloudAccountEpoch(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  cloudAccountEpochListeners.add(listener);
  if (!unsubscribeCloudAccountEpoch) {
    unsubscribeCloudAccountEpoch = subscribeStudioWindowEvent(
      "motion:account-changed",
      handleSharedCloudAccountChanged,
    );
  }
  return () => {
    cloudAccountEpochListeners.delete(listener);
    if (cloudAccountEpochListeners.size === 0 && unsubscribeCloudAccountEpoch) {
      const cleanup = unsubscribeCloudAccountEpoch;
      unsubscribeCloudAccountEpoch = null;
      cleanup();
    }
  };
}

/**
 * Monotonic counter that changes on every `motion:account-changed` event: popup or One Tap
 * sign-in, in-place sign-out and account switches. Depend on it to re-read per-account data
 * in components the shell keeps mounted (KeepAliveSlot), where a stale effect never re-runs.
 */
export function useCloudAccountEpoch(): number {
  return useSyncExternalStore(subscribeCloudAccountEpoch, () => cloudAccountEpoch, () => 0);
}

/** Cache generation for retained private views that must reset sources at the account boundary. */
export function usePrivateCacheEpoch(): number {
  return useSyncExternalStore(subscribePrivateCacheInvalidation, getPrivateCacheEpoch, () => 0);
}

/** True when the cloud shell explicitly declares that Google One Tap is not configured. */
/** The server advertises this only after the first-party auth security gates pass. */
export function isEmbeddedAuthEnabled(): boolean {
  return typeof document !== 'undefined' &&
    document.querySelector('meta[name="openmotion-auth"]')?.getAttribute('data-embedded-auth') === '1';
}

export function isCloudOneTapDisabled(): boolean {
  if (typeof document === "undefined") return false;
  return document.head
    ?.querySelector('meta[name="openmotion-auth"]')
    ?.getAttribute("data-one-tap") === "0";
}

/** True while a confirmed cloud sign-out is synchronously dispatching `motion:account-changed`. */
export function isCloudSignOutDispatch(): boolean {
  return isPrivateAccountSignOutDispatch();
}

/** Dispatch `motion:account-changed` for a confirmed cloud sign-out without re-entering authenticated fetches. */
export function dispatchCloudSignOutAccountChanged(): void {
  setCloudAuthHint("guest");
  if (typeof window !== "undefined") dispatchPrivateAccountChanged(true);
}

/** Synchronous result of shell detection or the legacy config probe. */
export function getCachedCloudDisklessMode(): boolean {
  return cachedCloudMode ?? (typeof document !== "undefined" && Boolean(
    isolatedPreviewOrigin()
    || document.head.querySelector('meta[name="openmotion-runtime"][content="cloud-diskless"]')
    || (typeof window !== "undefined"
      && (window as { __OPENMOTION_OBSERVABILITY__?: { deploymentMode?: unknown } })
        .__OPENMOTION_OBSERVABILITY__?.deploymentMode === "cloud-container"),
  ));
}

/**
 * True while a startup config probe (from `warmCloudDisklessMode()`) is still deciding
 * cloud-diskless mode. A caller that must keep its first request in the same tick as the
 * user gesture awaits `resolvePendingCloudDisklessMode()` only when this is true: an
 * already-known mode never needs the wait.
 */
export function isCloudDisklessModeProbePending(): boolean {
  return cachedCloudMode === null && inflightDetection !== null;
}

/**
 * Resolve cloud-diskless mode synchronously when known, or await an already
 * in-flight startup config probe (from `warmCloudDisklessMode()`) without
 * initiating an unrequested fetch.
 */
export function resolvePendingCloudDisklessMode(): Promise<boolean> {
  if (cachedCloudMode !== null) return Promise.resolve(cachedCloudMode);
  if (getCachedCloudDisklessMode()) return Promise.resolve(true);
  if (inflightDetection) return inflightDetection;
  return Promise.resolve(false);
}

/** Explicitly mark cloud mode (used by tests or when a project response already confirmed cloud-diskless). */
export function setCachedCloudDisklessMode(value: boolean | null): void {
  cachedCloudMode = value;
  inflightDetection = null;
  if (value === null) runtimeCloudAuthHint = null;
  if (value !== null) notify(value);
}

/** Prefer the cloud shell declaration. Older and native shells use the config probe. */
export function ensureCloudDisklessMode(): Promise<boolean> {
  if (cachedCloudMode !== null) return Promise.resolve(cachedCloudMode);
  if (getCachedCloudDisklessMode()) {
    setCachedCloudDisklessMode(true);
    return Promise.resolve(true);
  }
  if (inflightDetection) return inflightDetection;
  if (typeof window === "undefined" || typeof fetch !== "function") {
    cachedCloudMode = false;
    return Promise.resolve(false);
  }
  inflightDetection = studioApiFetch("/__hyperframes_config")
    .then(async (res) => {
      if (!res.ok) return false;
      const data = (await res.json().catch(() => null)) as { mode?: unknown; diskless?: unknown } | null;
      return Boolean(data && (data.mode === "cloud-diskless" || data.diskless === true));
    })
    .catch(() => false)
    .then((isCloud) => {
      cachedCloudMode = isCloud;
      inflightDetection = null;
      notify(isCloud);
      return isCloud;
    });
  return inflightDetection;
}

/** Kick off config detection lazily without blocking callers. */
export function warmCloudDisklessMode(): void {
  if (cachedCloudMode === null && !inflightDetection) {
    void ensureCloudDisklessMode();
  }
}

export function subscribeCloudDisklessMode(listener: (cloud: boolean) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** React hook returning current cloud-diskless status synchronously from cache and updating if config confirms cloud. */
export function useCloudDisklessMode(): boolean {
  const [isCloud, setIsCloud] = useState<boolean>(() => getCachedCloudDisklessMode());
  useEffect(() => {
    if (cachedCloudMode !== null) {
      setIsCloud(cachedCloudMode);
    }
    return subscribeCloudDisklessMode((next) => setIsCloud(next));
  }, []);
  return isCloud;
}

// Hosted authentication is shared by tabs, but runtime hints and view state are not.
subscribeRemoteAccountChange(change => {
  setCloudAuthHint(change === "signed-out" || change === "scope-cleared" ? "guest" : "unknown");
});
