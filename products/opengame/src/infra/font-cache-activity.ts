/**
 * Dependency-free signal between preview font embedding and the API scratch disk guard.
 *
 * `@hyperframes/core` downloads font subsets serially, writes each one to its disk cache and reads it
 * back synchronously before requesting the next. It never reads a subset file again within the same
 * call, so removing an already written subset cannot break the call in progress; it only costs reuse.
 *
 * The library logs one `(cached to <dir>)` line per family it served, whether the subsets came from
 * disk or the network. The guard uses those lines to learn which families a preview used, the
 * in-flight start times to recognize families a preview is writing right now, the pressure signal to
 * enforce its hard cap while a large preview is still downloading, and the idle signal to trim the
 * cache right after a burst instead of waiting for its timer.
 */

export interface FontEmbedLogger {
  info(message: string): void;
  warn(message: string): void;
}

export interface FontEmbedHooks {
  /** Pass to the font library: keeps its default stderr output and records the families it used. */
  readonly logger: FontEmbedLogger;
  /** Wraps the fetch the font library uses, so the guard can trim the cache during a large download. */
  wrapFetch(fetchImpl: typeof fetch): typeof fetch;
}

export interface FontCacheListener {
  /** Family cache directories served by one completed embedding call. */
  used(dirs: readonly string[]): void;
  /** The last in-flight embedding call finished. */
  idle(): void;
  /** An in-flight call downloaded another pressure step; resolves once the cache is within bounds. */
  pressure(): Promise<void>;
}

/** Downloaded bytes between two pressure checks; bounds how far one embed can overshoot the hard cap. */
export const FONT_CACHE_PRESSURE_STEP_BYTES = 4 * 1024 * 1024;

const inFlightStarts: number[] = [];
let listener: FontCacheListener | undefined;
let evictionGate: Promise<void> | undefined;

const CACHED_TO = /\(cached to (.+)\)\s*$/;

export function fontCacheWritesInFlight(): number {
  return inFlightStarts.length;
}

/** Start time of the oldest in-flight embedding call, if any. */
export function fontCacheInFlightSince(): number | undefined {
  return inFlightStarts.length > 0 ? Math.min(...inFlightStarts) : undefined;
}

/**
 * Starts an exclusive window for removing family directories. Returns `undefined` when a preview
 * is in flight or another window is open; otherwise returns the function that closes the window.
 * Previews that start while the window is open wait until it closes, so no preview can begin
 * reading a family directory that is being removed.
 */
export function tryBeginFamilyEviction(): (() => void) | undefined {
  if (inFlightStarts.length > 0 || evictionGate) return undefined;
  let close!: () => void;
  evictionGate = new Promise<void>(resolve => {
    close = resolve;
  });
  return () => {
    evictionGate = undefined;
    close();
  };
}

/** Registers the single listener; returns a function that removes it. */
export function setFontCacheListener(next: FontCacheListener): () => void {
  listener = next;
  return () => {
    if (listener === next) listener = undefined;
  };
}

/** Runs one font embedding call with the hooks the guard needs. */
export async function trackFontCacheWrites<T>(fn: (hooks: FontEmbedHooks) => Promise<T>): Promise<T> {
  const dirs = new Set<string>();
  let downloadedSinceCheck = 0;
  const hooks: FontEmbedHooks = {
    logger: {
      info(message) {
        const match = CACHED_TO.exec(message);
        if (match) dirs.add(match[1]);
        console.error(`[INFO] ${message}`);
      },
      warn(message) {
        console.warn(`[WARN] ${message}`);
      },
    },
    wrapFetch(fetchImpl) {
      return (async (input, init) => {
        const response = await fetchImpl(input, init);
        if (!listener || !response.ok) return response;
        const body = await response.arrayBuffer();
        downloadedSinceCheck += body.byteLength;
        if (downloadedSinceCheck >= FONT_CACHE_PRESSURE_STEP_BYTES) {
          downloadedSinceCheck = 0;
          // The library has written every earlier subset; trim before it writes this one.
          await listener.pressure().catch((error: unknown) => {
            // The download continues; the next check or the end-of-preview pass trims the cache.
            console.warn(`[WARN] Font cache pressure check failed: ${error instanceof Error ? error.message : String(error)}`);
          });
        }
        return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
      }) as typeof fetch;
    },
  };
  while (evictionGate) await evictionGate;
  // No await between the gate check and registering: an eviction window cannot open in between.
  const startedAt = Date.now();
  inFlightStarts.push(startedAt);
  try {
    return await fn(hooks);
  } finally {
    inFlightStarts.splice(inFlightStarts.indexOf(startedAt), 1);
    if (dirs.size > 0) listener?.used([...dirs]);
    if (inFlightStarts.length === 0) listener?.idle();
  }
}
