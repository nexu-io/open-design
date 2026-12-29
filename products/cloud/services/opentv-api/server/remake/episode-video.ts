import { runCommand as run } from '../child-processes.ts';
import { readFile, stat } from 'node:fs/promises';

export const READER = 'gemini-4-neon';
const MAX_INLINE_BYTES = 6 * 1024 * 1024;

// A transport budget, independent of both story duration and editorial cuts.
// Retain the source clock, including silence, and adapt sampling to the payload.
export async function encodeReference(ffmpeg: string, file: string, output: string,
  offset: number, duration: number, detail = false, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const budgetKbps = Math.floor((MAX_INLINE_BYTES * 8 * 0.87) / (duration * 1000));
  const rate = Math.max(40, Math.min(detail ? 850 : 460, budgetKbps - 35));
  // At 6 fps a one-frame insert can round down to zero samples. Keep short
  // takes at a higher cadence and include the final partial sample interval.
  const fps = detail ? (duration < 1 ? 30 : 6) : Math.min(3, Math.max(1, 440 / duration));
  const side = detail ? 850 : rate > 140 ? 640 : 480;
  await run(ffmpeg, [
    '-nostdin', '-loglevel', 'error', '-y', '-ss', String(offset), '-i', file, '-t', String(duration),
    '-map', '0:v:0', '-map', '0:a:0?', '-map_metadata', '-1',
    '-vf', 'fps=' + fps + ':eof_action=pass,scale=' + side + ':' + side + ':force_original_aspect_ratio=decrease:force_divisible_by=2',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-maxrate', rate + 'k', '-bufsize', (rate * 2) + 'k',
    '-pix_fmt', 'yuv420p', '-ac', '1', '-ar', '16000', '-c:a', 'aac', '-b:a', '32k', '-movflags', '+faststart', output,
  ], { signal, timeout: 150_000, windowsHide: true });
  signal?.throwIfAborted();
  if ((await stat(output)).size > MAX_INLINE_BYTES) throw new Error('Reference media exceeds transport budget');
  return 'data:video/mp4;base64,' + await readFile(output, { encoding: 'base64', signal });
}
