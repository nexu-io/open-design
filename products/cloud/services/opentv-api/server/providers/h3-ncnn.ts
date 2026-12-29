import { runCommand as execFileAsync, spawnManaged as spawn, stopChild } from '../child-processes.ts';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  LocalH3DoctorReport,
  ProviderConfig,
  ProviderTestResult,
} from '../../../../packages/opentv-shared/types.ts';
import { bundledMediaEnv } from './h3-runtime.ts';

export interface H3NcnnConfig {
  bin: string;
  modelDir: string;
  loras: string[];
  roughMode?: number;
  steps?: number;
  ramBudgetMib?: number;
  vramBudgetMib?: number;
  gpu?: number;
  weightTmpDir?: string;
}

const H3_NCNN_REQUIRED_FILES = [
  'processor/vocab.txt',
  'vae/decoder.ncnn.param',
  'vae/decoder.ncnn.bin',
  'audio_vae/decoder.ncnn.param',
  'audio_vae/decoder.ncnn.bin',
  'transformer/fl2va/transformer-core.ncnn.param',
  'transformer/fl2va/transformer-core.ncnn.bin',
];

function parseNotesMap(notes?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!notes) return out;
  for (const part of notes.split(/[;\n]+/)) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim().toLowerCase();
    const value = trimmed.slice(eq + 1).trim();
    if (key && value) out[key] = value;
  }
  return out;
}

export function hasH3NcnnWeights(modelDir: string): boolean {
  if (!modelDir) return false;
  return H3_NCNN_REQUIRED_FILES.every((rel) => existsSync(path.join(modelDir, rel)));
}

export function resolveH3NcnnConfig(baseUrl?: string, notes?: string): H3NcnnConfig {
  const notesMap = parseNotesMap(notes);
  const exeName = process.platform === 'win32' ? 'h3-ncnn-vulkan.exe' : 'h3-ncnn-vulkan';
  const defaultInstallDir = path.join(os.homedir(), '.opentv', 'local-h3');

  const binCandidates = [
    notesMap.h3ncnnbin,
    path.join(defaultInstallDir, 'h3-ncnn', exeName),
    path.join(defaultInstallDir, 'h3-ncnn-vulkan', exeName),
    path.join(os.homedir(), 'h3-ncnn-vulkan', exeName),
  ].filter((v): v is string => Boolean(v));

  const bin = binCandidates.find((p) => existsSync(p)) || notesMap.h3ncnnbin || exeName;

  let modelDir = notesMap.h3ncnnmodeldir || '';
  if (!modelDir && baseUrl?.toLowerCase().startsWith('h3ncnn://')) {
    modelDir = baseUrl.slice('h3ncnn://'.length);
  }
  if (!modelDir) {
    const dirCandidates = [
      path.join(defaultInstallDir, 'models', 'h3-ncnn', 'h3'),
      path.join(defaultInstallDir, 'h3-ncnn', 'models', 'h3'),
      ...(path.isAbsolute(bin) ? [path.join(path.dirname(bin), 'models', 'h3')] : []),
    ];
    modelDir = dirCandidates.find((d) => hasH3NcnnWeights(d)) || dirCandidates[0];
  }

  const parseIntOpt = (val?: string): number | undefined => {
    if (!val) return undefined;
    const n = Number.parseInt(val, 10);
    return Number.isFinite(n) ? n : undefined;
  };
  const roughRaw = parseIntOpt(notesMap.h3ncnnroughmode);
  const roughMode = roughRaw !== undefined && roughRaw >= 0 && roughRaw <= 3 ? roughRaw : undefined;
  const stepsRaw = parseIntOpt(notesMap.h3ncnnsteps);
  const steps = stepsRaw !== undefined && stepsRaw > 0 ? stepsRaw : undefined;
  const loras = (notesMap.h3ncnnlora || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    bin,
    modelDir,
    loras,
    roughMode,
    steps,
    ramBudgetMib: parseIntOpt(notesMap.h3ncnnrambudget),
    vramBudgetMib: parseIntOpt(notesMap.h3ncnnvrambudget),
    gpu: parseIntOpt(notesMap.h3ncnngpu),
    weightTmpDir: notesMap.h3ncnnweighttmpdir || undefined,
  };
}

export function computeH3NcnnDimensions(
  aspectRatio?: string,
  resolution?: string,
): { width: number; height: number } {
  const round32 = (n: number) => Math.max(256, Math.round(n / 32) * 32);
  const tier = resolution === '1080p' ? 1088 : resolution === '720p' ? 736 : resolution === '360p' ? 352 : 480;

  switch (aspectRatio) {
    case '9:16':
      return { width: round32(tier), height: round32((tier * 16) / 9) };
    case '1:1': {
      const side = round32(resolution === '1080p' ? 1024 : resolution === '720p' ? 768 : resolution === '360p' ? 384 : 512);
      return { width: side, height: side };
    }
    case '4:3':
      return { width: round32((tier * 4) / 3), height: round32(tier) };
    case '3:4':
      return { width: round32(tier), height: round32((tier * 4) / 3) };
    case '16:9':
    default:
      return { width: round32((tier * 16) / 9), height: round32(tier) };
  }
}

export function buildH3NcnnArgs(params: {
  modelDir: string;
  workflow: 't2va' | 'fl2va' | 'ref2va';
  prompt: string;
  width: number;
  height: number;
  frames: number;
  outputPath: string;
  firstImagePath?: string;
  lastImagePath?: string;
  referenceImagePaths?: string[];
  seed?: number;
  loras?: string[];
  roughMode?: number;
  steps?: number;
  ramBudgetMib?: number;
  vramBudgetMib?: number;
  gpu?: number;
  estimateMemory?: boolean;
}): string[] {
  const args: string[] = [
    '-m',
    params.modelDir,
    '-t',
    params.workflow,
    '-p',
    params.prompt,
    '-s',
    `${params.width},${params.height}`,
    '-f',
    String(params.frames),
    '-o',
    params.outputPath,
  ];

  if (params.workflow === 'fl2va') {
    if (params.firstImagePath) args.push('-i', params.firstImagePath);
    if (params.lastImagePath) args.push('--last-image', params.lastImagePath);
  } else if (params.workflow === 'ref2va' && params.referenceImagePaths?.length) {
    for (const refPath of params.referenceImagePaths) {
      args.push('-i', refPath);
    }
  }

  if (params.steps !== undefined && params.steps > 0) args.push('-l', String(params.steps));
  if (params.seed !== undefined) args.push('-r', String(params.seed));
  if (params.roughMode !== undefined) args.push('--rough-mode', String(params.roughMode));
  if (params.gpu !== undefined) args.push('-g', String(params.gpu));
  if (params.ramBudgetMib !== undefined && params.ramBudgetMib >= 0) args.push('--ram-budget', String(params.ramBudgetMib));
  if (params.vramBudgetMib !== undefined && params.vramBudgetMib >= 0) args.push('--vram-budget', String(params.vramBudgetMib));
  for (const loraPath of params.loras ?? []) args.push('--lora', loraPath);
  if (params.estimateMemory) args.push('--estimate-memory');
  return args;
}

export async function testH3NcnnConnection(
  provider: ProviderConfig,
  modelCount: number,
  startedAt: number,
): Promise<ProviderTestResult> {
  const { bin, modelDir } = resolveH3NcnnConfig(provider.baseUrl, provider.notes);
  try {
    await execFileAsync(bin, ['-h'], { timeout: 5_000 });
  } catch (err: unknown) {
    const execErr = err as { code?: string | number; stdout?: string; stderr?: string };
    if (execErr?.code === 'ENOENT' || (!execErr?.stdout && !execErr?.stderr)) {
      return {
        ok: false,
        message: 'h3-ncnn-vulkan binary not runnable. Run setup-h3.sh --engine h3-ncnn first.',
        latencyMs: Date.now() - startedAt,
      };
    }
  }
  const weightsReady = hasH3NcnnWeights(modelDir);
  return {
    ok: true,
    message: weightsReady
      ? 'h3-ncnn-vulkan ready (Vulkan BF16)'
      : 'h3-ncnn-vulkan binary ready, model weights not found yet.',
    modelCount,
    latencyMs: Date.now() - startedAt,
  };
}

export async function verifyH3NcnnEngine(report: LocalH3DoctorReport): Promise<boolean> {
  const service = report.services.find((item) => item.engine === 'h3-ncnn' && item.running);
  if (!service?.binaryPath || !service.endpoint) return false;
  const modelDir = service.endpoint.slice('h3ncnn://'.length);
  if (!hasH3NcnnWeights(modelDir)) return false;
  try {
    await execFileAsync(service.binaryPath, ['-h'], {
      cwd: path.dirname(service.binaryPath),
      timeout: 10_000,
    });
    return true;
  } catch (err: unknown) {
    const execErr = err as { code?: string | number; stdout?: string; stderr?: string };
    return execErr?.code !== 'ENOENT' && Boolean(execErr?.stdout || execErr?.stderr);
  }
}

export function buildH3NcnnConnectMeta(
  report: LocalH3DoctorReport,
  requestedBaseUrl?: string,
  roughMode?: number,
): { baseUrl?: string; notes: string } {
  const svc = report.services.find((item) => item.engine === 'h3-ncnn');
  const baseUrl = svc?.endpoint || requestedBaseUrl?.trim();
  const parts = ['engine=h3-ncnn'];
  if (svc?.binaryPath) parts.push(`h3ncnnBin=${svc.binaryPath}`);
  if (baseUrl?.startsWith('h3ncnn://')) parts.push(`h3ncnnModelDir=${baseUrl.slice('h3ncnn://'.length)}`);
  if (roughMode !== undefined && Number.isInteger(roughMode) && roughMode >= 0 && roughMode <= 3) {
    parts.push(`h3ncnnRoughMode=${roughMode}`);
  }
  return { baseUrl, notes: parts.join('; ') };
}

export interface H3NcnnGenerateInput {
  baseUrl?: string;
  notes?: string;
  model: string;
  prompt: string;
  image?: string | Buffer;
  lastImage?: string | Buffer;
  referenceImages?: Array<string | Buffer>;
  duration?: number;
  resolution?: string;
  aspectRatio?: string;
  seed?: number;
  signal?: AbortSignal;
  onProgress?: (status: string) => void | Promise<void>;
  resolveMedia: (
    input: string | Buffer,
    fallbackName: string,
    signal?: AbortSignal,
  ) => Promise<{ buffer: Buffer; filename: string }>;
}

export async function generateViaH3NcnnCli(
  opts: H3NcnnGenerateInput,
): Promise<{ outputs: Array<{ buffer: Buffer; mimeType: string }>; predictionId: string }> {
  const cfg = resolveH3NcnnConfig(opts.baseUrl, opts.notes);
  if (!hasH3NcnnWeights(cfg.modelDir)) {
    throw new Error(
      `h3-ncnn-vulkan weights not found in "${cfg.modelDir}". Download nihui-szyl/h3-ncnn or run setup-h3.sh --engine h3-ncnn.`,
    );
  }

  const { width, height } = computeH3NcnnDimensions(opts.aspectRatio, opts.resolution);
  const frames = Math.min(362, Math.max(24, Math.round((opts.duration ?? 5) * 24)));
  const binDir = path.dirname(cfg.bin);
  const cwd = binDir && binDir !== '.' && existsSync(binDir) ? binDir : undefined;

  const wantsRef2va =
    opts.model.toLowerCase().includes('ref2va') ||
    (!opts.image && !opts.lastImage && Boolean(opts.referenceImages?.length));
  const workflow: 't2va' | 'fl2va' | 'ref2va' = wantsRef2va
    ? 'ref2va'
    : opts.image || opts.lastImage
      ? 'fl2va'
      : 't2va';

  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'opentv-h3ncnn-'));
  try {
    const outPath = path.join(tmpDir, 'output.webm');
    let firstImagePath: string | undefined;
    let lastImagePath: string | undefined;
    const referenceImagePaths: string[] = [];

    if (workflow === 'fl2va') {
      if (opts.image) {
        const first = await opts.resolveMedia(opts.image, 'first.png', opts.signal);
        firstImagePath = path.join(tmpDir, first.filename);
        await writeFile(firstImagePath, first.buffer);
      }
      if (opts.lastImage) {
        const last = await opts.resolveMedia(opts.lastImage, 'last.png', opts.signal);
        lastImagePath = path.join(tmpDir, last.filename);
        await writeFile(lastImagePath, last.buffer);
      }
    } else if (workflow === 'ref2va') {
      const refs = [...(opts.image ? [opts.image] : []), ...(opts.referenceImages ?? [])];
      for (let i = 0; i < refs.length; i++) {
        const ref = await opts.resolveMedia(refs[i], `ref-${i}.png`, opts.signal);
        const refPath = path.join(tmpDir, ref.filename);
        await writeFile(refPath, ref.buffer);
        referenceImagePaths.push(refPath);
      }
    }

    const args = buildH3NcnnArgs({
      modelDir: cfg.modelDir,
      workflow,
      prompt: opts.prompt,
      width,
      height,
      frames,
      outputPath: outPath,
      firstImagePath,
      lastImagePath,
      referenceImagePaths,
      seed: opts.seed,
      loras: cfg.loras,
      roughMode: cfg.roughMode,
      steps: cfg.steps,
      ramBudgetMib: cfg.ramBudgetMib,
      vramBudgetMib: cfg.vramBudgetMib,
      gpu: cfg.gpu,
    });

    const weightTmpDir = cfg.weightTmpDir || path.join(cfg.modelDir, '.opentv-weight-tmp');
    await mkdir(weightTmpDir, { recursive: true });
    const env = bundledMediaEnv({ H3_WEIGHT_TMPDIR: weightTmpDir });

    await opts.onProgress?.(`Running h3-ncnn-vulkan (${workflow}, ${width}x${height}, ${frames} frames)...`);

    await new Promise<void>((resolve, reject) => {
      const child = spawn(cfg.bin, args, {
        cwd,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      let outputTail = '';

      const onAbort = () => {
        void stopChild(child);
        reject(new Error('h3-ncnn-vulkan generation cancelled'));
      };
      if (opts.signal) {
        if (opts.signal.aborted) {
          onAbort();
          return;
        }
        opts.signal.addEventListener('abort', onAbort, { once: true });
      }

      const handleChunk = (chunk: Buffer) => {
        const text = chunk.toString('utf8');
        outputTail = (outputTail + text).slice(-2000);
        const lines = text
          .split(/[\r\n]+/)
          .map((s) => s.trim())
          .filter((s) => s && !s.startsWith('[mvk-info]') && !s.startsWith('VK_'));
        const lastLine = lines.pop();
        if (lastLine) void opts.onProgress?.(lastLine);
      };

      child.stdout?.on('data', handleChunk);
      child.stderr?.on('data', handleChunk);
      child.on('error', (err) => {
        opts.signal?.removeEventListener('abort', onAbort);
        reject(new Error(`Failed to launch h3-ncnn-vulkan binary "${cfg.bin}": ${err.message}`));
      });
      child.on('close', (code) => {
        opts.signal?.removeEventListener('abort', onAbort);
        if (code === 0) resolve();
        else reject(new Error(`h3-ncnn-vulkan exited with code ${code}: ${outputTail.trim() || 'no output'}`));
      });
    });

    const buffer = await readFile(outPath);
    return {
      outputs: [{ buffer, mimeType: 'video/webm' }],
      predictionId: `h3ncnn-${Date.now().toString(36)}`,
    };
  } finally {
    await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
