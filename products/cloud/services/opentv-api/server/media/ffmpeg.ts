import { renderCaptions } from './appkit-captions.ts';
import type { SubtitleStyleKind } from '../../../../packages/opentv-shared/types.ts';
import { editorAss } from './editor-captions.ts';
import { runCommand as execFileAsync } from '../child-processes.ts';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { findExecutable, pathCandidates, toolPath } from '../executables.ts';
import { REPO_ROOT } from '../paths.ts';


const IMAGE_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.bmp',
  '.gif',
  '.avif',
]);

export interface MediaToolStatus {
  ffmpegAvailable: boolean;
  ffprobeAvailable: boolean;
  ffmpegPath?: string;
  ffprobePath?: string;
}

export interface MediaProbeResult {
  durationSec: number;
  /** The container can outlast the picture (for example, a longer audio track). */
  videoDurationSec?: number;
  width: number;
  height: number;
  hasAudio: boolean;
  hasVideo: boolean;
  videoCodec?: string;
  audioCodec?: string;
  fps?: number;
  sizeBytes?: number;
}

export interface StitchClipInput {
  path: string;
  durationSec?: number;
  trimStartSec?: number;
  trimEndSec?: number;
  volume?: number;
  speed?: number;
  muted?: boolean;
  brightness?: number;
  contrast?: number;
  saturation?: number;
  filterPreset?: string;
  transitionIn?: string;
  transitionDurationSec?: number;
}

export interface StitchAudioInput {
  path: string;
  role?: 'voiceover' | 'bgm' | 'sfx';
  startSec?: number;
  clipIndex?: number;
  volume?: number;
  loop?: boolean;
  trimStartSec?: number;
  durationSec?: number;
  muted?: boolean;
}

export interface SubtitleCue {
  style?: SubtitleStyleKind;
  startSec: number;
  endSec: number;
  text: string;
}

export interface StitchOptions {
  signal?: AbortSignal;
  onProgress?: (percent: number) => void;
  clips: StitchClipInput[];
  /** Input probes collected for automatic captions during this stitch only. */
  sourceProbes?: ReadonlyMap<string, MediaProbeResult>;
  audioTracks?: StitchAudioInput[];
  outputPath: string;
  width?: number;
  height?: number;
  fps?: number;
  subtitlesSrt?: string;
  subtitles?: SubtitleCue[];
  /** Render into the video pixels instead of attaching a selectable mov_text track. */
  burnSubtitles?: boolean;
  keepClipAudio?: boolean;
  /** De-click original sound at hard cuts, without overlapping or moving clips. */
  smoothClipAudio?: boolean;
}

export interface StitchResult {
  outputPath: string;
  srtPath?: string;
  durationSec: number;
  width: number;
  height: number;
  sizeBytes: number;
  hasAudio: boolean;
}

function formatSrtTimestamp(seconds: number): string {
  const safe = Math.max(0, seconds);
  const totalMs = Math.round(safe * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const s = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export function buildSrtFromCues(cues: SubtitleCue[]): string {
  return cues
    .filter((c) => c.text && c.text.trim().length > 0)
    .map((cue, idx) => {
      const start = formatSrtTimestamp(cue.startSec);
      const end = formatSrtTimestamp(Math.max(cue.startSec + 0.5, cue.endSec));
      return `${idx + 1}\n${start} --> ${end}\n${cue.text.trim()}\n`;
    })
    .join('\n');
}

export function buildSrtFromShots(
  shots: Array<{ dialogue?: string; scene?: string; durationSec?: number;
    lines?: { startSec: number; endSec: number; text: string }[] }>,
  clipDurations: number[] = [],
): string {
  const cues: SubtitleCue[] = [];
  let cursor = 0;
  for (let i = 0; i < shots.length; i++) {
    const shot = shots[i];
    const dur = Math.max(
      0.5,
      clipDurations[i] ?? shot.durationSec ?? 5,
    );
    if (shot.lines) {
      for (const line of shot.lines) {
        const start = Math.max(0, line.startSec);
        const end = Math.min(dur, line.endSec);
        if (end > start && line.text.trim()) cues.push({ startSec: cursor + start, endSec: cursor + end, text: line.text.trim() });
      }
      cursor += dur;
      continue;
    }
    const text = (shot.dialogue || shot.scene || '').trim();
    if (text) {
      cues.push({
        startSec: cursor,
        endSec: cursor + Math.max(0.8, dur - 0.15),
        text,
      });
    }
    cursor += dur;
  }
  return buildSrtFromCues(cues);
}

export async function buildEditorSrt(
  shots: Parameters<typeof buildSrtFromShots>[0],
  clips: StitchClipInput[],
  signal?: AbortSignal,
  sourceProbes = new Map<string, MediaProbeResult>(),
): Promise<string> {
  const durations: number[] = [];
  for (const [index, clip] of clips.entries()) {
    signal?.throwIfAborted();
    if (clip.durationSec && clip.durationSec > 0) {
      durations.push(clip.durationSec);
    } else if (IMAGE_EXTENSIONS.has(path.extname(clip.path).toLowerCase())) {
      durations.push(3);
    } else {
      const file = path.resolve(clip.path);
      let probe = sourceProbes.get(file);
      if (!probe) {
        try {
          probe = await ffmpegMedia.probeMedia(file, signal);
        } catch {
          // A transient failure here must not mask cancellation or skip the renderer's own checks.
          signal?.throwIfAborted();
        }
      }
      const measured = probe?.videoDurationSec ?? probe?.durationSec;
      if (probe && measured && measured > 0) {
        sourceProbes.set(file, probe);
        durations.push(measured);
      } else {
        const fallback = shots[index]?.durationSec;
        if (!fallback || fallback <= 0) throw new Error(`Cannot determine duration for subtitle clip ${index + 1}`);
        durations.push(fallback);
      }
    }
  }
  return buildSrtFromShots(shots, durations);
}

type MediaBinaries = { ffmpeg?: string; ffprobe?: string };
let cachedBinaryPaths: { key: string; paths: MediaBinaries } | undefined;

export async function resolveMediaBinaries(): Promise<MediaBinaries> {
  const env = process.env;
  const search = toolPath(env);
  const key = JSON.stringify([search, env.FFMPEG_PATH, env.FFPROBE_PATH]);
  if (cachedBinaryPaths?.key === key) return cachedBinaryPaths.paths;
  const windows = process.platform === 'win32';
  const ext = windows ? '.exe' : '';
  const standardDirs = windows ? [] : ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'];
  const candidates = (name: string, sibling?: string) => [
    ...(import.meta.url.endsWith('.mjs') ? [path.join(REPO_ROOT, 'media', name + ext)] : []),
    sibling,
    ...standardDirs.map(dir => path.join(dir, name)),
    ...pathCandidates([name + ext], search),
  ];
  const ffmpeg = await findExecutable([env.FFMPEG_PATH, ...candidates('ffmpeg')]);
  const sibling = ffmpeg && path.join(path.dirname(ffmpeg), 'ffprobe' + ext);
  const ffprobe = await findExecutable([env.FFPROBE_PATH, ...candidates('ffprobe', sibling)]);
  cachedBinaryPaths = { key, paths: { ffmpeg, ffprobe } };
  return cachedBinaryPaths.paths;
}

export async function getMediaToolStatus(): Promise<MediaToolStatus> {
  const { ffmpeg, ffprobe } = await resolveMediaBinaries();
  return {
    ffmpegAvailable: Boolean(ffmpeg),
    ffprobeAvailable: Boolean(ffprobe),
    ffmpegPath: ffmpeg,
    ffprobePath: ffprobe,
  };
}

function parseFrameRate(raw?: string): number | undefined {
  if (!raw) return undefined;
  const parts = raw.split('/');
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      return Number((num / den).toFixed(2));
    }
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

export async function probeMedia(filePath: string, signal?: AbortSignal, allowedFormats?: string): Promise<MediaProbeResult> {
  const { ffprobe } = await resolveMediaBinaries();
  if (!ffprobe) {
    throw new Error('ffprobe binary not found; set FFPROBE_PATH or install ffmpeg');
  }
  const fileStat = await stat(filePath);
  const ext = path.extname(filePath).toLowerCase();

  const { stdout } = await execFileAsync(
    ffprobe,
    [
      '-v',
      'quiet',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      ...(allowedFormats ? ['-protocol_whitelist', 'file', '-format_whitelist', allowedFormats] : []),
      filePath,
    ],
    { signal, timeout: 15000, maxBuffer: 4 * 1024 * 1024 },
  );

  const parsed = JSON.parse(stdout) as {
    format?: { duration?: string };
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      width?: number;
      height?: number;
      avg_frame_rate?: string;
      r_frame_rate?: string;
      duration?: string;
    }>;
  };

  const streams = parsed.streams ?? [];
  const videoStream = streams.find((s) => s.codec_type === 'video');
  const audioStream = streams.find((s) => s.codec_type === 'audio');

  const rawDuration =
    Number(parsed.format?.duration) ||
    Number(videoStream?.duration) ||
    Number(audioStream?.duration) ||
    0;

  const isStaticImage = IMAGE_EXTENSIONS.has(ext);
  const durationSec = isStaticImage
    ? 0
    : Number.isFinite(rawDuration)
      ? Number(rawDuration.toFixed(3))
      : 0;

  const videoDurationSec = Number(videoStream?.duration);
  return {
    durationSec,
    ...(Number.isFinite(videoDurationSec) && videoDurationSec > 0 ? { videoDurationSec } : {}),
    width: videoStream?.width ?? 0,
    height: videoStream?.height ?? 0,
    hasAudio: Boolean(audioStream),
    hasVideo: Boolean(videoStream),
    videoCodec: videoStream?.codec_name,
    audioCodec: audioStream?.codec_name,
    fps: parseFrameRate(videoStream?.avg_frame_rate ?? videoStream?.r_frame_rate),
    sizeBytes: fileStat.size,
  };
}

async function runFfmpeg(ffmpegBin: string, args: string[], timeout = 300_000, signal?: AbortSignal, cwd?: string): Promise<string> {
  signal?.throwIfAborted();
  try {
    const { stdout } = await execFileAsync(ffmpegBin, args, { cwd, timeout, signal, maxBuffer: 16 * 1024 * 1024 });
    signal?.throwIfAborted();
    return stdout;
  } catch (error) {
    signal?.throwIfAborted();
    const err = error as Error & { stderr?: string };
    const stderrTail = err.stderr ? err.stderr.slice(-1200) : err.message;
    throw new Error(`FFmpeg failed: ${stderrTail}`);
  }
}

const encoders = new Map<string, Promise<string>>();

async function probeEncoder(ffmpeg: string): Promise<string> {
  const stdout = await runFfmpeg(ffmpeg, ['-hide_banner', '-encoders'], 15_000);
  if (/\blibx264\b/.test(stdout)) return 'libx264';
  if (/\blibopenh264\b/.test(stdout)) return 'libopenh264';
  throw new Error('FFmpeg needs libopenh264 or libx264 to export H.264 video');
}

export async function videoEncoderArgs(ffmpeg: string, width: number, height: number, fps: number): Promise<string[]> {
  if (![width, height].every(n => Number.isSafeInteger(n) && n > 0) || !Number.isFinite(fps) || fps <= 0) {
    throw new Error('Expected positive integer width and height and a positive finite frame rate');
  }
  // Share concurrent probes, but allow a retry after a timeout or transient failure.
  let probe = encoders.get(ffmpeg);
  if (!probe) {
    probe = probeEncoder(ffmpeg).catch(error => {
      encoders.delete(ffmpeg);
      throw error;
    });
    encoders.set(ffmpeg, probe);
  }
  const encoder = await probe;
  if (encoder === 'libx264') return ['-c:v', encoder, '-preset', 'fast', '-crf', '20'];
  const bitrate = Math.min(50_000_000, Math.max(500_000, Math.round(width * height * fps * 0.15)));
  return ['-c:v', encoder, '-b:v', String(bitrate)];
}

// Older libass builds cannot wrap CJK text without spaces. Balance the
// lines and prefer a natural pause, without modifying the sidecar SRT.
function wrapCaption(line: string, maxUnits: number) {
  const chars = Array.from(line);
  const units = chars.map(c => /[\x00-\x7f]/.test(c) ? 0.6 : 1);
  let remaining = units.reduce((sum, n) => sum + n, 0);
  const lines: string[] = [];
  let start = 0;
  while (remaining > maxUnits) {
    const target = remaining / Math.ceil(remaining / maxUnits);
    let end = start + 1;
    let best = Infinity;
    let used = 0;
    for (let i = start; i < chars.length; i++) {
      used += units[i];
      if (used > maxUnits) break;
      const next = chars[i + 1] ?? '';
      const splitsWord = /[a-zA-Z0-9]/.test(chars[i]) && /[a-zA-Z0-9]/.test(next);
      const badBreak = splitsWord || /^[，。！？、：；”’）,.!?]/.test(next) || /[“‘（]/.test(chars[i]);
      const pause = /[，。！？、：；,.!?\s]/.test(chars[i]);
      const score = Math.abs(used - target) + (badBreak ? maxUnits : pause ? -2 : 0);
      if (score < best) { best = score; end = i + 1; }
    }
    lines.push(chars.slice(start, end).join('').trim());
    while (start < end) remaining -= units[start++];
  }
  lines.push(chars.slice(start).join('').trim());
  return lines.join('\n');
}

const SRT_TIMING = /^(\d+:\d\d:\d\d[,.]\d+)\s*-->\s*(\d+:\d\d:\d\d[,.]\d+)/;

function millis(stamp: string) {
  const [h, m, s] = stamp.replace(',', '.').split(':').map(Number);
  return Math.round((h * 3600 + m * 60 + s) * 1000);
}

function srtBlocks(srt: string) {
  return srt.trim().replace(/\r\n?/g, '\n').split(/\n(?:[ \t]*\n)+/).map(block => {
    const lines = block.trim().split('\n');
    const index = /^\d+$/.test(lines[0].trim()) ? 1 : 0;
    const timing = lines[index]?.trim().match(SRT_TIMING);
    return { lines, index, timing };
  });
}

// Clamp after cue minimums and transitions, before writing either the sidecar or the movie.
// Keep supplied SRT styling instead of re-wrapping it for display.
function limitSrtToVideo(srt: string, durationSec: number): string {
  const limit = Math.floor(durationSec * 1000);
  if (!Number.isSafeInteger(limit) || limit <= 0) throw new Error('Cannot determine video duration for subtitles');
  return srtBlocks(srt).flatMap(({ lines, index, timing }) => {
    if (timing) {
      if (millis(timing[1]) >= limit) return [];
      if (millis(timing[2]) > limit) {
        lines[index] = lines[index].replace(timing[2], formatSrtTimestamp(limit / 1000));
      }
    }
    return [lines.join('\n')];
  }).join('\n\n');
}

function captionCues(srt: string, maxUnits: number, source?: SubtitleCue[]) {
  return srtBlocks(srt).map(({ lines, index, timing }) => {
    const text = lines.slice(index + 1)
      .map(line => wrapCaption(line.replace(/<\/?(?:i|b|u|font)\b[^>]*>/gi, '').trim(), maxUnits)).join('\n').trim();
    if (!timing || !text) throw new Error('Invalid SRT subtitle cue');
    const start = millis(timing[1]);
    const end = millis(timing[2]);
    if (!Number.isSafeInteger(end) || end <= start) throw new Error('Invalid SRT subtitle time');
    // SRT sequence numbers survive duration clipping, even for out-of-order cues.
    const style = source?.[Number(lines[0]) - 1]?.style;
    return { start, end, text, style };
  });
}

function subtitleTimeline(cues: ReturnType<typeof captionCues>) {
  // One sparse image stream, including clear frames in gaps and after the
  // last cue. Overlapping cues share a strip rather than covering each other.
  const times = [...new Set([0, ...cues.flatMap(c => [c.start, c.end])])].sort((a, b) => a - b);
  const ids = new Map<string, number>();
  const files = times.map((time, i) => {
    const text = JSON.stringify(cues.filter(c => c.start <= time && time < c.end).map(({ text, style }) => ({ text, style })));
    if (!ids.has(text)) ids.set(text, ids.size);
    const duration = i + 1 < times.length ? 'duration ' + (times[i + 1] - time) / 1000 + '\n' : '';
    return `file caption-${ids.get(text)}.png\noption framerate 1000\n${duration}`;
  });
  return { frames: [...ids.keys()].map(key => JSON.parse(key)), concat: files.join('') };
}

async function burnSubtitleVideo(
  ffmpeg: string, dir: string, input: string, output: string, srt: string,
  width: number, height: number, videoArgs: string[], signal?: AbortSignal, source?: SubtitleCue[],
) {
  const filters = await runFfmpeg(ffmpeg, ['-hide_banner', '-filters'], 15_000, signal);
  const size = Math.max(14, Math.round(Math.min(width, height) * 0.055));
  const cues = captionCues(srt, Math.max(1, Math.floor(width * 0.85 / size)), source?.filter(cue => cue.text?.trim()));
  const args = ['-y', '-i', input];
  const font = process.platform === 'darwin' ? 'PingFang SC' : process.platform === 'win32' ? 'Microsoft YaHei' : 'Noto Sans CJK SC';
  const libass = /\bsubtitles\s+V->V/.test(filters);
  if (libass && cues.some(cue => cue.style)) {
    await writeFile(path.join(dir, 'editor.ass'), editorAss(cues, width, height, size, font));
    args.push('-vf', 'subtitles=filename=editor.ass', '-map', '0:v:0');
  } else if (libass) {
    // SRT uses a 288-unit ASS canvas. Keep the path relative to the private
    // working directory so filenames never enter the filter expression.
    const wrapped = cues.map(({ start, end, text }, index) =>
      `${index + 1}\n${formatSrtTimestamp(start / 1000)} --> ${formatSrtTimestamp(end / 1000)}\n${text}\n`).join('\n');
    await writeFile(path.join(dir, 'burn.srt'), wrapped);
    const fontSize = (size * 1.3 * 288 / height).toFixed(2);
    const outline = (size * 0.055 * 288 / height).toFixed(2);
    const style = `FontName=${font},FontSize=${fontSize},Bold=1,Alignment=2,MarginV=20,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BorderStyle=1,Outline=${outline},Shadow=0`;
    args.push('-vf', `subtitles=filename=burn.srt:force_style='${style}'`, '-map', '0:v:0');
  } else if (process.platform === 'darwin') {
    const { frames, concat } = subtitleTimeline(cues);
    await Promise.all([
      writeFile(path.join(dir, 'captions.json'), JSON.stringify({ width, height, size, frames, arm64: process.arch === 'arm64' })),
      writeFile(path.join(dir, 'captions.txt'), concat),
    ]);
    await execFileAsync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', renderCaptions], { cwd: dir, timeout: 60_000, signal });
    args.push('-f', 'concat', '-safe', '0', '-i', 'captions.txt',
      '-filter_complex', '[0:v][1:v]overlay=x=0:y=H*0.92-h[v]', '-map', '[v]');
  } else {
    throw new Error('Burning subtitles requires FFmpeg with the libass subtitles filter.');
  }
  await runFfmpeg(ffmpeg, [...args, '-map', '0:a?', '-c:a', 'copy', ...videoArgs, '-pix_fmt', 'yuv420p', output], 300_000, signal, dir);
}

const VALID_XFADE_TRANSITIONS = new Set([
  'fade',
  'dissolve',
  'wipeleft',
  'wiperight',
  'slideleft',
]);

function resolveFilterPreset(preset?: string): string | null {
  switch (preset) {
    case 'noir':
      return 'hue=s=0,eq=contrast=1.15';
    case 'cinema':
      return 'eq=contrast=1.08:saturation=0.92';
    case 'warm':
      return 'colorbalance=rs=.08:gs=.02:bs=-.08';
    case 'cool':
      return 'colorbalance=rs=-.08:gs=.02:bs=.10';
    case 'vivid':
      return 'eq=contrast=1.08:saturation=1.28';
    default:
      return null;
  }
}

function buildClipVideoFilter(
  clip: StitchClipInput,
  width: number,
  height: number,
  fps: number,
  speed: number,
  isImage: boolean,
): string {
  const parts: string[] = [
    `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1`,
  ];
  const presetFilter = resolveFilterPreset(clip.filterPreset);
  if (presetFilter) {
    parts.push(presetFilter);
  }
  const eqParams: string[] = [];
  if (clip.brightness !== undefined && Number.isFinite(clip.brightness) && clip.brightness !== 0) {
    eqParams.push(`brightness=${Math.max(-1, Math.min(1, clip.brightness)).toFixed(3)}`);
  }
  if (clip.contrast !== undefined && Number.isFinite(clip.contrast) && clip.contrast !== 1) {
    eqParams.push(`contrast=${Math.max(0, Math.min(3, clip.contrast)).toFixed(3)}`);
  }
  if (clip.saturation !== undefined && Number.isFinite(clip.saturation) && clip.saturation !== 1) {
    eqParams.push(`saturation=${Math.max(0, Math.min(3, clip.saturation)).toFixed(3)}`);
  }
  if (eqParams.length > 0) {
    parts.push(`eq=${eqParams.join(':')}`);
  }
  if (!isImage && speed !== 1) {
    parts.push(`setpts=PTS/${speed.toFixed(4)}`);
  }
  parts.push(`fps=${fps}`, 'format=yuv420p');
  return parts.join(',');
}

export async function stitchClips(options: StitchOptions): Promise<StitchResult> {
  options.signal?.throwIfAborted();
  if (!options.clips || options.clips.length === 0) {
    throw new Error('stitchClips requires at least one input clip');
  }

  const { ffmpeg } = await resolveMediaBinaries();
  if (!ffmpeg) {
    throw new Error('ffmpeg binary not found; set FFMPEG_PATH or install ffmpeg');
  }

  const encode = (args: string[]) => runFfmpeg(ffmpeg, args, undefined, options.signal);
  const width = options.width ?? 1080;
  const height = options.height ?? 1920;
  const fps = options.fps ?? 24;
  const keepClipAudio = options.keepClipAudio ?? true;
  const transitions = options.clips.map((clip, i) =>
    i > 0 && Boolean(clip.transitionIn && VALID_XFADE_TRANSITIONS.has(clip.transitionIn)));
  const videoArgs = await videoEncoderArgs(ffmpeg, width, height, fps);

  await mkdir(path.dirname(options.outputPath), { recursive: true });
  // Stage on the destination filesystem so publishing never copies a partial movie.
  const tempDir = await mkdtemp(path.join(path.dirname(options.outputPath), '.opentv-stitch-'));
  const stagedMovie = path.join(tempDir, 'final.mp4');
  const srtPath = path.join(tempDir, 'subtitles.srt');

  try {
    const normalizedPaths: string[] = [];

    for (let i = 0; i < options.clips.length; i++) {
      options.signal?.throwIfAborted();
      options.onProgress?.(30 + Math.floor(45 * i / options.clips.length));
      const clip = options.clips[i];
      const absClipPath = path.resolve(clip.path);
      const ext = path.extname(absClipPath).toLowerCase();
      const isImage = IMAGE_EXTENSIONS.has(ext);
      const segPath = path.join(tempDir, `seg-${String(i).padStart(3, '0')}.mp4`);

      if (isImage) {
        const segDur = Math.max(0.5, clip.durationSec ?? 3);
        const imageVf = buildClipVideoFilter(clip, width, height, fps, 1, true);
        await encode([
          '-y',
          '-loop',
          '1',
          '-t',
          String(segDur),
          '-i',
          absClipPath,
          '-f',
          'lavfi',
          '-t',
          String(segDur),
          '-i',
          'anullsrc=channel_layout=stereo:sample_rate=44100',
          '-vf',
          imageVf,
          ...videoArgs,
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-b:a',
          '192k',
          '-ar',
          '44100',
          '-ac',
          '2',
          '-shortest',
          segPath,
        ]);
        normalizedPaths.push(segPath);
        continue;
      }

      const probe = options.sourceProbes?.get(absClipPath) ?? await probeMedia(absClipPath, options.signal);
      if (!probe.hasVideo) {
        throw new Error(`Input clip has no video stream: ${absClipPath}`);
      }

      const speed =
        clip.speed !== undefined && Number.isFinite(clip.speed)
          ? Math.max(0.5, Math.min(2.0, clip.speed))
          : 1;
      const vf = buildClipVideoFilter(clip, width, height, fps, speed, false);

      const args: string[] = ['-y'];
      if (clip.trimStartSec !== undefined && clip.trimStartSec > 0) {
        args.push('-ss', String(clip.trimStartSec));
      }
      const hasTrimRange = clip.trimEndSec !== undefined && clip.trimEndSec > 0;
      const trimSourceDur = hasTrimRange
        ? Math.max(0.2, clip.trimEndSec! - (clip.trimStartSec ?? 0))
        : undefined;
      if (trimSourceDur !== undefined) {
        args.push('-t', String(trimSourceDur));
      }
      args.push('-i', absClipPath);

      const useOriginalAudio = keepClipAudio && probe.hasAudio && clip.muted !== true;
      if (!useOriginalAudio) {
        const rawSourceDur =
          trimSourceDur !== undefined
            ? trimSourceDur
            : clip.durationSec !== undefined && clip.durationSec > 0
              ? clip.durationSec * speed
              : probe.durationSec > 0
                ? probe.durationSec
                : 5;
        const silentDur = Math.max(0.5, rawSourceDur / speed);
        args.push(
          '-f',
          'lavfi',
          '-t',
          String(silentDur),
          '-i',
          'anullsrc=channel_layout=stereo:sample_rate=44100',
        );
      }

      if (trimSourceDur === undefined && clip.durationSec !== undefined && clip.durationSec > 0) {
        args.push('-t', String(clip.durationSec));
      }

      args.push('-vf', vf);

      if (useOriginalAudio) {
        const afParts: string[] = [];
        const playedSec = (sourceSec: number) => Math.min(
          Math.max(0, sourceSec - Math.max(0, clip.trimStartSec ?? 0)) / speed,
          trimSourceDur !== undefined ? trimSourceDur / speed : clip.durationSec && clip.durationSec > 0 ? clip.durationSec : Infinity);
        if (speed !== 1) {
          afParts.push(`atempo=${speed.toFixed(4)}`);
        }
        const clipVol = clip.volume ?? 1;
        if (clipVol !== 1) {
          afParts.push(`volume=${Math.max(0, clipVol)}`);
        }
        // Only touch the inside edges of hard cuts. Existing transitions
        // already have acrossfade, and the final audio mix comes later.
        if (options.smoothClipAudio && options.clips.length > 1) {
          const seconds = playedSec(probe.durationSec);
          const fade = Math.min(0.008, seconds / 4);
          if (fade > 0 && i > 0 && !transitions[i]) afParts.push(`afade=t=in:d=${fade.toFixed(6)}`);
          if (fade > 0 && i + 1 < options.clips.length && !transitions[i + 1]) {
            afParts.push(`afade=t=out:st=${(seconds - fade).toFixed(6)}:d=${fade.toFixed(6)}`);
          }
        }
        // Sound that ends before its picture would pull later clips' sound forward across transitions.
        afParts.push(`apad=whole_dur=${playedSec(probe.videoDurationSec ?? probe.durationSec).toFixed(6)}`);
        args.push('-af', afParts.join(','));
        args.push('-map', '0:v:0', '-map', '0:a:0');
      } else {
        args.push('-map', '0:v:0', '-map', '1:a:0', '-shortest');
      }

      args.push(
        ...videoArgs,
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-ar',
        '44100',
        '-ac',
        '2',
        segPath,
      );

      await encode(args);
      normalizedPaths.push(segPath);
    }

    options.onProgress?.(75);
    const hasTransitions = transitions.some(Boolean);

    const stitchedVideoPath = path.join(tempDir, 'stitched-video.mp4');
    let xfadeSucceeded = false;

    if (hasTransitions) {
      try {
        const segDurations: number[] = [];
        for (let i = 0; i < normalizedPaths.length; i++) {
          const segProbe = await probeMedia(normalizedPaths[i], options.signal);
          segDurations.push(Math.max(0.4, segProbe.durationSec || options.clips[i]?.durationSec || 3));
        }

        const xfadeArgs: string[] = ['-y'];
        for (const p of normalizedPaths) {
          xfadeArgs.push('-i', p);
        }

        const filterSteps: string[] = [];
        let currentV = '[0:v]';
        let currentA = '[0:a]';
        let currentDur = segDurations[0];

        for (let i = 1; i < normalizedPaths.length; i++) {
          const clip = options.clips[i];
          const tType =
            clip?.transitionIn && VALID_XFADE_TRANSITIONS.has(clip.transitionIn)
              ? clip.transitionIn
              : null;
          const outV = i === normalizedPaths.length - 1 ? '[vout]' : `[vx${i}]`;
          const outA = i === normalizedPaths.length - 1 ? '[aout]' : `[ax${i}]`;

          if (tType) {
            const reqDur = clip?.transitionDurationSec ?? 0.5;
            const transDur = Math.max(
              0.1,
              Math.min(reqDur, currentDur * 0.45, segDurations[i] * 0.45),
            );
            if (currentDur > transDur + 0.05 && segDurations[i] > transDur + 0.05) {
              const offset = Math.max(0, Number((currentDur - transDur).toFixed(3)));
              filterSteps.push(
                `${currentV}[${i}:v]xfade=transition=${tType}:duration=${transDur.toFixed(3)}:offset=${offset}${outV}`,
              );
              filterSteps.push(
                `${currentA}[${i}:a]acrossfade=d=${transDur.toFixed(3)}:c1=tri:c2=tri${outA}`,
              );
              currentDur = currentDur + segDurations[i] - transDur;
            } else {
              filterSteps.push(`${currentV}[${i}:v]concat=n=2:v=1:a=0${outV}`);
              filterSteps.push(`${currentA}[${i}:a]concat=n=2:v=0:a=1${outA}`);
              currentDur = currentDur + segDurations[i];
            }
          } else {
            filterSteps.push(`${currentV}[${i}:v]concat=n=2:v=1:a=0${outV}`);
            filterSteps.push(`${currentA}[${i}:a]concat=n=2:v=0:a=1${outA}`);
            currentDur = currentDur + segDurations[i];
          }

          currentV = outV;
          currentA = outA;
        }

        xfadeArgs.push(
          '-filter_complex',
          filterSteps.join(';'),
          '-map',
          '[vout]',
          '-map',
          '[aout]',
          ...videoArgs,
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-b:a',
          '192k',
          '-ar',
          '44100',
          '-ac',
          '2',
          '-movflags',
          '+faststart',
          stitchedVideoPath,
        );
        await encode(xfadeArgs);
        xfadeSucceeded = true;
      } catch {
        options.signal?.throwIfAborted();
        xfadeSucceeded = false;
      }
    }

    if (!xfadeSucceeded) {
      const concatListPath = path.join(tempDir, 'concat.txt');
      const concatContent = normalizedPaths
        .map((p) => `file '${p.replace(/'/g, "'\\''")}'`)
        .join('\n');
      await writeFile(concatListPath, concatContent, 'utf8');

      await encode([
        '-y',
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        concatListPath,
        '-c',
        'copy',
        '-movflags',
        '+faststart',
        stitchedVideoPath,
      ]);
    }

    const audioTracks = (options.audioTracks ?? []).filter(
      (a) => a.muted !== true && existsSync(a.path),
    );
    const hasExtraAudio = audioTracks.length > 0;
    const requestedSrt =
      options.subtitlesSrt?.trim() ||
      (options.subtitles?.length ? buildSrtFromCues(options.subtitles) : '');
    const stitchedProbe = requestedSrt || hasExtraAudio
      ? await probeMedia(stitchedVideoPath, options.signal)
      : undefined;
    const resolvedSrt = requestedSrt && stitchedProbe
      ? limitSrtToVideo(requestedSrt, stitchedProbe.videoDurationSec ?? stitchedProbe.durationSec)
      : '';

    let currentVideoPath = stitchedVideoPath;
    let savedSrtPath: string | undefined;

    if (hasExtraAudio) {
      const mixedPath = path.join(tempDir, 'mixed.mp4');
      const totalVideoDur = Math.max(1, stitchedProbe?.durationSec || 5);

      const mixArgs: string[] = ['-y', '-i', stitchedVideoPath];
      const filterParts: string[] = [];
      const audioInputsForMix: string[] = ['[0:a]'];

      for (let idx = 0; idx < audioTracks.length; idx++) {
        const track = audioTracks[idx];
        const inputIndex = idx + 1;
        if (track.loop) {
          mixArgs.push('-stream_loop', '-1');
        }
        mixArgs.push('-i', path.resolve(track.path));

        const defaultVol = track.role === 'bgm' ? 0.25 : 1.0;
        const vol = track.volume ?? defaultVol;
        const delayMs = Math.max(0, Math.round((track.startSec ?? 0) * 1000));
        const label = `[a${inputIndex}]`;

        const chain: string[] = [
          'aformat=sample_rates=44100:channel_layouts=stereo',
        ];
        const hasTrimStart = track.trimStartSec !== undefined && track.trimStartSec > 0;
        const hasTrimDur = track.durationSec !== undefined && track.durationSec > 0;
        if (hasTrimStart || hasTrimDur) {
          const trimArgs: string[] = [];
          if (hasTrimStart) trimArgs.push(`start=${track.trimStartSec}`);
          if (hasTrimDur) trimArgs.push(`duration=${track.durationSec}`);
          chain.push(`atrim=${trimArgs.join(':')},asetpts=PTS-STARTPTS`);
        }
        chain.push(`volume=${vol}`);
        if (delayMs > 0) {
          chain.push(`adelay=${delayMs}|${delayMs}`);
        }
        if (track.loop) {
          chain.push(`atrim=0:${totalVideoDur}`);
        }
        filterParts.push(`[${inputIndex}:a]${chain.join(',')}${label}`);
        audioInputsForMix.push(label);
      }

      // End the sound with the picture here. An output limit such as -shortest also drops copied video frames.
      filterParts.push(
        `${audioInputsForMix.join('')}amix=inputs=${audioInputsForMix.length}:duration=first:dropout_transition=2:normalize=0,atrim=end=${stitchedProbe?.videoDurationSec ?? totalVideoDur}[aout]`,
      );

      mixArgs.push(
        '-filter_complex',
        filterParts.join(';'),
        '-map',
        '0:v:0',
        '-map',
        '[aout]',
        '-c:v',
        'copy',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-ar',
        '44100',
        '-ac',
        '2',
        '-movflags',
        '+faststart',
        mixedPath,
      );

      await encode(mixArgs);
      currentVideoPath = mixedPath;
    }

    options.signal?.throwIfAborted();
    options.onProgress?.(85);
    if (resolvedSrt) {
      await writeFile(srtPath, resolvedSrt, 'utf8');
      const sidecarSrtPath = options.outputPath.replace(/\.mp4$/i, '.srt');
      if (sidecarSrtPath !== options.outputPath) {
        savedSrtPath = sidecarSrtPath;
      }
      const subPath = path.join(tempDir, 'subtitled.mp4');
      if (options.burnSubtitles) {
        await burnSubtitleVideo(ffmpeg, tempDir, currentVideoPath, subPath, resolvedSrt, width, height, videoArgs,
          options.signal, options.subtitlesSrt?.trim() ? undefined : options.subtitles);
        currentVideoPath = subPath;
      } else {
        try {
          await encode([
            '-y',
            '-i',
            currentVideoPath,
            '-i',
            srtPath,
            '-map',
            '0:v:0',
            '-map',
            '0:a:0',
            '-map',
            '1:0',
            '-c:v',
            'copy',
            '-c:a',
            'copy',
            '-c:s',
            'mov_text',
            '-metadata:s:s:0',
            'language=zho',
            '-movflags',
            '+faststart',
            subPath,
          ]);
          currentVideoPath = subPath;
        } catch {
          options.signal?.throwIfAborted();
          // Fallback silently to non-subtitled MP4 if mov_text muxing fails
        }
      }
    }

    // Commit the final output without interrupting the destination write.
    options.signal?.throwIfAborted();
    options.onProgress?.(95);
    await encode([
      '-y',
      '-i',
      currentVideoPath,
      '-map',
      '0',
      '-c',
      'copy',
      '-movflags',
      '+faststart',
      stagedMovie,
    ]);

    const finalProbe = await probeMedia(stagedMovie, options.signal);
    const backup = path.join(tempDir, 'previous.srt');
    let hadSidecar = false;
    if (savedSrtPath) {
      try {
        await copyFile(savedSrtPath, backup);
        hadSidecar = true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
    options.signal?.throwIfAborted();
    if (savedSrtPath) await rename(srtPath, savedSrtPath);
    try {
      options.signal?.throwIfAborted();
      await rename(stagedMovie, options.outputPath);
    } catch (error) {
      if (savedSrtPath) {
        if (hadSidecar) await rename(backup, savedSrtPath);
        else await rm(savedSrtPath, { force: true });
      }
      throw error;
    }
    return {
      outputPath: options.outputPath,
      ...(savedSrtPath ? { srtPath: savedSrtPath } : {}),
      durationSec: finalProbe.durationSec,
      width: finalProbe.width || width,
      height: finalProbe.height || height,
      sizeBytes: finalProbe.sizeBytes ?? 0,
      hasAudio: finalProbe.hasAudio,
    };
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

export async function alignSequentialAudioTracks(
  clips: StitchClipInput[],
  tracks: StitchAudioInput[],
  signal?: AbortSignal,
): Promise<StitchAudioInput[]> {
  if (tracks.length === 0) return [];

  const clipStartTimes: number[] = [];
  let cursor = 0;
  for (const clip of clips) {
    signal?.throwIfAborted();
    clipStartTimes.push(Number(cursor.toFixed(3)));
    let dur = clip.durationSec;
    if (!dur || dur <= 0) {
      const ext = path.extname(clip.path).toLowerCase();
      if (IMAGE_EXTENSIONS.has(ext)) {
        dur = 3;
      } else {
        try {
          const probe = await probeMedia(clip.path, signal);
          dur = probe.durationSec > 0 ? probe.durationSec : 5;
        } catch {
          dur = 5;
        }
      }
    }
    if (clip.trimStartSec !== undefined && clip.trimEndSec !== undefined) {
      dur = Math.max(0.2, clip.trimEndSec - clip.trimStartSec);
    }
    cursor += dur;
  }

  let voiceoverIdx = 0;
  let nextVoiceoverSec = 0;
  let sfxIdx = 0;
  const aligned: StitchAudioInput[] = [];

  for (const track of tracks) {
    signal?.throwIfAborted();
    if (track.startSec !== undefined) {
      aligned.push(track);
      continue;
    }

    if (track.role === 'bgm') {
      aligned.push({
        ...track,
        startSec: 0,
        volume: track.volume ?? 0.25,
        loop: track.loop ?? true,
      });
      continue;
    }

    if (track.role === 'sfx') {
      const mappedStart =
        track.clipIndex !== undefined ? clipStartTimes[track.clipIndex] : undefined;
      const startSec = mappedStart ?? clipStartTimes[sfxIdx] ?? nextVoiceoverSec;
      sfxIdx = track.clipIndex !== undefined ? Math.max(sfxIdx, track.clipIndex + 1) : sfxIdx + 1;
      aligned.push({
        ...track,
        startSec: Number(startSec.toFixed(3)),
        volume: track.volume ?? 0.8,
      });
      continue;
    }

    const mappedStart =
      track.clipIndex !== undefined ? clipStartTimes[track.clipIndex] : undefined;
    const slotStart = mappedStart ?? clipStartTimes[voiceoverIdx] ?? nextVoiceoverSec;
    const startSec = Math.max(nextVoiceoverSec, slotStart);
    let audioDur = 3;
    try {
      const probe = await probeMedia(track.path, signal);
      if (probe.durationSec > 0) {
        audioDur = probe.durationSec;
      }
    } catch {
      // Keep default duration fallback
    }
    nextVoiceoverSec = startSec + Math.max(0.5, audioDur);
    voiceoverIdx =
      track.clipIndex !== undefined ? Math.max(voiceoverIdx, track.clipIndex + 1) : voiceoverIdx + 1;

    aligned.push({
      ...track,
      startSec: Number(startSec.toFixed(3)),
      volume: track.volume ?? 1.0,
    });
  }

  return aligned;
}

function ensureEvenDimension(n: number): number {
  const rounded = Math.max(2, Math.round(n));
  return rounded % 2 === 0 ? rounded : rounded + 1;
}

function padShotIndex(idx: number): string {
  return String(idx + 1).padStart(2, '0');
}

export interface DetectedRemakeShot {
  index: number;
  startSec: number;
  endSec: number;
  durationSec: number;
}

export interface DetectRemakeShotsResult {
  aspectRatio: '9:16' | '16:9' | '1:1';
  width: number;
  height: number;
  durationSec: number;
  hasAudio: boolean;
  shots: DetectedRemakeShot[];
  /** Scene-change estimates, before synthetic splits and the shot cap. */
  sceneCutsSec: number[];
}

// Reject playlists, concat scripts and network protocols before any untrusted
// file is passed to a decoder. FFprobe sniffs contents independently of the suffix.
export const remakeFormats = {
  image: 'png_pipe,jpeg_pipe,webp_pipe',
  video: 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm',
  audio: 'mp3,wav,ogg,aac,flac,mov,mp4,m4a,3gp,3g2,mj2,matroska,webm',
};

export async function probeRemakeInput(file: string, kind: keyof typeof remakeFormats) {
  const probe = await probeMedia(file, undefined, remakeFormats[kind]);
  if (kind === 'audio' ? !probe.hasAudio : !probe.hasVideo || !probe.width || !probe.height ||
      probe.width * probe.height > 50_000_000) throw new Error('Invalid media stream');
  if (kind !== 'image' && probe.durationSec <= 0) throw new Error('Invalid media duration');
  return probe;
}

export async function convertRemakePortrait(input: string, output: string) {
  const { ffmpeg } = await resolveMediaBinaries();
  if (!ffmpeg) throw new Error('FFmpeg unavailable');
  await probeRemakeInput(input, 'image');
  await runFfmpeg(ffmpeg, ['-y', '-i', input, '-frames:v', '1', output]);
}

export async function trimRemakeSource(input: string, output: string, start: number, duration: number) {
  const { ffmpeg } = await resolveMediaBinaries();
  if (!ffmpeg) throw new Error('FFmpeg unavailable');
  const probe = await probeRemakeInput(input, 'video');
  await runFfmpeg(ffmpeg, [
    '-y', '-ss', String(start), '-i', input, '-t', String(duration), '-map', '0:v:0', '-map', '0:a:0?',
    '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
    ...await videoEncoderArgs(ffmpeg, probe.width, probe.height, 24),
    '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', output,
  ]);
}

export async function detectRemakeShots(
  videoPath: string,
  opts?: { maxDurationSec?: number; maxShots?: number },
): Promise<DetectRemakeShotsResult> {
  const absVideo = path.resolve(videoPath);
  const probe = await probeMedia(absVideo);
  if (!probe.hasVideo) {
    throw new Error(`Input file has no video stream: ${absVideo}`);
  }

  const maxDurationSec = Math.max(0.5, Math.min(300, opts?.maxDurationSec ?? 180));
  const maxShots = Math.max(1, Math.min(60, Math.floor(opts?.maxShots ?? 30)));
  const effectiveDur = Number(Math.min(probe.durationSec, maxDurationSec).toFixed(3));
  if (effectiveDur < 0.5) throw new Error('Reference video too short');

  const width = probe.width || 720;
  const height = probe.height || 1280;
  const aspectRatio: '9:16' | '16:9' | '1:1' =
    height > width * 1.15 ? '9:16' : width > height * 1.15 ? '16:9' : '1:1';

  const { ffmpeg } = await resolveMediaBinaries();
  const cutPoints: number[] = [];

  if (ffmpeg) {
    try {
      const { stderr } = await execFileAsync(
        ffmpeg,
        [
          '-hide_banner',
          '-t',
          String(effectiveDur),
          '-i',
          absVideo,
          '-vf',
          "scale=320:-2,select='gt(scene,0.32)',showinfo",
          '-f',
          'null',
          '-',
        ],
        { timeout: 60_000, maxBuffer: 16 * 1024 * 1024 },
      );
      const regex = /pts_time:([0-9]+(?:\.[0-9]+)?)/g;
      let match: RegExpExecArray | null;
      while ((match = regex.exec(stderr)) !== null) {
        const ts = Number.parseFloat(match[1]);
        if (Number.isFinite(ts) && ts >= 1.2 && ts <= effectiveDur - 1.2) {
          cutPoints.push(Number(ts.toFixed(3)));
        }
      }
    } catch {
      // Fall through cleanly to even-interval split if scene detection errors.
    }
  }

  cutPoints.sort((a, b) => a - b);
  const dedupedCuts: number[] = [];
  for (const ts of cutPoints) {
    const prev = dedupedCuts.length > 0 ? dedupedCuts[dedupedCuts.length - 1] : 0;
    if (ts - prev >= 1.2) {
      dedupedCuts.push(ts);
    }
  }

  // Keep cuts when possible. At the shot cap, even spacing minimizes the
  // longest required loop (e.g. 180s cannot fit in 30 shots of 5.5s).
  const boundaries = [0, ...dedupedCuts, effectiveDur];
  const ends: number[] = [];
  const split = (start: number, end: number, count: number) => {
    for (let i = 1; i <= count; i++) {
      ends.push(Number((start + (end - start) * i / count).toFixed(3)));
    }
  };
  for (let i = 1; i < boundaries.length; i++) {
    const start = boundaries[i - 1];
    const end = boundaries[i];
    const lengthMs = Math.round((end - start) * 1000);
    split(start, end, Math.ceil(lengthMs / 5500));
  }
  if (ends.length > maxShots) {
    ends.length = 0;
    split(0, effectiveDur, maxShots);
  }
  const shots: DetectedRemakeShot[] = ends.map((endSec, index) => {
    const startSec = ends[index - 1] ?? 0;
    return { index, startSec, endSec, durationSec: Number((endSec - startSec).toFixed(3)) };
  });

  return {
    aspectRatio,
    width,
    height,
    durationSec: effectiveDur,
    hasAudio: probe.hasAudio,
    sceneCutsSec: dedupedCuts,
    shots,
  };
}

export interface ExtractedRemakeShotAsset {
  index: number;
  framePath: string;
  clipPath: string;
  audioPath: string | null;
}

export async function extractShotAssets(
  videoPath: string,
  shots: Array<{ index: number; startSec: number; endSec: number }>,
  outDir: string,
  hasAudio: boolean,
): Promise<{
  fullAudioPath: string | null;
  shots: ExtractedRemakeShotAsset[];
}> {
  const { ffmpeg } = await resolveMediaBinaries();
  if (!ffmpeg) {
    throw new Error('ffmpeg binary not found; set FFMPEG_PATH or install ffmpeg');
  }

  const absVideo = path.resolve(videoPath);
  const absOutDir = path.resolve(outDir);
  await mkdir(absOutDir, { recursive: true });

  const totalEndSec =
    shots.length > 0 ? Math.max(...shots.map((s) => s.endSec)) : 10;

  let fullAudioPath: string | null = null;
  if (hasAudio) {
    const candidateMp3 = path.join(absOutDir, 'full-audio.mp3');
    try {
      await runFfmpeg(ffmpeg, [
        '-y',
        '-i',
        absVideo,
        '-t',
        String(Number(totalEndSec.toFixed(3))),
        '-vn',
        '-c:a',
        'libmp3lame',
        '-q:a',
        '4',
        candidateMp3,
      ]);
      if (existsSync(candidateMp3)) {
        fullAudioPath = candidateMp3;
      }
    } catch {
      const candidateM4a = path.join(absOutDir, 'full-audio.m4a');
      try {
        await runFfmpeg(ffmpeg, [
          '-y',
          '-i',
          absVideo,
          '-t',
          String(Number(totalEndSec.toFixed(3))),
          '-vn',
          '-c:a',
          'aac',
          '-b:a',
          '160k',
          candidateM4a,
        ]);
        if (existsSync(candidateM4a)) {
          fullAudioPath = candidateM4a;
        }
      } catch {
        fullAudioPath = null;
      }
    }
  }

  const dimensions = await probeMedia(absVideo);
  const encoder = await videoEncoderArgs(ffmpeg, dimensions.width, dimensions.height, dimensions.fps ?? 24);
  const extractedShots: ExtractedRemakeShotAsset[] = [];
  for (const shot of shots) {
    const tag = padShotIndex(shot.index);
    const shotDur = Math.max(0.4, Number((shot.endSec - shot.startSec).toFixed(3)));
    const midSec = Number((shot.startSec + shotDur * 0.5).toFixed(3));
    const framePath = path.join(absOutDir, `orig-shot-${tag}.jpg`);
    const clipPath = path.join(absOutDir, `orig-clip-${tag}.mp4`);

    // 1. Mid-frame JPEG extraction with start-frame fallback near EOF.
    try {
      await runFfmpeg(ffmpeg, [
        '-y',
        '-ss',
        String(midSec),
        '-i',
        absVideo,
        '-frames:v',
        '1',
        '-q:v',
        '3',
        '-vf',
        "scale='min(1080,iw)':-2",
        framePath,
      ]);
    } catch {
      // Retry at shot start below if midSec missed a frame.
    }
    if (!existsSync(framePath)) {
      await runFfmpeg(ffmpeg, [
        '-y',
        '-ss',
        String(Math.max(0, shot.startSec)),
        '-i',
        absVideo,
        '-frames:v',
        '1',
        '-q:v',
        '3',
        '-vf',
        "scale='min(1080,iw)':-2",
        framePath,
      ]);
    }

    // 2. Per-shot trimmed MP4 clip for synchronized side-by-side audition.
    const clipArgs = [
      '-y',
      '-ss',
      String(Math.max(0, shot.startSec)),
      '-i',
      absVideo,
      '-t',
      String(shotDur),
      '-vf',
      'scale=trunc(iw/2)*2:trunc(ih/2)*2',
      ...encoder,
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
    ];
    if (hasAudio) {
      clipArgs.push('-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '2');
    } else {
      clipArgs.push('-an');
    }
    clipArgs.push(clipPath);
    await runFfmpeg(ffmpeg, clipArgs);

    // 3. Per-shot audio slice MP3 for hover preview.
    let audioPath: string | null = null;
    if (hasAudio) {
      const candidateShotMp3 = path.join(absOutDir, `orig-audio-${tag}.mp3`);
      try {
        await runFfmpeg(ffmpeg, [
          '-y',
          '-ss',
          String(Math.max(0, shot.startSec)),
          '-i',
          absVideo,
          '-t',
          String(shotDur),
          '-vn',
          '-c:a',
          'libmp3lame',
          '-q:a',
          '4',
          candidateShotMp3,
        ]);
        if (existsSync(candidateShotMp3)) {
          audioPath = candidateShotMp3;
        }
      } catch {
        audioPath = null;
      }
    }

    extractedShots.push({
      index: shot.index,
      framePath,
      clipPath,
      audioPath,
    });
  }

  return { fullAudioPath, shots: extractedShots };
}

export async function renderStillKenBurnsClip(
  imagePath: string,
  durationSec: number,
  outPath: string,
  opts?: { width?: number; height?: number; fps?: number },
): Promise<string> {
  const { ffmpeg } = await resolveMediaBinaries();
  if (!ffmpeg) {
    throw new Error('ffmpeg binary not found; set FFMPEG_PATH or install ffmpeg');
  }

  const absImg = path.resolve(imagePath);
  const absOut = path.resolve(outPath);
  await mkdir(path.dirname(absOut), { recursive: true });

  const width = ensureEvenDimension(opts?.width ?? 720);
  const height = ensureEvenDimension(opts?.height ?? 1280);
  const fps = Math.max(12, Math.min(60, Math.round(opts?.fps ?? 24)));
  const dur = Math.max(1, Number(durationSec.toFixed(3)));
  const totalFrames = Math.max(fps, Math.round(dur * fps));

  const zoomFilter = [
    `scale=${width * 2}:${height * 2}:force_original_aspect_ratio=increase`,
    `crop=${width * 2}:${height * 2}`,
    `zoompan=z='min(1.08,1+0.08*on/${totalFrames})':d=1:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${width}x${height}:fps=${fps}`,
    'setsar=1',
    'format=yuv420p',
  ].join(',');

  const encoderArgs = await videoEncoderArgs(ffmpeg, width, height, fps);

  try {
    await runFfmpeg(ffmpeg, [
      '-y',
      '-loop',
      '1',
      '-t',
      String(dur),
      '-i',
      absImg,
      '-f',
      'lavfi',
      '-t',
      String(dur),
      '-i',
      'anullsrc=channel_layout=stereo:sample_rate=44100',
      '-vf',
      zoomFilter,
      '-map',
      '0:v:0',
      '-map',
      '1:a:0',
      ...encoderArgs,
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-ar',
      '44100',
      '-ac',
      '2',
      '-shortest',
      '-movflags',
      '+faststart',
      absOut,
    ]);
    return absOut;
  } catch {
    // Fallback to clean static loop if zoompan fails on unusual input dimensions.
    const staticFilter = `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=${fps},format=yuv420p`;
    await runFfmpeg(ffmpeg, [
      '-y',
      '-loop',
      '1',
      '-t',
      String(dur),
      '-i',
      absImg,
      '-f',
      'lavfi',
      '-t',
      String(dur),
      '-i',
      'anullsrc=channel_layout=stereo:sample_rate=44100',
      '-vf',
      staticFilter,
      '-map',
      '0:v:0',
      '-map',
      '1:a:0',
      ...encoderArgs,
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-ar',
      '44100',
      '-ac',
      '2',
      '-shortest',
      '-movflags',
      '+faststart',
      absOut,
    ]);
    return absOut;
  }
}

// Pin known stills to single-file demuxers. Auto-probing can choose image2
// (and interpret literal %d filenames as sequences), even for ordinary JPEGs.
export async function stillImageDemuxer(file: string) {
  const handle = await open(file, 'r');
  try {
    const header = Buffer.alloc(12);
    await handle.read(header, 0, header.length, 0);
    if (header.readUIntBE(0, 3) === 0xffd8ff) return 'jpeg_pipe';
    if (header.readUInt32BE() === 0x89504e47) return 'png_pipe';
    if (header.toString('latin1', 0, 2) === 'BM') return 'bmp_pipe';
    if (header.toString('latin1', 0, 4) === 'RIFF' && header.toString('latin1', 8) === 'WEBP') return 'webp_pipe';
  } finally {
    await handle.close();
  }
}

/** Read one local visual stream only. Never follow a playlist disguised as media. */
export async function extractVideoPosterFrame(
  videoPath: string,
  outputPath: string,
  signal?: AbortSignal,
  size = 640,
): Promise<boolean> {
  try {
    const { ffmpeg } = await resolveMediaBinaries();
    if (!ffmpeg || !existsSync(videoPath)) return false;
    const demuxer = await stillImageDemuxer(videoPath);
    await mkdir(path.dirname(outputPath), { recursive: true });
    await execFileAsync(ffmpeg, [
      '-v', 'error', '-nostdin', '-y', '-threads', '1', '-filter_threads', '1',
      '-protocol_whitelist', 'file',
      '-format_whitelist', 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,png_pipe,jpeg_pipe,bmp_pipe,gif,webp_pipe',
      ...(demuxer ? ['-f', demuxer] : []),
      '-i', videoPath, '-map', '0:v:0', '-frames:v', '1',
      '-vf', `scale='min(${size},iw)':'min(${size},ih)':force_original_aspect_ratio=decrease`,
      '-threads', '1', '-q:v', '3', '-update', '1', outputPath,
    ], { signal, timeout: 10_000, maxBuffer: 2 * 1024 * 1024 });
    const info = await stat(outputPath);
    return info.isFile() && info.size > 0;
  } catch {
    signal?.throwIfAborted();
    return false;
  }
}

export async function validateMp4Buffer(buffer: Buffer, ffmpeg: string, signal: AbortSignal): Promise<void> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'opentv-probe-'));
  try {
    const file = path.join(dir, 'output.mp4');
    await writeFile(file, buffer);
    await execFileAsync(ffmpeg, [
      '-v', 'error', '-xerror', '-abort_on', 'empty_output', '-f', 'mov', '-i', file, '-map', '0:v:0', '-f', 'null', '-',
    ], { signal, timeout: 60_000 });
  } catch (cause) {
    signal.throwIfAborted();
    throw new Error('Downloaded an invalid video. FFmpeg could not decode the MP4.', { cause });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function transcodeVideoBufferToMp4(
  inputBuffer: Buffer,
  inputExt = '.webm',
  signal?: AbortSignal,
): Promise<Buffer | null> {
  let tmpDir: string | undefined;
  try {
    const { ffmpeg } = await resolveMediaBinaries();
    if (!ffmpeg) throw new Error('FFmpeg unavailable');
    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'opentv-transcode-'));
    const safeExt = inputExt.startsWith('.') ? inputExt : `.${inputExt}`;
    const inPath = path.join(tmpDir, `input${safeExt}`);
    const outPath = path.join(tmpDir, 'output.mp4');
    await writeFile(inPath, inputBuffer);
    // Keep FFmpeg-only installs working. Dimensions are a bitrate hint for
    // OpenH264; the filter uses the actual frame after automatic rotation.
    const source = await probeMedia(inPath, signal).catch(() => null);
    signal?.throwIfAborted();
    const width = Math.max(1280, source?.width || 0);
    const height = source?.width && source.height ? Math.ceil(width * source.height / source.width) : 720;
    const encoder = await videoEncoderArgs(ffmpeg, width, height, 24);
    await execFileAsync(
      ffmpeg,
      [
        '-y', '-abort_on', 'empty_output', '-i', inPath,
        '-vf',
        "scale='if(lt(iw,1280),1280,trunc(iw/2)*2)':'if(lt(iw,1280),trunc(ih*1280/iw/2)*2,trunc(ih/2)*2)':flags=lanczos,setsar=1,fps=24,format=yuv420p",
        ...encoder,
        '-movflags', '+faststart', '-an', outPath,
      ],
      { signal, timeout: 45_000, maxBuffer: 4 * 1024 * 1024 },
    );
    const output = await readFile(outPath);
    if (!output.length) throw new Error('Empty MP4');
    return output;
  } catch (error) {
    signal?.throwIfAborted();
    // Avoid logging FFmpeg stderr, which can include paths and media metadata.
    const code = (error as NodeJS.ErrnoException)?.code ?? 'unknown';
    console.warn(`MP4 conversion failed (code ${code}). Keeping the original upload.`);
    return null;
  } finally {
    if (tmpDir) await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export const ffmpegMedia = {
  resolveMediaBinaries,
  getMediaToolStatus,
  probeMedia,
  extractVideoPosterFrame,
  transcodeVideoBufferToMp4,
  stitchClips,
  alignSequentialAudioTracks,
  buildSrtFromCues,
  buildSrtFromShots,
  detectRemakeShots,
  extractShotAssets,
  renderStillKenBurnsClip,
};
