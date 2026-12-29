import type { IncomingMessage } from 'node:http';
import { AuthError, httpUrl, upstream } from './common.js';
import { createDesignAuthorize, validId, withAccessErrors } from './design-authorize.js';
import { context, type amr } from './identity.js';
import type { Session } from './session.js';
import type { AmrWorkspaceRole } from './design-auth-context.js';

export interface MemberChange {
  workspaceId: string;
  memberId: string;
  memberChange: 'removed' | 'updated';
  appUserId: string;
  ownerAppUserId?: string;
  ownerMemberId?: string;
}

export interface MemberOptions {
  /** A per-session user credential supplied by a trusted server adapter, never the browser or service key. */
  userAuthorization?: string;
  onMemberChange?: (event: MemberChange) => Promise<unknown>;
  fetcher?: typeof fetch;
}

interface MemberRequest extends MemberOptions {
  env: NodeJS.ProcessEnv;
  req: Pick<IncomingMessage, 'headers' | 'method'>;
  path: string;
  session: Pick<Session, 'appUserId' | 'authUserId'>;
  lookup: ReturnType<typeof amr>['lookup'];
  select: (workspaceId: string) => Promise<void>;
  body: () => Promise<Record<string, unknown>>;
}

const prefix = '/api/workspace/';
const rolePath = /^members\/([^/]+)\/role$/;
const removePath = /^members\/([^/]+)$/;

export function isMemberRoute(method: string | undefined, path: string) {
  if (!path.startsWith(prefix)) return false;
  const route = path.slice(prefix.length);
  switch (method) {
    case 'GET': return route === 'members' || route === 'members/console';
    case 'POST': return /^invite(?:\/(?:check|resend|revoke|accept))?$/.test(route);
    case 'PATCH': return rolePath.test(route);
    case 'DELETE': return removePath.test(route) && route !== 'members/console';
    default: return false;
  }
}

function consoleUrl(env: NodeJS.ProcessEnv, path: string) {
  if (!env.OPENDESIGN_CONSOLE_URL) throw new AuthError(503, 'AMR_CONSOLE_UNAVAILABLE');
  const base = httpUrl(env.OPENDESIGN_CONSOLE_URL);
  base.pathname = base.pathname.replace(/\/?$/, '/');
  return new URL(path, base);
}

function id(value: unknown) {
  if (!validId(value)) throw new AuthError(400, 'INVALID_ARGUMENT');
  return value;
}

function role(value: unknown) {
  if (value !== 'admin' && value !== 'member') throw new AuthError(400, 'INVALID_ROLE');
  return value;
}

function email(value: unknown) {
  if (typeof value !== 'string' || !/^[^\s@]+@[^\s@]+$/.test(value.trim())) throw new AuthError(400, 'INVALID_EMAIL');
  return value.trim();
}

function invalid(): never { throw new AuthError(502, 'INVALID_AMR_RESPONSE'); }

const inviteErrors = new Set(['invite_existing_member', 'invite_duplicate', 'invite_expired', 'invite_revoked',
  'invite_consumed', 'workspace_seat_limit_reached', 'workspace_member_permission_denied',
  'workspace_lifecycle_not_writable', 'workspace_forbidden', 'invite_not_found']);

async function userApi({ env, session, userAuthorization, fetcher }: MemberRequest) {
  if (!userAuthorization || !/^Bearer [^\s]+$/.test(userAuthorization)) {
    throw new AuthError(401, 'AMR_USER_AUTH_REQUIRED');
  }
  const origin = env.AMR_API_INTERNAL_URL || env.OPENDESIGN_API_URL;
  if (!origin) throw new AuthError(503, 'AMR_UNAVAILABLE');
  const base = httpUrl(origin);
  const authorization = userAuthorization;
  async function call(path: string, method = 'GET', body?: object, key?: string) {
    const res = await upstream(new URL('/api/v1/' + path, base), {
      method, cache: 'no-store',
      headers: { authorization, accept: 'application/json', ...(body && { 'content-type': 'application/json' }),
        ...(key && { 'Idempotency-Key': key }) },
      ...(body && { body: JSON.stringify(body) }),
    }, fetcher).catch(() => { throw new AuthError(502, 'AMR_UNAVAILABLE'); });
    const data = await res.json().catch(() => null);
    if (res.status === 401) throw new AuthError(401, 'AMR_USER_AUTH_REQUIRED');
    if (!res.ok) {
      const code = data?.code ?? data?.error;
      throw new AuthError(res.status >= 500 ? 502 : res.status, inviteErrors.has(code) ? code : 'AMR_REQUEST_FAILED');
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) invalid();
    return data as Record<string, unknown>;
  }
  const profile = await call('me');
  if (profile.id !== session.appUserId || (profile.authUserId !== undefined && profile.authUserId !== session.authUserId)) {
    throw new AuthError(403, 'ACCOUNT_MISMATCH');
  }
  return call;
}

function inviteResult(env: NodeJS.ProcessEnv, workspaceId: string, result: Record<string, unknown>) {
  if (result.workspaceId !== workspaceId || !validId(result.id)) invalid();
  const link = validId(result.token) && env.OPENDESIGN_CONSOLE_URL
    ? consoleUrl(env, 'workspace-invites/' + encodeURIComponent(result.token)).href : undefined;
  const status = result.deliveryStatus;
  if (status !== 'sent' && status !== 'pending' && status !== 'delivery_failed') invalid();
  return { inviteId: result.id, ok: status === 'sent', ...(link && { inviteUrl: link }),
    ...(status !== 'sent' && { error: status === 'pending' ? 'delivery_pending' : 'delivery_failed' }) };
}

async function accept(input: MemberRequest) {
  const { session, lookup, select } = input;
  const token = id((await input.body()).token);
  const call = await userApi(input);
  const accepted = await call('workspace-invites/' + encodeURIComponent(token) + '/accept', 'POST', {});
  const { workspaceId, workspaceMemberId } = accepted;
  if (!validId(workspaceId) || !validId(workspaceMemberId)) invalid();
  const current = await lookup(session.authUserId, workspaceId, false);
  if (!current || current.appUserId !== session.appUserId || current.authUserId !== session.authUserId ||
      current.workspace?.workspaceId !== workspaceId || current.workspace.workspaceMemberId !== workspaceMemberId ||
      ['deleted', 'deleting'].includes(current.workspace.lifecycleState)) throw new AuthError(403, 'WORKSPACE_FORBIDDEN');
  await select(workspaceId);
  return { activeWorkspaceId: workspaceId, workspaceMemberId, context: context(current, workspaceId), returnTo: '/' };
}

export async function handleMemberRoute(input: MemberRequest): Promise<object> {
  const { req, path, env, lookup, session } = input;
  if (!isMemberRoute(req.method, path)) throw new AuthError(404, 'NOT_FOUND');
  const route = path.slice(prefix.length);
  if (route === 'invite/accept') return accept(input);
  const workspaceId = id(req.headers['x-od-workspace-id']);
  const expectedMemberId = id(req.headers['x-od-workspace-member-id']);
  const current = await lookup(session.authUserId, workspaceId, false);
  const ws = current?.workspace;
  if (!current || !ws || current.appUserId !== session.appUserId || current.authUserId !== session.authUserId ||
      ws.workspaceId !== workspaceId || ws.workspaceMemberId !== expectedMemberId ||
      ['deleted', 'deleting'].includes(ws.lifecycleState)) throw new AuthError(403, 'WORKSPACE_FORBIDDEN');
  // The AMR console authenticates the browser independently. No Design credential travels in the URL.
  if (route === 'members/console') {
    const intent = req.headers['x-od-console-intent'];
    if (intent !== undefined && intent !== 'invite' && intent !== 'members') {
      throw new AuthError(400, 'INVALID_ARGUMENT');
    }
    const permissions = context(current, workspaceId)?.permissions;
    const manage = ws.workspaceType === 'team' && permissions?.canManageMembers;
    const invite = ws.lifecycleState === 'active' && permissions?.canInviteMembers;
    // Earlier clients open the shared team page without choosing a specific action.
    if ((!manage && !invite) || (intent === 'members' && !manage) || (intent === 'invite' && !invite)) {
      throw new AuthError(403, 'WORKSPACE_FORBIDDEN');
    }
    const target = consoleUrl(env, 'team');
    target.searchParams.set('workspaceId', workspaceId);
    if (intent === 'invite') target.searchParams.set('invite', 'auto');
    return { url: target.href };
  }
  const call = await userApi(input);
  const base = 'workspaces/' + encodeURIComponent(workspaceId) + '/';
  async function members() {
    const data = await call(base + 'members');
    if (data.workspaceId !== workspaceId || !Array.isArray(data.members)) invalid();
    const seen = new Set<string>();
    return data.members.map(row => {
      if (row?.workspaceId !== workspaceId || !validId(row.id) || seen.has(row.id) || !validId(row.appUserId) ||
          row.status !== 'active' || !['owner', 'admin', 'member'].includes(row.role) ||
          typeof row.displayLabel !== 'string') invalid();
      seen.add(row.id);
      return { memberId: row.id as string, appUserId: row.appUserId as string, role: row.role as AmrWorkspaceRole,
        displayName: (row.displayName || row.displayLabel) as string };
    });
  }
  if (route === 'members') {
    return { members: (await members()).map(({ memberId, role, displayName }) => ({ memberId, role, displayName })) };
  }
  let target: Awaited<ReturnType<typeof members>>[number] | undefined;
  const check = createDesignAuthorize({
    authUserId: session.authUserId, appUserId: session.appUserId, workspaceId,
    allows: op => op.workspaceId === workspaceId && /^(invite|member)\./.test(op.action),
  }, {
    async membership() {
      return { ...ws, appUserId: session.appUserId, membershipVersion: null,
        effectiveWriteAccess: ws.lifecycleState === 'locked' ? 'read_only' : ws.effectiveWriteAccess };
    },
    async preflight() { throw new AuthError(403, 'FORBIDDEN'); },
  }, {
    async project() { return null; }, async commentAuthor() { return null; },
    async memberRole(_, memberId) {
      target = (await members()).find(m => m.memberId === memberId);
      return target?.role ?? null;
    },
  });
  const authorize = withAccessErrors(check, e => new AuthError(e.status, e.code));
  const scope = { workspaceId, expectedMemberId };
  const body = req.method === 'DELETE' ? {} : await input.body();
  if (route === 'invite/check') {
    await authorize({ ...scope, action: 'invite.send', role: 'member' });
    const result = await call(base + 'invites/check', 'POST', { invitedEmail: email(body.email) });
    if (result.activePendingInvite === true && validId(result.inviteId)) {
      return { activePendingInvite: true, inviteId: result.inviteId, expiresAt: result.expiresAt };
    }
    if (result.activePendingInvite !== false) invalid();
    return { activePendingInvite: false, existingMember: result.existingMember === true };
  }
  if (route === 'invite') {
    if (!Array.isArray(body.invites) || !body.invites.length) throw new AuthError(400, 'INVALID_INVITES');
    const rows = body.invites.map(row => {
      const key = row?.idempotencyKey;
      if (key !== undefined && (typeof key !== 'string' || !/^[\x21-\x7e]{1,256}$/.test(key))) {
        throw new AuthError(400, 'INVALID_INVITE_KEY');
      }
      return { invitedEmail: email(row?.email), role: role(row?.role), key };
    });
    await authorize({ ...scope, action: 'invite.send', role: rows.some(row => row.role === 'admin') ? 'admin' : 'member' });
    const results = [];
    const seen = new Set<string>();
    let expired = false;
    for (const { invitedEmail, role, key } of rows) {
      const normalized = invitedEmail.toLowerCase();
      if (seen.has(normalized)) {
        results.push({ email: invitedEmail, ok: false, error: 'invite_duplicate' });
        continue;
      }
      seen.add(normalized);
      try {
        if (expired) throw new AuthError(401, 'AMR_USER_AUTH_REQUIRED');
        const data = await call(base + 'invites', 'POST', { invitedEmail, role }, key);
        results.push({ email: invitedEmail, ...inviteResult(env, workspaceId, data) });
      } catch (error) {
        if (!(error instanceof AuthError)) throw error;
        expired = error.status === 401;
        if (expired && !results.length) throw error;
        results.push({ email: invitedEmail, ok: false,
          error: expired ? 'no_session' : error.status >= 500 ? 'create_unreachable' : error.message });
      }
    }
    return { results };
  }
  if (route === 'invite/resend' || route === 'invite/revoke') {
    await authorize({ ...scope, action: 'invite.manage' });
    const inviteId = id(body.inviteId);
    const result = await call(base + 'invites/' + encodeURIComponent(inviteId) + route.slice(6), 'POST', {});
    if (route === 'invite/resend') {
      if (result.id !== inviteId) invalid();
      return inviteResult(env, workspaceId, result);
    }
    if (result.workspaceId !== workspaceId || result.inviteId !== inviteId || result.status !== 'revoked') invalid();
    return { ok: true, inviteId };
  }
  const remove = req.method === 'DELETE';
  const encoded = (remove ? removePath : rolePath).exec(route)?.[1];
  if (!encoded) throw new AuthError(400, 'INVALID_MEMBER');
  let memberId: string;
  try { memberId = id(decodeURIComponent(encoded)); } catch { throw new AuthError(400, 'INVALID_MEMBER'); }
  const nextRole = remove ? undefined : role(body.role);
  await authorize({ ...scope, action: remove ? 'member.remove' : 'member.changeRole', targetMemberId: memberId });
  if (!target) throw new AuthError(403, 'FORBIDDEN');
  const memberPath = base + 'members/' + encodeURIComponent(memberId);
  const result = remove ? await call(memberPath, 'DELETE') : await call(memberPath + '/role', 'PATCH', { role: nextRole });
  if (result.workspaceId !== workspaceId || result.id !== memberId || result.appUserId !== target.appUserId ||
      (remove ? result.status !== 'removed' : result.status !== 'active' || result.role !== nextRole)) invalid();
  if (input.onMemberChange) {
    const event: MemberChange = { workspaceId, memberId, appUserId: target.appUserId, memberChange: remove ? 'removed' : 'updated' };
    if (remove) {
      const live = await members().catch(() => []);
      const owners = live.filter(m => m.role === 'owner');
      if (owners.length === 1 && owners[0] && !live.some(m => m.memberId === memberId || m.appUserId === target?.appUserId)) {
        event.ownerMemberId = owners[0].memberId;
        event.ownerAppUserId = owners[0].appUserId;
      }
    }
    try {
      await input.onMemberChange(event);
    } catch {
      // AMR already committed the mutation. The caller must not replay it on a local follow-up failure.
      return { ok: true, memberId, ...(nextRole && { role: nextRole }), reconciliationRequired: true };
    }
  }
  return { ok: true, memberId, ...(nextRole && { role: nextRole }) };
}
