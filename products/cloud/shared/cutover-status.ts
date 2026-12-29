export const CUTOVER_PHASES = ['normal', 'announced', 'migrating', 'completed'] as const;
export type CutoverPhase = (typeof CUTOVER_PHASES)[number];

export type AppGeneration = 'openmotion' | 'opengame-cloud';

export interface CutoverStatusPayload {
  phase: CutoverPhase;
  generation: AppGeneration;
  scheduledStartAt: string | null;
  estimatedDurationMinutes: number;
  message: string | null;
  targetUrl: string | null;
  reloadJitterMaxSec: number;
}

export const CUTOVER_STATUS_PATH = '/api/cutover-status';
export const CUTOVER_GENERATION_HEADER = 'X-App-Generation';
export const CUTOVER_PHASE_HEADER = 'X-Cutover-Phase';
