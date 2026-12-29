import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runCommand } from '../child-processes.ts';
import { probeRemakeInput, remakeFormats, resolveMediaBinaries } from '../media/ffmpeg.ts';
import { downloadVideo, RemakeError } from './url-ingest.ts';

const lifetime = 10 * 60_000;
const clean = (dir: string) => rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
type Entry = { url: string; file: string; dir: string; timer: NodeJS.Timeout };

// An opaque, single-use receipt keeps paths out of the API. A preview never runs a model.
// Reserve space before starting a download, including requests that have not yet completed.
export class LinkPreviews {
  private entries = new Map<string, Entry>();
  private shutdown = new AbortController();
  private pending = new Set<Promise<unknown>>();

  async close() {
    this.shutdown.abort();
    await Promise.allSettled([...this.pending, ...Array.from(this.entries.keys(), id => this.release(id))]);
  }

  async prepare(url: string, signal: AbortSignal, download = downloadVideo) {
    this.shutdown.signal.throwIfAborted();
    if (this.pending.size + this.entries.size >= 4) throw new RemakeError(429, 'PREVIEW_BUSY', 'Too many previews.');
    const task = this.load(url, AbortSignal.any([this.shutdown.signal, signal]), download);
    this.pending.add(task);
    try { return await task; }
    finally { this.pending.delete(task); }
  }

  private async load(url: string, signal: AbortSignal, download: typeof downloadVideo) {
    let dir: string | undefined;
    try {
      const { ffmpeg, ffprobe } = await resolveMediaBinaries();
      if (!ffmpeg || !ffprobe) throw new RemakeError(502, 'FFMPEG_UNAVAILABLE', 'Video tools unavailable.');
      signal.throwIfAborted();
      dir = await mkdtemp(path.join(os.tmpdir(), 'opentv-link-'));
      let title = '';
      const file = await download(url, dir, { signal, onTitle: value => { title = value; } });
      signal.throwIfAborted();
      const probe = await probeRemakeInput(file, 'video').catch(() => {
        throw new RemakeError(422, 'INVALID_MEDIA', 'Invalid video.');
      });
      if (probe.durationSec > 14400) throw new RemakeError(422, 'VIDEO_TOO_LONG', 'Videos over 4 hours are not supported.');
      if (probe.durationSec < 1) throw new RemakeError(422, 'INVALID_MEDIA', 'Invalid video.');
      const source = new URL(url);
      if (!title) {
        const name = path.basename(source.pathname);
        try { title = decodeURIComponent(name); } catch { title = name; }
      }
      const thumbnail = await runCommand(ffmpeg, [
        '-v', 'error', '-nostdin', '-protocol_whitelist', 'file', '-format_whitelist', remakeFormats.video,
        '-ss', String(Math.min(1, probe.durationSec / 4)), '-i', file, '-frames:v', '1',
        '-vf', 'scale=320:320:force_original_aspect_ratio=decrease', '-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1',
      ], { encoding: 'buffer', signal, timeout: 15_000 }).catch(() => {
        // fail-open: A missing cover should not prevent analysis of an otherwise valid clip.
        return null;
      });
      signal.throwIfAborted();
      if (!thumbnail?.stdout.length && probe.videoCodec === 'av1') {
        throw new RemakeError(422, 'INVALID_MEDIA', 'No decodable video track.');
      }
      const id = randomUUID();
      const timer = setTimeout(() => void this.release(id), lifetime).unref();
      this.entries.set(id, { url, file, dir, timer });
      dir = undefined;
      return {
        id, title: title.slice(0, 240) || source.hostname, durationSec: probe.durationSec,
        cover: thumbnail?.stdout.length ? 'data:image/jpeg;base64,' + thumbnail.stdout.toString('base64') : undefined,
      };
    } finally {
      if (dir) await clean(dir);
    }
  }

  private take(id: string, url?: string) {
    const entry = this.entries.get(id);
    if (!entry || (url !== undefined && url !== entry.url)) return;
    this.entries.delete(id);
    clearTimeout(entry.timer);
    return entry;
  }

  async release(id: string) {
    const entry = this.take(id);
    if (entry) await clean(entry.dir);
  }

  async consume<T>(id: string, url: string, analyze: (file: string) => Promise<T>) {
    const entry = this.take(id, url);
    if (!entry) throw new RemakeError(422, 'PREVIEW_EXPIRED', 'Preview expired. Please reload.');
    try { return await analyze(entry.file); }
    finally { await clean(entry.dir); }
  }
}
