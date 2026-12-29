import { LEGACY_API_PREFIX } from './api-paths.ts';
import type { AudioKind } from './audio-kind.ts';
import type { Modality } from './gateway.ts';

/** Library assets cover generative modalities plus reusable local 3D GLB models. */
export const assetModalities = ['image', 'video', 'audio', '3d'] as const;
export type AssetModality = typeof assetModalities[number];

// Common extensions for the containers accepted by probeLibraryMedia.
// The server still validates the file contents and codecs.
export const assetUploadFormats = {
  image: ['PNG', 'JPG', 'JPEG', 'WebP', 'GIF', 'AVIF'],
  video: ['MP4', 'MOV', 'M4V', 'WebM', 'MKV'],
  audio: ['MP3', 'WAV', 'M4A', 'AAC', 'OGG', 'Opus', 'FLAC', 'WebM'],
} as const satisfies Record<Modality, readonly string[]>;

export function assetUploadAccept(modality?: Modality): string {
  const formats = modality ? assetUploadFormats[modality] : Object.values(assetUploadFormats).flat();
  return [...new Set(formats)].map(format => `.${format.toLowerCase()}`).join(',');
}

export const videoReferenceRoles = ['first_frame', 'last_frame', 'reference'] as const;
export type AssetReferenceRole = typeof videoReferenceRoles[number];

/** A reference always pins immutable bytes, never the asset's changing current version. */
export type AssetReference = { assetId: string; versionId: string; role?: AssetReferenceRole };
/**
 * Where a version came from: uploaded, generated in the library, found in a game the Agent built (cloud), or
 * rendered by a cloud project export (cloud).
 */
export type AssetVersionSource = 'upload' | 'generated' | 'game' | 'render';
/** The game a `game` version was found in; its file stays in the game. */
export type AssetVersionGame = { id: string; title: string };
/**
 * The project a `render` version was exported from: the frozen project version that was rendered and the export job,
 * with the project's current title and that version's number while they still exist.
 */
export type AssetVersionProject = {
  id: string; versionId: string; exportJobId?: string; title?: string; versionNumber?: number;
};
/** The interface label (an English i18n key) for where a version came from. */
export const assetSourceLabel = (source: AssetVersionSource, mimeType?: string) =>
  source === 'upload' ? 'Local upload'
    : source === 'game' ? 'From games'
      : source === 'render' ? (mimeType === 'image/gif' ? 'Rendered GIF' : 'Rendered video')
        : 'AI generated';
export type AssetVersion = {
  id: string; createdAt: number; source: AssetVersionSource; filename: string; name?: string;
  game?: AssetVersionGame;
  project?: AssetVersionProject;
  mimeType: string; bytes: number; sha256: string; width?: number; height?: number; duration?: number;
  waveform?: number[];
  audioKind?: AudioKind;
  prompt?: string; model?: string; parameters?: Record<string, unknown>;
  capabilityId?: string; capabilityOptions?: Record<string, unknown>;
  references: AssetReference[]; parentVersionId?: string; jobId?: string; conversationId?: string;
  requestId?: string; requestHash?: string;
  result?: Record<string, unknown>;
};
export type LibraryAsset = {
  id: string; name: string; modality: AssetModality; createdAt: number; updatedAt: number;
  currentVersionId: string; versions: AssetVersion[]; trashedAt?: number;
  visibility?: 'private' | 'team'; ownerUserId?: string | null;
};
export type LibraryGeneration = {
  assetId?: string; title?: string; parentVersionId?: string;
  capabilityId?: string; capabilityOptions?: Record<string, unknown>;
  references?: AssetReference[]; conversationId?: string;
};
export type AssetListInput = {
  modality?: AssetModality; audioKind?: AudioKind; source?: AssetVersionSource; query?: string; trash?: boolean;
  visibility?: 'private' | 'team';
  sort?: 'newest' | 'oldest' | 'name'; offset?: number; limit?: number;
};
export const assetVersion = (asset: LibraryAsset, versionId = asset.currentVersionId) => asset.versions.find(version => version.id === versionId);
const assetVersionPath = (assetId: string, versionId: string) =>
  `${LEGACY_API_PREFIX}/assets/${encodeURIComponent(assetId)}/versions/${encodeURIComponent(versionId)}`;
export const assetMediaUrl = (assetId: string, versionId: string) => `${assetVersionPath(assetId, versionId)}/file`;
export const assetDownloadUrl = (assetId: string, versionId: string, title: string) =>
  `${assetMediaUrl(assetId, versionId)}?${new URLSearchParams({ download: '', title })}`;

export const ASSET_THUMBNAIL_SPEC_WIDTHS = {
  w320: 320,
  w640: 640,
  w960: 960,
  w640_webp: 640,
  w960_webp: 960,
} as const;
export type AssetThumbnailSpec = keyof typeof ASSET_THUMBNAIL_SPEC_WIDTHS;

export const DEFAULT_GALLERY_THUMBNAIL_SPEC: AssetThumbnailSpec = 'w640_webp';
export const LARGE_GALLERY_THUMBNAIL_SPEC: AssetThumbnailSpec = 'w960_webp';

export const assetThumbnailUrl = (
  assetId: string,
  versionId: string,
  spec: AssetThumbnailSpec = DEFAULT_GALLERY_THUMBNAIL_SPEC,
) => `${assetVersionPath(assetId, versionId)}/thumbnail?spec=${encodeURIComponent(spec)}`;

/**
 * Returns a resized thumbnail URL for raster images in gallery/card views, while keeping
 * animated GIFs and vector SVGs on the original `/file` endpoint.
 */
export function assetImagePreviewUrl(
  assetId: string,
  version: Pick<AssetVersion, 'id' | 'mimeType'>,
  spec: AssetThumbnailSpec = DEFAULT_GALLERY_THUMBNAIL_SPEC,
): string {
  const mime = version.mimeType.toLowerCase();
  if (mime === 'image/svg+xml' || mime === 'image/gif') {
    return assetMediaUrl(assetId, version.id);
  }
  return assetThumbnailUrl(assetId, version.id, spec);
}

export type ParsedLibraryAssetRef = {
  assetId: string;
  versionId: string;
  filename?: string;
  modality?: AssetModality;
};

const LIBRARY_UUID_PATTERN = '([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})';
const LIBRARY_API_PATH_RE = new RegExp(`^(?:${LEGACY_API_PREFIX}|/(?:motion-api|api))/assets/${LIBRARY_UUID_PATTERN}/versions/${LIBRARY_UUID_PATTERN}/(?:file|media)$`, 'i');
const LIBRARY_DISK_PATH_RE = new RegExp(`(?:^|[\\\\/])asset-library[\\\\/]files[\\\\/]${LIBRARY_UUID_PATTERN}[\\\\/]${LIBRARY_UUID_PATTERN}(?:[\\\\/]([^\\\\/]+))?$`, 'i');

function inferAssetModalityFromFilename(filename?: string): AssetModality | undefined {
  if (!filename) return undefined;
  const ext = filename.split('.').pop()?.toLowerCase();
  if (!ext) return undefined;
  if (ext === 'glb' || ext === 'gltf') return '3d';
  if (['mp3', 'wav', 'm4a', 'aac', 'ogg', 'opus', 'flac'].includes(ext)) return 'audio';
  if (['mp4', 'mov', 'm4v', 'webm', 'mkv'].includes(ext)) return 'video';
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'svg'].includes(ext)) return 'image';
  return undefined;
}

/**
 * Resolve either a studio library media URL (`/motion-api/assets/<id>/versions/<vid>/file`)
 * or a local disk path under `<dataDir>/asset-library/files/<id>/<vid>/<file>` into a
 * typed library asset reference so inline links open native media viewers instead of
 * failing workspace file sandboxing.
 */
export function parseLibraryAssetRef(raw: string, allowedOrigin?: string): ParsedLibraryAssetRef | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const stripMeta = (value: string) => value.split(/[?#]/)[0];

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      let originAllowed = false;
      if (allowedOrigin) {
        try {
          const current = new URL(allowedOrigin);
          const isLoopbackHost = (host: string) => {
            const h = host.toLowerCase();
            return h === 'localhost' || h === '127.0.0.1' || h === '[::1]';
          };
          originAllowed = parsed.origin === current.origin
            || (parsed.protocol === current.protocol
              && parsed.port === current.port
              && isLoopbackHost(parsed.hostname)
              && isLoopbackHost(current.hostname));
        } catch {
          originAllowed = false;
        }
      } else {
        const h = parsed.hostname.toLowerCase();
        originAllowed = h === 'localhost' || h === '127.0.0.1' || h === '[::1]';
      }
      if (!originAllowed) return null;
      const match = LIBRARY_API_PATH_RE.exec(parsed.pathname);
      if (!match) return null;
      return { assetId: match[1].toLowerCase(), versionId: match[2].toLowerCase() };
    } catch {
      return null;
    }
  }

  const cleanApi = stripMeta(trimmed);
  const apiMatch = LIBRARY_API_PATH_RE.exec(cleanApi);
  if (apiMatch) {
    return { assetId: apiMatch[1].toLowerCase(), versionId: apiMatch[2].toLowerCase() };
  }

  let diskPath = trimmed;
  if (/^file:\/\/\/(?!\/)/i.test(diskPath)) {
    try {
      diskPath = decodeURIComponent(new URL(diskPath).pathname).replace(/^\/(?=[a-z]:\/)/i, '');
    } catch {
      diskPath = diskPath.replace(/^file:\/\//i, '');
    }
  } else {
    diskPath = diskPath.replace(/^file:\/\//i, '');
  }
  diskPath = stripMeta(diskPath).trim();
  try {
    if (diskPath.includes('%')) diskPath = decodeURIComponent(diskPath);
  } catch { /* keep raw */ }

  const diskMatch = LIBRARY_DISK_PATH_RE.exec(diskPath);
  if (!diskMatch) return null;
  const filename = diskMatch[3] || undefined;
  return {
    assetId: diskMatch[1].toLowerCase(),
    versionId: diskMatch[2].toLowerCase(),
    ...(filename ? { filename } : {}),
    ...(inferAssetModalityFromFilename(filename) ? { modality: inferAssetModalityFromFilename(filename) } : {}),
  };
}

export type AssetReadContent = { type: 'text'; text: string } | { type: 'image' | 'audio'; mimeType: string; data: string };
export type AssetReadBatchItem = {
  index: number; assetId: string; versionId: string; name: string; modality: 'image';
  width?: number; height?: number; mimeType: string; bytes: number; filePath?: string;
};
export type AssetReadPreview = {
  mimeType: string; bytes: number; width?: number; height?: number;
  timestamp?: number; start?: number; duration?: number; previewPath?: string;
};
export type AssetReadResult = {
  assetId?: string; versionId?: string; modality: AssetModality; version?: AssetVersion;
  filePath?: string;
  previewPath?: string;
  warnings?: string[];
  items?: AssetReadBatchItem[];
  grid?: { cols: number; rows: number; cellSize: number };
  previews: AssetReadPreview[];
  content: AssetReadContent[];
};
/** At most this many video frames are decoded by one read; more requested timestamps are sampled evenly. */
export const ASSET_READ_MAX_VIDEO_FRAMES = 4;

export type AssetReadSelection = { timestamps?: number[]; start?: number; duration?: number; warning?: string };

/**
 * What one `read` of a pinned version decodes, shared by the local read and the cloud worker read so both accept
 * the same arguments. Throws `INVALID_ARGUMENT: …`; `start`/`duration` are filled in (0 s, 10 s) for audio only.
 */
export function selectAssetRead(
  modality: AssetModality,
  durationSec: number | undefined,
  input: { timestamps?: unknown; start?: unknown; duration?: unknown },
): AssetReadSelection {
  const available = (time: number) => durationSec === undefined || time < durationSec;
  const selection: AssetReadSelection = {};
  if (input.timestamps !== undefined) {
    const list = input.timestamps;
    if (
      modality !== 'video'
      || !Array.isArray(list)
      || !list.length
      || list.some(time => typeof time !== 'number' || !Number.isFinite(time) || time < 0 || !available(time))
    ) {
      throw new Error('INVALID_ARGUMENT: timestamps must select available video frames');
    }
    const times = list as number[];
    if (times.length <= ASSET_READ_MAX_VIDEO_FRAMES) {
      selection.timestamps = times;
    } else {
      const last = ASSET_READ_MAX_VIDEO_FRAMES - 1;
      selection.timestamps = Array.from({ length: ASSET_READ_MAX_VIDEO_FRAMES }, (_, i) => times[Math.round((i * (times.length - 1)) / last)]);
      selection.warning = `Sampled ${ASSET_READ_MAX_VIDEO_FRAMES} of ${times.length} requested video timestamps (${selection.timestamps.join(', ')}s); at most ${ASSET_READ_MAX_VIDEO_FRAMES} frames are decoded per read.`;
    }
  }
  if ((input.start !== undefined || input.duration !== undefined) && modality !== 'audio') {
    throw new Error('INVALID_ARGUMENT: start and duration are audio-only');
  }
  if (modality !== 'audio') return selection;
  const start = input.start ?? 0, duration = input.duration ?? 10;
  if (
    typeof start !== 'number' || !Number.isFinite(start) || start < 0 || !available(start)
    || typeof duration !== 'number' || !Number.isFinite(duration) || duration < 0.1 || duration > 15
  ) {
    throw new Error('INVALID_ARGUMENT: audio start must be available and duration must be 0.1–15 seconds');
  }
  return { start, duration };
}

/** Media belongs in native content, never duplicated in JSON metadata or persisted chat messages. */
export function assetReadToolResult(value: AssetReadResult) {
  const { content, ...metadata } = value;
  return { content: [{ type: 'text' as const, text: JSON.stringify(metadata) }, ...content], structuredContent: metadata };
}
