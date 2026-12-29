import { voiceReady } from './voice-readiness.ts';
import { receiveVisionSession, visionSession, voiceServices, visionHealthy } from './voice-services.ts';
// Local model inventory, auto-mirror selection (HuggingFace <-> hf-mirror),
// exact byte-level speed telemetry, deterministic HTTP Range multi-file resumable downloader,
// and safe weight-only cleanup.

import type { ChildProcess } from 'node:child_process';
import lockfile from 'proper-lockfile';
import { existsSync, mkdirSync, rmdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AMPHION_LIVE_MODEL_DIR, AMPHION_LIVE_MODEL_SPEC } from './amphion-live.ts';
import { buildExternalAgentEnv } from './agents/environment.ts';
import { currentJobSignal, currentRegistrySignal, spawnManaged, stopChild, withJobSignal } from './child-processes.ts';
import pins from '../../../packages/opentv-shared/local-models.json' with { type: 'json' };
import { downloadModel, expectedBytes, modelAvailable, modelInstalled, modelState, modelProgress, modelTransport, removeModelFiles, reserveModelUse, stopModelVerification, verifiedModel, type ModelLocation } from './local-model-weights.ts';
import { resolveOpenSkydiveHome } from './openskydive-home.ts';

const OPENSKYDIVE_DIR = resolveOpenSkydiveHome();
const localEnv = process.env;
const voice = voiceServices(localEnv);
const DEXTER_MODEL_DIR =
  localEnv.OPENTV_DEXTER_MODEL_DIR?.trim() || path.join(OPENSKYDIVE_DIR, pins['dexter-0.8b'].folder);

export const BUILTIN_LOCAL_VLM_MODEL_ID = 'qwen2.5-vl-7b';
export const BUILTIN_LOCAL_VLM_DIR = path.join(OPENSKYDIVE_DIR, pins[BUILTIN_LOCAL_VLM_MODEL_ID].folder);
const BUILTIN_LOCAL_VLM_VENV_PY = path.join(OPENSKYDIVE_DIR, 'mlx-vlm', '.venv', 'bin', 'python');
const VLM_INSTALL_PENDING = path.join(OPENSKYDIVE_DIR, 'mlx-vlm', '.install-pending');
const BUILTIN_LOCAL_VLM_SCRIPT_REPO = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  'scripts',
  'mlx_vlm_server.py',
);

export interface LocalModelEntry {
  id: string;
  name: string;
  role: string;
  tier: 'core' | 'optional' | 'global';
  format: string;
  expectedMb: number;
  installedMb: number | null;
  storageIncomplete: boolean;
  installed: boolean;
  verifying?: boolean;
  needsRepair?: boolean;
  partial: boolean;
  running: boolean;
  starting?: boolean;
  canStart?: boolean;
  runtimeReady?: boolean;
  deletable: boolean;
  canDownload: boolean;
  localPath: string;
  downloadState: 'idle' | 'downloading' | 'paused' | 'error';
  downloadPercent: number;
  speedMbPerSec: number;
  mirrorLabel?: string;
  downloadError?: string;
}

interface ModelSpec extends ModelLocation {
  name: string;
  nameEn?: string;
  role: string;
  roleEn: string;
  tier: 'core' | 'optional' | 'global';
  format: string;
  healthUrl?: string;
  deletable: boolean;
}

const MODEL_SPECS: ModelSpec[] = [
  {
    id: 'streaming-asr',
    name: 'Zipformer 流式语音',
    nameEn: 'Zipformer Streaming ASR',
    role: '中文实时流式识别（边说边出字）',
    roleEn: 'Real-time bilingual ZH/EN streaming speech recognition',
    tier: 'core',
    format: 'ONNX fp32',
    localPath: path.join(OPENSKYDIVE_DIR, pins['streaming-asr'].folder),
    get healthUrl() { return voice.streaming; },
    deletable: true,
  },
  {
    id: 'livekit-eou',
    name: 'LiveKit Turn-Detector',
    nameEn: 'LiveKit Turn-Detector',
    role: '6ms 多语种语义断句（中英日欧 14 语通用）',
    roleEn: '6ms multilingual semantic turn-end detection (14 languages)',
    tier: 'core',
    format: 'ONNX q8',
    localPath: path.join(OPENSKYDIVE_DIR, pins['livekit-eou'].folder),
    get healthUrl() { return voice.livekit; },
    deletable: true,
  },
  {
    id: 'sensevoice',
    name: 'SenseVoiceSmall',
    nameEn: 'SenseVoiceSmall',
    role: '停顿标点精修与高准中英混说识别',
    roleEn: 'High-accuracy multilingual utterance ASR with punctuation',
    tier: 'optional',
    format: 'ONNX int8',
    localPath: path.join(OPENSKYDIVE_DIR, pins['sensevoice'].folder),
    get healthUrl() { return voice.sensevoice; },
    deletable: true,
  },
  {
    id: 'dexter-0.8b',
    name: 'Dexter-1-0.8B',
    nameEn: 'Dexter-1-0.8B',
    role: '本地视觉鼠标指针（无元素表时做画布视觉精修）',
    roleEn: 'Local visual pointer grounding model (~245ms/step on MLX)',
    tier: 'optional',
    format: 'MLX fp16',
    localPath: DEXTER_MODEL_DIR,
    get healthUrl() { return voice.dexter; },
    deletable: true,
  },
  {
    id: 'whisper-base-global',
    name: 'Whisper Base (多语种)',
    nameEn: 'Whisper Base (Multilingual)',
    role: '海外主流轻量语音模型（英文/多语种，支持断点续传）',
    roleEn: 'Lightweight global English & multilingual speech model',
    tier: 'global',
    format: 'GGML q8',
    localPath: path.join(OPENSKYDIVE_DIR, pins['whisper-base-global'].folder),
    deletable: true,
  },
  {
    id: BUILTIN_LOCAL_VLM_MODEL_ID,
    name: 'Qwen2.5-VL-7B-Instruct',
    nameEn: 'Qwen2.5-VL-7B-Instruct',
    role: '内置纯离线看屏大脑（零 Ollama 依赖，Apple Silicon MLX 直跑）',
    roleEn: 'Built-in offline vision brain (Zero Ollama, Apple Silicon MLX)',
    tier: 'optional',
    format: 'MLX 4-bit',
    localPath: BUILTIN_LOCAL_VLM_DIR,
    deletable: true,
  },
  AMPHION_LIVE_MODEL_SPEC,
];

const mlxRequirement = 'MLX requires Apple Silicon with at least 16 GiB of memory.';
const vlmRequirement = mlxRequirement + ' New installations require macOS 15 or later.';

function supportsMlx() {
  return os.platform() === 'darwin' && os.arch() === 'arm64' && os.totalmem() >= 16 * 1024 ** 3;
}

function canDownload(spec: ModelSpec) {
  if (spec.id === BUILTIN_LOCAL_VLM_MODEL_ID) return supportsLocalVlm();
  return (spec.id !== 'dexter-0.8b' && spec.id !== AMPHION_LIVE_MODEL_SPEC.id) || supportsMlx();
}

function supportsLocalVlm() {
  // The locked OpenCV wheel targets macOS 15 (Darwin 24). Preserve older working runtimes.
  return supportsMlx() && (Number.parseInt(os.release(), 10) >= 24 || runtimeReady());
}

export function mlxChildOptions(base?: NodeJS.ProcessEnv, runtime?: NodeJS.ProcessEnv) {
  return { env: buildExternalAgentEnv(base, undefined, runtime), windowsHide: true };
}

export function mlxInstallArgs(uv: boolean) {
  const lock = path.join(path.dirname(BUILTIN_LOCAL_VLM_SCRIPT_REPO), 'requirements.lock');
  const prefix = uv ? ['pip', 'install', '--python', BUILTIN_LOCAL_VLM_VENV_PY] : ['-m', 'pip', 'install'];
  return [...prefix, '--only-binary=:all:', '--require-hashes', '-r', lock];
}

interface ByteSample {
  t: number;
  bytes: number;
}

interface ActiveDownload {
  controller: AbortController;
  done: Promise<void>;
  state: 'downloading' | 'paused' | 'error';
  mirrorLabel: string;
  error?: string;
  startedAt: number;
  initialBytes: number;
  samples: ByteSample[];
  speedMbPerSec: number;
}

const activeDownloads = new Map<string, ActiveDownload>();
const deletingModels = new Set<string>();

// Auto-select fastest reachable HuggingFace endpoint (overseas direct vs CN hf-mirror).
async function resolveBestMirror(request: typeof fetch, signal: AbortSignal): Promise<{ endpoint: string; label: string }> {
  if (process.env.HF_ENDPOINT?.trim()) {
    const custom = process.env.HF_ENDPOINT.trim().replace(/\/+$/, '');
    const url = new URL(custom);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
      throw new Error('Expected an HTTPS HF_ENDPOINT without credentials, query or fragment');
    }
    return {
      endpoint: custom,
      label: custom.includes('hf-mirror') ? '国内镜像 (hf-mirror)' : '自定义镜像',
    };
  }
  const probe = async (
    endpoint: string,
    label: string,
  ): Promise<{ endpoint: string; label: string; ms: number } | null> => {
    const t0 = performance.now();
    try {
      const res = await request(`${endpoint}/api/models/ggerganov/whisper.cpp`, {
        method: 'HEAD',
        signal: AbortSignal.any([signal, AbortSignal.timeout(1400)]),
      });
      if (res.ok || res.status === 302 || res.status === 301) {
        return { endpoint, label, ms: performance.now() - t0 };
      }
      return null;
    } catch {
      return null;
    }
  };
  const [direct, mirror] = await Promise.all([
    probe('https://huggingface.co', '海外直连 (HuggingFace)'),
    probe('https://hf-mirror.com', '国内镜像 (hf-mirror)'),
  ]);
  if (direct && mirror) {
    return direct.ms <= mirror.ms + 150 ? direct : mirror;
  }
  if (mirror) return mirror;
  if (direct) return direct;
  return { endpoint: 'https://hf-mirror.com', label: '国内镜像 (hf-mirror)' };
}

export { voiceReady };

export async function listLocalModels(locale?: string): Promise<{
  models: LocalModelEntry[];
  totalInstalledMb: number | null;
  storageIncomplete: boolean;
}> {
  const isZh = !locale || locale.toLowerCase().startsWith('zh');
  const now = Date.now();
  let totalBytes = 0;
  const entries = await Promise.all(
    MODEL_SPECS.map(async (spec): Promise<LocalModelEntry> => {
      const [{ bytes, diskBytes, storageIncomplete }, running] = await Promise.all([
        modelProgress(spec),
        spec.id === BUILTIN_LOCAL_VLM_MODEL_ID ? visionHealthy(localVlmState.proc) : voiceReady(spec.healthUrl, spec.id === 'sensevoice' ? 'speech' : spec.id === 'streaming-asr' ? 'stream' : 'base'),
      ]);
      totalBytes += diskBytes;
      const expectedMb = Math.ceil(expectedBytes(spec) / (1024 * 1024));
      const dl = activeDownloads.get(spec.id);
      const isDownloading = dl?.state === 'downloading';

      // Sliding 6-second byte window for smooth, jitter-free MB/s telemetry.
      let speedMbPerSec = 0;
      if (dl && isDownloading) {
        dl.samples.push({ t: now, bytes });
        const cutoff = now - 6000;
        while (dl.samples.length > 2 && dl.samples[0].t < cutoff) {
          dl.samples.shift();
        }
        const oldest = dl.samples[0];
        const dtSec = (now - oldest.t) / 1000;
        const deltaBytes = bytes - oldest.bytes;
        if (dtSec >= 0.4 && deltaBytes > 0) {
          const instSpeed = deltaBytes / dtSec / (1024 * 1024);
          dl.speedMbPerSec =
            dl.speedMbPerSec > 0
              ? Math.round((dl.speedMbPerSec * 0.4 + instSpeed * 0.6) * 10) / 10
              : Math.round(instSpeed * 10) / 10;
        } else {
          const totalSec = (now - dl.startedAt) / 1000;
          const totalDelta = bytes - dl.initialBytes;
          if (totalSec >= 1 && totalDelta > 0) {
            dl.speedMbPerSec = Math.round((totalDelta / totalSec / (1024 * 1024)) * 10) / 10;
          }
        }
        speedMbPerSec = dl.speedMbPerSec;
      }

      const integrity = isDownloading ? 'missing' : await modelState(spec);
      const installed = modelInstalled(integrity);
      const installedMbExact = (installed ? expectedBytes(spec) : bytes) / (1024 * 1024);
      const partial = !isDownloading && !installed && diskBytes > 0;

      const clampedMb = isDownloading || partial ? Math.min(expectedMb, Math.round(installedMbExact)) : Math.round(installedMbExact);
      const downloadPercent = installed
        ? 100
        : isDownloading || partial
          ? Math.min(99, Math.max(1, Math.round((installedMbExact / Math.max(1, expectedMb)) * 100)))
          : 0;

      const downloadState: LocalModelEntry['downloadState'] = isDownloading
        ? 'downloading'
        : dl?.state === 'error'
          ? 'error'
          : partial
            ? 'paused'
            : 'idle';

      const localizeMirror = (raw?: string): string | undefined => {
        if (!raw || isZh) return raw;
        if (raw.includes('hf-mirror')) return 'China Mirror (hf-mirror)';
        if (raw.includes('HuggingFace')) return 'Direct (HuggingFace)';
        return 'Custom Mirror';
      };

      return {
        id: spec.id,
        name: isZh ? spec.name : (spec.nameEn || spec.name),
        role: isZh ? spec.role : spec.roleEn,
        tier: spec.tier,
        format: spec.format,
        expectedMb,
        installedMb: storageIncomplete && !bytes ? null : clampedMb,
        storageIncomplete,
        installed,
        verifying: integrity === 'verifying',
        needsRepair: integrity === 'repair',
        partial,
        running: installed && running,
        ...(spec.id === BUILTIN_LOCAL_VLM_MODEL_ID
          ? {
              canStart: supportsLocalVlm(),
              starting: localVlmState.starting && !running,
              runtimeReady: runtimeReady(),
            }
          : {}),
        deletable: spec.deletable,
        canDownload: canDownload(spec),
        localPath: spec.localPath,
        downloadState,
        downloadPercent,
        speedMbPerSec,
        ...(dl?.mirrorLabel ? { mirrorLabel: localizeMirror(dl.mirrorLabel) } : {}),
        ...(dl?.error ? { downloadError: dl.error } : {}),
      };
    }),
  );

  const storageIncomplete = entries.some(entry => entry.storageIncomplete);
  const totalInstalledMb = storageIncomplete ? Math.floor(totalBytes / 1024 ** 2) || null : Math.round(totalBytes / 1024 ** 2);
  return { models: entries, totalInstalledMb, storageIncomplete };
}

export async function startLocalModelDownload(
  id: string,
): Promise<{ ok: boolean; mirrorLabel?: string; error?: string }> {
  const spec = MODEL_SPECS.find((m) => m.id === id);
  if (!spec) {
    return { ok: false, error: '未知模型 ID' };
  }
  if (deletingModels.has(id)) return { ok: false, error: 'Model deletion in progress' };
  if (!canDownload(spec)) return { ok: false, error: id === BUILTIN_LOCAL_VLM_MODEL_ID ? vlmRequirement : mlxRequirement };
  const existing = activeDownloads.get(id);
  if (existing?.state === 'downloading' && !existing.controller.signal.aborted) {
    return { ok: true, mirrorLabel: existing.mirrorLabel };
  }

  // Reserve the per-model download slot synchronously before any async mirror probe so
  // concurrent requests cannot spawn duplicate downloaders writing the same .part files.
  const reservedAt = Date.now();
  const done = Promise.withResolvers<void>();
  const record: ActiveDownload = {
    done: done.promise,
    controller: new AbortController(),
    state: 'downloading',
    mirrorLabel: '正在测速选择镜像...',
    startedAt: reservedAt,
    initialBytes: 0,
    samples: [{ t: reservedAt, bytes: 0 }],
    speedMbPerSec: 0,
  };
  activeDownloads.set(id, record);

  const owner = currentRegistrySignal();
  const signal = owner ? AbortSignal.any([owner, record.controller.signal]) : record.controller.signal;
  signal.addEventListener('abort', () => { record.state = 'paused'; }, { once: true });
  let transfer: Promise<void> | undefined;
  let transport: Awaited<ReturnType<typeof modelTransport>> | undefined;
  try {
    await existing?.done;
    signal.throwIfAborted();
    transport = await modelTransport(buildExternalAgentEnv());
    const [mirror, { bytes: initialBytes }] = await Promise.all([resolveBestMirror(transport.fetch, signal), modelProgress(spec)]);

    currentJobSignal()?.throwIfAborted();
    if (activeDownloads.get(id) !== record || record.state !== 'downloading') {
      return { ok: true, mirrorLabel: mirror.label };
    }

    const now = Date.now();
    record.mirrorLabel = mirror.label;
    record.startedAt = now;
    record.initialBytes = initialBytes;
    record.samples = [{ t: now, bytes: initialBytes }];
    transfer = downloadModel(spec, mirror.endpoint, signal, transport.fetch).finally(transport.close).then(() => {
      if (activeDownloads.get(id) === record) activeDownloads.delete(id);
    }, err => {
      if (signal.aborted) record.state = 'paused';
      else {
        record.state = 'error';
        record.error = err instanceof Error ? err.message : 'Model download failed';
      }
    });
    return { ok: true, mirrorLabel: mirror.label };
  } catch (err) {
    if (activeDownloads.get(id) === record) {
      activeDownloads.delete(id);
    }
    return { ok: false, error: err instanceof Error ? err.message : '启动下载失败' };
  } finally {
    try {
      if (!transfer) await transport?.close?.();
    } finally {
      done.resolve(transfer);
    }
  }
}

// Pause download while keeping deterministic .part files intact for instant HTTP Range resume.
export function cancelLocalModelDownload(id: string): { ok: boolean } {
  const cur = activeDownloads.get(id);
  if (cur) {
    cur.state = 'paused';
    cur.controller.abort();
  }
  return { ok: true };
}

// Safely remove ONLY model weight files/directories (never deletes .venv or server.py).
export async function deleteLocalModel(id: string): Promise<{ ok: boolean; error?: string }> {
  const spec = MODEL_SPECS.find((m) => m.id === id);
  if (!spec || !spec.deletable) {
    return { ok: false, error: '该模型不可删除' };
  }
  const allowedRoots = [path.resolve(OPENSKYDIVE_DIR), path.resolve(DEXTER_MODEL_DIR), path.resolve(AMPHION_LIVE_MODEL_DIR)];
  const resolved = path.resolve(spec.localPath);
  const insideAllowed = allowedRoots.some((root) => resolved === root || resolved.startsWith(root + path.sep));
  if (!insideAllowed) {
    return { ok: false, error: '拒绝删除允许目录外的路径' };
  }

  if (deletingModels.has(id) || (id === BUILTIN_LOCAL_VLM_MODEL_ID && pendingStart)) {
    return { ok: false, error: 'Model is busy' };
  }
  deletingModels.add(id);
  try {
    cancelLocalModelDownload(id);
    await activeDownloads.get(id)?.done;
    activeDownloads.delete(id);
    if (id === BUILTIN_LOCAL_VLM_MODEL_ID) {
      stopLocalVlmServer();
      await releasedVlm;
    }
    await removeModelFiles(spec);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : '删除失败' };
  } finally {
    deletingModels.delete(id);
  }
}

// Built-in zero-Ollama MLX-VLM server lifecycle.
const localVlmState: {
  proc: ChildProcess | null;
  starting: boolean;
  provisioning: boolean;
  provisioningPromise: Promise<{ ok: boolean; error?: string }> | null;
  lastError?: string;
} = {
  proc: null,
  starting: false,
  provisioning: false,
  provisioningPromise: null,
};

function runSubprocess(cmd: string, args: string[], timeoutMs = 180_000): Promise<{ ok: boolean; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawnManaged(cmd, args, { ...mlxChildOptions(), windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    let settled = false;
    const timer = setTimeout(async () => {
      if (settled) return;
      settled = true;
      await stopChild(child);
      resolve({ ok: false, stderr: `${stderr}\ncommand timed out after ${timeoutMs}ms`.trim() });
    }, timeoutMs);
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-800);
    });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok: false, stderr: err.message });
    });
    child.on('exit', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok: code === 0, stderr: stderr.trim() });
    });
  });
}

export async function selectMlxPython(candidates: string[], probe = runSubprocess) {
  const check = "import sys, platform; sys.exit(0 if sys.implementation.name == 'cpython' and " +
    "platform.machine() == 'arm64' and (3, 11) <= sys.version_info < (3, 15) else 1)";
  for (const binary of candidates) {
    if ((await probe(binary, ['-c', check], 5_000)).ok) return binary;
  }
  return null;
}

// Preserve working legacy environments, but never treat a venv left by an
// interrupted or failed installation as ready merely because Python exists.
function runtimeReady() {
  return supportsMlx() && existsSync(BUILTIN_LOCAL_VLM_VENV_PY) && !existsSync(VLM_INSTALL_PENDING);
}

// Automatically provision <OpenSkydive home>/mlx-vlm/.venv with mlx-vlm when starting on a clean Mac.
async function ensureLocalVlmRuntime(): Promise<{ ok: boolean; error?: string }> {
  if (localVlmState.provisioningPromise) {
    return localVlmState.provisioningPromise;
  }

  localVlmState.provisioning = true;
  localVlmState.lastError = undefined;
  const venvDir = path.dirname(path.dirname(BUILTIN_LOCAL_VLM_VENV_PY));

  localVlmState.provisioningPromise = (async () => {
    try {
      mkdirSync(VLM_INSTALL_PENDING, { recursive: true });
      if (existsSync(BUILTIN_LOCAL_VLM_VENV_PY) && !await selectMlxPython([BUILTIN_LOCAL_VLM_VENV_PY])) {
        return { ok: false, error: 'MLX requires arm64 CPython 3.11–3.14. Move mlx-vlm/.venv aside and retry.' };
      }
      const uvCandidates = [
        path.join(os.homedir(), '.local', 'bin', 'uv'),
        '/opt/homebrew/bin/uv',
        '/usr/local/bin/uv',
        'uv',
      ];
      let uvBin: string | null = null;
      for (const candidate of uvCandidates) {
        if (candidate === 'uv' || existsSync(candidate)) {
          const probe = await runSubprocess(candidate, ['--version'], 5_000);
          if (probe.ok) {
            uvBin = candidate;
            break;
          }
        }
      }

      if (uvBin) {
        if (!existsSync(BUILTIN_LOCAL_VLM_VENV_PY)) {
          const mk = await runSubprocess(uvBin, ['venv', '--python', 'cpython->=3.11,<3.15-macos-aarch64-none', venvDir], 60_000);
          if (!mk.ok) {
            return { ok: false, error: mk.stderr.split('\n').pop() || '无法创建 MLX-VLM 虚拟环境' };
          }
        }
        if (!await selectMlxPython([BUILTIN_LOCAL_VLM_VENV_PY])) {
          return { ok: false, error: 'MLX requires arm64 CPython 3.11–3.14.' };
        }
        const inst = await runSubprocess(
          uvBin,
          mlxInstallArgs(true),
          300_000,
        );
        if (!inst.ok) {
          return { ok: false, error: inst.stderr.split('\n').pop() || '自动安装 mlx-vlm 依赖失败' };
        }
        return { ok: true };
      }

      if (!existsSync(BUILTIN_LOCAL_VLM_VENV_PY)) {
        const pyBin = await selectMlxPython([
          '/opt/homebrew/bin/python3', '/usr/local/bin/python3', '/usr/bin/python3', 'python3',
          'python3.14', 'python3.13', 'python3.12', 'python3.11',
        ]);
        if (!pyBin) return { ok: false, error: 'MLX requires arm64 CPython 3.11–3.14 or uv.' };
        const mk = await runSubprocess(pyBin, ['-m', 'venv', venvDir], 60_000);
        if (!mk.ok) {
          return { ok: false, error: mk.stderr.split('\n').pop() || '无法创建 Python 虚拟环境' };
        }
      } else {
        // uv creates unseeded venvs. If it disappears during a failed install,
        // use only the venv interpreter's bundled wheels. Never modify uv itself.
        const seed = await runSubprocess(BUILTIN_LOCAL_VLM_VENV_PY, ['-I', '-c', [
          'import importlib.util, os, sys',
          'if sys.prefix == sys.base_prefix or not os.path.samefile(sys.prefix, sys.argv[1]):',
          '    sys.exit("Expected the local MLX virtual environment")',
          'if importlib.util.find_spec("pip") is None:',
          '    import ensurepip',
          '    ensurepip.bootstrap()',
        ].join('\n'), venvDir], 60_000);
        if (!seed.ok) return { ok: false, error: seed.stderr.split('\n').pop() || 'Cannot initialize pip in the MLX environment' };
      }
      const inst = await runSubprocess(
        BUILTIN_LOCAL_VLM_VENV_PY,
        mlxInstallArgs(false),
        300_000,
      );
      if (!inst.ok) {
        return { ok: false, error: inst.stderr.split('\n').pop() || '自动安装 mlx-vlm 依赖失败' };
      }
      return { ok: true };
    } finally {
      localVlmState.provisioning = false;
      localVlmState.provisioningPromise = null;
    }
  })();

  const result = await localVlmState.provisioningPromise;
  if (result.ok) rmdirSync(VLM_INSTALL_PENDING);
  if (!result.ok && result.error) {
    localVlmState.lastError = result.error;
  }
  return result;
}

export function localVisionSession() {
  return visionSession(localVlmState.proc);
}

export async function getLocalVlmStatus(): Promise<{
  installed: boolean;
  running: boolean;
  starting: boolean;
  runtimeReady: boolean;
  error?: string;
}> {
  const spec = MODEL_SPECS.find((m) => m.id === BUILTIN_LOCAL_VLM_MODEL_ID)!;
  const [installed, running] = await Promise.all([
    activeDownloads.get(spec.id)?.state !== 'downloading' && modelAvailable(spec),
    visionHealthy(localVlmState.proc),
  ]);
  if (running) {
    localVlmState.starting = false;
    localVlmState.lastError = undefined;
  }
  return {
    installed,
    running: installed && running,
    starting: (localVlmState.starting || localVlmState.provisioning) && !running,
    runtimeReady: runtimeReady(),
    ...(localVlmState.lastError ? { error: localVlmState.lastError } : {}),
  };
}

type VlmStart = { ok: boolean; running?: boolean; starting?: boolean; error?: string };
let pendingStart: Promise<VlmStart> | undefined;
let startController: AbortController | undefined;
let releasedVlm: Promise<void> | undefined;

export function startLocalVlmServer(): Promise<VlmStart> {
  if (pendingStart) return pendingStart;
  startController = new AbortController();
  const { signal } = startController;
  pendingStart = withJobSignal(signal, () => startVlm(signal)).catch(error => {
    if (signal.aborted) return { ok: false, error: 'VLM startup cancelled' };
    throw error;
  }).finally(() => {
    pendingStart = undefined;
    startController = undefined;
  });
  return pendingStart;
}

async function startVlm(signal: AbortSignal): Promise<VlmStart> {
  if (!supportsLocalVlm()) return { ok: false, error: vlmRequirement };
  if (deletingModels.has(BUILTIN_LOCAL_VLM_MODEL_ID)) return { ok: false, error: 'Model deletion in progress' };
  let release;
  try {
    release = await reserveModelUse();
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Model storage is busy' };
  }
  let launched = false;
  let unlock: (() => Promise<void>) | undefined;
  const releaseAll = async () => {
    try {
      await unlock?.();
    } catch (error) {
      console.warn('Failed to release the MLX model lock', error);
    } finally {
      await release?.();
    }
  };
  try {
    signal.throwIfAborted();
    const st = await getLocalVlmStatus();
    signal.throwIfAborted();
    if (st.running) return { ok: true, running: true };
    if (!st.installed) {
      return { ok: false, error: '请先下载 Qwen2.5-VL-7B-Instruct 模型权重' };
    }
    if (localVlmState.proc) return { ok: true, starting: true };
    await releasedVlm;
    // A second sidecar may share this installation. The same lock protects
    // provisioning, loading and inference against replacement or deletion.
    const lost = new AbortController();
    try {
      unlock = await lockfile.lock(BUILTIN_LOCAL_VLM_DIR, { onCompromised: error => lost.abort(error) });
    } catch {
      return { ok: false, error: 'MLX model storage is busy or unavailable' };
    }
    const active = AbortSignal.any([signal, lost.signal]);
    active.throwIfAborted();
    const spec = MODEL_SPECS.find(m => m.id === BUILTIN_LOCAL_VLM_MODEL_ID)!;
    if (!await verifiedModel(spec, active)) return { ok: false, error: 'MLX model changed during startup' };
    active.throwIfAborted();
    return await withJobSignal(active, () => launchVlm(active, proc => {
      launched = true;
      releasedVlm = new Promise<void>(resolve => proc.once('close', () => resolve()))
        .then(releaseAll).catch(error => console.warn('Failed to release MLX storage', error));
    }));
  } finally {
    if (!launched) await releaseAll();
  }
}

async function launchVlm(signal: AbortSignal, onLaunch: (proc: ChildProcess) => void): Promise<VlmStart> {
  const scriptPath = BUILTIN_LOCAL_VLM_SCRIPT_REPO;
  if (!existsSync(scriptPath)) {
    return { ok: false, error: '未找到内置 mlx_vlm_server.py 启动脚本' };
  }
  if (!runtimeReady()) {
    const provisioned = await ensureLocalVlmRuntime();
    if (!provisioned.ok) {
      return { ok: false, error: provisioned.error || '本机 MLX-VLM 运行环境初始化失败' };
    }
  }

  signal.throwIfAborted();
  localVlmState.starting = true;
  localVlmState.lastError = undefined;

  const proc = spawnManaged(
    BUILTIN_LOCAL_VLM_VENV_PY,
    [
      scriptPath,
      '--model',
      BUILTIN_LOCAL_VLM_DIR,
      '--model-id',
      'qwen2.5-vl-7b-4bit',
    ],
    {
      ...mlxChildOptions(undefined, { HF_HUB_OFFLINE: '1', PYTHONUNBUFFERED: '1' }),
      windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'pipe'],
    },
  );
  receiveVisionSession(proc);
  localVlmState.proc = proc;
  onLaunch(proc);

  let errTail = '';
  proc.stderr?.on('data', (chunk: Buffer) => {
    errTail = (errTail + chunk.toString('utf8')).slice(-500);
  });
  proc.on('exit', (code) => {
    if (localVlmState.proc === proc) {
      localVlmState.proc = null;
      localVlmState.starting = false;
      if (code && code !== 0) {
        localVlmState.lastError = errTail.trim().split('\n').pop() || `本地视觉引擎退出 (code ${code})`;
      }
    }
  });
  proc.on('error', (err) => {
    if (localVlmState.proc === proc) {
      localVlmState.proc = null;
      localVlmState.starting = false;
      localVlmState.lastError = err.message;
    }
  });

  // Wait briefly (up to 4s) to catch instant startup or immediate errors; model loading finishes in background if slower.
  const deadline = Date.now() + 4_000;
  while (Date.now() < deadline) {
    if (await visionHealthy(localVlmState.proc)) {
      localVlmState.starting = false;
      return { ok: true, running: true };
    }
    if (!localVlmState.proc) {
      return { ok: false, error: localVlmState.lastError || '启动本地视觉引擎失败' };
    }
    await new Promise((r) => setTimeout(r, 350));
  }
  return { ok: true, starting: true };
}

export function stopLocalVlmServer(): { ok: boolean } {
  startController?.abort();
  if (localVlmState.proc) {
    void stopChild(localVlmState.proc);
    localVlmState.proc = null;
  }
  localVlmState.starting = false;
  return { ok: true };
}

// Server shutdown: stop the local VLM server and any downloader together with
// their process groups, independent of which request started them.
export async function stopLocalModelProcesses(): Promise<void> {
  startController?.abort();
  stopModelVerification();
  const downloads = [...activeDownloads.values()];
  for (const download of downloads) download.controller.abort();
  const stopped = localVlmState.proc && stopChild(localVlmState.proc);
  localVlmState.proc = null;
  localVlmState.starting = false;
  await Promise.all([pendingStart, stopped, ...downloads.map(download => download.done)]);
  await releasedVlm;
}

// Wait up to waitMs for the built-in local VLM to finish booting (auto-starts if weights are installed).
export async function ensureLocalVlmReady(
  waitMs = 35_000,
  signal?: AbortSignal,
): Promise<{ ok: boolean; error?: string }> {
  if (signal?.aborted) {
    return { ok: false, error: '已取消' };
  }
  const st = await getLocalVlmStatus();
  if (signal?.aborted) return { ok: false, error: '已取消' };
  if (st.running) return { ok: true };
  if (!st.installed) {
    return { ok: false, error: '内置离线视觉模型 Qwen2.5-VL-7B 尚未下载，请在「设置 → OpenSkydive」中一键下载。' };
  }
  const started = await startLocalVlmServer();
  if (!started.ok) {
    return { ok: false, error: started.error || '无法启动内置本地视觉模型' };
  }
  if (started.running) return { ok: true };
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    if (signal?.aborted) {
      return { ok: false, error: '已取消' };
    }
    if (await visionHealthy(localVlmState.proc)) {
      localVlmState.starting = false;
      return { ok: true };
    }
    if (!localVlmState.proc && !localVlmState.starting) {
      return { ok: false, error: localVlmState.lastError || '本地视觉引擎启动异常退出' };
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  return { ok: false, error: '内置本地视觉模型加载超时，请稍后再试' };
}
