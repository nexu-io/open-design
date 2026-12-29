import {
  DEFAULT_TARGET_LUFS,
  absoluteLoudnessPlan,
  loudnessMeasureArgs,
  parseEbur128Summary,
} from '@hyperframes/studio-server/loudness';
import type { MediaIngestPayloadMap } from '../contracts/jobs.ts';
import { derivedAssetKey } from '../infra/storage.ts';
import { runMediaDecoder } from './media-decoder.ts';
import type { MediaIngestDeps } from './media-ingest.ts';
import { rejectInvalidMedia, TerminalMediaJobError } from './media-job-failure.ts';

export async function measureLoudnessPlan(
  payload: MediaIngestPayloadMap['loudness_normalize'],
  localFile: string,
  workDir: string,
  runCmd: NonNullable<MediaIngestDeps['runFfmpegCommand']>,
  storage: MediaIngestDeps['storage'],
) {
  const { clip } = payload;
  const args = loudnessMeasureArgs(localFile, {
    mediaStart: clip?.mediaStart ?? 0,
    duration: clip?.duration ?? null,
    playbackRate: clip?.playbackRate ?? 1,
  }, 0);
  const result = await runMediaDecoder(runCmd, 'ffmpeg', args, workDir).catch(rejectInvalidMedia);
  let measured, plan;
  try {
    measured = parseEbur128Summary(result.stderr);
    plan = absoluteLoudnessPlan(
      { id: payload.targetPath, volume: clip?.volume ?? 1, ...measured },
      payload.targetLufs ?? DEFAULT_TARGET_LUFS,
    );
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    throw new TerminalMediaJobError(error.message, error, true, 'INVALID_ARGUMENT');
  }

  const summary = {
    targetPath: payload.targetPath,
    measuredLufs: measured.integratedLufs,
    truePeakDbfs: measured.truePeakDbfs,
    targetLufs: plan.targetLufs,
    gainDb: plan.gainDb,
    changeDb: plan.changeDb,
    projectedLufs: plan.projectedLufs,
    projectedTruePeakDbfs: plan.projectedTruePeakDbfs,
    volume: plan.volume,
    limitedBy: plan.limitedBy,
  };

  // A clip plan belongs to this job only. The source-wide metadata is shared by legacy callers.
  if (clip) return { ...summary, clip };
  const derivedKey = derivedAssetKey(payload.workspaceId, payload.sha256, 'loudness.json');
  const resultPayload = { ...summary, derivedKey };
  const bytes = Buffer.from(JSON.stringify(resultPayload));
  await storage.putObject(derivedKey, bytes, 'application/json', bytes.byteLength);
  return resultPayload;
}
