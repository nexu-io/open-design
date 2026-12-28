// SupportingAssetsSection already uses the supplied poster or 3D emblem
// when a local snapshot is unavailable. Never start WebGL for a card.
export function useModelThumbnail() {
  return { thumbnailUrl: null, loading: false };
}
