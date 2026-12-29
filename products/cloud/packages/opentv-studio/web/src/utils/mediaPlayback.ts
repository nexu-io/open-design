/**
 * Pure media playback time and scrubber step helpers (no DOM/React imports).
 */

export function clampMediaTime(time: number, duration?: number): number {
  if (!Number.isFinite(time) || time <= 0) return 0;
  if (typeof duration === 'number' && Number.isFinite(duration) && duration > 0) {
    return Math.min(time, duration);
  }
  return time;
}

export function computeScrubberStep(duration: number): number {
  if (!Number.isFinite(duration) || duration <= 0) return 0.01;
  return Math.max(0.001, Math.min(0.05, Number((duration / 200).toFixed(4))));
}

export function formatMediaTime(sec: number, duration?: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  if (typeof duration === 'number' && Number.isFinite(duration) && duration > 0 && duration < 1) {
    return `${clampMediaTime(sec, duration).toFixed(1)}s`;
  }
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}
