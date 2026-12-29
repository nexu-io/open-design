import assert from 'node:assert/strict';
import { syncBuiltinESMExports } from 'node:module';
import fs, { chmod, mkdir, mkdtemp, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { injectDeterministicFontFaces } from '@hyperframes/core/fonts/embed';
import { runtimeEnv } from '../../shared/runtime-env.ts';
import { trackFontCacheWrites, tryBeginFamilyEviction } from '../../src/infra/font-cache-activity.ts';
import { metricsRegistry, renderPrometheusMetrics } from '../../src/observability/metrics.ts';
import {
  allocatedBytes,
  createScratchDiskMonitor,
  FontCacheBudget,
  FONT_CACHE_DATA_DIR_MAX_BYTES,
  FONT_CACHE_TMP_MAX_BYTES,
  measureDirUsage,
  relocateFontCacheToDataDir,
  resolveHyperframesFontCacheDir,
  startScratchDiskMonitor,
  type ScratchDiskMonitor,
} from '../../src/observability/scratch-disk.ts';

const MiB = 1024 * 1024;
/** A production CJK preview: 909 Noto Sans SC plus 1,116 Noto Sans JP subsets, about 70 MiB in total. */
const PRODUCTION_BATCH = { 'Noto Sans SC': 909, 'Noto Sans JP': 1116 } as const;
const PRODUCTION_SUBSET_BYTES = Math.round((70 * MiB) / 2025);

/** Serves Google Fonts CSS with many unicode-range subsets, like a CJK family, without network access. */
function fakeGoogleFonts(subsets: Readonly<Record<string, number>>, subsetBytes: number) {
  const counter = { woff2: 0 };
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith('https://fonts.googleapis.com/css2')) {
      const family = new URL(url).searchParams.get('family')!.split(':')[0];
      const faces = Array.from({ length: subsets[family] ?? 0 }, (_, i) =>
        `@font-face{font-family:'${family}';font-style:normal;font-weight:400;` +
        `src:url(https://fonts.gstatic.com/s/${encodeURIComponent(family)}/${i}.woff2) format('woff2');` +
        `unicode-range:U+${(0x10000 + i).toString(16)};}`).join('\n');
      return new Response(faces, { status: 200, headers: { 'content-type': 'text/css' } });
    }
    counter.woff2 += 1;
    return new Response(new Uint8Array(subsetBytes).fill(7), { status: 200 });
  }) as typeof fetch;
  return { fetchImpl, counter };
}

/** Embeds fonts the way the preview bundler does: tracked, through the tracking logger. */
async function preview(families: readonly string[], fetchImpl: typeof fetch): Promise<string> {
  const css = families.map((family, i) => `.f${i}{font-family:'${family}'}`).join('');
  const body = families.map((_, i) => `<p class="f${i}">preview 中文 日本語</p>`).join('');
  const log = console.error;
  console.error = () => {}; // Silence the library's per-family stderr lines.
  try {
    return await trackFontCacheWrites(({ logger, wrapFetch }) => injectDeterministicFontFaces(
      `<html><head><style>${css}</style></head><body>${body}</body></html>`,
      { allowSystemFontCapture: false, failClosedFontFetch: false, fetchImpl: wrapFetch(fetchImpl), logger },
    ));
  } finally {
    console.error = log;
  }
}

/** Waits for any in-flight idle trim and a complete post-preview pass (with no trailing pass left behind). */
async function settled(monitor: ScratchDiskMonitor): Promise<void> {
  await monitor.tick();
}

function sampleValue(text: string, name: string, dir: string): number | undefined {
  const line = text.split('\n').find(row => row.startsWith(`${name}{dir="${dir}"}`));
  return line === undefined ? undefined : Number(line.split(' ').pop());
}

const exists = (file: string) => stat(file).then(() => true, (error: NodeJS.ErrnoException) => {
  if (error.code === 'ENOENT') return false;
  throw error;
});

/** The live process environment the font library reads, through the runtime environment module. */
const processEnv = runtimeEnv.source;

describe('scratch disk guard', () => {
  let root: string;
  let monitor: ScratchDiskMonitor | undefined;
  const savedEnv = {
    HOME: processEnv.HOME,
    HYPERFRAMES_FONT_CACHE_DIR: processEnv.HYPERFRAMES_FONT_CACHE_DIR,
    HYPERFRAMES_CACHE_DIR: processEnv.HYPERFRAMES_CACHE_DIR,
  };

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'scratch-disk-test-'));
    metricsRegistry.resetMetrics();
    delete processEnv.HYPERFRAMES_FONT_CACHE_DIR;
    delete processEnv.HYPERFRAMES_CACHE_DIR;
  });

  afterEach(async () => {
    monitor?.stop();
    monitor = undefined;
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete processEnv[key];
      else processEnv[key] = value;
    }
    await rm(root, { recursive: true, force: true });
  });

  it('replays a production CJK preview: the second preview fetches nothing and /tmp stays empty', async () => {
    // Cloud pods set HOME to /tmp; the API moves the font cache to the data volume.
    const tmp = path.join(root, 'tmp');
    await mkdir(tmp, { recursive: true });
    processEnv.HOME = tmp;
    const env: NodeJS.ProcessEnv = {};
    const fontCache = relocateFontCacheToDataDir(path.join(root, 'data'), env);
    processEnv.HYPERFRAMES_FONT_CACHE_DIR = env.HYPERFRAMES_FONT_CACHE_DIR;
    assert.equal(fontCache.maxBytes, FONT_CACHE_DATA_DIR_MAX_BYTES);
    monitor = startScratchDiskMonitor({
      tmpDir: tmp, fontCacheDir: fontCache.dir, fontCacheMaxBytes: fontCache.maxBytes, intervalMs: 3_600_000,
    });

    const { fetchImpl, counter } = fakeGoogleFonts(PRODUCTION_BATCH, PRODUCTION_SUBSET_BYTES);
    await preview(Object.keys(PRODUCTION_BATCH), fetchImpl);
    await settled(monitor);
    assert.equal(counter.woff2, 2025);

    counter.woff2 = 0;
    await preview(Object.keys(PRODUCTION_BATCH), fetchImpl);
    await settled(monitor);
    assert.equal(counter.woff2, 0, 'the second preview must be served from the disk cache');

    const cache = await measureDirUsage(fontCache.dir);
    assert.ok(cache.files >= 2025);
    assert.ok(cache.bytes <= FONT_CACHE_DATA_DIR_MAX_BYTES, `font cache ${cache.bytes} exceeds its budget`);
    assert.equal((await measureDirUsage(tmp)).files, 0, 'no font subsets may land on /tmp');

    const text = await renderPrometheusMetrics();
    assert.equal(sampleValue(text, 'opengame_tmp_bytes', 'font_cache'), cache.bytes);
    assert.equal(sampleValue(text, 'opengame_tmp_files', 'tmp'), 0);
  });

  it('preserves new and recreated family uses recorded after the directory listing', async t => {
    const dir = path.join(root, 'fonts');
    const fresh = path.join(dir, 'fresh');
    const rebuilt = path.join(dir, 'rebuilt');
    const missing = path.join(dir, 'missing');
    const cache = new FontCacheBudget(dir, MiB, () => 100);
    await mkdir(rebuilt, { recursive: true });
    cache.recordUse([rebuilt, missing]);
    cache.endBatch();
    await rm(rebuilt, { recursive: true });

    // Pause after readdir has taken its snapshot, before pruning stale counts.
    const statEntry = fs.lstat;
    const rootStat = t.mock.method(fs, 'lstat', async (file: string) => {
      assert.equal(file, dir);
      await mkdir(fresh);
      await mkdir(rebuilt);
      cache.recordUse([fresh, rebuilt]);
      cache.endBatch();
      return statEntry(file);
    }, { times: 1 });
    syncBuiltinESMExports();
    try {
      await cache.prune();
    } finally {
      rootStat.mock.restore();
      syncBuiltinESMExports();
    }
    assert.equal(rootStat.mock.callCount(), 1);
    assert.equal(cache['uses'].get('fresh')?.uses, 1);
    assert.equal(cache['uses'].get('rebuilt')?.uses, 2);
    assert.equal(cache['uses'].has('missing'), false);

    await rm(fresh, { recursive: true });
    await rm(rebuilt, { recursive: true });
    await cache.prune();
    assert.equal(cache['uses'].size, 0);
  });

  it('retains family counts on a failed directory read until absence is confirmed', async () => {
    const dir = path.join(root, 'fonts');
    const cache = new FontCacheBudget(dir, MiB);
    cache.recordUse([path.join(dir, 'cached')]);
    cache.endBatch();
    await writeFile(dir, 'not a directory');
    const errors = { count: 0 };
    await cache.prune({ errors });
    assert.equal(errors.count, 1);
    assert.equal(cache['uses'].get('cached')?.uses, 1);
    await rm(dir);
    await mkdir(dir);
    await cache.prune();
    assert.equal(cache['uses'].size, 0);
  });

  it('keeps families used repeatedly when one-off previews scan through the cache', async () => {
    const dir = path.join(root, 'fonts');
    processEnv.HYPERFRAMES_FONT_CACHE_DIR = dir;
    const subsetBytes = 4096;
    const { fetchImpl, counter } = fakeGoogleFonts(
      { 'Kept SC': 300, 'Kept JP': 300, 'Once KR': 200, 'Once Serif': 400 },
      subsetBytes,
    );
    // Holds Kept SC + Kept JP + Once Serif, but not Once KR as well.
    const budget = 1100 * subsetBytes;
    monitor = startScratchDiskMonitor({ tmpDir: root, fontCacheDir: dir, fontCacheMaxBytes: budget, intervalMs: 3_600_000 });

    await preview(['Kept SC', 'Kept JP'], fetchImpl);
    await settled(monitor);
    await preview(['Kept SC', 'Kept JP'], fetchImpl);
    await settled(monitor);
    await preview(['Once KR'], fetchImpl);
    await settled(monitor);
    await preview(['Once Serif'], fetchImpl);
    await settled(monitor);

    // Plain LRU would evict the Kept families, last used before Once KR; the one-off family goes instead.
    assert.equal(await exists(path.join(dir, 'once-kr')), false);
    assert.equal(await exists(path.join(dir, 'kept-sc')), true);
    assert.equal(await exists(path.join(dir, 'kept-jp')), true);
    assert.ok((await measureDirUsage(dir)).bytes <= budget);

    counter.woff2 = 0;
    await preview(['Kept SC', 'Kept JP'], fetchImpl);
    assert.equal(counter.woff2, 0);
  });

  it('bounds /tmp with a hard cap and keeps the prefix of a batch larger than the budget', async () => {
    const dir = path.join(root, 'tmp', '.cache', 'hyperframes', 'fonts');
    processEnv.HYPERFRAMES_FONT_CACHE_DIR = dir;
    const subsetBytes = 4096;
    const { fetchImpl, counter } = fakeGoogleFonts({ 'Big SC': 909, 'Big JP': 1116 }, subsetBytes);
    // The production batch shape against the /tmp budget: 2,025 subsets, about 2.2x the budget.
    const budget = Math.round((2025 * subsetBytes) / 2.2);
    monitor = startScratchDiskMonitor({ tmpDir: root, fontCacheDir: dir, fontCacheMaxBytes: budget, intervalMs: 3_600_000 });

    await preview(['Big SC', 'Big JP'], fetchImpl);
    await settled(monitor);
    const hardCap = monitor.fontCache.hardCapBytes;
    assert.ok((await measureDirUsage(dir)).bytes <= hardCap, 'the hard cap bounds a batch larger than the budget');

    counter.woff2 = 0;
    await preview(['Big SC', 'Big JP'], fetchImpl);
    await settled(monitor);
    // Removing the newest subsets first keeps the fixed-order prefix, so most of the batch still hits.
    assert.ok(counter.woff2 > 0 && counter.woff2 < 2025 / 2, `expected the prefix to hit, fetched ${counter.woff2}`);
    assert.ok((await measureDirUsage(dir)).bytes <= hardCap);
  });

  it('keeps /tmp below 64Mi during one production CJK embed when the cache cannot leave /tmp', async () => {
    // Deployments without APP_DATA_DIR keep the cache on the 64Mi /tmp emptyDir.
    const tmp = path.join(root, 'tmp');
    const dir = path.join(tmp, '.cache', 'hyperframes', 'fonts');
    processEnv.HYPERFRAMES_FONT_CACHE_DIR = dir;
    const fontCache = relocateFontCacheToDataDir(undefined, { HYPERFRAMES_FONT_CACHE_DIR: dir });
    assert.equal(fontCache.maxBytes, FONT_CACHE_TMP_MAX_BYTES);
    // A family left by an earlier preview, used once and long ago.
    await mkdir(path.join(dir, 'stale-family'), { recursive: true });
    await writeFile(path.join(dir, 'stale-family', 'a.woff2'), Buffer.alloc(8 * MiB, 1));
    const longAgo = new Date(Date.now() - 3_600_000);
    await utimes(path.join(dir, 'stale-family', 'a.woff2'), longAgo, longAgo);
    monitor = startScratchDiskMonitor({ tmpDir: tmp, fontCacheDir: dir, fontCacheMaxBytes: fontCache.maxBytes, intervalMs: 3_600_000 });
    await monitor.tick();

    const fake = fakeGoogleFonts(PRODUCTION_BATCH, PRODUCTION_SUBSET_BYTES);
    let peak = 0;
    const sampling = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (fake.counter.woff2 % 25 === 0) peak = Math.max(peak, (await measureDirUsage(tmp)).bytes);
      return fake.fetchImpl(input, init);
    }) as typeof fetch;
    const html = await preview(Object.keys(PRODUCTION_BATCH), sampling);
    peak = Math.max(peak, (await measureDirUsage(tmp)).bytes);

    assert.equal(fake.counter.woff2, 2025);
    assert.ok(peak < 64 * MiB, `peak /tmp usage ${(peak / MiB).toFixed(1)} MiB reached the 64Mi limit during one embed`);
    // Trimming during the download never broke the preview in progress: every subset was embedded.
    const embedded = (html.match(/data:font\/woff2;base64,/g) ?? []).length;
    assert.ok(embedded >= 2025, `only ${embedded} subsets were embedded`);
    assert.equal(await exists(path.join(dir, 'noto-sans-sc')), true);
    await settled(monitor);
    // Family directories are only evicted once no preview is in flight.
    assert.equal(await exists(path.join(dir, 'stale-family')), false);
    assert.ok((await measureDirUsage(dir)).bytes <= monitor.fontCache.hardCapBytes);
  });

  it('keeps every family directory, including cached families being read, while a preview is in flight', async () => {
    const dir = path.join(root, 'fonts');
    const subset = 16 * 1024;
    // A family cached by an earlier preview; a concurrent preview is reading it from disk.
    await mkdir(path.join(dir, 'cached-family'), { recursive: true });
    const longAgo = new Date(Date.now() - 3_600_000);
    for (let i = 0; i < 8; i += 1) {
      const file = path.join(dir, 'cached-family', `${i}.woff2`);
      await writeFile(file, Buffer.alloc(subset, i));
      await utimes(file, longAgo, longAgo);
    }
    const guard = createScratchDiskMonitor({ tmpDir: root, fontCacheDir: dir, fontCacheMaxBytes: 8 * subset });
    let release!: () => void;
    const reader = trackFontCacheWrites(() => new Promise<void>(resolve => { release = resolve; }));
    await new Promise(resolve => setTimeout(resolve, 5));
    // A second preview downloads a new family past the hard cap.
    await mkdir(path.join(dir, 'new-family'), { recursive: true });
    const burstStart = Date.now();
    for (let i = 0; i < 16; i += 1) {
      const file = path.join(dir, 'new-family', `${i}.woff2`);
      await writeFile(file, Buffer.alloc(subset, i));
      const at = new Date(burstStart + i * 10);
      await utimes(file, at, at);
    }
    assert.ok((await measureDirUsage(dir)).bytes > guard.fontCache.hardCapBytes);
    await guard.tick();

    // The cached family the reader may still need is untouched.
    for (let i = 0; i < 8; i += 1) assert.equal(await exists(path.join(dir, 'cached-family', `${i}.woff2`)), true);
    // Only the newest subsets written during the burst were trimmed, keeping the download's prefix.
    assert.equal(await exists(path.join(dir, 'new-family', '0.woff2')), true);
    assert.equal(await exists(path.join(dir, 'new-family', '15.woff2')), false);
    assert.ok((await measureDirUsage(dir)).bytes <= guard.fontCache.hardCapBytes);

    release();
    await reader;
  });

  it('keeps family directories when a preview starts while a pass is already scanning', async () => {
    const dir = path.join(root, 'fonts');
    const longAgo = new Date(Date.now() - 3_600_000);
    for (const family of ['stale-a', 'stale-b']) {
      await mkdir(path.join(dir, family), { recursive: true });
      const file = path.join(dir, family, '0.woff2');
      await writeFile(file, Buffer.alloc(64 * 1024, 1));
      await utimes(file, longAgo, longAgo);
    }
    const guard = createScratchDiskMonitor({ tmpDir: root, fontCacheDir: dir, fontCacheMaxBytes: 32 * 1024 });
    // The pass starts with no preview in flight; a preview that may read the stale families starts
    // before the pass has finished scanning.
    const pass = guard.tick();
    let release!: () => void;
    const reader = trackFontCacheWrites(() => new Promise<void>(resolve => { release = resolve; }));
    await pass;
    assert.equal(await exists(path.join(dir, 'stale-a', '0.woff2')), true);
    assert.equal(await exists(path.join(dir, 'stale-b', '0.woff2')), true);
    release();
    await reader;
    await guard.tick();
    assert.ok((await measureDirUsage(dir)).bytes <= 32 * 1024 + 8192, 'the pass after the burst evicts them');
  });

  it('holds back a preview that starts while family directories are being removed', async () => {
    const closeWindow = tryBeginFamilyEviction();
    assert.ok(closeWindow);
    assert.equal(tryBeginFamilyEviction(), undefined, 'only one eviction window at a time');
    let started = false;
    const previewRun = trackFontCacheWrites(async () => {
      started = true;
    });
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(started, false, 'the preview waits for the eviction window to close');
    closeWindow();
    await previewRun;
    assert.equal(started, true);
    // A window cannot open while a preview is in flight.
    let release!: () => void;
    const inFlight = trackFontCacheWrites(() => new Promise<void>(resolve => { release = resolve; }));
    assert.equal(tryBeginFamilyEviction(), undefined);
    release();
    await inFlight;
  });

  it('removes nothing below the hard cap while a preview is still embedding fonts', async () => {
    const dir = path.join(root, 'fonts');
    await mkdir(path.join(dir, 'old-family'), { recursive: true });
    await writeFile(path.join(dir, 'old-family', 'a.woff2'), Buffer.alloc(64 * 1024, 1));
    const guard = createScratchDiskMonitor({ tmpDir: root, fontCacheDir: dir, fontCacheMaxBytes: 48 * 1024 });
    let release!: () => void;
    const pending = trackFontCacheWrites(() => new Promise<void>(resolve => { release = resolve; }));
    await guard.tick();
    assert.equal(await exists(path.join(dir, 'old-family', 'a.woff2')), true);
    release();
    await pending;
    await guard.tick();
    assert.equal(await exists(path.join(dir, 'old-family')), false);
  });

  it('chooses the budget for the volume that holds the font cache', () => {
    const env: NodeJS.ProcessEnv = {};
    assert.deepEqual(relocateFontCacheToDataDir('/data', env), {
      dir: path.join('/data', '.cache', 'hyperframes-fonts'),
      maxBytes: FONT_CACHE_DATA_DIR_MAX_BYTES,
    });
    assert.equal(env.HYPERFRAMES_FONT_CACHE_DIR, path.join('/data', '.cache', 'hyperframes-fonts'));
    assert.deepEqual(
      relocateFontCacheToDataDir('/data', { HYPERFRAMES_FONT_CACHE_DIR: '/x' }),
      { dir: '/x', maxBytes: FONT_CACHE_TMP_MAX_BYTES },
    );
    const unset: NodeJS.ProcessEnv = {};
    assert.equal(relocateFontCacheToDataDir(undefined, unset).maxBytes, FONT_CACHE_TMP_MAX_BYTES);
    assert.equal(unset.HYPERFRAMES_FONT_CACHE_DIR, undefined);
    // The /tmp budget and its hard cap stay below the smallest configured /tmp limit (64Mi).
    assert.ok(FONT_CACHE_TMP_MAX_BYTES * 1.5 < 64 * MiB);
    // The data-volume budget holds a complete production CJK preview with headroom.
    assert.ok(FONT_CACHE_DATA_DIR_MAX_BYTES > 2025 * PRODUCTION_SUBSET_BYTES * 1.2);
  });

  it('follows explicit font cache overrides used by the font library', () => {
    assert.equal(resolveHyperframesFontCacheDir({ HYPERFRAMES_FONT_CACHE_DIR: '/x/fonts' }, '/home/u'), '/x/fonts');
    assert.equal(resolveHyperframesFontCacheDir({ HYPERFRAMES_CACHE_DIR: '/c' }, '/home/u'), path.join('/c', 'fonts'));
    assert.equal(resolveHyperframesFontCacheDir({}, '/home/u'), path.join('/home/u', '.cache', 'hyperframes', 'fonts'));
  });

  it('logs unreadable directories once per pass and stays silent about missing ones', async () => {
    const tmp = path.join(root, 'tmp');
    const locked = path.join(tmp, 'locked');
    await mkdir(locked, { recursive: true });
    await writeFile(path.join(locked, 'a'), 'x');
    await chmod(locked, 0o000);
    const warnings: { message: string; fields: Record<string, unknown> }[] = [];
    const logger = { info() {}, warn: (message: string, fields: Record<string, unknown>) => { warnings.push({ message, fields }); } };
    try {
      await createScratchDiskMonitor({ tmpDir: tmp, fontCacheDir: path.join(root, 'missing-fonts'), logger }).tick();
    } finally {
      await chmod(locked, 0o700);
    }
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0].message, 'Scratch disk scan skipped unreadable entries');
    assert.equal(warnings[0].fields.count, 1);
    assert.equal(warnings[0].fields.path, locked);
    assert.equal(warnings[0].fields.code, 'EACCES');
  });

  it('does not report scratch gauges before the first scan and tolerates missing directories', async () => {
    let text = await renderPrometheusMetrics();
    assert.equal(sampleValue(text, 'opengame_tmp_bytes', 'tmp'), undefined);
    assert.deepEqual(await measureDirUsage(path.join(root, 'missing')), { bytes: 0, files: 0, truncated: false });
    await createScratchDiskMonitor({ tmpDir: path.join(root, 'missing'), fontCacheDir: path.join(root, 'none') }).tick();
    text = await renderPrometheusMetrics();
    assert.equal(sampleValue(text, 'opengame_tmp_bytes', 'tmp'), 0);
  });

  it('reports partial totals when a scan reaches its entry limit', async () => {
    const dir = path.join(root, 'many');
    await mkdir(dir, { recursive: true });
    for (let i = 0; i < 5; i += 1) await writeFile(path.join(dir, String(i)), 'x');
    const usage = await measureDirUsage(dir, { maxEntries: 3 });
    assert.equal(usage.truncated, true);
    assert.equal(usage.files, 3);
  });

  it('never undercounts freshly written regular files under delayed block allocation', () => {
    assert.equal(allocatedBytes({ blocks: 0, size: 4096, isDirectory: () => false }), 4096);
    assert.equal(allocatedBytes({ blocks: 8, size: 65536, isDirectory: () => false }), 65536);
    assert.equal(allocatedBytes({ blocks: 8, size: 100, isDirectory: () => false }), 4096);
    assert.equal(allocatedBytes({ blocks: 0, size: 0, isDirectory: () => false }), 0);
    assert.equal(allocatedBytes({ blocks: 0, size: 60, isDirectory: () => true }), 0);
    assert.equal(allocatedBytes({ blocks: 8, size: 4096, isDirectory: () => true }), 4096);
    assert.equal(allocatedBytes({ size: 2048 }), 2048);
  });

  it('awaits the queued follow-up pass when tick() is called during an active pass', async () => {
    const dir = path.join(root, 'fonts');
    await mkdir(path.join(dir, 'late-family'), { recursive: true });
    // Budget 64 KiB -> hard cap 96 KiB; 80 KiB sits between them so an active preview blocks eviction.
    const guard = createScratchDiskMonitor({ tmpDir: root, fontCacheDir: dir, fontCacheMaxBytes: 64 * 1024 });
    await writeFile(path.join(dir, 'late-family', '0.woff2'), Buffer.alloc(80 * 1024, 1));
    let releasePreview!: () => void;
    const reader = trackFontCacheWrites(() => new Promise<void>(resolve => { releasePreview = resolve; }));
    let firstPruneDone!: () => void;
    const onFirstPruneDone = new Promise<void>(resolve => { firstPruneDone = resolve; });
    let releaseFirstPass!: () => void;
    const holdFirstPass = new Promise<void>(resolve => { releaseFirstPass = resolve; });
    const originalPrune = guard.fontCache.prune.bind(guard.fontCache);
    let pruneCalls = 0;
    guard.fontCache.prune = async (options) => {
      pruneCalls += 1;
      const result = await originalPrune(options);
      if (pruneCalls === 1) {
        firstPruneDone();
        await holdFirstPass;
      }
      return result;
    };

    try {
      const firstPass = guard.tick();
      await onFirstPruneDone;
      assert.equal(await exists(path.join(dir, 'late-family')), true);
      // Preview ends while firstPass is still active, queuing a follow-up pass that must evict late-family.
      releasePreview();
      await reader;
      const followUp = guard.tick();
      assert.notEqual(followUp, firstPass);
      releaseFirstPass();
      await firstPass;
      await followUp;
      assert.equal(pruneCalls, 2);
      assert.equal(await exists(path.join(dir, 'late-family')), false);
    } finally {
      releasePreview();
      releaseFirstPass();
      await reader;
    }
  });
});
