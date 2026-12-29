import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os, { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL, fileURLToPath } from 'node:url';
import {
  clearNativeRuntimeProbeCache,
  ensureNativeRuntime,
  markNativeComponentFailed,
  nativeConfiguration,
  nativeRuntimeStatus,
  requireNativeRuntime,
  resetNativeRuntimeCachesForTest,
  startNativePreparation,
} from '../scripts/npm-runtime.mjs';
import { download, removeWithRetry, renameWithRetry, runFile, sha256, writeJSON, withCacheLock } from '../scripts/runtime-assets.mjs';
import { nativeRouteCapability } from '../shared/native-runtime.ts';
import { transport } from './http.ts';
import { WorkspaceStore } from '../workspace.ts';

async function fixture(t: any) {
  const directory = await mkdtemp(path.join(tmpdir(), 'motion-native-'));
  const completed = path.join(directory, 'preparation-completed');
  const waitForPreparation = async () => {
    const deadline = Date.now() + 10_000;
    while (true) {
      try { await readFile(completed); return; }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      assert(Date.now() < deadline, 'Detached native preparation did not finish');
      await delay(20);
    }
  };
  t.after(async () => {
    // Readiness can precede the detached worker's last status/lock writes.
    const launched = await readFile(path.join(directory, 'cache/fixture/preparation.log')).then(() => true, error => {
      if (error.code === 'ENOENT') return false;
      throw error;
    });
    if (launched) await waitForPreparation();
    await rm(directory, { recursive: true, force: true });
  });
  const keys = ['HYPERFRAMES_BROWSER_PATH', 'HYPERFRAMES_FFMPEG_PATH', 'HYPERFRAMES_FFPROBE_PATH', 'APP_BROWSER_PATH', 'FFMPEG_PATH', 'FFPROBE_PATH'];
  const previous = keys.map(key => process.env[key]); keys.forEach(key => delete process.env[key]);
  t.after(() => keys.forEach((key, i) => previous[i] === undefined ? delete process.env[key] : process.env[key] = previous[i]));
  const root = path.join(directory, 'app'); await mkdir(path.join(root, 'scripts'), { recursive: true });
  await cp(new URL('../scripts/npm-runtime.mjs', import.meta.url), path.join(root, 'scripts/npm-runtime-worker.mjs'));
  await cp(new URL('../scripts/runtime-assets.mjs', import.meta.url), path.join(root, 'scripts/runtime-assets.mjs'));
  await cp(new URL('../shared/runtime-env.ts', import.meta.url), path.join(root, 'shared/runtime-env.ts'));
  await writeFile(path.join(root, 'scripts/npm-runtime.mjs'), `
    import { writeFile } from 'node:fs/promises';
    import { ensureNativeRuntime } from './npm-runtime-worker.mjs';
    try { await ensureNativeRuntime(process.argv[2], process.argv.slice(3)); }
    finally { await writeFile(${JSON.stringify(completed)}, 'done'); }
  `);
  const assets: Record<string, any> = {};
  for (const id of ['browser', 'ffmpeg', 'ffprobe']) {
    const source = path.join(directory, id); await mkdir(source);
    await writeFile(path.join(source, id), '#!/bin/sh\necho fixture-version\n', { mode: 0o755 });
    const archive = path.join(directory, id + '.tar.gz');
    await runFile('tar', ['-czf', archive, '-C', source, '.']);
    assets[id] = { url: pathToFileURL(archive).href, sha256: await sha256(archive), executable: id };
  }
  const configFile = path.join(root, '.npm-install.json');
  const config = { schemaVersion: 1, cacheDirectory: path.join(directory, 'cache'), allowLocalAssets: true,
    runtime: { targets: { fixture: { platform: process.platform, arch: process.arch, ...assets } } } };
  await writeJSON(configFile, config);
  return { directory, root, assets, config, configFile, waitForPreparation };
}

test('native preparation checks executable tools without rejecting macOS 15 by kernel version', { skip: process.platform === 'win32' }, async t => {
  const descriptor = Object.getOwnPropertyDescriptor(process, 'platform')!;
  Object.defineProperty(process, 'platform', { value: 'darwin' });
  t.after(() => Object.defineProperty(process, 'platform', descriptor));
  t.mock.method(os, 'release', () => '24.6.0');
  const { root } = await fixture(t);
  await ensureNativeRuntime(root);
  assert.equal((await nativeRuntimeStatus(root)).capabilities.export, true);
});

test('cold status is readable without downloading, and runtime guards do not create export jobs', { skip: process.platform === 'win32' }, async t => {
  const { directory, root, waitForPreparation } = await fixture(t);
  const initial = await nativeRuntimeStatus(root);
  assert(initial.components.every(item => item.stage === 'idle')); assert.equal(initial.capabilities.export, false);
  await assert.rejects(readFile(path.join(directory, 'cache/fixture/preparation.log')), { code: 'ENOENT' });
  const store = new WorkspaceStore(path.join(directory, 'data'));
  const request = transport(store, { nativeRoot: root, runtimeRoot: root, studio: { alive: () => true } as any });
  const status = await request('/motion-api/runtime'); assert.equal(status.status, 200);
  assert.equal((await status.json()).managed, true);
  assert.equal((await request('/motion-api/runtime', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 400);
  const response = await request(`/api/projects/${store.projectId}/render`, { method: 'POST' });
  assert.equal(response.status, 409); assert.equal((await response.json()).applied, false);
  assert.equal(await store.job(), null);
  // Wait for the worker started by the guard, not another concurrent preparer.
  await waitForPreparation();
  assert.equal((await nativeRuntimeStatus(root)).capabilities.export, true);
});

test('concurrent processes and app versions share one download per native asset', { skip: process.platform === 'win32', timeout: 20_000 }, async t => {
  const { directory, root, assets, config, configFile } = await fixture(t);
  const bytes: Record<string, string> = {};
  for (const [id, asset] of Object.entries(assets)) {
    bytes[`https://example.invalid/${id}.tar.gz`] = new URL(asset.url).pathname;
    config.runtime.targets.fixture[id].url = `https://example.invalid/${id}.tar.gz`;
  }
  await writeJSON(configFile, config);
  const secondRoot = path.join(directory, 'app-v2'); await mkdir(secondRoot); await cp(configFile, path.join(secondRoot, '.npm-install.json'));
  const counts = path.join(directory, 'fetches');
  const module = pathToFileURL(fileURLToPath(new URL('../scripts/npm-runtime.mjs', import.meta.url))).href;
  const script = `import { appendFile, readFile } from 'node:fs/promises';
    const bytes = ${JSON.stringify(bytes)};
    globalThis.fetch = async url => { await appendFile(${JSON.stringify(counts)}, url.href+'\\n'); await new Promise(r => setTimeout(r, 200)); return new Response(await readFile(bytes[url.href])); };
    const { ensureNativeRuntime } = await import(${JSON.stringify(module)});
    await Promise.all([ensureNativeRuntime(process.argv[1]), ensureNativeRuntime(process.argv[1])]);`;
  await Promise.all([root, secondRoot].map(app => runFile(process.execPath, ['--input-type=module', '-e', script, app])));
  assert.equal((await readFile(counts, 'utf8')).trim().split('\n').length, 3);
  await rm(counts); for (const id of Object.keys(assets)) await rm(path.join(directory, id + '.tar.gz'));
  await Promise.all([ensureNativeRuntime(root), ensureNativeRuntime(secondRoot)]);
  await assert.rejects(readFile(counts), { code: 'ENOENT' });
});

test('one failed component remains visible and retry reuses completed components', { skip: process.platform === 'win32' }, async t => {
  const { root, assets, waitForPreparation } = await fixture(t);
  const original = await readFile(new URL(assets.browser.url)); await writeFile(new URL(assets.browser.url), 'bad browser');
  await assert.rejects(ensureNativeRuntime(root), /SHA256 mismatch/);
  const failed = await nativeRuntimeStatus(root);
  assert.equal(failed.components.find(item => item.id === 'browser')?.stage, 'failed');
  assert.equal(failed.capabilities.media, true); assert.equal(failed.capabilities.capture, false);
  await requireNativeRuntime(root, 'media');
  const native = await nativeConfiguration(root);
  const ready = await readFile(path.join(native.cache, 'ffmpeg-' + assets.ffmpeg.sha256, 'ready.json'), 'utf8');
  await rm(new URL(assets.ffmpeg.url)); await rm(new URL(assets.ffprobe.url));
  await writeFile(new URL(assets.browser.url), original);
  await startNativePreparation(root, true); await waitForPreparation();
  assert.equal((await nativeRuntimeStatus(root)).capabilities.export, true);
  assert.equal(await readFile(path.join(native.cache, 'ffmpeg-' + assets.ffmpeg.sha256, 'ready.json'), 'utf8'), ready);
});

test('native downloads automatically retry timeouts and report measured progress', async t => {
  const { directory, assets } = await fixture(t);
  const bytes = await readFile(new URL(assets.browser.url));
  let attempts = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    if (++attempts === 1) throw new DOMException('Fixture download timed out', 'TimeoutError');
    return new Response(bytes, { headers: { 'content-length': String(bytes.length) } });
  });
  const updates: any[] = [], filename = path.join(directory, 'retried.tar.gz');
  await download({ ...assets.browser, url: 'https://example.invalid/browser.tar.gz' }, filename, async state => { updates.push(state); });
  assert.equal(attempts, 2);
  assert.equal(await sha256(filename), assets.browser.sha256);
  assert(updates.some(state => state.stage === 'waiting' && state.attempt === 2));
  assert(updates.some(state => state.downloadStartedAt > 0 && state.receivedBytes === 0));
  assert(updates.some(state => state.receivedBytes === bytes.length && state.totalBytes === bytes.length));
});

test('the download timeout measures inactivity instead of total transfer duration', async t => {
  const { directory, assets } = await fixture(t);
  const bytes = await readFile(new URL(assets.browser.url));
  const schedule = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (callback: any, delay: number, ...args: any[]) => schedule(callback, delay === 300_000 ? 500 : delay, ...args));
  let attempts = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    attempts++;
    let offset = 0;
    return new Response(new ReadableStream({
      async pull(controller) {
        await new Promise(resolve => schedule(resolve, 100));
        const end = Math.min(bytes.length, offset + Math.ceil(bytes.length / 8));
        controller.enqueue(bytes.subarray(offset, end));
        offset = end;
        if (offset === bytes.length) controller.close();
      },
    }));
  });
  const filename = path.join(directory, 'slow.tar.gz');
  await download({ ...assets.browser, url: 'https://example.invalid/browser.tar.gz' }, filename);
  assert.equal(attempts, 1);
  assert.equal(await sha256(filename), assets.browser.sha256);
});

test('a stalled response body is aborted by the idle timer and retries stay bounded', async t => {
  const { directory, assets } = await fixture(t);
  const schedule = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (callback: any, delay: number, ...args: any[]) =>
    schedule(callback, delay === 300_000 ? 50 : 1, ...args));
  let attempts = 0, aborts = 0;
  t.mock.method(globalThis, 'fetch', async (_url: unknown, { signal }: { signal: AbortSignal }) => {
    attempts++;
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(50));
        signal.addEventListener('abort', () => { aborts++; controller.error(signal.reason); }, { once: true });
      },
    }), { headers: { 'content-length': '100' } });
  });
  const filename = path.join(directory, 'stalled.tar.gz');
  await assert.rejects(download({ ...assets.browser, url: 'https://example.invalid/browser.tar.gz' }, filename),
    error => error.name === 'TimeoutError' && /no progress/.test(error.message));
  assert.equal(attempts, 3);
  assert.equal(aborts, 3);
  // Transient timeout retains the partial file so a subsequent retry can resume via HTTP Range.
  assert.equal((await readFile(filename + '.part')).length, 50);
});

test('exhausted timeout retries remain actionable and successful components are reused', { skip: process.platform === 'win32' }, async t => {
  const { root, assets, config, configFile } = await fixture(t);
  const browserUrl = assets.browser.url;
  await ensureNativeRuntime(root, ['ffmpeg', 'ffprobe']);
  config.runtime.targets.fixture.browser.url = 'https://example.invalid/browser.tar.gz';
  await writeJSON(configFile, config);
  let attempts = 0;
  t.mock.method(globalThis, 'fetch', async () => { attempts++; throw new DOMException('Fixture download timed out', 'TimeoutError'); });
  await assert.rejects(ensureNativeRuntime(root), { name: 'TimeoutError' });
  assert.equal(attempts, 3);
  const status = await nativeRuntimeStatus(root);
  assert.equal(status.components.find(component => component.id === 'browser')?.errorCode, 'timeout');
  assert.equal(status.capabilities.media, true);
  await rm(new URL(assets.ffmpeg.url)); await rm(new URL(assets.ffprobe.url));
  config.runtime.targets.fixture.browser.url = browserUrl;
  await writeJSON(configFile, config);
  await ensureNativeRuntime(root);
  assert.equal((await nativeRuntimeStatus(root)).capabilities.export, true);
});

test('permanent download failures do not retry or leave partial archives', async t => {
  const { directory, assets } = await fixture(t);
  let attempts = 0;
  t.mock.method(globalThis, 'fetch', async () => { attempts++; return new Response('missing', { status: 404 }); });
  const filename = path.join(directory, 'missing.tar.gz');
  await assert.rejects(download({ ...assets.browser, url: 'https://example.invalid/browser.tar.gz' }, filename), /HTTP 404/);
  assert.equal(attempts, 1);
  await assert.rejects(readFile(filename + '.part'), { code: 'ENOENT' });
});

test('dead download ownership is recoverable while a live lock is never stolen', async t => {
  const { directory } = await fixture(t), lock = path.join(directory, 'test.lock');
  await writeJSON(lock, { pid: 2147483647, token: 'dead' });
  let firstDone = false, secondRan = false;
  let second: Promise<unknown>;
  await withCacheLock(lock, async () => {
    second = withCacheLock(lock, async () => { secondRan = true; assert(firstDone); });
    await new Promise(resolve => setTimeout(resolve, 180)); assert.equal(secondRan, false);
    firstDone = true;
  });
  await second!;
});

test('capability routing leaves editing, history and ordinary preview available', () => {
  assert.equal(nativeRouteCapability('POST', '/api/projects/a/render'), 'export');
  assert.equal(nativeRouteCapability('GET', '/api/projects/a/thumbnail/index.html'), 'capture');
  assert.equal(nativeRouteCapability('POST', '/api/projects/a/upload'), 'media');
  assert.equal(nativeRouteCapability('GET', '/api/projects/a/media/metadata'), 'media');
  for (const route of ['/api/projects/a/preview', '/api/projects/a/files/index.html', '/api/projects/a/renders', '/api/projects/a/history']) assert.equal(nativeRouteCapability('GET', route), undefined);
});


test('interrupted downloads retain truthful progress and recover only the incomplete component', { skip: process.platform === 'win32', timeout: 20_000 }, async t => {
  const { directory, root, assets, config, configFile } = await fixture(t);
  await ensureNativeRuntime(root, ['ffmpeg', 'ffprobe']);
  config.runtime.targets.fixture.browser.url = 'https://example.invalid/interrupted.tar.gz';
  await writeJSON(configFile, config);
  const module = pathToFileURL(fileURLToPath(new URL('../scripts/npm-runtime.mjs', import.meta.url))).href;
  const script = `const hold = setInterval(() => {}, 1000);
    globalThis.fetch = async () => new Response(new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(50)); } }), { headers: { 'content-length': '100' } });
    const { ensureNativeRuntime } = await import(${JSON.stringify(module)});
    await ensureNativeRuntime(process.argv[1], ['browser']); clearInterval(hold);`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', script, root], { stdio: 'ignore' });
  t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); });
  let component;
  for (let i = 0; i < 100; i++) {
    component = (await nativeRuntimeStatus(root)).components.find(item => item.id === 'browser');
    if (component?.receivedBytes === 50) break;
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  assert.equal(component?.stage, 'downloading'); assert.equal(component.receivedBytes, 50); assert.equal(component.totalBytes, 100);
  const exited = once(child, 'exit'); child.kill('SIGKILL'); await exited;
  assert.equal((await nativeRuntimeStatus(root)).components.find(item => item.id === 'browser')?.stage, 'idle');
  config.runtime.targets.fixture.browser.url = pathToFileURL(path.join(directory, 'browser.tar.gz')).href;
  await writeJSON(configFile, config);
  await rm(path.join(directory, 'ffmpeg.tar.gz')); await rm(path.join(directory, 'ffprobe.tar.gz'));
  await ensureNativeRuntime(root);
  assert.equal((await nativeRuntimeStatus(root)).capabilities.export, true);
});


test('an unreadable component state is reported without blocking basic service health', { skip: process.platform === 'win32' }, async t => {
  const { root, directory, assets } = await fixture(t);
  const native = await nativeConfiguration(root); await mkdir(native.cache, { recursive: true });
  await writeFile(path.join(native.cache, 'browser-' + assets.browser.sha256 + '.status.json'), '{broken');
  const store = new WorkspaceStore(path.join(directory, 'data'));
  const response = await transport(store, { runtimeRoot: root, nativeRoot: root })('/api/health');
  assert.equal(response.status, 200);
  const health = await response.json(); assert.equal(health.ready, true);
  assert.equal(health.nativeRuntime.components.find(item => item.id === 'browser').stage, 'failed');
  assert.equal(health.nativeRuntime.capabilities.export, false);
});

test('requireNativeRuntime supports bounded preparation wait, fails fast on failed components, and honors abort signal', { skip: process.platform === 'win32', timeout: 20_000 }, async t => {
  const origDisableFallback = process.env.OPENMOTION_DISABLE_SYSTEM_FFMPEG_FALLBACK;
  process.env.OPENMOTION_DISABLE_SYSTEM_FFMPEG_FALLBACK = '1';
  resetNativeRuntimeCachesForTest();
  t.after(() => {
    if (origDisableFallback === undefined) delete process.env.OPENMOTION_DISABLE_SYSTEM_FFMPEG_FALLBACK;
    else process.env.OPENMOTION_DISABLE_SYSTEM_FFMPEG_FALLBACK = origDisableFallback;
    resetNativeRuntimeCachesForTest();
  });
  const { root, assets } = await fixture(t);
  const native = await nativeConfiguration(root);
  await mkdir(native.cache, { recursive: true });

  // 1. Fail fast when a required media component is already in `failed` stage inside its retry backoff (do not burn waitMs).
  await writeJSON(path.join(native.cache, 'ffmpeg-' + assets.ffmpeg.sha256 + '.status.json'), {
    pid: 2147483647,
    stage: 'failed',
    errorCode: 'download',
    error: 'simulated download error',
    retryable: true,
    nextRetryAt: Date.now() + 60_000,
  });
  const failStart = Date.now();
  await assert.rejects(
    requireNativeRuntime(root, 'media', { waitMs: 5000, pollMs: 50 }),
    (error: any) => error?.code === 'NATIVE_RUNTIME_NOT_READY',
  );
  assert(Date.now() - failStart < 1500, 'Expected requireNativeRuntime to fail fast when component is already failed');

  // 2. Abort signal rejects cleanly with AbortError while a live lock holds the component in `downloading`.
  await writeJSON(path.join(native.cache, 'ffmpeg-' + assets.ffmpeg.sha256 + '.lock'), { pid: process.pid, token: 'live' });
  await writeJSON(path.join(native.cache, 'ffmpeg-' + assets.ffmpeg.sha256 + '.status.json'), { pid: process.pid, stage: 'downloading' });
  await writeJSON(path.join(native.cache, 'ffprobe-' + assets.ffprobe.sha256 + '.lock'), { pid: process.pid, token: 'live' });
  await writeJSON(path.join(native.cache, 'ffprobe-' + assets.ffprobe.sha256 + '.status.json'), { pid: process.pid, stage: 'downloading' });
  const abortController = new AbortController();
  setTimeout(() => abortController.abort(new Error('Worker stopped: gateway closed')), 80).unref?.();
  await assert.rejects(
    requireNativeRuntime(root, 'media', { waitMs: 5000, pollMs: 50, signal: abortController.signal }),
    /Worker stopped: gateway closed/,
  );

  // 3. Wait succeeds once the actively preparing media components become ready within waitMs.
  const waiting = requireNativeRuntime(root, 'media', { waitMs: 5000, pollMs: 50 });
  await new Promise(resolve => setTimeout(resolve, 120));
  await rm(path.join(native.cache, 'ffmpeg-' + assets.ffmpeg.sha256 + '.lock'), { force: true });
  await rm(path.join(native.cache, 'ffprobe-' + assets.ffprobe.sha256 + '.lock'), { force: true });
  await ensureNativeRuntime(root, ['ffmpeg', 'ffprobe']);
  await waiting;
  assert.equal((await nativeRuntimeStatus(root)).capabilities.media, true);

  // 4. Aborting during a slow override probe rejects with AbortError instead of resolving ready,
  //    and media checks never execute a slow/broken HYPERFRAMES_BROWSER_PATH override.
  const slowProbe = path.join(native.cache, 'slow-ffmpeg.sh');
  await writeFile(slowProbe, '#!/bin/sh\nsleep 0.25\nexit 0\n');
  await chmod(slowProbe, 0o755);
  const origFfmpeg = process.env.HYPERFRAMES_FFMPEG_PATH;
  const origBrowser = process.env.HYPERFRAMES_BROWSER_PATH;
  process.env.HYPERFRAMES_FFMPEG_PATH = slowProbe;
  process.env.HYPERFRAMES_BROWSER_PATH = path.join(native.cache, 'nonexistent-browser');
  try {
    const probeAbort = new AbortController();
    setTimeout(() => probeAbort.abort(new Error('Worker stopped: aborted during probe')), 25).unref?.();
    await assert.rejects(
      requireNativeRuntime(root, 'media', { waitMs: 50, pollMs: 25, signal: probeAbort.signal }),
      /Worker stopped: aborted during probe/,
    );
    // A 50ms deadline must reject a 250ms in-flight probe instead of resolving ready after expiry.
    await assert.rejects(
      requireNativeRuntime(root, 'media', { waitMs: 50, pollMs: 25 }),
      (error: any) => error?.code === 'NATIVE_RUNTIME_NOT_READY',
    );
    // Without bounded wait (waitMs=0), media check completes cleanly despite nonexistent browser override.
    await requireNativeRuntime(root, 'media', { waitMs: 0 });
  } finally {
    if (origFfmpeg === undefined) delete process.env.HYPERFRAMES_FFMPEG_PATH; else process.env.HYPERFRAMES_FFMPEG_PATH = origFfmpeg;
    if (origBrowser === undefined) delete process.env.HYPERFRAMES_BROWSER_PATH; else process.env.HYPERFRAMES_BROWSER_PATH = origBrowser;
  }
});

test('download resumes partial transfers via HTTP Range and falls back across HTTPS mirrors', async t => {
  const { directory, assets } = await fixture(t);
  const bytes = await readFile(new URL(assets.browser.url));
  const split = Math.floor(bytes.length / 2);
  const seenUrls: string[] = [];
  const seenRanges: Array<string | null> = [];
  let mirrorHits = 0;

  t.mock.method(globalThis, 'fetch', async (url: URL, init?: RequestInit) => {
    const href = String(url);
    seenUrls.push(href);
    const range = new Headers(init?.headers).get('range');
    seenRanges.push(range);
    if (href.startsWith('https://mirror.invalid/')) {
      mirrorHits++;
      return new Response('mirror down', { status: 404 });
    }
    if (!range) {
      let sent = false;
      return new Response(new ReadableStream({
        async pull(controller) {
          if (!sent) {
            sent = true;
            controller.enqueue(bytes.subarray(0, split));
            return;
          }
          await delay(30);
          controller.error(Object.assign(new TypeError('network reset'), { cause: { code: 'ECONNRESET' } }));
        },
      }), { status: 200, headers: { 'content-length': String(bytes.length) } });
    }
    assert.equal(range, `bytes=${split}-`);
    return new Response(bytes.subarray(split), {
      status: 206,
      headers: {
        'content-length': String(bytes.length - split),
        'content-range': `bytes ${split}-${bytes.length - 1}/${bytes.length}`,
      },
    });
  });

  const filename = path.join(directory, 'resumed.tar.gz');
  await download({
    ...assets.browser,
    url: 'https://primary.invalid/browser.tar.gz',
    mirrors: ['https://mirror.invalid/browser.tar.gz'],
  }, filename);
  assert.equal(mirrorHits, 1);
  assert.equal(await sha256(filename), assets.browser.sha256);
  assert(seenRanges.includes(`bytes=${split}-`));
  assert(seenUrls.some(u => u.startsWith('https://primary.invalid/')));
});

test('failed managed component auto-retries after backoff and recovers corrupt ready.json and fake ready', { skip: process.platform === 'win32', timeout: 20_000 }, async t => {
  const origDisableFallback = process.env.OPENMOTION_DISABLE_SYSTEM_FFMPEG_FALLBACK;
  const origBaseMs = process.env.OPENMOTION_NATIVE_RETRY_BASE_MS;
  process.env.OPENMOTION_DISABLE_SYSTEM_FFMPEG_FALLBACK = '1';
  process.env.OPENMOTION_NATIVE_RETRY_BASE_MS = '25';
  resetNativeRuntimeCachesForTest();
  t.after(() => {
    if (origDisableFallback === undefined) delete process.env.OPENMOTION_DISABLE_SYSTEM_FFMPEG_FALLBACK;
    else process.env.OPENMOTION_DISABLE_SYSTEM_FFMPEG_FALLBACK = origDisableFallback;
    if (origBaseMs === undefined) delete process.env.OPENMOTION_NATIVE_RETRY_BASE_MS;
    else process.env.OPENMOTION_NATIVE_RETRY_BASE_MS = origBaseMs;
    resetNativeRuntimeCachesForTest();
  });

  const { root, assets, waitForPreparation } = await fixture(t);
  await ensureNativeRuntime(root, ['ffmpeg', 'ffprobe']);
  const native = await nativeConfiguration(root);
  const ffmpegDir = path.join(native.cache, 'ffmpeg-' + assets.ffmpeg.sha256);

  // 1. Corrupt ready.json is treated as unready (never crashes status) and recovers cleanly.
  await writeFile(path.join(ffmpegDir, 'ready.json'), '{corrupt');
  assert.equal((await nativeRuntimeStatus(root, ['ffmpeg', 'ffprobe'])).capabilities.media, false);

  // 2. markNativeComponentFailed invalidates fake ready and sets retryable backoff metadata.
  await writeFile(path.join(ffmpegDir, 'ready.json'), JSON.stringify({ sha256: assets.ffmpeg.sha256 }));
  await markNativeComponentFailed(root, 'ffmpeg', { errorCode: 'execution', error: 'broken binary' });
  const failedStatus = await nativeRuntimeStatus(root, ['ffmpeg', 'ffprobe']);
  const failedComp = failedStatus.components.find((c: any) => c.id === 'ffmpeg');
  assert.equal(failedComp?.stage, 'failed');
  assert.equal(failedComp?.errorCode, 'execution');
  assert.equal(failedComp?.retryable, true);
  assert.equal(typeof failedComp?.nextRetryAt, 'number');

  // 3. Once nextRetryAt passes, startNativePreparation(root, false) auto-retries without manual retry=true.
  await delay(40);
  await startNativePreparation(root, false, ['ffmpeg', 'ffprobe']);
  await waitForPreparation();
  assert.equal((await nativeRuntimeStatus(root, ['ffmpeg', 'ffprobe'])).capabilities.media, true);
});

test('managed runtime falls back to verified system ffmpeg/ffprobe and supports hot recheck via /motion-api/runtime', { skip: process.platform === 'win32' }, async t => {
  const { directory, root, assets } = await fixture(t);
  const binDir = path.join(directory, 'sys-bin');
  await mkdir(binDir, { recursive: true });
  for (const tool of ['ffmpeg', 'ffprobe']) {
    const target = path.join(binDir, tool);
    await writeFile(target, '#!/bin/sh\necho system-tool\n');
    await chmod(target, 0o755);
  }
  const origPath = process.env.PATH;
  const origSkipCommon = process.env.OPENMOTION_SKIP_COMMON_BIN_DIRS;
  process.env.PATH = binDir;
  process.env.OPENMOTION_SKIP_COMMON_BIN_DIRS = '1';
  resetNativeRuntimeCachesForTest();
  t.after(() => {
    if (origPath === undefined) delete process.env.PATH; else process.env.PATH = origPath;
    if (origSkipCommon === undefined) delete process.env.OPENMOTION_SKIP_COMMON_BIN_DIRS;
    else process.env.OPENMOTION_SKIP_COMMON_BIN_DIRS = origSkipCommon;
    resetNativeRuntimeCachesForTest();
  });

  // Mark managed ffmpeg as failed, yet verified system ffmpeg+ffprobe satisfies media capability immediately.
  const native = await nativeConfiguration(root);
  await mkdir(native.cache, { recursive: true });
  await writeJSON(path.join(native.cache, 'ffmpeg-' + assets.ffmpeg.sha256 + '.status.json'), {
    pid: 2147483647, stage: 'failed', errorCode: 'download', error: 'offline', retryable: false, nextRetryAt: null,
  });
  const status = await nativeRuntimeStatus(root, ['ffmpeg', 'ffprobe']);
  assert.equal(status.capabilities.media, true);
  assert.equal(status.mediaSource, 'system');
  // Auto-managed renderer env vars must point to the verified system binaries while managed media is unready.
  assert.equal(process.env.HYPERFRAMES_FFMPEG_PATH, path.join(binDir, 'ffmpeg'));
  assert.equal(process.env.HYPERFRAMES_FFPROBE_PATH, path.join(binDir, 'ffprobe'));
  await requireNativeRuntime(root, 'media', { waitMs: 0 });

  // Remove system tools and verify POST /motion-api/runtime { recheck: true } hot-clears probe cache.
  await rm(path.join(binDir, 'ffprobe'), { force: true });
  const store = new WorkspaceStore(path.join(directory, 'data-recheck'));
  const request = transport(store, { nativeRoot: root, runtimeRoot: root, studio: { alive: () => true } as any });
  const res = await request('/motion-api/runtime', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ recheck: true }),
  });
  assert.equal(res.status, 200);
  const updated = await res.json();
  assert.equal(updated.capabilities.media, false);
  assert.equal(process.env.HYPERFRAMES_FFMPEG_PATH, native.paths.HYPERFRAMES_FFMPEG_PATH);
  assert.equal(process.env.HYPERFRAMES_FFPROBE_PATH, native.paths.HYPERFRAMES_FFPROBE_PATH);
  clearNativeRuntimeProbeCache();
});

test('Desktop mode activates managed configuration from runtime-lock.json without .npm-install.json', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'motion-desktop-managed-'));
  const origDesktop = process.env.APP_DESKTOP_APP;
  const origCache = process.env.MOTION_DESKTOP_NATIVE_CACHE_DIR;
  t.after(async () => {
    if (origDesktop === undefined) delete process.env.APP_DESKTOP_APP; else process.env.APP_DESKTOP_APP = origDesktop;
    if (origCache === undefined) delete process.env.MOTION_DESKTOP_NATIVE_CACHE_DIR; else process.env.MOTION_DESKTOP_NATIVE_CACHE_DIR = origCache;
    await rm(directory, { recursive: true, force: true });
  });

  const root = path.join(directory, 'app');
  await mkdir(path.join(root, 'scripts'), { recursive: true });
  await writeJSON(path.join(root, 'scripts/runtime-lock.json'), {
    targets: {
      fixture: {
        platform: process.platform,
        arch: process.arch,
        browser: { url: 'https://example.invalid/browser.zip', sha256: '1'.repeat(64), executable: 'browser' },
        ffmpeg: { url: 'https://example.invalid/ffmpeg.zip', sha256: '2'.repeat(64), executable: 'ffmpeg' },
        ffprobe: { url: 'https://example.invalid/ffprobe.zip', sha256: '3'.repeat(64), executable: 'ffprobe' },
      },
    },
  });
  process.env.APP_DESKTOP_APP = '1';
  process.env.MOTION_DESKTOP_NATIVE_CACHE_DIR = path.join(directory, 'desktop-cache');

  const native = await nativeConfiguration(root);
  assert(native);
  assert.equal(native.managedOrigin, 'desktop');
  assert.equal(native.config.cacheDirectory, path.join(directory, 'desktop-cache'));
});

test('claimed auto-retries preserve attempt count and stop retrying repeated integrity failures', { skip: process.platform === 'win32', timeout: 20_000 }, async t => {
  const { directory, root, assets } = await fixture(t);
  const native = await nativeConfiguration(root);
  assert(native);
  // Corrupt the local archive so checksum verification always fails with errorCode='integrity'.
  await writeFile(new URL(assets.ffmpeg.url), 'corrupted-archive');

  await assert.rejects(ensureNativeRuntime(root, ['ffmpeg']), /SHA256/);
  const statusPath = path.join(native.cache, 'ffmpeg-' + assets.ffmpeg.sha256 + '.status.json');
  const firstFailure = JSON.parse(await readFile(statusPath, 'utf8'));
  assert.equal(firstFailure.stage, 'failed');
  assert.equal(firstFailure.errorCode, 'integrity');
  assert.equal(firstFailure.attempts, 1);
  assert.equal(firstFailure.retryable, true);
  assert.equal(typeof firstFailure.nextRetryAt, 'number');

  // Make the first failure due for automatic retry, then let startNativePreparation claim and spawn the worker.
  await writeJSON(statusPath, { ...firstFailure, nextRetryAt: Date.now() - 1_000 });
  const beforeSecond = Date.now();
  await startNativePreparation(root, false, ['ffmpeg']);

  let secondFailure: any = null;
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const current = JSON.parse(await readFile(statusPath, 'utf8'));
    if (current.stage === 'failed' && current.failedAt >= beforeSecond) {
      secondFailure = current;
      break;
    }
    await delay(25);
  }
  assert(secondFailure, 'Expected auto-retried detached worker to record a second failure');
  assert.equal(secondFailure.errorCode, 'integrity');
  assert.equal(secondFailure.attempts, 2);
  assert.equal(secondFailure.retryable, false);
  assert.equal(secondFailure.nextRetryAt, null);
});

test('requireNativeRuntime honors retryScope and caches negative system media discovery until cleared', { skip: process.platform === 'win32' }, async t => {
  const { directory, root, assets } = await fixture(t);
  const binDir = path.join(directory, 'empty-bin');
  await mkdir(binDir, { recursive: true });
  const origPath = process.env.PATH;
  const origSkipCommon = process.env.OPENMOTION_SKIP_COMMON_BIN_DIRS;
  process.env.PATH = binDir;
  process.env.OPENMOTION_SKIP_COMMON_BIN_DIRS = '1';
  resetNativeRuntimeCachesForTest();
  t.after(() => {
    if (origPath === undefined) delete process.env.PATH; else process.env.PATH = origPath;
    if (origSkipCommon === undefined) delete process.env.OPENMOTION_SKIP_COMMON_BIN_DIRS;
    else process.env.OPENMOTION_SKIP_COMMON_BIN_DIRS = origSkipCommon;
    resetNativeRuntimeCachesForTest();
  });

  const native = await nativeConfiguration(root);
  await mkdir(native.cache, { recursive: true });
  // Hold both managed tools unavailable so the gate exercises system discovery throughout.
  for (const tool of ['ffmpeg', 'ffprobe']) {
    await writeJSON(path.join(native.cache, tool + '-' + assets[tool].sha256 + '.status.json'), {
      stage: 'failed', errorCode: 'platform', retryable: false, nextRetryAt: null,
    });
  }

  // Default retryScope is 'same_request' for pre-mutation/import gates; post-enqueue workers opt into 'new_request'.
  await assert.rejects(
    requireNativeRuntime(root, 'media', { waitMs: 0 }),
    (err: any) => err?.code === 'NATIVE_RUNTIME_NOT_READY' && /same requestId/.test(err.message) && !/new requestId/.test(err.message),
  );
  await assert.rejects(
    requireNativeRuntime(root, 'media', { waitMs: 0, retryScope: 'new_request' }),
    (err: any) => err?.code === 'NATIVE_RUNTIME_NOT_READY' && /new requestId/.test(err.message) && !/same requestId/.test(err.message),
  );

  await assert.rejects(readFile(path.join(native.cache, 'preparation.log')), { code: 'ENOENT' });

  // Installing tools on PATH stays hidden behind the negative cache until explicit recheck clears it.
  for (const tool of ['ffmpeg', 'ffprobe']) {
    const target = path.join(binDir, tool);
    await writeFile(target, '#!/bin/sh\necho system-tool\n');
    await chmod(target, 0o755);
  }
  const cachedMiss = await nativeRuntimeStatus(root, ['ffmpeg', 'ffprobe']);
  assert.equal(cachedMiss.capabilities.media, false);

  clearNativeRuntimeProbeCache();
  const recovered = await nativeRuntimeStatus(root, ['ffmpeg', 'ffprobe']);
  assert.equal(recovered.capabilities.media, true);
  assert.equal(recovered.mediaSource, 'system');
});

test('legacy failed status without nextRetryAt/retryable migrates on upgrade and auto-recovers', { skip: process.platform === 'win32', timeout: 20_000 }, async t => {
  const { root, assets } = await fixture(t);
  const native = await nativeConfiguration(root);
  assert(native);
  await mkdir(native.cache, { recursive: true });

  // Simulate a pre-upgrade failed/download status file with no retryable or nextRetryAt fields.
  const ffmpegStatusPath = path.join(native.cache, 'ffmpeg-' + assets.ffmpeg.sha256 + '.status.json');
  await writeJSON(ffmpegStatusPath, {
    pid: 2147483647,
    stage: 'failed',
    errorCode: 'download',
    error: 'legacy network error',
    updatedAt: Date.now() - 120_000,
  });
  // Simulate a single-attempt permission failure persisted with explicit retryable=false by earlier builds.
  const ffprobeStatusPath = path.join(native.cache, 'ffprobe-' + assets.ffprobe.sha256 + '.status.json');
  await writeJSON(ffprobeStatusPath, {
    pid: 2147483647,
    stage: 'failed',
    errorCode: 'permission',
    error: 'EPERM: operation not permitted, rename',
    failedAt: Date.now() - 120_000,
    attempts: 1,
    retryable: false,
    nextRetryAt: null,
    updatedAt: Date.now() - 120_000,
  });
  // Legacy permanent platform failure stays non-retryable.
  const browserStatusPath = path.join(native.cache, 'browser-' + assets.browser.sha256 + '.status.json');
  await writeJSON(browserStatusPath, {
    pid: 2147483647,
    stage: 'failed',
    errorCode: 'platform',
    error: 'Pinned browser runtime requires Windows 11 or later',
    updatedAt: Date.now() - 120_000,
  });

  const before = await nativeRuntimeStatus(root, ['ffmpeg', 'ffprobe', 'browser']);
  const ffmpegBefore = before.components.find((c: any) => c.id === 'ffmpeg');
  const ffprobeBefore = before.components.find((c: any) => c.id === 'ffprobe');
  const browserBefore = before.components.find((c: any) => c.id === 'browser');
  assert.equal(ffmpegBefore?.stage, 'failed');
  assert.equal(ffmpegBefore?.retryable, true);
  assert.equal(typeof ffmpegBefore?.nextRetryAt, 'number');
  assert(ffmpegBefore.nextRetryAt <= Date.now());
  assert.equal(ffprobeBefore?.stage, 'failed');
  assert.equal(ffprobeBefore?.retryable, true);
  assert.equal(typeof ffprobeBefore?.nextRetryAt, 'number');
  assert(ffprobeBefore.nextRetryAt <= Date.now());
  assert.equal(browserBefore?.stage, 'failed');
  assert.equal(browserBefore?.retryable, false);
  assert.equal(browserBefore?.nextRetryAt, null);

  // Calling startNativePreparation without manual retry=true must auto-claim and recover both legacy failed/download
  // and one-shot failed/permission states.
  await startNativePreparation(root, false, ['ffmpeg', 'ffprobe']);
  const deadline = Date.now() + 10_000;
  let recovered = false;
  while (Date.now() < deadline) {
    const status = await nativeRuntimeStatus(root, ['ffmpeg', 'ffprobe']);
    const readyFfmpeg = status.components.find((c: any) => c.id === 'ffmpeg')?.stage === 'ready';
    const readyFfprobe = status.components.find((c: any) => c.id === 'ffprobe')?.stage === 'ready';
    if (readyFfmpeg && readyFfprobe) {
      recovered = true;
      break;
    }
    await delay(25);
  }
  assert.equal(recovered, true, 'Expected legacy failed/download and one-shot permission states to auto-recover without manual retry');

  // Exhausted second-attempt permission failure (attempts >= 2) must remain non-retryable.
  await writeJSON(browserStatusPath, {
    pid: 2147483647,
    stage: 'failed',
    errorCode: 'permission',
    error: 'EACCES: persistent directory denial',
    failedAt: Date.now() - 120_000,
    attempts: 2,
    retryable: false,
    nextRetryAt: null,
    updatedAt: Date.now() - 120_000,
  });
  const afterExhausted = await nativeRuntimeStatus(root, ['browser']);
  const browserExhausted = afterExhausted.components.find((c: any) => c.id === 'browser');
  assert.equal(browserExhausted?.retryable, false);
  assert.equal(browserExhausted?.nextRetryAt, null);
});

test('renameWithRetry and removeWithRetry recover from transient Windows EPERM/EBUSY/EACCES locks', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'motion-fs-retry-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const src = path.join(dir, 'temp-dir');
  const dst = path.join(dir, 'final-dir');
  await mkdir(src, { recursive: true });
  await writeFile(path.join(src, 'marker.txt'), 'ok');

  let renameCalls = 0;
  await renameWithRetry(src, dst, {
    delaysMs: [1, 1, 1, 1],
    renameFn: async (from, to) => {
      renameCalls++;
      if (renameCalls === 1) throw Object.assign(new Error('transient EPERM'), { code: 'EPERM' });
      if (renameCalls === 2) throw Object.assign(new Error('transient EBUSY'), { code: 'EBUSY' });
      if (renameCalls === 3) throw Object.assign(new Error('transient EACCES'), { code: 'EACCES' });
      const { rename: realRename } = await import('node:fs/promises');
      return await realRename(from, to);
    },
  });
  assert.equal(renameCalls, 4);
  assert.equal(await readFile(path.join(dst, 'marker.txt'), 'utf8'), 'ok');

  // Non-lock errors fail immediately without retrying.
  let nonLockCalls = 0;
  await assert.rejects(
    removeWithRetry(dst, {
      delaysMs: [1, 1, 1],
      rmFn: async () => {
        nonLockCalls++;
        throw Object.assign(new Error('invalid path'), { code: 'EINVAL' });
      },
    }),
    (err: any) => err?.code === 'EINVAL',
  );
  assert.equal(nonLockCalls, 1);
});

test('download handles ignored Range (200), HTTP 416, malformed 206, stale partial SHA256 mismatch, and mirror partial cleanup', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'motion-dl-edges-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const payload = Buffer.from('0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ');
  const expectedFile = path.join(dir, 'expected.bin');
  await writeFile(expectedFile, payload);
  const expectedHash = await sha256(expectedFile);
  const origFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = origFetch; });

  // 1. Server ignores Range header and returns 200 full body over existing .part.
  const out1 = path.join(dir, 'case-200.tar.gz');
  await writeFile(out1 + '.part', payload.subarray(0, 10));
  globalThis.fetch = (async () => new Response(payload, { status: 200, headers: { 'content-length': String(payload.length) } })) as typeof fetch;
  await download({ url: 'https://primary.example/a.tar.gz', sha256: expectedHash }, out1);
  assert.equal(await sha256(out1), expectedHash);

  // 2. HTTP 416 clears stale oversized .part and retries cleanly from byte 0.
  const out2 = path.join(dir, 'case-416.tar.gz');
  await writeFile(out2 + '.part', Buffer.alloc(payload.length + 16, 0x41));
  let calls2 = 0;
  globalThis.fetch = (async (_url, init) => {
    calls2++;
    if (calls2 === 1) {
      assert.ok((init?.headers as Record<string, string>)?.Range);
      return new Response('Range Not Satisfiable', { status: 416 });
    }
    assert.equal((init?.headers as Record<string, string>)?.Range, undefined);
    return new Response(payload, { status: 200, headers: { 'content-length': String(payload.length) } });
  }) as typeof fetch;
  await download({ url: 'https://primary.example/b.tar.gz', sha256: expectedHash }, out2);
  assert.equal(calls2, 2);
  assert.equal(await sha256(out2), expectedHash);

  // 3. Malformed 206 Content-Range (wrong start offset) discards .part and retries cleanly.
  const out3 = path.join(dir, 'case-bad-206.tar.gz');
  await writeFile(out3 + '.part', payload.subarray(0, 12));
  let calls3 = 0;
  globalThis.fetch = (async () => {
    calls3++;
    if (calls3 === 1) {
      return new Response(payload.subarray(0, 20), { status: 206, headers: { 'content-range': `bytes 0-19/${payload.length}` } });
    }
    return new Response(payload, { status: 200, headers: { 'content-length': String(payload.length) } });
  }) as typeof fetch;
  await download({ url: 'https://primary.example/c.tar.gz', sha256: expectedHash }, out3);
  assert.equal(calls3, 2);
  assert.equal(await sha256(out3), expectedHash);

  // 4. Stale corrupted .part produces SHA256 mismatch on 206 resume -> clears .part and recovers on next attempt.
  const out4 = path.join(dir, 'case-stale-part.tar.gz');
  await writeFile(out4 + '.part', Buffer.alloc(10, 0x78));
  let calls4 = 0;
  globalThis.fetch = (async () => {
    calls4++;
    if (calls4 === 1) {
      return new Response(payload.subarray(10), { status: 206, headers: { 'content-range': `bytes 10-${payload.length - 1}/${payload.length}` } });
    }
    return new Response(payload, { status: 200, headers: { 'content-length': String(payload.length) } });
  }) as typeof fetch;
  await download({ url: 'https://primary.example/d.tar.gz', sha256: expectedHash }, out4);
  assert.equal(calls4, 2);
  assert.equal(await sha256(out4), expectedHash);

  // 5. Broken mirror leaves partial bytes -> switching to primary URL clears .part and sends no Range header.
  const out5 = path.join(dir, 'case-mirror-clean.tar.gz');
  let sawPrimary = false;
  globalThis.fetch = (async (input, init) => {
    const href = String(input);
    if (href.startsWith('https://mirror.example/')) {
      // Simulate corrupted partial bytes left behind before permanent 403/failure on mirror.
      await writeFile(out5 + '.part', Buffer.from('garbage-from-mirror'));
      return new Response('Forbidden', { status: 403 });
    }
    sawPrimary = true;
    assert.equal((init?.headers as Record<string, string>)?.Range, undefined);
    return new Response(payload, { status: 200, headers: { 'content-length': String(payload.length) } });
  }) as typeof fetch;
  await download({
    url: 'https://primary.example/e.tar.gz',
    mirrors: ['https://mirror.example/e.tar.gz'],
    sha256: expectedHash,
  }, out5);
  assert.equal(sawPrimary, true);
  assert.equal(await sha256(out5), expectedHash);
});
