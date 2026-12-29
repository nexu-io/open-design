import { mergedSiteOrigins } from './auth/browser-origins.js';
import { deploymentOrigin } from './origins.js';
import { BlockList, isIP } from 'node:net';
import { httpUrl } from './auth/common.js';
import { DesignAccessError, validId } from './auth/design-authorize.js';
import { createMcpHandlers } from './mcp/handlers.js';
import type { McpEndpoint } from './mcp/registry.js';
import { createMcpRequests } from './write/mcp-requests.js';
import { pilotRuntime } from './pilot/runtime.js';
import { withMcpRevocations } from './auth/mcp-credentials.js';
import type { CheckPlatformSource } from './auth/platform-session.js';
import { createDesignIntegration } from './auth/integration.js';
import { createDbArchiveUploadTokenStore } from './archive/tokens.js';
import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { createPresenceStore } from './collab/presence.js';
import { createPool, runtimeDatabases, sessionDatabase } from './db/pool.js';
import type { DesignRuntime } from './app.js';
import { browserAuthorizer } from './auth/runtime-authorizer.js';
import { createOpenGameIdentityResolver } from './auth/opengame-resolver.js';
import {
  adaptContractAAuthorizer, computeProjectCapabilities, type DesignAuthContext, type DesignOperation,
} from './contracts/auth.js';
import { CloudError } from './contracts/errors.js';
import { createPgDatabase, type Queryable, type TransactionalDb } from './db/types.js';
import { ShelfClient } from './shelf/client.js';
import { createS3Client, s3Options } from './storage/s3.js';
import type { CloudObservability } from './observability/lens.js';
import { resolveShareShellOrigin } from './share/origin.js';
import { createShareAuthService, resolveShareAuthConfigFromEnv } from './share-auth/service.js';

export const createPgDesignDatabase = createPgDatabase;

const reads = new Set<DesignOperation>(['workspace.read', 'project.read', 'project.preview', 'project.export']);
const edits = new Set<DesignOperation>([
  'project.create', 'project.write', 'project.fork', 'project.comment', 'project.publish',
]);

function unauthorized(): never {
  throw new CloudError('UNAUTHORIZED', 'Authentication required');
}

function forbidden(): never {
  throw new CloudError('FORBIDDEN', 'Access denied');
}

function field(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

type Lookup = (workspaceId: string) => DesignAuthContext;

function actor(user: string, workspace: string, role: string, member = user, membership?: Record<string, unknown>): Lookup {
  if (!user || !member || !['owner', 'admin', 'member', 'editor', 'viewer'].includes(role)) forbidden();
  const access = membership?.effectiveWriteAccess;
  return workspaceId => {
    if (!workspaceId || workspace && workspace !== workspaceId) forbidden();
    return {
      appUserId: user, workspaceId, workspaceMemberId: member,
      workspaceType: membership?.workspaceType === 'personal' ? 'personal' : 'team',
      role: role === 'owner' || role === 'admin' ? role : 'member',
      effectiveWriteAccess: role === 'viewer' || (access !== undefined && access !== 'writable') ? 'read_only' : 'writable',
      membershipVersion: field(membership?.membershipVersion) || null,
    };
  };
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function sessionLookup(data: unknown): Lookup {
  const result = record(data);
  const profile = record(result.user);
  const user = field(profile.id);
  const displayName = field(profile.name);
  if (!user || result.session === null) unauthorized();
  const session = record(result.session);
  if (session.userId !== undefined && session.userId !== user) unauthorized();
  if (session.expiresAt !== undefined && !(Date.parse(field(session.expiresAt)) > Date.now())) unauthorized();
  // Only workspace records use id as a workspace ID. Session and membership IDs are unrelated.
  const memberships = result.memberships ?? session.memberships;
  let scopes: Record<string, unknown>[];
  if (memberships !== undefined) {
    if (!Array.isArray(memberships)) forbidden();
    scopes = memberships.map(record);
  } else if (result.membership || session.membership) {
    scopes = [record(result.membership ?? session.membership)];
  } else if (result.workspaces || result.workspace) {
    const workspaces = result.workspaces ?? [result.workspace];
    if (!Array.isArray(workspaces)) forbidden();
    scopes = workspaces.map(record).map(w => ({ ...w, workspaceId: w.workspaceId ?? w.id }));
  } else {
    scopes = [session];
  }
  return workspaceId => {
    const membership = scopes.find(m => (m.workspaceId ?? m.activeWorkspaceId) === workspaceId);
    if (!membership || (membership.userId !== undefined && membership.userId !== user)) forbidden();
    if (membership.status !== undefined && membership.status !== 'active') forbidden();
    const role = field(membership.workspaceRole ?? membership.role);
    const member = field(membership.workspaceMemberId ?? membership.memberId) || user;
    const context = actor(user, workspaceId, role, member, membership)(workspaceId);
    const avatarUrl = field(profile.image) || field(profile.avatarUrl);
    return { ...context, ...(displayName && { displayName }), ...(avatarUrl && { avatarUrl }) };
  };
}

async function authenticate(
  env: NodeJS.ProcessEnv,
  req: IncomingMessage,
  fetcher: typeof fetch = fetch,
): Promise<Lookup> {
  const { cookie, authorization } = req.headers;
  const secret = env.OPENDESIGN_INTERNAL_API_TOKEN;
  const supplied = field(req.headers['x-internal-api-token']) || authorization?.match(/^Bearer (.+)$/i)?.[1];
  if (secret && supplied && Buffer.byteLength(supplied) === Buffer.byteLength(secret) &&
      timingSafeEqual(Buffer.from(supplied), Buffer.from(secret))) {
    const user = field(req.headers['x-od-user-id']);
    const workspace = field(req.headers['x-od-workspace-id']);
    const role = field(req.headers['x-od-workspace-role']);
    if (!user || !workspace || !role) unauthorized();
    return actor(user, workspace, role, field(req.headers['x-od-workspace-member-id']) || user);
  }
  if ((!cookie && !authorization) || !env.AMR_API_INTERNAL_URL) unauthorized();
  const path = env.AMR_AUTH_VERIFY_PATH || '/api/auth/get-session';
  const url = env.AMR_API_INTERNAL_URL.replace(/\/+$/, '') + '/' + path.replace(/^\/+/, '');
  const response = await fetcher(url, {
    headers: { ...(cookie && { cookie }), ...(authorization && { authorization }) },
    redirect: 'error', signal: AbortSignal.timeout(5000),
  }).catch(unauthorized);
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 403) forbidden();
    unauthorized();
  }
  return sessionLookup(await response.json().catch(unauthorized));
}

function devActor(req: IncomingMessage) {
  const headers = req.headers;
  if (headers['x-dev-unauthenticated'] === '1') unauthorized();
  if (headers['x-dev-auth'] === 'deny') forbidden();
  const role = headers['x-dev-role'] ?? 'owner';
  if (role !== 'owner' && role !== 'editor' && role !== 'viewer') forbidden();
  return actor(field(headers['x-dev-user-id']) || 'user_dev_lane', field(headers['x-dev-workspace-id']), role);
}

function authMode(env: NodeJS.ProcessEnv) {
  const mode = env.AUTH_MODE || 'oidc';
  if (mode === 'dev') {
    const origin = URL.parse(env.APP_PUBLIC_ORIGIN || 'http://127.0.0.1:4173');
    const host = origin?.hostname.replace(/\.+$/, '');
    if (env.ALLOW_INSECURE_DEV_AUTH !== 'true' || !host || !origin || !['https:', 'http:'].includes(origin.protocol) ||
        origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash ||
        host === new URL(deploymentOrigin('cloud')).hostname || host === 'open-design.ai' || host.endsWith('.open-design.ai')) {
      throw new Error('AUTH_MODE=dev requires ALLOW_INSECURE_DEV_AUTH=true and an unprotected APP_PUBLIC_ORIGIN');
    }
  } else if (mode !== 'oidc') throw new Error('Invalid AUTH_MODE');

  return mode;
}

export function createRuntimeAuthorizer(
  env: NodeJS.ProcessEnv,
  db?: Queryable,
  fetcher?: typeof fetch,
): DesignRuntime['bindAuthorize'] {
  return bindRuntime(env, authMode(env), db, fetcher);
}

function bindRuntime(
  env: NodeJS.ProcessEnv,
  mode: 'dev' | 'oidc',
  db?: Queryable,
  fetcher?: typeof fetch,
): DesignRuntime['bindAuthorize'] {
  return async (req, browser) => {
    if (browser) return browserAuthorizer(browser, env, db, fetcher);
    const lookup = mode === 'dev' ? devActor(req) : await authenticate(env, req, fetcher);
    return async input => {
      const { project, operation } = input;
      // A move needs current AMR memberships on both sides. A header projection is insufficient.
      if (operation === 'project.move') forbidden();
      // The bridge maps share.stop to workspace.read, so check the original action here.
      return adaptContractAAuthorizer(async request => {
        const context = await lookup(request.workspaceId);
        const member = context.workspaceMemberId;
        if (request.expectedMemberId !== undefined && request.expectedMemberId !== member) forbidden();
        if (project?.workspaceId !== undefined && project.workspaceId !== context.workspaceId) forbidden();
        const owns = project?.ownerMemberId === member;
        if (project && !owns && project.visibility !== 'team' && operation !== 'share.stop') forbidden();
        if (operation === 'comment.manage') {
          if (!project || !computeProjectCapabilities(context, project).canComment ||
              (!owns && input.commentAuthorMemberId !== member)) forbidden();
        } else if (!reads.has(operation)) {
          if (context.effectiveWriteAccess !== 'writable') forbidden();
          if (context.role !== 'owner' && !edits.has(operation)) forbidden();
          if (mode !== 'dev' && project && !owns && !['project.comment', 'project.fork', 'share.stop'].includes(operation)) {
            forbidden();
          }
        }
        const destination = 'destinationWorkspaceId' in request ? await lookup(request.destinationWorkspaceId) : null;
        if (destination && destination.effectiveWriteAccess !== 'writable') forbidden();
        return { context, request, destination, billing: null };
      })(input);
    };
  };
}

// C1 treats invalid networks as untrusted. Reject the whole opt-in here so a bad
// configuration cannot silently leave a visible but unreachable endpoint.
function proxyCidrs(raw: string | undefined) {
  if (raw === undefined) return [];
  const cidrs = raw.split(',').map(value => value.trim());
  const networks = new BlockList();
  for (const value of cidrs) {
    const [ip, bits, ...extra] = value.split('/');
    const family = ip && isIP(ip);
    if (!family || ip.includes('%') || extra.length || !bits || !/^[1-9]\d{0,2}$/.test(bits) ||
        Number(bits) > (family === 4 ? 32 : 128)) return;
    networks.addSubnet(ip, Number(bits), family === 4 ? 'ipv4' : 'ipv6');
  }
  // Check both address families directly, including catch-alls split across prefixes.
  if (networks.check('::', 'ipv6') && networks.check('ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff', 'ipv6')) return;
  if (networks.check('0.0.0.0') && networks.check('255.255.255.255')) return;
  return cidrs;
}

function disabled(setting: string) {
  console.error('External MCP disabled: missing or invalid ' + setting);
  return undefined;
}

function externalMcp(env: NodeJS.ProcessEnv, db: TransactionalDb, shelf: ShelfClient,
  integration: DesignRuntime['integration'], baseUrl: string, resolver: DesignRuntime['identityResolver'],
  metrics?: CloudObservability['metrics']) {
  if (env.DESIGN_EXTERNAL_MCP_ENABLED !== 'true') return;
  if (env.AUTH_MODE !== 'oidc') return disabled('AUTH_MODE');
  // OpenGame owns OIDC on unified deployments. Pin the public authority independently of the request.
  const pin = resolver ? env.DESIGN_EXTERNAL_MCP_PUBLIC_ORIGIN : deploymentOrigin('cloud');
  const origin = URL.parse(pin ?? '');
  if (!origin || origin.protocol !== 'https:' || origin.origin !== pin || pin !== env.APP_PUBLIC_ORIGIN) {
    return disabled('APP_PUBLIC_ORIGIN');
  }
  if (!resolver) {
    if (!env.OIDC_CLIENT_ID?.trim() || !env.OIDC_CLIENT_SECRET?.trim() ||
        (!env.REDIS_URL?.trim() && !env.REDIS_HOST?.trim() && env.NODE_ENV !== 'test')) return disabled('OIDC');
    try {
      httpUrl(env.OIDC_ISSUER ?? '');
      httpUrl(env.OIDC_CALLBACK_URL ?? '');
    } catch {
      return disabled('OIDC');
    }
  }
  const projects = (env.DESIGN_EXTERNAL_MCP_PROJECT_IDS ?? '').split(',').map(value => value.trim());
  if (projects.some(id => !validId(id) || /[\\/*]/.test(id))) return disabled('DESIGN_EXTERNAL_MCP_PROJECT_IDS');
  const admitted = new Set(projects);
  const allowsProject = (workspaceId: string, projectId: string) => validId(workspaceId) && admitted.has(projectId);
  const trustedProxyCidrs = proxyCidrs(env.DESIGN_EXTERNAL_MCP_TRUSTED_PROXY_CIDRS);
  if (!trustedProxyCidrs) return disabled('DESIGN_EXTERNAL_MCP_TRUSTED_PROXY_CIDRS');
  // Each writer can need two connections. Leave headroom in the default pool of ten.
  const limit = env.DESIGN_EXTERNAL_MCP_MAX_CONCURRENT_WRITES ?? '2';
  if (!/^[1-4]$/.test(limit)) return disabled('DESIGN_EXTERNAL_MCP_MAX_CONCURRENT_WRITES');
  const url = URL.parse(baseUrl);
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    return disabled('Shelf URL');
  }
  const credentials = integration?.mcpCredentials;
  const bindTool = integration?.bindTool;
  const requests = createMcpRequests(db, metrics);
  if (!credentials || !bindTool || ![credentials.create, credentials.list, credentials.revoke,
    credentials.authenticate, credentials.resolveCredential, credentials.lockForPublication, bindTool,
    db.query, db.withTransaction, shelf.listFiles, shelf.commitEntry, shelf.readFileStream,
    requests.claim, requests.assertWritable, requests.assertHeld, requests.complete, requests.fail]
    .every(fn => typeof fn === 'function')) return disabled('MCP dependencies');
  const handlers = createMcpHandlers({ db, shelf, credentials, bindTool, requests, allowsProject,
    maxConcurrentWrites: Number(limit), ...(metrics && { metrics }) });
  return {
    allowsProject, trustedProxyCidrs, bindTool, handlers,
    credentials: {
      resolveCredential: credentials.resolveCredential,
      async authenticate(bearer: string) {
        const subject = await credentials.authenticate(bearer);
        if (!allowsProject(subject.workspaceId, subject.projectId)) throw new CloudError('FORBIDDEN', 'Project unavailable');
        return subject;
      },
    },
  } satisfies McpEndpoint & { allowsProject: typeof allowsProject };
}

function originTarget(rawUrl: string | undefined): string[] | undefined {
  if (!rawUrl?.trim()) return undefined;
  const parsed = URL.parse(rawUrl.trim());
  return parsed ? [`${parsed.origin}/`] : undefined;
}

export function createRuntimeFromEnv(
  env: NodeJS.ProcessEnv,
  observability?: CloudObservability,
  checkPlatform?: CheckPlatformSource,
): {
  design?: DesignRuntime;
  healthDb?: Queryable;
  s3?: ReturnType<typeof createS3Client>;
  close(): Promise<void>;
} {
  const mergedOrigins = mergedSiteOrigins(env);
  const mode = authMode(env);
  const s3 = env.S3_ENDPOINT || env.S3_BUCKET ? createS3Client(s3Options(env)) : undefined;
  const baseUrl = env.SHELF_BASE_URL || env.SHELF_INTERNAL_URL;
  if (!env.DATABASE_URL || !baseUrl) {
    return {
      ...(s3 && { s3 }),
      async close() {},
    };
  }
  const token = env.SHELF_SERVICE_TOKEN || env.APP_SHELF_SERVICE_TOKEN;
  const archiveStorage = s3;
  const pool = createPool(env, () => {
    if (observability) observability.lens.log('error', 'pg_pool_connection_lost');
    else console.error('PostgreSQL pool connection lost');
  });
  const { db, pilotLocks } = runtimeDatabases(pool);
  const shelfTargets = originTarget(baseUrl);
  const amrTargets = originTarget(env.AMR_API_INTERNAL_URL || env.OPENDESIGN_API_URL);
  const pilotTargets = originTarget(env.PILOT_URLS);
  const shelfFetch = observability?.createFetch({
    spanNamePrefix: 'shelf',
    ...(shelfTargets && { targets: shelfTargets }),
  });
  const amrFetch = observability?.createFetch({
    spanNamePrefix: 'amr',
    ...(amrTargets && { targets: amrTargets }),
  });
  const pilotFetch = observability?.createFetch({
    spanNamePrefix: 'pilot',
    ...(pilotTargets && { targets: pilotTargets }),
  });
  const opengameBaseUrl = env.OPENGAME_INTERNAL_BASE_URL?.trim();
  const sessionResolveToken = env.OPENGAME_SESSION_RESOLVE_TOKEN?.trim();
  const superAgentToken = env.OPENDESIGN_SUPERAGENT_SERVICE_TOKEN?.trim();
  if (Boolean(opengameBaseUrl) !== Boolean(sessionResolveToken)) {
    throw new Error('OPENGAME_INTERNAL_BASE_URL and OPENGAME_SESSION_RESOLVE_TOKEN must be configured together');
  }
  if (sessionResolveToken && superAgentToken && sessionResolveToken === superAgentToken) {
    throw new Error('OPENGAME_SESSION_RESOLVE_TOKEN and OPENDESIGN_SUPERAGENT_SERVICE_TOKEN must be distinct');
  }
  const opengameTargets = originTarget(opengameBaseUrl);
  const opengameFetch = observability?.createFetch({
    spanNamePrefix: 'opengame_auth',
    ...(opengameTargets && { targets: opengameTargets }),
  });
  const appPublicOrigin = env.APP_PUBLIC_ORIGIN || 'http://127.0.0.1:4173';
  const identityResolver = opengameBaseUrl && sessionResolveToken
    ? createOpenGameIdentityResolver({
        baseUrl: opengameBaseUrl,
        serviceToken: sessionResolveToken,
        appPublicOrigin, mergedOrigins,
        ...(opengameFetch && { fetcher: opengameFetch }),
      })
    : undefined;
  const shelf = new ShelfClient({ baseUrl, ...(token && { token }), ...(shelfFetch && { fetch: shelfFetch }) });
  const integration = mode === 'oidc' || identityResolver
    ? createDesignIntegration(
        env,
        db,
        amrFetch,
        checkPlatform,
        identityResolver ? sessionId => identityResolver.isSessionLive(sessionId) : undefined,
      )
    : undefined;
  const designDb = integration?.mcpCredentials ? withMcpRevocations(db) : db;
  const mcp = externalMcp(env, designDb, shelf, integration, baseUrl, identityResolver, observability?.metrics);
  if (integration?.mcpCredentials) {
    // Retain revocation and lookup even when endpoint configuration prevents new issuance.
    const { create } = integration.mcpCredentials;
    integration.mcpCredentials.create = async ({ workspaceId, browser }, { projectId, scopes }) => {
      if (!mcp?.allowsProject(workspaceId, projectId)) throw new DesignAccessError('FORBIDDEN', 'Project unavailable');
      return create({ workspaceId, browser }, { projectId, scopes });
    };
  }
  const presence = createPresenceStore(env);
  const pilot = pilotRuntime(env, db, shelf, integration?.pilot, pilotFetch, integration?.bindBuiltinTool, pilotLocks);
  if (pilot && integration) {
    const handle = integration.onMemberChange;
    integration.onMemberChange = async event => {
      await pilot.reconcile(event).catch(() => {
        if (observability) observability.lens.log('warn', 'pilot_membership_cleanup_pending');
        else console.error('Pilot membership cleanup pending');
      });
      await handle(event);
    };
  }
  const sharePublicOrigin = resolveShareShellOrigin({
    sharePublicOrigin: env.SHARE_PUBLIC_ORIGIN,
    previewPublicOrigin: env.PREVIEW_PUBLIC_ORIGIN,
    appPublicOrigin,
  });
  const shareAuth = sharePublicOrigin
    ? createShareAuthService({
        config: resolveShareAuthConfigFromEnv(env, sharePublicOrigin),
        db,
        ...(amrFetch && { fetcher: amrFetch }),
      })
    : undefined;
  let closing: Promise<void> | undefined;
  async function close() {
    try { presence.close(); await pilot?.close(); }
    finally { await pool.end(); }
  }
  return {
    ...(s3 && { s3 }),
    healthDb: createPgDatabase(pool, { acquireMs: 2500, queryMs: 2500 }),
    design: {
      db: designDb, sessionDb: sessionDatabase(pool), presence,
      ...(mcp && { mcp }),
      ...(identityResolver && { identityResolver }),
      ...(superAgentToken && { superAgentServiceToken: superAgentToken }),
      bindAuthorize: bindRuntime(env, mode, db, amrFetch),
      ...(integration && { integration }),
      ...(pilot && { pilotRuns: pilot.service }),
      ...(mode === 'dev' && !identityResolver && { devBootstrap: true }),
      ...(observability && { observability }),
      tokenStore: createDbArchiveUploadTokenStore(db), requireUploadToken: false,
      shelf,
      ...(archiveStorage && { archiveStorage }),
      appPublicOrigin, mergedOrigins,
      ...(sharePublicOrigin && { sharePublicOrigin }),
      ...(shareAuth && { shareAuth }),
      ...(env.SHARE_WEB_DIST_DIR?.trim() && { shareWebDistDir: env.SHARE_WEB_DIST_DIR.trim() }),
    },
    close: () => closing ??= close(),
  };
}
