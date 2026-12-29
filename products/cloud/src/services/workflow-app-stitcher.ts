import { execFile, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { dramaFrameFilter, finishDramaVideo, prepareDramaFinish, resolveDramaCanvas, type DramaFinishingPlan } from './workflow-app-drama-finish.ts';
import type { StoragePort } from '../contracts/storage.ts';
import type { Logger } from '../infra/logger.ts';
import { buildRenderSubprocessEnv } from '../workers/render-env.ts';

const execFileAsync = promisify(execFile);

function resolveFfmpegBin(): string {
  return 'ffmpeg';
}

function resolveFfprobeBin(): string {
  return 'ffprobe';
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function buildStitchSubprocessEnv(
  workDir: string,
  sourceEnv?: NodeJS.ProcessEnv,
): Record<string, string> {
  return buildRenderSubprocessEnv({
    ephemeralHomeDir: path.join(workDir, 'home'),
    ephemeralTmpDir: path.join(workDir, 'tmp'),
    ...(sourceEnv ? { sourceEnv } : {}),
  });
}

let cachedHasLocalFfmpeg: boolean | null = null;
export function hasLocalFfmpegBinary(): boolean {
  if (cachedHasLocalFfmpeg !== null) return cachedHasLocalFfmpeg;
  try {
    const env = buildRenderSubprocessEnv({
      ephemeralHomeDir: os.tmpdir(),
      ephemeralTmpDir: os.tmpdir(),
    });
    execFileSync(resolveFfmpegBin(), ['-version'], { stdio: 'ignore', timeout: 3_000, env });
    cachedHasLocalFfmpeg = true;
  } catch {
    // fail-open: stateless api containers intentionally omit ffmpeg and delegate stitch to worker-media.
    cachedHasLocalFfmpeg = false;
  }
  return cachedHasLocalFfmpeg;
}

export function isLikelyVideoContainer(buf: Buffer): boolean {
  if (buf.byteLength < 64) return false;
  if (buf.subarray(4, 8).toString('ascii') === 'ftyp') return true;
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return true;
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'AVI ') {
    return true;
  }
  return false;
}

export interface ProbedClipMeta {
  readonly width: number;
  readonly height: number;
  readonly durationSec: number;
  readonly videoDurationSec?: number;
  readonly hasAudio: boolean;
  readonly frameRate?: number;
  readonly frameRateDenominator?: number;
  readonly videoCodec?: string;
  readonly pixFmt?: string;
  readonly audioCodec?: string;
  readonly audioSampleRate?: string;
  readonly audioChannels?: number;
}

export class DramaClipAspectError extends Error {
  readonly clipIndices: readonly number[];
  readonly expectedAspectRatio: string;
  readonly durationClipIndices: readonly number[];

  constructor(clipIndices: readonly number[], expectedAspectRatio: string, durationClipIndices: readonly number[] = []) {
    super(`Expected ${expectedAspectRatio} video for clips ${clipIndices.join(', ')}.`);
    this.name = 'DramaClipAspectError';
    this.clipIndices = clipIndices;
    this.expectedAspectRatio = expectedAspectRatio;
    this.durationClipIndices = durationClipIndices;
  }
}

export class DramaClipDurationError extends Error {
  readonly clipIndices: readonly number[];

  constructor(clipIndices: readonly number[]) {
    super(`Unexpected video duration for clips ${clipIndices.join(', ')}.`);
    this.name = 'DramaClipDurationError';
    this.clipIndices = clipIndices;
  }
}

export function validateDramaClips(probed: readonly ProbedClipMeta[], timeline: ReturnType<typeof prepareDramaFinish>) {
  if (probed.length !== timeline.scenes.length) throw new Error('Missing video metadata for drama ad finishing.');
  const canvas = resolveDramaCanvas(probed, timeline.aspectRatio);
  const { targetRatio } = canvas;
  const wrongAspect: number[] = [];
  const wrongDuration: number[] = [];
  // Apply the original template's gateway tolerances before any copy, encode or upload.
  // Report the full batch so a retry can retain every other clip.
  for (const [i, meta] of probed.entries()) {
    const scene = timeline.scenes[i];
    const ratio = meta.width / meta.height;
    if (targetRatio !== undefined && !(ratio >= targetRatio - 0.02 && ratio <= targetRatio + 0.02)) {
      wrongAspect.push(scene.index);
    }
    // An audio tail must not conceal a short video stream.
    const videoSec = meta.videoDurationSec ?? meta.durationSec;
    if (!(videoSec >= scene.duration - 0.65 && meta.durationSec >= scene.duration - 0.65 &&
        (!timeline.aspectRatio || meta.durationSec <= scene.duration + 0.65))) {
      wrongDuration.push(scene.index);
    }
  }
  if (timeline.aspectRatio && wrongAspect.length) {
    throw new DramaClipAspectError(wrongAspect, timeline.aspectRatio, wrongDuration);
  }
  if (wrongDuration.length) throw new DramaClipDurationError(wrongDuration);
  // finish.assemble uses the first accepted source's native dimensions.
  if (timeline.templateId) return { width: probed[0].width, height: probed[0].height, targetRatio };
  return canvas;
}

// Match finish.assemble exactly. Each scene is rounded independently on the
// first source's frame clock. Comparing the sum with integer script seconds can
// reject a correct export even when every individual cut is frame-accurate.
export function dramaDeliverySeconds(
  timeline: ReturnType<typeof prepareDramaFinish>,
  first: Pick<ProbedClipMeta, 'frameRate' | 'frameRateDenominator'>,
): number {
  if (!timeline.templateId) return timeline.duration;
  const { frameRate, frameRateDenominator } = first;
  const fps = frameRate && frameRate >= 12 && frameRate <= 60 && (frameRateDenominator ?? 1) <= 1001
    ? frameRate : 24;
  let frames = 0;
  for (const scene of timeline.scenes) {
    const exact = scene.duration * fps;
    const lower = Math.floor(exact);
    // Python round() selects the even neighbour on an exact half frame.
    frames += exact - lower === 0.5 && lower % 2 === 0 ? lower : Math.round(exact);
  }
  return frames / fps;
}

export function validateDramaDelivery(
  name: string,
  output: ProbedClipMeta | null,
  canvas: { width: number; height: number },
  seconds: number,
): void {
  if (!output) throw new Error('Cannot read the finished ' + name + ' video.');
  if (!output.hasAudio) throw new Error('Missing audio track in the ' + name + ' video.');
  if (output.width !== canvas.width || output.height !== canvas.height) {
    throw new Error(`Unexpected ${name} dimensions: ${output.width}x${output.height}, expected ${canvas.width}x${canvas.height}.`);
  }
  for (const [track, measured] of [['video', output.videoDurationSec], ['container', output.durationSec]] as const) {
    if (measured !== undefined && !(measured >= seconds - 0.09 && measured <= seconds + 0.09)) {
      throw new Error(`Unexpected ${name} ${track} duration: ${measured.toFixed(3)}s, expected ${seconds.toFixed(3)}s.`);
    }
  }
}

export function buildFfprobeClipArgs(filePath: string): string[] {
  return ['-v', 'error', '-protocol_whitelist', 'file', '-print_format', 'json', '-show_streams', '-show_format', filePath];
}

export function buildFfmpegSingleClipArgs(clipPath: string, cleanPath: string): string[] {
  return ['-y', '-protocol_whitelist', 'file', '-i', clipPath, '-c', 'copy', '-movflags', '+faststart', cleanPath];
}

export function buildFfmpegConcatCopyArgs(concatPath: string, cleanPath: string): string[] {
  return [
    '-y',
    '-protocol_whitelist',
    'file',
    '-f',
    'concat',
    '-safe',
    '0',
    '-i',
    concatPath,
    '-c',
    'copy',
    '-movflags',
    '+faststart',
    cleanPath,
  ];
}

export function buildFfmpegNormalizeConcatArgs(
  clipPaths: readonly string[],
  probed: readonly ProbedClipMeta[],
  cleanPath: string,
  format?: string | ReturnType<typeof resolveDramaCanvas>,
): string[] {
  const canvas = typeof format === 'object' ? format : resolveDramaCanvas(probed, format);
  const anyAudio = probed.some((m) => m.hasAudio);
  const ffmpegArgs: string[] = ['-y'];
  for (const clipPath of clipPaths) {
    ffmpegArgs.push('-protocol_whitelist', 'file', '-i', clipPath);
  }

  const filterParts: string[] = [];
  const concatRefs: string[] = [];
  for (let i = 0; i < clipPaths.length; i += 1) {
    const meta = probed[i];
    filterParts.push(
      `[${i}:v]${dramaFrameFilter(canvas)},fps=24,format=yuv420p[v${i}]`,
    );
    if (anyAudio) {
      if (meta.hasAudio) {
        filterParts.push(`[${i}:a]aresample=44100:async=1,aformat=sample_fmts=fltp:channel_layouts=stereo[a${i}]`);
      } else {
        filterParts.push(`anullsrc=r=44100:cl=stereo:d=${meta.durationSec.toFixed(3)}[a${i}]`);
      }
      concatRefs.push(`[v${i}][a${i}]`);
    } else {
      concatRefs.push(`[v${i}]`);
    }
  }

  if (anyAudio) {
    filterParts.push(`${concatRefs.join('')}concat=n=${clipPaths.length}:v=1:a=1[vout][aout]`);
    ffmpegArgs.push(
      '-filter_complex',
      filterParts.join(';'),
      '-map',
      '[vout]',
      '-map',
      '[aout]',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '20',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-movflags',
      '+faststart',
      cleanPath,
    );
  } else {
    filterParts.push(`${concatRefs.join('')}concat=n=${clipPaths.length}:v=1:a=0[vout]`);
    ffmpegArgs.push(
      '-filter_complex',
      filterParts.join(';'),
      '-map',
      '[vout]',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '20',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      cleanPath,
    );
  }

  return ffmpegArgs;
}

export interface SubtitleBurnOptions {
  readonly fontName?: string;
  readonly fontsDir?: string;
}

function escapeFfmpegFilterPath(filePath: string): string {
  return filePath.replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

function sanitizeAssFontName(fontName: string): string {
  return fontName.replace(/[,':;\\[\]{}]/g, '').trim();
}

export function buildFfmpegSubtitleBurnArgs(
  cleanPath: string,
  srtPath: string,
  finalPath: string,
  options?: SubtitleBurnOptions,
): string[] {
  const escapedSrt = escapeFfmpegFilterPath(srtPath);
  const fontsDirClause = options?.fontsDir
    ? `:fontsdir='${escapeFfmpegFilterPath(options.fontsDir)}'`
    : '';
  const safeFontName = options?.fontName ? sanitizeAssFontName(options.fontName) : '';
  const fontStylePrefix = safeFontName ? `FontName=${safeFontName},` : '';
  return [
    '-y',
    '-protocol_whitelist',
    'file',
    '-i',
    cleanPath,
    '-vf',
    `subtitles='${escapedSrt}'${fontsDirClause}:force_style='${fontStylePrefix}FontSize=13,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,Outline=1.5,MarginV=54'`,
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '20',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'copy',
    '-movflags',
    '+faststart',
    finalPath,
  ];
}

async function probeVideoClip(filePath: string, env: Record<string, string>): Promise<ProbedClipMeta | null> {
  try {
    const { stdout } = await execFileAsync(resolveFfprobeBin(), buildFfprobeClipArgs(filePath), {
      timeout: 15_000,
      maxBuffer: 4 * 1024 * 1024,
      env,
    });
    const parsed = JSON.parse(stdout) as {
      streams?: Array<{
        codec_type?: string;
        avg_frame_rate?: string;
        codec_name?: string;
        pix_fmt?: string;
        width?: number;
        height?: number;
        duration?: string;
        sample_rate?: string;
        channels?: number;
      }>;
      format?: { duration?: string };
    };
    const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
    const video = streams.find((s) => s.codec_type === 'video');
    if (!video) return null;
    const width = Math.floor(Number(video.width) / 2) * 2;
    const height = Math.floor(Number(video.height) / 2) * 2;
    const videoDurationSec = Number(video.duration);
    const containerSec = Number(parsed.format?.duration);
    const durationSec = Number.isFinite(containerSec) && containerSec > 0 ? containerSec : videoDurationSec;
    if (!(width > 0 && height > 0 && Number.isFinite(durationSec) && durationSec > 0)) return null;
    const [num, den] = String(video.avg_frame_rate ?? '').split('/').map(Number);
    const audio = streams.find((s) => s.codec_type === 'audio');
    return {
      width,
      height,
      durationSec,
      ...(Number.isFinite(videoDurationSec) ? { videoDurationSec } : {}),
      hasAudio: Boolean(audio),
      ...(den && Number.isFinite(num / den) ? { frameRate: num / den, frameRateDenominator: den } : {}),
      videoCodec: video.codec_name,
      pixFmt: video.pix_fmt,
      audioCodec: audio?.codec_name,
      audioSampleRate: audio?.sample_rate,
      audioChannels: audio?.channels,
    };
  } catch {
    // fail-open: caller decides whether missing probe metadata requires failing or normalized re-encode.
    return null;
  }
}

function canStreamCopyConcat(probed: readonly ProbedClipMeta[]): boolean {
  if (probed.length < 2) return false;
  const first = probed[0];
  if (!first?.videoCodec) return false;
  return probed.every(
    (m) =>
      m.width === first.width &&
      m.height === first.height &&
      m.videoCodec === first.videoCodec &&
      m.pixFmt === first.pixFmt &&
      m.hasAudio === first.hasAudio &&
      (!first.hasAudio ||
        (m.audioCodec === first.audioCodec &&
          m.audioSampleRate === first.audioSampleRate &&
          m.audioChannels === first.audioChannels)),
  );
}

const PREFERRED_CJK_FONT_PATTERNS: readonly RegExp[] = [
  /^Noto Sans CJK SC$/i,
  /^Noto Sans CJK/i,
  /^PingFang SC$/i,
  /^Source Han Sans SC$/i,
  /^Source Han Sans/i,
  /^Hiragino Sans GB$/i,
  /^Microsoft YaHei$/i,
  /^WenQuanYi/i,
];

export function selectPreferredCjkFontFamily(fcListOutput: string): string | null {
  const families: string[] = [];
  const seen = new Set<string>();
  for (const rawLine of fcListOutput.split(/\r?\n/)) {
    for (const segment of rawLine.split(',')) {
      const cleaned = sanitizeAssFontName(segment);
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      families.push(cleaned);
    }
  }
  if (families.length === 0) return null;
  for (const pattern of PREFERRED_CJK_FONT_PATTERNS) {
    const matched = families.find((family) => pattern.test(family));
    if (matched) return matched;
  }
  return families[0];
}

async function resolveCjkFontFamily(env: Record<string, string>): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('fc-list', [':lang=zh', 'family'], {
      timeout: 3_000,
      maxBuffer: 512 * 1024,
      env,
    });
    return selectPreferredCjkFontFamily(stdout);
  } catch {
    // fail-open: skip burning CJK subtitles if fontconfig/CJK fonts are unavailable.
    return null;
  }
}

function resolveContainerFontsDir(): string | undefined {
  if (existsSync('/app/fonts/noto')) return '/app/fonts/noto';
  if (existsSync('/app/fonts')) return '/app/fonts';
  return undefined;
}

export interface WorkflowAppStitchResult {
  readonly cleanStorageKey: string;
  readonly cleanBytes: number;
  readonly finalStorageKey: string;
  readonly finalBytes: number;
  readonly usedFfmpeg: boolean;
  readonly alignedSrt?: string;
  readonly roughCut?: { storageKey: string; bytes: number };
  readonly durationSec?: number;
}

export interface WorkflowAppStitchPort {
  stitchDramaAd(input: {
    workspaceId: string;
    runId: string;
    clips: readonly { index: number; buffer: Buffer }[];
    srt: string;
    finish?: DramaFinishingPlan;
  }): Promise<WorkflowAppStitchResult>;
}

export function createFfmpegWorkflowAppStitcher(
  storage?: Pick<StoragePort, 'putObject'>,
  logger?: Logger,
): WorkflowAppStitchPort {
  return {
    async stitchDramaAd({ workspaceId, runId, clips, srt, finish }) {
      const cleanStorageKey = `workspaces/${workspaceId}/workflow-apps/${runId}/clean.mp4`;
      const finalStorageKey = `workspaces/${workspaceId}/workflow-apps/${runId}/final.mp4`;

      const sortedClips = [...clips].sort((a, b) => a.index - b.index);
      if (sortedClips.length === 0) {
        throw new Error('Cannot stitch video: no completed shot clips available');
      }
      for (const clip of sortedClips) {
        if (!clip.buffer || clip.buffer.byteLength === 0) {
          throw new Error(`Cannot stitch video: clip #${clip.index} is missing or empty`);
        }
        if (!isLikelyVideoContainer(clip.buffer)) {
          throw new Error(`Cannot stitch video: clip #${clip.index} is not a recognized video container`);
        }
      }

      const ffmpegBin = resolveFfmpegBin();
      const timeline = finish ? prepareDramaFinish(finish, sortedClips.map(c => c.index)) : undefined;
      const tempDir = await mkdtemp(path.join(os.tmpdir(), 'od-wf-stitch-'));
      let cleanBytesBuf: Buffer;
      let finalBytesBuf: Buffer;
      let durationSec: number | undefined;
      let alignedSrt: string | undefined;
      let roughCut: WorkflowAppStitchResult['roughCut'];

      try {
        await Promise.all([
          mkdir(path.join(tempDir, 'home'), { recursive: true }),
          mkdir(path.join(tempDir, 'tmp'), { recursive: true }),
        ]);
        const subprocessEnv = buildStitchSubprocessEnv(tempDir);

        const clipPaths: string[] = [];
        for (const clip of sortedClips) {
          // The original assembly contract uses consecutive 01.mp4, 02.mp4, ...
          const slot = timeline?.templateId ? pad2(clipPaths.length + 1) : `shot_${pad2(clip.index)}`;
          const clipPath = path.join(tempDir, `${slot}.mp4`);
          await writeFile(clipPath, clip.buffer);
          clipPaths.push(clipPath);
        }
        const srtPath = path.join(tempDir, 'subtitles.srt');
        const cleanPath = path.join(tempDir, 'clean.mp4');
        const finalPath = path.join(tempDir, 'final.mp4');
        await writeFile(srtPath, srt, 'utf8');

        const probed: ProbedClipMeta[] = [];
        for (let i = 0; i < clipPaths.length; i += 1) {
          const meta = await probeVideoClip(clipPaths[i], subprocessEnv);
          if (!meta) {
            throw new Error(`Cannot stitch video: failed to probe clip #${sortedClips[i].index}`);
          }
          probed.push(meta);
        }

        const canvas = timeline ? validateDramaClips(probed, timeline) : resolveDramaCanvas(probed);
        const assemblyPath = timeline ? path.join(tempDir, 'rough.mp4') : cleanPath;
        const matchesCanvas = probed[0].width === canvas.width && probed[0].height === canvas.height;
        if (clipPaths.length === 1 && matchesCanvas) {
          await execFileAsync(ffmpegBin, buildFfmpegSingleClipArgs(clipPaths[0], assemblyPath), {
            timeout: 120_000,
            maxBuffer: 16 * 1024 * 1024,
            env: subprocessEnv,
          });
        } else {
          const expectedTotalSec = probed.reduce((sum, m) => sum + m.durationSec, 0);
          let streamCopied = false;

          if (matchesCanvas && canStreamCopyConcat(probed)) {
            const concatPath = path.join(tempDir, 'concat.txt');
            const concatLines = clipPaths.map((clipPath) => `file '${clipPath.replace(/'/g, "'\\''")}'`);
            await writeFile(concatPath, `${concatLines.join('\n')}\n`, 'utf8');
            try {
              await execFileAsync(ffmpegBin, buildFfmpegConcatCopyArgs(concatPath, assemblyPath), {
                timeout: 30_000,
                maxBuffer: 16 * 1024 * 1024,
                env: subprocessEnv,
              });
              const copiedMeta = await probeVideoClip(assemblyPath, subprocessEnv);
              if (copiedMeta && copiedMeta.durationSec >= expectedTotalSec * 0.85) {
                streamCopied = true;
              } else {
                logger?.warn('FFmpeg stream-copy concat duration mismatch; falling back to normalized re-encode', {
                  runId,
                  expectedTotalSec,
                  actualDurationSec: copiedMeta?.durationSec ?? null,
                });
              }
            } catch (copyErr) {
              logger?.warn('FFmpeg stream-copy concat failed; falling back to normalized re-encode', {
                runId,
                error: copyErr instanceof Error ? copyErr.message : String(copyErr),
              });
            }
          }

          if (!streamCopied) {
            await execFileAsync(ffmpegBin, buildFfmpegNormalizeConcatArgs(clipPaths, probed, assemblyPath, canvas), {
              timeout: 180_000,
              maxBuffer: 16 * 1024 * 1024,
              env: subprocessEnv,
            });
          }
        }

        if (timeline) {
          const font = timeline.cues.length ? await resolveCjkFontFamily(subprocessEnv) : null;
          if (!font && timeline.cues.some(cue => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(cue.text))) {
            throw new Error('Cannot finish drama subtitles without a CJK font.');
          }
          alignedSrt = await finishDramaVideo({
            dir: tempDir, env: subprocessEnv, clips: clipPaths, metadata: probed, timeline,
            font, fontsDir: resolveContainerFontsDir(), ffmpeg: ffmpegBin,
          });
          const roughMeta = await probeVideoClip(assemblyPath, subprocessEnv);
          if (roughMeta?.width !== canvas.width || roughMeta.height !== canvas.height) {
            throw new Error('Drama rough cut failed: check output dimensions.');
          }
          durationSec = dramaDeliverySeconds(timeline, probed[0]);
          for (const output of [cleanPath, finalPath]) {
            const result = await probeVideoClip(output, subprocessEnv);
            validateDramaDelivery(output === cleanPath ? 'clean' : 'final', result, canvas, durationSec);
          }
          const roughBytes = await readFile(assemblyPath);
          roughCut = { storageKey: `workspaces/${workspaceId}/workflow-apps/${runId}/rough.mp4`, bytes: roughBytes.length };
          await storage?.putObject(roughCut.storageKey, roughBytes, 'video/mp4', roughBytes.length);
          cleanBytesBuf = await readFile(cleanPath);
          finalBytesBuf = await readFile(finalPath);
        } else {
          // Compatibility path for direct, pre-timed SRT-only stitch requests.
          cleanBytesBuf = await readFile(cleanPath);
          const stitchedMeta = await probeVideoClip(cleanPath, subprocessEnv);
          if (stitchedMeta?.durationSec) {
            durationSec = Math.round(stitchedMeta.durationSec);
          }

          const srtHasNonAscii = /[^\x00-\x7f]/.test(srt);
          const cjkFontFamily =
            srt.trim().length > 0 && srtHasNonAscii ? await resolveCjkFontFamily(subprocessEnv) : null;
          const canBurnSubtitles = srt.trim().length > 0 && (!srtHasNonAscii || Boolean(cjkFontFamily));
          const fontsDir = resolveContainerFontsDir();
          if (canBurnSubtitles) {
            try {
              await execFileAsync(
                ffmpegBin,
                buildFfmpegSubtitleBurnArgs(cleanPath, srtPath, finalPath, {
                  ...(cjkFontFamily ? { fontName: cjkFontFamily } : {}),
                  ...(fontsDir ? { fontsDir } : {}),
                }),
                {
                  timeout: 180_000,
                  maxBuffer: 16 * 1024 * 1024,
                  env: subprocessEnv,
                },
              );
              finalBytesBuf = await readFile(finalPath);
            } catch (subErr) {
              // fail-open: preserve clean stitched video if libass/subtitles filter is unavailable in container.
              logger?.warn('FFmpeg subtitle burn-in failed; publishing clean stitched video as final output', {
                runId,
                cjkFontFamily,
                fontsDir: fontsDir ?? null,
                error: subErr instanceof Error ? subErr.message : String(subErr),
              });
              finalBytesBuf = cleanBytesBuf;
            }
          } else {
            if (srt.trim().length > 0 && srtHasNonAscii) {
              logger?.warn(
                'Skipping CJK subtitle burn-in because no CJK font was detected by fc-list; publishing clean video as final output',
                { runId, fontsDir: fontsDir ?? null },
              );
            }
            finalBytesBuf = cleanBytesBuf;
          }
        }
      } finally {
        await rm(tempDir, { recursive: true, force: true }).catch((err) => {
          logger?.warn('Failed to clean temporary workflow stitch directory', {
            tempDir,
            error: err instanceof Error ? err.message : String(err),
          });
        });
      }

      if (storage) {
        await storage.putObject(cleanStorageKey, cleanBytesBuf, 'video/mp4', cleanBytesBuf.byteLength);
        await storage.putObject(finalStorageKey, finalBytesBuf, 'video/mp4', finalBytesBuf.byteLength);
      }

      return {
        cleanStorageKey,
        cleanBytes: cleanBytesBuf.byteLength,
        finalStorageKey,
        finalBytes: finalBytesBuf.byteLength,
        usedFfmpeg: true,
        ...(roughCut ? { roughCut } : {}),
        ...(alignedSrt !== undefined ? { alignedSrt } : {}),
        ...(durationSec !== undefined ? { durationSec } : {}),
      };
    },
  };
}
