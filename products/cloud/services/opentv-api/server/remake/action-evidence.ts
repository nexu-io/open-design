import { runCommand as run } from '../child-processes.ts';
import { copyFile, mkdtemp, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { readScreenCaptions } from './caption-evidence.ts';

const FPS = 8;
const PIXELS = 80 * 48;
const FRAMES_PER_GROUP = 6;

// Rank sustained change, not isolated hard cuts or flashes. Keep chronological
// coverage even if the busiest scene is near the end of a quiet episode.
export function actionGroups(gray: Uint8Array) {
  const count = Math.floor(gray.length / PIXELS);
  if (count < FRAMES_PER_GROUP) throw new Error('Insufficient video frames');
  const delta = new Float64Array(count);
  for (let n = 1; n < count; n++) {
    const start = n * PIXELS;
    for (let j = start; j < start + PIXELS; j++) delta[n] += Math.abs(gray[j] - gray[j - PIXELS]);
    delta[n] /= PIXELS;
  }
  const groups = Math.ceil(count / (4 * FPS));
  return Array.from({ length: groups }, (_, index) => {
    const lo = Math.round((count * index) / groups);
    const hi = Math.round((count * (index + 1)) / groups) - 1;
    let best = 0;
    let peak = -1;
    for (let i = lo + 6; i <= hi - 8; i++) {
      const window = delta.slice(i - 4, i + 5).sort();
      const score = window.subarray(0, 7).reduce((a, b) => a + b, 0);
      if (score > best) {
        best = score;
        peak = i;
      }
    }
    // In quiet or very short windows keep a time spread. Reserve first and
    // last frames for the opening and ending, even if neither has motion.
    let frames = Array.from({ length: 4 }, (_, j) => lo + Math.round(((hi - lo) * j) / 3));
    if (peak >= 0 && groups > 1) {
      const before = peak - 6;
      const after = peak + 5;
      const leading = index === 0 || (index !== groups - 1 && peak - lo > hi - peak);

      frames = leading
        ? [index === 0 ? lo : Math.floor((lo + before) / 2), Math.max(lo + 1, before), peak, after]
        : [before, peak, after, index === groups - 1 ? hi : Math.ceil((after + hi) / 2)];
    }
    // Preserve the action triplet and fill the largest temporal gaps so
    // the quieter setup or a delayed reaction also reaches the model.
    while (frames.length < FRAMES_PER_GROUP) {
      const edges = [lo - 1, ...frames, hi + 1];
      let gap = 1;
      for (let j = 2; j < edges.length; j++) {
        if (edges[j] - edges[j - 1] > edges[gap] - edges[gap - 1]) gap = j;
      }
      frames.splice(gap - 1, 0, Math.floor((edges[gap - 1] + edges[gap]) / 2));
    }
    return { lo, hi, frames };
  });
}

export async function extractActionEvidence(ffmpeg: string, video: string, dir: string, portrait: boolean, start: number, duration: number) {
  // Keep the entire timeline in the evidence sheet. Bound pixel count instead of
  // cutting off the input when an episode has a short output budget.
  const fps = Math.min(FPS, 768 / duration);
  const input = ['-nostdin', '-y', '-loglevel', 'error', '-ss', String(start), '-t', String(duration), '-i', video, '-an', '-sn'];
  const { stdout } = await run(
    ffmpeg,
    [...input, '-vf', `fps=${fps},scale=80:48:flags=fast_bilinear,format=gray`, '-f', 'rawvideo', 'pipe:1'],
    { encoding: 'buffer', timeout: 180000, maxBuffer: 12 * 1024 * 1024, windowsHide: true },
  );
  const groups = actionGroups(stdout);
  const tmp = await mkdtemp(path.join(dir, '.evidence-'));
  const opts = { timeout: 180000, windowsHide: true };
  try {
    const pattern = path.join(tmp, 'ev-%03d.jpg');
    // Bound the FFmpeg expression tree depth for a whole episode.
    const select = groups
      .map((g) => '(' + g.frames.map((i) => 'eq(n,' + i + ')').join('+') + ')')
      .join('+');
    await run(
      ffmpeg,
      [
        ...input,
        '-vf',
        `fps=${fps},select='${select}',scale=480:480:force_original_aspect_ratio=decrease`,
        '-fps_mode',
        'vfr',
        '-q:v',
        '3',
        pattern,
      ],
      opts,
    );
    // Preview indices describe evidence, independent of the eventual story beats.
    // Allow a chosen beat to point to the closest actual frame, including the last reaction.
    const sampled = groups.map(({ lo, hi, frames }, i) => ({
      shotIndex: i,
      startSec: lo / fps,
      endSec: (hi + 1) / fps,
      durationSec: (hi + 1 - lo) / fps,
      times: frames.map((n) => n / fps),
    }));
    const source = (i: number) => path.join(tmp, 'ev-' + String(i).padStart(3, '0') + '.jpg');
    await stat(source(groups.length * FRAMES_PER_GROUP));
    const frames = sampled.flatMap(s => s.times).map((time, index) => ({
      time, filename: 'frame-' + String(index + 1).padStart(2, '0') + '.jpg',
    }));
    await Promise.all(frames.map((f, i) => copyFile(source(i + 1), path.join(dir, f.filename))));
    const cols = Math.max(1, Math.round(Math.sqrt(frames.length * (portrait ? 1.6 : 0.625))));
    const rows = Math.ceil((groups.length * FRAMES_PER_GROUP) / cols);
    const box = portrait ? '160:256' : '256:160';
    const contactSheetFilename = 'contact-sheet.jpg';
    await run(
      ffmpeg,
      [
        '-nostdin',
        '-y',
        '-loglevel',
        'error',
        '-i',
        pattern,
        '-vf',
        'scale=' +
          box +
          ':force_original_aspect_ratio=decrease,pad=' +
          box +
          ':(ow-iw)/2:(oh-ih)/2,tile=' +
          cols +
          'x' +
          rows,
        '-frames:v',
        '1',
        '-q:v',
        '2',
        path.join(dir, contactSheetFilename),
      ],
      opts,
    );
    const cues = await readScreenCaptions(
      ffmpeg,
      video,
      tmp,
      sampled.map((s) => Math.min(s.endSec, duration)),
      Math.max(1, duration / 360), start,
    );
    return {
      sampled: sampled.map((s, index) => ({ ...s, cues: cues[index] })),
      contactSheetFilename,
      cols,
      frames,
    };
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}
