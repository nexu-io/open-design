import { AuthError, httpUrl, required, upstream } from './common.js';

interface Entry {
  workspaceId: string;
  workspaceName: string;
  workspaceType: 'personal' | 'team';
  role: 'owner' | 'admin' | 'member';
  lifecycleState: 'active' | 'billing_past_due' | 'locked' | 'deleting' | 'deleted';
}
interface Workspace extends Entry {
  workspaceMemberId: string;
  effectiveWriteAccess: 'writable' | 'read_only' | 'unknown';
}
export interface Identity {
  authUserId: string;
  appUserId: string;
  email: string;
  name: string | null;
  image: string | null;
  workspace: Workspace | null;
  workspaces: Entry[];
}

function validId(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim() && value !== '.' && value !== '..';
}

function entry(row: Entry): Entry {
  const { workspaceId, workspaceName, workspaceType, role, lifecycleState } = row;
  if (!validId(workspaceId) || typeof workspaceName !== 'string' ||
      !['personal', 'team'].includes(workspaceType) || !['owner', 'admin', 'member'].includes(role) ||
      !['active', 'billing_past_due', 'locked', 'deleting', 'deleted'].includes(lifecycleState)) {
    throw new AuthError(502, 'INVALID_AMR_WORKSPACE');
  }
  return { workspaceId, workspaceName, workspaceType, role, lifecycleState };
}

export function amr(env: NodeJS.ProcessEnv, fetcher?: typeof fetch) {
  const base = httpUrl(required(env.AMR_API_INTERNAL_URL || env.OPENDESIGN_API_URL, 'AMR API URL'));
  const token = required(env.OPENDESIGN_INTERNAL_API_TOKEN || env.OPENDESIGN_S2S_API_KEY, 'AMR internal token');
  async function lookup(sub: string, workspaceId?: string | null, includeWorkspaces = true): Promise<Identity | null> {
    if (!validId(sub)) throw new AuthError(400, 'INVALID_SUBJECT');
    const url = new URL('/api/internal/identity/' + encodeURIComponent(sub), base);
    if (workspaceId) url.searchParams.set('workspaceId', workspaceId);
    if (!includeWorkspaces) url.searchParams.set('includeWorkspaces', 'false');
    const response = await upstream(url, { headers: { Accept: 'application/json', 'x-internal-token': token } }, fetcher);
    if (response.status === 404) {
      if ((await response.json()).error === 'user_not_found') return null;
      throw new AuthError(403, 'WORKSPACE_FORBIDDEN');
    }
    if (!response.ok) throw new AuthError(502, 'AMR_UNAVAILABLE');
    const data = await response.json();
    if (data.active === false || data.accessRevokedAt) return null;
    if (data.active !== true || data.authUserId !== sub || !validId(data.appUserId) ||
        !Array.isArray(data.workspaces) || (data.status && data.status !== 'active')) {
      throw new AuthError(502, 'INVALID_AMR_IDENTITY');
    }
    const w = data.workspace;
    if (workspaceId && w?.workspaceId !== workspaceId) throw new AuthError(403, 'WORKSPACE_FORBIDDEN');
    if (w !== null && (!validId(w?.workspaceMemberId) ||
        !['writable', 'read_only', 'unknown'].includes(w.effectiveWriteAccess))) {
      throw new AuthError(502, 'INVALID_AMR_WORKSPACE');
    }
    return {
      authUserId: sub, appUserId: data.appUserId, email: data.email ?? '',
      name: data.name ?? null, image: data.image ?? null,
      workspace: w && { ...entry(w), workspaceMemberId: w.workspaceMemberId, effectiveWriteAccess: w.effectiveWriteAccess },
      workspaces: data.workspaces.map(entry),
    };
  }

  // Only cache the supplementary member ID. Recheck account and directory on every request.
  const members = new Map<string, { id: string; expires: number }>();
  async function directory(identity: Identity, refresh: boolean) {
    const { authUserId, appUserId, workspace, workspaces } = identity;
    async function resolve(row: Entry) {
      if (row.workspaceId === workspace?.workspaceId) return workspace.workspaceMemberId;
      const key = JSON.stringify([authUserId, appUserId, row.workspaceId]);
      const cached = members.get(key);
      if (!refresh && cached && cached.expires > Date.now()) return cached.id;
      const exact = await lookup(authUserId, row.workspaceId, false);
      if (!exact || exact.appUserId !== appUserId || !exact.workspace) throw new AuthError(401, 'UNAUTHORIZED');
      const id = exact.workspace.workspaceMemberId;
      if (members.size >= 4096) members.delete(members.keys().next().value!);
      members.set(key, { id, expires: Date.now() + 15_000 });
      return id;
    }
    const items = workspaces.map(row => ({ ...row, memberStatus: 'active', workspaceMemberId: '' }));
    const pending = items.values();
    async function worker() {
      for (const item of pending) item.workspaceMemberId = await resolve(item);
    }
    await Promise.all(Array.from({ length: Math.min(4, items.length) }, worker));
    return items;
  }
  return { lookup, directory };
}

export function context(identity: Identity, lastActiveWorkspaceId: string | null) {
  const w = identity.workspace;
  if (!w) return null;
  const { lifecycleState, role, workspaceId, workspaceName } = w;
  const readable = lifecycleState !== 'deleted';
  const writable = (lifecycleState === 'active' || lifecycleState === 'billing_past_due') && w.effectiveWriteAccess === 'writable';
  const owner = role === 'owner';
  const manage = writable && (owner || role === 'admin');
  const billingState = lifecycleState === 'billing_past_due' ? 'past_due'
    : lifecycleState === 'locked' ? 'locked' : lifecycleState === 'active' ? 'active' : 'inactive';
  return {
    ...entry(w), authFlow: 'browser_oidc', workspaceMemberId: w.workspaceMemberId, memberStatus: 'active',
    billingState, planId: null, providerMode: 'platform_credits',
    // Contract sentinel for unknown seat capacity.
    seatSummary: { seatLimit: 0, usedSeats: 0, availableSeats: 0, isSeatFull: false },
    permissions: {
      canManageMembers: manage, canManageBilling: readable && owner,
      canInviteMembers: writable, canManageAutoRecharge: writable && owner,
      canShareProjects: writable, canWriteSyncedFiles: writable,
      canViewWorkspaceSettings: readable, canManageSharedResources: manage,
    },
    displayName: identity.name || identity.email, avatarUrl: identity.image,
    lastActiveWorkspaceId: lastActiveWorkspaceId ?? workspaceId,
    ...(w.workspaceType === 'team' && { teamId: workspaceId, teamName: workspaceName }),
  };
}
