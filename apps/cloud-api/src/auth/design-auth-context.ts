export type AmrWorkspaceRole = 'owner' | 'admin' | 'member';
export type EffectiveWriteAccess = 'writable' | 'read_only' | 'unknown';

/** Contract A v1. All identity fields use canonical AMR IDs, never local projection IDs. */
export interface DesignAuthContext {
  readonly appUserId: string;
  readonly workspaceId: string;
  readonly workspaceMemberId: string;
  readonly workspaceType: 'personal' | 'team';
  readonly role: AmrWorkspaceRole;
  readonly effectiveWriteAccess: EffectiveWriteAccess;
  /** Opaque invalidation marker. Null requires a fresh authority check. */
  readonly membershipVersion: string | null;
}

export type DesignOperation =
  | { action: 'workspace.read' | 'project.create' | 'invite.manage' | 'billing.manage' }
  | { action: 'invite.send'; role: 'member' | 'admin' }
  | { action: 'member.remove' | 'member.changeRole'; targetMemberId: string }
  | { action: 'project.read' | 'project.preview' | 'project.export' | 'project.comment'
      | 'project.write' | 'project.publish' | 'project.restoreVersion'; projectId: string }
  | { action: 'comment.manage'; projectId: string; commentId: string }
  | { action: 'project.fork' | 'project.move'; projectId: string; destinationWorkspaceId: string }
  | { action: 'pilot.start' | 'media.generate'; projectId: string | null; requestId: string };

export type DesignAccessRequest = Readonly<DesignOperation & {
  workspaceId: string;
  /** Bind continuations to the original membership, even across removal and rejoin. */
  expectedMemberId?: string;
}>;

export interface DesignBillingScope {
  readonly appUserId: string;
  readonly workspaceId: string;
  readonly workspaceMemberId: string;
  readonly requestId: string;
}

/** A decision covers only this operation, at this point in time. */
export interface DesignAccessGrant {
  readonly context: DesignAuthContext;
  readonly request: DesignAccessRequest;
  readonly destination: DesignAuthContext | null;
  readonly billing: DesignBillingScope | null;
}

/** Bound to one authenticated principal. Reject before any side effect. */
export type AuthorizeDesign = (request: DesignAccessRequest) => Promise<DesignAccessGrant>;
