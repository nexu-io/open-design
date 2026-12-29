const CHUNK_ERROR_PATTERN =
  /dynamically imported module|loading (?:css )?chunk|importing a module script|chunkloaderror/i;

const RELOAD_STORAGE_KEY = 'openmotion.chunk-reload';
const RELOAD_COOLDOWN_MS = 15_000;

// WebKit cancels pending imports while the old document can still interrupt navigation.
let handoff: { release: () => void; retry?: () => void; startup?: () => void } | undefined;

export function beginLegacyHandoff(onStart?: () => () => void): () => void {
  if (handoff) return handoff.release;
  const onRelease = onStart?.();
  const onShow = (event: PageTransitionEvent) => {
    if (event.persisted) release();
  };
  const release = () => {
    if (handoff?.release !== release) return;
    window.clearTimeout(timer);
    window.removeEventListener('pageshow', onShow);
    const pending = handoff;
    handoff = undefined;
    onRelease?.();
    pending.retry?.();
    pending.startup?.();
  };
  const timer = window.setTimeout(release, 30000);
  window.addEventListener('pageshow', onShow);
  handoff = { release };
  return release;
}

export function afterLegacyHandoff(onFailure: () => void): void {
  if (handoff) handoff.startup = onFailure;
  else onFailure();
}

export function isChunkLoadError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current !== undefined && current !== null && !seen.has(current)) {
    seen.add(current);
    const message = current instanceof Error ? current.message : String(current);
    if (CHUNK_ERROR_PATTERN.test(message)) return true;
    current = current instanceof Error ? (current as Error & { cause?: unknown }).cause : undefined;
  }
  return false;
}

export type ReloadDeps = {
  href?: string;
  now?: () => number;
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  reload?: () => void;
};

/**
 * Triggers a single full-page reload when a lazily loaded JS/CSS chunk goes stale
 * after Studio is rebuilt or upgraded while a tab is still open.
 * Returns true if a reload was initiated or deferred; false if one was already attempted
 * recently for the same URL (preventing reload loops when offline).
 */
export function attemptChunkReload(deps: ReloadDeps = {}, onReloadInitiated?: () => void): boolean {
  if (typeof window === 'undefined' && !deps.reload) return false;
  const href = deps.href ?? window.location.href;
  const now = (deps.now ?? Date.now)();
  const reload = deps.reload ?? (() => window.location.reload());

  let storage: Pick<Storage, 'getItem' | 'setItem'> | null = null;
  if ('storage' in deps) {
    storage = deps.storage ?? null;
  } else {
    try {
      storage = window.sessionStorage;
    } catch {
      // A failed storage getter cannot guarantee a bounded reload.
      return false;
    }
  }

  if (!storage) return false;
  try {
    const raw = storage.getItem(RELOAD_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { href?: unknown; at?: unknown };
      if (
        parsed.href === href &&
        typeof parsed.at === 'number' &&
        now - parsed.at >= 0 &&
        now - parsed.at < RELOAD_COOLDOWN_MS
      ) {
        return false;
      }
    }
    // Preserve the cooldown for the destination. Only retry if this document survives.
    if (handoff) {
      handoff.retry ??= () => attemptChunkReload(deps, onReloadInitiated);
      return true;
    }
    storage.setItem(RELOAD_STORAGE_KEY, JSON.stringify({ href, at: now }));
  } catch {
    // If sessionStorage is blocked, avoid an unguarded infinite reload loop.
    return false;
  }

  reload();
  onReloadInitiated?.();
  return true;
}

let warming = 0;
const warmFailures = new WeakSet<object>();

/** A speculative import may fail when an editor tab outlives a release. Leave the
 * current editor alone; lazyWithChunkReload recovers if the feature is actually opened. */
export async function warmModule(load: () => Promise<unknown>): Promise<void> {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (connection?.saveData) return;
  warming++;
  try {
    await load();
  } catch (error) {
    if (error && typeof error === "object") warmFailures.add(error);
  } finally {
    warming--;
  }
}

export function bindVitePreloadErrorReload(
  target: Pick<Window, 'addEventListener' | 'removeEventListener'> = window,
  deps?: ReloadDeps,
  onReloadInitiated?: () => void,
): () => void {
  const reload = () => attemptChunkReload(deps, onReloadInitiated);
  const onPreloadError = (event: Event) => {
    const error = (event as Event & { payload?: Error }).payload;
    if (warming && error && typeof error === "object") {
      // Vite emits this before rejecting import(). Let the caller identify the
      // actual rejection, even if another, required import failed concurrently.
      setTimeout(() => { if (!warmFailures.has(error)) reload(); }, 0);
      return;
    }
    if (reload()) {
      event.preventDefault();
    }
  };
  target.addEventListener('vite:preloadError', onPreloadError);
  return () => target.removeEventListener('vite:preloadError', onPreloadError);
}
