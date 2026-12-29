import { subtitleInk } from '../../../../../packages/opentv-shared/editor-subtitle.ts';
import type { AspectRatio, EditorTimelineState } from '@shared/types';

export interface StitchOptions {
  nodeId?: string;
  clipPaths?: string[];
  audioPaths?: string[];
  aspectRatio?: AspectRatio;
  outputName?: string;
  downloadName?: string;
  subtitles?: Array<{ startSec: number; endSec: number; text: string }>;
  generateSrt?: boolean;
  burnSubtitles?: boolean;
  timeline?: EditorTimelineState;
  keepClipAudio?: boolean;
  resolution?: '720p' | '1080p';
  fps?: number;
}

// The cloud route validates cue styles before it reads any packaging fields.
// Keep editor-only style names in saved timelines and translate at the HTTP boundary.
const cloudStyles = { classic: 'default', cinema: 'cinematic', vivid: 'bold' } as const;

export function cloudStitchBody(options: StitchOptions = {}) {
  const { timeline } = options;
  if (!timeline) return options;
  const preset = timeline.defaultSubtitleStyle && cloudStyles[timeline.defaultSubtitleStyle];
  return {
    ...options,
    timeline: {
      ...timeline,
      defaultSubtitleStyle: preset ?? timeline.defaultSubtitleStyle,
      subtitles: timeline.subtitles.map(cue => ({
        ...cue,
        style: cue.style && (cloudStyles[cue.style] ?? cue.style),
        ...((cue.style ?? timeline.defaultSubtitleStyle) === 'vivid' && !cue.color && !timeline.packaging?.speakerStyles?.[cue.speaker?.trim() ?? '']?.color
          ? { color: subtitleInk.yellow } : {}),
      })),
    },
  };
}
