import type { Context } from 'hono';
import {
  CUTOVER_GENERATION_HEADER,
  CUTOVER_PHASE_HEADER,
  type CutoverStatusPayload,
} from '../../shared/cutover-status.ts';

export const CUTOVER_NO_STORE = 'no-store, no-cache, must-revalidate';

/**
 * OpenGame (`cloud/main`) always advertises `phase: "completed"` and
 * `generation: "opengame-cloud"` on `/api/cutover-status` so any legacy
 * OpenMotion browser tab still open across the cutover immediately detects
 * completion and auto-refreshes into the new bundle.
 */
export function buildCompletedCutoverStatus(appPublicOrigin: string): CutoverStatusPayload {
  return {
    phase: 'completed',
    generation: 'opengame-cloud',
    scheduledStartAt: null,
    estimatedDurationMinutes: 0,
    message: null,
    targetUrl: appPublicOrigin,
    reloadJitterMaxSec: 10,
  };
}

export function respondCompletedCutoverStatus(c: Context, appPublicOrigin: string): Response {
  const status = buildCompletedCutoverStatus(appPublicOrigin);
  c.header('Cache-Control', CUTOVER_NO_STORE);
  c.header(CUTOVER_PHASE_HEADER, status.phase);
  c.header(CUTOVER_GENERATION_HEADER, status.generation);
  return c.json(status, 200);
}
