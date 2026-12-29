import { randomUUID } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { gameTrailerRecordJobId } from '../infra/queues.ts';
import { MAX_TRAILER_FILE, TRAILER_ENDPOINT, TRAILER_REQUEST_TIMEOUT_MS, type TrailerDelivery, type TrailerRecorder } from '../contracts/trailer-recording.ts';
import { recordGameTrailerWithGameProjects, type RecordGameTrailerFn, type RecordedGameTrailer } from './game-trailer-record.ts';

async function localOutput(root: string, file: string) {
  const actual = await realpath(file);
  const relative = path.relative(await realpath(root), actual);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('Invalid trailer output');
  const info = await stat(actual);
  if (!info.isFile() || !info.size || info.size > MAX_TRAILER_FILE) throw new Error('Invalid trailer output size');
  return readFile(actual);
}

// Only a bound API channel crosses this boundary. No StoragePort, job mutation, credentials or cleanup here.
export async function recordScopedTrailer(
  task: TrailerRecorder,
  options: { record?: RecordGameTrailerFn; runtimeRoot?: string; tmpDir?: string } = {},
) {
  let recorded: RecordedGameTrailer | undefined;
  let submitted = false;
  try {
    const metadata = JSON.parse((await task.read('game.json')).toString('utf8'));
    // Keep the poster as a fallback. Only consider bytes already read for this revision.
    const svgName: string | undefined = typeof metadata.cover === 'string' && /\.svg$/i.test(metadata.cover) ? metadata.cover : undefined;
    let svg: Buffer | undefined;
    if (typeof metadata.cover === 'string' && /\.(svg|ico)$/i.test(metadata.cover)) metadata.cover = null;
    recorded = await (options.record ?? recordGameTrailerWithGameProjects)({
      gameId: task.gameId, runId: task.runId, mode: task.mode, metadata,
      files: task.files.filter(name => name !== 'game.json').map(path => ({ path })),
      async read(name) {
        const bytes = await task.read(name);
        if (name === svgName) svg = bytes;
        return bytes;
      },
      tmpDir: options.tmpDir ?? tmpdir(), runtimeRoot: options.runtimeRoot,
    });
    const clips: { index: number; bytes: Buffer }[] = [];
    for (const file of recorded.clips) {
      const index = [1, 2, 3].find(i => file === `trailer/clips/${task.runId}-${i}.mp4`);
      if (!index || clips.some(clip => clip.index === index)) throw new Error('Invalid trailer clip');
      clips.push({ index, bytes: await localOutput(recorded.root, path.join(recorded.root, file)) });
    }
    const cover: { extension: string; bytes: Buffer } = {
      extension: path.extname(recorded.cover.file).toLowerCase(),
      bytes: await localOutput(recorded.root, recorded.cover.file),
    };
    if (svg) {
      try {
        const games = await import(new URL('../../game-projects.ts', import.meta.url).href);
        const png = await games.rasterizeTrailerSvg(svg, metadata.orientation === 'portrait' ? 'portrait' : 'landscape', options.runtimeRoot, options.tmpDir);
        if (Buffer.isBuffer(png) && png.length && png.length <= MAX_TRAILER_FILE) {
          cover.bytes = png;
          cover.extension = '.png';
        }
      } catch { /* Keep the clip poster if this SVG cannot be safely rasterized. */ }
    }
    // Keep the private upload format raster-only and compatible with older APIs.
    if (cover.extension === '.gif' || cover.extension === '.avif') {
      const signature = cover.bytes.toString('latin1', 0, 12);
      if (cover.extension === '.gif' ? !/^GIF8[79]a/.test(signature) : !/^ftypavi[fs]$/.test(signature.slice(4))) {
        throw new Error('Invalid trailer cover');
      }
      const { default: sharp } = await import('sharp');
      cover.bytes = await sharp(cover.bytes, { limitInputPixels: 4096 * 4096, pages: 1 })
        .timeout({ seconds: 5 }).png().toBuffer();
      if (cover.bytes.length > MAX_TRAILER_FILE) throw new Error('Invalid trailer cover size');
      cover.extension = '.png';
    }
    submitted = true;
    await task.submit({ clips, cover, hasAudio: recorded.hasAudio });
    return { clips: clips.length };
  } catch (error) {
    // Never turn a lost submit acknowledgement into a destructive failure.
    if (!submitted) await task.fail().catch(() => {});
    throw error;
  } finally {
    await recorded?.dispose().catch(() => {});
  }
}

export async function consumeScopedTrailer(delivery: TrailerDelivery, id: string | undefined,
  lease: string | undefined, origin: string | undefined,
  options: NonNullable<Parameters<typeof recordScopedTrailer>[1]> & { fetchImpl?: typeof fetch } = {}) {
  if (!origin || !origin.startsWith('https://') || new URL(origin).origin !== origin ||
      !lease || id !== gameTrailerRecordJobId(delivery.runId)) throw new Error('Invalid recording delivery');
  const attempt = randomUUID();
  const post = async (action: string, extra: Record<string, string> = {}, body?: Uint8Array<ArrayBuffer>) => {
    const response = await (options.fetchImpl ?? fetch)(origin + TRAILER_ENDPOINT + '/' + action, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(TRAILER_REQUEST_TIMEOUT_MS), body,
      headers: {
        authorization: 'Bearer ' + lease, 'x-attempt': attempt, 'x-run': delivery.runId,
        'x-workspace': delivery.workspaceId, 'x-dispatch': delivery.dispatchId, ...extra,
      },
    });
    if (!response.ok) throw new Error('Recording operation rejected');
    return response;
  };
  const metadata = await (await post('claim')).json() as Pick<TrailerRecorder, 'gameId' | 'mode' | 'files'>;
  return recordScopedTrailer({
    ...metadata, runId: delivery.runId,
    async read(name) {
      return Buffer.from(await (await post('read', { 'x-file': encodeURIComponent(name) })).arrayBuffer());
    },
    async submit({ clips, cover, hasAudio }) {
      const meta = { clips: clips.map(({ index, bytes }) => ({ index, size: bytes.length })),
        cover: { extension: cover.extension, size: cover.bytes.length }, hasAudio };
      const body = Buffer.concat([...clips.map(clip => clip.bytes), cover.bytes]);
      await post('submit', { 'x-recording': JSON.stringify(meta), 'content-length': String(body.length) }, body);
    },
    async fail() { await post('fail'); },
  }, options);
}
