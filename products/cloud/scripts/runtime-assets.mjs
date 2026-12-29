import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, constants } from 'node:fs';
import { access, copyFile, link, mkdir, open, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const TRANSIENT_FS_LOCK_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const DEFAULT_FS_RETRY_DELAYS_MS = [100, 200, 400, 800, 1500, 2500];
export const ATOMIC_FILE_RENAME_DELAYS_MS = [15, 30, 60, 120, 250, 500];

export function isTransientFsLockError(error) {
  return Boolean(error && typeof error === 'object' && TRANSIENT_FS_LOCK_CODES.has(error.code));
}

function fsRetryDelaysMs(customDelays) {
  if (Array.isArray(customDelays) && customDelays.length > 0) return customDelays;
  const baseOverride = Number(process.env.OPENMOTION_FS_RETRY_BASE_MS);
  if (Number.isFinite(baseOverride) && baseOverride > 0) {
    const scale = baseOverride / DEFAULT_FS_RETRY_DELAYS_MS[0];
    return DEFAULT_FS_RETRY_DELAYS_MS.map(ms => Math.max(1, Math.round(ms * scale)));
  }
  return DEFAULT_FS_RETRY_DELAYS_MS;
}

/**
 * Retry transient filesystem lock errors (Windows AV/indexer/handle release after executing freshly
 * extracted binaries commonly surfaces EPERM/EBUSY/EACCES on rename or rm).
 */
export async function retryFsOperation(operation, options = {}) {
  const delays = fsRetryDelaysMs(options.delaysMs);
  let attempt = 0;
  while (true) {
    try {
      return await operation();
    } catch (error) {
      if (!isTransientFsLockError(error) || attempt >= delays.length) throw error;
      const waitMs = delays[attempt++];
      await new Promise(resolve => setTimeout(resolve, waitMs));
    }
  }
}

export async function removeWithRetry(target, options = {}) {
  const rmFn = options.rmFn ?? rm;
  await retryFsOperation(() => rmFn(target, { recursive: true, force: true }), options);
}

export async function renameWithRetry(from, to, options = {}) {
  const renameFn = options.renameFn ?? rename;
  await retryFsOperation(() => renameFn(from, to), options);
}

export async function sha256(filename) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filename)) hash.update(chunk);
  return hash.digest('hex');
}

function mirrorUrlsFor(asset) {
  const candidates = [];
  const seen = new Set();
  const add = raw => {
    if (typeof raw !== 'string' || !raw.trim()) return;
    const parsed = new URL(raw.trim());
    assert(parsed.protocol === 'https:', 'Require HTTPS runtime asset URL');
    if (!seen.has(parsed.href)) {
      seen.add(parsed.href);
      candidates.push(parsed.href);
    }
  };
  const mirrorOrigin = process.env.OPENMOTION_RUNTIME_MIRROR_ORIGIN?.trim();
  if (mirrorOrigin) {
    const base = new URL(mirrorOrigin.endsWith('/') ? mirrorOrigin : mirrorOrigin + '/');
    assert(base.protocol === 'https:', 'OPENMOTION_RUNTIME_MIRROR_ORIGIN must use HTTPS');
    const primary = new URL(asset.url);
    const leaf = typeof asset.filename === 'string' && asset.filename && !/[\\/\x00-\x1f]/.test(asset.filename)
      ? asset.filename
      : `${asset.sha256}${primary.pathname.endsWith('.zip') ? '.zip' : '.tar.gz'}`;
    add(new URL(leaf, base).href);
  }
  if (Array.isArray(asset.mirrors)) {
    for (const mirror of asset.mirrors) add(mirror);
  }
  add(asset.url);
  return candidates;
}

function isTransientDownloadError(error) {
  return error?.name === 'TimeoutError'
    || error?.name === 'TypeError'
    || ['ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN'].includes(error?.cause?.code)
    || error?.retryable === true;
}

export async function download(asset, filename, progress = async () => {}) {
  assert(/^[a-f0-9]{64}$/.test(asset.sha256), 'Require HTTPS and a pinned SHA256');
  const urls = mirrorUrlsFor(asset);
  try { if (await sha256(filename) === asset.sha256) return; } catch (error) { if (error.code !== 'ENOENT') throw error; }
  await mkdir(path.dirname(filename), { recursive: true });
  const maxAttempts = 3;
  let lastError;
  for (let urlIndex = 0; urlIndex < urls.length; urlIndex++) {
    const candidateUrl = urls[urlIndex];
    // Clear any leftover partial file when switching mirrors so fragments from one mirror never poison another.
    if (urlIndex > 0) {
      await removeWithRetry(filename + '.part').catch(() => {});
    }
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        await downloadAttempt({ ...asset, url: candidateUrl }, filename, progress, attempt, maxAttempts);
        return;
      } catch (error) {
        lastError = error;
        const transient = isTransientDownloadError(error);
        if (!transient) {
          // Permanent failure on a mirror can still fall through to the next configured URL;
          // permanent failure on the last URL terminates immediately.
          if (urlIndex + 1 < urls.length) break;
          throw error;
        }
        if (attempt < maxAttempts) {
          await progress({ stage: 'waiting', attempt: attempt + 1, maxAttempts, receivedBytes: 0, totalBytes: undefined, downloadStartedAt: undefined });
          await new Promise(resolve => setTimeout(resolve, attempt * 1000));
        }
      }
    }
  }
  throw lastError;
}

async function downloadAttempt(asset, filename, progress, attempt, maxAttempts) {
  const url = new URL(asset.url), temporary = filename + '.part';
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new DOMException('Download made no progress for five minutes', 'TimeoutError')), 300_000);
  let removePartialOnExit = false;
  try {
    let existingBytes = 0;
    try {
      const partInfo = await stat(temporary);
      if (partInfo.isFile() && partInfo.size > 0) existingBytes = partInfo.size;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }

    let current = url, response;
    const signal = controller.signal;
    const headers = existingBytes > 0 ? { Range: `bytes=${existingBytes}-` } : undefined;
    await progress({ stage: 'downloading', attempt, maxAttempts, receivedBytes: existingBytes, totalBytes: undefined, downloadStartedAt: Date.now() });
    for (let redirects = 0; redirects <= 5; redirects++) {
      assert.equal(current.protocol, 'https:', 'Runtime redirects must use HTTPS');
      response = await fetch(current, { redirect: 'manual', signal, ...(headers ? { headers } : {}) });
      if (response.status < 300 || response.status > 399) break;
      const location = response.headers.get('location');
      await response.body?.cancel();
      assert(location && redirects < 5, 'Invalid or excessive runtime redirects');
      current = new URL(location, current);
    }
    if (response.status === 416 && existingBytes > 0) {
      await response.body?.cancel();
      removePartialOnExit = true;
      throw Object.assign(new Error(`Download ${url.hostname}${url.pathname}: HTTP 416`), { retryable: true });
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      const retryable = response.status === 408 || response.status === 429 || response.status >= 500;
      if (!retryable) removePartialOnExit = true;
      throw Object.assign(new Error(`Download ${url.hostname}${url.pathname}: HTTP ${response.status}`), { retryable });
    }
    let resumeOffset = 0;
    let totalBytes;
    const encoding = response.headers.get('content-encoding');
    if (response.status === 206) {
      const rangeHeader = response.headers.get('content-range') ?? '';
      const rangeMatch = rangeHeader.match(/^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i);
      const rangeStart = rangeMatch ? Number(rangeMatch[1]) : NaN;
      const rangeEnd = rangeMatch ? Number(rangeMatch[2]) : NaN;
      const rangeTotal = rangeMatch && rangeMatch[3] !== '*' ? Number(rangeMatch[3]) : undefined;
      const validRange = existingBytes > 0
        && Boolean(rangeMatch)
        && rangeStart === existingBytes
        && rangeEnd >= rangeStart
        && (rangeTotal === undefined || rangeEnd < rangeTotal);
      if (!validRange) {
        await response.body?.cancel();
        removePartialOnExit = true;
        throw Object.assign(new Error(`Download ${url.hostname}${url.pathname}: invalid HTTP 206 Content-Range`), { retryable: true });
      }
      resumeOffset = existingBytes;
      if (rangeTotal) totalBytes = rangeTotal;
    }
    if (totalBytes === undefined && (!encoding || encoding === 'identity')) {
      const contentLength = Number(response.headers.get('content-length')) || 0;
      if (contentLength > 0) totalBytes = resumeOffset + contentLength;
    }
    let receivedBytes = resumeOffset;
    async function* measured(source) {
      for await (const chunk of source) {
        timeout.refresh();
        receivedBytes += chunk.length;
        await progress({ stage: 'downloading', receivedBytes, totalBytes });
        yield chunk;
      }
    }
    const writeStream = createWriteStream(temporary, resumeOffset > 0 ? { flags: 'a' } : undefined);
    await pipeline(Readable.fromWeb(response.body), measured, writeStream);
    clearTimeout(timeout);
    await progress({ stage: 'verifying' });
    const actualHash = await sha256(temporary);
    if (actualHash !== asset.sha256) {
      removePartialOnExit = true;
      // A stale or modified partial file can cause a SHA256 mismatch on resume; discard .part and retry cleanly from byte 0.
      if (resumeOffset > 0 && attempt < maxAttempts) {
        throw Object.assign(new Error(`SHA256 mismatch after resume: ${url.pathname}`), { retryable: true });
      }
      assert.equal(actualHash, asset.sha256, `SHA256 mismatch: ${url.pathname}`);
    }
    await renameWithRetry(temporary, filename);
  } catch (error) {
    const finalError = controller.signal.aborted ? controller.signal.reason : error;
    if (!isTransientDownloadError(finalError)) removePartialOnExit = true;
    throw finalError;
  } finally {
    clearTimeout(timeout);
    if (removePartialOnExit) await rm(temporary, { force: true });
  }
}

export async function runFile(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const { timeout = 300_000, killSignal = 'SIGTERM', maxStdout = 4 * 1024 * 1024, ...spawnOptions } = options;
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, killSignal, ...spawnOptions });
    let stdout = '', stderr = '', settled = false;
    const stdoutChunks = [];
    let stdoutBytes = 0;
    const finish = (error, output) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      error ? reject(error) : resolve(output);
    };
    // Own and clear the deadline on every terminal path, including a failed spawn.
    const timer = timeout > 0 ? setTimeout(() => {
      child.kill(killSignal);
      finish(Object.assign(new Error(`${command} timed out after ${timeout}ms`), { code: 'ETIMEDOUT' }));
    }, timeout) : undefined;
    timer?.unref();
    child.stdout?.on('data', chunk => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      if (stdoutBytes + buf.length <= maxStdout) {
        stdoutChunks.push(buf);
        stdoutBytes += buf.length;
      } else {
        const merged = Buffer.concat([...stdoutChunks, buf]);
        const sliced = merged.subarray(Math.max(0, merged.length - maxStdout));
        stdoutChunks.length = 0;
        stdoutChunks.push(sliced);
        stdoutBytes = sliced.length;
      }
    });
    child.stderr?.on('data', chunk => { stderr = (stderr + chunk).slice(-16000); });
    child.once('error', error => {
      if (error.code === 'ENOENT') error.message = `HOST_CLI_NOT_FOUND: ${command}. Install this CLI or pass its executable/JavaScript entry path. ${error.message}`;
      finish(error);
    });
    child.once('close', code => {
      stdout = Buffer.concat(stdoutChunks).toString('utf8');
      return code === 0 ? finish(null, stdout) : finish(new Error(`${command} exited ${code}: ${stderr || stdout}`));
    });
  });
}

export function relativePath(root, filename) {
  assert(typeof filename === 'string' && filename && !/[\\\x00-\x1f]/.test(filename) && !filename.startsWith('/') && !/^[a-z]:/i.test(filename)
    && !filename.split('/').includes('..'), 'Unsafe archive path: ' + filename);
  return path.join(root, filename);
}

export async function canonical(directory) {
  const normalized = path.resolve(directory);
  try { return await realpath(normalized); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return path.join(await canonical(path.dirname(normalized)), path.basename(normalized));
  }
}

export async function withLock(filename, work) {
  // shortcut: a killed installer leaves its PID lock; verify the process exited before removing it.
  await mkdir(path.dirname(filename), { recursive: true });
  let handle;
  try { handle = await open(filename, 'wx', 0o600); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw new Error(`Another OpenMotion install is using ${filename}. Retry after it finishes; after a crash confirm its PID has exited before removing this lock.`);
  }
  try { await handle.writeFile(String(process.pid)); return await work(); }
  finally { await handle.close(); await rm(filename, { force: true }); }
}

export function processAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error.code !== 'ESRCH'; }
}

// Native caches are shared by installers and running apps; contenders join the owner.
export async function withCacheLock(filename, work) {
  await mkdir(path.dirname(filename), { recursive: true });
  const token = randomUUID(), candidate = filename + '.' + token;
  await writeFile(candidate, JSON.stringify({ pid: process.pid, token }), { mode: 0o600 });
  const deadline = Date.now() + 15 * 60_000;
  try {
    for (;;) {
      try { await link(candidate, filename); break; }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
      const owner = await readJSON(filename);
      const pid = typeof owner === 'number' ? owner : owner?.pid;
      if (pid && !processAlive(pid)) {
        await withCacheLock(filename + '.reclaim', async () => {
          if (JSON.stringify(await readJSON(filename)) === JSON.stringify(owner)) await rm(filename, { force: true });
        });
      }
      if (Date.now() > deadline) throw new Error('Timed out waiting for native preparation; no live download lock was removed.');
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    try { return await work(); }
    finally { if ((await readJSON(filename))?.token === token) await rm(filename, { force: true }); }
  } finally { await rm(candidate, { force: true }); }
}

export async function obtainAsset(asset, filename, allowLocal = false, progress) {
  return withCacheLock(filename + '.lock', () => obtainLockedAsset(asset, filename, allowLocal, progress));
}
async function obtainLockedAsset(asset, filename, allowLocal, progress) {
  assert(/^[a-f0-9]{64}$/.test(asset.sha256), 'Require a pinned SHA256');
  const url = new URL(asset.url);
  if (url.protocol !== 'file:') return download(asset, filename, progress);
  assert(allowLocal, 'Local assets require an explicitly supplied local manifest');
  if (await sha256(filename).catch(error => { if (error.code !== 'ENOENT') throw error; }) === asset.sha256) return;
  await mkdir(path.dirname(filename), { recursive: true });
  const temporary = filename + '.' + randomUUID() + '.part';
  try {
    await copyFile(fileURLToPath(url), temporary);
    assert.equal(await sha256(temporary), asset.sha256, 'SHA256 mismatch: local asset');
    await renameWithRetry(temporary, filename);
  } finally { await rm(temporary, { force: true }); }
}

export async function extractArchive(filename, directory) {
  const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar';
  const entries = await runFile(tar, ['-tf', filename]);
  for (const entry of entries.split(/\r?\n/).filter(Boolean)) relativePath(directory, entry);
  await mkdir(directory, { recursive: true });
  await runFile(tar, ['-xf', filename, '-C', directory]);
}

export async function writeJSON(filename, value) {
  return writeAtomic(filename, JSON.stringify(value, null, 2) + '\n');
}

export async function writeAtomic(filename, value) {
  const temporary = filename + '.' + randomUUID() + '.tmp';
  try { await writeFile(temporary, value, { mode: 0o600 }); await renameWithRetry(temporary, filename, { delaysMs: ATOMIC_FILE_RENAME_DELAYS_MS }); }
  finally { await rm(temporary, { force: true }); }
}

export async function readJSON(filename) {
  try { return JSON.parse(await readFile(filename, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

export async function readJSONSafe(filename) {
  try { return JSON.parse(await readFile(filename, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return null;
    throw error;
  }
}

export async function executable(filename) { await access(filename, constants.X_OK); return filename; }

export function nativeComponents(info) { return info.media ? ['browser', 'media'] : ['browser', 'ffmpeg', 'ffprobe']; }
