import { readFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { isAbsolute } from 'node:path';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { createPgDatabase } from '../db/types.js';
import type { DesignRuntime } from '../app.js';
import { createBilling } from './billing.js';
import { AuthError, required } from './common.js';
import { amr, context } from './identity.js';
import { handleMemberRoute } from './members.js';
import { platformVerifier, type PlatformConfig } from './platform-assertion.js';
import { platformSessions } from './platform-session.js';
import type { authRoutes } from './routes.js';

export type RequestAuth = Pick<ReturnType<typeof authRoutes>, 'browserWorkspace' | 'requireSession' | 'handle'>;

export function platformBoundary(env: NodeJS.ProcessEnv, design: DesignRuntime,
  verifier: ReturnType<typeof platformVerifier>, fetcher?: typeof fetch) {
  if (env.AUTH_MODE !== 'oidc' || design.devBootstrap) throw new Error('Mounted Design requires OIDC runtime');
  const identity = amr(env, fetcher);
  const sessions = platformSessions(design.db, identity.lookup, design.integration?.checkPlatform);
  const billing = createBilling(env, fetcher);
  const continued = !!design.integration?.checkPlatform;
  const routes = new Set(['/auth/session', '/auth/me', '/api/analytics/config', '/api/workspace/directory',
    '/api/workspace/context', '/api/workspace/members/console', '/api/workspace/billing',
    '/api/workspace/billing/preflight', '/api/workspace/billing/request-concurrency']);

  async function prepare(input: IncomingMessage) {
    const { request, url, claims, checkTime, expectedCredentialRevision } = await verifier.authenticate(input);
    const { pathname, searchParams } = url;
    if (request.method === 'POST' && pathname === '/auth/logout') {
      await sessions.logout(claims);
      return null;
    }
    const select = request.method === 'PUT' && pathname === '/api/workspace/active';
    if (!select && !(request.method === 'GET' && routes.has(pathname)) &&
        !pathname.startsWith('/api/design/') && !pathname.startsWith('/api/workspaces/')) {
      throw new AuthError(404, 'NOT_FOUND');
    }
    if (pathname.endsWith('/agent-changes') || /^\/api\/design\/projects\/[^/]+\/mcp-tokens(?:\/|$)/.test(pathname)) {
      throw new AuthError(404, 'NOT_FOUND');
    }
    if (!continued && /\/(?:pilot\/runs(?:\/|$)|preview-token$)/.test(pathname)) {
      throw new AuthError(503, 'CONTINUATION_UNAVAILABLE');
    }
    const { user, session, resolve } = await sessions.exchange(claims, checkTime, expectedCredentialRevision);
    const { workspace } = user;
    const { workspaceId, workspaceMemberId } = workspace;
    request.headers['x-od-workspace-id'] = workspaceId;
    request.headers['x-od-workspace-member-id'] = workspaceMemberId;
    const auth: RequestAuth = {
      async requireSession() { return session; },
      async browserWorkspace() { return resolve; },
      async handle(req, _res, path, send) {
        if (path === '/auth/session') {
          return send(200, { authenticated: true, mode: 'oidc', credentialRevision: session.credentialRevision,
            ...(continued && design.pilotRuns && claims.writable && { pilotEnabled: true }) });
        }
        if (path === '/auth/me') {
          const { authUserId, appUserId, email, name, avatarUrl } = session;
          return send(200, { authenticated: true, user: { authUserId, appUserId, email, name, avatarUrl },
            activeWorkspaceId: workspaceId, workspace, workspaces: user.workspaces });
        }
        if (path === '/api/workspace/directory') {
          return send(200, { activeWorkspaceId: workspaceId, items: await identity.directory(user, true) });
        }
        if (path === '/api/workspace/context' || select) {
          return send(200, { context: context(user, workspaceId), ...(select && { activeWorkspaceId: workspaceId }) });
        }
        if (path === '/api/workspace/members/console') {
          return send(200, await handleMemberRoute({ req, path, env, session, lookup: () => resolve(workspaceId),
            body: async () => ({}), select: async () => { throw new AuthError(403, 'WORKSPACE_FORBIDDEN'); } }));
        }
        if (path.startsWith('/api/workspace/billing')) {
          const result = await billing(path, searchParams, req.headers, session, resolve);
          return send(result.status, result.body);
        }
        return send(404, { error: 'NOT_FOUND' });
      },
    };
    return { request, auth };
  }
  return { prepare, origin: verifier.origin };
}

// A separate internal listener is the opt-in boundary. Never change APP_PUBLIC_ORIGIN
// or teach the standalone server to select an auth mode from a client header.
export function configuredPlatform(env: NodeJS.ProcessEnv, design?: DesignRuntime, fetcher?: typeof fetch) {
  const file = env.DESIGN_PLATFORM_VERIFIER_FILE;
  const partition = env.DESIGN_PLATFORM_PARTITION;
  if (!file) {
    if (partition !== undefined) throw new Error('Missing mounted Design partition verifier');
    return;
  }
  const port = Number(env.DESIGN_PLATFORM_PORT);
  const host = env.DESIGN_PLATFORM_HOST?.trim() || '127.0.0.1';
  if (!design || !isAbsolute(file) || !Number.isInteger(port) || port < 1 || port > 65535 ||
      port === Number(env.PORT ?? 4173) || port === Number(env.METRICS_PORT)) {
    throw new Error('Invalid mounted Design configuration');
  }
  let config: PlatformConfig;
  try { config = JSON.parse(readFileSync(file, 'utf8')); }
  catch { throw new Error('Cannot read Design verification settings'); }
  if (config?.partition !== (partition ?? 'local') ||
      (config.partition === 'local' && host !== '127.0.0.1' && host !== '::1')) {
    throw new Error('Invalid mounted Design partition or host');
  }
  const options = { lazyConnect: true, connectTimeout: 3000, commandTimeout: 4000, maxRetriesPerRequest: 1,
    ...(env.REDIS_PASSWORD && { password: env.REDIS_PASSWORD }) };
  const redis = env.REDIS_URL ? new Redis(env.REDIS_URL, options)
    : new Redis({ ...options, host: required(env.REDIS_HOST, 'REDIS_URL or REDIS_HOST') });
  redis.on('error', () => console.error('Design replay store unavailable'));
  const verifier = platformVerifier(config, async (key, ttl) =>
    (await redis.set(key, '1', 'EX', ttl, 'NX')) === 'OK');
  // Project transactions recheck session liveness while holding a connection.
  // Never queue that check behind transactions waiting on the same pool.
  const pool = new Pool({ connectionString: required(env.DATABASE_URL, 'DATABASE_URL'),
    connectionTimeoutMillis: 3000, query_timeout: 5000 });
  pool.on('error', () => console.error('Design platform session database unavailable'));
  const boundary = platformBoundary(env, { ...design, db: createPgDatabase(pool) }, verifier, fetcher);
  return { port, host, boundary,
    async close() { redis.disconnect(); await pool.end(); } };
}
