import { createBilling } from './billing.js';
import { isMemberRoute, handleMemberRoute, type MemberOptions } from './members.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { AuthError, httpUrl, required } from './common.js';
import { amr, context, type Identity } from './identity.js';
import { oidc } from './oidc.js';
import { postgresSessions, sessionTtl, type Session } from './session.js';
import { txTtl } from './transactions.js';

function cookie(req: IncomingMessage, name: string) {
  return req.headers.cookie?.split(';').map(part => part.trim())
    .find(part => part.startsWith(name + '='))?.slice(name.length + 1);
}

function checkOrigin(req: IncomingMessage, origin: string) {
  const { origin: source, referer } = req.headers;
  if ((source !== undefined && source !== origin) ||
      (referer !== undefined && (!URL.canParse(referer) || new URL(referer).origin !== origin))) {
    throw new AuthError(403, 'INVALID_ORIGIN');
  }
}

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  let text = '';
  req.setEncoding('utf8');
  for await (const chunk of req) {
    text += chunk;
    if (text.length > 8192) throw new AuthError(413, 'BODY_TOO_LARGE');
  }
  try {
    const value = text ? JSON.parse(text) : {};
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  throw new AuthError(400, 'INVALID_BODY');
}

const vela = '/api/integrations/vela';
const browser = { authFlow: 'browser_oidc', loginUrl: '/auth/login' };
const reads = new Set(['/auth/me', '/auth/session', vela + '/status',
  '/api/workspace/context', '/api/workspace/directory']);

const billingPaths = new Set([vela + '/wallet', '/api/workspace/billing',
  '/api/workspace/billing/preflight', '/api/workspace/billing/request-concurrency']);

export type BrowserWorkspaceLookup = (workspaceId: string) => Promise<Identity>;

export function authRoutes(env: NodeJS.ProcessEnv, sessions = postgresSessions(env),
  memberOptions: Pick<MemberOptions, 'onMemberChange' | 'fetcher'> & {
    pilotEnabled?: boolean;
    resolveUserAuthorization?: (session: Readonly<Session>) => Promise<string | undefined>;
  } = {}) {
  const origin = httpUrl(required(env.APP_PUBLIC_ORIGIN, 'APP_PUBLIC_ORIGIN')).origin;
  const consoleBase = env.OPENDESIGN_CONSOLE_URL ? httpUrl(env.OPENDESIGN_CONSOLE_URL) : undefined;
  const consoleOrigin = consoleBase?.origin;
  function browserContext(current: Identity, active: string | null) {
    const value = context(current, active);
    if (!value || !consoleBase) return value;
    const url = new URL(consoleBase.href);
    url.pathname = url.pathname.replace(/\/?$/, '/settings');
    url.search = new URLSearchParams({ workspaceId: value.workspaceId }).toString();
    url.hash = '';
    return { ...value, workspaceSettingsUrl: url.href };
  }
  const afterLogout = env.OIDC_POST_LOGOUT_REDIRECT_URI || '/';
  const provider = oidc(env);
  const readBilling = createBilling(env, memberOptions.fetcher);
  const identity = amr(env, memberOptions.fetcher);
  const secure = origin.startsWith('https:') ? '; Secure' : '';

  async function readSession(token: string | undefined) {
    return token && /^[\w-]{43}$/.test(token) ? await sessions.read(token) : null;
  }

  // Keep the host-only cookie local. Check canonical AMR membership for both ends of a fork.
  async function browserWorkspace(req: IncomingMessage): Promise<BrowserWorkspaceLookup | undefined> {
    const token = cookie(req, 'od_session');
    if (token === undefined) return undefined;
    if (req.method !== 'GET' && req.method !== 'HEAD') checkOrigin(req, origin);
    const session = await readSession(token);
    if (!session) throw new AuthError(401, 'UNAUTHORIZED');
    let resolved = false;
    const resolve = async (workspaceId?: string) => {
      if (resolved) {
        const live = await readSession(token);
        if (!live || live.id !== session.id || live.credentialRevision !== session.credentialRevision) {
          throw new AuthError(401, 'UNAUTHORIZED');
        }
      }
      resolved = true;
      const current = await identity.lookup(session.authUserId, workspaceId, false);
      if (!current || current.appUserId !== session.appUserId) {
        await sessions.revoke(session.id);
        throw new AuthError(401, 'UNAUTHORIZED');
      }
      return current;
    };
    // Establish account validity even on catalog routes. Never reuse a membership after a lock wait.
    const reqPath = req.url?.split('?', 1)[0] ?? '';
    if (reqPath === '/api/design/templates' || reqPath.startsWith('/api/design/templates/')
      || reqPath === '/api/design/design-systems' || reqPath.startsWith('/api/design/design-systems/')) {
      await resolve();
    }
    return resolve;
  }

  // Repair only an implicit, revoked OD selection. A caller-supplied workspace or
  // member is an authorization boundary and must never fall back to another one.
  async function lookupSession(session: Session, target: string | null | undefined,
    includeWorkspaces: boolean, recover: boolean) {
    try {
      return await identity.lookup(session.authUserId, target, includeWorkspaces);
    } catch (error) {
      if (!recover || !target || !(error instanceof AuthError) || error.message !== 'WORKSPACE_FORBIDDEN') throw error;
      const account = await identity.lookup(session.authUserId);
      if (!account || account.appUserId !== session.appUserId) return null;
      if (account.workspaces.some(row => row.workspaceId === target)) throw error;
      const personal = account.workspaces.find(row => row.workspaceType === 'personal' && row.lifecycleState === 'active');
      if (!personal) throw error;
      const current = account.workspace?.workspaceId === personal.workspaceId
        ? account : await identity.lookup(session.authUserId, personal.workspaceId);
      if (!current || current.appUserId !== session.appUserId) return null;
      if (current.workspace?.workspaceType !== 'personal' || current.workspace.lifecycleState !== 'active') throw error;
      // A concurrent explicit selection by another tab wins over recovery.
      await sessions.select(session.id, personal.workspaceId, target);
      session.activeWorkspaceId = personal.workspaceId;
      return current;
    }
  }

  async function handle(req: IncomingMessage, res: ServerResponse, path: string,
    send: (status: number, value: object) => void) {
    const get = req.method === 'GET';
    const post = req.method === 'POST';
    const params = new URL(req.url!, origin).searchParams;
    const redirect = (location: string) => {
      res.writeHead(302, { Location: location });
      res.end();
    };
    const setCookie = (name: string, value: string, scope: string, ttl: number) => {
      res.appendHeader('Set-Cookie', `${name}=${value}; Path=${scope}; HttpOnly; SameSite=Lax; Max-Age=${ttl}${secure}`);
    };
    if (get && path === '/auth/login') {
      const login = await provider.login(params.get('returnTo'));
      setCookie('od_oidc_tx', login.txSecret, '/auth', txTtl);
      return redirect(login.location);
    }
    if (get && path === '/auth/callback') {
      setCookie('od_oidc_tx', '', '/auth', 0);
      if (params.has('error')) return redirect('/?authError=' + encodeURIComponent(params.get('error')!));
      const { sub, returnTo } = await provider.callback(params, cookie(req, 'od_oidc_tx'));
      const user = await identity.lookup(sub);
      if (!user) throw new AuthError(403, 'ACCOUNT_INACTIVE');
      setCookie('od_session', await sessions.create(user), '/', sessionTtl);
      return redirect(returnTo);
    }
    if (post && path === vela + '/login') return send(200, { ok: true, ...browser });
    if (post && path === vela + '/login/cancel') return send(200, { canceled: true, pids: [] });
    if (get && billingPaths.has(path)) {
      const session = await readSession(cookie(req, 'od_session'));
      const result = await readBilling(path, params, req.headers, session);
      return send(result.status, result.body);
    }
    if (isMemberRoute(req.method, path)) {
      if (!get) checkOrigin(req, origin);
      const session = await readSession(cookie(req, 'od_session'));
      if (!session) throw new AuthError(401, 'UNAUTHORIZED');
      const userAuthorization = path === '/api/workspace/members/console' ? undefined
        : await memberOptions.resolveUserAuthorization?.(session);
      const result = await handleMemberRoute({
        env, req, path, session, lookup: identity.lookup, body: () => body(req),
        select: id => sessions.select(session.id, id),
        ...(userAuthorization && { userAuthorization }),
        ...(memberOptions.onMemberChange && { onMemberChange: memberOptions.onMemberChange }),
        ...(memberOptions.fetcher && { fetcher: memberOptions.fetcher }),
      });
      return send(200, result);
    }

    const logout = ((get || post) && path === '/auth/logout') || (post && path === vela + '/logout');
    const select = req.method === 'PUT' && path === '/api/workspace/active';
    if (!logout && !select && !(get && reads.has(path))) return send(404, { error: 'NOT_FOUND' });
    if (select || (logout && post)) checkOrigin(req, origin);
    const session = await readSession(cookie(req, 'od_session'));
    if (logout) {
      const web = path === vela + '/logout';
      if (web) {
        const { expectedAppUserId, expectedCredentialRevision } = await body(req);
        if ((expectedAppUserId !== undefined && expectedAppUserId !== session?.appUserId) ||
            (expectedCredentialRevision !== undefined && expectedCredentialRevision !== session?.credentialRevision)) {
          throw new AuthError(409, 'SESSION_CHANGED');
        }
      }
      if (session) await sessions.revoke(session.id);
      setCookie('od_session', '', '/', 0);
      if (get) return redirect(afterLogout);
      return send(200, { ok: true, ...(web && { revocationPending: false, legacyCredentialNotRevoked: false }) });
    }

    const directory = path === '/api/workspace/directory';
    const isContext = path === '/api/workspace/context';
    if (select && !session) throw new AuthError(401, 'UNAUTHORIZED');
    const selection = select ? await body(req) : null;
    if (selection?.expectedCredentialRevision !== undefined &&
        selection.expectedCredentialRevision !== session?.credentialRevision) {
      throw new AuthError(409, 'SESSION_CHANGED');
    }
    const requested = selection ? selection.workspaceId : isContext ? req.headers['x-od-workspace-id'] : undefined;
    if ((select || requested !== undefined) && (typeof requested !== 'string' || !requested.trim())) {
      throw new AuthError(400, 'INVALID_WORKSPACE');
    }
    const target = typeof requested === 'string' ? requested
      : isContext || path === '/auth/me' ? session?.activeWorkspaceId : undefined;
    const implicit = get && (isContext || path === '/auth/me') &&
      req.headers['x-od-workspace-id'] === undefined && req.headers['x-od-workspace-member-id'] === undefined;
    const current = session && await lookupSession(session, target, directory || path === '/auth/me', implicit);
    if (session && (!current || session.appUserId !== current.appUserId)) {
      await sessions.revoke(session.id);
      setCookie('od_session', '', '/', 0);
    }
    const authenticated = !!(session && current && session.appUserId === current.appUserId);
    if (path === '/auth/session') return send(200, { authenticated, mode: 'oidc',
      ...(authenticated && { credentialRevision: session?.credentialRevision }),
      ...(authenticated && memberOptions.pilotEnabled && { pilotEnabled: true }) });
    const profile = 'cloud';
    const user = authenticated && session ? {
      id: session.appUserId, email: session.email, name: session.name ?? undefined, image: session.avatarUrl,
    } : null;
    if (path === vela + '/status') {
      return send(200, {
        loggedIn: authenticated, profile, user, configPath: '', ...browser, consoleOrigin,
        sessionState: authenticated ? 'authenticated' : 'signed_out',
        ...(authenticated && { credentialRevision: session?.credentialRevision }),
      });
    }
    if (!authenticated || !session || !current) {
      if (directory) return send(200, { items: [], activeWorkspaceId: null });
      if (isContext) return send(200, { context: null });
      throw new AuthError(401, 'UNAUTHORIZED');
    }
    const { activeWorkspaceId, authUserId, appUserId, email, name, avatarUrl } = session;
    const { workspace, workspaces } = current;
    if (path === '/auth/me') {
      return send(200, { authenticated, user: { authUserId, appUserId, email, name, avatarUrl },
        activeWorkspaceId, workspace, workspaces });
    }
    if (directory) {
      const items = await identity.directory(current, params.get('refresh') === '1');
      return send(200, { items, activeWorkspaceId: items.some(w => w.workspaceId === activeWorkspaceId)
        ? activeWorkspaceId : workspace?.workspaceId ?? null });
    }
    const member = selection ? selection.workspaceMemberId : req.headers['x-od-workspace-member-id'];
    if (member !== undefined && member !== workspace?.workspaceMemberId) throw new AuthError(403, 'WORKSPACE_FORBIDDEN');
    if (select && workspace) {
      await sessions.select(session.id, workspace.workspaceId);
      return send(200, { activeWorkspaceId: workspace.workspaceId, context: browserContext(current, workspace.workspaceId) });
    }
    return send(200, { context: browserContext(current, activeWorkspaceId) });
  }

  return {
    handle,
    browserWorkspace,
    async requireSession(req: IncomingMessage) {
      checkOrigin(req, origin);
      const session = await readSession(cookie(req, 'od_session'));
      if (!session) throw new AuthError(401, 'UNAUTHORIZED');
      return session;
    },
    close() {
      provider.close();
      return sessions.close();
    },
  };
}
