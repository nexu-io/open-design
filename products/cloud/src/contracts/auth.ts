import { CloudError } from './errors.ts';

export const WORKSPACE_ROLES = ['owner', 'admin', 'editor', 'viewer'] as const;
export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number];

export const AUTH_MODES = ['oidc', 'dev'] as const;
export type AuthMode = (typeof AUTH_MODES)[number];

export const AUTH_METHODS = [
  'session_cookie',
  'pat',
  'oauth_bearer',
  'oidc_jwt',
  'preview_token',
  'dev_bypass',
  'pilot_turn',
] as const;
export type AuthMethod = (typeof AUTH_METHODS)[number];

export const PAT_SCOPES = [
  'projects:read',
  'projects:write',
  'assets:read',
  'assets:write',
  'exports:write',
  'media:generate',
  'mcp:tools',
  'workspace:admin',
] as const;
export type PatScope = (typeof PAT_SCOPES)[number];

export const DEFAULT_PAT_SCOPES: readonly PatScope[] = [
  'projects:read',
  'projects:write',
  'assets:read',
  'assets:write',
  'exports:write',
  'media:generate',
  'mcp:tools',
] as const;

export const ROLE_RANK: Readonly<Record<WorkspaceRole, number>> = {
  viewer: 1,
  editor: 2,
  admin: 3,
  owner: 4,
};

export const AUTH_ENTRIES = ['web', 'mcp', 'api'] as const;
export type AuthEntry = (typeof AUTH_ENTRIES)[number];

export const AMR_WORKSPACE_ROLES = ['owner', 'admin', 'member'] as const;
export type AmrWorkspaceRole = (typeof AMR_WORKSPACE_ROLES)[number];

export const EFFECTIVE_WRITE_ACCESS_VALUES = ['writable', 'read_only', 'unknown'] as const;
export type EffectiveWriteAccess = (typeof EFFECTIVE_WRITE_ACCESS_VALUES)[number];

export type WriteAccessBlockedReason = 'workspace_read_only' | 'workspace_write_access_unknown';

export const WRITE_PAT_SCOPES: ReadonlySet<PatScope> = new Set<PatScope>([
  'projects:write',
  'assets:write',
  'exports:write',
  'media:generate',
  'workspace:admin',
]);

export interface AuthContext {
  readonly workspaceId: string;
  readonly userId: string;
  readonly role: WorkspaceRole;
  readonly scopes: readonly PatScope[];
  readonly authMode: AuthMode;
  readonly authMethod: AuthMethod;
  readonly externalWorkspaceId?: string | null;
  readonly workspaceType?: 'personal' | 'team';
  readonly authUserId?: string | null;
  readonly appUserId?: string | null;
  readonly clientId?: string | null;
  readonly clientName?: string | null;
  readonly entry?: AuthEntry;
  readonly amrWorkspaceMemberId?: string | null;
  readonly amrWorkspaceRole?: AmrWorkspaceRole | null;
  readonly amrWorkspaceLifecycleState?: string | null;
  readonly effectiveWriteAccess?: EffectiveWriteAccess;
  readonly writeAccessBlockedReason?: WriteAccessBlockedReason;
  readonly sessionId?: string;
  readonly tokenId?: string;
  readonly email?: string | null;
  readonly displayName?: string;
  readonly avatarUrl?: string | null;
  /** Set only for `pilot_turn`: the conversation and Pilot turn the per-turn MCP token was minted for. */
  readonly pilotTurn?: { readonly chatId: string; readonly turnId: string };
}

export function hasScope(ctx: Pick<AuthContext, 'scopes'>, required: PatScope): boolean {
  return ctx.scopes.includes('workspace:admin') || ctx.scopes.includes(required);
}

export function isWriteScope(scope: PatScope): boolean {
  return WRITE_PAT_SCOPES.has(scope);
}

export const WRITABLE_WORKSPACE_LIFECYCLES: ReadonlySet<string> = new Set([
  'active',
  'billing_past_due',
]);

export function isWorkspaceLifecycleWritable(lifecycleState: unknown): boolean {
  if (typeof lifecycleState !== 'string') return true;
  const normalized = lifecycleState.trim().toLowerCase();
  if (!normalized) return true;
  return WRITABLE_WORKSPACE_LIFECYCLES.has(normalized);
}

export function normalizeEffectiveWriteAccess(raw: unknown): EffectiveWriteAccess {
  if (raw === 'writable' || raw === 'read_only' || raw === 'unknown') {
    return raw;
  }
  return 'unknown';
}

/**
 * Single source of truth for resolving a workspace's effective write access from AMR metadata.
 * Non-writable lifecycle states (`locked`, `frozen`, `archived`, `deleting`, `deleted`, or any
 * unknown non-empty lifecycle) always fail closed to `read_only`, even if upstream reports `writable`.
 */
export function resolveEffectiveWriteAccess(
  rawEffectiveWriteAccess: unknown,
  lifecycleState?: unknown,
): EffectiveWriteAccess {
  if (!isWorkspaceLifecycleWritable(lifecycleState)) {
    return 'read_only';
  }
  return normalizeEffectiveWriteAccess(rawEffectiveWriteAccess);
}

export function isWorkspaceWritable(ctx: Pick<AuthContext, 'effectiveWriteAccess'>): boolean {
  return ctx.effectiveWriteAccess === undefined || ctx.effectiveWriteAccess === 'writable';
}

export function assertWorkspaceWritable(
  ctx: Pick<AuthContext, 'effectiveWriteAccess'>,
  message = 'Workspace is currently read-only and does not permit write operations.',
): void {
  if (!isWorkspaceWritable(ctx)) {
    throw new CloudError('FORBIDDEN', message, {
      status: 403,
      applied: false,
      details: { effectiveWriteAccess: ctx.effectiveWriteAccess },
    });
  }
}

/** Hosted Studio prepares the edited file locally. Headless integrations can send an intent. */
export function requireProgrammaticEdit(ctx: AuthContext): void {
  if (ctx.entry === 'web' || ctx.authMethod === 'session_cookie') {
    throw new CloudError('INVALID_ARGUMENT', 'Studio edits must submit prepared file changes to text-edits/batch.',
      { status: 400, applied: false });
  }
}

export function hasMinRole(ctx: Pick<AuthContext, 'role'>, minimum: WorkspaceRole): boolean {
  return ROLE_RANK[ctx.role] >= ROLE_RANK[minimum];
}

export function resolveAuthClientAppRaw(
  auth: Pick<AuthContext, 'clientId' | 'clientName'> | null | undefined,
  explicitClientName?: string | null,
): string | undefined {
  for (const candidate of [explicitClientName, auth?.clientName, auth?.clientId]) {
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim();
    }
  }
  return undefined;
}
