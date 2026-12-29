import { lstat } from 'node:fs/promises';
import { isSafeRelativeAssetPath } from '../../../../packages/opentv-shared/asset-urls.ts';
import { runCommand } from '../child-processes.ts';
import type { ProjectStore } from '../projects/store.ts';
import { resolveMediaBinaries } from './ffmpeg.ts';
import { ThumbnailQueue } from './thumbnail-queue.ts';

const queue = new ThumbnailQueue();

export async function reviewCaptions(store: ProjectStore, id: string, request: Request) {
  const relative = new URL(request.url).searchParams.get('path') ?? '';
  if (!isSafeRelativeAssetPath(relative) || !/^assets\/.+\.mp4$/i.test(relative)) {
    return new Response(null, { status: 400 });
  }
  let source: string;
  try {
    source = await store.resolveAssetAbsolutePath(id, relative);
    if (!(await lstat(source)).isFile()) return new Response(null, { status: 404 });
  } catch {
    return new Response(null, { status: 404 });
  }
  const { ffmpeg } = await resolveMediaBinaries();
  if (!ffmpeg) return new Response(null, { status: 503 });
  const headers = { 'Content-Type': 'text/vtt; charset=utf-8', 'Cache-Control': 'private, no-store' };
  try {
    // Read the actual movie. A sibling SRT may be stale or already burned into the picture.
    const bytes = await queue.run(source, request.signal, async signal => {
      const { stdout } = await runCommand(ffmpeg, [
        '-v', 'error', '-protocol_whitelist', 'file', '-f', 'mov', '-i', source,
        '-map', '0:s:0', '-f', 'webvtt', 'pipe:1',
      ], { signal, timeout: 15_000, maxBuffer: 4 * 1024 * 1024, encoding: 'buffer' });
      return stdout;
    });
    return new Response(new Uint8Array(bytes), { headers });
  } catch {
    // No selectable stream (including burned-in subtitles) must not break playback.
    return new Response('WEBVTT\n\n', { headers });
  }
}
