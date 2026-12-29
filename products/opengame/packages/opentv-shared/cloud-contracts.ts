import { hostedApiPrefix } from './api-prefix.ts';

export const cloudPrefix = hostedApiPrefix;
export const remoteMcpPath = cloudPrefix + '/mcp';
export const workspaceHeader = 'x-od-workspace-id';
export const smallUploadLimit = 20 * 1024 * 1024;

export interface InitUploadRequest {
  projectId?: string;
  sizeBytes: number;
  sha256?: string;
  filename?: string;
  mimeType?: string;
}

export function validUpload(input: InitUploadRequest) {
  return Number.isSafeInteger(input.sizeBytes) && input.sizeBytes > 0 &&
    (input.sha256 === undefined || (input.sizeBytes < smallUploadLimit && /^[a-f0-9]{64}$/.test(input.sha256)));
}

export interface WorkspaceActor {
  appUserId: string;
  workspaceId: string;
  workspaceType?: 'personal' | 'team';
  memberId: string;
  role: string;
  writable: boolean;
  displayName?: string;
  avatarUrl?: string | null;
}

export interface CloudCanvas {
  revision: string;
  graph: unknown;
  nodePositions: Record<string, { x: number; y: number }>;
}

export type JobStatus = 'queued' | 'submitting' | 'running' | 'succeeded' | 'failed'
  | 'cancelling' | 'cancelled' | 'skipped_upstream_failed';
