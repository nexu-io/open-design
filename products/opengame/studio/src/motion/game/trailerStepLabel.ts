import type { GameTrailer } from '../../../../shared/game-contract';

const trailerSteps: Record<GameTrailer['status'], string> = {
  recording: 'Recording gameplay…', composing: 'Cutting the trailer…', rendering: 'Rendering video…', ready: 'Watch the trailer', failed: 'Make a trailer' };

/**
 * The message (an i18n key) and its values describing a trailer's step. While recording, a run that reports its clips
 * names the clip being recorded, such as “Recording gameplay (2/3)…”; an older run without clip counts keeps the plain step.
 */
export function trailerStepLabel(trailer: Pick<GameTrailer, 'status' | 'recordedClips' | 'totalClips'>): { message: string; values?: Record<string, number> } {
  const total = trailer.totalClips;
  if (trailer.status === 'recording' && typeof total === 'number' && total > 0) {
    const current = Math.min(total, Math.max(0, trailer.recordedClips ?? 0) + 1);
    return { message: 'Recording gameplay ({current}/{total})…', values: { current, total } };
  }
  return { message: trailerSteps[trailer.status] };
}
