import { classifyDroppedFile } from './asset-drop.ts';
import type { AssetKind, AssetRef } from './asset-types.ts';
import type { AssetItem, CrossStudioAssetOrigin, CrossStudioSource } from './types.ts';

export type WorkspaceLibrarySource = 'generated' | 'game' | 'render' | 'upload';
export type WorkspaceLibraryModality = 'image' | 'video' | 'audio' | '3d';

export interface WorkspaceLibraryVersion {
  id: string;
  createdAt?: number;
  source?: WorkspaceLibrarySource | string;
  filename?: string;
  name?: string;
  game?: { id: string; title?: string };
  project?: { id: string; versionId?: string; title?: string; versionNumber?: number };
  mimeType?: string;
  bytes?: number;
  sha256?: string;
  width?: number;
  height?: number;
  duration?: number;
  prompt?: string;
  model?: string;
}

export interface WorkspaceLibraryAsset {
  id: string;
  name: string;
  modality?: WorkspaceLibraryModality | string;
  createdAt?: number;
  updatedAt?: number;
  currentVersionId?: string;
  versions?: WorkspaceLibraryVersion[];
  trashedAt?: number | null;
  visibility?: 'private' | 'team';
}

export interface WorkspaceLibraryListResponse {
  assets: WorkspaceLibraryAsset[];
  total: number;
  nextOffset: number | null;
}

export const WORKSPACE_ASSET_API_BASE = '/motion-api/assets';

export const CROSS_STUDIO_SOURCE_TO_API: Record<Exclude<CrossStudioSource, 'all'>, WorkspaceLibrarySource> = {
  design: 'generated',
  game: 'game',
  motion: 'render',
  upload: 'upload',
};

const API_SOURCE_TO_STUDIO: Record<string, Exclude<CrossStudioSource, 'all'>> = {
  generated: 'design',
  game: 'game',
  render: 'motion',
  upload: 'upload',
};

const EXT_BY_MIME: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/avif': '.avif',
  'image/svg+xml': '.svg',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/mp4': '.m4a',
  'audio/aac': '.aac',
  'audio/ogg': '.ogg',
  'audio/flac': '.flac',
  'model/gltf-binary': '.glb',
  'model/gltf+json': '.gltf',
};

const MIME_BY_KIND: Record<WorkspaceLibraryModality, string> = {
  image: 'image/png',
  video: 'video/mp4',
  audio: 'audio/mpeg',
  '3d': 'model/gltf-binary',
};

export function classifyCrossStudioSource(versionSource: string | undefined): Exclude<CrossStudioSource, 'all'> {
  return (versionSource && API_SOURCE_TO_STUDIO[versionSource]) || 'design';
}

export function toWorkspaceSourceParam(studio: CrossStudioSource | undefined): WorkspaceLibrarySource | undefined {
  if (!studio || studio === 'all') return undefined;
  return CROSS_STUDIO_SOURCE_TO_API[studio];
}

export function toWorkspaceModalityParam(kind: AssetKind | 'all' | undefined): WorkspaceLibraryModality | undefined {
  if (!kind || kind === 'all') return undefined;
  if (kind === 'image' || kind === 'video' || kind === 'audio') return kind;
  if (kind === 'model3d') return '3d';
  return undefined;
}

export function workspaceModalityToAssetKind(
  modality: string | undefined,
  mimeType?: string,
  filename?: string,
): AssetKind {
  if (modality === 'image') return 'image';
  if (modality === 'video') return 'video';
  if (modality === 'audio') return 'audio';
  if (modality === '3d') return 'model3d';
  const inferred = classifyDroppedFile(filename ?? '', mimeType)?.assetKind;
  return inferred ?? 'other';
}

export function buildWorkspaceAssetFileUrl(assetId: string, versionId: string): string {
  return `${WORKSPACE_ASSET_API_BASE}/${encodeURIComponent(assetId)}/versions/${encodeURIComponent(versionId)}/file`;
}

export function buildWorkspaceAssetPreviewUrl(assetId: string, versionId: string, mimeType?: string): string {
  const mime = (mimeType ?? '').toLowerCase();
  if (mime.startsWith('image/') && mime !== 'image/svg+xml' && mime !== 'image/gif') {
    return `${WORKSPACE_ASSET_API_BASE}/${encodeURIComponent(assetId)}/versions/${encodeURIComponent(versionId)}/thumbnail?spec=w320`;
  }
  return buildWorkspaceAssetFileUrl(assetId, versionId);
}

export function isSafeWorkspaceAssetFileUrl(url: string | undefined): boolean {
  if (!url) return false;
  return /^\/motion-api\/assets\/[^/?#]+\/versions\/[^/?#]+\/file$/.test(url);
}

export function isCrossStudioAsset(
  asset: Pick<AssetItem, 'crossStudio'> | null | undefined,
): asset is AssetItem & { crossStudio: CrossStudioAssetOrigin } {
  return Boolean(
    asset?.crossStudio
      && asset.crossStudio.workspaceAssetId
      && asset.crossStudio.versionId
      && isSafeWorkspaceAssetFileUrl(asset.crossStudio.fileUrl),
  );
}

export function getCrossStudioBadgeLabel(
  origin: Pick<CrossStudioAssetOrigin, 'studio' | 'originTitle'>,
  isZh: boolean,
): string {
  const base =
    origin.studio === 'game'
      ? isZh ? '游戏工作室' : 'Game'
      : origin.studio === 'motion'
        ? isZh ? 'Motion 渲染' : 'Motion'
        : origin.studio === 'upload'
          ? isZh ? '工作区上传' : 'Upload'
          : isZh ? '设计 / 生成' : 'Design / AI';
  return origin.originTitle ? `${base} · ${origin.originTitle}` : base;
}

export function sanitizeCrossStudioFilename(name: string, mimeType?: string, fallbackKind?: AssetKind): string {
  const cleaned = (name || 'asset')
    .replace(/[\\/:*?"<>|\r\n]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140) || 'asset';
  if (/\.[a-z0-9]{2,5}$/i.test(cleaned)) return cleaned;
  const normalizedMime = (mimeType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  const ext = EXT_BY_MIME[normalizedMime]
    ?? (fallbackKind === 'video' ? '.mp4'
      : fallbackKind === 'audio' ? '.mp3'
        : fallbackKind === 'model3d' ? '.glb'
          : '.png');
  return `${cleaned}${ext}`;
}

export function inferUploadMimeType(filename: string, mimeType?: string, modality?: WorkspaceLibraryModality): string {
  const normalized = (mimeType ?? '').split(';')[0]?.trim().toLowerCase();
  if (normalized && normalized !== 'application/octet-stream') return normalized;
  const lower = filename.toLowerCase();
  for (const [mime, ext] of Object.entries(EXT_BY_MIME)) {
    if (lower.endsWith(ext)) return mime;
  }
  return (modality && MIME_BY_KIND[modality]) || 'application/octet-stream';
}

export function resolveCurrentWorkspaceVersion(asset: WorkspaceLibraryAsset): WorkspaceLibraryVersion | undefined {
  const versions = Array.isArray(asset.versions) ? asset.versions : [];
  if (!versions.length) return undefined;
  if (asset.currentVersionId) {
    const exact = versions.find(v => v.id === asset.currentVersionId);
    if (exact) return exact;
  }
  return versions[0];
}

/**
 * Converts a unified OpenDesign Workspace Library asset (`/motion-api/assets`) into an
 * OpenTV `AssetItem` carrying immutable version provenance for safe read-only preview and
 * isolated copy-on-drop into a TV project's `tv_project_assets`.
 */
export function workspaceLibraryAssetToAssetItem(asset: WorkspaceLibraryAsset): AssetItem | null {
  if (!asset?.id || asset.trashedAt) return null;
  const version = resolveCurrentWorkspaceVersion(asset);
  if (!version?.id) return null;

  const filename = version.filename || asset.name || asset.id;
  const kind = workspaceModalityToAssetKind(asset.modality, version.mimeType, filename);
  if (kind === 'other' || kind === 'script') return null;

  const studio = classifyCrossStudioSource(version.source);
  const fileUrl = buildWorkspaceAssetFileUrl(asset.id, version.id);
  const thumbnailUrl = buildWorkspaceAssetPreviewUrl(asset.id, version.id, version.mimeType);
  const originTitle = version.game?.title || version.project?.title || undefined;

  const createdMs = version.createdAt ?? asset.updatedAt ?? asset.createdAt;
  const createdAt = typeof createdMs === 'number' && Number.isFinite(createdMs)
    ? new Date(createdMs).toISOString()
    : new Date().toISOString();

  const category: AssetRef['category'] =
    kind === 'image' ? 'image'
      : kind === 'video' ? 'video'
        : kind === 'audio' ? 'audio'
          : kind === 'model3d' ? 'model3d'
            : 'other';

  return {
    id: `workspace:${asset.id}:${version.id}`,
    projectId: '',
    projectName: originTitle,
    relativePath: `workspace-asset:${asset.id}:${version.id}`,
    name: asset.name || version.name || filename,
    kind,
    category,
    mimeType: version.mimeType,
    url: thumbnailUrl,
    width: version.width,
    height: version.height,
    durationSec: version.duration,
    sizeBytes: version.bytes,
    sha256: version.sha256,
    prompt: version.prompt,
    model: version.model,
    source: version.source === 'upload' ? 'uploaded' : 'generated',
    createdAt,
    crossStudio: {
      studio,
      workspaceAssetId: asset.id,
      versionId: version.id,
      fileUrl,
      thumbnailUrl,
      ...(originTitle ? { originTitle } : {}),
    },
  };
}
