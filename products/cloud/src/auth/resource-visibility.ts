import {
  hasMinRole,
  isWorkspaceWritable,
  type AuthContext,
} from '../contracts/auth.ts';
import { CloudError } from '../contracts/errors.ts';

export const RESOURCE_VISIBILITIES = ['private', 'team'] as const;
export type ResourceVisibility = (typeof RESOURCE_VISIBILITIES)[number];

export interface WorkspaceResourceAccessTarget {
  readonly workspaceId: string;
  readonly ownerUserId?: string | null;
  readonly visibility?: ResourceVisibility | string | null;
}

export function isResourceVisibility(value: unknown): value is ResourceVisibility {
  return value === 'private' || value === 'team';
}

export function normalizeResourceVisibility(
  value: unknown,
  fallback: ResourceVisibility = 'team',
): ResourceVisibility {
  return isResourceVisibility(value) ? value : fallback;
}

/**
 * Default visibility when creating a new resource in a workspace:
 * - Personal workspaces always store resources as `private`.
 * - Team workspaces default to `team` (visible to all team members) until toggled to `private`.
 */
export function defaultVisibilityForWorkspace(
  workspaceType?: 'personal' | 'team' | null,
): ResourceVisibility {
  return workspaceType === 'team' ? 'team' : 'private';
}

/**
 * Validates and resolves an explicit or implicit visibility choice for a workspace.
 * Explicitly requesting `team` inside a personal workspace is rejected with 400.
 */
export function resolveVisibilityForWorkspace(
  requested: unknown,
  workspaceType?: 'personal' | 'team' | null,
): ResourceVisibility {
  if (requested === undefined || requested === null) {
    return defaultVisibilityForWorkspace(workspaceType);
  }
  if (!isResourceVisibility(requested)) {
    throw new CloudError('INVALID_ARGUMENT', "visibility must be 'private' or 'team'", {
      status: 400,
      applied: false,
    });
  }
  if (requested === 'team' && workspaceType !== 'team') {
    throw new CloudError(
      'INVALID_ARGUMENT',
      'Team visibility is only available inside a team workspace.',
      { status: 400, applied: false },
    );
  }
  return requested;
}

/**
 * Unified L1 visibility check shared across Motion, Game, Assets, and future studios:
 * - Must always belong to `ctx.workspaceId`.
 * - Personal workspace: accessible to the workspace session holder.
 * - Team workspace: visible when `visibility === 'team'` (or legacy unset) OR caller is `ownerUserId`.
 */
export function canReadWorkspaceResource(
  ctx: Pick<AuthContext, 'workspaceId' | 'userId' | 'workspaceType'>,
  resource: WorkspaceResourceAccessTarget,
): boolean {
  if (resource.workspaceId !== ctx.workspaceId) return false;
  if (ctx.workspaceType !== 'team') return true;
  if (resource.visibility === 'private') {
    return Boolean(resource.ownerUserId && resource.ownerUserId === ctx.userId);
  }
  return true;
}

/**
 * Unified L1 write check aligned with Design (`computeProjectCapabilities` / `design-authorize.ts`,
 * OPEND-8266 review #04):
 * - Requires read access, `editor`+ role, and a writable workspace.
 * - Inside a team workspace, mutating/deleting the original resource is owner-only whenever an
 *   explicit `ownerUserId` is recorded (teammates can still read, preview, download existing
 *   artifacts, comment, and duplicate/remix into their own owned copy).
 */
export function canWriteWorkspaceResource(
  ctx: Pick<AuthContext, 'workspaceId' | 'userId' | 'workspaceType' | 'role' | 'effectiveWriteAccess'>,
  resource: WorkspaceResourceAccessTarget,
): boolean {
  if (
    !canReadWorkspaceResource(ctx, resource) ||
    !hasMinRole(ctx, 'editor') ||
    !isWorkspaceWritable(ctx)
  ) {
    return false;
  }
  if (ctx.workspaceType === 'team') {
    if (resource.ownerUserId) return resource.ownerUserId === ctx.userId;
    return hasMinRole(ctx, 'admin');
  }
  return true;
}

/**
 * Unified L1 visibility-management check aligned with Design (OPEND-8266 review #04):
 * - Changing `visibility` in a team workspace is strictly owner-only (or workspace admin for
 *   legacy ownerless records awaiting backfill).
 */
export function canManageWorkspaceResourceVisibility(
  ctx: Pick<AuthContext, 'workspaceId' | 'userId' | 'workspaceType' | 'role' | 'effectiveWriteAccess'>,
  resource: WorkspaceResourceAccessTarget,
): boolean {
  if (
    !canReadWorkspaceResource(ctx, resource) ||
    !hasMinRole(ctx, 'editor') ||
    !isWorkspaceWritable(ctx)
  ) {
    return false;
  }
  if (ctx.workspaceType !== 'team') return false;
  if (resource.ownerUserId) {
    return resource.ownerUserId === ctx.userId;
  }
  return hasMinRole(ctx, 'admin');
}

/**
 * Unified team share/publication management check across Motion, Game, and Design
 * (OPEND-8964 / OPEND-8965):
 * - Always requires matching `workspaceId`.
 * - Project creator (`resource.ownerUserId === ctx.userId`) is always allowed.
 * - Inside a `team` workspace, a workspace `owner` or `admin` can also manage share/preview/publish
 *   on team-visible resources (`canReadWorkspaceResource`), while regular `editor`/`member`/`viewer`
 *   peers remain blocked (`403`).
 * - Outside a `team` workspace (personal workspace or unset), remains strictly owner-only.
 */
export function canManageWorkspaceResourceShare(
  ctx: Pick<AuthContext, 'workspaceId' | 'userId' | 'workspaceType' | 'role' | 'amrWorkspaceRole'>,
  resource: WorkspaceResourceAccessTarget,
): boolean {
  if (resource.workspaceId !== ctx.workspaceId) return false;
  if (resource.ownerUserId && resource.ownerUserId === ctx.userId) return true;
  if (ctx.workspaceType === 'team') {
    if (!canReadWorkspaceResource(ctx, resource)) return false;
    return (
      hasMinRole(ctx, 'admin') ||
      ctx.amrWorkspaceRole === 'owner' ||
      ctx.amrWorkspaceRole === 'admin'
    );
  }
  return false;
}
