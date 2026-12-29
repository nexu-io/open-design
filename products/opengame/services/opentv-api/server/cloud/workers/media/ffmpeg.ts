import { readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { captions, type Cue, type OverlayCard, type SubtitleStylePreset } from './captions.ts';
import type { Sandbox } from './runtime.ts';

// Never let an input select a playlist, concat script or network protocol.
const MEDIA_FORMAT_WHITELIST = 'mov,matroska,webm,mp3,wav,flac,aac,ogg,image2,png_pipe,jpeg_pipe,webp_pipe';
const STILL_IMAGE_FORMAT_RE = /^(?:image2|png_pipe|jpeg_pipe|webp_pipe)(?:,|$)/i;
const MP4_FORMAT_RE = /^mov(?:,|$)/i;
const SAFE_SANDBOX_FILENAME_RE = /^[a-zA-Z0-9._-]+$/;
const DEFAULT_STILL_CLIP_DURATION_SEC = 3;

function input(s: Sandbox, file: string, extraBeforeInput: string[] = []) {
  return [...extraBeforeInput, '-protocol_whitelist', 'file,pipe', '-format_whitelist', MEDIA_FORMAT_WHITELIST,
    '-threads', s.config.threads, '-i', file];
}

function ffmpeg(s: Sandbox, files: Array<string | { file: string; extraBeforeInput?: string[] }>, args: string[]) {
  const { ffmpeg, filterThreads } = s.config;
  return s.run(ffmpeg, ['-nostdin', '-v', 'error', '-xerror', '-filter_threads', filterThreads,
    '-filter_complex_threads', filterThreads,
    ...files.flatMap(entry => typeof entry === 'string' ? input(s, entry) : input(s, entry.file, entry.extraBeforeInput)),
    ...args]);
}

type Stream = {
  codec_type: string;
  codec_name?: string;
  pix_fmt?: string;
  width: number;
  height: number;
  duration?: string;
  r_frame_rate?: string;
  avg_frame_rate?: string;
  time_base?: string;
  side_data_list?: { rotation?: number }[];
};

export function parseFrameRate(raw: string | undefined): number | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '0/0') return undefined;
  let rate: number;
  if (trimmed.includes('/')) {
    const [numStr, denStr] = trimmed.split('/');
    const num = Number(numStr);
    const den = Number(denStr);
    if (!Number.isFinite(num) || !Number.isFinite(den) || den <= 0 || num <= 0) return undefined;
    rate = num / den;
  } else {
    rate = Number(trimmed);
  }
  if (!Number.isFinite(rate) || rate < 1 || rate > 120) return undefined;
  if (Math.abs(rate - 24) < 0.1) return 24;
  if (Math.abs(rate - 25) < 0.1) return 25;
  if (Math.abs(rate - 30) < 0.1) return 30;
  if (Math.abs(rate - 60) < 0.1) return 60;
  return Math.round(rate * 100) / 100;
}

export interface Probe {
  width?: number;
  height?: number;
  duration: number;
  hasAudio: boolean;
  format: string;
  isImage: boolean;
  fps?: number;
  hasRotation?: boolean;
  videoCodec?: string;
  pixFmt?: string;
  frameRate?: string;
  videoTimeBase?: string;
}

export async function probe(s: Sandbox, file: string): Promise<Probe> {
  const data = JSON.parse(await s.run(s.config.ffprobe, ['-v', 'error', '-of', 'json', '-show_entries',
    'format=duration,format_name:stream=codec_type,codec_name,pix_fmt,width,height,duration,r_frame_rate,avg_frame_rate,time_base:stream_side_data=rotation',
    ...input(s, file)]));
  const video = (data.streams as Stream[]).find(stream => stream.codec_type === 'video');
  const hasAudio = (data.streams as Stream[]).some(stream => stream.codec_type === 'audio');
  const format = String(data.format.format_name);
  const rawDuration = Number(video?.duration ?? data.format?.duration);
  const isImage = Boolean(
    video
    && !hasAudio
    && (STILL_IMAGE_FORMAT_RE.test(format) || !Number.isFinite(rawDuration) || rawDuration <= 0),
  );
  const duration = isImage ? DEFAULT_STILL_CLIP_DURATION_SEC : rawDuration;
  if (!Number.isFinite(duration) || duration <= 0 || (!video && !hasAudio) ||
      (video && !(video.width > 0 && video.height > 0 && video.width * video.height <= 4096 * 2160))) {
    throw new Error('Invalid media');
  }
  // FFmpeg autorotates decoded frames. Report display dimensions for phone recordings.
  const rotated = video?.side_data_list?.some(data => Math.abs(data.rotation ?? 0) % 180 === 90);
  const hasRotation = Boolean(video?.side_data_list?.some(data => ((data.rotation ?? 0) % 360) !== 0));
  const fps = isImage ? undefined : (parseFrameRate(video?.avg_frame_rate) ?? parseFrameRate(video?.r_frame_rate));
  return {
    width: rotated ? video?.height : video?.width,
    height: rotated ? video?.width : video?.height,
    duration,
    hasAudio,
    format,
    isImage,
    ...(fps !== undefined ? { fps } : {}),
    ...(hasRotation ? { hasRotation } : {}),
    ...(video?.codec_name ? { videoCodec: video.codec_name } : {}),
    ...(video?.pix_fmt ? { pixFmt: video.pix_fmt } : {}),
    ...(video?.r_frame_rate ? { frameRate: video.r_frame_rate } : {}),
    ...(video?.time_base ? { videoTimeBase: video.time_base } : {}),
  };
}

export type StitchTransitionKind =
  | 'none'
  | 'cut'
  | 'fade'
  | 'dissolve'
  | 'fadeblack'
  | 'fadewhite'
  | 'wipeleft'
  | 'wiperight'
  | 'slideleft';

export type StitchFilterPreset = 'none' | 'cinema' | 'noir' | 'warm' | 'cool' | 'vivid';

export interface StitchClipInput {
  file: string;
  info: Probe;
  trimStartSec?: number;
  trimEndSec?: number;
  durationSec?: number;
  speed?: number;
  transitionIn?: StitchTransitionKind;
  transitionDurationSec?: number;
  keepAudio?: boolean;
  /** True when the clip carries intentional native speech/narration that should duck BGM. */
  speechAudio?: boolean;
  filterPreset?: StitchFilterPreset;
}

export type StitchAudioRole = 'vo' | 'bgm' | 'sfx' | 'audio';
export type StitchAudioReverb = 'none' | 'underwater' | 'cave';

export interface StitchAudioTrackInput {
  file: string;
  startSec?: number;
  trimStartSec?: number;
  trimEndSec?: number;
  durationSec?: number;
  volume?: number;
  role?: StitchAudioRole;
  fadeInSec?: number;
  fadeOutSec?: number;
  reverb?: StitchAudioReverb;
}

export interface StitchTitleCard {
  title: string;
  subtitle?: string;
  episode?: string;
  startSec?: number;
  durationSec?: number;
  style?: 'guofeng' | 'modern';
}

export interface StitchEndingCard {
  text: string;
  subtitle?: string;
  durationSec?: number;
  style?: 'guofeng' | 'modern';
}

export interface StitchPackagingOptions {
  fps?: number;
  keepClipAudio?: boolean;
  duckBgm?: boolean;
  targetLufs?: number;
  vignette?: boolean;
  subtitlePreset?: SubtitleStylePreset;
  speakerStyles?: Record<string, { color?: string; tag?: string }>;
  titleCard?: StitchTitleCard;
  endingCard?: StitchEndingCard;
}

const XFADE_MAP: Partial<Record<StitchTransitionKind, string>> = {
  fade: 'fade',
  dissolve: 'fade',
  fadeblack: 'fadeblack',
  fadewhite: 'fadewhite',
  wipeleft: 'wipeleft',
  wiperight: 'wiperight',
  slideleft: 'slideleft',
};

const COLOR_PRESET_FILTER: Partial<Record<StitchFilterPreset, string>> = {
  cinema: 'eq=contrast=1.06:saturation=0.92:brightness=-0.02',
  noir: 'hue=s=0,eq=contrast=1.18',
  warm: 'colorbalance=rs=0.06:gs=0.02:bs=-0.05',
  cool: 'colorbalance=rs=-0.05:gs=0.01:bs=0.07',
  vivid: 'eq=contrast=1.08:saturation=1.22',
};

function fmt(n: number): string {
  return String(Math.round(n * 1000) / 1000);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function buildAtempoChain(speed: number): string {
  // FFmpeg atempo accepts [0.5, 2.0]; chain stages for [0.25, 4.0].
  const stages: string[] = [];
  let remaining = clamp(speed, 0.25, 4);
  while (remaining > 2) {
    stages.push('atempo=2');
    remaining /= 2;
  }
  while (remaining < 0.5) {
    stages.push('atempo=0.5');
    remaining *= 2;
  }
  if (Math.abs(remaining - 1) > 0.001) {
    stages.push(`atempo=${fmt(remaining)}`);
  }
  return stages.join(',');
}

export function resolveStitchFps(clips: readonly StitchClipInput[], packaging?: StitchPackagingOptions): number {
  if (typeof packaging?.fps === 'number' && Number.isFinite(packaging.fps) && packaging.fps >= 1 && packaging.fps <= 120) {
    return Math.round(packaging.fps * 100) / 100;
  }
  for (const clip of clips) {
    if (!clip.info.isImage && typeof clip.info.fps === 'number' && Number.isFinite(clip.info.fps) && clip.info.fps >= 1) {
      return clip.info.fps;
    }
  }
  return 24;
}

export interface BuiltStitchFilterGraph {
  filters: string[];
  videoMap: string;
  audioMap: string;
  totalDuration: number;
  fps: number;
  width: number;
  height: number;
  overlayCards: OverlayCard[];
  hasCaptionsOrOverlays: boolean;
}

/**
 * Pure deterministic FFmpeg filtergraph builder for OpenTV cloud stitching (OPEND-8740 / OPEND-8745).
 * Preserves source FPS, applies exact per-track `adelay` offsets, mutes raw clip audio by default
 * when external tracks exist, ducks BGM under VO via `sidechaincompress`, and normalizes to -14 LUFS.
 */
export function buildStitchFilterGraph(
  clips: readonly StitchClipInput[],
  audioTracks: readonly StitchAudioTrackInput[],
  cues: readonly Cue[],
  packaging: StitchPackagingOptions = {},
  options: { fontDir?: string; maxClips?: number; maxDuration?: number } = {},
): BuiltStitchFilterGraph {
  if (!clips.length || (options.maxClips && clips.length > options.maxClips)) {
    throw new Error('Invalid clip count');
  }
  const { width, height } = clips[0].info;
  if (!width || !height || clips.some(clip => !clip.info.width)) {
    throw new Error('Video required');
  }
  const w = Math.ceil(width / 2) * 2;
  const h = Math.ceil(height / 2) * 2;
  const fps = resolveStitchFps(clips, packaging);
  const filters: string[] = [];
  const stereo = 'aformat=sample_rates=48000:channel_layouts=stereo';

  const clipMetrics = clips.map(clip => {
    const srcStart = clip.info.isImage ? 0 : Math.max(0, clip.trimStartSec ?? 0);
    const maxSrcEnd = clip.info.duration;
    const requestedEnd =
      clip.trimEndSec !== undefined && clip.trimEndSec > srcStart
        ? clip.trimEndSec
        : clip.durationSec !== undefined && clip.durationSec > 0 && clip.info.isImage
          ? clip.durationSec
          : maxSrcEnd;
    const srcEnd = clip.info.isImage ? Math.max(0.5, requestedEnd) : clamp(requestedEnd, srcStart + 0.1, maxSrcEnd);
    const speed = clip.info.isImage ? 1 : clamp(clip.speed ?? 1, 0.25, 4);
    const outDuration = Math.max(0.1, (srcEnd - srcStart) / speed);
    return { srcStart, srcEnd, srcDur: srcEnd - srcStart, speed, outDuration };
  });

  // 1. Per-clip video filters
  clips.forEach((clip, i) => {
    const { srcStart, srcDur, speed } = clipMetrics[i];
    const parts: string[] = [];
    if (srcStart > 0) {
      parts.push(`trim=start=${fmt(srcStart)}:duration=${fmt(srcDur)}`);
    } else {
      parts.push(`trim=duration=${fmt(srcDur)}`);
    }
    parts.push(speed === 1 ? 'setpts=PTS-STARTPTS' : `setpts=(PTS-STARTPTS)/${fmt(speed)}`);
    parts.push(`scale=${w}:${h}:force_original_aspect_ratio=decrease`);
    parts.push(`pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2`);
    parts.push('setsar=1');
    parts.push(`fps=${fps}`);
    parts.push('format=yuv420p');
    const colorFilter = clip.filterPreset ? COLOR_PRESET_FILTER[clip.filterPreset] : undefined;
    if (colorFilter) parts.push(colorFilter);
    if (clips.length > 1) parts.push('settb=AVTB');
    filters.push(`[${i}:v:0]${parts.join(',')}[v${i}]`);
  });

  // 2. Assemble video timeline (hard cuts or xfade transitions) and record exact transition
  // overlaps once so clip audio assembly stays frame-locked across transitions.
  const hasAnyTransition = clips.some((clip, i) => i > 0 && Boolean(clip.transitionIn && XFADE_MAP[clip.transitionIn]));
  const transitionDurs: number[] = clips.map(() => 0);
  let totalDuration = clipMetrics[0].outDuration;
  let videoLabel = '[v0]';

  if (clips.length === 1) {
    videoLabel = '[v0]';
  } else if (!hasAnyTransition) {
    totalDuration = clipMetrics.reduce((sum, m) => sum + m.outDuration, 0);
    const concatIn = clips.map((_, i) => `[v${i}]`).join('');
    filters.push(`${concatIn}concat=n=${clips.length}:v=1:a=0[video_cat]`);
    videoLabel = '[video_cat]';
  } else {
    let accDur = clipMetrics[0].outDuration;
    let cur = '[v0]';
    for (let i = 1; i < clips.length; i++) {
      const next = `[v${i}]`;
      const out = `[vx${i}]`;
      const clipDur = clipMetrics[i].outDuration;
      const xfadeKind = clips[i].transitionIn ? XFADE_MAP[clips[i].transitionIn!] : undefined;
      if (xfadeKind) {
        const reqDur = clips[i].transitionDurationSec ?? 0.5;
        const maxSafe = Math.min(accDur * 0.45, clipDur * 0.45);
        const transDur = clamp(reqDur, 0.1, Math.max(0.1, Math.min(2, maxSafe)));
        transitionDurs[i] = transDur;
        const offset = Math.max(0, accDur - transDur);
        filters.push(`${cur}${next}xfade=transition=${xfadeKind}:duration=${fmt(transDur)}:offset=${fmt(offset)},settb=AVTB${out}`);
        accDur = accDur + clipDur - transDur;
      } else {
        filters.push(`${cur}${next}concat=n=2:v=1:a=0,settb=AVTB${out}`);
        accDur = accDur + clipDur;
      }
      cur = out;
    }
    totalDuration = accDur;
    videoLabel = cur;
  }

  if (options.maxDuration && totalDuration > options.maxDuration) {
    throw new Error('Stitch duration exceeded');
  }

  if (packaging.vignette) {
    filters.push(`${videoLabel}vignette=PI/5[video]`);
    videoLabel = '[video]';
  }

  // 3. Build ASS overlay cards (title / episode / ending) + subtitles
  const overlayCards: OverlayCard[] = [];
  if (packaging.titleCard?.title?.trim()) {
    const startSec = Math.max(0, packaging.titleCard.startSec ?? 0);
    const durSec = clamp(packaging.titleCard.durationSec ?? 2.6, 0.5, Math.max(0.5, totalDuration));
    overlayCards.push({
      kind: 'title',
      startMs: Math.round(startSec * 1000),
      endMs: Math.round(Math.min(totalDuration, startSec + durSec) * 1000),
      title: packaging.titleCard.title.trim(),
      subtitle: packaging.titleCard.subtitle?.trim() || undefined,
      episode: packaging.titleCard.episode?.trim() || undefined,
      style: packaging.titleCard.style ?? 'modern',
    });
  }
  if (packaging.endingCard?.text?.trim()) {
    const durSec = clamp(packaging.endingCard.durationSec ?? 2.8, 0.5, Math.max(0.5, totalDuration));
    const startSec = Math.max(0, totalDuration - durSec);
    overlayCards.push({
      kind: 'ending',
      startMs: Math.round(startSec * 1000),
      endMs: Math.round(totalDuration * 1000),
      title: packaging.endingCard.text.trim(),
      subtitle: packaging.endingCard.subtitle?.trim() || undefined,
      style: packaging.endingCard.style ?? 'modern',
    });
  }

  const hasCaptionsOrOverlays = cues.length > 0 || overlayCards.length > 0;
  let videoMap = videoLabel;
  if (hasCaptionsOrOverlays) {
    filters.push(`${videoLabel}ass=captions.ass${options.fontDir ? ':fontsdir=fonts' : ''}[captioned]`);
    videoMap = '[captioned]';
  }

  // 4. Audio mixing: preserve legacy default (mute raw clip audio when external tracks exist)
  // while honoring explicit per-clip keepAudio/speechAudio opt-in and overlap-locked transitions.
  const hasExternalAudio = audioTracks.length > 0;
  const defaultKeepClipAudio = packaging.keepClipAudio ?? !hasExternalAudio;
  const isClipKept = (clip: StitchClipInput, i: number): boolean => {
    if (packaging.keepClipAudio === false) return false;
    const keep = clip.keepAudio ?? defaultKeepClipAudio;
    return keep && clip.info.hasAudio && !clip.info.isImage && clipMetrics[i].outDuration > 0;
  };
  const keepAnyClipAudio = clips.some((clip, i) => isClipKept(clip, i));
  const hasNativeSpeechAudio = clips.some((clip, i) => isClipKept(clip, i) && clip.speechAudio === true);
  const allKeptClipsAreSpeech =
    hasNativeSpeechAudio && clips.every((clip, i) => !isClipKept(clip, i) || clip.speechAudio === true);

  const foldAudioSegments = (segments: readonly string[], outLabel: string, prefix: string): string => {
    if (segments.length === 1) return segments[0];
    if (!hasAnyTransition) {
      filters.push(`${segments.join('')}concat=n=${segments.length}:v=0:a=1${outLabel}`);
      return outLabel;
    }
    let cur = segments[0];
    for (let i = 1; i < segments.length; i++) {
      const next = segments[i];
      const out = i === segments.length - 1 ? outLabel : `[${prefix}x${i}]`;
      const transDur = transitionDurs[i];
      if (transDur > 0) {
        filters.push(`${cur}${next}acrossfade=d=${fmt(transDur)}:c1=tri:c2=tri${out}`);
      } else {
        filters.push(`${cur}${next}concat=n=2:v=0:a=1${out}`);
      }
      cur = out;
    }
    return cur;
  };

  const voLabels: string[] = [];
  const bgmLabels: string[] = [];
  const otherAudioLabels: string[] = [];
  let clipAudioLabel: string | undefined;
  let clipSpeechControlLabel: string | undefined;

  const hasBgmTracks = audioTracks.some(track => track.role === 'bgm');
  const needsSeparateSpeechControl =
    hasNativeSpeechAudio && !allKeptClipsAreSpeech && hasBgmTracks && packaging.duckBgm !== false;

  if (keepAnyClipAudio) {
    const audioSegments: string[] = [];
    const speechControlSegments: string[] = [];
    clips.forEach((clip, i) => {
      const m = clipMetrics[i];
      const keep = isClipKept(clip, i);
      if (keep) {
        const chain: string[] = [stereo];
        if (m.srcStart > 0) chain.push(`atrim=start=${fmt(m.srcStart)}:duration=${fmt(m.srcDur)}`);
        else chain.push(`atrim=duration=${fmt(m.srcDur)}`);
        chain.push('asetpts=PTS-STARTPTS');
        if (m.speed !== 1) {
          const atempo = buildAtempoChain(m.speed);
          if (atempo) chain.push(atempo);
        }
        chain.push('apad');
        chain.push(`atrim=duration=${fmt(m.outDuration)}`);
        chain.push('asetpts=PTS-STARTPTS');
        const crossfadesIn = i > 0 && transitionDurs[i] > 0;
        const crossfadesOut = i + 1 < clips.length && transitionDurs[i + 1] > 0;
        if (m.outDuration > 0.08) {
          if (!crossfadesIn) chain.push('afade=t=in:st=0:d=0.02');
          if (!crossfadesOut) chain.push(`afade=t=out:st=${fmt(m.outDuration - 0.02)}:d=0.02`);
        }
        if (needsSeparateSpeechControl && clip.speechAudio === true) {
          filters.push(`[${i}:a:0]${chain.join(',')},asplit=2[a${i}][as${i}]`);
          speechControlSegments.push(`[as${i}]`);
        } else {
          filters.push(`[${i}:a:0]${chain.join(',')}[a${i}]`);
          if (needsSeparateSpeechControl) {
            filters.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${fmt(m.outDuration)},asetpts=PTS-STARTPTS[as${i}]`);
            speechControlSegments.push(`[as${i}]`);
          }
        }
      } else {
        filters.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${fmt(m.outDuration)},asetpts=PTS-STARTPTS[a${i}]`);
        if (needsSeparateSpeechControl) {
          filters.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${fmt(m.outDuration)},asetpts=PTS-STARTPTS[as${i}]`);
          speechControlSegments.push(`[as${i}]`);
        }
      }
      audioSegments.push(`[a${i}]`);
    });
    clipAudioLabel = foldAudioSegments(audioSegments, '[original]', 'ax');
    if (needsSeparateSpeechControl) {
      clipSpeechControlLabel = foldAudioSegments(speechControlSegments, '[original_sc]', 'asx');
    }
  }

  const hasVoTracks = audioTracks.some(track => track.role === 'vo');
  const hasForegroundSpeech = hasVoTracks || hasNativeSpeechAudio;

  audioTracks.forEach((track, j) => {
    const inputIdx = clips.length + j;
    const role = track.role ?? 'audio';
    const chain: string[] = [stereo];
    const trimStart = Math.max(0, track.trimStartSec ?? 0);
    const hasTrimEnd = typeof track.trimEndSec === 'number' && Number.isFinite(track.trimEndSec) && track.trimEndSec > trimStart;
    const hasDur = typeof track.durationSec === 'number' && Number.isFinite(track.durationSec) && track.durationSec > 0;
    if (trimStart > 0 && hasTrimEnd) {
      chain.push(`atrim=start=${fmt(trimStart)}:end=${fmt(track.trimEndSec!)}`);
    } else if (trimStart > 0 && hasDur) {
      chain.push(`atrim=start=${fmt(trimStart)}:duration=${fmt(track.durationSec!)}`);
    } else if (trimStart > 0) {
      chain.push(`atrim=start=${fmt(trimStart)}`);
    } else if (hasTrimEnd) {
      chain.push(`atrim=end=${fmt(track.trimEndSec!)}`);
    } else if (hasDur) {
      chain.push(`atrim=duration=${fmt(track.durationSec!)}`);
    }
    chain.push('asetpts=PTS-STARTPTS');

    if (track.reverb === 'underwater') {
      chain.push('lowpass=f=850', 'aecho=0.8:0.75:45|90:0.4|0.25');
    } else if (track.reverb === 'cave') {
      chain.push('aecho=0.8:0.88:60|120:0.45|0.3');
    }

    const defaultVol = role === 'bgm' ? (hasForegroundSpeech ? 0.38 : 0.85) : 1;
    const vol = clamp(track.volume ?? defaultVol, 0, 3);
    if (Math.abs(vol - 1) > 0.001) {
      chain.push(`volume=${fmt(vol)}`);
    }

    const fadeIn = clamp(track.fadeInSec ?? (role === 'bgm' ? 0.35 : 0.02), 0, 5);
    if (fadeIn > 0) {
      chain.push(`afade=t=in:st=0:d=${fmt(fadeIn)}`);
    }

    const trackDur = hasTrimEnd
      ? track.trimEndSec! - trimStart
      : hasDur
        ? track.durationSec!
        : undefined;
    const fadeOut = track.fadeOutSec !== undefined ? clamp(track.fadeOutSec, 0, 8) : undefined;
    if (fadeOut && fadeOut > 0 && trackDur && trackDur > fadeOut + 0.05) {
      chain.push(`afade=t=out:st=${fmt(trackDur - fadeOut)}:d=${fmt(fadeOut)}`);
    }

    const startMs = Math.max(0, Math.round((track.startSec ?? 0) * 1000));
    if (startMs > 0) {
      chain.push(`adelay=${startMs}|${startMs}`);
    }

    const label = `[extra${j}]`;
    filters.push(`[${inputIdx}:a:0]${chain.join(',')}${label}`);
    if (role === 'vo') voLabels.push(label);
    else if (role === 'bgm') bgmLabels.push(label);
    else otherAudioLabels.push(label);
  });

  // 5. BGM bus shaping (trim + smooth BGM-only ending fade) & speech-keyed sidechain ducking.
  // Always pad the sidechain control bus to full totalDuration so short VO clips never truncate BGM.
  const mixInputs: string[] = [];
  let shapedBgmLabel: string | undefined;
  if (bgmLabels.length > 0) {
    const bgmFadeOut = Math.min(1.2, Math.max(0.05, totalDuration * 0.15));
    const bgmFadeStart = Math.max(0, totalDuration - bgmFadeOut);
    if (bgmLabels.length === 1) {
      filters.push(
        `${bgmLabels[0]}atrim=0:${fmt(totalDuration)},asetpts=PTS-STARTPTS,afade=t=out:st=${fmt(bgmFadeStart)}:d=${fmt(bgmFadeOut)}[bgm_raw]`,
      );
    } else {
      filters.push(
        `${bgmLabels.join('')}amix=inputs=${bgmLabels.length}:duration=longest:dropout_transition=0:normalize=0,atrim=0:${fmt(totalDuration)},asetpts=PTS-STARTPTS,afade=t=out:st=${fmt(bgmFadeStart)}:d=${fmt(bgmFadeOut)}[bgm_raw]`,
      );
    }
    shapedBgmLabel = '[bgm_raw]';
  }

  const shouldDuckBgm =
    Boolean(shapedBgmLabel)
    && packaging.duckBgm !== false
    && (voLabels.length > 0 || hasNativeSpeechAudio);

  if (shouldDuckBgm && shapedBgmLabel) {
    const controlTapLabels: string[] = [];
    if (voLabels.length === 1) {
      filters.push(`${voLabels[0]}asplit=2[vo_sc_raw][vo_mix]`);
      mixInputs.push('[vo_mix]');
      controlTapLabels.push('[vo_sc_raw]');
    } else if (voLabels.length > 1) {
      filters.push(
        `${voLabels.join('')}amix=inputs=${voLabels.length}:duration=longest:dropout_transition=0:normalize=0,asplit=2[vo_sc_raw][vo_mix]`,
      );
      mixInputs.push('[vo_mix]');
      controlTapLabels.push('[vo_sc_raw]');
    }

    if (clipAudioLabel) {
      if (hasNativeSpeechAudio) {
        if (clipSpeechControlLabel) {
          // Mixed speech + non-speech kept clips: audible bus already separated from speech-only control bus.
          mixInputs.push(clipAudioLabel);
          filters.push(`${clipSpeechControlLabel}highpass=f=200,lowpass=f=3500[clip_sc_raw]`);
          controlTapLabels.push('[clip_sc_raw]');
        } else {
          filters.push(`${clipAudioLabel}asplit=2[clip_sc_in][clip_mix]`);
          mixInputs.push('[clip_mix]');
          // Band-limit only the control tap so low-frequency room rumble does not falsely crush BGM.
          filters.push('[clip_sc_in]highpass=f=200,lowpass=f=3500[clip_sc_raw]');
          controlTapLabels.push('[clip_sc_raw]');
        }
      } else {
        mixInputs.push(clipAudioLabel);
      }
    }

    if (controlTapLabels.length === 1) {
      filters.push(`${controlTapLabels[0]}apad,atrim=0:${fmt(totalDuration)},asetpts=PTS-STARTPTS[vo_sc]`);
    } else {
      filters.push(
        `${controlTapLabels.join('')}amix=inputs=${controlTapLabels.length}:duration=longest:dropout_transition=0:normalize=0,apad,atrim=0:${fmt(totalDuration)},asetpts=PTS-STARTPTS[vo_sc]`,
      );
    }
    const scThreshold = hasNativeSpeechAudio ? '0.08' : '0.04';
    const scRatio = hasNativeSpeechAudio ? '3.5' : '4';
    filters.push(
      `${shapedBgmLabel}[vo_sc]sidechaincompress=threshold=${scThreshold}:ratio=${scRatio}:attack=30:release=350[bgm_ducked]`,
    );
    mixInputs.push('[bgm_ducked]', ...otherAudioLabels);
  } else {
    mixInputs.push(
      ...voLabels,
      ...(clipAudioLabel ? [clipAudioLabel] : []),
      ...(shapedBgmLabel ? [shapedBgmLabel] : []),
      ...otherAudioLabels,
    );
  }

  // 6. Master mix, crisp anti-pop ending fade (dialogue stays unattenuated), and -14 LUFS loudness norm.
  if (mixInputs.length === 0) {
    filters.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${fmt(totalDuration)}[mix]`);
  } else {
    if (mixInputs.length === 1) {
      filters.push(`${mixInputs[0]}acopy[mix_raw]`);
    } else {
      filters.push(`${mixInputs.join('')}amix=inputs=${mixInputs.length}:duration=longest:dropout_transition=0:normalize=0[mix_raw]`);
    }
    const targetLufs = clamp(packaging.targetLufs ?? -14, -24, -8);
    const masterFadeOut = Math.min(0.06, Math.max(0.02, totalDuration * 0.1));
    const fadeStart = Math.max(0, totalDuration - masterFadeOut);
    filters.push(
      `[mix_raw]apad,atrim=0:${fmt(totalDuration)},afade=t=out:st=${fmt(fadeStart)}:d=${fmt(masterFadeOut)},loudnorm=I=${fmt(targetLufs)}:TP=-1.5:LRA=7[mix]`,
    );
  }

  return {
    filters,
    videoMap,
    audioMap: '[mix]',
    totalDuration,
    fps,
    width: w,
    height: h,
    overlayCards,
    hasCaptionsOrOverlays,
  };
}

function canStreamCopyConcat(
  dir: string,
  clips: readonly StitchClipInput[],
  audioTracks: readonly StitchAudioTrackInput[],
  cues: readonly Cue[],
  packaging: StitchPackagingOptions,
  plan: BuiltStitchFilterGraph,
): boolean {
  if (
    audioTracks.length > 0
    || cues.length > 0
    || plan.hasCaptionsOrOverlays
    || packaging.vignette
    || packaging.keepClipAudio === false
    || typeof packaging.targetLufs === 'number'
    || clips.length === 0
  ) {
    return false;
  }
  const first = clips[0].info;
  if (
    first.isImage
    || !first.hasAudio
    || first.hasRotation
    || !first.width
    || !first.height
    || !MP4_FORMAT_RE.test(first.format)
    || first.videoCodec !== 'h264'
    || first.pixFmt !== 'yuv420p'
    || !first.frameRate
    || !first.videoTimeBase
  ) {
    return false;
  }
  if (typeof packaging.fps === 'number' && first.fps !== undefined && Math.abs(packaging.fps - first.fps) > 0.1) {
    return false;
  }
  return clips.every(clip => {
    const { file, info } = clip;
    if (
      info.isImage
      || !info.hasAudio
      || info.hasRotation
      || !MP4_FORMAT_RE.test(info.format)
      || info.width !== first.width
      || info.height !== first.height
      || info.videoCodec !== first.videoCodec
      || info.pixFmt !== first.pixFmt
      || info.frameRate !== first.frameRate
      || info.videoTimeBase !== first.videoTimeBase
    ) {
      return false;
    }
    if (
      (clip.trimStartSec !== undefined && clip.trimStartSec > 0)
      || (clip.trimEndSec !== undefined && clip.trimEndSec < info.duration - 0.05)
      || (clip.durationSec !== undefined && Math.abs(clip.durationSec - info.duration) > 0.05)
      || (clip.speed !== undefined && Math.abs(clip.speed - 1) > 0.001)
      || (clip.transitionIn !== undefined && clip.transitionIn !== 'none' && clip.transitionIn !== 'cut')
      || clip.keepAudio === false
      || (clip.filterPreset !== undefined && clip.filterPreset !== 'none')
    ) {
      return false;
    }
    if (clips.length === 1) return true;
    // Only allow trusted direct sandbox filenames in generated concat lists (-safe 1).
    return dirname(file) === dir && SAFE_SANDBOX_FILENAME_RE.test(basename(file));
  });
}

async function tryStreamCopyStitch(
  s: Sandbox,
  clips: readonly StitchClipInput[],
  plan: BuiltStitchFilterGraph,
  outFile: string,
): Promise<Probe | null> {
  const concatList = join(s.dir, 'concat-fast.txt');
  try {
    if (clips.length === 1) {
      await ffmpeg(s, [clips[0].file], [
        '-map', '0:v:0', '-map', '0:a:0', '-map_metadata', '-1',
        '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
        '-movflags', '+faststart', outFile,
      ]);
    } else {
      // Every clip was already downloaded into `s.dir` and validated via `probe()` with MEDIA_FORMAT_WHITELIST.
      // Stream-copy H.264 video (lossless, ~1-2s) while normalizing AAC audio across clip boundaries so
      // per-clip AAC priming padding never triggers non-monotonic DTS muxing errors.
      const lines = clips.map(clip => `file '${basename(clip.file)}'`);
      await writeFile(concatList, `${lines.join('\n')}\n`, 'utf8');
      await s.run(s.config.ffmpeg, [
        '-nostdin', '-v', 'error', '-xerror',
        '-protocol_whitelist', 'file,pipe',
        '-f', 'concat', '-safe', '1', '-i', concatList,
        '-map', '0:v:0', '-map', '0:a:0', '-map_metadata', '-1',
        '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
        '-movflags', '+faststart', outFile,
      ]);
    }
    const copiedInfo = await probe(s, outFile);
    if (
      copiedInfo.width
      && copiedInfo.hasAudio
      && Math.abs(copiedInfo.duration - plan.totalDuration) <= Math.max(0.25, clips.length / plan.fps)
    ) {
      return copiedInfo;
    }
    await rm(outFile, { force: true }).catch(() => {});
    return null;
  } catch {
    // fail-open: fall back to normalized filter_complex + libx264 re-encode when stream copy fails.
    await rm(outFile, { force: true }).catch(() => {});
    return null;
  } finally {
    await rm(concatList, { force: true }).catch(() => {});
  }
}

export async function stitch(
  s: Sandbox,
  clips: StitchClipInput[],
  audio: Array<string | StitchAudioTrackInput>,
  cues: Cue[],
  packaging: StitchPackagingOptions = {},
) {
  const { config, dir } = s;
  const audioTracks: StitchAudioTrackInput[] = audio.map(entry =>
    typeof entry === 'string' ? { file: entry, startSec: 0, role: 'audio' } : entry,
  );
  const plan = buildStitchFilterGraph(clips, audioTracks, cues, packaging, {
    fontDir: config.fontDir,
    maxClips: config.maxClips,
    maxDuration: config.maxDuration,
  });

  const file = join(dir, 'export.mp4');
  let info: Probe | null = null;

  if (canStreamCopyConcat(dir, clips, audioTracks, cues, packaging, plan)) {
    info = await tryStreamCopyStitch(s, clips, plan, file);
  }

  if (!info) {
    if (plan.hasCaptionsOrOverlays) {
      const assContent = captions(cues, plan.width, plan.height, {
        preset: packaging.subtitlePreset,
        speakerStyles: packaging.speakerStyles,
        overlayCards: plan.overlayCards,
      });
      await writeFile(join(dir, 'captions.ass'), assContent);
      if (config.fontDir) await symlink(config.fontDir, join(dir, 'fonts'), 'dir');
    }

    const clipInputs = clips.map(c => {
      const stillDur = c.durationSec && c.durationSec > 0 ? c.durationSec : c.info.duration;
      return c.info.isImage
        ? { file: c.file, extraBeforeInput: ['-loop', '1', '-t', String(stillDur)] }
        : c.file;
    });
    const audioInputs = audioTracks.map(track => track.file);

    await ffmpeg(s, [...clipInputs, ...audioInputs], [
      '-filter_complex', plan.filters.join(';'),
      '-map', plan.videoMap,
      '-map', plan.audioMap,
      '-map_metadata', '-1',
      '-t', String(plan.totalDuration),
      '-r', String(plan.fps),
      '-c:v', 'libx264',
      '-preset', config.stitchPreset || 'medium',
      '-crf', '18',
      '-threads', config.threads,
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-b:a', '192k',
      '-ar', '48000',
      '-ac', '2',
      '-movflags', '+faststart',
      file,
    ]);
    info = await probe(s, file);
    if (!info.width || !info.hasAudio || Math.abs(info.duration - plan.totalDuration) > Math.max(0.25, clips.length / plan.fps)) {
      throw new Error('Incomplete export');
    }
  }
  const cover = join(dir, 'cover.jpg');
  await ffmpeg(s, [file], ['-frames:v', '1', '-threads', config.threads, cover]);
  return { file, cover, info };
}

// A bounded contact sheet spans the first frame through the final fraction of a second.
// Keep the legacy 12-frame clock for already queued media jobs during a rolling deploy.
export function contactPlan(seconds: number, frameCount = seconds < 90 ? 16 : seconds < 300 ? 24 : 32) {
  const last = frameCount === 12 ? seconds * 11 / 12 : seconds - Math.min(0.4, seconds / frameCount);
  const frameTimes = Array.from({ length: frameCount }, (_, i) => +(i * last / (frameCount - 1)).toFixed(3));
  return { columns: 4, frameCount, last, frameTimes };
}

export async function extractFrames(s: Sandbox, file: string, info: Probe, start = 0, end = info.duration, readVideo = false) {
  if (!info.width || info.isImage || !/^(mov|matroska)(,|$)/.test(info.format)) {
    throw new Error('Unsupported source video');
  }
  if (!(start >= 0 && end > start && end <= info.duration)) throw new Error('Invalid source range');
  // Limit the requested interval, never truncate it or silently lose the reader clips.
  if (end - start > s.config.maxDuration || (readVideo && !readerWindows(end - start).length)) throw new Error('VIDEO_RANGE_TOO_LONG');
  const sheet = join(s.dir, 'contact.jpg');
  // Seek before decoding so a short excerpt at the end does not decode the whole source.
  const range = start || end < info.duration ? ['-ss', String(start), '-t', String(end - start)] : [];
  const { columns, frameCount, last } = contactPlan(end - start);
  const cell = info.height && info.height > info.width ? '180:320' : '320:180';
  const rate = 'setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=1,fps=' + (frameCount - 1) + '/' + last +
    ':start_time=0:round=up,trim=end_frame=' + frameCount;
  await ffmpeg(s, [{ file, extraBeforeInput: range }], ['-filter_complex', '[0:v:0]' + rate +
    ',scale=' + cell + ':force_original_aspect_ratio=decrease,pad=' + cell + ':(ow-iw)/2:(oh-ih)/2,split[frames][tiles];' +
    '[tiles]tile=' + columns + 'x' + frameCount / columns + '[sheet]',
    '-map', '[frames]', '-frames:v', String(frameCount), '-threads', s.config.threads,
    join(s.dir, 'frame-%02d.jpg'), '-map', '[sheet]', '-frames:v', '1', '-threads', s.config.threads, sheet]);
  const frames = (await readdir(s.dir)).filter(name => /^frame-\d+\.jpg$/.test(name)).sort();
  if (frames.length !== frameCount) throw new Error('Missing video frames');
  return { sheet, frames };
}

// Keep one source clock. Overlap at boundaries so that a reply or moving
// hand at the cut is available to both readers. Never truncate the ending.
export function readerWindows(seconds: number) {
  const count = Math.ceil(seconds / 300);
  if (!Number.isFinite(seconds) || seconds <= 0 || count > 6) return [];
  return Array.from({ length: count }, (_, i) => ({
    start: Math.max(0, seconds * i / count - 2), end: seconds * (i + 1) / count,
  }));
}

export async function encodeWindow(s: Sandbox, file: string, start: number, end: number) {
  const duration = end - start;
  const rate = Math.max(40, Math.min(460, Math.floor(6 * 1024 ** 2 * 8 * 0.85 / duration / 1000) - 35));
  const side = rate > 140 ? 640 : 480;
  // Bound the MP4 time base. An arbitrary decimal rate can turn into a
  // fraction with a huge numerator and overflow packet offsets when muxing.
  const fps = Math.round(Math.min(3, Math.max(1, 440 / duration)) * 100) + '/100';
  const path = join(s.dir, 'reader-' + start + '.mp4');
  await ffmpeg(s, [{ file, extraBeforeInput: ['-ss', String(start)] }], ['-t', String(duration), '-map', '0:v:0', '-map', '0:a:0?',
    '-map_metadata', '-1', '-vf', 'fps=' + fps + ':eof_action=pass,scale=' + side + ':' + side +
      ':force_original_aspect_ratio=decrease:force_divisible_by=2',
    '-c:v', 'libx264', '-threads', s.config.threads, '-preset', 'veryfast', '-crf', '26',
    '-maxrate', rate + 'k', '-bufsize', rate * 2 + 'k', '-pix_fmt', 'yuv420p',
    '-ac', '1', '-ar', '16000', '-c:a', 'aac', '-b:a', '32k', '-movflags', '+faststart', path]);
  return path;
}
