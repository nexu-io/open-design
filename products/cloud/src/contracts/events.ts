import type { OrderedEditEvent } from '../../shared/ordered-edit-event.ts';

export type EventBusListener = (payload: unknown, channel: string) => void;

export interface EventBus {
  publish(channel: string, payload: unknown): Promise<number>;
  /** Aborting releases this subscription even while its acknowledgement is pending. */
  subscribe(channel: string, listener: EventBusListener, options?: { signal?: AbortSignal }): Promise<() => Promise<void>>;
}

export type ProjectEvent =
  | {
      type: 'file-change' | 'files-changed';
      workspaceId: string;
      projectId: string;
      revision: string;
      versionId?: string;
      paths: string[];
      ordered?: OrderedEditEvent;
      /** Exact ETags of changed HTML files. A null value means the path was deleted. */
      fileVersions?: Record<string, string | null>;
      /** 12-char sha256 prefix of `index.html`'s `<head>` when `index.html` changed. */
      indexHeadHash?: string;
      /** Legacy deletion sentinel for commits containing only removals. */
      version?: string;
      writeToken?: string;
      affectsPreview?: boolean;
      fileTreeChanged?: boolean;
      affectedCompositions?: string[];
      ts: number;
    }
  | {
      type: 'history-changed';
      includedInOrderedEdit?: boolean;
      writeToken?: string;
      workspaceId: string;
      projectId: string;
      revision: string;
      versionId?: string;
      historySeq: number;
      ts: number;
    }
  | {
      type: 'render-updated';
      workspaceId: string;
      projectId: string;
      jobId: string;
      state: string;
      progress: number;
      stage?: string;
      ts: number;
    }
  | {
      type: 'media-derived-ready';
      workspaceId: string;
      projectId: string;
      sha256: string;
      kind: 'thumbnail' | 'sprite' | 'waveform' | 'proxy' | 'metadata';
      status: 'ready' | 'failed';
      path?: string;
      ts: number;
    }
  | {
      type: 'media-ingest-status';
      workspaceId: string;
      projectId: string;
      ticketId?: string;
      jobId?: string;
      filename: string;
      targetPath?: string;
      bytes?: number;
      source: 'mcp_upload' | 'mcp_url' | 'web_upload';
      state: 'waiting_upload' | 'processing' | 'completed' | 'failed';
      stage?: string;
      progress?: number;
      error?: string;
      expiresAt?: string;
      ts: number;
    };

export interface JobProgressEvent {
  jobId: string;
  workspaceId: string;
  projectId?: string | null;
  kind: string;
  state: 'queued' | 'running' | 'cancelling' | 'completed' | 'failed' | 'cancelled';
  stage?: string;
  progress: number;
  queueReason?: 'concurrency_limit' | 'server_busy';
  nextAttemptAt?: number;
  errorCode?: string;
  errorMessage?: string;
  remoteTerminal?: boolean;
  resultJson?: Record<string, unknown>;
  ts: number;
}

export interface JobCancelEvent {
  jobId: string;
  workspaceId: string;
  requestedAt: number;
  cancelReason?: 'user_cancelled' | 'system_timeout' | 'page_unload' | 'system_cancelled';
}

export interface SelectionEvent {
  workspaceId: string;
  projectId: string;
  compositionId?: string;
  elementIds: string[];
  senderId?: string;
  ts: number;
}

export interface McpSessionEvent {
  workspaceId: string;
  sessionId: string;
  event: string;
  data: unknown;
  ts: number;
}

export interface RenderWorkerHealth {
  workerId: string;
  ffmpeg: boolean;
  ffprobe: boolean;
  chromium: boolean;
  concurrency: number;
  activeJobs: number;
  draining?: boolean;
  updatedAt: number;
}
