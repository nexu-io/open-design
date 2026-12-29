import { useAppStore } from '@/store/useAppStore';
import type { CanvasNodeData, ModelDescriptor } from '@shared/types';

export {
  getEmptyMediaNodeLayout,
  getMediaNodeDimensions,
  getNodeWidthForAspect,
  resolveMediaStageLayout,
  type MediaDimensions,
  type MediaStageLayout,
} from '@shared/media-node-layout';

export interface MediaPreviewPayload {
  kind: 'image' | 'video';
  url: string;
  title?: string;
  subtitle?: string;
  reviewCaptions?: boolean;
}

export function openMediaLightbox(payload: MediaPreviewPayload): void {
  useAppStore.getState().uiEvents.dispatchEvent(new CustomEvent<MediaPreviewPayload>('opentv:preview-media', { detail: payload }));
}

// Preserve saved node labels and prompt references in existing template projects.
export function displayNodeLabel({ nodeType, label }: CanvasNodeData): string {
  if (nodeType !== 'editor') return label;
  switch (label) {
    case 'FFmpeg 竖屏成片':
    case 'FFmpeg 竖屏成片合成':
      return '竖屏成片';
    case 'FFmpeg 视频拼接导出':
    case 'FFmpeg 成片剪辑器':
    case 'FFmpeg Stitcher':
      return label.slice('FFmpeg '.length);
    case 'FFmpeg Editor':
      return 'Video Editor';
    default:
      return label;
  }
}

export function formatShortModelName(modelId?: string, models?: ModelDescriptor[]): string {
  if (!modelId) return '';
  const matched = models?.find((m) => m.id === modelId);
  if (matched?.displayName) {
    return matched.displayName.replace(/\s*·.*$/, '').trim();
  }
  const stripped = modelId.replace(/^(opendesign|fal|wavespeed):/i, '');
  const parts = stripped.split('/').filter(Boolean);
  // Drop generic trailing task segment like text-to-image / image-to-video
  const meaningful =
    parts.length >= 2 && /^(text-to-|image-to-|first-last-|reference-to-|video-)/i.test(parts[parts.length - 1])
      ? parts[parts.length - 2]
      : parts[parts.length - 1] ?? stripped;

  return meaningful
    .replace(/[-_]+/g, ' ')
    .replace(/\b([a-z])/g, (m) => m.toUpperCase())
    .replace(/\bH3\b/gi, 'H3')
    .replace(/\bGpt\b/gi, 'GPT')
    .replace(/\bTts\b/gi, 'TTS')
    .replace(/\bSfx\b/gi, 'SFX')
    .replace(/\bMagi\b/gi, 'MAGI')
    .trim();
}
