import type { ChildProcess } from 'node:child_process';
import { runCommand, stopChild } from '../child-processes.ts';
import { appendFileSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import lockfile from 'proper-lockfile';
import { reserveH3, rotateH3Log } from '../storage-maintenance.ts';
import { freeVideo, launchFreeVideo } from './h3-freevideo.ts';
import { bundledH3, hasBundledH3, verifyBundledH3 } from './h3-runtime.ts';
import { prepareWeights, totalWeightBytes } from './h3-weights.ts';
import { clearLocalH3DoctorCache } from './local-video.ts';
import {
  prepareH3NcnnBinary,
  prepareH3NcnnWeights,
  totalH3NcnnWeightBytes,
} from './h3-ncnn-install.ts';
import type { ProviderService } from './store.ts';

export interface H3Options {
  mirror?: 'default' | 'cn';
  engine?: 'auto' | 'freevideo' | 'comfyui' | 'h3c' | 'h3-ncnn';
  port?: number;
  modelFolder?: string;
  roughMode?: 0 | 1 | 2 | 3;
}

interface LaunchStatus {
  running: boolean;
  cancellable: boolean;
  exitCode: number | null;
  failureReason?: 'disk' | 'cancelled';
  command: string;
  logPath: string;
  startedAt?: string;
  progressPercent?: number;
  progressDetail?: string;
  lines: string[];
}

const installDir = () => path.join(os.homedir(), '.opentv', 'local-h3');
const logPath = () => path.join(os.homedir(), '.opentv', 'logs', 'local-h3.log');
let active: { status: LaunchStatus; controller: AbortController; providers: ProviderService } | undefined;
// Finishing or cancelling setup leaves the FreeVideo app under its original owner's control.
const engines = new WeakMap<ProviderService, { child: ChildProcess; signal: AbortSignal }>();

export function getLocalH3LaunchStatus(providers = active?.providers): LaunchStatus & { managed: boolean } {
  const managed = !!providers && engines.has(providers);
  return active && active.providers === providers ? { ...active.status, managed } : {
    managed,
    running: false, cancellable: false, exitCode: null, logPath: logPath(), command: '', lines: [],
  };
}

export async function stopLocalH3(providers: ProviderService) {
  const engine = engines.get(providers);
  if (!engine) return false;
  if (active?.controller.signal === engine.signal) cancelLocalH3(providers);
  await stopChild(engine.child);
  return true;
}

export function cancelLocalH3(providers = active?.providers) {
  if (!active?.status.cancellable || active.providers !== providers) return false;
  active.status.cancellable = false;
  active.controller.abort();
  return true;
}

async function ready(url: string, signal: AbortSignal) {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(1500)]), redirect: 'error',
    });
    const data = await response.json();
    return response.ok && data && typeof data === 'object';
  } catch {
    signal.throwIfAborted();
    return false;
  }
}

async function setup(
  opts: H3Options, providers: ProviderService, signal: AbortSignal, status: LaunchStatus,
  log: (line: string) => void,
) {
  const dir = installDir();
  const mirror = opts.mirror === 'cn';
  const base = 'http://127.0.0.1:' + (opts.port ?? 8188);
  const engine = opts.engine ?? 'auto';
  const register = async (engine: string, baseUrl: string) => {
    signal.throwIfAborted();
    status.cancellable = false;
    await providers.upsertProvider({
      id: 'local-minimax-h3', kind: 'local-video', name: 'Local MiniMax H3 (Free)',
      enabled: true, baseUrl, notes: 'engine=' + engine,
      defaultVideoModel: 'local/minimax-h3-fl2va', defaultImageModel: 'local/minimax-h3-image',
    });
    log('Connected to ' + engine);
  };
  let sample = { at: Date.now(), bytes: 0, speed: 0 };
  const progress = (size: number) => (n: number) => {
    const now = Date.now();
    if (now - sample.at >= 1500) {
      sample = { at: now, bytes: n, speed: Math.max(0, (n - sample.bytes) * 1000 / (now - sample.at)) };
    }
    status.progressPercent = Math.min(99, Math.floor(100 * n / size));
    status.progressDetail = `${Math.round(n / 2 ** 20)} / ${Math.round(size / 2 ** 20)} MiB`;
    if (sample.speed) {
      status.progressDetail += ` · ${(sample.speed / 2 ** 20).toFixed(1)} MiB/s · ETA ${Math.ceil((size - n) / sample.speed)}s`;
    }
  };
  if (engine !== 'h3c' && await ready(base + '/system_stats', signal)) {
    return register(engine === 'freevideo' ? 'freevideo' : 'comfyui', base);
  }
  if (engine === 'auto') {
    for (const port of [30000, 8000]) {
      const url = 'http://127.0.0.1:' + port;
      if (await ready(url + '/v1/models', signal)) return register('sglang', url);
    }
  }
  if (engine === 'comfyui') throw new Error('Start ComfyUI, then rescan Local H3.');
  if (engine === 'h3-ncnn') {
    const bin = await prepareH3NcnnBinary(dir, signal, (n) => {
      status.progressDetail = `Binary ${Math.round(n / 2 ** 20)} MiB`;
    }, log);
    const modelDir = await prepareH3NcnnWeights(
      dir,
      opts.modelFolder,
      mirror,
      signal,
      progress(totalH3NcnnWeightBytes),
      log,
    );
    log(`Verified h3-ncnn-vulkan binary (${bin}) and BF16 weights (${modelDir}).`);
    status.cancellable = false;
    const notesParts = ['engine=h3-ncnn', `h3ncnnBin=${bin}`, `h3ncnnModelDir=${modelDir}`];
    if (opts.roughMode !== undefined) notesParts.push(`h3ncnnRoughMode=${opts.roughMode}`);
    await providers.upsertProvider({
      id: 'local-minimax-h3',
      kind: 'local-video',
      name: 'Local MiniMax H3 (Free)',
      enabled: true,
      baseUrl: `h3ncnn://${modelDir}`,
      notes: notesParts.join('; '),
      defaultVideoModel: 'local/minimax-h3-fl2va',
      defaultImageModel: 'local/minimax-h3-image',
    });
    log('Connected to h3-ncnn');
    return;
  }
  if (engine === 'h3c' || (engine === 'auto' && process.platform === 'darwin')) {
    if (!hasBundledH3() || process.arch !== 'arm64' || os.totalmem() < 24 * 1024 ** 3 || parseInt(os.release(), 10) < 24) {
      throw new Error('Use a signed Apple Silicon desktop build with 24 GB of memory or more and macOS 15 or newer for h3.c.');
    }
    await verifyBundledH3(signal);
    log('Downloading and verifying FL2VA weights (SHA-256).');
    const directory = await prepareWeights(dir, opts.modelFolder, mirror, signal, progress(totalWeightBytes), false, log);
    await runCommand(bundledH3, ['--info', '-d', directory], {
      cwd: path.dirname(bundledH3), signal, timeout: 30_000,
    });
    return register('h3c', 'h3c://' + directory);
  }
  if (process.platform !== 'win32' || process.arch !== 'x64') {
    throw new Error('Start FreeVideo or ComfyUI and rescan to connect. Automatic FreeVideo installation requires Windows x64.');
  }
  log(`Downloading and checking FreeVideo ${freeVideo.version} (SHA-256 and Authenticode).`);
  const child = await launchFreeVideo(dir, mirror, signal, progress(freeVideo.size));
  engines.set(providers, { child, signal });
  child.once('exit', () => {
    engines.delete(providers);
    clearLocalH3DoctorCache();
  });
  status.progressDetail = 'Waiting for FreeVideo';
  log('Complete Install & launch in FreeVideo. FreeVideo manages its own model downloads.');
  for (let retry = 0; retry < 45; retry++) {
    if (await ready(base + '/system_stats', signal)) return register('freevideo', base);
    await delay(1000, undefined, { signal });
  }
  log('Still waiting for FreeVideo. Rescan and connect once the service is ready.');
}

// The HTTP route, MCP tools and embedded agent share this provider instance.
const installPolicies = new WeakMap<ProviderService, () => boolean>();

export function setLocalH3InstallPolicy(providers: ProviderService, enabled: () => boolean) {
  installPolicies.set(providers, enabled);
}

export function startLocalH3(providers: ProviderService, options: H3Options = {}) {
  if (installPolicies.get(providers)?.() === false) throw new Error('Local H3 setup is temporarily disabled');
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw new Error('Expected H3 options object');
  if (engines.has(providers)) {
    return { started: true, alreadyRunning: true, command: 'FreeVideo', logPath: logPath(), message: 'FreeVideo already launched' };
  }
  if (active?.status.running) {
    const { command, logPath } = active.status;
    return { started: true, alreadyRunning: true, command, logPath, message: 'H3 setup already running' };
  }
  const { port, engine, modelFolder, mirror, roughMode } = options;
  if ((port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535)) ||
      (engine !== undefined && !['auto', 'h3c', 'h3-ncnn', 'comfyui', 'freevideo'].includes(engine)) ||
      (mirror !== undefined && mirror !== 'default' && mirror !== 'cn') ||
      (roughMode !== undefined && (!Number.isInteger(roughMode) || roughMode < 0 || roughMode > 3)) ||
      (modelFolder !== undefined && (typeof modelFolder !== 'string' || !path.isAbsolute(modelFolder)))) {
    throw new Error('Invalid H3 installation options');
  }
  const status: LaunchStatus = {
    running: true, cancellable: true, exitCode: null, command: 'Local H3 setup', logPath: logPath(),
    startedAt: new Date().toISOString(), lines: [],
  };
  const controller = new AbortController();
  mkdirSync(installDir(), { recursive: true, mode: 0o700 });
  mkdirSync(path.dirname(status.logPath), { recursive: true, mode: 0o700 });
  active = { status, controller, providers };
  let releaseActivity: (() => Promise<void>) | undefined;
  let writable = false;
  const log = (line: string) => {
    status.lines.push(line);
    if (!writable) return;
    try { appendFileSync(status.logPath, line + '\n', { mode: 0o600 }); } catch { /* Keep live status available. */ }
  };
  // Shared data may also be used from an independent stdio MCP process.
  void lockfile.lock(installDir(), {
    onCompromised: (error) => controller.abort(error),
  }).then(async (release) => {
    try {
      releaseActivity = await reserveH3('use');
      await rotateH3Log(status.logPath);
      writable = true;
      log('Starting H3 setup ' + status.startedAt);
      controller.signal.throwIfAborted();
      await setup(options, providers, controller.signal, status, log);
      status.cancellable = false;
      status.exitCode = 0;
      status.progressPercent = 100;
    } finally {
      await release();
    }
  }).catch((err) => {
    status.exitCode = 1;
    if (controller.signal.aborted && controller.signal.reason?.name === 'AbortError') {
      status.failureReason = 'cancelled';
      log('Setup cancelled. Retry to resume incomplete downloads.');
    } else {
      if (err?.code === 'ENOSPC') status.failureReason = 'disk';
      log(err?.code === 'ELOCKED' ? 'H3 setup is running in another process.' : err?.message || 'H3 setup failed');
    }
  }).finally(async () => {
    await releaseActivity?.();
    status.cancellable = status.running = false;
    clearLocalH3DoctorCache();
  });
  return { started: true, command: status.command, logPath: status.logPath, message: 'Started H3 setup' };
}
