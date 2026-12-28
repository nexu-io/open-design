import { randomUUID } from 'node:crypto';
import type { Job } from 'bullmq';
import { selectAssetRead, type AssetReadContent, type AssetReadResult, type AssetVersion, type LibraryAsset } from '../../shared/asset-library.ts';
import { CloudError } from '../contracts/errors.ts';
import type { ExtractAssetReadJobResult } from '../contracts/jobs.ts';
import type { StoragePort } from '../contracts/storage.ts';
import { buildAssetReadJobId, type QueueService } from '../infra/queues.ts';

/** How long an MCP read waits for worker-media to decode its previews. */
export const ASSET_READ_WAIT_MS = 60_000;
const MAX_PREVIEW_BYTES = 4 * 1024 * 1024;

export type AssetReadPreviewDeps = {
  queues: Pick<QueueService, 'enqueueMediaIngest' | 'waitForMediaIngestJob' | 'removeFinishedMediaIngestJob'>;
  storage: Pick<StoragePort, 'getObjectBuffer'>;
  waitMs?: number;
};

type ReadArgs = { timestamps?: unknown; start?: unknown; duration?: unknown };

/** Worker failures carry `CODE: message`; these codes describe the request, every other failure is temporary. */
const REQUEST_FAILURES = { INVALID_ARGUMENT: 400, ASSET_VERSION_UNAVAILABLE: 404 } as const;

function readError(message: string): CloudError {
  const [, code, detail] = /^([A-Z_]+): (.*)$/s.exec(message) ?? [];
  if (code && Object.hasOwn(REQUEST_FAILURES, code)) {
    const known = code as keyof typeof REQUEST_FAILURES;
    return new CloudError(known, detail, { status: REQUEST_FAILURES[known], applied: false });
  }
  return new CloudError('SERVICE_UNAVAILABLE', 'Asset preview is unavailable; read again later.', { status: 503, applied: false });
}

/**
 * Cloud `action=read`: worker-media decodes bounded previews of one pinned version (the api has no FFmpeg),
 * and the api returns them as image/audio content so an Agent sees the requested frames or clip. A repeated
 * read with the same arguments attaches to the job still running or reuses the previews it stored.
 */
export async function readAssetPreviews(
  deps: AssetReadPreviewDeps,
  workspaceId: string,
  asset: LibraryAsset,
  version: AssetVersion,
  args: ReadArgs,
): Promise<AssetReadResult> {
  let selection;
  try {
    selection = selectAssetRead(asset.modality, version.duration, args);
  } catch (error) {
    throw readError(error instanceof Error ? error.message : String(error));
  }
  const { warning, ...range } = selection;
  const jobId = buildAssetReadJobId(workspaceId, version.id, range);
  const audio = asset.modality === 'audio';

  for (let attempt = 0; ; attempt += 1) {
    const result = await waitForPreviews(deps, jobId, { jobId: randomUUID(), workspaceId, assetId: asset.id, versionId: version.id, ...range });
    const content: AssetReadContent[] = [];
    const previews: AssetReadResult['previews'] = [];
    try {
      for (const { key, ...preview } of result.previews) {
        if (!key) throw new Error('Preview has no storage key');
        const data = await deps.storage.getObjectBuffer(key, MAX_PREVIEW_BYTES);
        previews.push(preview);
        content.push({
          type: 'text',
          text: `${asset.id}/${version.id}: ${audio
            ? `audio from ${preview.start ?? 0}s (${preview.duration ?? 0}s); playback/listening depends on host support`
            : asset.modality === 'video'
              ? `video frame requested at ${preview.timestamp ?? 0}s (codec seeking may quantize the frame)`
              : 'image preview'}${warning ? `\n${warning}` : ''}`,
        }, { type: audio ? 'audio' : 'image', mimeType: preview.mimeType, data: data.toString('base64') });
      }
    } catch (error) {
      // A reused result can outlive its stored previews (or come from an older worker): decode once more.
      if (attempt === 0) {
        await deps.queues.removeFinishedMediaIngestJob(jobId).catch(() => {});
        continue;
      }
      throw new CloudError('SERVICE_UNAVAILABLE', 'Asset preview is unavailable; read again later.', { status: 503, applied: false, cause: error });
    }
    return {
      assetId: asset.id, versionId: version.id, modality: asset.modality, version, previews, content,
      ...(warning ? { warnings: [warning] } : {}),
    };
  }
}

async function waitForPreviews(
  deps: AssetReadPreviewDeps,
  jobId: string,
  payload: Record<string, unknown>,
): Promise<ExtractAssetReadJobResult> {
  const job = await deps.queues.enqueueMediaIngest('extract_asset_read', payload as never, { jobId, attempts: 1 });
  const waitMs = deps.waitMs ?? ASSET_READ_WAIT_MS;
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      deps.queues.waitForMediaIngestJob<ExtractAssetReadJobResult>(job as Job, waitMs + 1_000),
      new Promise<never>((_, reject) => {
        // The job keeps running: reading again with the same arguments picks up its result.
        timer = setTimeout(() => reject(new CloudError('SERVICE_UNAVAILABLE',
          `Asset preview did not finish within ${waitMs / 1000} s; read again with the same arguments later.`, { status: 503, applied: false })), waitMs);
      }),
    ]);
  } catch (error) {
    if (error instanceof CloudError) throw error;
    throw readError(error instanceof Error ? error.message : String(error));
  } finally {
    clearTimeout(timer);
  }
}
