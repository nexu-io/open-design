import { contactPlan, readerWindows } from '../../workers/media/ffmpeg.ts';

export type SourceInfo = { width?: number; height?: number; duration?: number; hasAudio?: boolean };

export function timelineInstructions(durationSec: number, framesOnly: boolean, hasAudio: boolean) {
  return [
    'Use the selected source clock, independent of the target screenplay. Include numeric startSec and endSec for every beat.',
    'Cover 0 through ' + durationSec + ' seconds in order without overlap. Include the ending, pauses and significant transitions.',
    'Keep observations separate from inference. Mark gaps or uncertain identities explicitly. No replay tool is available in this pass.',
    framesOnly
      ? 'The JPEG is ordered row by row. frameTimes are approximate sample seconds, not scene boundaries. There is no audio. Quote only legible subtitles. Never invent dialogue, names or an ending.'
      : 'When given chapterWindows, add the respective start offset to local event times before merging overlaps.',
    !framesOnly && !hasAudio ? 'The source has no audio track.' : '',
  ].join(' ');
}

export function selection(source: SourceInfo, request: Record<string, unknown>, frameCount: number) {
  const { width, height, duration } = source;
  if (!duration || !Number.isFinite(duration)) throw new Error('INVALID_MEDIA');
  const startSec = Number(request.startSec ?? 0);
  const endSec = Math.min(Number(request.endSec ?? duration), duration);
  const durationSec = endSec - startSec;
  if (!(startSec >= 0 && durationSec > 0)) throw new Error('INVALID_MEDIA');
  const aspectRatio = width && height
    ? width > height * 1.15 ? '16:9' : height > width * 1.15 ? '9:16' : '1:1'
    : undefined;
  const plan = frameCount > 1 ? contactPlan(durationSec, frameCount) : undefined;
  return {
    startSec, endSec, durationSec, sourceDurationSec: duration, aspectRatio, hasAudio: !!source.hasAudio,
    columns: plan?.columns, frameTimes: plan?.frameTimes, windows: readerWindows(durationSec),
  } as const;
}

// Older readers sometimes supply only a display clock, including localized separators.
function seconds(raw: unknown) {
  if (typeof raw === 'number') return raw;
  if (typeof raw !== 'string') return NaN;
  const value = raw.trim().replace(/(?:s|秒)$/i, '').trim().replaceAll('：', ':');
  if (!/^(?:\d+:){0,2}\d+(?:\.\d+)?$/.test(value)) return NaN;
  return value.split(':').reduce((total, part, index) =>
    index && Number(part) >= 60 ? NaN : total * 60 + Number(part), 0);
}

function clock(value: number) {
  const ms = Math.round(value * 1000);
  const minutes = String(Math.floor(ms / 60000)).padStart(2, '0');
  const remainder = String(Math.floor(ms / 1000) % 60).padStart(2, '0');
  const fraction = String(ms % 1000).padStart(3, '0').replace(/0+$/, '');
  return minutes + ':' + remainder + (fraction ? '.' + fraction : '');
}

// Keep the reader's chronology. Never stretch a shortened story to fit the input.
export function checkedBeats(raw: unknown, duration: number) {
  const incomplete = () => new Error('INCOMPLETE_TIMELINE');
  if (!Array.isArray(raw) || !raw.length) throw incomplete();
  let through = 0;
  let missing = 0;
  const rounding = Math.min(1.1, duration / 10);
  const beats = raw.map((beat, i) => {
    if (!beat || typeof beat !== 'object' || Array.isArray(beat)) throw incomplete();
    const pair = typeof beat.timeRange === 'string' ? beat.timeRange.split(/[-–—~～至到]/) : [];
    const start = seconds(beat.startSec ?? pair[0]);
    const end = seconds(beat.endSec ?? (pair.length === 2 ? pair[1] : undefined));
    const gap = start - through;
    // Allow rounded clocks and small intentional pauses. A longer silent section
    // must be described as its own beat so that it is distinguishable from missing evidence.
    const maxGap = i === 0 ? rounding : Math.max(rounding, Math.min(8, duration * 0.05));
    if (!(start >= 0 && start < duration && end > start && end > through && end <= duration + rounding
      && gap >= -0.15 && gap <= maxGap)) throw incomplete();
    missing += Math.max(0, gap);
    through = Math.min(end, duration);
    return { ...beat, index: i + 1, startSec: start, endSec: through, durationSec: +(through - start).toFixed(3),
      timeRange: clock(start) + '–' + clock(through) };
  });
  const tail = duration - through;
  if (tail > rounding || missing + tail > duration / 10) throw incomplete();
  return beats;
}
