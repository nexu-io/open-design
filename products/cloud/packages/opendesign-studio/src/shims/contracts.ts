// Type-only contracts shared across the OpenDesign Cloud Studio surface.

export type JsonValue = string | number | boolean | null | JsonObject | JsonValue[];
export type JsonObject = { [key: string]: JsonValue };

export interface SessionAccount {
  signedIn: boolean;
  userId?: string;
  email?: string | null;
  displayName?: string | null;
  avatarUrl?: string | null;
}

export type WorkspaceType = 'personal' | 'team';
export type WorkspaceRole = 'owner' | 'admin' | 'member';
export type WorkspaceLifecycleState =
  | 'active'
  | 'billing_past_due'
  | 'locked'
  | 'frozen'
  | 'archived'
  | 'deleting'
  | 'deleted';
export type EffectiveWriteAccess = 'writable' | 'read_only' | 'unknown';

export interface WorkspaceCollabPermissions {
  canShareProjects: boolean;
  canWriteSyncedFiles: boolean;
  canManageMembers?: boolean;
  canManageBilling?: boolean;
  canInviteMembers?: boolean;
  canCreateTeamWorkspace?: boolean;
}

export interface WorkspaceCollabContext {
  authFlow?: 'browser_oidc' | string;
  workspaceId: string;
  workspaceName: string;
  workspaceType: WorkspaceType;
  workspaceMemberId: string;
  appUserId?: string | null;
  selfAvatarUrl?: string | null;
  role: WorkspaceRole;
  memberStatus: 'active' | 'invited' | 'removed' | 'disabled';
  lifecycleState: WorkspaceLifecycleState;
  billingState?: 'active' | 'past_due' | 'locked' | null;
  effectiveWriteAccess?: EffectiveWriteAccess;
  isDefault?: boolean;
  planTier?: string | null;
  billingUrl?: string | null;
  amrConsoleUrl?: string | null;
  workspaceSettingsUrl?: string | null;
  permissions: WorkspaceCollabPermissions;
  quotaStatus?: {
    frozen?: boolean;
    billingFrozen?: boolean;
    reason?: string | null;
  };
  teamCreationLimitReached?: boolean;
}

export interface WorkspaceDirectoryItem {
  workspaceId: string;
  workspaceName: string;
  workspaceType: WorkspaceType;
  workspaceMemberId: string;
  role: WorkspaceRole;
  memberStatus: 'active' | 'invited' | 'removed' | 'disabled';
  lifecycleState: WorkspaceLifecycleState;
  effectiveWriteAccess?: EffectiveWriteAccess;
  isDefault?: boolean;
  planTier?: string | null;
}

export interface WorkspaceDirectoryResponse {
  items: WorkspaceDirectoryItem[];
  activeWorkspaceId?: string | null;
  canCreateTeamWorkspace?: boolean;
  teamCreationLimitReached?: boolean;
  amrConsoleUrl?: string | null;
}

export interface WorkspaceActiveRequest {
  workspaceId: string;
  workspaceMemberId?: string;
}

export interface DesignActiveViewer {
  memberId: string;
  appUserId?: string | null;
  displayName?: string | null;
  avatarUrl?: string | null;
  role?: WorkspaceRole | null;
  filePath?: string | null;
  lastSeenAt?: string;
}

export interface CollabCloudMemberDirectoryEntry {
  memberId: string;
  userId?: string;
  displayName: string;
  name?: string | null;
  email?: string | null;
  avatarUrl?: string | null;
  role?: WorkspaceRole | null;
}

export type DesignMcpScope = 'project.read' | 'project.write';
export type DesignMcpScopes = readonly DesignMcpScope[];

export interface DesignMcpToken {
  credentialId: string;
  label?: string;
  scopes: DesignMcpScopes;
  projectId: string;
  createdAt: string;
  lastUsedAt?: string | null;
  expiresAt: string;
  revokedAt?: string | null;
}

export interface DesignMcpCreateTokenResponse {
  token: DesignMcpToken;
  bearer: string;
}

export interface DesignMcpListTokensResponse {
  tokens: DesignMcpToken[];
}

export interface DesignMcpRevokeTokenResponse {
  token: DesignMcpToken;
}

export interface DesignPilotRun {
  requestId: string;
  state: 'queued' | 'running' | 'completed' | 'cancelled' | 'failed';
  text?: string;
  error?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface DesignPilotStart {
  requestId: string;
  text: string;
}
