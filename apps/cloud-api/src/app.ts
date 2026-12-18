import type { PresenceStore } from './collab/presence.js';
import type { AppVersionResponse } from '@open-design/contracts';
import { allowsMcpManagement, dispatchMcpManagement } from './auth/mcp-routes.js';
import { createMcpHttp } from './mcp/http.js';
import type { McpEndpoint } from './mcp/registry.js';
import { dispatchPilot, type PilotHttpService } from './pilot/http.js';
import { changeProjectTrash, listTrashedProjects } from './collab/trash.js';
import { DesignAccessError, validId } from './auth/design-authorize.js';
import { resolvePublicShareOrigin } from './share/origin.js';
import { serveSnapshotFile } from './share/visitor.js';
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
import type { platformBoundary, RequestAuth } from './auth/platform.js';
import { authRoutes, type BrowserWorkspaceLookup } from './auth/routes.js';
import { resolveWebDistDir, serveWeb, type StaticAssetFallback } from './static-web.js';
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
  db: TransactionalDb;
  presence?: PresenceStore | undefined;
  devBootstrap?: boolean;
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
  staticFallback?: StaticAssetFallback;
  appPublicOrigin?: string;
}

export interface CreateAppOptions {
  staticFallback?: StaticAssetFallback;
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
    if (detail.ok && browser && allowsMcpManagement(design, workspaceId, projectId) &&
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
  const webDistDir = typeof designOrWebDir === 'string' ? designOrWebDir : resolveWebDistDir();
  const isPreview = previewGuard(origin);
  if (mounted && isPreview(new URL(mounted.origin).host)) {
    throw new Error('PREVIEW_PUBLIC_ORIGIN must use a separate host from the mounted application');
  }
  const providedObs = observability ?? design?.observability;
  const ownedObs = providedObs ? undefined : createCloudObservability(process.env, {
    accessLogs: process.env.LENS_ACCESS_LOG === 'true',
  });
  const obs = providedObs ?? ownedObs!;
  const amrOrigin = URL.parse((process.env.AMR_API_INTERNAL_URL || process.env.OPENDESIGN_API_URL || '').trim())?.origin;
  const standalone = mounted ? undefined : authArg !== undefined
    ? authArg
    : process.env.AUTH_MODE === 'oidc'
      ? authRoutes(process.env, undefined, {
        ...(design?.integration),
        ...(design && { pilotEnabled: !!design.pilotRuns }),
        fetcher: obs.createFetch({ spanNamePrefix: 'amr', ...(amrOrigin && { targets: [`${amrOrigin}/`] }) }),
      })
      : undefined;
  const baseFallback = appOptions?.staticFallback ?? design?.staticFallback;
  const staticFallback: StaticAssetFallback | undefined = baseFallback
    ? {
        getStaticAsset: (assetPath, signal) => baseFallback.getStaticAsset(assetPath, signal),
        onError(error, assetPath) {
          baseFallback.onError?.(error, assetPath);
          obs.lens.log('warn', 'static_web_s3_fallback_failed', { asset_path: assetPath });
          obs.captureError(error, { area: 'static_web_s3', tags: { route: '/static' } });
        },
      }
    : undefined;
  const mcp = design?.mcp && createMcpHttp(design.mcp, design.appPublicOrigin);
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
            await serveSnapshotFile(req, res, design.shelf, asset, new URL(design.appPublicOrigin).origin, controller.signal);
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
            appPublicOrigin: design.appPublicOrigin,
          });
          return;
        }
        return send(403, { error: 'PREVIEW_ORIGIN_ISOLATED' });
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
      if (mcp && path === '/mcp') return mcp(req, res);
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
          if (path.includes('/mcp-tokens') &&
              await dispatchMcpManagement(req, url, { design, auth, readJsonBody, send })) return;
          const run = await dispatchPilot(req, url, {
            auth, service: design.pilotRuns, appPublicOrigin: mounted?.origin ?? design.appPublicOrigin, readJsonBody,
          });
          if (run) return send(200, run);
          const issuePreview = /^\/api\/design\/projects\/([^/]+)\/preview-token$/.exec(path);
          if (issuePreview && req.method === 'POST') {
            if (!auth || !design.integration?.preview || !design.appPublicOrigin) {
              throw new CloudError('SERVICE_UNAVAILABLE', 'Private preview not configured');
            }
            const previewOrigin = resolvePublicShareOrigin({ previewPublicOrigin: origin, appPublicOrigin: design.appPublicOrigin });
            const session = await auth.requireSession(req);
            const body = await readJsonBody(req, 16384) as Record<string, unknown> | null;
            const workspaceId = resolveWorkspaceId(new URL(req.url!, design.appPublicOrigin), req, body);
            const member = req.headers['x-od-workspace-member-id'];
            if (!validId(member) || !validId(body?.versionId) || !validId(body?.path)) {
              throw new CloudError('INVALID_ARGUMENT', 'Member, version and resource required');
            }
            const { token, expiresAt } = await design.integration.preview.issue(session, {
              workspaceId, projectId: decodeSegment(issuePreview[1]!), versionId: body.versionId, path: body.path,
            }, member);
            return send(200, { url: previewOrigin + '/private/' + token, expiresAt });
          }
          const browser = await auth?.browserWorkspace(req);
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
              workspaceId, authorizeDesign: authorize, db: design.db, shelf: design.shelf,
            })) return;
          }

          if (await handlePublicationRequest(req, res, {
            db: design.db,
            shelf: design.shelf,
            authorizeDesign: authorize,
            previewPublicOrigin: origin,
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
            const webRes = await handleWriteRequest({ db: design.db, authorize, shelf: design.shelf, presence: design.presence }, webReq);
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
      try {
        const status = await serveWeb(req, res, path ?? '', webDistDir, staticFallback);
        if (status === 200) return;
        if (status === 400) return send(400, { error: 'BAD_REQUEST' });
        if (status === 503) return send(503, { error: 'SERVICE_UNAVAILABLE' });
        if (status === 'unavailable' && get && path === '/') {
          return send(200, { service: 'OpenDesign Cloud Fixed Test', status: 'running' });
        }
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'ERR_STREAM_PREMATURE_CLOSE') return;
        obs.captureError(error, { area: 'static_web', tags: { route: normalizeHttpRoute(path) } });
        if (res.headersSent) return res.destroy();
        return send(500, { error: 'INTERNAL_ERROR' });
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
