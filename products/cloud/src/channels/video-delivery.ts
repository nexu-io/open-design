import { assetMediaUrl } from '../../shared/asset-library.ts';
import { deduplicateMotionExportArtifacts, isInternalWorkspaceFileContentUrl } from './motion-export-dedup.ts';
import { channelMessages, formatChannelTemplate } from './i18n.ts';
import type {
  ChannelArtifactSummary,
  ChannelSuperAgentTurnResult,
  ChannelTurnExportStatus,
  OutboundMediaItem,
} from './types.ts';

export const MAX_CHANNEL_MEDIA_BYTES = 15 * 1024 * 1024;
export const MAX_CHANNEL_MEDIA_COUNT = 3;

const AUDIO_EXTENSION_RE = /\.(?:mp3|wav|m4a|ogg|aac|flac|opus)(?:[?#]|$)/i;
const VIDEO_EXTENSION_RE = /\.(?:mp4|webm|mov|m4v)(?:[?#]|$)/i;
const IMAGE_EXTENSION_RE = /\.(?:png|jpe?g|webp|gif|bmp|tiff?|heic)(?:[?#]|$)/i;

const RELATIVE_URL_PATH_RE = /^\/(?![/\\])/;

const VIDEO_INTENT_RE =
  /(?:视频|短视频|宣传片|宣传视频|动画视频|成片|剪辑|渲染视频|导出视频|(?:抖音|快手|小红书|tiktok).{0,8}(?:视频|短片|宣传|成片|剪辑|video|clip|reel)|reels?|shorts?\s+video|\bvideos?\b|promo\s+(?:video|clip|reel)|trailer|commercial\s+video|motion\s+video|\bmp4\b|\bwebm\b)/i;

const NON_VIDEO_ONLY_RE =
  /(?:^|[\s，,。；;])(?:只|仅|只需要|只需|只要)(?:生成|做|写|出|给|要)?(?:音频|配乐|配音|旁白|背景音乐|分轨|音效|脚本|文案|分镜|海报|图片|封面|图标|logo)|\b(?:audio|bgm|voiceover|sound|music|script|storyboard|poster|image)\s+only\b|(?:视频|短片|宣传片|video|promo|trailer)[\s的]*(?:配乐|背景音乐|音乐|配音|旁白|音效|bgm|soundtrack|music|voiceover|audio|封面|海报|缩略图|脚本|文案|分镜|cover|poster|thumbnail|script|storyboard)|\b(?:music|bgm|soundtrack|audio|voiceover|poster|cover|thumbnail|banner|website|webpage|landing\s+page|script|storyboard)\s+for\s+(?:a|an|the|our|my|this)?\s*(?:[\w-]+\s+){0,2}(?:video|clip|reel|trailer)\b/i;

const NON_VIDEO_FINAL_ARTIFACT_KINDS = new Set([
  'asset-image',
  'design-project',
  'game-project',
  'presentation-deck',
]);

const AUDIO_KEYWORD_RE =
  /(?:音频|配乐|配音|旁白|背景音乐|音效|分轨|干声|人声|歌曲|音乐|声轨|\baudio\b|\bbgm\b|\bvoiceover\b|\bnarration\b|\bsoundtrack\b|\bsfx\b|\bstems?\b|\bmp3\b|\bwav\b|\bm4a\b|\bogg\b)/i;

const EXPLICIT_STANDALONE_AUDIO_RE =
  /(?:分轨|干声|纯音频|音频文件|配乐文件|配音文件|原声带|\bstems?\b|\baudio\s+(?:file|track|clip|only)\b|\bbgm\s+file\b|\bvoiceover\s+file\b|\bseparate\s+(?:audio|bgm|music|voiceover|track)\b|\b(?:mp3|wav|m4a|flac)\b|(?:单独|同时|顺便|一起|一并|也|额外|附带|导出|发我|给我|提供|交付|保留).{0,10}(?:音频|配乐|配音|旁白|背景音乐|bgm|分轨|mp3|wav)|(?:also|separately|include|attach|send|deliver|export)\s+(?:the\s+)?(?:audio|bgm|music|voiceover|narration|soundtrack|mp3|wav|stems?))/i;

const EXPORT_PATH_RE = /^\/(?:motion-api|cloud-api|api)\/exports\/([0-9a-f-]{36})\/(?:download|view|file)$/i;

export type ChannelMediaSkipReason = 'oversize' | 'upload_failed' | 'unavailable';

export type ChannelMediaDeliveryNotice = {
  reason: ChannelMediaSkipReason;
  kind: OutboundMediaItem['kind'];
  filename: string;
  sizeBytes?: number;
  maxBytes?: number;
};

export type VideoDeliverableGateResult =
  | { status: 'not_video' }
  | { status: 'ready'; videoArtifacts: ChannelArtifactSummary[] }
  | { status: 'export_running'; jobIds: string[] }
  | { status: 'export_failed'; jobIds: string[]; errorMessage?: string }
  | { status: 'missing_video' };

export function isAudioArtifact(artifact: ChannelArtifactSummary): boolean {
  if (artifact.kind === 'asset-audio') return true;
  if (/^audio\//i.test(artifact.mimeType ?? '')) return true;
  if (artifact.kind === 'file' || artifact.kind === 'workspace-file') {
    for (const candidate of [artifact.filePath, artifact.downloadUrl, artifact.previewUrl, artifact.url, artifact.title]) {
      if (candidate && AUDIO_EXTENSION_RE.test(candidate)) return true;
    }
  }
  return false;
}

export function isVideoArtifact(artifact: ChannelArtifactSummary): boolean {
  if (artifact.kind === 'motion-export' || artifact.kind === 'asset-video') return true;
  if (/^video\//i.test(artifact.mimeType ?? '')) return true;
  if (artifact.kind === 'file' || artifact.kind === 'workspace-file') {
    for (const candidate of [artifact.filePath, artifact.downloadUrl, artifact.previewUrl, artifact.url]) {
      if (candidate && VIDEO_EXTENSION_RE.test(candidate)) return true;
    }
  }
  return false;
}

export function isUsableVideoArtifact(artifact: ChannelArtifactSummary): boolean {
  if (!isVideoArtifact(artifact)) return false;
  if (artifact.kind === 'motion-export' && artifact.exportAvailable === false) return false;
  return true;
}

export function promptHasVideoIntent(promptText: string): boolean {
  const trimmed = promptText.trim();
  if (!trimmed) return false;
  return VIDEO_INTENT_RE.test(trimmed) && !NON_VIDEO_ONLY_RE.test(trimmed);
}

export function explicitlyRequestsAudioDeliverable(promptText: string): boolean {
  const trimmed = promptText.trim();
  if (!trimmed) return false;
  if (EXPLICIT_STANDALONE_AUDIO_RE.test(trimmed)) return true;
  return AUDIO_KEYWORD_RE.test(trimmed) && !promptHasVideoIntent(trimmed);
}

export function isVideoTaskContext(
  promptText: string,
  artifacts: readonly ChannelArtifactSummary[],
  turnExportJobIds?: readonly string[],
  turnExports?: readonly ChannelTurnExportStatus[],
): boolean {
  if ((turnExportJobIds?.length ?? 0) > 0 || (turnExports?.length ?? 0) > 0) return true;
  if (artifacts.some((art) => art.kind === 'motion-project' || isVideoArtifact(art))) return true;
  return promptHasVideoIntent(promptText);
}

export function extractExportJobIdFromArtifact(
  artifact: ChannelArtifactSummary,
  appOrigin?: string,
): string | null {
  if (artifact.jobId?.trim()) return artifact.jobId.trim();
  let expectedOrigin: string | null = null;
  if (appOrigin && /^https?:\/\//i.test(appOrigin)) {
    try {
      expectedOrigin = new URL(appOrigin).origin;
    } catch {
      expectedOrigin = null;
    }
  }
  const baseOrigin = expectedOrigin ?? 'http://localhost';
  for (const rawUrl of [artifact.downloadUrl, artifact.url, artifact.previewUrl]) {
    if (!rawUrl) continue;
    const isRelative = RELATIVE_URL_PATH_RE.test(rawUrl);
    try {
      const parsed = new URL(rawUrl, baseOrigin);
      if (isRelative) {
        if (parsed.origin !== baseOrigin) continue;
      } else if (!expectedOrigin || parsed.origin !== expectedOrigin) {
        continue;
      }
      const match = EXPORT_PATH_RE.exec(parsed.pathname);
      if (match?.[1]) return match[1];
    } catch {
      // fail-open: ignore malformed candidate URLs
    }
  }
  return null;
}

/**
 * Resolves the subset of artifacts attributable to the current turn when turn metadata
 * (`turnUserMessageId` / `turnStartedAt` + per-artifact `originTurnMessageId` / `updatedAt`)
 * is available. Falls back to all artifacts for legacy chats and unit-test fixtures that omit
 * turn-scoping metadata.
 */
export function scopeArtifactsToCurrentTurn(
  result: Pick<ChannelSuperAgentTurnResult, 'turnUserMessageId' | 'turnStartedAt'>,
  artifacts: readonly ChannelArtifactSummary[],
): ChannelArtifactSummary[] {
  if (artifacts.length === 0) return [];
  const hasTurnContext = Boolean(result.turnUserMessageId || result.turnStartedAt !== undefined);
  if (!hasTurnContext) return [...artifacts];
  const anyArtifactHasMeta = artifacts.some(
    (art) => Boolean(art.originTurnMessageId) || typeof art.updatedAt === 'number',
  );
  if (!anyArtifactHasMeta) return [...artifacts];
  return artifacts.filter((art) => {
    if (result.turnUserMessageId && art.originTurnMessageId) {
      return art.originTurnMessageId === result.turnUserMessageId;
    }
    if (result.turnStartedAt !== undefined && typeof art.updatedAt === 'number') {
      return art.updatedAt >= result.turnStartedAt;
    }
    return false;
  });
}

export function isActiveExportJobState(state: ChannelTurnExportStatus['state']): boolean {
  return state === 'queued' || state === 'running' || state === 'cancelling';
}

export function evaluateVideoDeliverableGate(params: {
  promptText: string;
  result?: Pick<ChannelSuperAgentTurnResult, 'turnUserMessageId' | 'turnStartedAt' | 'turnMotionExportJobIds' | 'turnExports'>;
  artifacts: readonly ChannelArtifactSummary[];
}): VideoDeliverableGateResult {
  const dedupedAll = deduplicateMotionExportArtifacts(params.artifacts);
  const turnScoped = params.result
    ? scopeArtifactsToCurrentTurn(params.result, dedupedAll)
    : dedupedAll;
  const turnExports = params.result?.turnExports ?? [];
  const turnExportJobIds = params.result?.turnMotionExportJobIds ?? [];

  const activeExports = turnExports.filter((exp) => isActiveExportJobState(exp.state));
  if (activeExports.length > 0) {
    return { status: 'export_running', jobIds: activeExports.map((exp) => exp.jobId) };
  }

  const failedExports = turnExports.filter((exp) => exp.state === 'failed' || exp.state === 'cancelled');
  const usableVideos = turnScoped.filter(isUsableVideoArtifact);
  if (usableVideos.length > 0) {
    return { status: 'ready', videoArtifacts: usableVideos };
  }

  if (failedExports.length > 0) {
    const firstErr = failedExports.find((exp) => exp.errorMessage?.trim())?.errorMessage?.trim();
    return {
      status: 'export_failed',
      jobIds: failedExports.map((exp) => exp.jobId),
      ...(firstErr ? { errorMessage: firstErr } : {}),
    };
  }

  const isVideo = isVideoTaskContext(params.promptText, turnScoped, turnExportJobIds, turnExports);
  if (!isVideo) {
    return { status: 'not_video' };
  }

  // Ordinary project-edit turns (e.g., tweaking text/timing in an existing Motion project
  // without requesting video production or an export) must not be rewritten as "missing video".
  const hasExplicitVideoOrExportRequest = turnExportJobIds.length > 0 || promptHasVideoIntent(params.promptText);
  if (!hasExplicitVideoOrExportRequest) {
    return { status: 'not_video' };
  }

  const hasTurnMotionProject = turnScoped.some((art) => art.kind === 'motion-project');
  // Pure conversational Q&A (zero current-turn deliverables and zero requested exports)
  // must stay a normal text reply instead of being rewritten into "video not exported".
  if (turnScoped.length === 0 && turnExportJobIds.length === 0) {
    return { status: 'not_video' };
  }

  // If this turn created no motion project and requested no export, do not override concrete
  // non-video deliverables (posters, covers, websites, games, decks, or explicitly requested audio).
  if (!hasTurnMotionProject && turnExportJobIds.length === 0) {
    const hasNonVideoFinalDeliverable = turnScoped.some((art) => NON_VIDEO_FINAL_ARTIFACT_KINDS.has(art.kind));
    if (hasNonVideoFinalDeliverable) {
      return { status: 'not_video' };
    }
    if (explicitlyRequestsAudioDeliverable(params.promptText) && turnScoped.every(isAudioArtifact)) {
      return { status: 'not_video' };
    }
  }

  return { status: 'missing_video' };
}

export function inferOutboundMediaKind(
  artifact: ChannelArtifactSummary,
  loadedMimeType?: string,
): OutboundMediaItem['kind'] {
  if (isVideoArtifact(artifact) || /^video\//i.test(loadedMimeType ?? '')) return 'video';
  if (isAudioArtifact(artifact) || /^audio\//i.test(loadedMimeType ?? '')) return 'audio';
  if (
    artifact.kind === 'asset-image'
    || /^image\/(?!svg\+xml)/i.test(loadedMimeType ?? '')
    || /^image\/(?!svg\+xml)/i.test(artifact.mimeType ?? '')
  ) {
    return 'image';
  }
  return 'file';
}

function isUploadableMediaArtifact(artifact: ChannelArtifactSummary): boolean {
  if (
    artifact.kind === 'asset-image'
    || artifact.kind === 'asset-video'
    || artifact.kind === 'asset-audio'
    || artifact.kind === 'motion-export'
  ) {
    return true;
  }
  if ((artifact.kind === 'presentation-deck' || artifact.kind === 'file') && Boolean(artifact.assetId && artifact.versionId)) {
    return true;
  }
  if (artifact.kind === 'file' || artifact.kind === 'workspace-file') {
    const hasReadableLocation = Boolean(artifact.filePath || artifact.downloadUrl || artifact.url || artifact.previewUrl);
    if (hasReadableLocation && isVideoArtifact(artifact)) return true;
    if (artifact.kind === 'file') {
      if (/^image\/(?!svg\+xml)/i.test(artifact.mimeType ?? '')) return true;
      for (const candidate of [artifact.filePath, artifact.downloadUrl, artifact.previewUrl, artifact.url]) {
        if (candidate && IMAGE_EXTENSION_RE.test(candidate)) return true;
      }
    }
  }
  return false;
}

/**
 * Merges two artifact lists (putting `primary` first, e.g. raw worker artifacts with full
 * storage/turn metadata) while backfilling any missing fields from matching entries in `secondary`.
 */
export function mergeChannelArtifacts(
  primary?: readonly ChannelArtifactSummary[],
  secondary?: readonly ChannelArtifactSummary[],
): ChannelArtifactSummary[] {
  const result: ChannelArtifactSummary[] = [];
  const indexByKey = new Map<string, number>();
  const keyFor = (art: ChannelArtifactSummary): string => {
    if (art.assetId && art.versionId) return `asset:${art.assetId}:${art.versionId}`;
    if (art.kind === 'motion-export' && art.jobId) return `export:${art.jobId}`;
    return art.id;
  };
  const ingest = (list: readonly ChannelArtifactSummary[] | undefined, preferIncoming: boolean) => {
    if (!list) return;
    for (const art of list) {
      const key = keyFor(art);
      const existingIdx = key ? indexByKey.get(key) : undefined;
      if (existingIdx === undefined) {
        if (key) indexByKey.set(key, result.length);
        result.push({ ...art });
      } else {
        const prev = result[existingIdx]!;
        result[existingIdx] = preferIncoming
          ? { ...prev, ...art }
          : { ...art, ...prev };
      }
    }
  };
  ingest(primary, true);
  ingest(secondary, false);
  return result;
}

/**
 * Selects uploadable IM media attachments from turn artifacts:
 * - Deduplicates repeated `motion-export` artifacts per project (keeping latest).
 * - In video tasks, excludes intermediate audio assets (BGM/voiceover `.mp3`) unless the
 *   user explicitly asked for audio/stem files.
 * - Prioritizes final videos (`motion-export`, `asset-video`) ahead of images/other files
 *   within `maxCount` so intermediate stills never crowd out the final video.
 */
export function selectReplyMediaArtifacts(
  artifacts: readonly ChannelArtifactSummary[],
  opts?: {
    promptText?: string;
    isVideoContext?: boolean;
    maxCount?: number;
  },
): ChannelArtifactSummary[] {
  const maxCount = opts?.maxCount ?? MAX_CHANNEL_MEDIA_COUNT;
  const normalized = deduplicateMotionExportArtifacts(artifacts);
  const seen = new Set<string>();
  const uploadable = normalized.filter((art) => {
    const key = art.assetId && art.versionId
      ? `${art.assetId}:${art.versionId}`
      : art.kind === 'motion-export' && art.jobId
        ? `export:${art.jobId}`
        : art.id;
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return isUploadableMediaArtifact(art);
  });

  const promptText = opts?.promptText ?? '';
  const videoContext = opts?.isVideoContext ?? isVideoTaskContext(promptText, normalized);
  const keepAudio = !videoContext || explicitlyRequestsAudioDeliverable(promptText);
  const filtered = keepAudio ? uploadable : uploadable.filter((art) => !isAudioArtifact(art));

  if (!videoContext) {
    return filtered.slice(-maxCount);
  }

  const videos = filtered.filter(isUsableVideoArtifact);
  const others = filtered.filter((art) => !isUsableVideoArtifact(art));
  if (videos.length >= maxCount) {
    return videos.slice(-maxCount);
  }
  const remaining = maxCount - videos.length;
  return [...videos, ...others.slice(-remaining)];
}

export function buildMotionExportArtifactFromJob(
  job: ChannelTurnExportStatus,
  originTurnMessageId?: string,
): ChannelArtifactSummary {
  const encodedJobId = encodeURIComponent(job.jobId);
  const title = job.outputName?.trim() || 'Exported Video (MP4)';
  return {
    id: `export:${job.jobId}`,
    kind: 'motion-export',
    title,
    ...(job.projectId ? { projectId: job.projectId } : {}),
    jobId: job.jobId,
    ...(job.archiveAssetId ? { archiveAssetId: job.archiveAssetId } : {}),
    ...(job.archiveVersionId ? { archiveVersionId: job.archiveVersionId } : {}),
    exportAvailable: job.state === 'completed',
    ...(originTurnMessageId ? { originTurnMessageId } : {}),
    url: `/motion-api/exports/${encodedJobId}/view`,
    downloadUrl: `/motion-api/exports/${encodedJobId}/download`,
    mimeType: job.mimeType || 'video/mp4',
    ...(job.durationSec !== undefined ? { durationSec: job.durationSec } : {}),
    updatedAt: Date.now(),
  };
}

export function resolveVideoDownloadUrl(
  artifact: ChannelArtifactSummary,
  publicOrigin: string,
): string | undefined {
  const originBase = publicOrigin.replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(originBase)) return undefined;
  if (artifact.kind === 'motion-export') {
    const jobId = extractExportJobIdFromArtifact(artifact, originBase);
    if (jobId) return `${originBase}/motion-api/exports/${encodeURIComponent(jobId)}/download`;
    if (artifact.archiveAssetId && artifact.archiveVersionId) {
      return `${originBase}${assetMediaUrl(artifact.archiveAssetId, artifact.archiveVersionId)}?download=1`;
    }
  }
  if (artifact.assetId && artifact.versionId) {
    return `${originBase}${assetMediaUrl(artifact.assetId, artifact.versionId)}?download=1`;
  }
  const raw = artifact.downloadUrl ?? artifact.url;
  if (!raw || isInternalWorkspaceFileContentUrl(raw)) return undefined;
  try {
    return new URL(raw, originBase).toString();
  } catch {
    return undefined;
  }
}

export function formatMegabytes(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1);
}

export function buildMediaDeliveryNoticeText(
  notices: readonly ChannelMediaDeliveryNotice[],
  isZh: boolean,
): string | null {
  if (notices.length === 0) return null;
  const copy = channelMessages(isZh);
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const notice of notices) {
    const key = `${notice.reason}:${notice.kind}:${notice.filename}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const maxMb = Math.max(1, Math.round((notice.maxBytes ?? MAX_CHANNEL_MEDIA_BYTES) / (1024 * 1024)));
    const sizeText = typeof notice.sizeBytes === 'number' && notice.sizeBytes > 0
      ? `（${formatMegabytes(notice.sizeBytes)} MB）`
      : '';
    const sizeTextEn = typeof notice.sizeBytes === 'number' && notice.sizeBytes > 0
      ? ` (${formatMegabytes(notice.sizeBytes)} MB)`
      : '';
    if (notice.reason === 'oversize') {
      const tpl = notice.kind === 'video' ? copy.mediaOversizeVideoNotice : copy.mediaOversizeFileNotice;
      lines.push(formatChannelTemplate(tpl, {
        filename: notice.filename,
        sizeSuffix: isZh ? sizeText : sizeTextEn,
        maxMb,
      }));
    } else if (notice.reason === 'upload_failed') {
      const tpl = notice.kind === 'video' ? copy.mediaUploadFailedVideoNotice : copy.mediaUploadFailedFileNotice;
      lines.push(formatChannelTemplate(tpl, { filename: notice.filename }));
    }
  }
  return lines.length > 0 ? lines.join('\n') : null;
}
