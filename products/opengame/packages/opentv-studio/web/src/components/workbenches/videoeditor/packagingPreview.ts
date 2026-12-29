import type { EditorTimelineState, EditorSubtitleItem, EditorPackaging } from '@shared/types';

// Card timing belongs to the video track, even when audio or captions run longer.
export function cardWindows({ clips, packaging }: EditorTimelineState) {
  const videos = clips.filter(c => c.track === 'video' && !c.muted).sort((a, b) => a.startSec - b.startSec);
  const end = videos.reduce((duration, clip, index) => {
    const overlap = index && clip.transitionIn && clip.transitionIn !== 'none'
      ? Math.min(Math.max(0.1, clip.transitionDurationSec ?? 0.5), Math.max(0.1, Math.min(2, duration * 0.45, clip.durationSec * 0.45)))
      : 0;
    return duration + clip.durationSec - overlap;
  }, 0);
  const title = packaging?.titleCard;
  const ending = packaging?.endingCard;
  const start = Math.max(0, title?.startSec ?? 0);
  return {
    title: { start, end: Math.min(end, start + Math.max(0.5, title?.durationSec ?? 2.6)) },
    ending: { start: Math.max(0, end - Math.max(0.5, ending?.durationSec ?? 2.8)), end },
  };
}

export function speakerAppearance(cue: EditorSubtitleItem, packaging?: EditorPackaging) {
  const shared = cue.speaker ? packaging?.speakerStyles?.[cue.speaker.trim()] : undefined;
  const color = (cue.color ?? shared?.color ?? '').trim().replace(/^#/, '');
  return {
    tag: (cue.tag ?? shared?.tag ?? '').trim(),
    color: /^[a-f\d]{6}$/i.test(color) ? '#' + color : undefined,
  };
}

export function cardOpacity(time: number, window: { start: number; end: number }, ending = false) {
  const { start, end } = window;
  if (time < start || time >= end) return 0;
  return Math.min(1, (time - start) / (ending ? 0.45 : 0.35), (end - time) / (ending ? 0.55 : 0.4));
}
