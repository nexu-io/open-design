import type { VideoSpec } from '../../../../packages/opentv-shared/workflow-scope.ts';
import type { BeforeVideoDispatch, VideoQueueStateEvent, VideoReceipt } from './opendesign.ts';
import type { OpenDesignVideoQueue } from './opendesign-video-queue.ts';

export interface OpenDesignVideoOptions {
  beforeDispatch?: BeforeVideoDispatch;
  onDispatchRejected?: () => void;
  onTerminalError?: (error: unknown) => void;
  onQueueState?: (state: VideoQueueStateEvent) => Promise<void> | void;
  onReceipt?: (receipt: VideoReceipt, spec: Partial<VideoSpec>) => Promise<void>;
  recoverableOrder?: boolean; // Only persisted receipts with account identity support recovery.
  onProgress?: (progress: number, message?: string) => void;
  model: string;
  mode?: string;
  prompt: string;
  image?: string | Buffer;
  lastImage?: string | Buffer;
  referenceImages?: Array<string | Buffer>;
  video?: string | Buffer;
  duration?: number;
  resolution?: string;
  aspectRatio?: string;
  generateAudio?: boolean;
  idempotencyKey?: string;
  workspaceId?: string;
  workspaceByUser?: Record<string, string>;
  queueTicket?: number;
  queueMaxConcurrency?: number;
  queueAbortSignal?: AbortSignal;
  onQueueEntered?: () => void;
  videoQueue?: OpenDesignVideoQueue;
  signal?: AbortSignal;
}
