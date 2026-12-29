import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { CDPSession, Page } from 'puppeteer-core';

/** Frames per second of every recorded trailer clip. */
const TRAILER_CLIP_FPS = 30;
/** Seconds of gameplay each trailer clip keeps. */
const TRAILER_CLIP_SECONDS = 5;
/** JPEG quality of captured page frames; high enough that the H.264 encode, not the capture, sets the quality. */
const FRAME_JPEG_QUALITY = 90;
/** How long encoding one clip may take. */
const ENCODE_TIMEOUT_MS = 60_000;

type Execute = (command: string, args: string[], cwd: string, timeoutMs: number) => Promise<{ code: number | null; stderr: string }>;

/**
 * One captured clip waiting to be encoded. Clips are encoded only after the browser closed, so the game no longer
 * renders while FFmpeg encodes; `dir` holds the clip's frames and audio until then.
 */
export interface TrailerClipCapture {
  readonly relative: string;
  readonly target: string;
  readonly dir: string;
  /** FFmpeg input arguments that read the captured frames. */
  readonly input: readonly string[];
  /** The clip's final video filter. */
  readonly videoFilter: string;
  readonly audio: string | null;
  readonly timing: Record<string, string | number | boolean>;
}

/**
 * The seconds each frame stays on screen: until the next frame, and the last one until capture stopped. The
 * encoder's `fps` filter then puts frames on the clip's constant 30 fps grid, as puppeteer's screencast recorder did.
 */
export function frameDurations(timestamps: readonly number[], stoppedAt: number): number[] {
  return timestamps.map((at, index) => Math.max(0, (index + 1 < timestamps.length ? timestamps[index + 1] : Math.max(stoppedAt, at + 1 / TRAILER_CLIP_FPS)) - at));
}

/** An FFmpeg concat list that shows each frame file for its duration. */
export function frameConcatList(files: readonly string[], durations: readonly number[]): string {
  const lines = ['ffconcat version 1.0'];
  files.forEach((file, index) => lines.push(`file '${file}'`, `duration ${durations[index].toFixed(6)}`));
  // The concat demuxer ignores the last entry's duration unless the file is listed once more.
  if (files.length) lines.push(`file '${files.at(-1)}'`);
  return `${lines.join('\n')}\n`;
}

export interface JpegFrameCapture {
  /** Stops capturing and writes the frame list; returns the FFmpeg input that reads it and the frame count. */
  stop(): Promise<{ input: string[]; captured: number }>;
}

/**
 * Captures the page as JPEG screencast frames into `dir`, with the time each frame was shown. Nothing is encoded
 * while the game runs: no PNG frames, no VP9 intermediate. `encodeTrailerClip` turns the frames into the clip once.
 */
export async function startJpegFrameCapture(page: Page, dir: string): Promise<JpegFrameCapture> {
  const client: CDPSession = await page.createCDPSession();
  const files: string[] = [];
  const timestamps: number[] = [];
  let writing: Promise<unknown> = Promise.resolve();
  let failure: unknown;
  client.on('Page.screencastFrame', event => {
    void client.send('Page.screencastFrameAck', { sessionId: event.sessionId })
      .catch(() => undefined); // fail-open: a lost ack only ends the capture early; the frame count decides the clip
    const at = event.metadata.timestamp;
    if (at === undefined) return;
    const file = `f-${String(files.length + 1).padStart(5, '0')}.jpg`;
    files.push(file);
    timestamps.push(at);
    const data = Buffer.from(event.data, 'base64');
    writing = writing.then(() => writeFile(path.join(dir, file), data)).catch(error => { failure ??= error; });
  });
  try {
    await client.send('Page.startScreencast', { format: 'jpeg', quality: FRAME_JPEG_QUALITY });
  } catch (error) {
    await client.detach().catch(() => undefined); // fail-open: the start error below is the one to report
    throw error;
  }
  return {
    async stop() {
      // fail-open: a page that already closed has stopped sending frames; the frames captured so far decide the clip.
      await client.send('Page.stopScreencast').catch(() => undefined); // fail-open: see above
      await client.detach().catch(() => undefined); // fail-open: see above
      const stoppedAt = Date.now() / 1000;
      await writing;
      if (failure) throw failure;
      if (files.length < 2) throw new Error(`The browser sent ${files.length} gameplay frame(s)`);
      await writeFile(path.join(dir, 'frames.ffconcat'), frameConcatList(files, frameDurations(timestamps, stoppedAt)));
      return { input: ['-f', 'concat', '-safe', '0', '-i', path.join(dir, 'frames.ffconcat')], captured: files.length };
    },
  };
}

/** Crops and pads screencast frames to the page's native size before the clip's own filter, as puppeteer did. */
export function screencastVideoFilter(viewport: { width: number; height: number; deviceScaleFactor?: number }, videoFilter: string): string {
  const scale = viewport.deviceScaleFactor ?? 1;
  const width = Math.round(viewport.width * scale);
  const height = Math.round(viewport.height * scale);
  return `crop='min(${width},iw)':'min(${height},ih)':0:0,pad=${width}:${height}:0:0,${videoFilter}`;
}

/**
 * Encodes a captured clip to its 5-second 30 fps H.264 MP4, with its captured audio when there is any; a clip whose
 * audio cannot be encoded is kept without it. Returns whether the clip has audio. Throws when encoding failed.
 */
export async function encodeTrailerClip(capture: TrailerClipCapture, ffmpeg: string, cwd: string, execute: Execute): Promise<boolean> {
  const video = ['-vf', capture.videoFilter, '-t', String(TRAILER_CLIP_SECONDS), '-c:v', 'libx264', '-pix_fmt', 'yuv420p'];
  if (capture.audio) {
    // Any failure of the audio encode, including a timeout, a spawn error or a killed process (code null), leaves the
    // clip without audio: the silent encode below runs instead.
    const withAudio = await execute(ffmpeg, ['-y', ...capture.input, '-i', capture.audio, ...video, '-c:a', 'aac', '-b:a', '128k', '-shortest', '-movflags', '+faststart', capture.target], cwd, ENCODE_TIMEOUT_MS)
      .catch((error: unknown) => ({ code: null, stderr: error instanceof Error ? error.message : String(error) }));
    if (withAudio.code === 0) return true;
  }
  const silent = await execute(ffmpeg, ['-y', ...capture.input, '-an', ...video, '-movflags', '+faststart', capture.target], cwd, ENCODE_TIMEOUT_MS);
  if (silent.code !== 0) throw new Error(`Gameplay encoding failed (${silent.code ?? 'killed'}): ${silent.stderr.slice(-800)}`);
  return false;
}
