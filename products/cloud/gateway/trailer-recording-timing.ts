/** One timed step of a trailer recording, for worker-render's logs; `ms` is its wall-clock duration. */
export type TrailerRecordingPhase = { phase: string; ms: number } & Record<string, string | number | boolean>;
export type TrailerRecordingPhaseListener = (event: TrailerRecordingPhase) => void;

/**
 * Reports a recording step that started at `since` (a `performance.now()` reading) to `listener`, when there is one.
 * Timing is diagnostic: a listener that throws is ignored and never affects the recording.
 */
export function reportTrailerPhase(
  listener: TrailerRecordingPhaseListener | undefined,
  phase: string,
  since: number,
  details: Record<string, string | number | boolean> = {},
): void {
  if (!listener) return;
  try {
    listener({ ...details, phase, ms: Math.round(performance.now() - since) });
  } catch {
    // fail-open: timing is diagnostic only; a listener failure must never stop a recording.
  }
}

/** Times consecutive steps: each call reports the time since the previous call (or since creation). */
export function trailerPhaseClock(listener: TrailerRecordingPhaseListener | undefined) {
  let started = performance.now();
  return (phase: string, details?: Record<string, string | number | boolean>) => {
    reportTrailerPhase(listener, phase, started, details);
    started = performance.now();
  };
}

/** Collects one clip's step durations: `lap(name)` records the time since the previous lap under `name`. */
export function trailerClipTiming(clip: number, clipStarted: number) {
  const timing: Record<string, string | number | boolean> = { clip, setupMs: Math.round(performance.now() - clipStarted) };
  let mark = performance.now();
  return {
    timing,
    restart() { mark = performance.now(); },
    lap(name: string) { const now = performance.now(); timing[name] = Math.round(now - mark); mark = now; },
  };
}
