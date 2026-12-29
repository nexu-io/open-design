import { apiUrl } from '../../../../shared/api-paths';
import { gameFetch } from '../../gameHostBoundary/api';

export type GameLoadPhase =
  | 'idle'
  | 'cached'
  | 'downloading'
  | 'verifying'
  | 'extracting'
  | 'ready'
  | 'failed';

export interface GameLoadStatus {
  id: string;
  phase: GameLoadPhase;
  downloadedBytes: number;
  totalBytes: number;
  bytesPerSec: number;
  attempt: number;
  cached: boolean;
  error?: string;
}

/** Read current hosted bundle download/extraction progress without triggering a download. */
export async function fetchGameLoadStatus(id: string): Promise<GameLoadStatus | null> {
  if (!id) return null;
  try {
    const response = await gameFetch(apiUrl(`games/${encodeURIComponent(id)}/load-status`), {
      cache: 'no-store',
    });
    if (!response.ok) return null;
    const data = (await response.json()) as Partial<GameLoadStatus> | null;
    if (!data || typeof data.phase !== 'string') return null;
    return {
      id: typeof data.id === 'string' ? data.id : id,
      phase: data.phase,
      downloadedBytes: Number(data.downloadedBytes) || 0,
      totalBytes: Number(data.totalBytes) || 0,
      bytesPerSec: Number(data.bytesPerSec) || 0,
      attempt: Number(data.attempt) || 0,
      cached: Boolean(data.cached),
      ...(typeof data.error === 'string' ? { error: data.error } : {}),
    };
  } catch {
    // fail-open: progress is optional while the frame loads.
    return null;
  }
}

/** Abort and reset any in-progress or failed bundle download so a user retry starts clean. */
export async function resetGameLoad(id: string): Promise<void> {
  if (!id) return;
  try {
    await gameFetch(apiUrl(`games/${encodeURIComponent(id)}/load-reset`), { method: 'POST' });
  } catch {
    // fail-open: a local retry can proceed without a server reset.
  }
}
