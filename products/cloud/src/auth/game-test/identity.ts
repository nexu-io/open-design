import { isCloudDataOwner } from '../../../shared/cloud-data-dir.ts';
import { AMR_WORKSPACE_ROLES, ROLE_RANK, WORKSPACE_ROLES } from '../../contracts/auth.ts';
import { mapAmrRoleToMotionRole, type AmrIdentityClient } from '../amr-identity.ts';
import { intersectScopesWithRole, type AuthStore } from '../store.ts';
import { Denied, type Claims } from './assertion.ts';

export async function authorizeGame(
  store: Pick<AuthStore, 'findUsersByAppUserId' | 'findWorkspaceByExternalId' | 'findMembership'>,
  amr: Pick<AmrIdentityClient, 'lookupIdentity'>,
  claims: Claims,
) {
  const { sub, wid } = claims;
  const users = await store.findUsersByAppUserId(sub, { limit: 2 });
  const user = users[0];
  if (users.length !== 1 || !user?.oidcSub?.trim() || user.appUserId !== sub) throw new Denied(403);
  const workspace = await store.findWorkspaceByExternalId(wid);
  if (workspace?.externalWorkspaceId !== wid) throw new Denied(403);
  const owner = { userId: user.id, workspaceId: workspace.id };
  if (!isCloudDataOwner(owner)) throw new Denied(403);
  const local = await store.findMembership(workspace.id, user.id);
  if (!local || local.user.id !== user.id || local.user.oidcSub !== user.oidcSub || local.user.appUserId !== sub ||
      local.workspace.id !== workspace.id || local.workspace.externalWorkspaceId !== wid ||
      !WORKSPACE_ROLES.includes(local.role)) throw new Denied(403);

  const lookup = await amr.lookupIdentity(user.oidcSub, { externalWorkspaceId: wid, bypassCache: true, strictGame: true });
  if (lookup.kind !== 'ok') throw new Denied(403);
  const live = lookup.data;
  const ws = live.workspace;
  if (live.active !== true || live.status !== 'active' || live.accessRevokedAt != null ||
      live.authUserId !== user.oidcSub || live.appUserId !== sub || ws?.workspaceId !== wid ||
      !ws.workspaceMemberId.trim() || !AMR_WORKSPACE_ROLES.includes(ws.role)) throw new Denied(403);
  if (ws.workspaceType !== 'personal' && ws.workspaceType !== 'team') throw new Denied(503);
  const role = [claims.role, local.role, mapAmrRoleToMotionRole(ws.role)]
    .reduce((a, b) => ROLE_RANK[a] < ROLE_RANK[b] ? a : b);
  const writable = ws.effectiveWriteAccess === 'writable';
  const scopes = intersectScopesWithRole(claims.scopes, writable ? role : 'viewer');
  return { owner, role, writable, scopes, accountId: sub, externalWorkspaceId: wid, workspaceType: ws.workspaceType };
}
