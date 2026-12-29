import assert from 'node:assert/strict';
import { constants, realpathSync } from 'node:fs';
import { access, mkdir, mkdtemp, open, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { RuntimeEnv, runtimeEnv } from '../shared/runtime-env.ts';
import { executable, extractArchive, nativeComponents, obtainAsset, readJSON, readJSONSafe, relativePath, removeWithRetry, renameWithRetry, runFile, withCacheLock, writeJSON, processAlive } from './runtime-assets.mjs';

export function defaultInstallationHome(environment = 'prod') {
  const base = process.platform === 'win32' ? process.env.LOCALAPPDATA || os.homedir() : path.join(os.homedir(), '.local/share');
  return path.join(base, environment === 'dev' ? 'openmotion-dev' : 'openmotion');
}

export const nativeCacheDirectory = home => path.join(home, 'cache/native');

const autoManagedEnvPaths = new Map();
const SYSTEM_MEDIA_CACHE_TTL_MS = 5 * 60_000;
const SYSTEM_MEDIA_NEGATIVE_CACHE_TTL_MS = 15_000;
const systemMediaProbeCache = new Map();
const positiveSystemMediaCache = new Map();
const negativeSystemMediaCache = new Map();
const systemToolDiscoveryCache = new Map();
const inFlightMediaPairProbes = new Map();
const RETRYABLE_ERROR_CODES = new Set(['download', 'timeout', 'checking', 'execution', 'integrity', 'permission']);
const DEFAULT_BACKOFF_STEPS_MS = [60_000, 300_000, 1_800_000, 7_200_000, 21_600_000];

export function clearNativeRuntimeProbeCache() {
  systemMediaProbeCache.clear();
  positiveSystemMediaCache.clear();
  negativeSystemMediaCache.clear();
  systemToolDiscoveryCache.clear();
  inFlightMediaPairProbes.clear();
}

export function resetNativeRuntimeCachesForTest() {
  autoManagedEnvPaths.clear();
  systemMediaProbeCache.clear();
  positiveSystemMediaCache.clear();
  negativeSystemMediaCache.clear();
  systemToolDiscoveryCache.clear();
  inFlightMediaPairProbes.clear();
}

export function isAutoManagedEnvPath(key, value) {
  return Boolean(value && autoManagedEnvPaths.get(key) === value);
}

export function commonSystemBinDirs(platform = process.platform, env = process.env, home = os.homedir()) {
  if (platform === 'darwin') {
    return ['/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin', path.join(home, '.local', 'bin')];
  }
  if (platform === 'win32') {
    const localAppData = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    const programFiles = env.ProgramFiles || 'C:\\Program Files';
    const programFilesX86 = env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const programData = env.ProgramData || 'C:\\ProgramData';
    return [
      path.join(localAppData, 'Microsoft', 'WinGet', 'Links'),
      path.join(home, 'scoop', 'shims'),
      path.join(programData, 'chocolatey', 'bin'),
      path.join(programFiles, 'ffmpeg', 'bin'),
      path.join(programFilesX86, 'ffmpeg', 'bin'),
      path.join(localAppData, 'ffmpeg', 'bin'),
    ];
  }
  return ['/usr/local/bin', '/usr/bin', path.join(home, '.local', 'bin')];
}

async function isExecutableFile(candidate) {
  try {
    const info = await stat(candidate);
    if (!info.isFile()) return false;
    if (process.platform !== 'win32') await access(candidate, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function discoverWinGetFfmpegDirs(env = process.env, home = os.homedir()) {
  if (process.platform !== 'win32') return [];
  const localAppData = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const packagesDir = path.join(localAppData, 'Microsoft', 'WinGet', 'Packages');
  const results = [];
  try {
    const entries = await readdir(packagesDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || !/ffmpeg/i.test(entry.name)) continue;
      const pkgDir = path.join(packagesDir, entry.name);
      results.push(pkgDir, path.join(pkgDir, 'bin'));
      try {
        const sub = await readdir(pkgDir, { withFileTypes: true });
        for (const child of sub) {
          if (child.isDirectory()) {
            results.push(path.join(pkgDir, child.name, 'bin'));
          }
        }
      } catch {
        // Ignore unreadable subdirectory.
      }
    }
  } catch {
    // WinGet packages directory absent or unreadable.
  }
  return results;
}

export async function discoverSystemTool(name, options = {}) {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const includeCommonDirs = options.includeCommonDirs ?? (env.OPENMOTION_SKIP_COMMON_BIN_DIRS !== '1');
  const home = options.home ?? os.homedir();
  const discoveryKey = `${name}\0${platform}\0${env.PATH ?? ''}\0${includeCommonDirs}\0${home}`;
  const cachedDiscovery = systemToolDiscoveryCache.get(discoveryKey);
  if (cachedDiscovery && cachedDiscovery.expiresAt > Date.now()) {
    if (cachedDiscovery.value === null || await isExecutableFile(cachedDiscovery.value)) {
      return cachedDiscovery.value;
    }
    systemToolDiscoveryCache.delete(discoveryKey);
  }
  const pathDirs = (env.PATH ?? '').split(platform === 'win32' ? ';' : path.delimiter).filter(Boolean);
  const extraDirs = includeCommonDirs
    ? [...commonSystemBinDirs(platform, env, home), ...(platform === 'win32' ? await discoverWinGetFfmpegDirs(env, home) : [])]
    : [];
  const dirs = [];
  const seen = new Set();
  for (const dir of [...pathDirs, ...extraDirs]) {
    const key = platform === 'win32' ? dir.toLowerCase() : dir;
    if (!seen.has(key)) {
      seen.add(key);
      dirs.push(dir);
    }
  }
  const exts = platform === 'win32' && !path.extname(name)
    ? [...(env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean), '']
    : [''];
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, name + ext);
      if (await isExecutableFile(candidate)) {
        if (systemToolDiscoveryCache.size >= 32) systemToolDiscoveryCache.clear();
        systemToolDiscoveryCache.set(discoveryKey, { value: candidate, expiresAt: Date.now() + SYSTEM_MEDIA_CACHE_TTL_MS });
        return candidate;
      }
    }
  }
  if (systemToolDiscoveryCache.size >= 32) systemToolDiscoveryCache.clear();
  systemToolDiscoveryCache.set(discoveryKey, { value: null, expiresAt: Date.now() + SYSTEM_MEDIA_NEGATIVE_CACHE_TTL_MS });
  return null;
}

async function fingerprintFile(candidate) {
  try {
    const info = await stat(candidate);
    if (!info.isFile()) return null;
    return `${candidate}\0${info.size}\0${info.mtimeMs}`;
  } catch {
    return null;
  }
}

async function probeVerifiedMediaPair(ffmpeg, ffprobe) {
  if (!ffmpeg || !ffprobe) return false;
  const [fpFfmpeg, fpFfprobe] = await Promise.all([fingerprintFile(ffmpeg), fingerprintFile(ffprobe)]);
  const cacheKey = fpFfmpeg && fpFfprobe ? `${fpFfmpeg}\0${fpFfprobe}` : null;
  if (cacheKey) {
    const cachedUntil = systemMediaProbeCache.get(cacheKey);
    if (cachedUntil !== undefined && cachedUntil > Date.now()) return true;
    const existing = inFlightMediaPairProbes.get(cacheKey);
    if (existing) return await existing;
  }
  const run = (async () => {
    try {
      await Promise.all([
        runFile(ffmpeg, ['-version'], { timeout: 5000 }),
        runFile(ffprobe, ['-version'], { timeout: 5000 }),
      ]);
      if (cacheKey) {
        if (systemMediaProbeCache.size >= 16) systemMediaProbeCache.clear();
        systemMediaProbeCache.set(cacheKey, Date.now() + SYSTEM_MEDIA_CACHE_TTL_MS);
      }
      return true;
    } catch {
      return false;
    } finally {
      if (cacheKey && inFlightMediaPairProbes.get(cacheKey) === run) {
        inFlightMediaPairProbes.delete(cacheKey);
      }
    }
  })();
  if (cacheKey) inFlightMediaPairProbes.set(cacheKey, run);
  return await run;
}

export async function probeSystemMediaBinaries(options = {}) {
  const env = options.env ?? process.env;
  if (options.allowSystemFallback === false || env.OPENMOTION_DISABLE_SYSTEM_FFMPEG_FALLBACK === '1') {
    return { available: false };
  }
  const cacheKey = `${options.platform ?? process.platform}\0${env.PATH ?? ''}\0${env.OPENMOTION_SKIP_COMMON_BIN_DIRS ?? ''}\0${options.includeCommonDirs ?? ''}\0${options.home ?? os.homedir()}`;
  const cachedPositive = positiveSystemMediaCache.get(cacheKey);
  if (cachedPositive && cachedPositive.expiresAt > Date.now()) {
    return { available: true, ffmpeg: cachedPositive.ffmpeg, ffprobe: cachedPositive.ffprobe };
  }
  const negUntil = negativeSystemMediaCache.get(cacheKey);
  if (negUntil !== undefined && negUntil > Date.now()) {
    return { available: false };
  }
  const [ffmpeg, ffprobe] = await Promise.all([
    discoverSystemTool('ffmpeg', options),
    discoverSystemTool('ffprobe', options),
  ]);
  if (!ffmpeg || !ffprobe) {
    positiveSystemMediaCache.delete(cacheKey);
    if (negativeSystemMediaCache.size >= 16) negativeSystemMediaCache.clear();
    negativeSystemMediaCache.set(cacheKey, Date.now() + SYSTEM_MEDIA_NEGATIVE_CACHE_TTL_MS);
    return { available: false, ...(ffmpeg ? { ffmpeg } : {}), ...(ffprobe ? { ffprobe } : {}) };
  }
  const ok = await probeVerifiedMediaPair(ffmpeg, ffprobe);
  if (ok) {
    negativeSystemMediaCache.delete(cacheKey);
    if (positiveSystemMediaCache.size >= 16) positiveSystemMediaCache.clear();
    positiveSystemMediaCache.set(cacheKey, { ffmpeg, ffprobe, expiresAt: Date.now() + SYSTEM_MEDIA_CACHE_TTL_MS });
    return { available: true, ffmpeg, ffprobe };
  }
  positiveSystemMediaCache.delete(cacheKey);
  if (negativeSystemMediaCache.size >= 16) negativeSystemMediaCache.clear();
  negativeSystemMediaCache.set(cacheKey, Date.now() + SYSTEM_MEDIA_NEGATIVE_CACHE_TTL_MS);
  return { available: false };
}

function desktopManagedEnabled() {
  return runtimeEnv.raw('desktopApp') === '1' || process.env.OPENMOTION_MANAGED_RUNTIME === '1';
}

export async function nativeConfiguration(root) {
  const config = await readJSON(path.join(root, '.npm-install.json'));
  if (config) return configuration({ ...config, managedOrigin: config.managedOrigin ?? 'npm' });
  if (!desktopManagedEnabled()) return null;
  const runtime = await readJSONSafe(path.join(root, 'scripts/runtime-lock.json'));
  if (!runtime?.targets || typeof runtime.targets !== 'object') return null;
  const hasTarget = Object.values(runtime.targets).some(value => value?.platform === process.platform && value?.arch === process.arch);
  if (!hasTarget) return null;
  const cacheDirectory = process.env.MOTION_DESKTOP_NATIVE_CACHE_DIR?.trim() || nativeCacheDirectory(defaultInstallationHome());
  return configuration({ schemaVersion: 1, runtime, cacheDirectory, managedOrigin: 'desktop' });
}

function configuration(config) {
  assert.equal(config.schemaVersion, 1, 'Unsupported npm installation');
  const found = Object.entries(config.runtime.targets).find(([, value]) => value.platform === process.platform && value.arch === process.arch);
  assert(found, `No pinned native runtime for ${process.platform}-${process.arch}`);
  const [target, info] = found;
  assert(/^[a-z0-9-]+$/.test(target), 'Invalid native target');
  const components = nativeComponents(info);
  for (const component of components) assert(/^[a-f0-9]{64}$/.test(info[component]?.sha256), 'Require a pinned native SHA256');
  assert(path.isAbsolute(config.cacheDirectory), 'Native cache must be absolute');
  const cache = path.join(config.cacheDirectory, target), suffix = process.platform === 'win32' ? '.exe' : '';
  const media = info.media && relativePath(path.join(cache, 'media-' + info.media.sha256), info.media.directory);
  const mediaTool = name => media ? path.join(media, 'bin', name + suffix) : relativePath(path.join(cache, name + '-' + info[name].sha256), info[name].executable);
  const browser = relativePath(path.join(cache, 'browser-' + info.browser.sha256), info.browser.executable);
  return { config, info, cache, components, managedOrigin: config.managedOrigin ?? 'npm', paths: {
    HYPERFRAMES_FFMPEG_PATH: mediaTool('ffmpeg'),
    HYPERFRAMES_FFPROBE_PATH: mediaTool('ffprobe'),
    HYPERFRAMES_BROWSER_PATH: browser,
  } };
}

export async function configureNativeEnvironment(root) {
  const native = await nativeConfiguration(root);
  if (!native) {
    // Best-effort: an unreadable or unpinned source lock must keep system-tool fallback instead of blocking startup.
    await configureCachedSourceEnvironment(root).catch(error => console.error('Source native cache discovery was skipped: ' + error.message));
    return null;
  }
  const applyManagedEnv = (key, alias) => {
    const existing = process.env[key];
    if (existing && !isAutoManagedEnvPath(key, existing)) return;
    const aliasValue = process.env[alias];
    if (aliasValue) {
      process.env[key] = aliasValue;
      autoManagedEnvPaths.delete(key);
      return;
    }
    process.env[key] = native.paths[key];
    autoManagedEnvPaths.set(key, native.paths[key]);
  };
  applyManagedEnv('HYPERFRAMES_FFMPEG_PATH', 'FFMPEG_PATH');
  applyManagedEnv('HYPERFRAMES_FFPROBE_PATH', 'FFPROBE_PATH');
  applyManagedEnv('HYPERFRAMES_BROWSER_PATH', RuntimeEnv.nameOf('browserPath'));
  return native;
}

async function configureCachedSourceEnvironment(root) {
  const aliases = { HYPERFRAMES_FFMPEG_PATH: process.env.FFMPEG_PATH, HYPERFRAMES_FFPROBE_PATH: process.env.FFPROBE_PATH, HYPERFRAMES_BROWSER_PATH: runtimeEnv.get('browserPath') };
  for (const [key, value] of Object.entries(aliases)) {
    if (!process.env[key] && value) process.env[key] = value;
  }
  if (Object.keys(aliases).every(key => process.env[key])) return;
  const runtime = await readJSON(path.join(root, 'scripts/runtime-lock.json'));
  if (!runtime || !Object.values(runtime.targets).some(info => info.platform === process.platform && info.arch === process.arch)) return;
  // Reuse completed, pinned assets only. Source checkouts do not own these installations.
  for (const environment of ['prod', 'dev']) {
    const home = defaultInstallationHome(environment);
    for (const cacheDirectory of [nativeCacheDirectory(home), path.join(home, 'cache')]) {
      const cached = configuration({ schemaVersion: 1, runtime, cacheDirectory });
      for (const component of cached.components) {
        const keys = componentKeys[component].filter(key => !process.env[key]);
        if (!keys.length || !await ready(cached, component, false).catch(() => false)) continue;
        for (const key of keys) process.env[key] = cached.paths[key];
      }
    }
  }
}

const componentKeys = { browser: ['HYPERFRAMES_BROWSER_PATH'], media: ['HYPERFRAMES_FFMPEG_PATH', 'HYPERFRAMES_FFPROBE_PATH'], ffmpeg: ['HYPERFRAMES_FFMPEG_PATH'], ffprobe: ['HYPERFRAMES_FFPROBE_PATH'] };
const preparing = new Map();
const launching = new Map();
const location = (native, component) => path.join(native.cache, component + '-' + native.info[component].sha256);
const overridden = (native, key) => process.env[key] && process.env[key] !== native.paths[key] && !isAutoManagedEnvPath(key, process.env[key]);

function computeFailureBackoff(errorCode, attempts, now = Date.now()) {
  if (!RETRYABLE_ERROR_CODES.has(errorCode)) {
    return { retryable: false, nextRetryAt: null };
  }
  const baseOverride = Number(process.env.OPENMOTION_NATIVE_RETRY_BASE_MS);
  const scale = Number.isFinite(baseOverride) && baseOverride > 0 ? baseOverride / DEFAULT_BACKOFF_STEPS_MS[0] : 1;
  if (errorCode === 'integrity') {
    if (attempts > 1) return { retryable: false, nextRetryAt: null };
    return { retryable: true, nextRetryAt: now + Math.max(10, Math.round(3_600_000 * scale)) };
  }
  if (errorCode === 'permission') {
    // Allow one bounded auto-retry so transient Windows AV/handle locks recover from verified cache,
    // while genuine persistent ACL/read-only permission denials terminate after the second failure.
    if (attempts > 1) return { retryable: false, nextRetryAt: null };
    return { retryable: true, nextRetryAt: now + Math.max(10, Math.round(DEFAULT_BACKOFF_STEPS_MS[0] * scale)) };
  }
  const idx = Math.min(Math.max(0, attempts - 1), DEFAULT_BACKOFF_STEPS_MS.length - 1);
  const rawDelay = Math.max(10, Math.round(DEFAULT_BACKOFF_STEPS_MS[idx] * scale));
  const jitter = scale === 1 ? Math.round((Math.random() * 0.2 - 0.1) * rawDelay) : 0;
  return { retryable: true, nextRetryAt: now + Math.max(10, rawDelay + jitter) };
}

/**
 * Migrate legacy failed status files written before retryable/nextRetryAt existed—as well as
 * single-attempt permission failures persisted as retryable=false before Windows transient EPERM
 * rename recovery—so upgraded installations auto-recover without manual Retry.
 */
function normalizeFailedComponentState(state) {
  if (!state || state.stage !== 'failed') return state;
  const code = typeof state.errorCode === 'string' && state.errorCode ? state.errorCode : 'download';
  const attempts = Number.isFinite(state.attempts) && state.attempts > 0 ? state.attempts : 1;
  const isLegacyMissingMetadata = typeof state.retryable !== 'boolean' && state.nextRetryAt === undefined;
  const isLegacyOneShotPermission = code === 'permission' && attempts <= 1 && state.retryable === false && state.nextRetryAt === null;
  if (!isLegacyMissingMetadata && !isLegacyOneShotPermission) return state;
  const baselineTime = typeof state.failedAt === 'number'
    ? state.failedAt
    : (typeof state.updatedAt === 'number' ? state.updatedAt : 0);
  const { retryable, nextRetryAt } = computeFailureBackoff(code, attempts, baselineTime);
  return { ...state, attempts, retryable, nextRetryAt };
}

function isAutoRetryDue(component, now = Date.now()) {
  const normalized = normalizeFailedComponentState(component);
  return normalized?.stage === 'failed'
    && normalized.retryable !== false
    && typeof normalized.nextRetryAt === 'number'
    && now >= normalized.nextRetryAt;
}

async function ready(native, component, useOverrides = true) {
  const keys = componentKeys[component];
  const override = key => useOverrides && overridden(native, key);
  if (!keys.every(override) && (await readJSONSafe(path.join(location(native, component), 'ready.json')))?.sha256 !== native.info[component].sha256) return false;
  try {
    for (const key of keys) {
      await executable(override(key) ? process.env[key] : native.paths[key]);
      if (override(key)) await runFile(process.env[key], [key.includes('BROWSER') ? '--version' : '-version'], { timeout: 5000 });
    }
    return true;
  } catch { return false; }
}

export async function resolveEffectiveMediaBinaries(root, options = {}) {
  const env = options.env ?? process.env;
  const native = await nativeConfiguration(root).catch(() => null);
  const explicitFfmpeg = env.HYPERFRAMES_FFMPEG_PATH && (!native || env.HYPERFRAMES_FFMPEG_PATH !== native.paths.HYPERFRAMES_FFMPEG_PATH) && !isAutoManagedEnvPath('HYPERFRAMES_FFMPEG_PATH', env.HYPERFRAMES_FFMPEG_PATH)
    ? env.HYPERFRAMES_FFMPEG_PATH
    : env.FFMPEG_PATH || null;
  const explicitFfprobe = env.HYPERFRAMES_FFPROBE_PATH && (!native || env.HYPERFRAMES_FFPROBE_PATH !== native.paths.HYPERFRAMES_FFPROBE_PATH) && !isAutoManagedEnvPath('HYPERFRAMES_FFPROBE_PATH', env.HYPERFRAMES_FFPROBE_PATH)
    ? env.HYPERFRAMES_FFPROBE_PATH
    : env.FFPROBE_PATH || null;

  if (explicitFfmpeg || explicitFfprobe) {
    const ffmpeg = explicitFfmpeg || (native && await ready(native, native.info.media ? 'media' : 'ffmpeg', false) ? native.paths.HYPERFRAMES_FFMPEG_PATH : await discoverSystemTool('ffmpeg', options)) || 'ffmpeg';
    const ffprobe = explicitFfprobe || (native && await ready(native, native.info.media ? 'media' : 'ffprobe', false) ? native.paths.HYPERFRAMES_FFPROBE_PATH : await discoverSystemTool('ffprobe', options)) || 'ffprobe';
    return { ffmpeg, ffprobe, source: 'override', managed: Boolean(native) };
  }

  if (native) {
    const mediaIds = native.info.media ? ['media'] : ['ffmpeg', 'ffprobe'];
    const allReady = (await Promise.all(mediaIds.map(id => ready(native, id, false)))).every(Boolean);
    if (allReady) {
      return {
        ffmpeg: native.paths.HYPERFRAMES_FFMPEG_PATH,
        ffprobe: native.paths.HYPERFRAMES_FFPROBE_PATH,
        source: 'managed',
        managed: true,
      };
    }
  } else {
    // Reuse completed source cache if present, ignoring any stale auto-managed paths from another root.
    await configureCachedSourceEnvironment(root).catch(() => {});
    const cachedFfmpeg = env.HYPERFRAMES_FFMPEG_PATH && !isAutoManagedEnvPath('HYPERFRAMES_FFMPEG_PATH', env.HYPERFRAMES_FFMPEG_PATH)
      ? env.HYPERFRAMES_FFMPEG_PATH
      : null;
    const cachedFfprobe = env.HYPERFRAMES_FFPROBE_PATH && !isAutoManagedEnvPath('HYPERFRAMES_FFPROBE_PATH', env.HYPERFRAMES_FFPROBE_PATH)
      ? env.HYPERFRAMES_FFPROBE_PATH
      : null;
    if (cachedFfmpeg && cachedFfprobe && await isExecutableFile(cachedFfmpeg) && await isExecutableFile(cachedFfprobe)) {
      return {
        ffmpeg: cachedFfmpeg,
        ffprobe: cachedFfprobe,
        source: 'managed',
        managed: false,
      };
    }
  }

  if (options.allowSystemFallback !== false && env.OPENMOTION_DISABLE_SYSTEM_FFMPEG_FALLBACK !== '1') {
    const [sysFfmpeg, sysFfprobe] = await Promise.all([
      discoverSystemTool('ffmpeg', options),
      discoverSystemTool('ffprobe', options),
    ]);
    if (sysFfmpeg && sysFfprobe) {
      return { ffmpeg: sysFfmpeg, ffprobe: sysFfprobe, source: 'system', managed: Boolean(native) };
    }
  }

  return { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe', source: 'none', managed: Boolean(native) };
}

export async function markNativeComponentFailed(root, componentId, { errorCode = 'execution', error = 'Component failed execution check' } = {}) {
  const native = await nativeConfiguration(root).catch(() => null);
  if (!native) return false;
  const targetId = native.components.includes(componentId)
    ? componentId
    : (componentId === 'ffmpeg' || componentId === 'ffprobe') && native.components.includes('media')
      ? 'media'
      : null;
  if (!targetId) return false;
  const destination = location(native, targetId);
  await withCacheLock(destination + '.lock', async () => {
    await rm(path.join(destination, 'ready.json'), { force: true });
    const prev = await readJSONSafe(destination + '.status.json');
    const attempts = prev?.stage === 'failed' && Number.isFinite(prev.attempts) ? prev.attempts + 1 : 1;
    const now = Date.now();
    const { retryable, nextRetryAt } = computeFailureBackoff(errorCode, attempts, now);
    await writeJSON(destination + '.status.json', {
      pid: process.pid,
      stage: 'failed',
      errorCode,
      error: String(error).slice(0, 1000),
      failedAt: now,
      attempts,
      retryable,
      nextRetryAt,
      updatedAt: now,
    });
  });
  return true;
}

/** @param {string[] | null} onlyComponents */
export async function nativeRuntimeStatus(root, onlyComponents = null, options = {}) {
  const native = await configureNativeEnvironment(root);
  if (!native) {
    if (options?.probeUnmanagedMedia === false) {
      return {
        managed: false,
        canDownload: false,
        components: [],
        capabilities: { capture: true, media: true, export: true },
      };
    }
    const effective = await resolveEffectiveMediaBinaries(root, options);
    let mediaAvailable = effective.source === 'managed';
    let systemMedia;
    if (effective.source === 'override') {
      mediaAvailable = await probeVerifiedMediaPair(effective.ffmpeg, effective.ffprobe);
    } else if (effective.source === 'system') {
      systemMedia = await probeSystemMediaBinaries(options);
      mediaAvailable = systemMedia.available;
    } else {
      mediaAvailable = false;
    }
    return {
      managed: false,
      canDownload: false,
      mediaSource: mediaAvailable ? effective.source : 'none',
      ...(systemMedia ? { systemMedia } : {}),
      components: [],
      capabilities: { capture: true, media: mediaAvailable, export: mediaAvailable },
    };
  }
  const selected = Array.isArray(onlyComponents)
    ? native.components.filter(id => onlyComponents.includes(id))
    : native.components;
  const components = await Promise.all(selected.map(async id => {
    try {
      if (await ready(native, id)) return { id, stage: 'ready' };
      const destination = location(native, id), state = await readJSON(destination + '.status.json');
      const owner = await readJSONSafe(destination + '.lock');
      const pid = typeof owner === 'number' ? owner : owner?.pid;
      if (processAlive(pid)) return { id, ...(state?.pid === pid && !['ready', 'failed'].includes(state.stage) ? state : { stage: 'waiting' }) };
      if (state?.stage === 'failed') {
        const normalized = normalizeFailedComponentState(state);
        return {
          id,
          stage: 'failed',
          error: normalized.error,
          errorCode: normalized.errorCode,
          ...(typeof normalized.failedAt === 'number' ? { failedAt: normalized.failedAt } : {}),
          ...(typeof normalized.attempts === 'number' ? { attempts: normalized.attempts } : {}),
          ...(normalized.nextRetryAt !== undefined ? { nextRetryAt: normalized.nextRetryAt } : {}),
          ...(typeof normalized.retryable === 'boolean' ? { retryable: normalized.retryable } : {}),
        };
      }
      return { id, stage: 'idle' };
    } catch (error) {
      return { id, stage: 'failed', errorCode: ['EACCES', 'EPERM'].includes(error.code) ? 'permission' : 'checking', error: String(error.message).slice(0, 1000) };
    }
  }));
  const available = ids => ids.filter(id => native.components.includes(id)).every(id => components.find(component => component.id === id)?.stage === 'ready');
  const managedMediaReady = available(['media', 'ffmpeg', 'ffprobe']);
  const mediaHasOverride = ['HYPERFRAMES_FFMPEG_PATH', 'HYPERFRAMES_FFPROBE_PATH'].some(key => overridden(native, key));
  const syncAutoManagedMediaEnv = (ffmpegPath, ffprobePath) => {
    if (ffmpegPath && !overridden(native, 'HYPERFRAMES_FFMPEG_PATH')) {
      process.env.HYPERFRAMES_FFMPEG_PATH = ffmpegPath;
      autoManagedEnvPaths.set('HYPERFRAMES_FFMPEG_PATH', ffmpegPath);
    }
    if (ffprobePath && !overridden(native, 'HYPERFRAMES_FFPROBE_PATH')) {
      process.env.HYPERFRAMES_FFPROBE_PATH = ffprobePath;
      autoManagedEnvPaths.set('HYPERFRAMES_FFPROBE_PATH', ffprobePath);
    }
  };
  let mediaAvailable = managedMediaReady;
  let mediaSource = managedMediaReady ? (mediaHasOverride ? 'override' : 'managed') : 'none';
  let systemMedia;
  if (managedMediaReady) {
    syncAutoManagedMediaEnv(native.paths.HYPERFRAMES_FFMPEG_PATH, native.paths.HYPERFRAMES_FFPROBE_PATH);
  } else if (!Array.isArray(onlyComponents) || onlyComponents.some(id => ['media', 'ffmpeg', 'ffprobe'].includes(id))) {
    systemMedia = await probeSystemMediaBinaries(options);
    if (systemMedia.available) {
      mediaAvailable = true;
      mediaSource = 'system';
      // Propagate verified system FFmpeg/FFprobe into auto-managed env vars so export renderers receive runnable binaries.
      syncAutoManagedMediaEnv(systemMedia.ffmpeg, systemMedia.ffprobe);
    } else {
      syncAutoManagedMediaEnv(native.paths.HYPERFRAMES_FFMPEG_PATH, native.paths.HYPERFRAMES_FFPROBE_PATH);
    }
  }
  const browserReady = available(['browser']);
  return {
    managed: true,
    managedOrigin: native.managedOrigin,
    canDownload: true,
    mediaSource,
    ...(systemMedia ? { systemMedia } : {}),
    components,
    capabilities: {
      capture: browserReady && mediaAvailable,
      media: mediaAvailable,
      export: browserReady && mediaAvailable,
    },
  };
}

async function prepareComponent(native, component) {
  const destination = location(native, component);
  if (preparing.has(destination)) return preparing.get(destination);
  if (await ready(native, component)) return;
  if (preparing.has(destination)) return preparing.get(destination);
  const task = withCacheLock(destination + '.lock', async () => {
    if (await ready(native, component)) return;
    const prior = await readJSONSafe(destination + '.status.json');
    // Preserve prior failure attempts even after startNativePreparation claims an auto-retry into stage='waiting'.
    const priorAttempts = prior?.stage !== 'ready' && Number.isFinite(prior?.attempts) ? prior.attempts : 0;
    let state = { pid: process.pid, stage: 'waiting', ...(priorAttempts > 0 ? { attempts: priorAttempts } : {}) }, lastProgress = 0;
    const update = async change => {
      if (change.stage === 'downloading' && state.stage === 'downloading' && change.receivedBytes !== undefined && state.receivedBytes > 0 && Date.now() - lastProgress < 500) return;
      lastProgress = Date.now(); state = { ...state, ...change, updatedAt: Date.now() };
      await writeJSON(destination + '.status.json', state);
    };
    try {
      await update({ stage: 'waiting' });
      const { config, info, paths, cache } = native, keys = componentKeys[component];
      for (const key of keys.filter(key => overridden(native, key))) {
        await executable(process.env[key]);
        await runFile(process.env[key], [key.includes('BROWSER') ? '--version' : '-version']);
      }
      if (await ready(native, component)) return;
      const asset = info[component];
      if (process.platform === 'win32' && component === 'browser') {
        assert(Number(os.release().split('.')[2]) >= 22000, 'Pinned browser runtime requires Windows 11 or later');
      }
      console.error(`OpenMotion: preparing pinned ${component} in the background.`);
      const archive = path.join(config.cacheDirectory, 'downloads', asset.sha256 + (new URL(asset.url).pathname.endsWith('.zip') ? '.zip' : '.tar.gz'));
      await update({ stage: 'downloading' });
      await obtainAsset(asset, archive, config.allowLocalAssets === true, update);
      await update({ stage: 'extracting' });
      await mkdir(cache, { recursive: true });
      const temporary = await mkdtemp(path.join(cache, component + '-'));
      try {
        await extractArchive(archive, temporary);
        await update({ stage: 'checking' });
        for (const key of keys) {
          const filename = path.join(temporary, path.relative(destination, paths[key]));
          if (process.platform === 'win32') {
            assert(filename.length < 260 && paths[key].length < 260, 'Native tool path is too long; choose a shorter --home directory');
          }
          await executable(filename);
          await runFile(filename, [component === 'browser' ? '--version' : '-version']);
        }
        await writeFile(path.join(temporary, 'ready.json'), JSON.stringify({ sha256: asset.sha256 }));
        await removeWithRetry(destination);
        await renameWithRetry(temporary, destination);
      } finally { await removeWithRetry(temporary).catch(() => {}); }
      await update({ stage: 'ready' });
    } catch (error) {
      const errorCode = /SHA256/.test(error.message) ? 'integrity' : error.code === 'ENOSPC' ? 'disk_space' : error.code === 'EBUSY' ? 'checking' : ['EACCES', 'EPERM'].includes(error.code) ? 'permission' : /requires? (?:macOS|Windows)/i.test(error.message) ? 'platform' : error.name === 'TimeoutError' ? 'timeout' : state.stage === 'downloading' ? 'download' : 'checking';
      const now = Date.now();
      const attempts = priorAttempts + 1;
      const { retryable, nextRetryAt } = computeFailureBackoff(errorCode, attempts, now);
      await update({ stage: 'failed', errorCode, error: String(error.message).slice(0, 1000), failedAt: now, attempts, retryable, nextRetryAt });
      throw error;
    }
  });
  preparing.set(destination, task);
  try { return await task; } finally { preparing.delete(destination); }
}

export async function ensureNativeRuntime(root, components) {
  const native = await configureNativeEnvironment(root);
  if (!native) return;
  const selected = components ?? native.components;
  assert(selected.every(component => native.components.includes(component)), 'Unknown native component');
  const prepared = await Promise.allSettled(selected.map(component => prepareComponent(native, component)));
  const failed = prepared.find(result => result.status === 'rejected');
  if (failed) throw failed.reason;
}

/** @param {string[] | null} onlyComponents */
export async function startNativePreparation(root, retry = false, onlyComponents = null) {
  const launchKey = Array.isArray(onlyComponents) ? `${root}\0${onlyComponents.join(',')}` : root;
  if (launching.has(launchKey)) return launching.get(launchKey);
  const task = (async () => {
    const status = await nativeRuntimeStatus(root, onlyComponents, { allowSystemFallback: false });
    const now = Date.now();
    const candidates = status.components.filter(component =>
      component.stage === 'idle'
      || (retry && component.stage === 'failed')
      || isAutoRetryDue(component, now),
    );
    if (!candidates.length) return status;
    const native = await nativeConfiguration(root);
    if (!native) return status;
    await mkdir(native.cache, { recursive: true });
    // Atomically claim auto-retried failed components under the cache lock so concurrent processes never double-spawn.
    const components = [];
    for (const component of candidates) {
      if (component.stage === 'failed' && !retry) {
        const destination = location(native, component.id);
        let claimed = false;
        await withCacheLock(destination + '.lock', async () => {
          const latest = normalizeFailedComponentState(await readJSONSafe(destination + '.status.json'));
          if (!latest || !isAutoRetryDue(latest)) return;
          claimed = true;
          await writeJSON(destination + '.status.json', {
            ...latest,
            stage: 'waiting',
            pid: process.pid,
            updatedAt: Date.now(),
          });
        });
        if (claimed) components.push(component.id);
      } else {
        components.push(component.id);
      }
    }
    if (!components.length) return status;
    const log = await open(path.join(native.cache, 'preparation.log'), 'a', 0o600);
    try {
      const child = spawn(process.execPath, [path.join(root, 'scripts/npm-runtime.mjs'), root, ...components], {
        detached: true, stdio: ['ignore', log.fd, log.fd], env: process.env, windowsHide: true,
      });
      await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
      child.unref();
    } finally { await log.close(); }
    return status;
  })();
  launching.set(launchKey, task);
  try { return await task; } finally { launching.delete(launchKey); }
}

const DEADLINE_EXCEEDED = Symbol('DEADLINE_EXCEEDED');

function abortError(signal) {
  if (signal?.reason instanceof Error) return signal.reason;
  const err = new Error(typeof signal?.reason === 'string' && signal.reason ? signal.reason : 'Operation aborted');
  err.name = 'AbortError';
  return err;
}

function sleepWithSignal(ms, signal) {
  if (signal?.aborted) return Promise.reject(abortError(signal));
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const onAbort = () => { clearTimeout(timer); reject(abortError(signal)); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    timer.unref?.();
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function raceWithBudget(promise, signal, deadline = null) {
  if (signal?.aborted) {
    promise.catch(() => {});
    return Promise.reject(abortError(signal));
  }
  const hasDeadline = typeof deadline === 'number';
  const remaining = hasDeadline ? deadline - Date.now() : Infinity;
  if (hasDeadline && remaining <= 0) {
    promise.catch(() => {});
    return Promise.resolve(DEADLINE_EXCEEDED);
  }
  if (!signal && !hasDeadline) return promise;
  return new Promise((resolve, reject) => {
    let timer;
    const cleanup = () => {
      if (timer !== undefined) clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    const onAbort = () => { cleanup(); promise.catch(() => {}); reject(abortError(signal)); };
    if (hasDeadline) {
      timer = setTimeout(() => { cleanup(); promise.catch(() => {}); resolve(DEADLINE_EXCEEDED); }, remaining);
      timer.unref?.();
    }
    signal?.addEventListener('abort', onAbort, { once: true });
    promise.then(
      value => { cleanup(); resolve(value); },
      error => { cleanup(); reject(error); },
    );
  });
}

function summarizeRuntimeDiagnostics(details, capability) {
  const requiredIds = capability === 'media' ? ['media', 'ffmpeg', 'ffprobe'] : null;
  const relevant = Array.isArray(details?.components)
    ? details.components.filter(c => !requiredIds || requiredIds.includes(c.id))
    : [];
  const failed = relevant.find(c => c.stage === 'failed');
  const active = relevant.find(c => c.stage !== 'ready');
  const now = Date.now();
  let retryable = true;
  let retryAfterMs;
  if (failed) {
    retryable = failed.retryable !== false;
    if (typeof failed.nextRetryAt === 'number' && failed.nextRetryAt > now) {
      retryAfterMs = failed.nextRetryAt - now;
    }
  } else if (active) {
    retryable = true;
    retryAfterMs = 5_000;
  }
  return {
    retryable,
    ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
    runtimeManaged: Boolean(details?.managed),
    runtimeStage: failed?.stage ?? active?.stage ?? (details?.managed ? 'idle' : 'missing'),
    runtimeErrorCode: failed?.errorCode,
    runtimeSource: details?.mediaSource ?? 'none',
  };
}

function nativeRuntimeNotReadyError(details, capability, retryScope = 'same_request') {
  const diag = summarizeRuntimeDiagnostics(details, capability);
  const actionHint = details?.managed
    ? 'Download or retry media components in Studio (or run openmotion prepare), or install FFmpeg on your machine'
    : 'Install FFmpeg on your machine or configure HYPERFRAMES_FFMPEG_PATH and HYPERFRAMES_FFPROBE_PATH';
  const retryHint = capability === 'media'
    ? (retryScope === 'retry_save'
      ? 'then use Retry saving (or retry_save) on this task; the generated output has been retained.'
      : retryScope === 'new_request'
        ? 'wait for preparation to finish, then submit a new requestId. No model request was made.'
        : 'then retry with the same requestId. No model request was made.')
    : 'then retry this operation.';
  return Object.assign(
    new Error(`NATIVE_RUNTIME_NOT_READY: Local media components are not ready. ${actionHint}, ${retryHint}`),
    { code: 'NATIVE_RUNTIME_NOT_READY', details, ...diag },
  );
}

export async function requireNativeRuntime(root, capability, options = {}) {
  assert(['capture', 'media', 'export'].includes(capability), 'Unknown native capability');
  const signal = options?.signal;
  const retryScope = options?.retryScope === 'new_request' || options?.retryScope === 'retry_save'
    ? options.retryScope
    : 'same_request';
  const waitMs = Math.max(0, Number(options?.waitMs) || 0);
  const pollMs = Math.max(50, Math.min(2000, Number(options?.pollMs) || 500));
  const deadline = waitMs > 0 ? Date.now() + waitMs : null;
  if (signal?.aborted) throw abortError(signal);

  const requiredIds = capability === 'media' ? ['media', 'ffmpeg', 'ffprobe'] : null;
  const statusOptions = {
    allowSystemFallback: options?.allowSystemFallback,
    probeUnmanagedMedia: Boolean(options?.requireUnmanagedMedia),
  };
  let status = await raceWithBudget(nativeRuntimeStatus(root, requiredIds, statusOptions), signal, deadline);
  if (signal?.aborted) throw abortError(signal);
  if (status === DEADLINE_EXCEEDED) {
    throw nativeRuntimeNotReadyError({ managed: true, components: [], capabilities: { capture: false, media: false, export: false } }, capability, retryScope);
  }
  if (!status.managed) {
    if (capability === 'media' && options?.requireUnmanagedMedia && !status.capabilities.media) {
      throw nativeRuntimeNotReadyError(status, capability, retryScope);
    }
    return;
  }
  if (status.capabilities[capability]) return;

  const launched = await raceWithBudget(startNativePreparation(root, false, requiredIds), signal, deadline);
  if (signal?.aborted) throw abortError(signal);

  const pendingOf = current => (requiredIds
    ? current.components.filter(component => requiredIds.includes(component.id))
    : current.components).filter(component => component.stage !== 'ready');
  const initialPending = pendingOf(status);
  const hasBlockingFailure = pending => pending.some(component => component.stage === 'failed' && !isAutoRetryDue(component));

  if (launched !== DEADLINE_EXCEEDED && deadline !== null && !hasBlockingFailure(initialPending)) {
    const idleGraceMs = Math.min(10_000, Math.max(2_000, Math.floor(waitMs / 2)));
    let idleSince = initialPending.length > 0 && initialPending.every(component => component.stage === 'idle') ? Date.now() : null;
    let sawActive = idleSince === null && initialPending.length > 0;
    let relaunchedOnce = false;

    while (Date.now() < deadline) {
      await sleepWithSignal(Math.min(pollMs, deadline - Date.now()), signal);
      if (signal?.aborted) throw abortError(signal);
      const next = await raceWithBudget(nativeRuntimeStatus(root, requiredIds, statusOptions), signal, deadline);
      if (signal?.aborted) throw abortError(signal);
      if (next === DEADLINE_EXCEEDED) break;
      status = next;
      if (!status.managed || status.capabilities[capability]) return;

      const pending = pendingOf(status);
      if (hasBlockingFailure(pending)) break;
      const allIdle = pending.length > 0 && pending.every(component => component.stage === 'idle');
      if (!allIdle) {
        sawActive = true;
        idleSince = null;
        continue;
      }
      const now = Date.now();
      if (sawActive && !relaunchedOnce && now < deadline) {
        relaunchedOnce = true;
        sawActive = false;
        idleSince = now;
        const relaunched = await raceWithBudget(startNativePreparation(root, false, requiredIds), signal, deadline);
        if (relaunched === DEADLINE_EXCEEDED) break;
        continue;
      }
      idleSince ??= now;
      if (now - idleSince >= idleGraceMs) break;
    }
  }
  if (signal?.aborted) throw abortError(signal);
  throw nativeRuntimeNotReadyError(status, capability, retryScope);
}

function isMainEntry() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  }
}

if (isMainEntry()) {
  ensureNativeRuntime(process.argv[2], process.argv.length > 3 ? process.argv.slice(3) : undefined).catch(error => { console.error(error.message); process.exitCode = 1; });
}
