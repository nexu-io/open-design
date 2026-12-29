export function artifactKindFromContentType(contentType: string | null): 'asset-3d' | 'asset-audio' | 'asset-video' | 'asset-image' | null {
  if (!contentType) return null;
  const mime = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (mime === 'model/gltf-binary' || mime === 'model/gltf+json') return 'asset-3d';
  if (mime.startsWith('audio/')) return 'asset-audio';
  if (mime.startsWith('video/')) return 'asset-video';
  if (mime.startsWith('image/')) return 'asset-image';
  return null;
}
