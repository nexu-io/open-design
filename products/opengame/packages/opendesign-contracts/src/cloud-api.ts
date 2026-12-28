/**
 * Pure type contracts shared between services/opendesign-api and external consumers.
 * Must NEVER contain runtime implementations, database schemas, or ORM definitions.
 */

export interface AppRuntimeCapabilities {
  slideRenderer: boolean;
}

export interface AppVersionInfo {
  version: string;
  channel: string;
  packaged: boolean;
  platform: string;
  arch: string;
  capabilities?: AppRuntimeCapabilities;
}

export interface AppVersionResponse {
  version: AppVersionInfo;
}

export type CollabMemberRole = 'owner' | 'admin' | 'member';

export interface DesignActiveViewer {
  memberId: string;
  displayName: string;
  role: CollabMemberRole;
  avatarUrl?: string | null;
  filePath?: string | null;
}

/** Design Cloud external MCP v1. All identities come from the authenticated server context. */
export type DesignMcpScopes = readonly ['project.read'] | readonly ['project.read', 'project.write'];

export interface DesignMcpToken {
  credentialId: string;
  projectId: string;
  workspaceId: string;
  scopes: DesignMcpScopes;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
}

export interface DesignMcpListTokensRequest {
  projectId: string;
}

export interface DesignMcpListTokensResponse {
  tokens: DesignMcpToken[];
}

export interface DesignMcpCreateTokenRequest extends DesignMcpListTokensRequest {
  scopes: DesignMcpScopes;
}

export interface DesignMcpCreateTokenResponse {
  token: DesignMcpToken;
  bearer: string;
}

export interface DesignMcpRevokeTokenRequest extends DesignMcpListTokensRequest {
  credentialId: string;
}

export interface DesignMcpRevokeTokenResponse {
  token: DesignMcpToken & { revokedAt: string };
}

export interface DesignMcpState {
  projectId: string;
  entryPath: string;
  headRevision: string;
  currentVersionId: string | null;
  versionCount: number;
}

export interface DesignMcpEntry {
  projectId: string;
  versionId: string;
  revision: string;
  path: string;
  content: string;
}

export interface DesignMcpWriteInput {
  requestId: string;
  expectedRevision: string;
  path: string;
  content: string;
}

export interface DesignMcpWriteResult {
  projectId: string;
  requestId: string;
  versionId: string;
  revision: string;
  idempotentReplay: boolean;
}

export interface DesignMcpTools {
  design_get_state: { input: Record<string, never>; output: DesignMcpState };
  design_read_entry: { input: Record<string, never>; output: DesignMcpEntry };
  design_write_entry: { input: DesignMcpWriteInput; output: DesignMcpWriteResult };
}

export type DesignMcpErrorCode =
  | 'INVALID_ARGUMENT'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'WORKSPACE_FORBIDDEN'
  | 'INSUFFICIENT_SCOPE'
  | 'PROJECT_NOT_FOUND'
  | 'VERSION_NOT_FOUND'
  | 'NOT_FOUND'
  | 'REVISION_CONFLICT'
  | 'REQUEST_CONFLICT'
  | 'RECONCILIATION_REQUIRED'
  | 'REVISION_GC_PURGED'
  | 'PAYLOAD_TOO_LARGE'
  | 'PROJECT_BUSY'
  | 'QUOTA_EXCEEDED'
  | 'AUTH_UNAVAILABLE'
  | 'SHELF_UNAVAILABLE'
  | 'SERVICE_UNAVAILABLE';

export interface DesignMcpFailure {
  error: {
    code: DesignMcpErrorCode;
    message: string;
    retryable: boolean;
    retryAfterMs?: number;
  };
}

export interface DesignPilotStart {
  requestId: string;
  text: string;
}

export interface DesignPilotRun {
  requestId: string;
  state: 'queued' | 'running' | 'completed' | 'cancelled' | 'failed';
  text?: string;
  reason?: 'quota_exceeded';
  revision?: string;
  versionId?: string;
  usage?: { input: number; output: number; total: number; cost: number };
}
