import type { SuperAgentArtifact } from '../../../shared/super-agent';
import { inferUploadMimeType } from '../../../packages/opentv-shared/workspace-assets';

export function artifactKindFromContentType(contentType: string | null): 'asset-3d' | 'asset-audio' | 'asset-video' | 'asset-image' | null {
  if (!contentType) return null;
  const mime = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (mime === 'model/gltf-binary' || mime === 'model/gltf+json') return 'asset-3d';
  if (mime.startsWith('audio/')) return 'asset-audio';
  if (mime.startsWith('video/')) return 'asset-video';
  if (mime.startsWith('image/')) return 'asset-image';
  return null;
}

export function canvasMimeType(artifact: SuperAgentArtifact) {
  return artifact.kind === 'workspace-file'
    ? inferUploadMimeType(artifact.filePath ?? artifact.title, artifact.mimeType)
    : artifact.mimeType;
}

export function canvasMediaType(artifact: SuperAgentArtifact) {
  const kind = artifact.kind === 'workspace-file' ? artifactKindFromContentType(canvasMimeType(artifact) ?? null) : artifact.kind;
  if (kind === 'asset-image') return 'image';
  if (kind === 'asset-video' || kind === 'motion-export') return 'video';
  if (kind === 'asset-audio') return 'audio';
  return null;
}
