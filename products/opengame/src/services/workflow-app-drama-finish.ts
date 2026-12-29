import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { promisify } from 'node:util';
import type { WorkflowAppDramaPlan, WorkflowAppShotState } from '../../shared/workflow-apps.ts';
import { timedCaptionCues } from './workflow-app-captions.ts';
import type { ProbedClipMeta } from './workflow-app-stitcher.ts';

const run = promisify(execFile);
const finishScript = fileURLToPath(new URL('./workflow-app-drama-finish.py', import.meta.url));
const templateFinishScript = fileURLToPath(new URL('./commerce-dialogue/finish_adapter.py', import.meta.url));

export interface DramaFinishingPlan {
  readonly templateId?: WorkflowAppDramaPlan['templateId'];
  readonly aspectRatio?: string;
  readonly shots: readonly Pick<WorkflowAppShotState, 'index' | 'durationSec' | 'lines' | 'dialogue'>[];
  readonly keywords?: readonly string[];
}

type Scene = {
  index: number;
  duration: number;
  lines: { start: number; text: string }[];
};

export function prepareDramaFinish(plan: DramaFinishingPlan, indices: readonly number[]) {
  const shots = new Map(plan.shots.map(s => [s.index, s]));
  if (shots.size !== plan.shots.length || indices.length !== shots.size || new Set(indices).size !== shots.size ||
      !indices.length || indices.length > 12) {
    throw new Error('Invalid clip list for ad finishing.');
  }
  const aspectRatio = plan.aspectRatio ?? (plan.templateId ? '9:16' : undefined);
  if (plan.templateId && aspectRatio !== '9:16' && aspectRatio !== '16:9') {
    throw new Error('The commerce-dialogue template requires 9:16 or 16:9 video.');
  }
  if (plan.templateId === 'commerce-dialogue/yam-v1' && aspectRatio !== '9:16') {
    throw new Error('The archived recording requires its original 9:16 delivery.');
  }
  const keywords = plan.keywords ?? [];
  const cues: { text: string; start: number; end: number }[] = [];
  let offset = 0;
  const scenes = indices.map((index): Scene => {
    const shot = shots.get(index);
    if (!shot || !Number.isFinite(shot.durationSec) || shot.durationSec < 1 || shot.durationSec > 15) {
      throw new Error('Invalid duration or missing shot for ad finishing.');
    }
    const duration = shot.durationSec;
    // Use the delivered shot durations, including any model-specific rounding.
    const lines = shot.lines?.map(l => ({ text: l.text, start: l.startSec })) ??
      (shot.dialogue.trim() ? [{ text: shot.dialogue, start: 0 }] : []);
    for (const [i, line] of lines.entries()) {
      const end = lines[i + 1]?.start ?? duration;
      if (!Number.isFinite(line.start) || line.start < 0 || line.start >= end || end > duration) {
        throw new Error('Invalid dialogue timing for ad finishing.');
      }
      if (plan.templateId) {
        // The packaged template owns phrase segmentation and timing. Only
        // retain full lines here for the CJK font availability check.
        cues.push({ text: line.text, start: offset + line.start, end: offset + end });
        continue;
      }
      for (const cue of timedCaptionCues(line.text, offset + line.start, offset + end, keywords)) {
        cues.push({ text: cue.phrase, start: cue.start, end: cue.end });
      }
    }
    offset += duration;
    return { index, duration, lines };
  });
  return { scenes, cues, keywords, music: true, duration: offset, aspectRatio, templateId: plan.templateId };
}

type Dimensions = Pick<ProbedClipMeta, 'width' | 'height'>;

export function resolveDramaCanvas(clips: readonly Dimensions[], aspectRatio?: string) {
  const first = clips[0] ?? { width: 720, height: 1280 };
  if (!aspectRatio) return { width: first.width, height: first.height, targetRatio: undefined };
  const ratio = /^([1-9]\d{0,2}):([1-9]\d{0,2})$/.exec(aspectRatio);
  if (!ratio) throw new Error('Invalid drama ad aspect ratio.');
  const targetRatio = Number(ratio[1]) / Number(ratio[2]);
  // Keep the native long edge and correct only the encoder's small rounding differences.
  const even = (pixels: number) => 2 * Math.max(1, Math.round(pixels / 2));
  return targetRatio < 1
    ? { width: even(first.height * targetRatio), height: first.height, targetRatio }
    : { width: first.width, height: even(first.width / targetRatio), targetRatio };
}

export function dramaFrameFilter(canvas: ReturnType<typeof resolveDramaCanvas>) {
  const { width, height, targetRatio } = canvas;
  // Declared formats have already passed the template's per-clip geometry check.
  if (targetRatio !== undefined) return `scale=${width}:${height},setsar=1`;
  // Legacy calls without an explicit format retain the complete source frame.
  return `scale=${width}:${height}:force_original_aspect_ratio=decrease,` +
    `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black,setsar=1`;
}

export async function finishDramaVideo(input: {
  dir: string;
  env: Record<string, string>;
  clips: readonly string[];
  metadata: readonly ProbedClipMeta[];
  timeline: ReturnType<typeof prepareDramaFinish>;
  font: string | null;
  fontsDir?: string;
  ffmpeg: string;
}) {
  const { dir, env, clips, metadata, timeline, font, fontsDir, ffmpeg } = input;
  if (timeline.templateId) {
    // No paths, user-provided code or reviewed edits cross this boundary.
    const { scenes, keywords, music, aspectRatio } = timeline;
    await writeFile(path.join(dir, 'finish.json'), JSON.stringify({ scenes, keywords, music, font, aspectRatio }));
    await run('python3', ['-I', '-B', templateFinishScript], {
      cwd: dir, env: { ...env, OPENBLAS_NUM_THREADS: '1', OMP_NUM_THREADS: '1' },
      timeout: 330_000, maxBuffer: 2 * 1024 * 1024,
    });
    return readFile(path.join(dir, 'subs.srt'), 'utf8');
  }
  const canvas = resolveDramaCanvas(metadata, timeline.aspectRatio);
  const { width, height } = canvas;
  const { frameRate } = metadata[0];
  const fps = frameRate && frameRate >= 12 && frameRate <= 60 ? Math.round(frameRate) : 24;
  const common = ['-nostdin', '-y', '-loglevel', 'error'];
  const localInput = ['-protocol_whitelist', 'file', '-threads', '2', '-i'];
  const args = [...common, '-filter_complex_threads', '2'];
  const filters: string[] = [];
  const labels: string[] = [];

  for (const [i, clip] of clips.entries()) {
    const scene = timeline.scenes[i];
    const frames = Math.round(scene.duration * fps);
    const pcm = path.join(dir, String(i + 1).padStart(2, '0') + '.f32');
    if (metadata[i].hasAudio) {
      await run(ffmpeg, [...common, ...localInput, clip, '-vn', '-map', '0:a:0', '-t', String(scene.duration),
        '-ar', '48000', '-ac', '2', '-f', 'f32le', pcm], { env, timeout: 30_000 });
    } else {
      await writeFile(pcm, '');
    }
    args.push(...localInput, clip);
    filters.push(
      `[${i}:v]setpts=PTS-STARTPTS,fps=${fps},${dramaFrameFilter(canvas)},format=yuv420p,` +
      'tpad=stop_mode=clone:stop_duration=1,trim=end_frame=' + frames + '[v' + i + ']',
    );
    labels.push('[v' + i + ']');
  }

  await writeFile(path.join(dir, 'finish.json'), JSON.stringify({ ...timeline, width, height, font }));
  // Keep the Python helper isolated. Only fixed filenames in this run's directory
  // and the static script path reach subprocess arguments. Script text stays in JSON.
  await run('python3', ['-I', '-B', finishScript], {
    cwd: dir, env: { ...env, OPENBLAS_NUM_THREADS: '1', OMP_NUM_THREADS: '1' }, timeout: 90_000,
  });
  const srt = await readFile(path.join(dir, 'subs.srt'), 'utf8');
  const n = clips.length;
  filters.push(labels.join('') + 'concat=n=' + n + ':v=1:a=0,split=2[clean][base]');
  const fonts = fontsDir ? ':fontsdir=' + fontsDir : '';
  filters.push(srt.trim() ? '[base]ass=filename=captions.ass' + fonts + '[film]' : '[base]null[film]');
  args.push(...localInput, 'clean.wav', ...localInput, 'film.wav', '-filter_complex', filters.join(';'));
  for (const [i, label] of ['clean', 'film'].entries()) {
    args.push('-map', '[' + label + ']', '-map', (n + i) + ':a', '-c:v', 'libx264', '-threads:v', '2',
      '-preset', 'veryfast', '-crf', '17', '-r', String(fps), '-c:a', 'aac', '-b:a', '192k',
      '-movflags', '+faststart', label === 'clean' ? 'clean.mp4' : 'final.mp4');
  }
  await run(ffmpeg, args, { cwd: dir, env, timeout: 300_000, maxBuffer: 2 * 1024 * 1024 });
  return srt;
}
