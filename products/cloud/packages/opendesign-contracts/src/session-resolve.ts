/**
 * Contract 1: Internal Session Resolution (opendesign-api -> opengame-api).
 *
 * Endpoint: POST /api/internal/session/resolve
 * Workspace writeback: POST /api/internal/session/workspace
 * Auth header: x-internal-service-token (OPENGAME_SESSION_RESOLVE_TOKEN)
 *
 * Pure TypeScript types only — zero runtime code or DB definitions.
 */

export type OpenGameWorkspaceRole = 'owner' | 'admin' | 'member';
export type OpenGameWorkspaceType = 'personal' | 'team';
export type OpenGameWorkspaceLifecycleState =
  | 'active'
  | 'billing_past_due'
  | 'locked'
  | 'frozen'
  | 'archived'
  | 'deleted';
export type OpenGameWriteAccess = 'writable' | 'read_only';

export interface OpenGameResolvedWorkspace {
  workspaceId: string;
  workspaceName: string;
  workspaceType: OpenGameWorkspaceType;
  workspaceMemberId: string;
  role: OpenGameWorkspaceRole;
  lifecycleState: OpenGameWorkspaceLifecycleState;
  effectiveWriteAccess: OpenGameWriteAccess;
  isDefault: boolean;
  planTier: string | null;
}

export interface OpenGameSessionResolveRequest {
  /** Set only by the implicit browser GET /api/design/session. */
  allowPersonalRecovery?: boolean;
  cookie?: string;
  authorization?: string;
  workspaceId?: string;
}

export interface OpenGameSessionResolveResponse {
  authenticated: true;
  mode: 'oidc' | 'dev';
  authMethod?: 'session' | 'pat' | 'dev';
  scopes?: string[];
  sessionId: string;
  credentialRevision: string;
  user: {
    authUserId: string;
    appUserId: string;
    displayName: string;
    email: string | null;
    avatarUrl: string | null;
  };
  activeWorkspaceId: string;
  workspaces: OpenGameResolvedWorkspace[];
  canSwitchWorkspace: boolean;
  amrConsoleUrl: string | null;
}

export interface OpenGameWorkspaceSelectRequest {
  cookie?: string;
  authorization?: string;
  workspaceId: string;
}

export interface OpenGameWorkspaceSelectResponse {
  ok: true;
  activeWorkspaceId: string;
}
