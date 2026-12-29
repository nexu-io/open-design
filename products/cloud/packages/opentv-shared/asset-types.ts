export type AssetKind = 'image' | 'video' | 'audio' | 'script' | 'model3d' | 'other';

export type AssetCategory =
  | 'character'
  | 'scene'
  | 'item'
  | 'image'
  | 'video'
  | 'final'
  | 'audio'
  | 'script'
  | 'model3d'
  | 'other';

export type AssetRole =
  | 'first_frame'
  | 'end_frame'
  | 'reference'
  | 'character'
  | 'scene'
  | 'clip'
  | 'final'
  | 'voiceover'
  | 'bgm'
  | 'sfx'
  | 'output';

export interface AssetRef {
  /** Snapshot of this image's creation, independent of subsequent node edits.
   * Advisory only. This is not a provider verification or moderation result. */
  imageOrigin?: {
    model: string;
    providerId?: string;
    mode: 'text-to-image' | 'image-to-image' | 'upscale' | 'extracted-frame';
  };
  id: string;
  relativePath: string;
  /** Older canvases may reference files owned by another project. */
  sourceProjectId?: string;
  /** External URL or a derived local file URL in API responses. */
  url?: string;
  kind: AssetKind;
  category?: AssetCategory;
  role?: AssetRole;
  mimeType?: string;
  name: string;
  width?: number;
  height?: number;
  durationSec?: number;
  sizeBytes?: number;
  createdAt: string;
}
