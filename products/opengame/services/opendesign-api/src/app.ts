import type { PresenceStore } from './collab/presence.js';
import type { AppVersionResponse } from '@open-design/contracts';
import { allowsMcpManagement, dispatchMcpManagement } from './auth/mcp-routes.js';
import { createMcpHttp } from './mcp/http.js';
import type { McpEndpoint } from './mcp/registry.js';
import { dispatchPilot, type PilotHttpService } from './pilot/http.js';
import { changeProjectTrash, listTrashedProjects } from './collab/trash.js';
import { DesignAccessError, validId } from './auth/design-authorize.js';
import { resolvePublicShareOrigin, resolveShareShellOrigin } from './share/origin.js';
import { serveSnapshotFile } from './share/visitor.js';
import { handleShareShellHostRequest } from './share/shell-host.js';
import type { ShareAuthService } from './share-auth/service.js';
import type { createDesignIntegration } from './auth/integration.js';
import { bindSelection, selectedWorkspace } from './auth/selection.js';
import { moveProject } from './collab/move.js';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import {
  handleArchiveRequest, type ArchiveDependencies, type ArchiveQuotas, type ArchiveUploadTokenStore,
} from './archive/index.js';
import { createCollabHandlers, type CatalogDeps } from './collab/index.js';
import type { AuthorizeDesign, DesignAuthContext } from './contracts/auth.js';
import { CloudError } from './contracts/errors.js';
import type { TransactionalDb } from './db/types.js';
import { handleProjectExport } from './export/http.js';
import { AuthError } from './auth/common.js';
import type { IdentityResolver } from './auth/identity-resolver.js';
import type { platformBoundary, RequestAuth } from './auth/platform.js';
import { postgresSessions } from './auth/session.js';
import { authRoutes, type BrowserWorkspaceLookup } from './auth/routes.js';
import { createSuperAgentInternalHandler } from './internal/superagent-http.js';
import { readiness, version, type Probes } from './health.js';
import { previewGuard } from './preview-guard.js';
import { handlePublicationRequest, handlePublicShareRequest } from './share/http.js';
import type { ShelfClient } from './shelf/client.js';
import { listProjectVersions, streamProjectFile } from './write/reads.js';
import { handleWriteRequest } from './write/http.js';
import {
  createCloudObservability, filterMountedTelemetry, normalizeHttpRoute, type CloudObservability,
} from './observability/lens.js';

export interface DesignRuntime extends CatalogDeps {
  sessionDb?: TransactionalDb;
  db: TransactionalDb;
  presence?: PresenceStore | undefined;
  devBootstrap?: boolean;
  identityResolver?: IdentityResolver;
  superAgentServiceToken?: string;
  pilotRuns?: PilotHttpService;
  mcp?: McpEndpoint & { allowsProject?: (workspaceId: string, projectId: string) => boolean };
  integration?: ReturnType<typeof createDesignIntegration>;
  observability?: CloudObservability;
  shelf: ShelfClient;
  bindAuthorize: (req: IncomingMessage, browser?: BrowserWorkspaceLookup) => AuthorizeDesign | Promise<AuthorizeDesign>;
  resolveDisplayName?: (ctx: DesignAuthContext) => string | Promise<string>;
  tokenStore?: ArchiveUploadTokenStore;
  requireUploadToken?: boolean;
  archiveStorage?: ArchiveDependencies['storage'];
  archiveQuotas?: Partial<ArchiveQuotas>;
  appPublicOrigin?: string;
  mergedOrigins?: readonly string[];
  sharePublicOrigin?: string;
  shareAuth?: ShareAuthService;
  shareWebDistDir?: string;
}

export interface CreateAppOptions {
  /** Optional internal SuperAgent service token (Contract 2). */
  superAgentServiceToken?: string;
}

async function readJsonBody(req: IncomingMessage, maxBytes = 8 * 1024 * 1024): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    total += chunk.length;
    if (total > maxBytes) {
      req.resume();
      throw new CloudError('PAYLOAD_TOO_LARGE', 'Request payload too large');
    }
    chunks.push(chunk);
  }
  if (total === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks, total).toString('utf8'));
  } catch {
    throw new CloudError('INVALID_ARGUMENT', 'Malformed JSON body');
  }
}

async function sendWebResponse(res: ServerResponse, webRes: Response, headOnly = false) {
  res.statusCode = webRes.status;
  res.setHeader('Cache-Control', 'no-store');
  webRes.headers.forEach((value, key) => res.setHeader(key, value));
  if (headOnly) {
    res.end();
    return;
  }
  const buffer = Buffer.from(await webRes.arrayBuffer());
  res.end(buffer);
}

function decodeSegment(raw: string): string {
  try {
    const decoded = decodeURIComponent(raw);
    if (!decoded.trim() || decoded === '.' || decoded === '..' || /[\\/\0]/.test(decoded)) {
      throw new CloudError('INVALID_ARGUMENT', 'Invalid URL parameter');
    }
    return decoded;
  } catch (error) {
    if (error instanceof CloudError) throw error;
    throw new CloudError('INVALID_ARGUMENT', 'Malformed URL parameter');
  }
}

function resolveWorkspaceId(url: URL, req: IncomingMessage, body?: unknown): string {
  const workspaceId = selectedWorkspace(req.headers, url.searchParams, body);
  if (!workspaceId) throw new CloudError('INVALID_ARGUMENT', 'workspaceId is required');
  return workspaceId;
}

async function dispatchCollab(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  design: DesignRuntime,
  authorize: AuthorizeDesign,
  browser?: BrowserWorkspaceLookup,
): Promise<boolean> {
  const { pathname } = url;
  const method = req.method ?? 'GET';
  const handlers = createCollabHandlers({
    db: design.db,
    authorizeDesign: authorize,
    shelf: design.shelf,
    presence: design.presence,
    ...(design.loadTemplates && { loadTemplates: design.loadTemplates }),
    ...(design.designTemplatesDir !== undefined && { designTemplatesDir: design.designTemplatesDir }),
    ...(design.designSystemsDir !== undefined && { designSystemsDir: design.designSystemsDir }),
    ...(design.resolveDisplayName && { resolveDisplayName: design.resolveDisplayName }),
  });

  if (method === 'GET' && pathname === '/api/design/templates') {
    await sendWebResponse(res, await handlers.listTemplates());
    return true;
  }
  const tplPreview = /^\/api\/design\/templates\/([^/]+)\/preview$/.exec(pathname);
  if (method === 'GET' && tplPreview) {
    await sendWebResponse(res, await handlers.getTemplatePreview(decodeSegment(tplPreview[1]!)));
    return true;
  }
  if (method === 'GET' && pathname === '/api/design/design-systems') {
    await sendWebResponse(res, await handlers.listDesignSystems());
    return true;
  }
  const dsPreview = /^\/api\/design\/design-systems\/([^/]+)\/preview\/([^/]+)$/.exec(pathname);
  if (method === 'GET' && dsPreview) {
    await sendWebResponse(res, await handlers.getDesignSystemPreview(decodeSegment(dsPreview[1]!), decodeSegment(dsPreview[2]!)));
    return true;
  }
  const dsDetail = /^\/api\/design\/design-systems\/([^/]+)$/.exec(pathname);
  if (method === 'GET' && dsDetail) {
    await sendWebResponse(res, await handlers.getDesignSystem(decodeSegment(dsDetail[1]!)));
    return true;
  }

  // Console removals happen outside OD. Reconcile outside any project transaction.
  async function reconcileOwner(workspaceId: string) {
    if (!browser || !design.integration) return false;
    const selected = selectedWorkspace(req.headers, url.searchParams);
    if (selected && selected !== workspaceId) throw new CloudError('WORKSPACE_FORBIDDEN', 'Workspace mismatch');
    const current = await browser(workspaceId);
    const member = req.headers['x-od-workspace-member-id'] ?? url.searchParams.get('workspaceMemberId');
    if (member != null && member !== current.workspace?.workspaceMemberId) {
      throw new CloudError('WORKSPACE_FORBIDDEN', 'Membership changed');
    }
    if (current.workspace?.workspaceType !== 'team' || current.workspace.role !== 'owner') return false;
    await design.integration.reconcileMemberRemovals(current);
    return true;
  }

  const wsProjects = /^\/api\/design\/workspaces\/([^/]+)\/projects$/.exec(pathname);
  if (wsProjects) {
    const workspaceId = decodeSegment(wsProjects[1]!);
    if (method === 'GET') {
      await reconcileOwner(workspaceId);
      await sendWebResponse(res, await handlers.listWorkspaceProjects(workspaceId));
      return true;
    }
    if (method === 'POST') {
      const body = await readJsonBody(req);
      const selection = selectedWorkspace(req.headers, url.searchParams, body);
      if (selection && selection !== workspaceId) {
        throw new CloudError('WORKSPACE_FORBIDDEN', 'Conflicting workspace selection');
      }
      await sendWebResponse(res, await handlers.createProjectFromTemplate(workspaceId, body));
      return true;
    }
  }

  const commentPreviewMatch = /^\/api\/design\/projects\/([^/]+)\/comments\/([^/]+)\/preview$/.exec(pathname);
  if (commentPreviewMatch && (method === 'GET' || method === 'HEAD')) {
    const projectId = decodeSegment(commentPreviewMatch[1]!);
    const commentId = decodeSegment(commentPreviewMatch[2]!);
    const workspaceId = resolveWorkspaceId(url, req);
    const headOnly = method === 'HEAD';
    await sendWebResponse(
      res,
      await handlers.getCommentPreview({ workspaceId, projectId, commentId }, headOnly),
      headOnly,
    );
    return true;
  }

  const projectMatch = /^\/api\/design\/projects\/([^/]+)(?:\/(visibility|fork|move|comments)(?:\/([^/]+))?)?$/.exec(pathname);
  if (!projectMatch) return false;
  const projectId = decodeSegment(projectMatch[1]!);
  const sub = projectMatch[2];
  const commentRaw = projectMatch[3];

  if (!sub && method === 'GET' && !commentRaw) {
    const workspaceId = resolveWorkspaceId(url, req);
    let detail = await handlers.getProjectDetail({ workspaceId, projectId });
    if (detail.status === 404 && browser && design.integration) {
      // The project read conceals denied access. A reconciliation probe must preserve that response.
      try {
        if (await reconcileOwner(workspaceId)) detail = await handlers.getProjectDetail({ workspaceId, projectId });
      } catch (error) {
        if (!(error instanceof AuthError || error instanceof CloudError) || error.status !== 403) throw error;
      }
    }
    // isOwner comes from the member authorized for this exact project read.
    // The standalone token dialog advertises /mcp, which belongs to OpenGame on the unified host.
    if (detail.ok && browser && !design.identityResolver && allowsMcpManagement(design, workspaceId, projectId) &&
        (await detail.clone().json()).isOwner === true) {
      res.setHeader('X-OD-MCP-Enabled', '1');
    }
    await sendWebResponse(res, detail);
    return true;
  }
  if (!sub && method === 'PATCH') {
    const body = await readJsonBody(req, 8192);
    const workspaceId = resolveWorkspaceId(url, req, body);
    await sendWebResponse(res, await handlers.renameProject({ workspaceId, projectId }, body));
    return true;
  }
  if (sub === 'visibility' && method === 'PATCH' && !commentRaw) {
    const body = await readJsonBody(req);
    const workspaceId = resolveWorkspaceId(url, req, body);
    await sendWebResponse(res, await handlers.updateProjectVisibility({ workspaceId, projectId }, body));
    return true;
  }
  if (sub === 'move' && method === 'POST' && !commentRaw) {
    const body = await readJsonBody(req, 8192);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new CloudError('INVALID_ARGUMENT', 'Project move requires a destination and request ID');
    }
    const { destinationWorkspaceId, requestId } = body as Record<string, unknown>;
    const workspaceId = resolveWorkspaceId(url, req, body);
    const moved = await moveProject({ db: design.db, authorizeDesign: authorize, presence: design.presence },
      { workspaceId, projectId, destinationWorkspaceId, requestId });
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(moved));
    return true;
  }
  if (sub === 'fork' && method === 'POST' && !commentRaw) {
    const body = await readJsonBody(req);
    const workspaceId = resolveWorkspaceId(url, req, body);
    await sendWebResponse(res, await handlers.forkProject({ workspaceId, projectId }, body));
    return true;
  }
  if (sub === 'comments' && !commentRaw) {
    if (method === 'GET') {
      const workspaceId = resolveWorkspaceId(url, req);
      await sendWebResponse(res, await handlers.listComments({ workspaceId, projectId }));
      return true;
    }
    if (method === 'POST') {
      const body = await readJsonBody(req, 1_500_000);
      const workspaceId = resolveWorkspaceId(url, req, body);
      await sendWebResponse(res, await handlers.createComment({ workspaceId, projectId }, body));
      return true;
    }
  }
  if (sub === 'comments' && commentRaw === 'batch-status' && method === 'PATCH') {
    const body = await readJsonBody(req, 64 * 1024);
    const workspaceId = resolveWorkspaceId(url, req, body);
    await sendWebResponse(res, await handlers.batchUpdateCommentsStatus({ workspaceId, projectId }, body));
    return true;
  }
  if (sub === 'comments' && commentRaw) {
    const commentId = decodeSegment(commentRaw);
    if (method === 'PATCH') {
      const body = await readJsonBody(req);
      const workspaceId = resolveWorkspaceId(url, req, body);
      await sendWebResponse(res, await handlers.updateComment({ workspaceId, projectId, commentId }, body));
      return true;
    }
    if (method === 'DELETE') {
      const workspaceId = resolveWorkspaceId(url, req);
      await sendWebResponse(res, await handlers.deleteComment({ workspaceId, projectId, commentId }));
      return true;
    }
  }
  return false;
}

export function createApp(
  origin: string | undefined,
  probes: Probes,
  designOrWebDir?: DesignRuntime | string,
  authArg?: ReturnType<typeof authRoutes>,
  observability?: CloudObservability,
  appOptions?: CreateAppOptions,
  mounted?: ReturnType<typeof platformBoundary>,
) {
  let design = typeof designOrWebDir === 'string' ? undefined : designOrWebDir;
  // MCP and its owner-only discovery header belong to the standalone listener.
  // Keep the shared database's revocation hooks on both listeners.
  if (mounted && design?.mcp) {
    design = { ...design };
    delete design.mcp;
  }
  const isPreview = previewGuard(origin);
  const shareShellOrigin = design?.sharePublicOrigin
    ? resolveShareShellOrigin({
        sharePublicOrigin: design.sharePublicOrigin,
        previewPublicOrigin: origin,
        appPublicOrigin: design.appPublicOrigin,
      })
    : null;
  const isShareShell = shareShellOrigin ? previewGuard(shareShellOrigin) : null;
  if (mounted && isPreview(new URL(mounted.origin).host)) {
    throw new Error('PREVIEW_PUBLIC_ORIGIN must use a separate host from the mounted application');
  }
  const providedObs = observability ?? design?.observability;
  const ownedObs = providedObs ? undefined : createCloudObservability(process.env, {
    accessLogs: process.env.LENS_ACCESS_LOG === 'true',
  });
  const obs = providedObs ?? ownedObs!;
  const amrOrigin = URL.parse((process.env.AMR_API_INTERNAL_URL || process.env.OPENDESIGN_API_URL || '').trim())?.origin;
  const standalone = mounted || design?.identityResolver ? undefined : authArg !== undefined
    ? authArg
    : process.env.AUTH_MODE === 'oidc'
      ? authRoutes(process.env, postgresSessions(process.env, design?.sessionDb), {
        ...(design?.integration),
        ...(design && { pilotEnabled: !!design.pilotRuns }),
        fetcher: obs.createFetch({ spanNamePrefix: 'amr', ...(amrOrigin && { targets: [`${amrOrigin}/`] }) }),
      })
      : undefined;
  const superAgentToken = appOptions?.superAgentServiceToken ?? design?.superAgentServiceToken;
  const handleSuperAgentInternal = !mounted && design && superAgentToken
    ? createSuperAgentInternalHandler({
        db: design.db,
        shelf: design.shelf,
        serviceToken: superAgentToken,
        ...(design.presence && { presence: design.presence }),
        metrics: obs.metrics,
      })
    : undefined;
  const mcpPath = design?.identityResolver ? '/api/design/mcp' : '/mcp';
  const mcp = design?.mcp && createMcpHttp(design.mcp, design.appPublicOrigin, mcpPath);
  const server = createServer((input, res) => {
    let req = input;
    let auth: RequestAuth | undefined = standalone;
    // Verification uses headersDistinct, independent of the headers exposed to telemetry.
    if (mounted) {
      delete input.headers['x-od-design-assertion'];
      filterMountedTelemetry(input);
    }
    obs.instrument(input, res, async () => {
      res.setHeader('Cache-Control', 'no-store');
      const send = (status: number, body: object) => {
        res.statusCode = status;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(body));
      };

      if (mounted) {
        if (isPreview(input.headers.host ?? '')) {
          input.resume();
          return send(403, { error: 'PREVIEW_ORIGIN_ISOLATED' });
        }
        try {
          const verified = await mounted.prepare(input);
          if (!verified) return send(200, { ok: true });
          ({ request: req, auth } = verified);
        } catch (error) {
          input.resume();
          if (error instanceof AuthError) return send(error.status, { error: error.message });
          return send(503, { error: 'AUTH_UNAVAILABLE' });
        }
      }
      const path = req.url?.split('?', 1)[0] ?? '';
      const get = req.method === 'GET';
      if (get && path === '/api/health/live') {
        return send(200, { ok: true, status: 'live' });
      }
      // Preview requests terminate here before any session or main-site handler.
      if (isPreview(req.headers.host ?? '')) {
        if (design?.integration?.preview && design.appPublicOrigin && path.startsWith('/private/')) {
          if (!get && req.method !== 'HEAD') return send(405, { error: 'METHOD_NOT_ALLOWED' });
          res.setHeader('Referrer-Policy', 'no-referrer');
          res.setHeader('X-Content-Type-Options', 'nosniff');
          const controller = new AbortController();
          res.once('close', () => { if (!res.writableFinished) controller.abort(); });
          try {
            const asset = await design.integration.preview.verify(path.slice('/private/'.length));
            await serveSnapshotFile(req, res, design.shelf, asset,
              [new URL(design.appPublicOrigin).origin, ...(design.mergedOrigins ?? [])].join(' '), controller.signal);
          } catch (error) {
            if (controller.signal.aborted) return;
            if (res.headersSent) {
              obs.captureError(error, { area: 'private_preview_stream', tags: { route: '/private/:token' } });
              return res.destroy();
            }
            if (error instanceof DesignAccessError && error.status < 500) return send(404, { error: 'NOT_FOUND' });
            obs.captureError(error, { area: 'private_preview', tags: { route: '/private/:token' } });
            return send(503, { error: 'PREVIEW_UNAVAILABLE' });
          }
          return;
        }
        if (design && (path.startsWith('/s/') || path.startsWith('/p/'))) {
          await handlePublicShareRequest(req, res, {
            db: design.db,
            shelf: design.shelf,
            previewPublicOrigin: origin,
            sharePublicOrigin: shareShellOrigin ?? undefined,
            appPublicOrigin: design.appPublicOrigin,
            metrics: obs.metrics,
          });
          return;
        }
        return send(403, { error: 'PREVIEW_ORIGIN_ISOLATED' });
      }
      // Dedicated interactive Share Shell origin terminates here before any main-site API handler.
      if (isShareShell && design && shareShellOrigin && isShareShell(req.headers.host ?? '')) {
        if (!design.shareAuth || !origin) return send(503, { error: 'SHARE_AUTH_UNAVAILABLE' });
        const previewOrigin = resolvePublicShareOrigin({
          previewPublicOrigin: origin,
          appPublicOrigin: design.appPublicOrigin,
        });
        await handleShareShellHostRequest(req, res, {
          db: design.db,
          shareAuth: design.shareAuth,
          shareShellOrigin,
          previewPublicOrigin: previewOrigin,
          ...(design.shareWebDistDir && { distDir: design.shareWebDistDir }),
          metrics: obs.metrics,
        });
        return;
      }
      // Handle /metrics unconditionally so unauthorized probes never fall through to SPA index.html.
      if (path === '/metrics') {
        if (!obs.canServeInlineMetrics(req)) return send(404, { error: 'NOT_FOUND' });
        if (!get) return send(405, { error: 'METHOD_NOT_ALLOWED' });
        const rendered = await obs.renderMetrics();
        res.statusCode = 200;
        res.setHeader('Content-Type', rendered.contentType);
        res.end(rendered.body);
        return;
      }
      // Contract 2: internal SuperAgent atomic Design API (strictly protected by independent service token).
      if (handleSuperAgentInternal && path.startsWith('/api/internal/design/')) {
        await handleSuperAgentInternal(req, res, path);
        return;
      }
      if (path === mcpPath) return mcp ? mcp(req, res) : send(404, { error: 'NOT_FOUND' });
      if (get && path === '/api/version') {
        return send(200, { version: {
          version, channel: 'cloud', packaged: false, platform: process.platform, arch: process.arch,
        } } satisfies AppVersionResponse);
      }
      if (get && path === '/api/health/ready') {
        const result = await readiness(probes);
        return send(result.ok ? 200 : 503, result);
      }
      if (path === '/api/analytics/config') {
        if (!get) {
          res.setHeader('Allow', 'GET');
          return send(405, { error: 'METHOD_NOT_ALLOWED' });
        }
        return send(200, obs.getAnalyticsConfig());
      }
      // Header-authenticated dev browsers need the same bootstrap as OIDC browsers.
      const devBootstrap = !auth && get && design?.devBootstrap === true && req.headers['x-dev-user-id'] &&
        req.headers['x-dev-workspace-id'] && (path === '/auth/session' || path === '/api/workspace/context');
      if (design && (devBootstrap || path.startsWith('/api/design/') || path.startsWith('/api/workspaces/'))) {
        try {
          const url = new URL(req.url ?? '/', 'http://localhost');
          const resolver = design.identityResolver;
          // Public read-only catalog endpoints when served behind unified OpenGame shell (guests can browse templates & systems).
          if (resolver && get && (
            path === '/api/design/templates' ||
            /^\/api\/design\/templates\/[^/]+\/preview$/.test(path) ||
            path === '/api/design/design-systems' ||
            /^\/api\/design\/design-systems\/[^/]+(?:\/preview\/[^/]+)?$/.test(path)
          )) {
            const publicHandlers = createCollabHandlers({
              db: design.db,
              authorizeDesign: async () => { throw new CloudError('UNAUTHORIZED', 'Authentication required'); },
              shelf: design.shelf,
              ...(design.loadTemplates && { loadTemplates: design.loadTemplates }),
              ...(design.designTemplatesDir !== undefined && { designTemplatesDir: design.designTemplatesDir }),
              ...(design.designSystemsDir !== undefined && { designSystemsDir: design.designSystemsDir }),
            });
            if (path === '/api/design/templates') {
              await sendWebResponse(res, await publicHandlers.listTemplates());
              return;
            }
            const tplPreview = /^\/api\/design\/templates\/([^/]+)\/preview$/.exec(path);
            if (tplPreview) {
              await sendWebResponse(res, await publicHandlers.getTemplatePreview(decodeSegment(tplPreview[1]!)));
              return;
            }
            if (path === '/api/design/design-systems') {
              await sendWebResponse(res, await publicHandlers.listDesignSystems());
              return;
            }
            const dsPreview = /^\/api\/design\/design-systems\/([^/]+)\/preview\/([^/]+)$/.exec(path);
            if (dsPreview) {
              await sendWebResponse(res, await publicHandlers.getDesignSystemPreview(decodeSegment(dsPreview[1]!), decodeSegment(dsPreview[2]!)));
              return;
            }
            const dsDetail = /^\/api\/design\/design-systems\/([^/]+)$/.exec(path);
            if (dsDetail) {
              await sendWebResponse(res, await publicHandlers.getDesignSystem(decodeSegment(dsDetail[1]!)));
              return;
            }
          }
          // Contract 1 browser session & workspace selection endpoints served on `/api/design/*`.
          if (resolver && get && path === '/api/design/session') {
            const resolved = await resolver.resolve(req);
            if (!resolved) return send(200, { authenticated: false });
            return send(200, resolved.payload);
          }
          if (resolver && get && path === '/api/design/workspaces') {
            const resolved = await resolver.resolve(req);
            if (!resolved) return send(401, { code: 'UNAUTHORIZED', error: 'Authentication required' });
            return send(200, {
              activeWorkspaceId: resolved.payload.activeWorkspaceId,
              workspaces: resolved.payload.workspaces,
              items: resolved.payload.workspaces,
            });
          }
          if (resolver && get && (path === '/api/design/workspace/members/console' || path === '/api/workspace/members/console')) {
            const workspaceId = typeof req.headers['x-od-workspace-id'] === 'string'
              ? req.headers['x-od-workspace-id'].trim()
              : '';
            const expectedMemberId = typeof req.headers['x-od-workspace-member-id'] === 'string'
              ? req.headers['x-od-workspace-member-id'].trim()
              : '';
            const intent = req.headers['x-od-console-intent'];
            if (!validId(workspaceId) || !validId(expectedMemberId)) {
              throw new CloudError('INVALID_ARGUMENT', 'Workspace and member headers are required');
            }
            if (intent !== undefined && intent !== 'invite' && intent !== 'members') {
              throw new CloudError('INVALID_ARGUMENT', 'Invalid console intent');
            }
            const resolved = await resolver.resolve(req, workspaceId);
            if (!resolved) return send(401, { code: 'UNAUTHORIZED', error: 'Authentication required' });
            const ws = resolved.payload.workspaces.find(row => row.workspaceId === workspaceId);
            if (!ws || ws.workspaceMemberId !== expectedMemberId || ws.lifecycleState === 'deleted') {
              throw new CloudError('WORKSPACE_FORBIDDEN', 'Workspace membership unavailable');
            }
            const isAdminOrOwner = ws.role === 'owner' || ws.role === 'admin';
            const canManage = ws.workspaceType === 'team' && isAdminOrOwner
              && (ws.lifecycleState === 'active' || ws.lifecycleState === 'billing_past_due');
            const canInvite = ws.lifecycleState === 'active' && isAdminOrOwner;
            if ((!canManage && !canInvite) || (intent === 'members' && !canManage) || (intent === 'invite' && !canInvite)) {
              throw new CloudError('WORKSPACE_FORBIDDEN', 'Workspace console action unavailable');
            }
            const rawConsoleBase = resolved.payload.amrConsoleUrl || process.env.OPENDESIGN_CONSOLE_URL || '';
            if (!rawConsoleBase.trim()) {
              throw new CloudError('SERVICE_UNAVAILABLE', 'AMR console unavailable');
            }
            const target = new URL(rawConsoleBase.trim());
            target.pathname = target.pathname.replace(/\/settings\/?$/, '').replace(/\/?$/, '/team');
            target.search = new URLSearchParams({ workspaceId }).toString();
            target.hash = '';
            if (intent === 'invite') target.searchParams.set('invite', 'auto');
            return send(200, { url: target.href });
          }
          if (resolver && req.method === 'POST' && path === '/api/design/workspaces/select') {
            const body = await readJsonBody(req, 8192) as Record<string, unknown> | null;
            const targetWorkspaceId = typeof body?.workspaceId === 'string' ? body.workspaceId.trim() : '';
            if (!targetWorkspaceId) throw new CloudError('INVALID_ARGUMENT', 'workspaceId is required');
            const selected = await resolver.selectWorkspace(req, targetWorkspaceId);
            const refreshed = await resolver.resolve(req, selected.activeWorkspaceId);
            const activeWs = refreshed?.payload.workspaces.find(w => w.workspaceId === selected.activeWorkspaceId) ?? null;
            return send(200, {
              ok: true,
              activeWorkspaceId: selected.activeWorkspaceId,
              context: activeWs ? {
                workspaceId: activeWs.workspaceId,
                workspaceName: activeWs.workspaceName,
                workspaceType: activeWs.workspaceType,
                workspaceMemberId: activeWs.workspaceMemberId,
                role: activeWs.role,
                lifecycleState: activeWs.lifecycleState,
                effectiveWriteAccess: activeWs.effectiveWriteAccess,
              } : null,
            });
          }
          if (path.includes('/mcp-tokens') &&
              await dispatchMcpManagement(req, url, { design, auth: resolver ?? auth, readJsonBody, send })) return;
          const run = await dispatchPilot(req, url, {
            auth: resolver ?? auth, service: design.pilotRuns, appPublicOrigin: mounted?.origin ?? design.appPublicOrigin, readJsonBody,
            ...(!mounted && design.mergedOrigins && { mergedOrigins: design.mergedOrigins }),
          });
          if (run) return send(200, run);
          const issuePreview = /^\/api\/design\/projects\/([^/]+)\/preview-token$/.exec(path);
          if (issuePreview && req.method === 'POST') {
            if ((!auth && !resolver) || !design.integration?.preview || !design.appPublicOrigin) {
              throw new CloudError('SERVICE_UNAVAILABLE', 'Private preview not configured');
            }
            const previewOrigin = resolvePublicShareOrigin({ previewPublicOrigin: origin, appPublicOrigin: design.appPublicOrigin });
            const session = auth ? await auth.requireSession(req) : await resolver!.requireSession(req);
            const body = await readJsonBody(req, 16384) as Record<string, unknown> | null;
            const workspaceId = resolveWorkspaceId(new URL(req.url!, design.appPublicOrigin), req, body);
            const member = req.headers['x-od-workspace-member-id'] ?? session.appUserId;
            if (!validId(member) || !validId(body?.versionId) || !validId(body?.path)) {
              throw new CloudError('INVALID_ARGUMENT', 'Member, version and resource required');
            }
            const { token, expiresAt } = await design.integration.preview.issue(session, {
              workspaceId, projectId: decodeSegment(issuePreview[1]!), versionId: body.versionId, path: body.path,
            }, member);
            return send(200, { url: previewOrigin + '/private/' + token, expiresAt });
          }
          const browser = resolver ? await resolver.browserWorkspace(req) : await auth?.browserWorkspace(req);
          if (resolver && !browser) {
            throw new CloudError('UNAUTHORIZED', 'Authentication required');
          }
          if (devBootstrap) {
            const authorize = await design.bindAuthorize(req, browser);
            const { context } = await authorize({
              operation: 'workspace.read', workspaceId: String(req.headers['x-dev-workspace-id']),
            });
            return send(200, path === '/auth/session'
              ? { authenticated: true, mode: 'dev' }
              : { context: { workspaceId: context.workspaceId } });
          }

          const authorize = bindSelection(await design.bindAuthorize(req, browser), req.headers, url.searchParams);
          const trash = /^\/api\/design\/projects\/([^/]+)\/(trash|restore|delete)$/.exec(path);
          if ((path === '/api/design/trash' && get) || (trash && req.method === 'POST')) {
            if (!browser) throw new CloudError('UNAUTHORIZED', 'Browser session required');
            const deps = { db: design.db, authorizeDesign: authorize, presence: design.presence };
            if (!trash) {
              const workspaceId = resolveWorkspaceId(url, req);
              return send(200, { projects: await listTrashedProjects(deps, { workspaceId }) });
            }
            const body = await readJsonBody(req, 8192);
            const workspaceId = resolveWorkspaceId(url, req, body);
            const action = trash[2];
            if (action !== 'trash' && action !== 'restore' && action !== 'delete') {
              throw new CloudError('INVALID_ARGUMENT', 'Invalid trash action');
            }
            const deletedAt = body && typeof body === 'object' && 'deletedAt' in body ? body.deletedAt : undefined;
            return send(200, await changeProjectTrash(deps, {
              workspaceId, projectId: decodeSegment(trash[1]!), action, deletedAt,
            }));
          }
          const read = get && /^\/api\/design\/projects\/([^/]+)\/(versions|file)$/.exec(path);
          if (read) {
            const ref = { projectId: decodeSegment(read[1]!), workspaceId: resolveWorkspaceId(url, req) };
            const deps = { db: design.db, shelf: design.shelf, authorizeDesign: authorize };
            if (read[2] === 'versions') return send(200, await listProjectVersions(deps, ref, url.searchParams));
            await streamProjectFile(deps, ref, url.searchParams, res);
            return;
          }

          if (/^\/api\/design\/projects\/[^/]+\/export$/.test(path) && get) {
            const workspaceId = resolveWorkspaceId(url, req);
            if (await handleProjectExport(req, res, {
              workspaceId, authorizeDesign: authorize, db: design.db, shelf: design.shelf, metrics: obs.metrics,
            })) return;
          }

          if (await handlePublicationRequest(req, res, {
            db: design.db,
            shelf: design.shelf,
            authorizeDesign: authorize,
            previewPublicOrigin: origin,
            sharePublicOrigin: shareShellOrigin ?? undefined,
            appPublicOrigin: design.appPublicOrigin,
          })) return;

          if (await handleArchiveRequest(req, res, {
            authorize,
            db: design.db,
            shelf: design.shelf,
            ...(design.archiveStorage && { storage: design.archiveStorage }),
            ...(design.tokenStore && { tokenStore: design.tokenStore }),
            ...(design.requireUploadToken !== undefined && { requireUploadToken: design.requireUploadToken }),
            ...(design.archiveQuotas && { quotas: design.archiveQuotas }),
          })) return;

          if (/^\/api\/design\/projects\/[^/]+\/(?:snapshot|versions\/[^/]+\/restore|agent-changes|state)$/.test(path)) {
            const chunks: Buffer[] = [];
            if (req.method !== 'GET' && req.method !== 'HEAD') {
              let total = 0;
              for await (const chunk of req.iterator({ destroyOnReturn: false })) {
                total += chunk.length;
                if (total > 16 * 1024 * 1024) {
                  req.resume();
                  const op = path.endsWith('/snapshot')
                    ? 'snapshot'
                    : path.endsWith('/agent-changes')
                      ? 'agent_change'
                      : path.endsWith('/restore')
                        ? 'restore'
                        : null;
                  if (op) {
                    obs.metrics.recordProjectSave({
                      operation: op,
                      outcome: 'client_error',
                      failureCode: 'payload_too_large',
                    });
                  }
                  throw new CloudError('PAYLOAD_TOO_LARGE', 'Snapshot request too large');
                }
                chunks.push(chunk);
              }
            }
            const webReq = new Request(url, {
              method: req.method ?? 'GET',
              headers: Object.entries(req.headers).flatMap(([k, v]) =>
                v === undefined ? [] : Array.isArray(v) ? v.map(item => [k, item] as [string, string]) : [[k, v] as [string, string]],
              ),
              ...(chunks.length > 0 && { body: Buffer.concat(chunks) }),
            });
            const webRes = await handleWriteRequest(
              { db: design.db, authorize, shelf: design.shelf, presence: design.presence, metrics: obs.metrics },
              webReq,
            );
            await sendWebResponse(res, webRes);
            return;
          }

          if (await dispatchCollab(req, res, url, design, authorize, browser)) return;
          return send(404, { error: 'NOT_FOUND' });
        } catch (error) {
          if (!res.headersSent) {
            if (error instanceof AuthError) return send(error.status, { error: error.message });
            if (error instanceof DesignAccessError) return send(error.status, new CloudError(error.code, error.message).toJSON());
            const failure = error instanceof CloudError
              ? error
              : new CloudError('SERVICE_UNAVAILABLE', 'Design service unavailable');
            if (failure.status >= 500) {
              obs.captureError(error, { area: 'design_api', tags: { route: normalizeHttpRoute(path) } });
            }
            return send(failure.status, failure.toJSON());
          }
          obs.captureError(error, { area: 'design_api_stream', tags: { route: normalizeHttpRoute(path) } });
          res.destroy();
          return;
        }
      }

      if (auth && path && (path.startsWith('/auth/') || path.startsWith('/api/'))) {
        try {
          return await auth.handle(req, res, path, send);
        } catch (error) {
          if (res.headersSent) return res.destroy();
          if (error instanceof AuthError) return send(error.status, { error: error.message });
          // Upstream and database errors may contain credentials or response bodies — emit fixed safe message only.
          obs.captureError(
            error,
            { area: 'auth', tags: { route: normalizeHttpRoute(path) } },
            { safeMessage: 'Authentication dependency failed' },
          );
          return send(503, { error: 'AUTH_UNAVAILABLE' });
        }
      }
      if (get && path === '/') {
        return send(200, { service: 'opendesign-api', status: 'running' });
      }

      send(404, { error: 'NOT_FOUND' });
    });
  });
  server.once('close', () => {
    void standalone?.close().catch(() => obs.lens.log('error', 'session_db_shutdown_failed'));
    if (ownedObs) void ownedObs.shutdown(1000).catch(() => {});
  });
  return server;
}
