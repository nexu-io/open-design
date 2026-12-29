/**
 * Shared types for live Super Agent media task observation across cloud gateway,
 * Pilot event translation, and turn-scoped AMR observers (OPEND-7941).
 */

export type SuperAgentLiveMediaRemoteEndpoint = 'audio' | 'images' | 'videos' | '3d' | 'worlds';

export interface SuperAgentLiveMediaRemoteFields {
  /** Resolved model provider ID (e.g. `opendesign`, `account`, `fal`) for failure attribution. */
  provider?: string;
  /** Non-secret upstream AMR media task ID for read-only status observation. */
  remoteTaskId?: string;
  /** AMR media task endpoint family matching `remoteTaskId`. */
  remoteEndpoint?: SuperAgentLiveMediaRemoteEndpoint;
  /** Idempotent caller request ID used to correlate submitted jobs before settlement. */
  requestId?: string;
  /** Timestamp (ms) when the media task was accepted upstream (for grace-window timing and skew fallback). */
  acceptedAt?: number;
  /** Timestamp (ms) when upstream generation finished (succeeded/failed/cancelled), prior to workspace save. */
  remoteCompletedAt?: number;
}

export interface ObservedRemoteMediaTask {
  readonly remoteTaskId: string;
  readonly status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  readonly stage?: string;
  readonly progress?: number;
  readonly queueReason?: 'concurrency_limit' | 'server_busy';
  readonly retryAfterMs?: number;
  readonly createdAtMs?: number;
  readonly startedAtMs?: number;
  readonly completedAtMs?: number;
  readonly errorCode?: string;
  readonly errorMessage?: string;
  readonly retryable?: boolean;
}
