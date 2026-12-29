import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { link, mkdir, realpath, rm } from 'node:fs/promises';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { templateMediaErrors } from '../../../../packages/opentv-shared/template-media-errors.ts';
import { NodeValidationError } from '../../../../packages/opentv-shared/node-validation.ts';
import type { ProjectMetadata } from '../../../../packages/opentv-shared/types.ts';
import type { TemplateMediaSource } from '../projects/asset-paths.ts';
import { resolveInputAsset, type ProjectAccess } from '../projects/source-access.ts';
import type { ProjectStore } from '../projects/store.ts';
import { MAX_TEMPLATE_MEDIA_BYTES as MAX_BYTES, validateMediaFile } from './validate-media.ts';

export async function cacheTemplateMedia(
  store: ProjectStore, project: ProjectMetadata, source: TemplateMediaSource,
  signal?: AbortSignal, canAccessProject?: ProjectAccess, fetcher: typeof fetch = globalThis.fetch,
) {
  const resolve = () => resolveInputAsset(store, project.id, source.cachePath, canAccessProject);
  const validate = async (file: string, allowMissing = false) => {
    const check = await validateMediaFile(file, source.kind, { signal, templateMedia: true, cacheHealth: true });
    if (allowMissing && check.reason === 'missing') return false;
    if (!check.ok) {
      throw new NodeValidationError(templateMediaErrors.corrupt, 'media_input_corrupt');
    }
    return true;
  };
  const target = await resolve();
  if (await validate(target, true)) return target;

  const dir = path.dirname(target);
  const temp = path.join(dir, randomUUID() + '.part');
  const unavailable = () => new NodeValidationError(templateMediaErrors.download, 'editor_missing_media');
  const checkDirectory = async () => {
    if (path.relative(await realpath(project.rootDir), await realpath(dir)) !== path.join('assets', '.template-media')) {
      throw unavailable();
    }
  };
  const tooLarge = () => new NodeValidationError(templateMediaErrors.large, 'editor_missing_media');
  try {
    await mkdir(dir).catch(error => {
      if (error.code !== 'EEXIST') throw error;
    });
    await checkDirectory();
    const timeout = AbortSignal.timeout(90_000);
    const download = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const response = await fetcher(source.url, { redirect: 'error', credentials: 'omit', signal: download });
    const oversized = Number(response.headers.get('content-length')) > MAX_BYTES;
    if (response.status !== 200 || !response.body || oversized) {
      await response.body?.cancel();
      if (oversized) throw tooLarge();
      throw unavailable();
    }
    await checkDirectory();
    let size = 0;
    await pipeline(
      response.body as import('node:stream/web').ReadableStream<Uint8Array>,
      new Transform({
        transform(chunk, _, done) {
          size += chunk.length;
          done(size > MAX_BYTES ? tooLarge() : null, chunk);
        },
      }),
      createWriteStream(temp, { flags: 'wx', mode: 0o600 }),
      { signal: download },
    );
    await checkDirectory();
    await validate(temp);
    signal?.throwIfAborted();
    await checkDirectory();
    // A concurrent stitch may already have published a complete copy. Never replace it.
    try {
      await link(temp, target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      await validate(await resolve());
    }
    return target;
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof NodeValidationError) throw error;
    throw unavailable();
  } finally {
    await rm(temp, { force: true });
  }
}
