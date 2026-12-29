import RiFilmLine from 'open-design-ui/icons/film-line';
import RiHdLine from 'open-design-ui/icons/hd-line';
import RiImageEditLine from 'open-design-ui/icons/image-edit-line';
import RiImageLine from 'open-design-ui/icons/image-line';
import RiMegaphoneLine from 'open-design-ui/icons/megaphone-line';
import RiMicLine from 'open-design-ui/icons/mic-line';
import RiMusic2Line from 'open-design-ui/icons/music-2-line';
import RiRhythmLine from 'open-design-ui/icons/rhythm-line';
import RiSparkling2Line from 'open-design-ui/icons/sparkling-2-line';
import RiText from 'open-design-ui/icons/text';
import RiVideoLine from 'open-design-ui/icons/video-line';
import { VideoExtendIcon } from '@/components/common/ToolIcons';
import type { NormalizedAudioMode, NormalizedImageMode, NormalizedVideoMode } from '@shared/node-validation';
import { LipSyncIcon } from '@/components/common/LipSyncIcon';

export type GenerationMode = NormalizedVideoMode | NormalizedImageMode | NormalizedAudioMode | 'chat' | 'director';

const modeIcons = {
  'text-to-video': RiText,
  'image-to-video': RiImageLine,
  'first-last-frame': RiFilmLine,
  'reference-to-video': RiSparkling2Line,
  'video-to-video': RiVideoLine,
  'video-extend': VideoExtendIcon,
  lipsync: LipSyncIcon,
  upscale: RiHdLine,
  'text-to-image': RiText,
  'image-to-image': RiImageEditLine,
  'text-to-speech': RiMicLine,
  'text-to-music': RiMusic2Line,
  'text-to-sfx': RiRhythmLine,
  chat: RiText,
  director: RiMegaphoneLine,
} satisfies Record<GenerationMode, React.ComponentType<{ size: number }>>;

export function GenerationModeIcon({ mode, size = 13 }: { mode: GenerationMode; size?: number }) {
  const Icon = modeIcons[mode];
  return <Icon size={size} aria-hidden="true" />;
}
