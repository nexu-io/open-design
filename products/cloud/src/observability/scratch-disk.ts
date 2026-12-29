import { lstat, readdir, rm, unlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fontCacheInFlightSince, setFontCacheListener, tryBeginFamilyEviction } from '../infra/font-cache-activity.ts';
import type { Logger } from '../infra/logger.ts';
import { runtimeEnv, type EnvSource } from '../../shared/runtime-env.ts';
import {
  scratchCacheEvictedBytesTotal,
  scratchDirBytes,
  scratchDirFiles,
  scratchDirScanTimestampSeconds,
} from './metrics.ts';

/**
 * Pod-local scratch disk guard for the API process.
 *
 * Cloud pods mount the temporary directory (and `HOME`) on a size-limited emptyDir. Exceeding that
 * limit makes the kubelet evict the pod. Preview font embedding (`@hyperframes/core/fonts/embed`)
 * downloads every Google Fonts woff2 subset it needs into a disk cache and never removes them. One
 * CJK preview can need about 2,000 subsets (about 70 MiB), fetched serially in a fixed order.
 *
 * The guard moves that cache to the pod data volume when one exists and keeps it within a budget
 * that holds at least one complete CJK preview. It evicts whole family directories, never part of
 * one, so a sequential subset scan cannot evict its own prefix. Families used by the most recent
 * previews are kept; families used by more than one preview are protected and evicted only after
 * families used once. While any preview is in flight, no family directory is removed, because the
 * preview may be reading it. A hard cap above the budget bounds the disk even while one large preview
 * is still downloading: the preview checks in every few MiB, and the newest subsets written during
 * the burst go first. The library has already read those back, and the next preview still hits the
 * fixed-order prefix it fetches first.
 * The guard also records directory usage in gauges; scrapes only read the gauges.
 */

/** Budget on the pod data volume: holds one complete preview of two CJK families with room to spare. */
export const FONT_CACHE_DATA_DIR_MAX_BYTES = 128 * 1024 * 1024;
/** Budget when the cache stays on `/tmp`: half of the smallest configured `/tmp` emptyDir limit (64Mi). */
export const FONT_CACHE_TMP_MAX_BYTES = 32 * 1024 * 1024;
export const DEFAULT_SCRATCH_SCAN_INTERVAL_MS = 60_000;
const HARD_CAP_FACTOR = 1.5;
const DEFAULT_MAX_SCAN_ENTRIES = 100_000;
/** The font library's Google Fonts CSS lookup cache. It is small and needed by every preview. */
const CSS_CACHE_ENTRY = '_css';

export interface DirUsage {
  readonly bytes: number;
  readonly files: number;
  /** True when the scan stopped at the entry limit, so the totals are lower bounds. */
  readonly truncated: boolean;
}

/** Mirrors the cache root used by `@hyperframes/core` font embedding and compression. */
export function resolveHyperframesFontCacheDir(
  env: EnvSource = runtimeEnv.source,
  home: string = os.homedir(),
): string {
  const explicit = env.HYPERFRAMES_FONT_CACHE_DIR;
  if (explicit) return explicit;
  const named = env.HYPERFRAMES_CACHE_DIR;
  return path.join(named ? path.resolve(named) : path.join(home, '.cache', 'hyperframes'), 'fonts');
}

/**
 * Points the font library at the pod data directory when one is configured, so font downloads land
 * on that larger volume instead of the size-limited temporary directory. An explicit
 * `HYPERFRAMES_FONT_CACHE_DIR` or `HYPERFRAMES_CACHE_DIR` is kept. Returns the effective directory and
 * the budget that fits its volume.
 */
export function relocateFontCacheToDataDir(
  dataDir: string | undefined,
  env: EnvSource = runtimeEnv.source,
): { dir: string; maxBytes: number } {
  if (dataDir && !env.HYPERFRAMES_FONT_CACHE_DIR && !env.HYPERFRAMES_CACHE_DIR) {
    env.HYPERFRAMES_FONT_CACHE_DIR = path.join(path.resolve(dataDir), '.cache', 'hyperframes-fonts');
    return { dir: env.HYPERFRAMES_FONT_CACHE_DIR, maxBytes: FONT_CACHE_DATA_DIR_MAX_BYTES };
  }
  return { dir: resolveHyperframesFontCacheDir(env), maxBytes: FONT_CACHE_TMP_MAX_BYTES };
}

/**
 * Computes disk usage for a filesystem entry using allocated blocks (matching `du` and kubelet
 * emptyDir accounting). On delayed-allocation filesystems (such as Linux ext4 `delalloc`), freshly
 * written regular files can transiently report fewer allocated blocks than their byte length
 * (often `blocks === 0`) before kernel writeback; floor non-directory entries at `stats.size` so
 * just-written font subsets are never undercounted.
 */
export function allocatedBytes(stats: { blocks?: number; size: number; isDirectory?: () => boolean }): number {
  const hasBlocks = typeof stats.blocks === 'number' && Number.isFinite(stats.blocks) && stats.blocks >= 0;
  const blockBytes = hasBlocks ? stats.blocks! * 512 : stats.size;
  if (stats.isDirectory?.()) return blockBytes;
  return Math.max(blockBytes, stats.size);
}

/** Entries a pass could not read, reported once per pass. */
export interface ScanErrors {
  count: number;
  sample?: { readonly path: string; readonly code: string };
}

/** Skips an entry the scan cannot read. Returns `null` so callers treat it as absent. */
function skipUnreadable(errors: ScanErrors | undefined, target: string, error: unknown): null {
  const code = (error as NodeJS.ErrnoException | undefined)?.code ?? String(error);
  // fail-open: previews and the guard itself remove cache files while a scan runs; a vanished
  // entry is simply no longer there to count.
  if (code === 'ENOENT') return null;
  if (errors) {
    errors.count += 1;
    errors.sample ??= { path: target, code };
  }
  return null;
}

interface WalkResult extends DirUsage {
  readonly newestMtimeMs: number;
}

/** Walks `root` without following symbolic links, including the blocks of `root` itself. */
async function walk(root: string, maxEntries: number, errors?: ScanErrors): Promise<WalkResult> {
  const rootStats = await lstat(root).catch((error: unknown) => skipUnreadable(errors, root, error));
  if (!rootStats) return { bytes: 0, files: 0, truncated: false, newestMtimeMs: 0 };
  let bytes = allocatedBytes(rootStats);
  if (!rootStats.isDirectory()) return { bytes, files: 1, truncated: false, newestMtimeMs: rootStats.mtimeMs };
  // Only file times count: a directory's time also changes when the guard itself removes files.
  let newestMtimeMs = 0;
  let files = 0;
  let entries = 0;
  const stack: string[] = [root];
  while (stack.length > 0) {
    const dir = stack.pop()!;
    let names: string[];
    try {
      names = await readdir(dir);
    } catch (error) {
      skipUnreadable(errors, dir, error);
      continue;
    }
    for (const name of names) {
      if (entries >= maxEntries) return { bytes, files, truncated: true, newestMtimeMs };
      entries += 1;
      const stats = await lstat(path.join(dir, name)).catch((error: unknown) => skipUnreadable(errors, path.join(dir, name), error));
      if (!stats) continue;
      bytes += allocatedBytes(stats);
      if (stats.isDirectory()) {
        stack.push(path.join(dir, name));
      } else {
        files += 1;
        newestMtimeMs = Math.max(newestMtimeMs, stats.mtimeMs);
      }
    }
  }
  return { bytes, files, truncated: false, newestMtimeMs };
}

async function collectFiles(
  root: string,
  maxEntries: number,
  out: { file: string; bytes: number; mtimeMs: number }[],
  errors?: ScanErrors,
): Promise<void> {
  const stack: string[] = [root];
  let entries = 0;
  while (stack.length > 0) {
    const dir = stack.pop()!;
    const names = await readdir(dir).catch((error: unknown) => {
      skipUnreadable(errors, dir, error);
      return [] as string[];
    });
    for (const name of names) {
      if (entries++ >= maxEntries) return;
      const file = path.join(dir, name);
      const stats = await lstat(file).catch((error: unknown) => skipUnreadable(errors, file, error));
      if (!stats) continue;
      if (stats.isDirectory()) stack.push(file);
      else out.push({ file, bytes: allocatedBytes(stats), mtimeMs: stats.mtimeMs });
    }
  }
}

/** Sums allocated bytes (files and directories) and the file count below `root`. */
export async function measureDirUsage(
  root: string,
  options: { maxEntries?: number; errors?: ScanErrors } = {},
): Promise<DirUsage> {
  const { bytes, files, truncated } = await walk(root, options.maxEntries ?? DEFAULT_MAX_SCAN_ENTRIES, options.errors);
  return { bytes, files, truncated };
}

interface FamilyUse {
  readonly lastUsedMs: number;
  readonly uses: number;
}

interface CacheEntry {
  readonly name: string;
  readonly bytes: number;
  readonly newestMtimeMs: number;
  readonly lastUsedMs: number;
  readonly uses: number;
}

export interface PruneOptions {
  /** Start of the oldest in-flight preview, read after the scan; `undefined` when none is in flight. */
  readonly activeSince?: () => number | undefined;
  /** Opens the exclusive family-removal window; returns `undefined` if a preview is in flight. */
  readonly beginEviction?: () => (() => void) | undefined;
  readonly maxEntries?: number;
  /** Collects entries the pass could not read. */
  readonly errors?: ScanErrors;
}

export interface FontCachePruneResult {
  readonly evicted: readonly string[];
  readonly removedBytes: number;
  readonly remainingBytes: number;
}

/**
 * Family-granular, scan-resistant budget for the font cache directory. Entries are the top-level
 * family directories that the font library creates.
 */
export class FontCacheBudget {
  private readonly uses = new Map<string, FamilyUse>();
  private pending = new Set<string>();
  private recent = new Set<string>();
  readonly root: string;
  readonly maxBytes: number;
  private readonly now: () => number;

  constructor(root: string, maxBytes: number, now: () => number = Date.now) {
    this.root = root;
    this.maxBytes = maxBytes;
    this.now = now;
  }

  get hardCapBytes(): number {
    return Math.floor(this.maxBytes * HARD_CAP_FACTOR);
  }

  /** Records the family directories served by one completed embedding call. */
  recordUse(dirs: readonly string[]): void {
    const at = this.now();
    for (const dir of dirs) {
      const name = path.relative(this.root, dir);
      if (!name || name.startsWith('..') || path.isAbsolute(name) || name.includes(path.sep)) continue;
      // A new object distinguishes uses even when two previews finish in the same millisecond.
      const uses = (this.uses.get(name)?.uses ?? 0) + 1;
      this.uses.set(name, { uses, lastUsedMs: at });
      this.pending.add(name);
    }
  }

  /** Marks the end of a burst: the families it used become the most recent batch, which is kept. */
  endBatch(): void {
    if (this.pending.size === 0) return;
    this.recent = this.pending;
    this.pending = new Set();
  }

  /**
   * Evicts whole family directories until the cache fits its budget: families used once before
   * families used repeatedly, least recently used first. The most recent batch, families used by
   * a preview in progress and the CSS lookup cache are kept unless the cache exceeds the hard cap;
   * above it, their newest files are removed first. `activeSince` is the start of the oldest
   * in-flight preview. While a preview is in flight, nothing is removed below the hard cap and no
   * family directory is removed; above it, only subsets written since `activeSince` are removed.
   */
  async prune(options: PruneOptions = {}): Promise<FontCachePruneResult> {
    const maxEntries = options.maxEntries ?? DEFAULT_MAX_SCAN_ENTRIES;
    const usesAtStart = new Map(this.uses);
    let names: string[];
    try {
      names = await readdir(this.root);
    } catch (error) {
      skipUnreadable(options.errors, this.root, error);
      return { evicted: [], removedBytes: 0, remainingBytes: 0 };
    }
    const rootStats = await lstat(this.root).catch((error: unknown) => skipUnreadable(options.errors, this.root, error));
    let total = rootStats ? allocatedBytes(rootStats) : 0;
    const entries: CacheEntry[] = [];
    for (const name of names) {
      const usage = await walk(path.join(this.root, name), maxEntries, options.errors);
      const use = this.uses.get(name);
      // A family cached before this process started counts as used once, when it was last written.
      entries.push({
        name,
        bytes: usage.bytes,
        newestMtimeMs: usage.newestMtimeMs,
        lastUsedMs: use?.lastUsedMs ?? usage.newestMtimeMs,
        uses: use?.uses ?? 1,
      });
      total += usage.bytes;
    }
    const present = new Set(names);
    // The listing cannot establish absence for a family recorded while the scan was in flight.
    for (const [name, entry] of usesAtStart) {
      if (!present.has(name) && this.uses.get(name) === entry) this.uses.delete(name);
    }

    // Decide after the scan, so a preview that started during it counts as in flight. When no preview
    // is in flight, hold the eviction window: previews that start now wait until removal finishes.
    let activeSince = options.activeSince?.();
    let closeWindow: (() => void) | undefined;
    if (activeSince === undefined && total > this.maxBytes && options.beginEviction) {
      closeWindow = options.beginEviction();
      if (!closeWindow) activeSince = options.activeSince?.() ?? Date.now();
    }
    try {
      return await this.evict(entries, total, activeSince, maxEntries, options.errors);
    } finally {
      closeWindow?.();
    }
  }

  private async evict(
    entries: readonly CacheEntry[],
    startTotal: number,
    activeSince: number | undefined,
    maxEntries: number,
    errors: ScanErrors | undefined,
  ): Promise<FontCachePruneResult> {
    const busy = activeSince !== undefined;
    let total = startTotal;
    const evicted: string[] = [];
    let removedBytes = 0;
    if (total <= this.maxBytes || (busy && total <= this.hardCapBytes)) {
      return { evicted, removedBytes, remainingBytes: total };
    }
    const evictUntil = async (candidates: readonly CacheEntry[], limit: number) => {
      for (const entry of candidates) {
        if (total <= limit) return;
        await rm(path.join(this.root, entry.name), { recursive: true, force: true });
        this.uses.delete(entry.name);
        total -= entry.bytes;
        removedBytes += entry.bytes;
        evicted.push(entry.name);
      }
    };
    const removeNewestFiles = async (written: (mtimeMs: number) => boolean) => {
      const files: { file: string; bytes: number; mtimeMs: number }[] = [];
      for (const entry of entries.filter(e => !evicted.includes(e.name))) {
        await collectFiles(path.join(this.root, entry.name), maxEntries, files, errors);
      }
      files.sort((a, b) => b.mtimeMs - a.mtimeMs);
      for (const entry of files) {
        if (total <= this.hardCapBytes) break;
        if (!written(entry.mtimeMs)) continue;
        if (!(await unlink(entry.file).then(() => true, () => false))) continue;
        total -= entry.bytes;
        removedBytes += entry.bytes;
      }
    };

    if (busy) {
      // A preview in flight may be reading any cached family, so no family directory is removed.
      // Enforce the hard cap only with subsets written since the oldest in-flight preview started:
      // the library has already read each of those back and never rereads them within a call.
      // Families left over from earlier previews are evicted by the pass after the burst ends.
      const since = activeSince - 1;
      await removeNewestFiles(mtimeMs => mtimeMs >= since);
      return { evicted, removedBytes, remainingBytes: total };
    }

    const keptNames = (name: string) => name === CSS_CACHE_ENTRY || this.recent.has(name) || this.pending.has(name);
    const byAge = (a: CacheEntry, b: CacheEntry) => a.lastUsedMs - b.lastUsedMs;
    const candidates = entries.filter(e => !keptNames(e.name));
    await evictUntil([
      ...candidates.filter(e => e.uses < 2).sort(byAge),
      ...candidates.filter(e => e.uses >= 2).sort(byAge),
    ], this.maxBytes);
    if (total > this.hardCapBytes) {
      // The kept batch alone exceeds the hard cap. Remove its newest files first: the library fetches
      // subsets in a fixed order, so keeping the oldest prefix lets the next preview hit that prefix
      // instead of losing every subset to a sequential scan.
      await removeNewestFiles(() => true);
    }
    return { evicted, removedBytes, remainingBytes: total };
  }
}

export interface ScratchDiskMonitorOptions {
  readonly tmpDir?: string;
  readonly fontCacheDir?: string;
  readonly fontCacheMaxBytes?: number;
  readonly intervalMs?: number;
  readonly logger?: Pick<Logger, 'info' | 'warn'>;
  readonly now?: () => number;
}

export interface ScratchDiskMonitor {
  readonly fontCache: FontCacheBudget;
  /**
   * Runs one prune-and-measure pass. If a pass is already in flight, queues at most one follow-up
   * pass and resolves only after that follow-up pass finishes.
   */
  tick(): Promise<void>;
  stop(): void;
}

function recordUsage(dir: 'tmp' | 'font_cache', usage: DirUsage, nowMs: number): void {
  scratchDirBytes.set({ dir }, usage.bytes);
  scratchDirFiles.set({ dir }, usage.files);
  scratchDirScanTimestampSeconds.set({ dir }, nowMs / 1000);
}

export function createScratchDiskMonitor(options: ScratchDiskMonitorOptions = {}): ScratchDiskMonitor {
  const tmpDir = options.tmpDir ?? os.tmpdir();
  const now = options.now ?? Date.now;
  const fontCache = new FontCacheBudget(
    options.fontCacheDir ?? resolveHyperframesFontCacheDir(),
    options.fontCacheMaxBytes ?? FONT_CACHE_TMP_MAX_BYTES,
    now,
  );
  let active: Promise<void> | null = null;
  let pending: Promise<void> | null = null;

  const run = async () => {
    try {
      const errors: ScanErrors = { count: 0 };
      const pruned = await fontCache.prune({ activeSince: fontCacheInFlightSince, beginEviction: tryBeginFamilyEviction, errors });
      if (pruned.removedBytes > 0) {
        scratchCacheEvictedBytesTotal.inc({ dir: 'font_cache' }, pruned.removedBytes);
        options.logger?.info('Trimmed font cache to its size budget', {
          evictedFamilies: pruned.evicted.length,
          removedBytes: pruned.removedBytes,
          remainingBytes: pruned.remainingBytes,
        });
      }
      recordUsage('font_cache', await measureDirUsage(fontCache.root, { errors }), now());
      recordUsage('tmp', await measureDirUsage(tmpDir, { errors }), now());
      if (errors.count > 0) {
        options.logger?.warn('Scratch disk scan skipped unreadable entries', {
          count: errors.count,
          path: errors.sample?.path,
          code: errors.sample?.code,
        });
      }
    } catch (error) {
      options.logger?.warn('Scratch disk scan failed', { error });
    }
  };

  const tick = (): Promise<void> => {
    if (!active) {
      const pass = run().finally(() => {
        if (active === pass) active = null;
      });
      active = pass;
      return pass;
    }
    if (!pending) {
      pending = active.then(() => {
        pending = null;
        return tick();
      });
    }
    return pending;
  };

  return { fontCache, tick, stop() {} };
}

/**
 * Starts the guard: one pass now, one whenever the last in-flight preview finishes embedding fonts,
 * and one per interval. The timer never keeps the process alive.
 */
export function startScratchDiskMonitor(options: ScratchDiskMonitorOptions = {}): ScratchDiskMonitor {
  const monitor = createScratchDiskMonitor(options);
  void monitor.tick();
  const stopListening = setFontCacheListener({
    used: dirs => monitor.fontCache.recordUse(dirs),
    idle: () => {
      monitor.fontCache.endBatch();
      void monitor.tick();
    },
    pressure: () => monitor.tick(),
  });
  const timer = setInterval(() => {
    void monitor.tick();
  }, options.intervalMs ?? DEFAULT_SCRATCH_SCAN_INTERVAL_MS);
  timer.unref?.();
  return {
    fontCache: monitor.fontCache,
    tick: monitor.tick,
    stop() {
      clearInterval(timer);
      stopListening();
    },
  };
}
