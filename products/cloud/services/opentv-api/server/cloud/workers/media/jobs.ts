import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Pool } from 'pg';
import { z } from 'zod';
import { downloadCode, downloadDiagnostic } from '../../adapt-errors.ts';
import { downloadAdaptSource } from './adapt-source.ts';
import { projectAssets } from './assets.ts';
import { claim, finish, publish, type Output } from './db.ts';
import { download } from './fetch.ts';
import {
  encodeWindow,
  extractFrames,
  probe,
  readerWindows,
  stitch,
  type StitchAudioTrackInput,
  type StitchClipInput,
} from './ffmpeg.ts';
import type { MediaObjects } from './objects.ts';
import { withSandbox, type MediaConfig } from './runtime.ts';
import { build, render, sculta } from './sculta.ts';
import { trackOpenTvExportFinished, trackOpenTvWorkUsableReached } from '../../tracking-v2.ts';

type AdaptStage = 'download' | 'probe' | 'frames' | 'encode' | 'read' | 'write' | 'publish';

export async function mapWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  signal: AbortSignal,
  worker: (item: T, index: number, workerSignal: AbortSignal) => Promise<void>,
  onFail?: (error: unknown) => void,
): Promise<void> {
  if (!items.length) return;
  const width = Math.max(1, Math.min(limit, items.length));
  const localAbort = new AbortController();
  const workerSignal = AbortSignal.any([signal, localAbort.signal]);
  let cursor = 0;
  let hasError = false;
  let firstError: unknown;
  const runWorker = async () => {
    while (!hasError && cursor < items.length) {
      workerSignal.throwIfAborted();
      const index = cursor++;
      try {
        await worker(items[index], index, workerSignal);
      } catch (error) {
        if (!hasError) {
          hasError = true;
          firstError = error;
          localAbort.abort(error);
          onFail?.(error);
        }
        return;
      }
    }
  };
  const settled = await Promise.allSettled(Array.from({ length: width }, () => runWorker()));
  if (hasError) throw firstError;
  for (const outcome of settled) {
    if (outcome.status === 'rejected') throw outcome.reason;
  }
}

async function prepare<T>(sourceId: string, stage: AdaptStage, signal: AbortSignal, work: () => Promise<T>) {
  try {
    return await work();
  } catch (error) {
    const code = stage === 'download' ? downloadCode(error, signal)
      : stage === 'read' || stage === 'write' || stage === 'publish' ? 'MEDIA_STORAGE_FAILED'
      : stage === 'frames' && error instanceof Error && error.message === 'VIDEO_RANGE_TOO_LONG' ? 'VIDEO_RANGE_TOO_LONG'
      : error instanceof Error && ['Invalid media', 'Unsupported source video', 'Invalid source range'].includes(error.message)
        ? 'INVALID_MEDIA' : 'MEDIA_PROCESSING_FAILED';
    // The queue source key is generated from the job UUID. Never log arbitrary IDs, URLs or tool output.
    const jobId = /^media-([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.exec(sourceId)?.[1];
    const diagnostic = stage === 'download' ? downloadDiagnostic(error) : undefined;
    console.error('[opentv-adapt-media-failed]', { jobId, stage, code, ...diagnostic });
    throw new Error(diagnostic?.detail ? code + '|' + diagnostic.detail : code);
  }
}

const id = z.string().min(1).max(256);
const workspaceId = id.regex(/^[\w-]+$/);
const scope = { workspaceId, projectId: id, jobId: id };
const envelope = z.object({ workspaceId, projectId: id.optional(), jobId: id.optional() });
const subtitleStyleSchema = z.enum(['default', 'guofeng', 'cinematic', 'bold']);
const cue = z.object({
  start: z.int().nonnegative(),
  end: z.int().positive(),
  text: z.string().max(4096),
  speaker: z.string().max(64).optional(),
  color: z.string().max(16).optional(),
  tag: z.string().max(64).optional(),
  style: subtitleStyleSchema.optional(),
}).refine(c => c.end > c.start);

const clipConfigSchema = z.object({
  assetId: id,
  trimStartSec: z.number().finite().nonnegative().optional(),
  trimEndSec: z.number().finite().positive().optional(),
  durationSec: z.number().finite().positive().optional(),
  speed: z.number().finite().min(0.25).max(4).optional(),
  transitionIn: z.enum(['none', 'cut', 'fade', 'dissolve', 'fadeblack', 'fadewhite', 'wipeleft', 'wiperight', 'slideleft']).optional(),
  transitionDurationSec: z.number().finite().nonnegative().max(4).optional(),
  keepAudio: z.boolean().optional(),
  speechAudio: z.boolean().optional(),
  filterPreset: z.enum(['none', 'cinema', 'noir', 'warm', 'cool', 'vivid']).optional(),
});

const audioTrackSchema = z.object({
  assetId: id,
  startSec: z.number().finite().nonnegative().optional(),
  trimStartSec: z.number().finite().nonnegative().optional(),
  trimEndSec: z.number().finite().positive().optional(),
  durationSec: z.number().finite().positive().optional(),
  volume: z.number().finite().min(0).max(3).optional(),
  role: z.enum(['vo', 'bgm', 'sfx', 'audio']).optional(),
  fadeInSec: z.number().finite().nonnegative().max(8).optional(),
  fadeOutSec: z.number().finite().nonnegative().max(8).optional(),
  reverb: z.enum(['none', 'underwater', 'cave']).optional(),
});

const packagingSchema = z.object({
  fps: z.number().finite().min(1).max(120).optional(),
  keepClipAudio: z.boolean().optional(),
  duckBgm: z.boolean().optional(),
  targetLufs: z.number().finite().min(-24).max(-8).optional(),
  vignette: z.boolean().optional(),
  subtitlePreset: subtitleStyleSchema.optional(),
  speakerStyles: z.record(z.string(), z.object({
    color: z.string().max(16).optional(),
    tag: z.string().max(64).optional(),
  })).optional(),
  titleCard: z.object({
    title: z.string().max(240),
    subtitle: z.string().max(240).optional(),
    episode: z.string().max(80).optional(),
    startSec: z.number().finite().nonnegative().optional(),
    durationSec: z.number().finite().positive().optional(),
    style: z.enum(['guofeng', 'modern']).optional(),
  }).optional(),
  endingCard: z.object({
    text: z.string().max(240),
    subtitle: z.string().max(240).optional(),
    durationSec: z.number().finite().positive().optional(),
    style: z.enum(['guofeng', 'modern']).optional(),
  }).optional(),
});

// Queue inputs refer only to workspace assets. Cue times are in milliseconds.
const schema = z.discriminatedUnion('kind', [
  z.object({ ...scope, kind: z.literal('probe'), assetId: id }),
  z.object({
    ...scope,
    kind: z.enum(['stitch', 'export']),
    adaptFilm: z.boolean().optional(),
    writeToCanvas: z.boolean().optional(),
    standaloneExport: z.boolean().optional(),
    actorAppUserId: id.optional(),
    actorWorkspaceType: z.enum(['personal', 'team']).optional(),
    canvasId: id.optional(),
    nodeId: id.optional(),
    runId: id.optional(),
    orderSeq: id.optional(),
    clips: z.array(id).min(1),
    clipConfigs: z.array(clipConfigSchema).max(64).optional(),
    audio: z.array(id).max(32).default([]),
    audioTracks: z.array(audioTrackSchema).max(32).optional(),
    subtitles: z.array(cue).max(5000).default([]),
    packaging: packagingSchema.optional(),
  }),
  build.extend(scope),
  render.extend(scope),
  z.object({ kind: z.literal('adapt_analyze'), readVideo: z.boolean().optional(), workspaceId,
    startSec: z.number().nonnegative().optional(), endSec: z.number().positive().optional(), sourceId: id,
    jobId: id.optional(), projectId: id.optional(),
    videoUrl: z.string().min(1).max(8192).optional(), blobSha256: z.string().regex(/^[a-f0-9]{64}$/).optional() }),
]);
export type MediaJob = z.input<typeof schema>;

export type StitchStage = 'downloading' | 'probing' | 'encoding' | 'uploading' | 'finalizing';

export interface StitchProgressUpdate {
  progress: number;
  stage: StitchStage;
}

export function stitchProgressKey(workspaceId: string, jobId: string): string {
  return `tv:stitch:progress:${workspaceId}:${jobId}`;
}

export async function processMedia(db: Pool, store: MediaObjects, config: MediaConfig, input: MediaJob,
  retry = false, fetchFile = download, onProgress?: (update: StitchProgressUpdate) => void | Promise<void>) {
  const startedAt = Date.now();
  const { workspaceId: ws, projectId, jobId } = envelope.parse(input);
  if (!!projectId !== !!jobId) throw new Error('Incomplete project job');
  const stitchMeta = input.kind === 'stitch' || input.kind === 'export'
    ? { orderSeq: input.orderSeq, runId: input.runId, writeToCanvas: input.writeToCanvas }
    : {};
  const binding = projectId && jobId ? { workspaceId: ws, projectId, jobId, ...stitchMeta } : undefined;
  if (binding) await claim(db, binding);
  try {
    const job = schema.parse(input);
    return await withSandbox(config, async s => {
      const outputs: Record<string, Output> = {};
      async function output(name: string, file: string, contentType: string) {
        const put = () => store.put(s, ws, file, contentType);
        const ref = job.kind === 'adapt_analyze' ? await prepare(job.sourceId, 'write', s.signal, put) : await put();
        outputs[name] = binding ? { ...ref, assetId: randomUUID() } : ref;
      }
      let metadata;
      if (job.kind === 'adapt_analyze') {
        if (!!job.videoUrl === !!job.blobSha256) throw new Error('Expected one Adapt source');
        const stage = <T>(name: AdaptStage, work: () => Promise<T>) => prepare(job.sourceId, name, s.signal, work);
        const { blobSha256, videoUrl } = job;
        const file = blobSha256 ? await stage('read', async () => {
          const source = await db.query('SELECT size_bytes FROM tv_workspace_blobs WHERE workspace_id = $1 AND sha256 = $2',
            [ws, blobSha256]);
          if (!source.rowCount) throw new Error('Unknown Adapt source');
          return store.get(s, ws, blobSha256, 'source');
        }) : await stage('download', () => downloadAdaptSource(s, videoUrl!, fetchFile));
        const info = await stage('probe', () => probe(s, file));
        metadata = info;
        const offset = job.startSec ?? 0;
        const until = Math.min(job.endSec ?? info.duration, info.duration);
        const { sheet, frames } = await stage('frames', async () => {
          if (offset >= until) throw new Error('Invalid source range');
          return extractFrames(s, file, info, offset, until, job.readVideo);
        });
        if (job.readVideo) {
          for (const [i, { start, end }] of readerWindows(until - offset).entries()) {
            const clip = await stage('encode', async () => {
              const fileName = await encodeWindow(s, file, offset + start, offset + end);
              if ((await stat(fileName)).size > 6 * 1024 ** 2) throw new Error('Reader clip too large');
              return fileName;
            });
            await output('reader-' + i + '.mp4', clip, 'video/mp4');
          }
        }
        const type = metadata.format.startsWith('matroska') ? 'video/webm' : 'video/mp4';
        if (!job.blobSha256) await output('source', file, type);
        else outputs.source = { blobSha256: job.blobSha256, contentType: type, sizeBytes: (await stat(file)).size };
        await output('contact.jpg', sheet, 'image/jpeg');
        for (const frame of frames) await output(frame, join(s.dir, frame), 'image/jpeg');
      } else {
        if (!binding) throw new Error('Missing project job');
        const asset = projectAssets(s, db, store, binding, fetchFile);
        if (job.kind === 'probe') {
          metadata = await probe(s, await asset(job.assetId));
        } else if (job.kind === 'sculta-build' || job.kind === 'sculta-render') {
          const paired = job.kind === 'sculta-render' ? await asset(job.scriptAssetId, true) : undefined;
          const model = await sculta(s, job, paired);
          if (job.kind === 'sculta-build') {
            await output('glb', model.glb, 'model/gltf-binary');
            await output('script', model.script, 'text/plain');
          }
          for (const { angle, file } of model.previews) await output(angle, file, 'image/png');
        } else {
          const rawClipConfigs: Array<z.infer<typeof clipConfigSchema>> = job.clipConfigs?.length
            ? job.clipConfigs
            : job.clips.map(assetId => ({ assetId }));
          if (rawClipConfigs.length > config.maxClips) throw new Error('Too many clips');
          const rawAudioTracks: Array<z.infer<typeof audioTrackSchema>> = job.audioTracks?.length
            ? job.audioTracks
            : job.audio.map(assetId => ({ assetId, startSec: 0, role: 'audio' as const }));

          const reportProgress = async (stage: StitchStage, progress: number) => {
            if (!onProgress) return;
            const clamped = Math.max(1, Math.min(99, Math.round(progress)));
            try {
              await onProgress({ stage, progress: clamped });
            } catch {
              // Progress reporting is best-effort and must never fail media stitching.
            }
          };

          const prepConcurrency = config.stitchPrepConcurrency;
          const uniqueAssetIds = [
            ...new Set([
              ...rawClipConfigs.map(cfg => cfg.assetId),
              ...rawAudioTracks.map(track => track.assetId),
            ]),
          ];
          const resolvedFiles = new Map<string, string>();
          await reportProgress('downloading', 12);
          let downloadedCount = 0;
          // Download inputs in a bounded concurrent pass before probing so scratch accounting stays consistent.
          await mapWithConcurrency(
            uniqueAssetIds,
            prepConcurrency,
            s.signal,
            async assetId => {
              resolvedFiles.set(assetId, await asset(assetId));
              downloadedCount += 1;
              const pct = 12 + Math.round((downloadedCount / Math.max(1, uniqueAssetIds.length)) * 16);
              await reportProgress('downloading', pct);
            },
            err => s.cancel?.(err),
          );
          const uniqueClipFiles = [...new Set(rawClipConfigs.map(cfg => resolvedFiles.get(cfg.assetId)!))];
          const probedFiles = new Map<string, Awaited<ReturnType<typeof probe>>>();
          await reportProgress('probing', 28);
          let probedCount = 0;
          await mapWithConcurrency(
            uniqueClipFiles,
            prepConcurrency,
            s.signal,
            async file => {
              probedFiles.set(file, await probe(s, file));
              probedCount += 1;
              const pct = 28 + Math.round((probedCount / Math.max(1, uniqueClipFiles.length)) * 6);
              await reportProgress('probing', pct);
            },
            err => s.cancel?.(err),
          );
          const clips: StitchClipInput[] = rawClipConfigs.map(cfg => {
            const file = resolvedFiles.get(cfg.assetId)!;
            return {
              file,
              info: probedFiles.get(file)!,
              trimStartSec: cfg.trimStartSec,
              trimEndSec: cfg.trimEndSec,
              durationSec: cfg.durationSec,
              speed: cfg.speed,
              transitionIn: cfg.transitionIn,
              transitionDurationSec: cfg.transitionDurationSec,
              keepAudio: cfg.keepAudio,
              speechAudio: cfg.speechAudio,
              filterPreset: cfg.filterPreset,
            };
          });
          const audioTracks: StitchAudioTrackInput[] = rawAudioTracks.map(track => ({
            file: resolvedFiles.get(track.assetId)!,
            startSec: track.startSec,
            trimStartSec: track.trimStartSec,
            trimEndSec: track.trimEndSec,
            durationSec: track.durationSec,
            volume: track.volume,
            role: track.role,
            fadeInSec: track.fadeInSec,
            fadeOutSec: track.fadeOutSec,
            reverb: track.reverb,
          }));
          await reportProgress('encoding', 40);
          const result = await stitch(s, clips, audioTracks, job.subtitles, job.packaging ?? {});
          metadata = result.info;
          await reportProgress('uploading', 85);
          await output('video', result.file, 'video/mp4');
          // Make the film addressable after BullMQ expires its result.
          if (job.kind === 'stitch') {
            if (job.writeToCanvas || job.adaptFilm) {
              outputs.video.assetId = job.jobId;
            } else if (job.standaloneExport) {
              outputs.video.assetId = `${job.jobId}.mp4`;
            }
          }
          await output('cover', result.cover, 'image/jpeg');
          await reportProgress('finalizing', 95);
        }
      }
      s.signal.throwIfAborted();
      const sourceId = job.kind === 'adapt_analyze' ? job.sourceId : undefined;
      const save = () => publish(db, ws, outputs, binding, sourceId);
      const updatedCanvas = sourceId ? await prepare(sourceId, 'publish', s.signal, save) : await save();
      if ((job.kind === 'stitch' || job.kind === 'export') && outputs.video?.blobSha256) {
        const videoSha = outputs.video.blobSha256;
        const videoAssetId = outputs.video.assetId ?? job.jobId;
        const trackingActor = {
          accountId: job.actorAppUserId ?? null,
          workspaceId: ws,
          workspaceType: job.actorWorkspaceType ?? 'none',
          traceId: job.jobId,
        };
        const projectRow = await db
          .query<{ created_at?: Date | string }>(
            'SELECT created_at FROM tv_projects WHERE workspace_id = $1 AND project_id = $2',
            [ws, job.projectId],
          )
          .catch(() => ({ rows: [] as Array<{ created_at?: Date | string }> }));
        const rawCreatedAt = projectRow.rows[0]?.created_at;
        const createdAtMs =
          rawCreatedAt instanceof Date
            ? rawCreatedAt.getTime()
            : typeof rawCreatedAt === 'string'
              ? Date.parse(rawCreatedAt)
              : Number.NaN;
        const sinceCreatedMs = Number.isFinite(createdAtMs) ? Math.max(0, Date.now() - createdAtMs) : 0;

        const dupRow = await db
          .query<{ dup?: boolean }>(
            `SELECT EXISTS (
               SELECT 1 FROM tv_project_assets
               WHERE workspace_id = $1 AND project_id = $2 AND blob_sha256 = $3 AND asset_id <> $4
             ) AS dup`,
            [ws, job.projectId, videoSha, videoAssetId],
          )
          .catch(() => ({ rows: [] as Array<{ dup?: boolean }> }));
        const isDuplicateVideoBlob = dupRow.rows[0]?.dup === true;

        if (!isDuplicateVideoBlob) {
          const seqRow = await db
            .query<{ usable_seq?: number | string }>(
              `SELECT COUNT(DISTINCT COALESCE(a.blob_sha256, j.job_id))::int AS usable_seq
               FROM tv_jobs j
               JOIN tv_dag_runs r ON r.workspace_id = j.workspace_id AND r.run_id = j.run_id
               LEFT JOIN tv_project_assets a
                 ON a.workspace_id = j.workspace_id
                AND a.project_id = $2
                AND (a.asset_id = j.job_id OR a.asset_id = j.job_id || '.mp4')
               WHERE j.workspace_id = $1 AND r.project_id = $2 AND j.status = 'succeeded'
                 AND (
                   j.node_id = '__stitch__'
                   OR j.node_id LIKE 'adapt-film/%'
                   OR j.node_id LIKE 'interactive/%'
                   OR j.job_id = $3
                   OR a.asset_id IS NOT NULL
                 )`,
              [ws, job.projectId, job.jobId],
            )
            .catch(() => ({ rows: [] as Array<{ usable_seq?: number | string }> }));
          const parsedSeq = Number(seqRow.rows[0]?.usable_seq ?? 1);
          const usableSeq = Number.isSafeInteger(parsedSeq) && parsedSeq >= 1 ? parsedSeq : 1;
          trackOpenTvWorkUsableReached(trackingActor, {
            workId: job.projectId,
            usableSeq,
            verification: 'export_completed',
            sinceCreatedMs,
          });
        }
        if (job.kind === 'export' || job.standaloneExport) {
          trackOpenTvExportFinished(trackingActor, {
            exportId: job.jobId,
            workId: job.projectId,
            format: 'mp4',
            caller: 'user',
            outcome: 'success',
            durationMs: Date.now() - startedAt,
          });
        }
      }
      // Migration 0003 stores status only. BullMQ carries the result manifest to consumers.
      return { workspaceId: ws, jobId, sourceId, outputs, metadata, ...(updatedCanvas ? { updatedCanvas } : {}) };
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Media processing failed';
    const finalStatus = binding
      ? await finish(db, binding, retry ? 'queued' : 'failed', { code: 'MEDIA_STITCH_FAILED', message })
      : undefined;
    if (
      binding &&
      (input.kind === 'export' || (input.kind === 'stitch' && input.standaloneExport === true)) &&
      (finalStatus === 'cancelled' || !retry)
    ) {
      const outcome = finalStatus === 'cancelled' ? 'cancelled' : 'failure';
      trackOpenTvExportFinished(
        {
          accountId: input.actorAppUserId ?? null,
          workspaceId: ws,
          workspaceType: input.actorWorkspaceType ?? 'none',
          traceId: binding.jobId,
        },
        {
          exportId: binding.jobId,
          workId: binding.projectId,
          format: 'mp4',
          caller: 'user',
          outcome,
          ...(outcome === 'failure'
            ? {
                failureStage: 'render' as const,
                failureCode: 'ffmpeg_failed' as const,
                failureCategory: 'infra' as const,
              }
            : {}),
          durationMs: Date.now() - startedAt,
        },
      );
    }
    throw error;
  }
}
